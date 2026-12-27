import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { readStreet } from '../src/loading/street.ts';

test('chunked street decode matches Three HDRLoader on every shipped half-float channel', async () => {
  const file = new URL('../public/skies/parlor/cobblestone_street_night_4k.hdr', import.meta.url);
  const bytes = Uint8Array.from(readFileSync(file));
  const hash = (pixels: Uint16Array) => createHash('sha256').update(pixels).digest('hex');
  const reference = new HDRLoader().parse(bytes.buffer);
  assert.ok(reference?.data instanceof Uint16Array);
  const expected = hash(reference.data);
  let offset = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset === bytes.length) return controller.close();
      // Split the header, scanline prefix and first packets at every byte.
      const end = Math.min(bytes.length, offset + (offset < 256 ? 1 : 8191));
      controller.enqueue(bytes.subarray(offset, end));
      offset = end;
    },
  });
  let fraction = 0;
  const texture = await readStreet(new Response(body), progress => {
    assert.ok(progress > fraction && progress <= 1);
    fraction = progress;
  });
  assert.equal(fraction, 1);
  assert.equal(texture.image.width, 4096);
  assert.equal(texture.image.height, 2048);
  assert.equal(texture.type, THREE.HalfFloatType);
  assert.equal(texture.format, THREE.RGBAFormat);
  assert.equal(texture.flipY, true);
  assert.equal(texture.colorSpace, THREE.LinearSRGBColorSpace);
  assert.equal(texture.magFilter, THREE.LinearFilter);
  assert.ok(texture.image.data instanceof Uint16Array);
  assert.equal(hash(texture.image.data), expected);
  texture.dispose();
});

test('the street rejects missing, unexpected or incomplete HDR content', async () => {
  const header = '#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 2048 +X 4096\n';
  const read = (response: Response) => readStreet(response, () => {});
  await assert.rejects(read(new Response(null, { status: 404 })), /404/);
  await assert.rejects(read(new Response(header.replace('4096', '2048'))), /4096/);
  await assert.rejects(read(new Response(header + '\x02\x02\x10')), /Truncated/);
});
