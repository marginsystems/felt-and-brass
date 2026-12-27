import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { batchTableParts, batchTableShadows } from '../src/render/table-batches.ts';

function fitting(name: string, x: number, side: THREE.Side = THREE.DoubleSide) {
  const geometry = new THREE.PlaneGeometry(0.02, 0.02).translate(x, 0.86, 0);
  geometry.setAttribute('uv1', geometry.attributes.uv.clone());
  const material = new THREE.MeshStandardMaterial({ lightMap: new THREE.Texture(), side });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.layers.set(3);
  return mesh;
}

test('opaque fixtures share one indexed depth draw with the same winding, layers and receiver surfaces', () => {
  const parlor = new THREE.Group();
  parlor.position.y = 0.15;
  const wood = fitting('Hero_RailE', 0.5);
  const brass = fitting('Hero_BrassCorner_BL', -0.5);
  const skirt = fitting('Hero_ApronSkirt', 0);
  const parts = [wood, brass, skirt];
  const materials = parts.map(mesh => mesh.material);
  const geometry = parts.map(mesh => mesh.geometry);
  parlor.add(...parts);
  batchTableParts(parlor);
  const caster = batchTableShadows(parlor);
  assert.ok(caster);
  assert.equal(caster.parent, parlor);
  assert.equal(caster.layers.mask, wood.layers.mask);
  assert.ok(caster.castShadow && !caster.receiveShadow);
  assert.equal(caster.material.side, THREE.FrontSide);
  assert.equal(caster.material.shadowSide, THREE.DoubleSide);
  assert.ok(!caster.material.colorWrite && !caster.material.depthWrite);
  assert.deepEqual(Object.keys(caster.geometry.attributes), ['position']);
  assert.deepEqual([...caster.geometry.attributes.position.array],
    geometry.flatMap(g => [...g.attributes.position.array]));
  assert.deepEqual([...caster.geometry.index!.array],
    geometry.flatMap((g, i) => Array.from(g.index!.array, index => index + i * 4)));
  for (const [i, mesh] of parts.entries()) {
    assert.equal(mesh.geometry, geometry[i]);
    assert.equal(mesh.material, materials[i]);
    assert.ok(mesh.visible && mesh.receiveShadow && !mesh.castShadow);
  }
  // The actual scene adds its directional key after the GLB has been prepared.
  const fill = new THREE.DirectionalLight();
  const key = new THREE.DirectionalLight();
  key.castShadow = true;
  const scene = new THREE.Scene().add(parlor, fill, key);
  scene.updateMatrixWorld();
  assert.ok(caster.matrixWorld.equals(wood.matrixWorld));
  assert.ok(!caster.intersectsFrustum(new THREE.Frustum()));
  assert.ok(!caster.intersectsFrustum(fill.shadow.getFrustum()));
  assert.ok(caster.intersectsFrustum(key.shadow.getFrustum()));
  assert.equal(batchTableShadows(parlor), null);
});

test('PCF back-face shadows stay separate from incompatible materials, transforms and layer masks', () => {
  const a = fitting('Hero_RelicTray', 0, THREE.FrontSide);
  const b = fitting('Hero_RelicTrayTrim', 0.1);
  b.material.shadowSide = THREE.BackSide;
  const layer = fitting('Hero_SightL', 0.2, THREE.FrontSide);
  layer.layers.enable(4);
  const opposite = fitting('Hero_RailW', 0.3, THREE.BackSide);
  const cutout = fitting('Hero_ApronBrassN', 0.4, THREE.FrontSide);
  cutout.material.alphaTest = 0.5;
  const transformed = fitting('Hero_CushionL', 0.5, THREE.FrontSide);
  transformed.position.y = 0.1;
  const custom = fitting('Hero_LegWood_LS', 0.6, THREE.FrontSide);
  custom.customDepthMaterial = new THREE.MeshDepthMaterial();
  const lamp = fitting('Hero_BilliardLamp_Rim_0', 0.7, THREE.FrontSide);
  const untouched = [layer, opposite, cutout, transformed, custom, lamp];
  const parlor = new THREE.Group().add(a, b, ...untouched);
  const caster = batchTableShadows(parlor);
  assert.ok(caster);
  assert.equal(caster.material.shadowSide, THREE.BackSide);
  assert.equal(caster.geometry.index!.count, 12);
  assert.ok(!a.castShadow && !b.castShadow);
  for (const mesh of untouched) assert.equal(mesh.castShadow, true);
});
