import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { PHONE_FILES } from '../src/loading/phone.ts';
import { PHONE_TILE, phoneReflections, TABLE_PROBES } from '../src/render/lightfield.ts';
import { compactShadowMap, phonePixelRatio } from '../src/render/phone-budget.ts';
import { phoneEnvironment } from '../src/render/room-environment.ts';

const load = (path: string) => readFileSync(new URL('../' + path, import.meta.url));
const phone = (url: string) => load(url.replace('./', 'public/'));
const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

/** Shared-exponent files need no transcoder, so Node can open them. */
async function open(url: string): Promise<THREE.Texture> {
  const loader = new KTX2Loader();
  Object.assign(loader, { workerConfig: {} });
  return new Promise((resolve, reject) => loader.parse(Uint8Array.from(phone(url)).buffer, resolve, reject));
}
const rgb9 = (pixel: number) => [0, 9, 18].map(shift => (pixel >>> shift & 511) * 2 ** ((pixel >>> 27) - 24));

test('the phone files were built from the shipped desktop files', () => {
  const { sources, files } = JSON.parse(phone('./phone/manifest.json').toString('utf8'));
  for (const [path, hash] of Object.entries({ ...sources, ...files })) {
    assert.equal(sha(load(path)), hash, path + ' changed. Run scripts/build-phone-files.mjs, see docs/phone-files.md');
  }
  const { lightmaps, ...single } = PHONE_FILES;
  const requested = [...Object.values(single), ...Object.values(lightmaps)].map(url => url.replace('./', 'public/'));
  assert.deepEqual(requested.sort(), Object.keys(files).sort());
  assert.deepEqual(Object.keys(lightmaps).sort(),
    Object.keys(JSON.parse(load('public/parlor_manifest.json').toString('utf8')).lightmaps).sort());
});

function openRoom(data: Buffer) {
  const length = data.readUInt32LE(12);
  const json = JSON.parse(data.subarray(20, 20 + length).toString('utf8'));
  const view = (i: number) => {
    const { byteOffset = 0, byteLength } = json.bufferViews[i];
    return data.subarray(28 + length + byteOffset, 28 + length + byteOffset + byteLength);
  };
  // Replace buffer numbers with the bytes they point at.
  for (const accessor of json.accessors) {
    if (accessor.bufferView !== undefined) accessor.bufferView = sha(view(accessor.bufferView));
  }
  for (const { primitives } of json.meshes) {
    for (const { extensions } of primitives) {
      const draco = extensions?.KHR_draco_mesh_compression;
      if (draco) draco.bufferView = sha(view(draco.bufferView));
    }
  }
  return { json, view };
}

test('the phone room has the desktop geometry, materials and pictures in the same places', () => {
  const desktop = openRoom(load('public/models/parlor.glb'));
  const small = openRoom(phone(PHONE_FILES.room));
  for (const key of ['nodes', 'scenes', 'meshes', 'accessors', 'materials', 'samplers']) {
    assert.deepEqual(small.json[key], desktop.json[key], key);
  }
  assert.equal(small.json.textures.length, desktop.json.textures.length);
  assert.ok(small.json.extensionsRequired.includes('KHR_texture_basisu'));
  small.json.textures.forEach((texture: any, i: number) => {
    const source = texture.extensions?.KHR_texture_basisu.source ?? texture.source;
    assert.equal(source, desktop.json.textures[i].source);
    const image = small.json.images[source];
    const header = small.view(image.bufferView);
    if (!texture.extensions) {
      const original = desktop.json.images[source];
      assert.equal(sha(header), sha(desktop.view(original.bufferView)), image.name);
      return;
    }
    assert.equal(image.mimeType, 'image/ktx2');
    const [width, height] = [header.readUInt32LE(20), header.readUInt32LE(24)];
    assert.ok(width % 4 === 0 && height % 4 === 0, `${image.name} is ${width} x ${height}`);
    assert.ok(header.readUInt32LE(40) > 1, image.name + ' has no smaller levels');
  });
});

test('phone table reflections are the desktop levels below the sharpest one', async () => {
  const texture = phoneReflections(await open(PHONE_FILES.reflections));
  assert.equal(PHONE_TILE, 256);
  assert.equal(texture.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(texture.magFilter, THREE.LinearFilter);
  const top = (TABLE_PROBES.reflections.tile * TABLE_PROBES.reflections.columns) ** 2;
  const desktop = new Uint32Array(Uint8Array.from(load('public/lightfield/reflections.bin')).buffer);
  let offset = top;
  for (const { data } of texture.mipmaps as { data: Uint32Array }[]) {
    for (let i = 0; i < data.length; i += 7) {
      const wanted = rgb9(desktop[offset + i]);
      const step = 2 ** ((desktop[offset + i] >>> 27) - 24);
      rgb9(data[i]).forEach((v, c) => assert.ok(Math.abs(v - wanted[c]) <= 3 * step));
    }
    offset += data.length;
  }
  assert.equal(offset, desktop.length);
});

test('the phone room light matches the half-float atlas', async () => {
  const texture = phoneEnvironment(await open(PHONE_FILES.roomLight));
  assert.equal(texture.mapping, THREE.CubeUVReflectionMapping);
  assert.equal(texture.minFilter, THREE.LinearFilter);
  assert.equal(texture.flipY, false);
  const data = texture.image.data as unknown as Uint32Array;
  const desktop = new Uint16Array(Uint8Array.from(load('public/hdr/room-pmrem.bin')).buffer);
  for (let i = 0; i < data.length; i += 5) {
    const wanted = [0, 1, 2].map(c => THREE.DataUtils.fromHalfFloat(desktop[i * 4 + c]));
    const allowed = Math.max(...wanted) / 64 + 1e-6;
    rgb9(data[i]).forEach((v, c) => assert.ok(Math.abs(v - wanted[c]) <= allowed, `${v} for ${wanted[c]} at ${i}`));
  }
});

test('phones keep their own resolution up to three million pixels', () => {
  assert.equal(phonePixelRatio(430, 739, 3), 3);
  assert.equal(phonePixelRatio(390, 844, 3), 3);
  assert.equal(phonePixelRatio(390, 844, 2), 2);
  assert.equal(phonePixelRatio(320, 568, 1), 1);
  assert.equal(phonePixelRatio(1024, 1366, 2), 2);
  const large = phonePixelRatio(480, 1040, 3.5);
  assert.ok(large > 2 && large < 3.5);
  assert.ok(Math.abs(480 * 1040 * large ** 2 - 3e6) < 1);
});

test('the compact shadow map keeps the depth that Three samples', () => {
  const { shadow } = new THREE.DirectionalLight();
  shadow.mapSize.set(2048, 2048);
  shadow.camera.left = -1.5;
  shadow.camera.right = 1.5;
  const map = compactShadowMap(shadow);
  assert.equal(map.texture.format, THREE.RedFormat);
  assert.equal(map.width, 2048);
  assert.equal(map.depthTexture!.compareFunction, THREE.LessEqualCompare);
  assert.equal(map.depthTexture!.type, THREE.UnsignedIntType);
  assert.equal(map.depthTexture!.magFilter, THREE.LinearFilter);
  assert.ok(Math.abs(shadow.camera.projectionMatrix.elements[0] - 2 / 3) < 1e-9, 'the shadow keeps its tight bounds');
  map.dispose();
});
