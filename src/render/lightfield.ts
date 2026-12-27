/**
 * Baked tabletop lighting. Adapted from threejs-game-rendering 6b16ab3,
 * src/probes.js (MIT, Margin Systems). See blender/bake_lightfield.py.
 */
import * as THREE from 'three';
import type { BounceShaderTarget } from '../three-kit/bounce-light/three-adapter.ts';

export const TABLE_PROBES = {
  counts: [41, 7, 21],
  origin: [-1.26, 0.824, -0.63],
  spacing: [0.063, 0.03, 0.063],
  reflections: {
    counts: [5, 3],
    origin: [-1.20, 0.848575, -0.56],
    spacing: [0.60, 0.56],
    tile: 512,
    columns: 4,
  },
} as const;

const reflections = TABLE_PROBES.reflections;
const uniforms = {
  uParlorProbes: { value: null as THREE.Data3DTexture | null },
  uParlorReflections: { value: null as THREE.DataTexture | null },
  uFieldWeights: { value: new THREE.Vector2() },
  uFieldOrigin: { value: new THREE.Vector3(...TABLE_PROBES.origin) },
  uFieldSpacing: { value: new THREE.Vector3(...TABLE_PROBES.spacing) },
  uFieldCounts: { value: new THREE.Vector3(...TABLE_PROBES.counts) },
  uReflectionOrigin: { value: new THREE.Vector3(...reflections.origin) },
  uReflectionSpacing: { value: new THREE.Vector2(...reflections.spacing) },
  uReflectionCounts: { value: new THREE.Vector2(...reflections.counts) },
};

function createIrradiance(hemispheres: ArrayBuffer): THREE.Data3DTexture {
  const [x, y, z] = TABLE_PROBES.counts;
  // Eight stacked volumes, RGBA16F each. X fastest, then Y and Z.
  if (hemispheres.byteLength !== x * y * z * 8 * 8) throw new Error('Invalid tabletop probe data');
  const diffuse = new THREE.Data3DTexture(new Uint16Array(hemispheres), x, y, z * 8);
  diffuse.name = 'Parlor irradiance';
  diffuse.type = THREE.HalfFloatType;
  diffuse.magFilter = diffuse.minFilter = THREE.LinearFilter;
  diffuse.needsUpdate = true;
  return diffuse;
}

function asReflections(specular: THREE.DataTexture): THREE.DataTexture {
  specular.name = 'Parlor GGX reflections';
  specular.magFilter = THREE.LinearFilter;
  specular.minFilter = THREE.LinearMipmapLinearFilter;
  specular.needsUpdate = true;
  return specular;
}

/** The phone atlas has every roughness level except the sharpest, which only a ball wider
 * than a phone screen would show. The shader follows the size of one capture. */
export const PHONE_TILE = TABLE_PROBES.reflections.tile / 2;
export function phoneReflections(texture: THREE.Texture): THREE.DataTexture {
  const size = PHONE_TILE * reflections.columns;
  if (!(texture instanceof THREE.DataTexture) || texture.image.width !== size || texture.image.height !== size ||
      texture.type !== THREE.UnsignedInt5999Type || texture.mipmaps.length !== Math.log2(PHONE_TILE) - 1) {
    throw new Error('Invalid phone reflection atlas');
  }
  return asReflections(texture);
}

export function createTableTextures(hemispheres: ArrayBuffer, atlas: ArrayBuffer) {
  const diffuse = createIrradiance(hemispheres);
  const mipmaps = [];
  let offset = 0;
  for (let tile: number = reflections.tile; tile >= 4; tile /= 2) {
    const size = tile * reflections.columns;
    const bytes = size * size * 4;
    if (offset + bytes > atlas.byteLength) throw new Error('Missing reflection mip level');
    mipmaps.push({ data: new Uint32Array(atlas, offset, size * size), width: size, height: size });
    offset += bytes;
  }
  if (atlas.byteLength !== offset) throw new Error('Invalid reflection atlas size');
  // RGB9_E5 stores linear HDR in a filterable WebGL2 core format.
  const level = mipmaps[0];
  const specular = new THREE.DataTexture(
    level.data, level.width, level.height, THREE.RGBFormat, THREE.UnsignedInt5999Type,
  );
  specular.mipmaps = mipmaps;
  return { diffuse, specular: asReflections(specular) };
}

let pending: Promise<boolean> | null = null;
let captureSize: number = reflections.tile;
const enabled = new THREE.Vector2(1, 1);

export function setLightfieldEnabled(diffuse: boolean, specular = diffuse): void {
  enabled.set(Number(diffuse), Number(specular));
  if (uniforms.uParlorProbes.value) uniforms.uFieldWeights.value.copy(enabled);
}

