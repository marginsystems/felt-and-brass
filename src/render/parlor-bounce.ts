import * as THREE from 'three';
import { patchLightfieldShader } from './lightfield.ts';
import {
  BOUNCE_FRAGMENT_BODY,
  BOUNCE_FRAGMENT_HEADER,
  BOUNCE_SHADER,
  BOUNCE_VERTEX_BODY,
  BOUNCE_VERTEX_DECLARATION,
  createBounceArrival,
  type BounceScene,
  type BounceStats,
} from '../three-kit/bounce-light/index.ts';
import {
  BOUNCE_THREE,
  clearBounceVolume,
  createBounceUniforms,
  installBounceVolume,
  patchBounceShader,
  setBounceStrength,
  setBounceWetness,
  type BounceGpuVolume,
  type BounceShaderTarget,
  type BounceUniforms,
} from '../three-kit/bounce-light/three-adapter.ts';
import {
  bakeBounceLightAsync,
  type BounceBakeAsyncOptions,
} from '../three-kit/bounce-light/worker-client.ts';

export const PARLOR_BOUNCE_CONFIG = {
  arrivalSeconds: 0.65,
  diffuseGain: 1.05,
  ambientFloor: 0.04,
  specularGain: 0.46,
  wetSpecularBoost: 1.0,
  wetRoadSheen: 0.0,
  clearcoatGain: 0.44,
  wetness: 0.0,
  dynamicHorizontalOffset: 0.04,
  dynamicVerticalUpOffset: 0.015,
  staticSpecularGain: 0.44,
  staticClearcoatGain: 0.36,
  staticHorizontalOffset: 0.14,
  staticVerticalOffset: 0.08,
  dynamicProgramKey: 'parlor-bounce-field-v1',
  staticSpecularProgramKey: 'parlor-static-spec-bounce',
} as const;

export const PARLOR_BOUNCE_UNIFORMS: BounceUniforms = createBounceUniforms({
  diffuseGain: PARLOR_BOUNCE_CONFIG.diffuseGain,
  ambientFloor: PARLOR_BOUNCE_CONFIG.ambientFloor,
  specularGain: PARLOR_BOUNCE_CONFIG.specularGain,
  wetSpecularBoost: PARLOR_BOUNCE_CONFIG.wetSpecularBoost,
  wetRoadSheen: PARLOR_BOUNCE_CONFIG.wetRoadSheen,
  clearcoatGain: PARLOR_BOUNCE_CONFIG.clearcoatGain,
});

const OUTDOOR_SAMPLE_OFFSET_LINE = `  vec3 bounceSampleAt = vBounceWorld + bounceGeoN * mix( ${BOUNCE_SHADER.sampleOffset.toFixed(2)}, ${BOUNCE_SHADER.groundSampleOffset.toFixed(2)}, abs( bounceGeoN.y ) );`;
const PARLOR_DYNAMIC_SAMPLE_OFFSET_LINE = `  vec3 bounceSampleAt = vBounceWorld + vec3( bounceGeoN.x * ${PARLOR_BOUNCE_CONFIG.dynamicHorizontalOffset.toFixed(3)}, max( 0.0, bounceGeoN.y ) * ${PARLOR_BOUNCE_CONFIG.dynamicVerticalUpOffset.toFixed(3)}, bounceGeoN.z * ${PARLOR_BOUNCE_CONFIG.dynamicHorizontalOffset.toFixed(3)} );`;

const dynamicBody = BOUNCE_FRAGMENT_BODY.replace(OUTDOOR_SAMPLE_OFFSET_LINE, PARLOR_DYNAMIC_SAMPLE_OFFSET_LINE);

