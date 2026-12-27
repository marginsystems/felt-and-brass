import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ChalkPath } from './chalk.ts';
import { REMIX } from '../remix.config.ts';
import { BALL_RADIUS, FELT_Y, RAIL_TOP_Y, TABLE_HALF_D, TABLE_HALF_W, TIP_OFFSET } from '../sim/constants.ts';
import type { AimPrediction } from '../sim/billiards-sim.ts';
import { patchParlorBounceMaterial } from './parlor-bounce.ts';
import { applyFinish, cueWood, fitCueWood, type Finishes } from './surfaces.ts';
import { createDisposeTracker, disposeObject3D, type DisposeTracker } from './lifecycle.ts';

/**
 * Handcrafted 2-Piece Inlaid Maple & Ebony Billiard Cue Stick + Honest Chalk Aiming Overlay.
 */
export class CueAndAimRig {
  readonly group = new THREE.Group();
  readonly cuePivot = new THREE.Group();
  readonly cueStick = new THREE.Group();
  readonly setFinishes: (finishes: Finishes) => void;

  private readonly cueLine = new ChalkPath(REMIX.look.aimLine, 1.85, 0.032);
  private readonly targetLine = new ChalkPath(REMIX.look.targetLine, 2.25);
  private readonly leaveLine = new ChalkPath(0x8bf6f9, 1.9, 0.018);
  private readonly ghostRing: THREE.Mesh;
  private readonly ghostSphere: THREE.Mesh;
  private readonly contactDot: THREE.Mesh;

  private strikeAnim: number = 0; // >0 while cue drives forward after release
  private followThrough = 0;
  private strikeTip = new THREE.Vector3();
  private strikeAngle: number = 0;
  private strikeOrigin = new THREE.Vector3();

