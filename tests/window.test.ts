import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { prepareStreet } from '../src/render/window-shader.ts';

test('the HDR street keeps highlight energy through the 2×1 and 1×1 fallback levels', () => {
  const data = new Uint16Array(4 * 2 * 4);
  data[0] = THREE.DataUtils.toHalfFloat(64);
  data[data.length - 2] = THREE.DataUtils.toHalfFloat(16);
  const texture = new THREE.DataTexture(data, 4, 2, THREE.RGBAFormat, THREE.HalfFloatType);
  prepareStreet(texture, false, 32);
  assert.equal(texture.anisotropy, 16);
  assert.equal(texture.generateMipmaps, false);
  assert.equal(texture.mipmaps.length, 3);
  const last = texture.mipmaps.at(-1)!;
  assert.ok('data' in last && last.data instanceof Uint16Array);
  assert.deepEqual(Array.from(last.data, THREE.DataUtils.fromHalfFloat), [8, 0, 2, 1]);
});
