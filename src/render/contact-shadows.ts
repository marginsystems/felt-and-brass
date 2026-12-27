import * as THREE from 'three';
import type { BallState } from '../sim/billiards-sim.ts';
import { BALL_RADIUS, FELT_Y } from '../sim/constants.ts';

type ContactBall = Pick<BallState, 'kind' | 'x' | 'z' | 'potted' | 'shattered'>;

// The contact patches all sit on the cloth, under transparent balls and chalk.
// Preserve the original plane UVs and let vertex alpha vary the same texture.
function patches(capacity: number): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const uv = new Float32Array(capacity * 8);
  const indices = [];
  for (let i = 0; i < capacity; i++) {
    const v = 4 * i;
    uv.set([0, 1, 1, 1, 0, 0, 1, 0], i * 8);
    indices.push(v, v + 2, v + 1, v + 2, v + 3, v + 1);
  }
  geometry.setIndex(indices);
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(capacity * 12), 3)
    .setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(capacity * 16), 4)
    .setUsage(THREE.DynamicDrawUsage));
  geometry.setDrawRange(0, 0);
  return geometry;
}

export class ContactShadows extends THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  private readonly previous: { x: number; z: number; alpha: number }[] = [];

  constructor(texture: THREE.Texture) {
    super(patches(20), new THREE.MeshBasicMaterial({
      map: texture, transparent: true, vertexColors: true, depthWrite: false,
    }));
    this.frustumCulled = false;
    this.renderOrder = -1;
    this.position.y = FELT_Y + 0.0008;
  }

  sync(balls: readonly ContactBall[]): void {
    if (balls.length * 4 > this.geometry.attributes.position.count) {
      this.geometry.dispose();
      this.geometry = patches(2 * balls.length);
      this.previous.length = 0;
    }
    const { position, color } = this.geometry.attributes;
    let count = 0, moved = false, changedAlpha = false;
    for (const ball of balls) {
      if (ball.potted || ball.shattered) continue;
      const { x, z, kind } = ball;
      const alpha = kind === 'glass' ? 0.44 : kind === 'shard' ? 0.30 : 0.92;
      const last = this.previous[count] ??= { x: NaN, z: NaN, alpha: 0 };
      const v = 4 * count++;
      if (last.x === x && last.z === z && last.alpha === alpha) continue;
      const r = BALL_RADIUS * 1.69 * (kind === 'shard' ? 0.5 : 1);
      position.setXYZ(v, x - r, 0, z - r);
      position.setXYZ(v + 1, x + r, 0, z - r);
      position.setXYZ(v + 2, x - r, 0, z + r);
      position.setXYZ(v + 3, x + r, 0, z + r);
      last.x = x;
      last.z = z;
      moved = true;
      if (last.alpha !== alpha) {
        for (let j = v; j < v + 4; j++) color.setXYZW(j, 1, 1, 1, alpha);
        last.alpha = alpha;
        changedAlpha = true;
      }
    }
    this.visible = count > 0;
    this.geometry.setDrawRange(0, count * 6);
    if (moved) position.needsUpdate = true;
    if (changedAlpha) color.needsUpdate = true;
  }
}
