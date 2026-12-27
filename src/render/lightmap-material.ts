import * as THREE from 'three';
import { REMIX } from '../remix.config.ts';
import type { ParlorManifest } from './types.ts';
import { guardPointLights, patchParlorStaticSpecularBounce } from './parlor-bounce.ts';
import { createRainyMidnightWindowMaterial } from './window-shader.ts';
import { batchTableParts, batchTableShadows } from './table-batches.ts';
import { applyFinish, restoreSurfaceUVs, type Finishes } from './surfaces.ts';
import { FELT_Y, TABLE_HALF_D, TABLE_HALF_W } from '../sim/constants.ts';

// The room HDR was captured above the center of the green cloth. Avoid painting
// its reflection on the outside of a rail where a reflected ray misses the bed.
const tableOcclusion = /* glsl */ `
  #if defined(USE_ENVMAP) && defined(RE_IndirectSpecular)
    vec3 point = cameraPosition - vViewPosition * mat3(viewMatrix);
    vec3 ray = reflect(-geometryViewDir, geometryNormal) * mat3(viewMatrix);
    float h = point.y - ${FELT_Y};
    vec2 bedHit = point.xz + ray.xz * (max(0., h) / max(0.001, -ray.y));
    vec2 beyond = abs(bedHit) - vec2(${TABLE_HALF_W}, ${TABLE_HALF_D});
    float miss = smoothstep(-0.015, 0.045, max(max(beyond.x, beyond.y), -h));
    float visibility = 1.0 - 0.96 * miss * smoothstep(0., 0.19, -ray.y);
    radiance *= visibility;
    #ifdef USE_CLEARCOAT
      clearcoatRadiance *= visibility;
    #endif
  #endif
`;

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
  const insidePocket = meshName.includes('PocketWell') || meshName.includes('PocketBase');
  const cabinetFloor = meshName === 'Hero_ApronSkirt';
  const isVase = meshName.includes('ConsoleVase');

  // The mahogany lacquer should have a broad highlight, even at grazing angles.
  if (mat instanceof THREE.MeshPhysicalMaterial) {
    if (isFelt || isLeather || isWall) {
      mat.sheen = 0;
      mat.clearcoat = 0;
    } else if (isMahogany) {
      mat.clearcoat = 0.20;
      mat.clearcoatRoughness = 0.28;
      mat.sheen = 0;
    }
  }

  const normalSign = Math.sign(mat.normalScale.y);
  if (isFelt) {
    mat.color.setRGB(...REMIX.look.clothTint);
    mat.roughness = 1;
    mat.metalness = 0.0;
    mat.envMapIntensity = 0.04;
    mat.lightMapIntensity = lightmapScale * Math.PI * 0.72;
    mat.normalScale.set(0.52, normalSign * 0.52);
  } else if (isLeather) {
    mat.color.setRGB(0.03, 0.018, 0.012);
    mat.roughness = 1;
    mat.metalness = 0.0;
    mat.envMapIntensity = 0.08;
    mat.lightMapIntensity = lightmapScale * Math.PI * 0.28;
  } else if (isBrass) {
    // Keep mother-of-pearl diamonds distinct from the darker pocket castings.
    const sight = mat.name.includes('Sight');
    mat.metalness = sight ? 0.32 : 0.92;
    mat.roughness = sight ? 0.29 : mat.name.includes('Aged') ? 0.55 : 0.41;
    mat.envMapIntensity = 0.75;
    mat.lightMapIntensity = lightmapScale * Math.PI * 0.82;
  } else if (isMahogany) {
    mat.color.setRGB(...REMIX.look.woodTint);
    // Blender's 1K map is already stained. Avoid applying a second dark stain on the rails.
    if (mat.name === 'Hero_Mahogany') mat.color.multiply(new THREE.Color(2.1, 3.2, 4.4));
    mat.metalnessMap = null;
    mat.roughness = 1.0;
    mat.metalness = 0.0;
    mat.envMapIntensity = 0.31;
    mat.lightMapIntensity = lightmapScale * Math.PI * 1.18;
  } else if (isWall) {
    mat.roughness = 0.96;
    mat.envMapIntensity = 0.10;
    mat.normalScale.set(0.24, normalSign * 0.24);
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

  // The linear Cycles masters and local probe receivers share one exposure.
  // Reserve about one stop for the live key and table highlights.
  mat.lightMapIntensity *= 0.5;
  mat.lightMap = lightMap;

  for (const tex of [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.aoMap]) {
    if (tex) {
      tex.anisotropy = lightMap.anisotropy;
    }
  }

  const prevCompile = mat.onBeforeCompile;
  mat.customProgramCacheKey = () =>
    `felt_cycles_lm_v3_${mat.name}_${isFelt ? 'f' : cabinetFloor ? 'floor' : insidePocket ? 'well' : isLeather ? 'l' : isBrass ? 'b' : isMahogany ? 'm' : isWall ? 'w' : 's'}`;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    guardPointLights(shader);

    if (insidePocket) {
      // The live lamp cannot reach the bottom of the narrow leather return.
      // Keep the lip visible and extinguish the specular disk down the tube.
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
        float lip = (cameraPosition - vViewPosition * mat3(viewMatrix)).y;
        outgoingLight *= mix(0.015, 1.0, smoothstep(${FELT_Y - 0.14}, ${FELT_Y}, lip));
        #include <opaque_fragment>
      `);
    }
    if (cabinetFloor) {
      // The cabinet pan crosses the leather tubes 18 cm below the cloth.
      // Its inside face is occluded from the lamp and the room environment.
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
        float up = (geometryNormal * mat3(viewMatrix)).y;
        outgoingLight *= 1.0 - 0.998 * smoothstep(0.25, 0.75, up);
        #include <opaque_fragment>
      `);
    }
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
          ${mat.name.startsWith('Hero_') && (isMahogany || isBrass) ? tableOcclusion : ''}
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
  phone?: { files: Record<string, string>; load: (url: string) => Promise<THREE.Texture> },
): Promise<Record<string, THREE.Texture>> {
  const loader = new THREE.TextureLoader();
  const entries = Object.entries(phone?.files ?? manifest.lightmaps);
  const out: Record<string, THREE.Texture> = {};
  let done = 0;

  await Promise.all(
    entries.map(async ([name, url]) => {
      const tex = await (phone ? phone.load(url) : loader.loadAsync(url));
      // Blender glTF exporter flips V; Blender save_render writes top-down -> flipY = false aligns 1:1
      tex.flipY = false;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.channel = 1; // TEXCOORD_1 (UVMap_LM)
      tex.anisotropy = Math.min(16, maxAnisotropy);
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.generateMipmaps = !phone; // compressed files bring their own
      tex.needsUpdate = true;
      out[name] = tex;
      done++;
      onProgress?.(done, entries.length);
    }),
  );

  return out;
}

