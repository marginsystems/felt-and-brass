import { Mesh, PerspectiveCamera, SphereGeometry, Vector3 } from 'three';
import { BALL_RADIUS } from '../sim/constants.ts';
import { disposeGeometry, type DisposeTracker } from './lifecycle.ts';

/** Select tessellation by projected size, including the extra magnification
 * off axis. The 36×28 sphere's worst chord error at a radius of 36 pixels
 * is under 0.2 px, also sufficient for the 31-texel radius on the key map.
 * Both meshes retain the same smooth normals, radius, UVs and material. */
export class BallDetail {
  readonly close = new SphereGeometry(BALL_RADIUS, 64, 48);
  readonly distant = new SphereGeometry(BALL_RADIUS, 36, 28);
  private eye = new Vector3();

  select(mesh: Mesh, camera: PerspectiveCamera, height: number): void {
    const center = this.eye.setFromMatrixPosition(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
    const depth = -center.z;
    if (depth <= BALL_RADIUS) {
      mesh.geometry = this.close;
      return;
    }
    const focal = height * camera.projectionMatrix.elements[5] * 0.5;
    const pixels = focal * BALL_RADIUS * center.length() / (depth * (depth - BALL_RADIUS));
    // Hysteresis keeps a slow dolly or a small camera shake from alternating meshes.
    const limit = mesh.geometry === this.distant ? 36 : 30;
    mesh.geometry = pixels <= limit ? this.distant : this.close;
  }

  dispose(seen?: DisposeTracker): void {
    if (seen) {
      disposeGeometry(this.close, seen);
      disposeGeometry(this.distant, seen);
    } else {
      this.close.dispose();
      this.distant.dispose();
    }
  }
}
