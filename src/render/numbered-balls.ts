import * as THREE from 'three';
import { REMIX } from '../remix.config.ts';
import type { BallDetail } from './ball-detail.ts';
import { disposeGeometry, disposeMaterial, type DisposeTracker } from './lifecycle.ts';

// Both the main view and the key shadow see the same rotations, geometry
// and tessellation. Only instance transforms and paint vary within a batch.
class BallBatch extends THREE.InstancedMesh<THREE.BufferGeometry, THREE.Material> {
  private readonly paint: THREE.InstancedBufferAttribute;
  private readonly previous: THREE.Matrix4[] = [];
  private readonly color = new THREE.Color();
  private moved = false;
  private repainted = false;

  constructor(sphere: THREE.BufferGeometry, material: THREE.Material) {
    const geometry = new THREE.BufferGeometry();
    for (const [key, attribute] of Object.entries(sphere.attributes)) geometry.setAttribute(key, attribute);
    geometry.setIndex(sphere.index);
    super(geometry, material, 16);
    this.paint = new THREE.InstancedBufferAttribute(new Float32Array(this.count * 4), 4);
    geometry.setAttribute('instancePaint', this.paint);
    this.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.frustumCulled = false;
    this.castShadow = this.receiveShadow = true;
    this.visible = false;
    this.count = 0;
  }

  put(matrix: THREE.Matrix4, number: number, stripe: boolean) {
    const i = this.count++;
    const last = this.previous[i];
    if (!last || !last.equals(matrix)) {
      if (last) last.copy(matrix);
      else this.previous.push(matrix.clone());
      this.setMatrixAt(i, matrix);
      this.moved = true;
    }
    // A single flat varying carries linear RGB and the signed atlas index.
    const label = stripe ? -number : number;
    if (this.paint.getW(i) !== label) {
      const c = this.color.set(REMIX.balls.colors[(number - 1) % 8]);
      this.paint.setXYZW(i, c.r, c.g, c.b, label);
      this.repainted = true;
    }
  }

  finish() {
    if (this.moved) this.instanceMatrix.needsUpdate = true;
    if (this.repainted) this.paint.needsUpdate = true;
    this.visible = this.count > 0;
    this.moved = this.repainted = false;
  }
}

export class NumberedBalls extends THREE.Group {
  private readonly close: BallBatch[];
  private readonly distant: BallBatch[];
  private readonly detail: BallDetail;

  constructor(detail: BallDetail, material: THREE.Material) {
    super();
    this.detail = detail;
    this.close = [new BallBatch(detail.close, material)];
    this.distant = [new BallBatch(detail.distant, material)];
    this.add(this.close[0], this.distant[0]);
  }

  begin() {
    for (const batch of this.close) batch.count = 0;
    for (const batch of this.distant) batch.count = 0;
  }

  put(pose: THREE.Mesh, number: number, stripe: boolean) {
    const batches = pose.geometry === this.detail.close ? this.close : this.distant;
    for (const batch of batches) {
      if (batch.count < batch.instanceMatrix.count) return batch.put(pose.matrixWorld, number, stripe);
    }
    // Remixed racks can be larger than the standard 15 numbered balls.
    const extra = new BallBatch(pose.geometry, batches[0].material);
    batches.push(extra);
    this.add(extra);
    extra.put(pose.matrixWorld, number, stripe);
  }

  finish() {
    for (const batch of this.close) batch.finish();
    for (const batch of this.distant) batch.finish();
  }

  dispose(seen?: DisposeTracker): void {
    for (const batch of [...this.close, ...this.distant]) {
      if (seen) {
        disposeGeometry(batch.geometry, seen);
        disposeMaterial(batch.material, seen);
        if (!seen.objects.has(batch)) {
          seen.objects.add(batch);
          batch.dispose();
        }
      } else {
        batch.geometry.dispose();
        batch.dispose();
      }
    }
    this.close.length = 0;
    this.distant.length = 0;
    this.clear();
  }
}
