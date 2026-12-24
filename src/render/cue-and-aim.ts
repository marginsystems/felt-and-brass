import * as THREE from 'three';
import { REMIX } from '../remix.config.ts';
import { BALL_RADIUS, FELT_Y } from '../sim/constants.ts';
import type { AimPrediction } from '../sim/billiards-sim.ts';
import { patchParlorBounceMaterial } from './parlor-bounce.ts';

/**
 * Handcrafted 2-Piece Inlaid Maple & Ebony Billiard Cue Stick + Honest Chalk Aiming Overlay.
 */
export class CueAndAimRig {
  readonly group = new THREE.Group();
  readonly cuePivot = new THREE.Group();
  readonly cueStick = new THREE.Group();

  private readonly cueLine: THREE.Line;
  private readonly targetLine: THREE.Line;
  private readonly ghostRing: THREE.Mesh;
  private readonly ghostSphere: THREE.Mesh;
  private readonly contactDot: THREE.Mesh;

  private strikeAnim: number = 0; // >0 while cue drives forward after release
  private strikePeakPull: number = 0;
  private strikeAngle: number = 0;
  private strikeOrigin = new THREE.Vector3();

  constructor() {
    this.buildCueStick();
    this.cuePivot.add(this.cueStick);
    this.group.add(this.cuePivot);

    // 1. Primary chalk aiming polyline (dotted white-gold chalk line!)
    const cueLineGeo = new THREE.BufferGeometry();
    cueLineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3));
    const cueLineMat = new THREE.LineDashedMaterial({
      color: REMIX.look.aimLine,
      dashSize: 0.032,
      gapSize: 0.022,
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
    });
    this.cueLine = new THREE.Line(cueLineGeo, cueLineMat);
    this.cueLine.frustumCulled = false;
    this.group.add(this.cueLine);

    // 2. Target ball predicted deflection line (warm brass-gold)
    const targetLineGeo = new THREE.BufferGeometry();
    targetLineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    const targetLineMat = new THREE.LineBasicMaterial({
      color: REMIX.look.targetLine,
      transparent: true,
      opacity: 0.90,
      depthWrite: false,
    });
    this.targetLine = new THREE.Line(targetLineGeo, targetLineMat);
    this.targetLine.frustumCulled = false;
    this.group.add(this.targetLine);

    // 3. Crisp ghost ball contact ring resting flat on felt + subtle translucent ghost sphere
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

  private buildCueStick(): void {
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
      metalness: 0.02,
      clearcoat: 0.85,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.25,
    });
    const matLinen = new THREE.MeshStandardMaterial({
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

    for (const segMat of [matMaple, matEbony, matLinen, matBrass, matFerrule, matChalkTip]) {
      patchParlorBounceMaterial(segMat);
    }

    const addSeg = (xStart: number, xEnd: number, rStart: number, rEnd: number, mat: THREE.Material) => {
      const len = Math.abs(xEnd - xStart);
      const geo = new THREE.CylinderGeometry(rStart, rEnd, len, 18);
      geo.rotateZ(-Math.PI / 2); // top (+Y) points to +X (tip), bottom (-Y) points to -X (butt)
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.x = (xStart + xEnd) * 0.5;
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      this.cueStick.add(mesh);
    };

    // Tip -> Ferrule -> Tapered Maple Shaft -> Brass Joint -> Forearm Ebony -> Linen Grip -> Butt Sleeve -> Brass Bumper
    addSeg( 0.000, -0.008, 0.0056, 0.0062, matChalkTip);
    addSeg(-0.008, -0.028, 0.0062, 0.0065, matFerrule);
    addSeg(-0.028, -0.740, 0.0065, 0.0108, matMaple);
    addSeg(-0.740, -0.768, 0.0109, 0.0112, matBrass);
    addSeg(-0.768, -0.960, 0.0112, 0.0128, matEbony);
    addSeg(-0.960, -0.972, 0.0129, 0.0130, matBrass);
    addSeg(-0.972, -1.240, 0.0130, 0.0148, matLinen);
    addSeg(-1.240, -1.252, 0.0149, 0.0150, matBrass);
    addSeg(-1.252, -1.460, 0.0150, 0.0162, matEbony);
    addSeg(-1.460, -1.482, 0.0160, 0.0145, matBrass);

    // Subtle 4.6 deg natural elevation tilt so butt clears mahogany rails gracefully!
    this.cueStick.rotation.z = -0.082;
  }

  triggerStrike(cueX: number, cueZ: number, angle: number, power: number): void {
    this.strikeAnim = 1.0;
    this.strikePeakPull = 0.055 + power * 0.30;
    this.strikeAngle = angle;
    this.strikeOrigin.set(cueX, FELT_Y + BALL_RADIUS, cueZ);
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
      // Fast snap forward past contact point (0.14s), then gently fade/retract
      const t = 1 - this.strikeAnim;
      const offset = t < 0.25
        ? THREE.MathUtils.lerp(-this.strikePeakPull - BALL_RADIUS - 0.018, 0.032, t / 0.25)
        : THREE.MathUtils.lerp(0.032, -0.02, (t - 0.25) / 0.75);
      this.cueStick.position.set(offset, 0.0, 0.0);
    } else if (visibleAim) {
      this.cuePivot.visible = true;
      this.cuePivot.position.set(cueX, FELT_Y + BALL_RADIUS, cueZ);
      this.cuePivot.rotation.y = -aimAngle;

      // Subtle breathing idle + crisp linear pull-back with shot power + visible English tip offset!
      const pullDist = BALL_RADIUS + 0.022 + pullPower * 0.32;
      this.cueStick.position.set(
        -pullDist,
        topSpin * BALL_RADIUS * 0.44,
        sideSpin * BALL_RADIUS * 0.44,
      );
    } else {
      this.cuePivot.visible = false;
    }

    // Update honest predictive chalk aiming lines & ghost ball
    if (!visibleAim || !prediction || prediction.cuePath.length < 2) {
      this.cueLine.visible = false;
      this.targetLine.visible = false;
      this.ghostRing.visible = false;
      this.ghostSphere.visible = false;
      this.contactDot.visible = false;
      return;
    }

    const lineY = FELT_Y + 0.0022;
    const pts = prediction.cuePath;
    const arr = new Float32Array(pts.length * 3);
    for (let i = 0; i < pts.length; i++) {
      arr[i * 3 + 0] = pts[i].x;
      arr[i * 3 + 1] = lineY;
      arr[i * 3 + 2] = pts[i].z;
    }
    this.cueLine.geometry.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    this.cueLine.geometry.setDrawRange(0, pts.length);
    this.cueLine.computeLineDistances();
    this.cueLine.visible = true;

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

    if (prediction.targetPath && prediction.targetPath.length >= 2) {
      const tp = prediction.targetPath;
      const tArr = new Float32Array(tp.length * 3);
      for (let i = 0; i < tp.length; i++) {
        tArr[i * 3 + 0] = tp[i].x;
        tArr[i * 3 + 1] = lineY + 0.0008;
        tArr[i * 3 + 2] = tp[i].z;
      }
      this.targetLine.geometry.setAttribute('position', new THREE.BufferAttribute(tArr, 3));
      this.targetLine.geometry.setDrawRange(0, tp.length);
      this.targetLine.visible = true;
    } else {
      this.targetLine.visible = false;
    }
  }
}
