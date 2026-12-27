// Writes the smaller set of files that phones and tablets load, public/phone/.
// Run from the project root on Linux after any change to the room, its lightmaps,
// its reflections or the street. See docs/phone-files.md.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { DataUtils, FloatType } from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';

const run = promisify(execFile);
const out = 'public/phone/';
const work = await mkdtemp(join(tmpdir(), 'phone-files-'));
await mkdir(out, { recursive: true });
const sha = data => createHash('sha256').update(data).digest('hex');
const sources = {};
const read = async path => {
  const data = await readFile(path);
  sources[path] = sha(data);
  return data;
};
const files = {};
const write = async (name, data) => {
  await writeFile(out + name, data);
  files[out + name] = sha(data);
  console.log(name, (data.length / 1048576).toFixed(2), 'MiB');
};

// ETC1S takes half a byte per pixel on the card and UASTC a whole one. UASTC keeps
// fine grain, smooth gradients and bump maps free of visible 4 x 4 blocks.
const encodings = {
  etc1s: ['--encode', 'basis-lz', '--clevel', '4', '--qlevel', '255'],
  fine: ['--encode', 'uastc', '--uastc-quality', '3', '--uastc-rdo', '--uastc-rdo-l', '0.5', '--zstd', '20'],
  uastc: ['--encode', 'uastc', '--uastc-quality', '3', '--uastc-rdo', '--uastc-rdo-l', '1', '--zstd', '20'],
};
let serial = 0;
const ktx = async (args, inputs) => {
  const base = join(work, String(serial++));
  const names = [];
  for (const [i, data] of inputs.entries()) {
    names.push(`${base}-${i}`);
    await writeFile(names[i], data);
  }
  await run('ktx', ['create', ...args, ...names, base + '.ktx2']);
  return readFile(base + '.ktx2');
};

/** Average 2 x 2 pixels the way the graphics card does, colour in linear light. */
const linear = Float64Array.from({ length: 256 }, (_, v) => v <= 10.31475 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const toSRGB = v => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
function half({ data, width, height, channels }, colour) {
  const result = Buffer.alloc((width / 2) * (height / 2) * channels);
  for (let y = 0, dst = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      for (let c = 0; c < channels; c++) {
        const i = (y * width + x) * channels + c;
        const four = [data[i], data[i + channels], data[i + width * channels], data[i + (width + 1) * channels]];
        const mean = four.reduce((sum, v) => sum + (colour ? linear[v] : v), 0) / 4;
        result[dst++] = Math.round(colour ? toSRGB(mean) : mean);
      }
    }
  }
  return { data: result, width: width / 2, height: height / 2, channels };
}

