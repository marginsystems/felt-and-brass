import * as THREE from 'three';
import { FELT_Y } from '../sim/constants.ts';

export type CameraViewMode = 'title' | 'aim' | 'overhead' | 'follow' | 'cinematic';

/**
 * Smooth Parlor Billiards Camera Controller:
 *  - 'title': lush slow architectural beauty orbit showcasing emerald pendant lamp + glossy balls
 *  - 'aim': authentic low-angle player view behind the cue ball (gracefully avoids walls/rails)
 *  - 'overhead': unobstructed top-down tactical table view (automatically hides Hero_BilliardLamp)
 *  - 'follow': smooth elevated gallery tracking during live shots
 *  - 'cinematic': brief dramatic zoom-in + slow-mo highlight on shatters, multi-banks, & multi-pots!
 */
export class ParlorCameraRig {
  readonly camera: THREE.PerspectiveCamera;
  private readonly lampMeshes: THREE.Object3D[];

  userWantsOverhead: boolean = false;
  mode: CameraViewMode = 'title';

  private readonly curPos = new THREE.Vector3(-2.85, 1.62, 2.05);
  private readonly curTarget = new THREE.Vector3(0.1, 1.0, 0.0);
  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredTarget = new THREE.Vector3();

  private cinematicTimer: number = 0;
  private readonly cinematicFocus = new THREE.Vector3();
  private shakeStrength: number = 0;

  constructor(camera: THREE.PerspectiveCamera, lampMeshes: THREE.Object3D[]) {
    this.camera = camera;
    this.lampMeshes = lampMeshes;
    this.camera.position.copy(this.curPos);
    this.camera.lookAt(this.curTarget);
  }

  triggerCinematicPunch(x: number, z: number, duration = 0.85, shake = 0.012): void {
    this.cinematicFocus.set(x, FELT_Y + 0.04, z);
    this.cinematicTimer = Math.max(this.cinematicTimer, duration);
    this.shakeStrength = Math.max(this.shakeStrength, shake);
  }

  addShake(amount: number): void {
    this.shakeStrength = Math.min(0.035, this.shakeStrength + amount);
  }

  snapImmediate(pos: THREE.Vector3, target: THREE.Vector3, fov: number, hideLamp = false): void {
    this.curPos.copy(pos);
    this.curTarget.copy(target);
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    this.camera.position.copy(pos);
    this.camera.lookAt(target);
    this.setLampVisible(!hideLamp);
  }

  private setLampVisible(visible: boolean): void {
    for (const m of this.lampMeshes) {
      m.visible = visible;
    }
  }