export function disposeParlorLightfield(): void {
  pending = null;
  uniforms.uFieldWeights.value.set(0, 0);
  uniforms.uParlorProbes.value?.dispose();
  uniforms.uParlorReflections.value?.dispose();
  uniforms.uParlorProbes.value = null;
  uniforms.uParlorReflections.value = null;
}

async function binary(name: string, signal?: AbortSignal) {
  const response = await fetch('./lightfield/' + name + '.bin', signal ? { signal } : undefined);
  if (!response.ok) throw new Error('Unable to load ' + name + ' (' + response.status + ')');
  return response.arrayBuffer();
}

/** Shared by all dynamic materials. Keep the room HDR and legacy volume if a file is unavailable.
 * Materials compile after this settles, so the shader matches the atlas that was requested. */
export function loadParlorLightfield(signal?: AbortSignal, phoneAtlas?: () => Promise<THREE.Texture>): Promise<boolean> {
  if (pending) return pending;
  captureSize = phoneAtlas ? PHONE_TILE : reflections.tile;
  const textures = phoneAtlas
    ? Promise.all([binary('diffuse', signal), phoneAtlas()])
      .then(([probes, atlas]) => ({ diffuse: createIrradiance(probes), specular: phoneReflections(atlas) }))
    : Promise.all([binary('diffuse', signal), binary('reflections', signal)])
      .then(([probes, atlas]) => createTableTextures(probes, atlas));
  const request: Promise<boolean> = textures
    .then(({ diffuse, specular }) => {
      if (pending !== request) {
        diffuse.dispose();
        specular.dispose();
        return false;
      }
      uniforms.uParlorProbes.value = diffuse;
      uniforms.uParlorReflections.value = specular;
      uniforms.uFieldWeights.value.copy(enabled);
      return true;
    })
    .catch((error: unknown) => {
      if (pending === request) {
        pending = null;
        if (!signal?.aborted) {
          console.warn('[Felt & Brass] Using the room environment without table probes', error);
        }
      }
      return false;
    });
  pending = request;
  return request;
}

const fieldHeader = (tile: number) => /* glsl */ `
uniform highp sampler3D uParlorProbes;
uniform highp sampler2D uParlorReflections;
uniform vec3 uFieldOrigin, uFieldSpacing, uFieldCounts, uReflectionOrigin;
uniform vec2 uReflectionSpacing, uReflectionCounts, uFieldWeights;

vec4 tableVolume(vec3 uvw, float layer) {
  return textureLod(uParlorProbes, vec3(uvw.xy, (uvw.z + layer) * 0.125), 0.);
}

vec3 tableDiffuse(vec3 cell, vec3 n) {
  // Clamp within the individual slab before trilinear interpolation.
  vec3 uvw = (clamp(cell, vec3(0.), uFieldCounts - 1.) + 0.5) / uFieldCounts;
  vec4 dominant = tableVolume(uvw, 0.);
  vec4 energy = tableVolume(uvw, 1.);
  // The six directional RGB terms recover opposing colors, in particular
  // the cool window and the emerald underside of the cue ball.
  vec3 a = tableVolume(uvw, n.x >= 0. ? 2. : 3.).rgb;
  vec3 b = tableVolume(uvw, n.y >= 0. ? 4. : 5.).rgb;
  vec3 c = tableVolume(uvw, n.z >= 0. ? 6. : 7.).rgb;
  vec3 lobes = mat3(a, b, c) * (n * n);
  vec3 tint = energy.rgb / max(dot(energy.rgb, vec3(0.2126, 0.7152, 0.0722)), 0.015);
  float facing = max(0., dot(n, dominant.xyz));
  vec3 directional = max(vec3(0.), energy.a + tint * dominant.w * facing);
  return (0.5 * PI) * mix(lobes, directional, 0.16);
}

vec2 tableOctahedral(vec3 ray) {
  vec2 uv = ray.xz / max(1e-5, dot(abs(ray), vec3(1.)));
  if (ray.y < 0.) {
    uv = (1. - abs(uv.yx)) * (2. * step(vec2(0.), uv) - 1.);
  }
  return 0.5 * uv + 0.5;
}

vec3 tableTap(vec2 grid, vec3 hit, float lod, float pad) {
  vec3 origin = uReflectionOrigin + vec3(grid.x * uReflectionSpacing.x, 0., grid.y * uReflectionSpacing.y);
  vec2 uv = clamp(tableOctahedral(hit - origin), pad, 1. - pad);
  float index = grid.x + grid.y * uReflectionCounts.x;
  const float columns = ${reflections.columns.toFixed(1)};
  vec2 tile = vec2(mod(index, columns), floor(index / columns));
  return textureLod(uParlorReflections, (tile + uv) / columns, lod).rgb;
}

vec3 tableReflection(vec3 p, vec3 n, vec3 viewDir, float roughness) {
  float rough2 = roughness * roughness;
  vec3 ray = normalize(mix(reflect(-viewDir, n), n, rough2 * rough2));
  // Project onto the lamp plane and side walls before blending adjacent
  // captures. A plain crossfade would show duplicate bulbs between probes.
  vec3 bounds = mix(vec3(-3.90, -2.0, -3.10), vec3(3.90, 1.855, 3.10), step(vec3(0.), ray));
  vec3 travel = abs(bounds - p) / max(abs(ray), vec3(0.0001));
  vec3 hit = p + ray * min(travel.x, min(travel.y, travel.z));
  vec2 cell = clamp((p.xz - uReflectionOrigin.xz) / uReflectionSpacing, vec2(0.), uReflectionCounts - 1.);
  vec2 lo = min(floor(cell), uReflectionCounts - 2.);
  vec2 f = cell - lo;
  // Broaden subpixel highlights as seen on the ball's curved silhouette.
  float footprint = max(length(dFdx(ray)), length(dFdy(ray)));
  float alpha = max(max(roughness * roughness, 0.2 * footprint), 1e-5);
  const float tileSize = ${tile.toFixed(1)};
  float lod = clamp(log2(alpha * tileSize / 1.25), 0., log2(tileSize / 4.));
  float pad = 0.5 * exp2(ceil(lod)) / tileSize;
  vec3 a = tableTap(lo, hit, lod, pad);
  vec3 b = tableTap(lo + vec2(1., 0.), hit, lod, pad);
  vec3 c = tableTap(lo + vec2(0., 1.), hit, lod, pad);
  vec3 d = tableTap(lo + vec2(1., 1.), hit, lod, pad);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
`;

