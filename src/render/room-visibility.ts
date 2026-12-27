import * as THREE from 'three';

/** The default bounding spheres of long walls and ceiling beams reach well
 * into the play area. Test their tighter world bounds once per camera move.
 * Only static leaf meshes without shadow or individual visibility controls
 * belong here. The table, lamps, live effects and cue keep normal culling. */
export class RoomVisibility {
  private readonly fixtures: { mesh: THREE.Mesh; bounds: THREE.Box3 }[] = [];
  private readonly frustum = new THREE.Frustum();
  private readonly projection = new THREE.Matrix4();
  private readonly previous = new THREE.Matrix4().multiplyScalar(0);

  constructor(root: THREE.Object3D) {
    root.traverseVisible(mesh => {
      if (!(mesh instanceof THREE.Mesh) || mesh.constructor !== THREE.Mesh ||
          mesh.children.length || mesh.castShadow || !mesh.frustumCulled || mesh.animations.length ||
          !/^(?:Arch_|Prop_|WindowGlass)/.test(mesh.name)) return;
      const bounds = new THREE.Box3().setFromObject(mesh).expandByScalar(0.001);
      this.fixtures.push({ mesh, bounds });
    });
  }

  update(camera: THREE.Camera) {
    // Shader warm-up temporarily disables culling for the whole scene.
    if (!this.fixtures[0]?.mesh.frustumCulled) return;
    this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (this.previous.equals(this.projection)) return;
    this.previous.copy(this.projection);
    this.frustum.setFromProjectionMatrix(this.projection);
    for (const { mesh, bounds } of this.fixtures) mesh.visible = this.frustum.intersectsBox(bounds);
  }
}
