import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { batchTableParts } from '../src/render/table-batches.ts';

function part(material: THREE.MeshStandardMaterial, x = 0) {
  const geometry = new THREE.PlaneGeometry(0.02, 0.02).translate(x, 0.864, 0);
  const uv1 = geometry.attributes.uv.clone();
  uv1.setX(0, x);
  geometry.setAttribute('uv1', uv1);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Hero_SightL_' + x;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.renderOrder = 1;
  return mesh;
}

test('fixed table fittings preserve both UV sets, winding and shadows in one draw', () => {
  const root = new THREE.Group();
  root.position.y = 1;
  const material = new THREE.MeshStandardMaterial({ lightMap: new THREE.Texture() });
  const a = part(material, 0.25), b = part(material, 0.75);
  const sources = [a.geometry, b.geometry];
  const disposed: number[] = [];
  sources.forEach((g, i) => g.addEventListener('dispose', () => disposed.push(i)));
  root.add(a, b);
  batchTableParts(root);

  assert.equal(root.children.length, 1);
  assert.equal(a.parent, root);
  assert.equal(a.material, material);
  assert.ok(a.castShadow && a.receiveShadow);
  assert.equal(a.renderOrder, 1);
  assert.deepEqual(disposed, [0, 1]);
  assert.deepEqual(a.geometry.groups, []);
  for (const name of ['position', 'normal', 'uv', 'uv1']) {
    const expected = sources.flatMap(g => Array.from(g.attributes[name].array));
    assert.deepEqual(Array.from(a.geometry.attributes[name].array), expected);
  }
  const offset = sources[0].attributes.position.count;
  assert.deepEqual(Array.from(a.geometry.index!.array), [
    ...sources[0].index!.array, ...Array.from(sources[1].index!.array, i => i + offset),
  ]);
});

test('incompatible parts, moving geometry and individually hidden lamps stay independent', () => {
  const root = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ lightMap: new THREE.Texture() });
  const a = part(material), b = part(material);
  const lamp = part(material);
  lamp.name = 'Hero_BilliardLamp_Rim_0';
  lamp.geometry = a.geometry;
  let sharedDisposed = false;
  a.geometry.addEventListener('dispose', () => { sharedDisposed = true; });
  const other = new THREE.Group().add(part(material));
  const mirrored = part(material), translated = part(material), branch = part(material);
  mirrored.scale.x = -1;
  translated.position.x = 1;
  branch.add(new THREE.Group());
  const caster = part(material), receiver = part(material), dynamic = part(material), mismatched = part(material);
  caster.receiveShadow = receiver.castShadow = false;
  const position = dynamic.geometry.attributes.position;
  assert.ok(position instanceof THREE.BufferAttribute);
  position.setUsage(THREE.DynamicDrawUsage);
  mismatched.geometry.deleteAttribute('uv1');
  const glass = material.clone();
  glass.transparent = true;
  const untouched = [lamp, other, mirrored, translated, branch, caster, receiver, dynamic, mismatched,
    part(material.clone()), part(glass), part(glass)];
  root.add(a, b, ...untouched);
  batchTableParts(root);

  assert.equal(b.parent, null);
  for (const item of untouched) assert.equal(item.parent, root);
  assert.equal(other.children.length, 1);
  assert.equal(sharedDisposed, false);
  assert.equal(lamp.geometry.attributes.position.count, 4);
});

test('only trim on the same wall shares a batch', () => {
  const root = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ lightMap: new THREE.Texture() });
  const names = ['Arch_WainPanelS_18', 'Arch_WainPanelS_30', 'Arch_WainPanelN_30',
    'Arch_WainPanelE_20', 'Arch_BeamX_0', 'Hero_SightL', 'WindowGlass'];
  for (const name of names) {
    const node = part(material);
    node.name = name;
    root.add(node);
  }
  batchTableParts(root);
  assert.deepEqual(root.children.map(o => o.name), [names[0], ...names.slice(2)]);
});
