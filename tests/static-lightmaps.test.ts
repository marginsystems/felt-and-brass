import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root));

test('Cycles lightmaps match the exported room, lighting rig and glTF atlas assignments', () => {
  const report = JSON.parse(read('docs/static-lightmaps.json').toString('utf8'));
  const manifest = JSON.parse(read('public/parlor_manifest.json').toString('utf8'));
  assert.equal(report.engine, 'Cycles');
  assert.equal(report.uvSet, 1);
  assert.equal(report.scale, manifest.lightmapScale);

  for (const path of ['public/models/parlor.glb', 'public/parlor_manifest.json',
    'blender/bake_static.py', 'blender/bake_lightfield.py', 'blender/build_and_bake.py']) {
    assert.equal(createHash('sha256').update(read(path)).digest('hex'), report.sha256[path], path);
  }

  for (const [name, url] of Object.entries<string>(manifest.lightmaps)) {
    const atlas = report.atlases[name];
    const assigned = Object.values(manifest.meshAtlasMap).filter(group => group === name);
    assert.ok(assigned.length > 0 && assigned.length === atlas.meshes);
    assert.equal(atlas.directPendantFraction, name === 'table' ? 0.56 : 0.90);
    assert.equal(atlas.indirectPendantFraction, 1);

    const path = 'public/' + url.replace(/^\.\//, '');
    const data = read(path);
    assert.equal(createHash('sha256').update(data).digest('hex'), report.sha256[path], path);
    // A simple lossless WebP has a VP8L chunk and two 14-bit dimensions minus one.
    assert.equal(data.toString('ascii', 8, 16), 'WEBPVP8L');
    assert.equal(data[20], 0x2f);
    const dimensions = data.readUInt32LE(21);
    assert.equal((dimensions & 0x3fff) + 1, atlas.size);
    assert.equal(((dimensions >>> 14) & 0x3fff) + 1, atlas.size);
    assert.ok(atlas.size >= (name === 'props' ? 1536 : 2048));
  }
});
