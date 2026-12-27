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
  tableInsets: {top: number; bottom: number} | null = null;
  mode: CameraViewMode = 'title';

  private readonly curPos = new THREE.Vector3(-0.74, 0.988, 0.315);
  private readonly curTarget = new THREE.Vector3(-0.34, 0.85, 0.06);
  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredTarget = new THREE.Vector3();

  private cinematicTimer: number = 0;
  private readonly cinematicFocus = new THREE.Vector3();
  private shakeStrength: number = 0;
  private shiftX = 0;
  private shiftY = 0;
  private width = 0;
  private height = 0;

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
    this.camera.clearViewOffset();
    this.shiftX = this.shiftY = 0;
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
      training: boolean;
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

    // WebKit can expose the new viewport for a frame before the resize
    // event updates the canvas. Never classify a new frame by the old aspect.
    const aspect = innerWidth / innerHeight;
    if (this.camera.aspect !== aspect) {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }

    let targetFov = 46;
    let shiftX = 0, shiftY = 0;
    const previous = this.mode;
    let hideLamp = false;

    if (state.isTitle) {
      this.mode = 'title';
      const portrait = this.camera.aspect < 0.9;
      const yaw = 2.57 + Math.sin(time * 0.098) * 0.18;
      const radius = portrait ? 0.68 : 0.47;
      this.desiredPos.set(-0.34 + Math.cos(yaw) * radius, portrait ? 1.064 : 0.985, 0.06 + Math.sin(yaw) * radius);
      this.desiredTarget.set(-0.34, 0.85, 0.06);
      shiftX = portrait ? 0 : innerWidth * THREE.MathUtils.clamp(0.31 - this.camera.aspect * 0.075, 0.154, 0.222);
      shiftY = portrait ? -innerHeight * 0.27 : innerHeight * 0.04;
      targetFov = portrait ? 48 : 32;
      hideLamp = false;
    } else if (state.isDraft) {
      this.mode = 'title';
      this.desiredPos.set(-2.35, 1.52, 1.95);
      this.desiredTarget.set(0.0, 0.92, 0.0);
      targetFov = 46;
      hideLamp = false;
    } else if (this.userWantsOverhead) {
      this.mode = 'overhead';
      // Look down the long axis on phones. Fit the rails in the space between
      // the controls with a symmetric frustum, including short arcade embeds.
      const tall = aspect < 0.9;
      const w = innerWidth, h = innerHeight;
      const compact = h <= 560;
      // Only desktop has a left lesson column. With measured rows the
      // entire lesson lives inside the top inset, even in landscape.
      const left = !this.tableInsets && state.training && !tall
        ? (compact ? Math.max(h <= 340 ? 145 : 174, w * 0.24) + 10 : Math.min(302, w * 0.27) + 22)
        : 0;
      // Keep short-screen estimates until the first layout measurement.
      const top = this.tableInsets?.top ?? (tall
        ? (state.training ? (compact ? 191 : 231) : 153)
        : (compact ? 56 : state.training ? 70 : 140));
      const bottom = this.tableInsets?.bottom ?? (tall
        ? (compact ? 116 : 169)
        : (compact ? (h <= 340 ? 61 : 72) : 131));
      shiftX = left * 0.5;
      shiftY = (top - bottom) * 0.5;
      const verticalSpan = Math.max(
        (tall ? 2.95 : 1.59) * h / Math.max(h - top - bottom, h * 0.34),
        (tall ? 1.61 : 2.99) * h / (w - left));
      const elevation = 2.48;
      this.desiredPos.set(tall ? -0.08 : 0, FELT_Y + elevation, tall ? 0 : 0.08);
      this.desiredTarget.set(0, FELT_Y, 0);
      targetFov = THREE.MathUtils.radToDeg(2 * Math.atan(verticalSpan / (2 * elevation)));
      hideLamp = true;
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
      if (this.camera.aspect < 0.9) {
        // Fit the wider near rail as well as the far corners. Offset the
        // projected center so both ends stay between the HUD and stroke pad.
        this.desiredPos.set(-1.4, FELT_Y + 2.56, 0);
        this.desiredTarget.set(0, FELT_Y, 0);
        const distance = Math.hypot(1.4, 2.56);
        const forward = 1.4 / distance;
        const down = 2.56 / distance;
        const nearDepth = distance - 1.45 * forward - 0.06;
        const nearExtent = (1.45 * down + 0.06) / nearDepth;
        const farExtent = (1.45 * down + 0.06) / (distance + 1.45 * forward - 0.06);
        const top = this.tableInsets?.top ?? (state.training ? 231 : 162);
        const bottom = this.tableInsets?.bottom ?? 107;
        const height = Math.max(innerHeight - top - bottom, innerHeight * 0.36);
        const tangent = Math.max(0.82 / (nearDepth * this.camera.aspect),
          (nearExtent + farExtent) * innerHeight / (2 * height));
        shiftY = (top - bottom) / 2 + (farExtent - nearExtent) * innerHeight / (4 * tangent);
        targetFov = THREE.MathUtils.radToDeg(2 * Math.atan(tangent));
      }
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
      targetFov = (this.camera.aspect < 0.9 ? 54 : 43) - state.pullPower * 1.7;
      hideLamp = false;
    }

    // Cut directly to a plan view. Easing a near-vertical lookAt through
    // the pole spins the cloth under the finger and can reveal a lampshade.
    // Measured HUD insets can arrive a frame later too. Fit the overhead
    // view immediately so that a resize never eases past a side pocket.
    const reframe = this.mode === 'overhead' || this.width !== innerWidth || this.height !== innerHeight ||
      (previous !== this.mode && (state.isTitle || previous === 'overhead'));
    this.width = innerWidth;
    this.height = innerHeight;
    const smooth = reframe ? 1 : 1 - Math.exp(-dt * (this.mode === 'cinematic' ? 6.5 : 5.5));
    this.curPos.lerp(this.desiredPos, smooth);
    this.curTarget.lerp(this.desiredTarget, smooth);

    const fovSmooth = reframe ? 1 : 1 - Math.exp(-dt * 5.0);
    if (Math.abs(this.camera.fov - targetFov) > 0.02) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, fovSmooth);
      this.camera.updateProjectionMatrix();
    }

    // Move the projection into the free rectangle without moving projected
    // tap targets. Camera.project and unproject share the adjusted frustum.
    this.shiftX = reframe ? shiftX : THREE.MathUtils.damp(this.shiftX, shiftX, 12, dt);
    this.shiftY = reframe ? shiftY : THREE.MathUtils.damp(this.shiftY, shiftY, 12, dt);
    if (Math.abs(this.shiftX) + Math.abs(this.shiftY) > 0.1) {
      const view = this.camera.view;
      if (!view?.enabled || view.fullWidth !== innerWidth || view.fullHeight !== innerHeight ||
          view.offsetX !== -this.shiftX || view.offsetY !== -this.shiftY) {
        this.camera.setViewOffset(innerWidth, innerHeight, -this.shiftX, -this.shiftY, innerWidth, innerHeight);
      }
    } else if (this.camera.view?.enabled) {
      this.camera.clearViewOffset();
    }

    // Apply subtle impact camera shake
    this.camera.position.copy(this.curPos);
    if (this.mode !== 'overhead' && this.shakeStrength > 0.0005) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeStrength;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeStrength;
      this.camera.position.z += (Math.random() - 0.5) * this.shakeStrength;
    }
    this.camera.lookAt(this.curTarget);

    this.setLampVisible(!hideLamp && (this.curPos.y < 1.72 || Math.abs(this.curPos.z) > 1 || Math.abs(this.curPos.x) > 1.85));

    return {
      focusDistance: this.curPos.distanceTo(this.curTarget),
      isOverhead: this.mode === 'overhead',
    };
  }
}
