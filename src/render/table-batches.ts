import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Only fixed fittings in the parlor export. The pendant meshes are hidden
// individually by the camera, even when they share the same brass material.
const fitting = /^Hero_(?:PocketWell|PocketBase|Cushion|Rail|Sight|BrassCorner|BrassSide|ApronWall|ApronBrass|ApronPanel|MakerPlaque|LegWood|LegFoot|LegCap)/;
// Keep trim on each wall separate for close-up views. In particular, never
// combine ceiling beams or the far wall with furniture around the table.
function batchRegion(name: string) {
  if (fitting.test(name)) return 'table';
  const trim = /^Arch_(?:Wainscot|WainPanel|ChairRail|Baseboard|Crown)([NSEW])/.exec(name);
  if (trim) return trim[1];
  if (/^Arch_(?:Win|North)/.test(name)) return 'N';
  if (name.startsWith('Arch_Beam')) return 'ceiling';
  return null;
}

const identity = new THREE.Matrix4();
const layout = { position: 3, normal: 3, uv: 2, uv1: 2 };

function canBatch(mesh: THREE.Mesh): mesh is THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> {
  const { geometry, material } = mesh;
  if (mesh.constructor !== THREE.Mesh || mesh.children.length || mesh.animations.length) return false;
  if (!(material instanceof THREE.MeshStandardMaterial) || !material.lightMap || material.transparent ||
      !material.depthWrite || !material.depthTest || (material instanceof THREE.MeshPhysicalMaterial && material.transmission > 0)) return false;
  if (mesh.customDepthMaterial || mesh.customDistanceMaterial || !mesh.matrixWorldAutoUpdate ||
      mesh.onBeforeRender !== THREE.Mesh.prototype.onBeforeRender || mesh.onAfterRender !== THREE.Mesh.prototype.onAfterRender ||
      mesh.onBeforeShadow !== THREE.Mesh.prototype.onBeforeShadow || mesh.onAfterShadow !== THREE.Mesh.prototype.onAfterShadow) return false;
  // The exported vertices are already in the parent's coordinates. Do not
  // rebake transforms, renormalize normals or change triangle winding.
  if (!mesh.matrix.equals(identity) || mesh.matrixWorld.determinant() <= 0) return false;
  if (!geometry.index || geometry.index.usage !== THREE.StaticDrawUsage || geometry.groups.length ||
      geometry.drawRange.start !== 0 || geometry.drawRange.count < geometry.index.count ||
      Object.keys(geometry.morphAttributes).length || Object.keys(geometry.attributes).length !== 4) return false;
  return Object.entries(layout).every(([name, size]) => {
    const a = geometry.attributes[name];
    return a instanceof THREE.BufferAttribute && a.itemSize === size && a.array instanceof Float32Array &&
      !a.normalized && a.gpuType === THREE.FloatType && a.usage === THREE.StaticDrawUsage;
  });
}

/** Run once on the loaded parlor, after material/atlas assignment and before first draw. */
export function batchTableParts(root: THREE.Object3D): void {
  const batches = new Map<string, THREE.Mesh[]>();
  root.updateWorldMatrix(true, true);
  root.traverseVisible(mesh => {
    if (!(mesh instanceof THREE.Mesh) || !mesh.parent || !canBatch(mesh)) return;
    const region = batchRegion(mesh.name);
    if (!region) return;
    const key = [region, mesh.parent.id, mesh.material.uuid, mesh.castShadow, mesh.receiveShadow,
      mesh.layers.mask, mesh.renderOrder, mesh.frustumCulled].join(':');
    const parts = batches.get(key);
    if (parts) parts.push(mesh);
    else batches.set(key, [mesh]);
  });

  const retired = new Set<THREE.BufferGeometry>();
  for (const parts of batches.values()) {
    if (parts.length < 2) continue;
    const merged = mergeGeometries(parts.map(part => part.geometry));
    if (!merged) continue;
    for (const part of parts) retired.add(part.geometry);
    parts[0].geometry = merged;
    for (const part of parts.slice(1)) part.removeFromParent();
  }

  // GLTFLoader can share a geometry with another, unbatched node.
  root.traverse(obj => {
    if ('geometry' in obj && obj.geometry instanceof THREE.BufferGeometry) retired.delete(obj.geometry);
  });
  for (const geometry of retired) geometry.dispose();
}

/**
 * In Three r186 the main and shadow passes both test the view camera's
 * layers. Keep those layers intact and accept only the key light's frustum.
 * Its directional shadow is attached to the scene after the parlor loads.
 */
class TableCaster extends THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  private key?: THREE.DirectionalLight;

  intersectsFrustum(frustum: THREE.Frustum): boolean {
    if (!this.key) {
      let scene: THREE.Object3D = this;
      while (scene.parent) scene = scene.parent;
      this.key = scene.children.find((light): light is THREE.DirectionalLight =>
        light instanceof THREE.DirectionalLight && light.castShadow);
    }
    return this.key?.shadow.getFrustum() === frustum;
  }
}

/** Combine only fixed, opaque depth submissions. The visible meshes retain
 * their own culling bounds, materials, receiveShadow flags and UV sets. */
export function batchTableShadows(root: THREE.Object3D): TableCaster | null {
  root.updateWorldMatrix(true, true);
  const groups = new Map<string, { parts: THREE.Mesh[]; depthSide: THREE.Side }>();
  root.traverseVisible(mesh => {
    if (!(mesh instanceof THREE.Mesh) || !mesh.parent || !mesh.castShadow || !canBatch(mesh)) return;
    if (!fitting.test(mesh.name) && !/^Hero_(ApronSkirt|RelicTray|RelicTrayTrim)$/.test(mesh.name)) return;
    const mat = mesh.material;
    if (!mat.visible || mat.wireframe || mat.alphaTest || mat.alphaHash || mat.alphaToCoverage ||
        mat.displacementMap || mat.clipShadows || mat.clippingPlanes?.length) return;
    // PCF uses the opposite side unless overridden. The exported table is
    // double-sided, so it must retain both windings in the depth pass.
    const depthSide = mat.shadowSide ?? (mat.side === THREE.FrontSide ? THREE.BackSide :
      mat.side === THREE.BackSide ? THREE.FrontSide : THREE.DoubleSide);
    const key = [mesh.parent.id, mesh.layers.mask, depthSide].join(':');
    const group = groups.get(key);
    if (group) group.parts.push(mesh);
    else groups.set(key, { parts: [mesh], depthSide });
  });
  const batch = [...groups.values()].sort((a, b) => b.parts.length - a.parts.length)[0];
  if (!batch || batch.parts.length < 2) return null;
  // The temporary views reference the existing buffers. Only positions and
  // rebased indices are copied into the combined depth geometry.
  const merged = mergeGeometries(batch.parts.map(({ geometry }) => new THREE.BufferGeometry()
    .setAttribute('position', geometry.attributes.position).setIndex(geometry.index)));
  if (!merged) return null;
  const first = batch.parts[0];
  const caster = new TableCaster(merged, new THREE.MeshBasicMaterial({
    side: THREE.FrontSide, shadowSide: batch.depthSide,
    // The initial shader warm-up forces all meshes past frustum culling.
    colorWrite: false, depthWrite: false,
  }));
  caster.name = 'TableShadow';
  caster.castShadow = true;
  caster.layers.mask = first.layers.mask;
  first.parent!.add(caster);
  for (const mesh of batch.parts) mesh.castShadow = false;
  return caster;
}
