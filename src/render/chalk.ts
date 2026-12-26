import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import type { AimPrediction, Vec2 } from '../sim/billiards-sim.ts';
import { FELT_Y } from '../sim/constants.ts';
import { pocketAt, type Drill } from '../sim/practice.ts';

const height = FELT_Y + 0.0022;

/** Screen-width strokes retain their weight on a phone, including on the far rail. */
export class ChalkPath extends LineSegments2 {
  private points?: readonly Vec2[];

  constructor(color: THREE.ColorRepresentation, weight: number, dash = 0, opacity = 0.94) {
    const geometry = new LineSegmentsGeometry();
    const material = new LineMaterial({
      // LineSegments2 sets resolution from the logical viewport. Multiplying
      // width by devicePixelRatio again would swamp the balls on a phone.
      color, linewidth: weight, dashed: dash > 0, dashSize: dash, gapSize: dash * 0.73,
      transparent: true, opacity, depthWrite: false,
    });
    super(geometry, material);
    this.visible = false;
    this.frustumCulled = false;
    this.allocate(64);
  }

  private allocate(n: number): void {
    this.geometry.setPositions(new Float32Array(n * 6));
    const distances = new THREE.InstancedInterleavedBuffer(new Float32Array(n * 2), 2, 1);
    this.geometry.setAttribute('instanceDistanceStart', new THREE.InterleavedBufferAttribute(distances, 1, 0));
    this.geometry.setAttribute('instanceDistanceEnd', new THREE.InterleavedBufferAttribute(distances, 1, 1));
  }

  trace(points?: readonly Vec2[] | null): void {
    this.visible = !!points && points.length > 1;
    if (!points || !this.visible) return;
    if (points === this.points) return;
    this.points = points;
    if (points.length - 1 > this.geometry.attributes.instanceStart.count) {
      this.geometry.dispose();
      this.geometry = new LineSegmentsGeometry();
      this.allocate(points.length * 2);
    }
    const { instanceStart: start, instanceEnd: end, instanceDistanceStart: from, instanceDistanceEnd: to } = this.geometry.attributes;
    let distance = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i], b = points[i + 1];
      start.setXYZ(i, a.x, height, a.z);
      end.setXYZ(i, b.x, height, b.z);
      from.setX(i, distance);
      distance += Math.hypot(b.x - a.x, b.z - a.z);
      to.setX(i, distance);
    }
    start.needsUpdate = from.needsUpdate = true;
    this.geometry.instanceCount = points.length - 1;
  }
}

function ring(radius: number, width: number, color: number, opacity: number): THREE.Mesh {
  const geo = new THREE.RingGeometry(radius - width, radius, 96).rotateX(-Math.PI / 2);
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
}

export class PracticeMarks extends THREE.Group {
  private pocket = ring(0.091, 0.008, 0xffcf68, 1);
  private bank = ring(0.026, 0.013, 0xffd36c, 1);
  private zone = ring(1, 0.047, 0x9cfff4, 0.95);
  private tint = ring(1, 1, 0x67ebda, 0.18);
  private approach = new ChalkPath(0xfff8e2, 1.5, 0.018, 0.7);
  private exit = new ChalkPath(0x76e6ff, 2.3, 0.014, 0.86);
  private route = new ChalkPath(0xffcf68, 1.65, 0.021, 0.8);

  constructor() {
    super();
    this.add(this.pocket, this.bank, this.zone, this.tint, this.route, this.approach, this.exit);
    this.visible = false;
  }

  showDrill(d: Drill, hint: boolean, record?: AimPrediction): void {
    this.approach.trace(record?.cuePath);
    this.exit.trace(record?.leavePath);
    this.visible = true;
    const goal = pocketAt(d.pocket);
    this.pocket.position.set(goal.x, FELT_Y + 0.048, goal.z);
    this.zone.visible = this.tint.visible = !!d.zone;
    if (d.zone) {
      for (const part of [this.zone, this.tint]) {
        part.position.set(d.zone.x, FELT_Y + 0.0016, d.zone.z);
        part.scale.setScalar(d.zone.radius);
      }
    }
    this.bank.visible = !!d.bank;
    if (d.bank) this.bank.position.set(d.bank.x, height, d.bank.z);
    this.route.trace(record ? record.targetPath : hint ? [d.object, ...(d.bank ? [d.bank] : []), goal] : null);
  }
}