// Three r186 sets visible from the attenuated point-light color. Skip the
// physical BRDF outside each light's reach or when the pocket glow is off.
// Keep the guard inside the point-light loop so Three can still unroll it.
const parlorLights = THREE.ShaderChunk.lights_fragment_begin.replace(
  /(getPointLightInfo\([^}]*?)RE_Direct\(/,
  '$1if ( directLight.visible ) RE_Direct(',
);

export function guardPointLights(shader: BounceShaderTarget): void {
  shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_begin>', parlorLights);
}

const PARLOR_STATIC_SPECULAR_FRAGMENT_BODY: string = [
  `if ( uBounceStrength > ${BOUNCE_SHADER.minStrength.toFixed(3)} ) {`,
  '  vec3 bounceGeoN = normalize( ( vec4( nonPerturbedNormal, 0.0 ) * viewMatrix ).xyz );',
  '  vec3 bounceWorldN = normalize( ( vec4( geometryNormal, 0.0 ) * viewMatrix ).xyz );',
  `  vec3 bounceSampleAt = vBounceWorld + bounceGeoN * mix( ${PARLOR_BOUNCE_CONFIG.staticHorizontalOffset.toFixed(2)}, ${PARLOR_BOUNCE_CONFIG.staticVerticalOffset.toFixed(2)}, abs( bounceGeoN.y ) );`,
  '  vec4 bounceIrradTap;',
  '  vec4 bounceDirTap;',
  '  float bounceTop = sampleBounceVolumeGpu( bounceSampleAt, bounceIrradTap, bounceDirTap );',
  `  if ( bounceTop > ${BOUNCE_SHADER.minTopAtten.toFixed(4)} ) {`,
  '    vec3 bounceIrrad = bounceIrradTap.rgb * bounceIrradTap.rgb * uBounceParams.y * bounceTop;',
  '    vec3 bounceDirVec = clamp( ( bounceDirTap.rgb * 255.0 - 128.0 ) / 127.0, -1.0, 1.0 );',
  '    float bounceDirLen = min( length( bounceDirVec ), 1.0 );',
  `    vec3 bounceDominant = bounceDirLen > ${BOUNCE_SHADER.minDirLen.toFixed(3)} ? bounceDirVec / bounceDirLen : vec3( 0.0, 1.0, 0.0 );`,
  '    float bounceSmooth = clamp( 1.0 - roughnessFactor, 0.0, 1.0 );',
  '    vec3 bounceViewWorld = normalize( ( vec4( geometryViewDir, 0.0 ) * viewMatrix ).xyz );',
  '    vec3 bounceRefl = reflect( -bounceViewWorld, bounceWorldN );',
  `    float bounceSpecPow = mix( ${BOUNCE_SHADER.specPowerMin.toFixed(1)}, ${BOUNCE_SHADER.specPowerMax.toFixed(1)}, bounceSmooth );`,
  '    float bounceSpecLobe = pow( max( dot( bounceRefl, bounceDominant ), 0.0 ), bounceSpecPow );',
  `    float bounceSpecIso = mix( ${BOUNCE_SHADER.specIsoFloor.toFixed(2)}, bounceSpecLobe, bounceDirLen );`,
  `    float bounceFresnel = ${BOUNCE_SHADER.fresnelBase.toFixed(2)} + ${BOUNCE_SHADER.fresnelScale.toFixed(2)} * pow( max( 1.0 - max( dot( bounceWorldN, bounceViewWorld ), 0.0 ), 0.0 ), ${BOUNCE_SHADER.fresnelPower.toFixed(1)} );`,
  `    float bounceSpecScale = bounceSmooth * bounceSmooth * ${PARLOR_BOUNCE_CONFIG.staticSpecularGain.toFixed(3)} * bounceFresnel * uBounceStrength;`,
  `    reflectedLight.indirectSpecular += bounceIrrad * mix( material.specularColorBlended, vec3( 1.0 ), ${BOUNCE_SHADER.specTintMix.toFixed(2)} ) * bounceSpecIso * bounceSpecScale;`,
  '    #ifdef USE_CLEARCOAT',
  '      float bounceCoatRough = clamp( 1.0 - material.clearcoatRoughness, 0.0, 1.0 );',
  `      float bounceCoatLobe = pow( max( dot( bounceRefl, bounceDominant ), 0.0 ), mix( ${BOUNCE_SHADER.coatPowerMin.toFixed(1)}, ${BOUNCE_SHADER.coatPowerMax.toFixed(1)}, bounceCoatRough ) );`,
  `      float bounceCoatIso = mix( ${BOUNCE_SHADER.coatIsoFloor.toFixed(2)}, bounceCoatLobe, bounceDirLen );`,
  `      clearcoatSpecularIndirect += bounceIrrad * bounceCoatIso * bounceFresnel * bounceCoatRough * ${PARLOR_BOUNCE_CONFIG.staticClearcoatGain.toFixed(3)} * uBounceStrength;`,
  '    #endif',
  '  }',
  '}',
].join('\n');

export function patchParlorDynamicShader(shader: BounceShaderTarget, uniforms: BounceUniforms): void {
  patchBounceShader(shader, uniforms);
  guardPointLights(shader);
  if (shader.fragmentShader.includes(OUTDOOR_SAMPLE_OFFSET_LINE)) {
    shader.fragmentShader = shader.fragmentShader.replace(
      OUTDOOR_SAMPLE_OFFSET_LINE,
      PARLOR_DYNAMIC_SAMPLE_OFFSET_LINE,
    );
  }
}

export function patchParlorStaticSpecularShader(shader: BounceShaderTarget, uniforms: BounceUniforms): void {
  for (const [name, uniform] of Object.entries(uniforms)) shader.uniforms[name] = uniform;
  if (shader.fragmentShader.includes('sampleBounceVolumeGpu(')) return;
  if (!shader.vertexShader.includes(BOUNCE_THREE.vertexCommon) || !shader.vertexShader.includes(BOUNCE_THREE.vertexProject)) {
    throw new Error('The standard vertex shader lacks the bounce-light anchors');
  }
  if (!shader.fragmentShader.includes(BOUNCE_THREE.fragmentCommon) || !shader.fragmentShader.includes(BOUNCE_THREE.fragmentTotalDiffuse)) {
    throw new Error('The standard fragment shader lacks the bounce-light anchors');
  }
  shader.vertexShader = shader.vertexShader
    .replace(BOUNCE_THREE.vertexCommon, `${BOUNCE_THREE.vertexCommon}\n${BOUNCE_VERTEX_DECLARATION}`)
    .replace(BOUNCE_THREE.vertexProject, `${BOUNCE_THREE.vertexProject}\n${BOUNCE_VERTEX_BODY}`);
  shader.fragmentShader = shader.fragmentShader
    .replace(BOUNCE_THREE.fragmentCommon, `${BOUNCE_THREE.fragmentCommon}\n${BOUNCE_FRAGMENT_HEADER}`)
    .replace(
      BOUNCE_THREE.fragmentTotalDiffuse,
      `${PARLOR_STATIC_SPECULAR_FRAGMENT_BODY}\n${BOUNCE_THREE.fragmentTotalDiffuse}`,
    );
}

const patchedDynamicMaterials = new WeakSet<THREE.MeshStandardMaterial>();
const patchedStaticSpecularMaterials = new WeakSet<THREE.MeshStandardMaterial>();

/**
 * Patches un-lightmapped dynamic PBR materials (billiard balls, cue stick, brass bumper,
 * 3D relic tokens, crystal shatter shards) with full diffuse + specular + clearcoat
 * table probes and 2.5D bounce outside the playing volume.
 */
export function patchParlorBounceMaterial(material: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  if (patchedDynamicMaterials.has(material)) return material;
  patchedDynamicMaterials.add(material);

  const previous = material.onBeforeCompile.bind(material);
  const baseKey = material.customProgramCacheKey();
  const suffix = PARLOR_BOUNCE_CONFIG.dynamicProgramKey;
  const nextKey = baseKey === '' ? suffix : baseKey.includes(suffix) ? baseKey : `${baseKey}|${suffix}`;

  material.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer);
    patchParlorDynamicShader(shader, PARLOR_BOUNCE_UNIFORMS);
    patchLightfieldShader(shader, dynamicBody);
  };
  material.customProgramCacheKey = () => nextKey;
  material.needsUpdate = true;
  return material;
}