async function pack(data, { colour, encoding, size, wrap = 'wrap' }) {
  // Compressed textures come in blocks of four pixels. The rug and the curtain are a few
  // columns short, 1010 and 505. Take the nearest power of two there, so that halving always
  // ends on whole blocks. Texture coordinates run from 0 to 1, so nothing stretches in the room.
  const { width, height, hasAlpha } = await sharp(data).metadata();
  const four = v => Math.ceil(v / 4) * 4 === v ? v : 2 ** Math.round(Math.log2(v));
  const { data: pixels, info } = await sharp(data).toColourspace('srgb')
    .resize(four(width), four(height), { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  let image = { data: pixels, width: info.width, height: info.height, channels: info.channels };
  while (size && Math.max(image.width, image.height) > size) image = half(image, colour);
  const png = await sharp(image.data, { raw: { width: image.width, height: image.height, channels: image.channels } }).png().toBuffer();
  return ktx([
    '--format', `R8G8B8${hasAlpha ? 'A8' : ''}_${colour ? 'SRGB' : 'UNORM'}`,
    '--assign-tf', colour ? 'srgb' : 'linear', '--assign-primaries', colour ? 'bt709' : 'none',
    '--generate-mipmap', '--mipmap-wrap', wrap, '--threads', '2', ...encodings[encoding],
  ], [png]);
}

async function parallel(items, work) {
  const queue = items.entries();
  await Promise.all(Array.from({ length: Math.max(1, availableParallelism() >> 1) }, async () => {
    for (const [i, item] of queue) await work(item, i);
  }));
}

// ---- The room. Every byte of geometry and every material stays; only pictures change.
function recipe(name, use) {
  const kind = use.colour ? 'colour' : use.normal ? 'normal' : 'surface';
  // The cloth and the stained wood fill the screen. The cue multiplies the wood's grain by 48.
  if (name.startsWith('baize')) return { encoding: kind === 'surface' ? 'etc1s' : 'uastc' };
  if (name.startsWith('Hero_Mahogany')) return { encoding: kind === 'colour' ? 'fine' : 'uastc', size: kind === 'surface' ? 512 : 0 };
  // The mirror hangs in the middle of the cue view. One step of rounding in its bump map
  // shows as a speck in the glass, so that picture stays as it is.
  if (name.startsWith('ornate_mirror') && kind === 'normal') return null;
  // The brass pockets catch every lamp.
  if (/^(Brushed|ornate_mirror)/.test(name)) return { encoding: kind === 'colour' ? 'etc1s' : 'uastc' };
  // One repeat covers 25 cm of leather or a whole ball. A phone shows 512 pixels of it at most.
  if (/^(Hide|Polish)/.test(name)) return { encoding: kind === 'colour' ? 'etc1s' : 'uastc', size: 512 };
  if (name.startsWith('Arch_')) return kind === 'colour' ? { encoding: 'etc1s' } : { encoding: kind === 'normal' ? 'uastc' : 'etc1s', size: 512 };
  // Furniture behind the table, softened by the lens.
  return kind === 'colour' ? { encoding: 'etc1s' } : { encoding: kind === 'normal' ? 'uastc' : 'etc1s', size: 256 };
}

async function packRoom() {
  const glb = await read('public/models/parlor.glb');
  const length = glb.readUInt32LE(12);
  const json = JSON.parse(glb.subarray(20, 20 + length).toString('utf8'));
  const bin = glb.subarray(28 + length);
  const view = i => {
    const { byteOffset = 0, byteLength } = json.bufferViews[i];
    return bin.subarray(byteOffset, byteOffset + byteLength);
  };

  const uses = json.images.map(() => ({ colour: false, normal: false }));
  const use = (ref, kind) => { if (ref) uses[json.textures[ref.index].source][kind] = true; };
  for (const mat of json.materials) {
    use(mat.pbrMetallicRoughness?.baseColorTexture, 'colour');
    use(mat.emissiveTexture, 'colour');
    use(mat.normalTexture, 'normal');
  }
  const packed = [];
  await parallel(json.images, async (image, i) => {
    const options = recipe(image.name, uses[i]);
    if (options) packed[i] = await pack(view(image.bufferView), { colour: uses[i].colour, ...options });
  });

  const pictures = new Set(json.images.map(image => image.bufferView));
  const chunks = [];
  let offset = 0;
  const append = data => {
    const start = offset;
    chunks.push(data, Buffer.alloc(-data.length & 7));
    offset += data.length + (-data.length & 7);
    return start;
  };
  const bufferViews = [];
  const moved = new Map();
  json.bufferViews.forEach((old, i) => {
    if (pictures.has(i)) return;
    moved.set(i, bufferViews.length);
    bufferViews.push({ ...old, byteOffset: append(view(i)) });
  });
  json.images = json.images.map((image, i) => {
    const data = packed[i] ?? view(image.bufferView);
    bufferViews.push({ buffer: 0, byteOffset: append(data), byteLength: data.length });
    return { ...image, mimeType: packed[i] ? 'image/ktx2' : image.mimeType, bufferView: bufferViews.length - 1 };
  });
  json.textures = json.textures.map(({ source, ...rest }) =>
    packed[source] ? { ...rest, extensions: { KHR_texture_basisu: { source } } } : { ...rest, source });
  json.bufferViews = bufferViews;
  for (const accessor of json.accessors) {
    if (accessor.bufferView !== undefined) accessor.bufferView = moved.get(accessor.bufferView);
  }
  for (const { primitives } of json.meshes) {
    for (const { extensions } of primitives) {
      const draco = extensions?.KHR_draco_mesh_compression;
      if (draco) draco.bufferView = moved.get(draco.bufferView);
    }
  }
  json.buffers = [{ byteLength: offset }];
  json.extensionsUsed.push('KHR_texture_basisu');
  json.extensionsRequired.push('KHR_texture_basisu');

  let head = Buffer.from(JSON.stringify(json));
  head = Buffer.concat([head, Buffer.alloc(-head.length & 3, ' ')]);
  const chunk = (size, type) => {
    const header = Buffer.alloc(8);
    header.writeUInt32LE(size, 0);
    header.write(type, 4, 'latin1');
    return header;
  };
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'latin1');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + head.length + offset, 8);
  await write('parlor.glb', Buffer.concat([header, chunk(head.length, 'JSON'), head, chunk(offset, 'BIN\0'), ...chunks]));
}

