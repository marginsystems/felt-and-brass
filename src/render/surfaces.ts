import * as THREE from 'three';

/** These maps already live in the Blender export. Share them with movable pieces. */
export type Finish = Pick<THREE.MeshStandardMaterial, 'map' | 'normalMap' | 'roughnessMap'>;
export interface Finishes {
  wood?: Finish;
  brass?: Finish;
  hide?: Finish;
  polish?: Finish;
  anisotropy: number;
}

/**
 * The original untextured brass castings and lathe caps were exported with a
 * single UV per face. Reuse the unfolded Cycles chart wherever a vertex is
 * used only by collapsed faces. A valid neighbour always keeps its authored UV.
 */
export function restoreSurfaceUVs(geometry: THREE.BufferGeometry) {
  const { uv, uv1 } = geometry.attributes;
  if (!uv || !uv1) return;
  const { index } = geometry;
  const count = index?.count ?? uv.count;
  const collapsed = 1, mapped = 2;
  const usage = new Uint8Array(uv.count);
  for (let i = 0; i < count; i += 3) {
    const a = index?.getX(i) ?? i;
    const b = index?.getX(i + 1) ?? i + 1;
    const c = index?.getX(i + 2) ?? i + 2;
    const dx = uv.getX(b) - uv.getX(a), dy = uv.getY(b) - uv.getY(a);
    const area = dx * (uv.getY(c) - uv.getY(a)) - dy * (uv.getX(c) - uv.getX(a));
    const flag = Math.abs(area) < 1e-12 ? collapsed : mapped;
    usage[a] |= flag;
    usage[b] |= flag;
    usage[c] |= flag;
  }
  // Roughly one 1K repeat per quarter metre on the 2K table atlas.
  let repaired = false;
  for (let v = 0; v < usage.length; v++) {
    if (usage[v] !== collapsed) continue;
    uv.setXY(v, uv1.getX(v) * 20, uv1.getY(v) * 20);
    repaired = true;
  }
  if (repaired) uv.needsUpdate = true;
}

export function applyFinish(mat: THREE.MeshStandardMaterial, finish: Finish | undefined, strength: number) {
  if (!finish) return;
  // Keep painted surfaces (e.g. ball numbers) and use the GLB's microscopic finish.
  mat.map ??= finish.map;
  mat.normalMap = finish.normalMap;
  mat.roughnessMap = finish.roughnessMap;
  // GLTFLoader leaves flipY false. Like the table, these meshes use derivative tangents.
  mat.normalScale.set(strength, -strength);
  mat.needsUpdate = true;
}

/** Neutralize the red stain of the table wood so the cue can have its own pigment. */
export function cueWood(mat: THREE.MeshPhysicalMaterial) {
  mat.customProgramCacheKey = () => 'cue-grain-v1';
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
      #include <map_fragment>
      #ifdef USE_MAP
        // The exported wood's red channel averages 0.012 linear. Keep the
        // grain and small nicks without amplifying the near-black blue channel.
        float grain = clamp(1.0 + (sampledDiffuseColor.r - 0.012) * 48.0, 0.58, 1.40);
        diffuseColor.rgb = diffuse * grain;
      #endif
    `);
  };
}

/** Fit the original 0.6 m tile to the taper, with grain running down the cue. */
export function fitCueWood(mat: THREE.MeshPhysicalMaterial, finish: Finish | undefined, width: number, length: number) {
  if (!finish) return;
  const fit = (tex: THREE.Texture | null) => {
    if (!tex) return null;
    const tile = tex.clone(); // Same image as the rails, independent UV transform.
    tile.repeat.set(width / 0.6, length / 0.6);
    tile.offset.set(0.42, 0);
    return tile;
  };
  applyFinish(mat, { map: fit(finish.map), normalMap: fit(finish.normalMap), roughnessMap: fit(finish.roughnessMap) }, 0.46);
  mat.roughness = 0.78;
}
