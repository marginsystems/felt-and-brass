import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import {
  TABLE_PROBES,
  createTableTextures,
  disposeParlorLightfield,
  loadParlorLightfield,
  setLightfieldEnabled,
} from '../src/render/lightfield.ts';
import { patchParlorBounceMaterial } from '../src/render/parlor-bounce.ts';

const root = new URL('../', import.meta.url);
const load = (path: string) => readFileSync(new URL(path, root));
const diffuse = Uint8Array.from(load('public/lightfield/diffuse.bin')).buffer;
const atlas = Uint8Array.from(load('public/lightfield/reflections.bin')).buffer;

test('shipped Cycles data matches both the source geometry and runtime grid', () => {
  const manifest = JSON.parse(load('public/lightfield/manifest.json').toString('utf8'));
  assert.equal(manifest.engine, 'Cycles');
  for (const key of ['counts', 'origin', 'spacing'] as const) {
    assert.deepEqual(manifest.diffuse[key], TABLE_PROBES[key]);
  }
  for (const [key, value] of Object.entries(TABLE_PROBES.reflections)) {
    assert.deepEqual(manifest.reflections[key], value);
  }
  for (const path of [
    'blender/bake_lightfield.py', 'blender/build_and_bake.py', 'public/models/parlor.glb',
    'public/skies/parlor/cobblestone_street_night_4k.hdr', 'public/hdr/env_parlor.hdr',
    'public/lightfield/diffuse.bin', 'public/lightfield/reflections.bin',
  ]) {
    assert.equal(createHash('sha256').update(load(path)).digest('hex'), manifest.sha256[path], path);
  }
  const maps = createTableTextures(diffuse, atlas);
  assert.equal(maps.diffuse.type, THREE.HalfFloatType);
  assert.equal(maps.diffuse.image.depth, TABLE_PROBES.counts[2] * 8);
  assert.equal(maps.diffuse.magFilter, THREE.LinearFilter);
  assert.equal(maps.specular.type, THREE.UnsignedInt5999Type);
  assert.equal(maps.specular.mipmaps.length, 8);
  assert.equal(maps.specular.minFilter, THREE.LinearMipmapLinearFilter);
  for (const texture of Object.values(maps)) {
    assert.equal(texture.colorSpace, THREE.NoColorSpace);
    texture.dispose();
  }
  assert.throws(() => createTableTextures(diffuse.slice(8), atlas), /Invalid tabletop/);
  assert.throws(() => createTableTextures(diffuse, atlas.slice(0, 16384)), /Missing reflection mip/);
});

test('each signed dominant direction and strength agrees with the captured hemispheres', () => {
  const data = new Uint16Array(diffuse);
  const [nx, ny, nz] = TABLE_PROBES.counts;
  const count = nx * ny * nz;
  function channel(i: number, slab: number, component: number) {
    return THREE.DataUtils.fromHalfFloat(data[(i + slab * count) * 4 + component]);
  }
  function luminance(i: number, slab: number) {
    return channel(i, slab, 0) * 0.2126 + channel(i, slab, 1) * 0.7152 + channel(i, slab, 2) * 0.0722;
  }
  for (let i = 0; i < count; i++) {
    assert.ok(channel(i, 1, 3) >= 0);
    const strength = channel(i, 0, 3);
    for (let axis = 0; axis < 3; axis++) {
      const delta = luminance(i, 2 + axis * 2) - luminance(i, 3 + axis * 2);
      assert.ok(Math.abs(channel(i, 0, axis) * strength - delta) < 0.005);
    }
    assert.ok(Math.abs(luminance(i, 1) - strength) < 0.005);
  }
  const center = Math.floor(nz / 2) * ny * nx + nx + Math.floor(nx / 2);
  assert.ok(channel(center, 5, 1) > channel(center, 5, 0), 'green baize underneath');
  assert.ok(channel(center, 7, 2) > channel(center, 6, 2), 'cooler north window');
});

test('all three lamp reflections line up in all fifteen octahedral maps', () => {
  const rgb9 = new Uint32Array(atlas);
  const { counts, spacing, origin, columns, tile } = TABLE_PROBES.reflections;
  for (let row = 0; row < counts[1]; row++) {
    for (let col = 0; col < counts[0]; col++) {
      const index = row * counts[0] + col;
      for (const lamp of [-0.68, 0, 0.68]) {
        const dx = lamp - origin[0] - col * spacing[0];
        const dy = 1.855 - origin[1];
        const dz = -origin[2] - row * spacing[1];
        const l1 = Math.abs(dx) + dy + Math.abs(dz);
        const x = (index % columns) * tile + Math.floor((0.5 + 0.5 * dx / l1) * tile);
        const y = Math.floor(index / columns) * tile + Math.floor((0.5 + 0.5 * dz / l1) * tile);
        const pixel = rgb9[y * tile * columns + x];
        const red = (pixel & 511) * 2 ** ((pixel >>> 27) - 24);
        assert.ok(red > 2, 'missing lamp ' + lamp + ' in capture ' + index);
      }
    }
  }
});


test('one request pair serves all materials, with a clean fallback and retry after failure', async (t) => {
  let fail = true;
  let calls = 0;
  const fetch = globalThis.fetch;
  const warn = console.warn;
  t.after(() => {
    globalThis.fetch = fetch;
    console.warn = warn;
    disposeParlorLightfield();
    setLightfieldEnabled(true);
  });
  console.warn = () => {};
  globalThis.fetch = async (key) => {
    calls++;
    if (fail) return new Response(null, { status: 503 });
    return new Response(String(key).endsWith('diffuse.bin') ? diffuse : atlas);
  };
  const mat = patchParlorBounceMaterial(new THREE.MeshPhysicalMaterial({ clearcoat: 1 }));
  const shader = {
    vertexShader: THREE.ShaderLib.physical.vertexShader,
    fragmentShader: THREE.ShaderLib.physical.fragmentShader,
    uniforms: {},
  } as THREE.WebGLProgramParametersWithUniforms;
  mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  const weights = shader.uniforms.uFieldWeights.value as THREE.Vector2;
  const before = shader.fragmentShader.indexOf('#include <common>');
  const helper = shader.fragmentShader.indexOf('vec3 tableDiffuse(');
  const mix = shader.fragmentShader.indexOf('iblIrradiance = mix(');
  const after = shader.fragmentShader.indexOf('#include <lights_fragment_end>');
  assert.ok(before >= 0 && helper > before && mix > helper && after > mix);
  assert.ok(shader.fragmentShader.includes('if ( legacyPower >'));
  assert.equal(await loadParlorLightfield(), false);
  assert.deepEqual(weights.toArray(), [0, 0]);
  fail = false;
  const a = loadParlorLightfield();
  assert.equal(loadParlorLightfield(), a);
  assert.equal(await a, true);
  assert.equal(calls, 4);
  assert.deepEqual(weights.toArray(), [1, 1]);
  setLightfieldEnabled(false, true);
  assert.deepEqual(weights.toArray(), [0, 1]);
  disposeParlorLightfield();
  assert.deepEqual(weights.toArray(), [0, 0]);
  assert.equal(shader.uniforms.uParlorProbes.value, null);
  assert.equal(shader.uniforms.uParlorReflections.value, null);
  const stale = loadParlorLightfield();
  disposeParlorLightfield();
  assert.equal(await stale, false);
  assert.deepEqual(weights.toArray(), [0, 0]);
});