/**
 * Patches glossy/metallic Cycles-lightmapped static parlor materials with specular-only
 * spatial bounce (ZERO indirectDiffuse addition so Cycles path-traced diffuse GI is never
 * double-counted). Always call AFTER patchCyclesLightmapMaterial so both onBeforeCompile
 * and customProgramCacheKey are chained cleanly.
 */
export function patchParlorStaticSpecularBounce(material: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  if (patchedStaticSpecularMaterials.has(material) || patchedDynamicMaterials.has(material)) {
    return material;
  }
  patchedStaticSpecularMaterials.add(material);

  const previous = material.onBeforeCompile.bind(material);
  const baseKey = material.customProgramCacheKey();
  const suffix = PARLOR_BOUNCE_CONFIG.staticSpecularProgramKey;
  const nextKey = baseKey === '' ? suffix : baseKey.includes(suffix) ? baseKey : `${baseKey}|${suffix}`;

  material.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer);
    patchParlorStaticSpecularShader(shader, PARLOR_BOUNCE_UNIFORMS);
  };
  material.customProgramCacheKey = () => nextKey;
  material.needsUpdate = true;
  return material;
}

export function applyParlorBounceToObject(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (mat instanceof THREE.MeshStandardMaterial) {
        patchParlorBounceMaterial(mat);
      }
    }
  });
}

