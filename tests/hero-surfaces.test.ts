import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { CueAndAimRig } from '../src/render/cue-and-aim.ts';
import { applyCyclesLightmapsToParlor } from '../src/render/lightmap-material.ts';
import { restoreSurfaceUVs } from '../src/render/surfaces.ts';
import type { ParlorManifest } from '../src/render/types.ts';

const manifest: ParlorManifest = JSON.parse(readFileSync(new URL('../public/parlor_manifest.json', import.meta.url), 'utf8'));

test('brass with a single UV per face gets a surface chart without changing Cycles UVs', () => {
  const geo = new THREE.PlaneGeometry();
  const atlas = geo.attributes.uv.clone();
  geo.setAttribute('uv1', atlas);
  geo.attributes.uv.array.fill(0);
  restoreSurfaceUVs(geo);
  const uv = geo.attributes.uv;
  assert.ok(uv.getX(1) !== uv.getX(0) && uv.getY(2) !== uv.getY(0));
  assert.deepEqual(atlas.array, new THREE.PlaneGeometry().attributes.uv.array);
});

function fixture() {
  const scene = new THREE.Group();
  const atlas = new THREE.Texture();
  atlas.channel = 1;
  atlas.anisotropy = 8;
  const geometry = new THREE.PlaneGeometry();
  geometry.setAttribute('uv1', geometry.attributes.uv.clone());
  const materials = new Map<string, THREE.MeshPhysicalMaterial>();
  function part(name: string, surface: string) {
    let material = materials.get(surface);
    if (!material) {
      material = new THREE.MeshPhysicalMaterial({
        name: surface, map: new THREE.Texture(), normalMap: new THREE.Texture(),
        roughnessMap: new THREE.Texture(), normalScale: new THREE.Vector2(1, -1),
      });
      material.map!.colorSpace = THREE.SRGBColorSpace;
      materials.set(surface, material);
    }
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    scene.add(mesh);
    return mesh;
  }
  const felt = part('Hero_TableFelt', 'Hero_EmeraldBaize');
  const wood = part('Hero_RailE', 'Hero_Mahogany');
  part('Hero_BilliardLamp_ShadeOut_0', 'Hero_EmeraldLampGlass');
  part('Hero_PocketWell_corner_bl', 'Hero_PocketLeather');
  const rims = manifest.lamps.map((_, i) => part('Hero_BilliardLamp_Rim_' + i, 'Hero_BrushedBrass'));
  const { finishes } = applyCyclesLightmapsToParlor(scene, manifest, { table: atlas });
  return { atlas, felt, wood, finishes, rims };
}

test('table keeps packed roughness, normal orientation and the independent Cycles UV set', () => {
  const { atlas, felt, wood } = fixture();
  for (const mat of [felt.material, wood.material]) {
    assert.ok(mat.lightMap && mat.roughnessMap);
    assert.equal(mat.lightMap, atlas);
    assert.equal(mat.lightMap.channel, 1);
    assert.equal(mat.map?.colorSpace, THREE.SRGBColorSpace);
    assert.equal(mat.normalMap?.colorSpace, THREE.NoColorSpace);
    assert.equal(mat.normalScale.y, -mat.normalScale.x);
    assert.equal(mat.roughnessMap.colorSpace, THREE.NoColorSpace);
    assert.equal(mat.roughnessMap.anisotropy, 8);
    assert.equal(mat.metalness, 0);
  }
});

test('cue shares texture sources while fitting its own UV repeat and preserving rail UVs', () => {
  const { finishes, wood } = fixture();
  const rig = new CueAndAimRig();
  rig.setFinishes(finishes);
  const parts = rig.cueStick.children as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[];
  assert.equal(parts.length, 6);
  assert.ok(parts.every(part => part.castShadow));
  const bounds = new THREE.Box3().setFromObject(rig.cueStick);
  assert.ok(Math.abs(bounds.min.x + 1.482) < 1e-6 && Math.abs(bounds.max.x) < 1e-6);
  // All ten sections retain their original 36-sided cylinders, caps and UVs.
  const cylinder = new THREE.CylinderGeometry(1, 1, 1, 36);
  assert.equal(parts.reduce((sum, part) => sum + part.geometry.index!.count, 0), 10 * cylinder.index!.count);
  for (const { material } of parts) {
    assert.ok(material.map && material.normalMap && material.roughnessMap);
    assert.equal(material.normalScale.y, -material.normalScale.x);
  }
  const shaft = parts.find(({ geometry }) =>
    geometry instanceof THREE.CylinderGeometry && geometry.parameters.height > 0.6)!.material;
  assert.equal(shaft.map?.source, wood.material.map?.source);
  assert.ok(shaft.map!.repeat.y > 1 && shaft.map!.repeat.x < 0.1);
  assert.deepEqual(shaft.normalMap?.repeat, shaft.map?.repeat);
  assert.deepEqual(shaft.roughnessMap?.repeat, shaft.map?.repeat);
  assert.deepEqual(wood.material.map?.repeat, new THREE.Vector2(1, 1));
});

test('each milk-glass cap uses its own pendant center despite the shared brass material', () => {
  const { rims } = fixture();
  for (const [i, rim] of rims.entries()) {
    const shader = {
      vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader,
      uniforms: {} as Record<string, THREE.IUniform<unknown>>,
    };
    rim.material.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    const [x, , z] = manifest.lamps[i].position;
    assert.deepEqual(shader.uniforms.diffuserCenter.value, new THREE.Vector2(x, z));
    assert.match(shader.fragmentShader, /mix\(milkGlass, outgoingLight/);
  }
});

test('idle camera views reuse the key shadow and moving or hidden casters refresh it', async () => {
  const { ShadowCache } = await import('../src/render/shadow-cache.ts');
  const cache = new ShadowCache();
  const group = new THREE.Group();
  const mesh = new THREE.Mesh();
  mesh.castShadow = true;
  group.add(mesh);
  group.updateMatrixWorld();
  assert.ok(cache.changed([group]));
  assert.equal(cache.changed([group]), false);
  mesh.geometry = new THREE.SphereGeometry();
  assert.ok(cache.changed([group]));
  assert.equal(cache.changed([group]), false);
  group.position.x = 0.1;
  group.updateMatrixWorld();
  assert.ok(cache.changed([group]));
  group.visible = false;
  assert.ok(cache.changed([group]));
  assert.equal(cache.changed([group]), false);
  group.visible = true;
  assert.ok(cache.changed([group]));
  const replacement = new THREE.Mesh();
  replacement.castShadow = true;
  group.remove(mesh).add(replacement);
  group.updateMatrixWorld();
  assert.ok(cache.changed([group]));
});

test('small balls save vertex work, resolving full detail near the camera and at high DPI', async () => {
  const { BallDetail } = await import('../src/render/ball-detail.ts');
  const detail = new BallDetail();
  const camera = new THREE.PerspectiveCamera(60, 1);
  const mesh = new THREE.Mesh(detail.close);
  function move(z: number, height = 1080, x = 0) {
    mesh.position.set(x, 0, -z);
    mesh.updateMatrixWorld();
    detail.select(mesh, camera, height);
    return mesh.geometry;
  }
  assert.equal(move(2.5), detail.distant);
  assert.equal(move(0.85), detail.distant);
  assert.equal(move(0.85, 1080, 0.8), detail.close);
  assert.equal(move(0.85), detail.close);
  assert.equal(move(2.5, 4320), detail.close);
  assert.equal(move(0), detail.close);
  assert.equal(detail.distant.parameters.radius, detail.close.parameters.radius);
});
