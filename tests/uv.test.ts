import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { restoreSurfaceUVs } from '../src/render/surfaces.ts';

test('a collapsed triangle sharing an edge preserves the neighbouring UVs in either face order', () => {
  const mapped = [0, 1, 2], collapsed = [1, 3, 2];
  for (const indices of [[...mapped, ...collapsed], [...collapsed, ...mapped]]) {
    const geo = new THREE.BufferGeometry();
    const uv = new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0.5, 0.5], 2);
    const atlas = new THREE.Float32BufferAttribute([0, 0, 0.5, 0, 0, 0.5, 0.5, 0.5], 2);
    const lightmap = atlas.array.slice();
    geo.setAttribute('uv', uv);
    geo.setAttribute('uv1', atlas);
    geo.setIndex(indices);

    restoreSurfaceUVs(geo);

    assert.deepEqual([...uv.array], [0, 0, 1, 0, 0, 1, 10, 10]);
    assert.deepEqual(atlas.array, lightmap);
    assert.deepEqual([...geo.index!.array], indices);
  }
});