  constructor() {
    this.setFinishes = this.buildCueStick();
    this.cuePivot.add(this.cueStick);
    this.group.add(this.cuePivot);

    this.group.add(this.cueLine, this.targetLine, this.leaveLine);

    // Crisp ghost ball contact ring resting flat on felt + subtle translucent ghost sphere
    const ringGeo = new THREE.RingGeometry(BALL_RADIUS * 0.86, BALL_RADIUS * 1.06, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xfbf2d8,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.ghostRing = new THREE.Mesh(ringGeo, ringMat);
    this.group.add(this.ghostRing);

    const ghostSphereGeo = new THREE.SphereGeometry(BALL_RADIUS * 0.98, 22, 16);
    const ghostSphereMat = new THREE.MeshPhysicalMaterial({
      color: 0xfff8e4,
      transparent: true,
      opacity: 0.22,
      roughness: 0.1,
      clearcoat: 0.8,
      depthWrite: false,
    });
    this.ghostSphere = new THREE.Mesh(ghostSphereGeo, ghostSphereMat);
    this.group.add(this.ghostSphere);

    const dotGeo = new THREE.CircleGeometry(0.0085, 16);
    dotGeo.rotateX(-Math.PI / 2);
    this.contactDot = new THREE.Mesh(
      dotGeo,
      new THREE.MeshBasicMaterial({ color: REMIX.look.targetLine, transparent: true, opacity: 0.92, depthWrite: false }),
    );
    this.group.add(this.contactDot);
  }

  private buildCueStick(): (finishes: Finishes) => void {
    // Cue extends along -X from tip at x=0 backward to butt at x=-1.48m!
    // Built with cylinders rotated around Z by +PI/2 so local +Y aligns with -X.
    const matMaple = new THREE.MeshPhysicalMaterial({
      color: REMIX.look.cueShaft,
      roughness: 0.24,
      metalness: 0.0,
      clearcoat: 0.65,
      clearcoatRoughness: 0.14,
      envMapIntensity: 1.1,
    });
    const matEbony = new THREE.MeshPhysicalMaterial({
      color: REMIX.look.cueHandle,
      roughness: 0.18,
      metalness: 0,
      clearcoat: 0.85,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.25,
    });
    const matGrip = new THREE.MeshStandardMaterial({
      color: 0x2c251f,
      roughness: 0.78,
      metalness: 0.0,
    });
    const matBrass = new THREE.MeshStandardMaterial({
      color: 0xdcb04c,
      roughness: 0.20,
      metalness: 0.95,
      envMapIntensity: 1.6,
    });
    const matFerrule = new THREE.MeshStandardMaterial({
      color: 0xf4eee0,
      roughness: 0.22,
    });
    const matChalkTip = new THREE.MeshStandardMaterial({
      color: REMIX.look.cueTip, // Iconic Master tournament blue chalk tip!
      roughness: 0.92,
    });

    cueWood(matMaple);
    cueWood(matEbony);
    for (const segMat of [matMaple, matEbony, matGrip, matBrass, matFerrule, matChalkTip]) {
      patchParlorBounceMaterial(segMat);
    }

    // The cue moves as one piece. Keep each segment's original UVs and
    // combine the repeated brass and ebony parts for both render passes.
    const sections = new Map<THREE.Material, THREE.CylinderGeometry[]>();
    const addSeg = (xStart: number, xEnd: number, rStart: number, rEnd: number, mat: THREE.Material) => {
      const len = Math.abs(xEnd - xStart);
      const geo = new THREE.CylinderGeometry(rStart, rEnd, len, 36);
      geo.rotateZ(-Math.PI / 2); // top (+Y) points to +X (tip), bottom (-Y) points to -X (butt)
      geo.translate((xStart + xEnd) * 0.5, 0, 0);
      const parts = sections.get(mat);
      if (parts) parts.push(geo);
      else sections.set(mat, [geo]);
    };

    // Tip -> Ferrule -> Tapered Maple Shaft -> Brass Joint -> Forearm Ebony -> Leather Grip -> Butt Sleeve -> Brass Bumper
    addSeg( 0.000, -0.008, 0.0056, 0.0062, matChalkTip);
    addSeg(-0.008, -0.028, 0.0062, 0.0065, matFerrule);
    addSeg(-0.028, -0.740, 0.0065, 0.0108, matMaple);
    addSeg(-0.740, -0.768, 0.0109, 0.0112, matBrass);
    addSeg(-0.768, -0.960, 0.0112, 0.0128, matEbony);
    addSeg(-0.960, -0.972, 0.0129, 0.0130, matBrass);
    addSeg(-0.972, -1.240, 0.0130, 0.0148, matGrip);
    addSeg(-1.240, -1.252, 0.0149, 0.0150, matBrass);
    addSeg(-1.252, -1.460, 0.0150, 0.0162, matEbony);
    addSeg(-1.460, -1.482, 0.0160, 0.0145, matBrass);

    for (const [material, parts] of sections) {
      const geometry = parts.length === 1 ? parts[0] : mergeGeometries(parts);
      if (!geometry) throw new Error('Incompatible cue sections');
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = true;
      this.cueStick.add(mesh);
    }

    return (finishes) => {
      fitCueWood(matMaple, finishes.wood, 0.054, 0.712);
      fitCueWood(matEbony, finishes.wood, 0.083, 0.20);
      applyFinish(matGrip, finishes.hide, 0.6);
      applyFinish(matBrass, finishes.brass, 0.32);
      applyFinish(matFerrule, finishes.polish, 0.18);
      applyFinish(matChalkTip, finishes.hide, 0.76);
    };
  }

  /** Tip offset is the same fraction of the ball used by the contact solver.
   * Pull back along the cue axis, elevating the butt close to the rail. */
  private lineUp(x: number, z: number, angle: number, top: number, side: number, back: number): void {
    const dy = top * BALL_RADIUS * TIP_OFFSET, dz = side * BALL_RADIUS * TIP_OFFSET;
    const contact = Math.sqrt(Math.max(0, BALL_RADIUS ** 2 - dy ** 2 - dz ** 2));
    const vx = -Math.cos(angle), vz = -Math.sin(angle);
    const rail = Math.min(
      (TABLE_HALF_W - Math.sign(vx) * x) / Math.max(Math.abs(vx), 1e-6),
      (TABLE_HALF_D - Math.sign(vz) * z) / Math.max(Math.abs(vz), 1e-6),
    );
    const rise = RAIL_TOP_Y + 0.011 - (FELT_Y + BALL_RADIUS + dy);
    const slope = THREE.MathUtils.clamp(rise / Math.max(0.036, rail - contact), 0.055, 0.52);
    this.cueStick.rotation.z = -Math.atan(slope);
    this.cueStick.position.set(-contact - back, dy + back * slope, dz);
  }

  triggerStrike(cueX: number, cueZ: number, angle: number, power: number, top: number, side: number): void {
    this.strikeAnim = 1;
    this.strikeAngle = angle;
    this.strikeOrigin.set(cueX, FELT_Y + BALL_RADIUS, cueZ);
    this.lineUp(cueX, cueZ, angle, top, side, 0);
    this.strikeTip.copy(this.cueStick.position);
    this.followThrough = 0.014 + power * 0.077;
  }

  reset(): void {
    this.strikeAnim = 0;
    this.cuePivot.visible = false;
  }

  update(
    dt: number,
    visibleAim: boolean,
    cueX: number,
    cueZ: number,
    aimAngle: number,
    pullPower: number,
    topSpin: number,
    sideSpin: number,
    prediction: AimPrediction | null,
  ): void {
    // Handle crisp post-release cue strike follow-through animation!
    if (this.strikeAnim > 0) {
      this.strikeAnim = Math.max(0, this.strikeAnim - dt * 5.2);
      this.cuePivot.visible = true;
      this.cuePivot.position.copy(this.strikeOrigin);
      this.cuePivot.rotation.y = -this.strikeAngle;
      // Contact coincides with the simulation impulse. Keep the chosen tip
      // offset through contact, decelerate, then lift the shaft on recovery.
      const t = 1 - this.strikeAnim;
      const travel = this.followThrough * (1 - (1 - Math.min(1, t * 3)) ** 2);
      const lift = Math.max(0, t - 0.33);
      this.cueStick.position.copy(this.strikeTip);
      this.cueStick.position.x += travel - lift * lift * 0.28;
      this.cueStick.position.y += lift * 0.035;
    } else if (visibleAim) {
      this.cuePivot.visible = true;
      this.cuePivot.position.set(cueX, FELT_Y + BALL_RADIUS, cueZ);
      this.cuePivot.rotation.y = -aimAngle;

      this.lineUp(cueX, cueZ, aimAngle, topSpin, sideSpin, 0.018 + pullPower * 0.26);
    } else {
      this.cuePivot.visible = false;
    }

    // Update honest predictive chalk aiming lines & ghost ball
    if (!visibleAim || !prediction || prediction.cuePath.length < 2) {
      this.cueLine.visible = this.leaveLine.visible = false;
      this.targetLine.visible = false;
      this.ghostRing.visible = false;
      this.ghostSphere.visible = false;
      this.contactDot.visible = false;
      return;
    }

    const lineY = FELT_Y + 0.0022;
    this.cueLine.trace(prediction.cuePath);
    this.targetLine.trace(prediction.targetPath);
    this.leaveLine.trace(prediction.leavePath);

    if (prediction.ghostPos) {
      this.ghostRing.visible = true;
      this.ghostRing.position.set(prediction.ghostPos.x, lineY + 0.0005, prediction.ghostPos.z);
      this.ghostSphere.visible = prediction.hitKind === 'ball';
      this.ghostSphere.position.set(prediction.ghostPos.x, FELT_Y + BALL_RADIUS, prediction.ghostPos.z);
      this.contactDot.visible = true;
      this.contactDot.position.set(prediction.ghostPos.x, lineY + 0.001, prediction.ghostPos.z);
    } else {
      this.ghostRing.visible = false;
      this.ghostSphere.visible = false;
      this.contactDot.visible = false;
    }
  }

  dispose(seen = createDisposeTracker()): void {
    disposeObject3D(this.group, seen);
    this.group.clear();
  }
}