const fieldBody = /* glsl */ `
// vBounceWorld is the final transformed vertex in either camera.
vec3 tableCell = (vBounceWorld - uFieldOrigin) / uFieldSpacing;
vec3 outsideGrid = max(max(-tableCell, tableCell - (uFieldCounts - 1.)), vec3(0.)) * uFieldSpacing;
vec2 fieldWeights = uFieldWeights * (1. - smoothstep(0.02, 0.12, length(outsideGrid)));
vec3 fieldNormal = normalize(geometryNormal * mat3(viewMatrix));
if (fieldWeights.x > 0.) {
  iblIrradiance = mix(iblIrradiance, tableDiffuse(tableCell, fieldNormal), fieldWeights.x);
}
#if defined(USE_ENVMAP) && defined(RE_IndirectSpecular)
  // Uniform branch keeps derivatives well-defined across the probe boundary.
  if (uFieldWeights.y > 0.) {
    vec3 fieldView = normalize(geometryViewDir * mat3(viewMatrix));
    vec3 local = tableReflection(vBounceWorld, fieldNormal, fieldView, material.roughness);
    float weight = fieldWeights.y * (1. - smoothstep(0.40, 0.60, material.roughness));
    radiance = mix(radiance, envMapIntensity * local, weight);
    #ifdef USE_CLEARCOAT
      vec3 coatNormal = normalize(geometryClearcoatNormal * mat3(viewMatrix));
      vec3 coat = tableReflection(vBounceWorld, coatNormal, fieldView, material.clearcoatRoughness);
      float coatWeight = fieldWeights.y * (1. - smoothstep(0.40, 0.60, material.clearcoatRoughness));
      clearcoatRadiance = mix(clearcoatRadiance, envMapIntensity * coat, coatWeight);
    #endif
  }
#endif
// The previous coarse bounce estimate only supplies the uncovered region.
float legacyPower = uBounceStrength * (1. - max(fieldWeights.x, fieldWeights.y));
`;

/** Insert before the physical BRDF so albedo, Fresnel and occlusion apply once. */
export function patchLightfieldShader(shader: BounceShaderTarget, legacyBody: string) {
  const anchor = '#include <lights_fragment_maps>';
  if (shader.fragmentShader.includes('uniform highp sampler3D uParlorProbes;')) return;
  if (!shader.fragmentShader.includes(anchor) || !shader.fragmentShader.includes(legacyBody)) {
    throw new Error('Tabletop shader requires Three.js physical lighting and parlor bounce');
  }
  Object.assign(shader.uniforms, uniforms);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + fieldHeader(captureSize))
    .replace(anchor, anchor + '\n' + fieldBody)
    .replace(legacyBody, legacyBody.replaceAll('uBounceStrength', 'legacyPower'));
}
