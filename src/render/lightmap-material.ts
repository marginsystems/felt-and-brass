import * as THREE from 'three';
import { REMIX } from '../remix.config.ts';
import type { ParlorManifest } from './types.ts';
import { patchParlorStaticSpecularBounce } from './parlor-bounce.ts';
import { createRainyMidnightWindowMaterial } from './window-shader.ts';

/**
 * Applies Cycles HDR multi-bounce GI lightmaps onto Three.js MeshStandardMaterials
 * WITHOUT double-lighting diffuse IBL, while keeping live view-dependent parlor
 * specular reflections (with Lagarde/Frostbite specular occlusion) and live overhead shadows.
 */
export function patchCyclesLightmapMaterial(
  mat: THREE.MeshStandardMaterial,
  lightMap: THREE.Texture,
  lightmapScale: number,
  meshName: string,
): void {
  const isFelt = mat.name.includes('EmeraldBaize') || meshName.includes('TableFelt') || meshName.includes('Cushion');
  const isBrass = mat.name.includes('Brass') || mat.name.includes('Sight');
  const isMahogany = mat.name.includes('Mahogany') || mat.name.includes('Wainscoting');
  const isLeather = mat.name.includes('PocketLeather') || meshName.includes('PocketWell') || meshName.includes('PocketBase');
  const isWall = mat.name.includes('ParlorWall') || meshName.includes('Arch_Wall') || meshName.includes('Arch_North');
  const isVase = meshName.includes('ConsoleVase');

  // Strip glTF KHR_materials_sheen / KHR_materials_clearcoat defaults where they cause grazing washout or green/blue mirror tint!
  if (mat instanceof THREE.MeshPhysicalMaterial) {
    if (isFelt) {
      mat.sheen = 0.0;
      mat.clearcoat = 0.0;
    } else if (isMahogany) {
      mat.clearcoat = 0.0;
      mat.sheen = 0.0;
    } else if (isLeather || isWall) {
      mat.clearcoat = 0.0;
      mat.sheen = 0.0;
    }
  }

  // Deep velvety tournament emerald wool baize: zero milky sheen -> sumptuous deep emerald from EVERY angle!
  if (isFelt) {
    mat.color.setRGB(...REMIX.look.clothTint);
    mat.roughnessMap = null;
    mat.roughness = 0.96;
    mat.metalness = 0.0;
    mat.envMapIntensity = 0.04;
    mat.lightMapIntensity = lightmapScale * Math.PI * 0.72;
    if (mat.normalScale) mat.normalScale.set(0.32, 0.32);
  } else if (isLeather || meshName === 'Hero_ApronSkirt') {
    // Deep matte stitched espresso leather pocket wells & under-skirt -> zero specular hotspot inside pocket holes!
    mat.color.setRGB(0.03, 0.018, 0.012);
    mat.roughnessMap = null;
    mat.roughness = 0.96;
    mat.metalness = 0.0;
    mat.envMapIntensity = 0.02;
    mat.lightMapIntensity = lightmapScale * Math.PI * 0.28;
  } else if (isBrass) {
    mat.color.setRGB(0.88, 0.67, 0.28);
    mat.metalness = 0.90;
    mat.roughness = 0.34;
    mat.envMapIntensity = 0.72;
    mat.lightMapIntensity = lightmapScale * Math.PI * 0.82;
  } else if (isMahogany) {
    // Rich dark antique hand-rubbed cherry-mahogany satin wood (clear roughnessMap so it never turns into a green/blue mirror!)
    mat.color.setRGB(...REMIX.look.woodTint);
    mat.roughnessMap = null;
    mat.metalnessMap = null;
    mat.roughness = 0.52;
    mat.metalness = 0.0;
    mat.envMapIntensity = 0.16;
    mat.lightMapIntensity = lightmapScale * Math.PI * 1.18;
  } else if (isWall) {
    mat.roughness = 0.96;
    mat.envMapIntensity = 0.10;
    if (mat.normalScale) mat.normalScale.set(0.24, 0.24);
    mat.lightMapIntensity = lightmapScale * Math.PI * 0.82;
  } else if (isVase) {
    mat.color.setRGB(0.72, 0.68, 0.60);
    mat.roughness = 0.42;
    mat.envMapIntensity = 0.32;
    mat.lightMapIntensity = lightmapScale * Math.PI * 0.56;
  } else {
    mat.envMapIntensity = mat.name.includes('Parquet') ? 0.48 : 0.40;
    mat.lightMapIntensity = lightmapScale * Math.PI * 0.94;
  }

  mat.lightMap = lightMap;

  for (const tex of [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.aoMap]) {
    if (tex) {
      tex.anisotropy = 16;
    }
  }

  const prevCompile = mat.onBeforeCompile;
  mat.customProgramCacheKey = () =>
    `felt_cycles_lm_v3_${mat.name}_${isFelt ? 'f' : isLeather ? 'l' : isBrass ? 'b' : isMahogany ? 'm' : isWall ? 'w' : 's'}`;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);

    const needle = '#include <lights_fragment_maps>';
    if (shader.fragmentShader.includes(needle)) {
      shader.fragmentShader = shader.fragmentShader.replace(
        needle,
        `
        #include <lights_fragment_maps>
        #ifdef USE_LIGHTMAP
          // Cycles lightMap IS our exact path-traced diffuse GI (pendant bounce + sconces + dusk window);
          // zeroing iblIrradiance prevents uniform envMap diffuse from washing out parlor depth.
          iblIrradiance = vec3( 0.0 );

          // Frostbite specular occlusion grounded by local Cycles irradiance
          vec3 cyclesDiffuse = lightMapIrradiance * RECIPROCAL_PI;
          float lmLum = dot( cyclesDiffuse, vec3( 0.2126, 0.7152, 0.0722 ) );
          float localVis = clamp( pow( lmLum * 1.25 + 0.04, 0.56 ), 0.06, 1.0 );
          float dotNV_lm = saturate( dot( geometryNormal, geometryViewDir ) );
          float specOcc = computeSpecularOcclusion( dotNV_lm, localVis, material.roughness );
          float metalLift = mix( specOcc, mix( specOcc, 1.0, 0.55 ), material.metalness );
          radiance *= clamp( metalLift * ( 0.76 + 0.45 * clamp( lmLum, 0.0, 1.4 ) ), 0.06, 1.45 );
        #endif
        `,
      );
    }
  };
  mat.needsUpdate = true;
}