// ---- Light. The table keeps its full map; the blurred room and furniture take half of theirs.
async function packLightmap(name, size) {
  await write(name + '.ktx2', await pack(await read(`public/textures/${name}.webp`),
    { colour: true, encoding: 'fine', size, wrap: 'clamp' }));
}

/** Seven of the nine bits in each colour are plenty for a reflection, and pack a third smaller. */
const trim = pixel => {
  let result = pixel & 0xf8000000;
  for (const shift of [0, 9, 18]) result |= Math.min(508, ((pixel >>> shift & 511) + 2) & ~3) << shift;
  return result >>> 0;
};
const bytes = data => Buffer.from(data.buffer, data.byteOffset, data.byteLength);
const shared = (width, height, levels) => ktx(['--raw', '--format', 'E5B9G9R9_UFLOAT_PACK32',
  '--width', String(width), '--height', String(height), '--levels', String(levels.length), '--zstd', '20'], levels.map(bytes));

async function packReflections() {
  // The phone atlas is the full one without its sharpest level, 256 pixels per capture.
  const atlas = await read('public/lightfield/reflections.bin');
  const pixels = new Uint32Array(Uint8Array.from(atlas).buffer, 2048 * 2048 * 4).map(trim);
  const levels = [];
  for (let size = 1024, offset = 0; size >= 16; offset += size * size, size /= 2) levels.push(pixels.subarray(offset, offset + size * size));
  await write('reflections.ktx2', await shared(1024, 1024, levels));
}

async function packRoomLight() {
  const half4 = new Uint16Array(Uint8Array.from(await read('public/hdr/room-pmrem.bin')).buffer);
  const pixels = new Uint32Array(half4.length / 4);
  for (let i = 0; i < pixels.length; i++) {
    const rgb = [0, 1, 2].map(c => Math.min(65408, DataUtils.fromHalfFloat(half4[i * 4 + c])));
    let exponent = Math.max(-16, Math.floor(Math.log2(Math.max(...rgb, 1e-9)))) + 16;
    if (Math.round(Math.max(...rgb) / 2 ** (exponent - 24)) === 512) exponent++;
    const [r, g, b] = rgb.map(v => Math.round(v / 2 ** (exponent - 24)));
    pixels[i] = trim((exponent << 27 | b << 18 | g << 9 | r) >>> 0);
  }
  await write('room-light.ktx2', await shared(768, 1024, [pixels]));
}

async function packStreet() {
  // The window faces north. Keep that half of the sky, 45 degrees up and down, at full
  // resolution, with the glass tint and highlight curve of window-shader.ts baked in.
  const { data, width, height } = new HDRLoader().setDataType(FloatType)
    .parse(Uint8Array.from(await read('public/skies/parlor/cobblestone_street_night_4k.hdr')).buffer);
  const glass = [0.10, 0.18, 0.39];
  const w = width / 2, h = height / 2;
  const pixels = Buffer.alloc(w * h * 3);
  for (let y = 0, dst = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        const light = 0.55 * glass[c] * data[((y + h / 2) * width + x) * 4 + c];
        pixels[dst++] = Math.round(toSRGB(light / (1 + light)));
      }
    }
  }
  const png = await sharp(pixels, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
  await write('street.ktx2', await pack(png, { colour: true, encoding: 'uastc', wrap: 'clamp' }));
}

await packRoom();
await packLightmap('lm_table', 2048);
await packLightmap('lm_arch', 1024);
await packLightmap('lm_props', 768);
await packReflections();
await packRoomLight();
await packStreet();
await writeFile(out + 'manifest.json', JSON.stringify({ sources, files }, null, 2) + '\n');
