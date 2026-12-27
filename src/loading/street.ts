import * as THREE from 'three';

const width = 4096, height = 2048;
const rowPrefix = [2, 2, width >> 8, width & 255];

/** Match Three's HDRLoader conversion, including its highlight clamp. Each
 * channel and the shared RGBE exponent are bytes, so 128 KiB covers all pairs. */
function channelTable(): Uint16Array {
  const table = new Uint16Array(256 * 256);
  for (let e = 0; e < 256; e++) {
    const scale = Math.pow(2, e - 128) / 255;
    for (let c = 0; c < 256; c++) {
      table[e * 256 + c] = THREE.DataUtils.toHalfFloat(Math.min(c * scale, 65504));
    }
  }
  return table;
}

/**
 * Decode the bundled north window as the download arrives. Keep only the
 * final RGBA16F image and a single planar RGBE scanline. In particular there's
 * no full-file ArrayBuffer or second 32 MiB unpacked copy of the panorama.
 */
export async function readStreet(response: Response, progress: (fraction: number) => void): Promise<THREE.DataTexture> {
  if (!response.ok || !response.body) throw new Error(`Unable to load street panorama (${response.status})`);
  const reader = response.body.getReader();
  const row = new Uint8Array(width * 4);
  const half = channelTable();
  let header = '';
  let pixels: Uint16Array | undefined;
  let y = 0, offset = -rowPrefix.length, packet = 0;
  let lastYield = performance.now();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      let i = 0;
      while (i < value.length) {
        if (!pixels) {
          header += String.fromCharCode(value[i++]);
          if (header.length > 4096) throw new Error('Invalid street HDR header');
          if (!header.endsWith('\n') || !header.includes('\n-Y ')) continue;
          if (!header.startsWith('#?RADIANCE') || !header.includes('FORMAT=32-bit_rle_rgbe') ||
              !header.trimEnd().endsWith(`-Y ${height} +X ${width}`)) {
            throw new Error('Expected a 4096 × 2048 Radiance street panorama');
          }
          pixels = new Uint16Array(width * height * 4);
          continue;
        }
        if (y === height) throw new Error('Unexpected data after street panorama');
        if (offset < 0) {
          if (value[i++] !== rowPrefix[offset + rowPrefix.length]) throw new Error('Invalid street scanline');
          offset++;
          continue;
        }
        // A network chunk can end anywhere, even between a repeat count and its byte.
        if (!packet) {
          packet = value[i++];
          const count = packet > 128 ? packet - 128 : packet;
          if (!count || count > width - (offset % width)) throw new Error('Invalid street RLE packet');
          continue;
        }
        if (packet > 128) {
          const end = offset + packet - 128;
          row.fill(value[i++], offset, end);
          offset = end;
          packet = 0;
        } else {
          const count = Math.min(packet, value.length - i);
          for (let n = 0; n < count; n++) row[offset++] = value[i++];
          packet -= count;
        }
        if (offset !== row.length) continue;
        let dst = y * row.length;
        for (let x = 0; x < width; x++) {
          const exp = row[x + width * 3] * 256;
          pixels[dst++] = half[exp + row[x]];
          pixels[dst++] = half[exp + row[x + width]];
          pixels[dst++] = half[exp + row[x + width * 2]];
          pixels[dst++] = 0x3c00; // alpha = 1
        }
        offset = -rowPrefix.length;
        y++;
        if (y % 32 === 0) {
          progress(y / height);
          // Cached responses may arrive in one burst. Let the loading UI paint.
          if (typeof document !== 'undefined' && !document.hidden && performance.now() - lastYield > 10) {
            await new Promise(resolve => setTimeout(resolve, 0));
            lastYield = performance.now();
          }
        }
      }
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (!pixels || y !== height) throw new Error('Truncated street panorama');
  const texture = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.flipY = true;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
