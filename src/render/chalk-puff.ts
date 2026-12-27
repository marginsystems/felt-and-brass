import * as THREE from 'three';
import { FELT_Y } from '../sim/constants.ts';

const count = 10;

/** One transparent draw around the cue tip. Every speck has the same
 * pigment and keeps its own speed, fade and radius. */
export class ChalkPuff extends THREE.InstancedMesh<THREE.SphereGeometry, THREE.MeshBasicMaterial> {
  private readonly motes = Array.from({ length: count }, () => ({
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 0, scale: 0,
  }));
  private readonly rgba = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
  private readonly transform = new THREE.Matrix4();

  constructor() {
    super(new THREE.SphereGeometry(0.0055, 6, 6), new THREE.MeshBasicMaterial({
      color: 0x6ec3f5, transparent: true, vertexColors: true, depthWrite: false,
    }), count);
    this.geometry.setAttribute('color', this.rgba.setUsage(THREE.DynamicDrawUsage));
    this.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.visible = false;
    this.count = 0;
    // Keep transparent sorting at the point of contact even as motes expire.
    this.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0.5);
  }

  emit(x: number, z: number) {
    this.position.set(x, FELT_Y + 0.028, z);
    for (const p of this.motes) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.14 + Math.random() * 0.28;
      p.x = p.y = p.z = p.age = 0;
      p.vx = Math.cos(angle) * speed;
      p.vy = 0.18 + Math.random() * 0.26;
      p.vz = Math.sin(angle) * speed;
      p.life = 0.42 + Math.random() * 0.25;
      p.scale = 0.8 + Math.random() * 0.7;
    }
    this.visible = true;
  }

  update(dt: number) {
    if (!this.visible) return;
    this.count = 0;
    for (const p of this.motes) {
      p.age += dt;
      if (p.age >= p.life) continue;
      p.vy -= dt * 0.25;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const t = p.age / p.life;
      const scale = p.scale * (1 - t * 0.65);
      this.setMatrixAt(this.count, this.transform.makeScale(scale, scale, scale).setPosition(p.x, p.y, p.z));
      this.rgba.setXYZW(this.count++, 1, 1, 1, (1 - t) * 0.9);
    }
    this.visible = this.count > 0;
    this.instanceMatrix.needsUpdate = true;
    this.rgba.needsUpdate = true;
  }
}