  update(
    dt: number,
    time: number,
    state: {
      isTitle: boolean;
      isDraft: boolean;
      isShooting: boolean;
      cueX: number;
      cueZ: number;
      aimAngle: number;
      pullPower: number;
    },
  ): { focusDistance: number; isOverhead: boolean } {
    if (this.cinematicTimer > 0) {
      this.cinematicTimer = Math.max(0, this.cinematicTimer - dt);
    }
    if (this.shakeStrength > 0) {
      this.shakeStrength = Math.max(0, this.shakeStrength - dt * 0.075);
    }

    let targetFov = 46;
    let hideLamp = false;

    if (state.isTitle) {
      this.mode = 'title';
      // Gorgeous slow architectural parlor orbit framing the 3 glowing emerald pendant shades + full billiards table ABOVE bottom title card!
      const orbitAng = 2.48 + Math.sin(time * 0.14) * 0.28;
      const rad = 3.15;
      this.desiredPos.set(Math.cos(orbitAng) * rad, 1.56 + Math.sin(time * 0.22) * 0.04, Math.sin(orbitAng) * rad * 0.78);
      this.desiredTarget.set(0.10, 0.86, 0.02);
      targetFov = 50;
      hideLamp = false;
    } else if (state.isDraft) {
      this.mode = 'title';
      this.desiredPos.set(-2.35, 1.52, 1.95);
      this.desiredTarget.set(0.0, 0.92, 0.0);
      targetFov = 46;
      hideLamp = false;
    } else if (this.userWantsOverhead) {
      this.mode = 'overhead';
      // Crisp 10-deg tactical overhead view (zero gimbal roll, 100% level horizontal framing of all 6 pockets & brass castings!)
      this.desiredPos.set(0.0, 3.28, 0.46);
      this.desiredTarget.set(0.0, FELT_Y, 0.0);
      targetFov = 42;
      hideLamp = true; // Crisp unobstructed top-down view!
    } else if (this.cinematicTimer > 0 && state.isShooting) {
      this.mode = 'cinematic';
      // Dramatic low-angle side sweep focusing tightly on the shatter/bank/combo action!
      const sideZ = this.cinematicFocus.z >= 0 ? -0.95 : 0.95;
      this.desiredPos.set(
        THREE.MathUtils.clamp(this.cinematicFocus.x * 0.65 - 0.55, -2.5, 2.5),
        FELT_Y + 0.56,
        sideZ,
      );
      this.desiredTarget.copy(this.cinematicFocus);
      targetFov = 40;
      hideLamp = false;
    } else if (state.isShooting) {
      this.mode = 'follow';
      // Elevated parlor gallery view watching the break & bank angles unfold cleanly!
      const dirX = Math.cos(state.aimAngle);
      const dirZ = Math.sin(state.aimAngle);
      this.desiredPos.set(
        THREE.MathUtils.clamp(state.cueX * 0.4 - dirX * 1.95, -3.2, 3.2),
        1.78,
        THREE.MathUtils.clamp(state.cueZ * 0.4 - dirZ * 1.95, -2.4, 2.4),
      );
      this.desiredTarget.set(0.08, FELT_Y + 0.04, 0.0);
      targetFov = 48;
      hideLamp = false;
    } else {
      this.mode = 'aim';
      // Authentic over-the-cue aiming camera with gentle power zoom & zero wall clipping!
      const dx = Math.cos(state.aimAngle);
      const dz = Math.sin(state.aimAngle);
      const backDist = 1.18 - state.pullPower * 0.14;
      const camHeight = 0.48 + state.pullPower * 0.03;

      let px = state.cueX - dx * backDist;
      let pz = state.cueZ - dz * backDist;
      // Keep cleanly inside the parlor walls (ROOM_W/2 = 3.9, ROOM_D/2 = 3.1)
      px = THREE.MathUtils.clamp(px, -3.25, 3.25);
      pz = THREE.MathUtils.clamp(pz, -2.55, 2.55);

      this.desiredPos.set(px, FELT_Y + camHeight, pz);
      this.desiredTarget.set(
        state.cueX + dx * 0.92,
        FELT_Y + 0.03,
        state.cueZ + dz * 0.92,
      );
      targetFov = 46 - state.pullPower * 2.5;
      hideLamp = false;
    }

    const smooth = 1 - Math.exp(-dt * (this.mode === 'overhead' ? 11.5 : this.mode === 'cinematic' ? 6.5 : 5.5));
    this.curPos.lerp(this.desiredPos, smooth);
    this.curTarget.lerp(this.desiredTarget, smooth);

    const fovSmooth = 1 - Math.exp(-dt * 5.0);
    if (Math.abs(this.camera.fov - targetFov) > 0.02) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, fovSmooth);
      this.camera.updateProjectionMatrix();
    }

    // Apply subtle impact camera shake
    this.camera.position.copy(this.curPos);
    if (this.shakeStrength > 0.0005) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeStrength;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeStrength;
      this.camera.position.z += (Math.random() - 0.5) * this.shakeStrength;
    }
    this.camera.lookAt(this.curTarget);

    this.setLampVisible(!hideLamp);

    return {
      focusDistance: this.curPos.distanceTo(this.curTarget),
      isOverhead: this.mode === 'overhead',
    };
  }
}
