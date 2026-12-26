import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { loadRoomEnvironment } from '../src/render/room-environment.ts';

const file = (name: string) => readFileSync(new URL('../public/hdr/' + name, import.meta.url));
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');

test('the shipped CubeUV atlas matches the Cycles panorama and Three.js layout', async t => {
  const metadata = JSON.parse(file('room-pmrem.json').toString());
  const atlas = file('room-pmrem.bin');
  assert.equal(metadata.revision, THREE.REVISION);
  assert.equal(metadata.format, 'RGBA16F-LE');
  assert.equal(metadata.sourceSha256, sha(file('env_parlor.hdr')));
  assert.equal(metadata.atlasSha256, sha(atlas));
  assert.equal(atlas.byteLength, 768 * 1024 * 8);
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, './hdr/room-pmrem.bin');
    return new Response(Uint8Array.from(atlas));
  });
  const texture = await loadRoomEnvironment();
  assert.equal(texture.image.width, 768);
  assert.equal(texture.image.height, 1024);
  assert.equal(metadata.width, texture.image.width);
  assert.equal(metadata.height, texture.image.height);
  assert.equal(texture.mapping, THREE.CubeUVReflectionMapping);
  assert.equal(texture.type, THREE.HalfFloatType);
  assert.equal(texture.format, THREE.RGBAFormat);
  assert.equal(texture.colorSpace, THREE.LinearSRGBColorSpace);
  assert.equal(texture.generateMipmaps, false);
  assert.equal(texture.flipY, false);
  assert.equal(texture.magFilter, THREE.LinearFilter);
  assert.equal(texture.minFilter, THREE.LinearFilter);
  // Six faces per roughness level. r186 stores the last six filters
  // horizontally in the same row as the 16-pixel faces.
  for (let level = 0; level <= 10; ++level) {
    const size = Math.max(16, 256 >> level);
    const left = Math.max(0, level - 4) * 48;
    for (let face = 0; face < 6; ++face) {
      const x = left + (face % 3 + 0.5) * size;
      const y = 4 * (256 - size) + (Math.floor(face / 3) + 0.5) * size;
      const offset = (y * 768 + x) * 8;
      const green = THREE.DataUtils.fromHalfFloat(atlas.readUInt16LE(offset + 2));
      assert.ok(Number.isFinite(green) && green > 0, `empty level ${level} face ${face}`);
    }
  }
  texture.dispose();
});

test('missing and truncated room maps fail before GPU upload', async t => {
  const responses = [new Response(null, { status: 404 }), new Response(new Uint8Array(8))];
  t.mock.method(globalThis, 'fetch', async () => responses.shift());
  await assert.rejects(loadRoomEnvironment(), /404/);
  await assert.rejects(loadRoomEnvironment(), /Invalid room/);
});