export async function loadCyclesLightMaps(
  manifest: ParlorManifest,
  maxAnisotropy: number,
  onProgress?: (loaded: number, total: number) => void,
): Promise<Record<string, THREE.Texture>> {
  const loader = new THREE.TextureLoader();
  const entries = Object.entries(manifest.lightmaps);
  const out: Record<string, THREE.Texture> = {};
  let done = 0;

  await Promise.all(
    entries.map(async ([name, url]) => {
      const tex = await loader.loadAsync(url);
      // Blender glTF exporter flips V; Blender save_render writes top-down -> flipY = false aligns 1:1
      tex.flipY = false;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.channel = 1; // TEXCOORD_1 (UVMap_LM)
      tex.anisotropy = Math.min(16, maxAnisotropy);
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.generateMipmaps = true;
      tex.needsUpdate = true;
      out[name] = tex;
      done++;
      onProgress?.(done, entries.length);
    }),
  );

  return out;
}

export function applyCyclesLightmapsToParlor(
  root: THREE.Object3D,
  manifest: ParlorManifest,
  lightmaps: Record<string, THREE.Texture>,
): { lampMeshes: THREE.Object3D[]; windowMaterial: THREE.ShaderMaterial | null } {
  const clonedCache = new Map<string, THREE.Material>();
  const lampMeshes: THREE.Object3D[] = [];
  let windowMaterial: THREE.ShaderMaterial | null = null;

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const name = obj.name;

    if (name.startsWith('Hero_BilliardLamp') || name.startsWith('Hero_LampBulb')) {
      lampMeshes.push(obj);
    }

    // Glowing tungsten bulbs inside the 3 emerald pendant shades -> selective HDR bloom!
    if (name.startsWith('Hero_LampBulb')) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.material = new THREE.MeshBasicMaterial({
        color: new THREE.Color(3.4, 2.5, 1.35),
      });
      return;
    }

    // Warm milk-glass inner reflector cones of the 3 billiard shades
    if (name.includes('ShadeIn')) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.material = new THREE.MeshBasicMaterial({
        color: new THREE.Color(2.05, 1.58, 0.92),
      });
      return;
    }

    // Outer flared emerald banker-glass shades -> glossy translucent emerald glow!
    if (name.includes('ShadeOut')) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.material = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(REMIX.look.lampGlass),
        emissive: new THREE.Color(REMIX.look.lampGlassGlow),
        emissiveIntensity: 0.92,
        roughness: 0.10,
        metalness: 0.04,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        envMapIntensity: 1.4,
      });
      return;
    }

    // Glowing wall sconce glass globes
    if (name.includes('SconceShade')) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.material = new THREE.MeshBasicMaterial({
        color: new THREE.Color(2.2, 1.45, 0.68),
      });
      return;
    }

    // Atmospheric rainy midnight Victorian skyline & wet glass pane
    if (name.startsWith('WindowGlass')) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      windowMaterial = createRainyMidnightWindowMaterial();
      obj.material = windowMaterial;
      return;
    }

    // Felt & cushions receive crisp live ball/cue shadows; only table rails/props cast where appropriate
    if (name.includes('TableFelt') || name.includes('PocketWell') || name.includes('PocketBase')) {
      obj.castShadow = false;
      obj.receiveShadow = true;
    } else if (name.startsWith('Hero_BilliardLamp')) {
      obj.castShadow = false;
      obj.receiveShadow = false;
    } else if (name.startsWith('Hero_')) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    } else {
      obj.castShadow = false;
      obj.receiveShadow = false;
    }

    // Lookup lightmap atlas
    let atlasName = manifest.meshAtlasMap[name];
    if (!atlasName) {
      const base = name.replace(/_\d+$/, '');
      atlasName = manifest.meshAtlasMap[base];
    }
    if (!atlasName && obj.parent) {
      atlasName = manifest.meshAtlasMap[obj.parent.name];
    }

    const lmTex = atlasName ? lightmaps[atlasName] : undefined;
    if (!lmTex || !obj.geometry.attributes.uv1) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial) {
          m.envMapIntensity = 0.85;
        }
      }
      return;
    }

    const applyMat = (srcMat: THREE.Material): THREE.Material => {
      if (!(srcMat instanceof THREE.MeshStandardMaterial)) return srcMat;
      const bucket =
        name.includes('TableFelt') || name.includes('Cushion')
          ? 'felt'
          : name.includes('PocketWell') || name.includes('PocketBase') || name === 'Hero_ApronSkirt'
            ? 'leather'
            : name.includes('ConsoleVase')
              ? 'vase'
              : 'std';
      const isMatteStatic =
        bucket === 'felt' ||
        bucket === 'leather' ||
        srcMat.name.includes('ParlorWall') ||
        name.includes('Arch_Wall') ||
        name.includes('Arch_North') ||
        name.includes('Arch_Ceiling') ||
        name.includes('Arch_Drape') ||
        name.includes('Arch_ParlorRug');
      const cacheKey = `${srcMat.uuid}::${atlasName}::${bucket}::${isMatteStatic ? 'm' : 'g'}`;
      const existing = clonedCache.get(cacheKey);
      if (existing) return existing;

      const mat = srcMat.clone();
      patchCyclesLightmapMaterial(mat, lmTex, manifest.lightmapScale, name);
      // Chain subtle specular-only spatial bounce AFTER Cycles lightmap patching on glossy/metallic
      // static parlor surfaces (never on matte felt or pocket leather, and zero diffuse double-counting).
      if (!isMatteStatic) {
        patchParlorStaticSpecularBounce(mat);
      }
      clonedCache.set(cacheKey, mat);
      return mat;
    };

    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map(applyMat);
    } else {
      obj.material = applyMat(obj.material);
    }
  });

  return { lampMeshes, windowMaterial };
}