// The lathe caps on both faces of the brass rim conceal the bulb. Shade the cap
// itself as a diffuser, matching the camera-ray pass in the reflection bake.
function patchDiffuser(mat: THREE.MeshStandardMaterial, lamp: ParlorManifest['lamps'][number]) {
  const previous = mat.onBeforeCompile.bind(mat);
  const key = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => key + '|diffuser';
  mat.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer);
    shader.uniforms.diffuserCenter = { value: new THREE.Vector2(lamp.position[0], lamp.position[2]) };
    shader.fragmentShader = 'uniform vec2 diffuserCenter;\n' + shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
        vec3 capWorld = cameraPosition - (vec4(vViewPosition, 0.) * viewMatrix).xyz;
        float r = length(capWorld.xz - diffuserCenter);
        vec3 milkGlass = mix(vec3(3.40, 2.50, 1.35), vec3(2.05, 1.58, 0.92), smoothstep(0., 0.19, r));
        float aa = max(0.0005, fwidth(r) * 0.5);
        outgoingLight = mix(milkGlass, outgoingLight, smoothstep(0.192 - aa, 0.192 + aa, r));
        #include <opaque_fragment>
      `,
    );
  };
}

export function applyCyclesLightmapsToParlor(
  root: THREE.Object3D,
  manifest: ParlorManifest,
  lightmaps: Record<string, THREE.Texture>,
  phone = false,
): { lampMeshes: THREE.Object3D[]; windowMaterial: THREE.ShaderMaterial | null; finishes: Finishes } {
  const clonedCache = new Map<string, THREE.Material>();
  const lampMeshes: THREE.Object3D[] = [];
  const finishes: Finishes = { anisotropy: lightmaps.table?.anisotropy ?? 1 };
  let windowMaterial: THREE.ShaderMaterial | null = null;

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const name = obj.name;
    if (name.startsWith('Hero_')) restoreSurfaceUVs(obj.geometry);
    if (obj.material instanceof THREE.MeshStandardMaterial) {
      const { name: surface, map, normalMap, roughnessMap } = obj.material;
      const finish = { map, normalMap, roughnessMap };
      if (surface === 'Hero_Mahogany') finishes.wood = finish;
      if (surface === 'Hero_BrushedBrass') finishes.brass = finish;
      if (surface === 'Hero_PocketLeather') finishes.hide = finish;
      if (surface === 'Hero_EmeraldLampGlass') finishes.polish = finish;
      for (const texture of [map, normalMap, roughnessMap]) {
        if (texture) texture.anisotropy = finishes.anisotropy;
      }
    }

    if (name.startsWith('Hero_BilliardLamp') || name.startsWith('Hero_LampBulb')) {
      lampMeshes.push(obj);
    }

    // Keep the luminous filaments and milk glass emissive with the GLB's polished finish.
    if (name.startsWith('Hero_LampBulb') || name.includes('ShadeIn')) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      if (obj.material instanceof THREE.MeshStandardMaterial) {
        const mat = obj.material;
        if (name.includes('ShadeIn')) mat.emissive.setRGB(2.05, 1.58, 0.92);
        else mat.emissive.setRGB(3.4, 2.5, 1.35);
        mat.emissiveIntensity = 1;
        mat.color.setScalar(0.08);
        mat.envMapIntensity = 0.15;
      }
      return;
    }

    // Outer flared emerald banker-glass shades -> glossy translucent emerald glow!
    if (name.includes('ShadeOut')) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      const glass = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(REMIX.look.lampGlass),
        emissive: new THREE.Color(REMIX.look.lampGlassGlow),
        emissiveIntensity: 0.92,
        roughness: 0.15,
        metalness: 0.04,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        envMapIntensity: 1.4,
      });
      applyFinish(glass, finishes.polish, 0.27);
      obj.material = glass;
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
      windowMaterial = createRainyMidnightWindowMaterial(phone);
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
      const bucket = name === 'Hero_ApronSkirt' ? 'floor' :
        name.includes('TableFelt') || name.includes('Cushion')
          ? 'felt'
          : name.includes('PocketWell') || name.includes('PocketBase')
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
      const rim = /^Hero_BilliardLamp_Rim_(\d+)$/.exec(name);
      const cacheKey = `${srcMat.uuid}::${atlasName}::${bucket}::${isMatteStatic ? 'm' : 'g'}::${rim?.[1] ?? ''}`;
      const existing = clonedCache.get(cacheKey);
      if (existing) return existing;

      const mat = srcMat.clone();
      patchCyclesLightmapMaterial(mat, lmTex, manifest.lightmapScale, name);
      // Chain subtle specular-only spatial bounce AFTER Cycles lightmap patching on glossy/metallic
      // static parlor surfaces (never on matte felt or pocket leather, and zero diffuse double-counting).
      if (!isMatteStatic) {
        patchParlorStaticSpecularBounce(mat);
      }
      if (rim && manifest.lamps[+rim[1]]) patchDiffuser(mat, manifest.lamps[+rim[1]]);
      clonedCache.set(cacheKey, mat);
      return mat;
    };

    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map(applyMat);
    } else {
      obj.material = applyMat(obj.material);
    }
  });

  // Three sorts opaque meshes by material before depth. Keep the moving
  // balls and cue at order 0 so they can occlude the table, then the room.
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj.renderOrder !== 0) return;
    const mat = obj.material;
    if (Array.isArray(mat) || mat.transparent || !mat.depthWrite || !mat.depthTest) return;
    if (mat instanceof THREE.MeshPhysicalMaterial && mat.transmission > 0) return;
    obj.renderOrder = obj.name.startsWith('Hero_') ? 1 : 2;
  });
  batchTableParts(root);
  batchTableShadows(root);

  return { lampMeshes, windowMaterial, finishes };
}