export interface ParlorBounceStats extends BounceStats {
  readonly strength: number;
  readonly enabled: boolean;
}

export interface ParlorBounceController {
  readonly ready: Promise<BounceStats | null>;
  update(timeSec: number): void;
  setEnabled(on: boolean): void;
  stats(): ParlorBounceStats | null;
  dispose(): void;
}

let activeOwner: symbol | null = null;
let activeGpu: BounceGpuVolume | null = null;

export function createParlorBounceController(
  scene: BounceScene,
  options?: Pick<BounceBakeAsyncOptions, 'useWorker' | 'createWorker'>,
): ParlorBounceController {
  const owner = Symbol('parlor-bounce');
  activeOwner = owner;
  clearBounceVolume(PARLOR_BOUNCE_UNIFORMS, activeGpu);
  activeGpu = null;

  const abort = new AbortController();
  const arrival = createBounceArrival({ seconds: PARLOR_BOUNCE_CONFIG.arrivalSeconds });
  const token = arrival.begin();
  let installedStats: BounceStats | null = null;
  let disposed = false;
  let enabled = true;

  const ready: Promise<BounceStats | null> = bakeBounceLightAsync(scene, {
    signal: abort.signal,
    ...(options?.useWorker === undefined ? {} : { useWorker: options.useWorker }),
    ...(options?.createWorker === undefined ? {} : { createWorker: options.createWorker }),
  })
    .then((volume): BounceStats | null => {
      if (disposed || activeOwner !== owner || volume === null) return null;
      activeGpu = installBounceVolume(PARLOR_BOUNCE_UNIFORMS, volume, activeGpu);
      setBounceWetness(PARLOR_BOUNCE_UNIFORMS, PARLOR_BOUNCE_CONFIG.wetness);
      arrival.markReady(token);
      installedStats = volume.stats;
      return volume.stats;
    })
    .catch((error: unknown): null => {
      console.warn('[Felt & Brass] Parlor bounce bake failed:', error);
      return null;
    });

  return {
    ready,
    update(timeSec: number): void {
      if (disposed || activeOwner !== owner || !arrival.isReady()) return;
      const arrived = arrival.update(1, timeSec);
      setBounceStrength(PARLOR_BOUNCE_UNIFORMS, enabled ? arrived : 0);
    },
    setEnabled(on: boolean): void {
      enabled = on;
      if (!enabled) {
        setBounceStrength(PARLOR_BOUNCE_UNIFORMS, 0);
      } else if (arrival.isReady()) {
        setBounceStrength(PARLOR_BOUNCE_UNIFORMS, arrival.currentStrength());
      }
    },
    stats(): ParlorBounceStats | null {
      if (installedStats === null) return null;
      return {
        ...installedStats,
        strength: PARLOR_BOUNCE_UNIFORMS.uBounceStrength.value,
        enabled,
      };
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      abort.abort();
      arrival.reset();
      if (activeOwner !== owner) return;
      activeOwner = null;
      clearBounceVolume(PARLOR_BOUNCE_UNIFORMS, activeGpu);
      activeGpu = null;
      installedStats = null;
    },
  };
}
