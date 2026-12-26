import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  bakeBounceLight,
  sampleBounceVolume,
  type BounceScene,
} from '../src/three-kit/bounce-light/index.ts';
import { BOUNCE_THREE } from '../src/three-kit/bounce-light/three-adapter.ts';
import { patchCyclesLightmapMaterial } from '../src/render/lightmap-material.ts';
import {
  createParlorBounceController,
  PARLOR_BOUNCE_CONFIG,
  PARLOR_BOUNCE_UNIFORMS,
  patchParlorBounceMaterial,
  patchParlorDynamicShader,
  patchParlorStaticSpecularBounce,
  patchParlorStaticSpecularShader,
} from '../src/render/parlor-bounce.ts';
import {
  buildParlorBounceScene,
  PARLOR_BOUNCE_SCENE,
} from '../src/render/parlor-bounce-scene.ts';

test('Three.js standard and physical shaders contain all bounce-light anchors and patch cleanly', () => {
  for (const lib of [THREE.ShaderLib.standard, THREE.ShaderLib.physical]) {
    assert.ok(lib.vertexShader.includes(BOUNCE_THREE.vertexCommon));
    assert.ok(lib.vertexShader.includes(BOUNCE_THREE.vertexProject));
    assert.ok(lib.fragmentShader.includes(BOUNCE_THREE.fragmentCommon));
    assert.ok(lib.fragmentShader.includes(BOUNCE_THREE.fragmentTotalDiffuse));

    const dynShader = {
      vertexShader: lib.vertexShader,
      fragmentShader: lib.fragmentShader,
      uniforms: {} as Record<string, THREE.IUniform<unknown>>,
    };
    patchParlorDynamicShader(dynShader, PARLOR_BOUNCE_UNIFORMS);
    assert.ok(dynShader.vertexShader.includes('varying vec3 vBounceWorld;'));
    assert.ok(dynShader.fragmentShader.includes('sampleBounceVolumeGpu('));
    assert.ok(dynShader.fragmentShader.includes('reflectedLight.indirectDiffuse += bounceDiffuse * uBounceStrength;'));
    assert.ok(dynShader.fragmentShader.includes('max( 0.0, bounceGeoN.y )'));
    assert.equal(dynShader.fragmentShader.includes('mix( 1.00, 0.35,'), false);
    assert.equal(dynShader.uniforms.uBounceIrradiance, PARLOR_BOUNCE_UNIFORMS.uBounceIrradiance);

    const once = dynShader.fragmentShader;
    patchParlorDynamicShader(dynShader, PARLOR_BOUNCE_UNIFORMS);
    assert.equal(dynShader.fragmentShader, once, 'patchParlorDynamicShader must be idempotent');

    const staticSpecShader = {
      vertexShader: lib.vertexShader,
      fragmentShader: lib.fragmentShader,
      uniforms: {} as Record<string, THREE.IUniform<unknown>>,
    };
    patchParlorStaticSpecularShader(staticSpecShader, PARLOR_BOUNCE_UNIFORMS);
    assert.ok(staticSpecShader.fragmentShader.includes('sampleBounceVolumeGpu('));
    assert.ok(staticSpecShader.fragmentShader.includes('reflectedLight.indirectSpecular +='));
    assert.equal(
      staticSpecShader.fragmentShader.includes('reflectedLight.indirectDiffuse +='),
      false,
      'static specular bounce must never double-count Cycles lightmapped diffuse GI',
    );
  }
});

test('material patchers preserve custom cache keys and chain Cycles lightmap onBeforeCompile cleanly', () => {
  const dynMat = new THREE.MeshPhysicalMaterial({ name: 'Ball_Cue' });
  let prevCalled = false;
  dynMat.customProgramCacheKey = () => 'custom_ball_v1';
  dynMat.onBeforeCompile = () => {
    prevCalled = true;
  };

  patchParlorBounceMaterial(dynMat);
  assert.equal(dynMat.customProgramCacheKey(), `custom_ball_v1|${PARLOR_BOUNCE_CONFIG.dynamicProgramKey}`);
  patchParlorBounceMaterial(dynMat);
  assert.equal(dynMat.customProgramCacheKey(), `custom_ball_v1|${PARLOR_BOUNCE_CONFIG.dynamicProgramKey}`);

  const dynShader = {
    vertexShader: THREE.ShaderLib.physical.vertexShader,
    fragmentShader: THREE.ShaderLib.physical.fragmentShader,
    uniforms: {} as Record<string, THREE.IUniform<unknown>>,
  };
  dynMat.onBeforeCompile(dynShader as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  assert.equal(prevCalled, true);
  assert.ok(dynShader.fragmentShader.includes('sampleBounceVolumeGpu('));

  // Chain static specular bounce AFTER patchCyclesLightmapMaterial
  const lmMat = new THREE.MeshStandardMaterial({ name: 'Hero_Mahogany' });
  const fakeLm = new THREE.Texture();
  patchCyclesLightmapMaterial(lmMat, fakeLm, 3.8, 'Hero_RailW');
  const lmKeyBefore = lmMat.customProgramCacheKey();
  assert.ok(lmKeyBefore.startsWith('felt_cycles_lm_v3_'));

  patchParlorStaticSpecularBounce(lmMat);
  assert.equal(lmMat.customProgramCacheKey(), `${lmKeyBefore}|${PARLOR_BOUNCE_CONFIG.staticSpecularProgramKey}`);
  patchParlorStaticSpecularBounce(lmMat);
  assert.equal(lmMat.customProgramCacheKey(), `${lmKeyBefore}|${PARLOR_BOUNCE_CONFIG.staticSpecularProgramKey}`);

  const lmShader = {
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    uniforms: {} as Record<string, THREE.IUniform<unknown>>,
  };
  lmMat.onBeforeCompile(lmShader as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  assert.ok(lmShader.fragmentShader.includes('iblIrradiance = vec3( 0.0 );'));
  assert.ok(lmShader.fragmentShader.includes('sampleBounceVolumeGpu('));
  assert.equal(lmShader.fragmentShader.includes('reflectedLight.indirectDiffuse +='), false);
});

test('parlor lightfield produces upward emerald-baize bounce at Layer 1 and cools North vs warm sconces', () => {
  const scene = buildParlorBounceScene();
  assert.ok(scene.lights.length > 0);
  assert.ok(scene.blockers.length > 0);

  const volume = bakeBounceLight(scene);
  assert.ok(volume.stats.pageCount > 0);
  assert.ok(
    volume.stats.textureBytes <= PARLOR_BOUNCE_SCENE.maxMemoryBytes,
    `expected <= ${PARLOR_BOUNCE_SCENE.maxMemoryBytes} bytes, got ${volume.stats.textureBytes}`,
  );
  assert.ok(volume.stats.patchCount > 0, 'expected auto-bounce secondary patches');

  // Layer 1 (y = 0.8486 m) directly on the billiard ball plane receives strong emerald bounce from below.
  const ballBottom = sampleBounceVolume(volume, 0.0, 0.8486, 0.0, 0, -1, 0);
  const ballTop = sampleBounceVolume(volume, 0.0, 0.8486, 0.0, 0, 1, 0);
  assert.ok(
    ballBottom.irradiance[1] > 1.8 &&
      ballBottom.irradiance[1] > ballBottom.irradiance[0] * 2.0 &&
      ballBottom.irradiance[1] > ballBottom.irradiance[2] * 1.5,
    `expected emerald-dominant irradiance at Layer 1, got ${ballBottom.irradiance}`,
  );
  assert.ok(
    ballBottom.direction[1] < -0.35,
    `expected downward bounce direction toward emerald felt, got ${ballBottom.direction}`,
  );
  assert.ok(
    ballBottom.diffuse[1] > ballTop.diffuse[1] * 1.8,
    `expected ball underside (${ballBottom.diffuse[1].toFixed(3)}) to catch more emerald bounce than crown (${ballTop.diffuse[1].toFixed(3)})`,
  );

  // Rack spot and cue spot also receive consistent emerald bounce from the playing bed.
  const rackBottom = sampleBounceVolume(volume, 0.58, 0.8486, 0.0, 0, -1, 0);
  const cueBottom = sampleBounceVolume(volume, -0.635, 0.8486, 0.0, 0, -1, 0);
  assert.ok(rackBottom.diffuse[1] > 1.5 && rackBottom.direction[1] < -0.35);
  assert.ok(cueBottom.diffuse[1] > 1.5 && cueBottom.direction[1] < -0.35);

  // Under the solid table slab (y = 0.35 and Layer 0 y = 0.25), table light is strongly blocked.
  const underSlab35 = sampleBounceVolume(volume, 0.0, 0.35, 0.0, 0, 1, 0);
  const underSlab25 = sampleBounceVolume(volume, 0.0, 0.25, 0.0, 0, 1, 0);
  assert.ok(
    underSlab35.irradiance[1] < ballBottom.irradiance[1] * 0.12,
    `expected strong attenuation beneath table slab at y=0.35, got ${underSlab35.irradiance[1]} vs ${ballBottom.irradiance[1]}`,
  );
  assert.ok(
    underSlab25.irradiance[1] < 0.08,
    `expected dark under-table Layer 0 at y=0.25, got ${underSlab25.irradiance}`,
  );

  // Cool rainy midnight North window vs warm amber brass wall sconces directional color separation.
  const northWindow = sampleBounceVolume(volume, 0.0, 1.35, -2.2, 0, 0, -1);
  assert.ok(
    northWindow.irradiance[2] > northWindow.irradiance[0] * 1.8,
    `expected cool blue North window dominance, got ${northWindow.irradiance}`,
  );
  assert.ok(
    northWindow.direction[2] < -0.45,
    `expected North window direction pointing -Z, got ${northWindow.direction}`,
  );

  const eastSconce = sampleBounceVolume(volume, 2.9, 1.35, 0.5, 1, 0, 0);
  assert.ok(
    eastSconce.irradiance[0] > eastSconce.irradiance[2] * 2.5,
    `expected warm amber East sconce/candle dominance, got ${eastSconce.irradiance}`,
  );
  assert.ok(
    eastSconce.direction[0] > 0.45,
    `expected East sconce direction pointing +X, got ${eastSconce.direction}`,
  );

  const westSconce = sampleBounceVolume(volume, -2.9, 1.35, 1.5, -1, 0, 0);
  assert.ok(
    westSconce.irradiance[0] > westSconce.irradiance[2] * 2.5,
    `expected warm amber West sconce dominance, got ${westSconce.irradiance}`,
  );
  assert.ok(
    westSconce.direction[0] < -0.25,
    `expected West sconce direction pointing -X, got ${westSconce.direction}`,
  );
});

test('solid table slab blocker prevents light bleed to y = 0.35 underneath', () => {
  const full = buildParlorBounceScene();
  // Isolate the table slab + emerald felt + overhead pendants with an exact layer at y = 0.35
  const tableLights = full.lights.filter(
    (l) =>
      (l.kind === 'rect' && Math.abs(l.center[1] - PARLOR_BOUNCE_SCENE.feltEmitterY) < 0.01) ||
      (l.kind === 'point' && Math.abs(l.position[1] - PARLOR_BOUNCE_SCENE.pendantY) < 0.01),
  );
  assert.ok(tableLights.length >= 6);

  const isolatedScene: BounceScene = {
    lights: tableLights,
    blockers: [full.blockers[0]!], // Solid billiards table slate + cabinet slab [-1.435..1.435, 0.597..0.818, -0.800..0.800]
    settings: {
      ...full.settings,
      heights: [0.25, 0.35, PARLOR_BOUNCE_SCENE.heights[1], 1.35],
      includeAutoBounce: false,
    },
  };

  const vol = bakeBounceLight(isolatedScene);
  const aboveFelt = sampleBounceVolume(vol, 0.0, PARLOR_BOUNCE_SCENE.heights[1], 0.0, 0, -1, 0);
  const beneathSlab = sampleBounceVolume(vol, 0.0, 0.35, 0.0, 0, 1, 0);

  assert.ok(aboveFelt.irradiance[1] > 1.8, `expected bright emerald felt above slab, got ${aboveFelt.irradiance}`);
  assert.ok(
    beneathSlab.irradiance[0] < 0.005 && beneathSlab.irradiance[1] < 0.005 && beneathSlab.irradiance[2] < 0.005,
    `expected zero bleed beneath solid table slab at y=0.35, got ${beneathSlab.irradiance}`,
  );
});

test('patched dynamic and lightmapped parlor materials stay within 16 WebGL2 fragment samplers', () => {
  const tex = () => new THREE.Texture();

  const extractSamplers = (fragSrc: string): string[] => {
    const matches = fragSrc.matchAll(/uniform\s+(?:(?:highp|mediump|lowp)\s+)?sampler\w+\s+([A-Za-z0-9_,\s]+);/g);
    const names: string[] = [];
    for (const match of matches) {
      for (const name of match[1].split(',')) {
        const trimmed = name.trim();
        if (trimmed) names.push(trimmed);
      }
    }
    return names;
  };
  const basePhysicalSamplers = new Set(extractSamplers(THREE.ShaderLib.physical.fragmentShader));
  const countCustomSamplers = (fragSrc: string): string[] =>
    extractSamplers(fragSrc).filter((name) => !basePhysicalSamplers.has(name));

  const countStandardBuiltins = (mat: THREE.MeshStandardMaterial): number => {
    // Three.js physical/standard binds envMap + dfgLUT (when env active) + directional shadowMap = 3
    let count = 3;
    for (const slot of [
      mat.map,
      mat.normalMap,
      mat.roughnessMap,
      mat.metalnessMap,
      mat.aoMap,
      mat.emissiveMap,
      mat.lightMap,
    ]) {
      if (slot) count += 1;
    }
    if (mat instanceof THREE.MeshPhysicalMaterial && mat.clearcoatRoughnessMap) count++;
    return count;
  };

  // Worst-case dynamic material: obsidian billiard ball with map + emissiveMap + clearcoat
  const obsidianBall = patchParlorBounceMaterial(
    new THREE.MeshPhysicalMaterial({
      name: 'Ball_Obsidian',
      map: tex(),
      emissiveMap: tex(),
      normalMap: tex(),
      roughnessMap: tex(),
      clearcoatRoughnessMap: tex(),
      clearcoat: 0.9,
    }),
  );

  // Worst-case static material: Cycles-lightmapped PBR prop with full map stack + static specular bounce
  const parlorProp = new THREE.MeshStandardMaterial({
    name: 'Arch_Parquet',
    map: tex(),
    normalMap: tex(),
    roughnessMap: tex(),
    metalnessMap: tex(),
    aoMap: tex(),
  });
  patchCyclesLightmapMaterial(parlorProp, tex(), 3.8, 'Arch_Floor');
  patchParlorStaticSpecularBounce(parlorProp);

  for (const mat of [obsidianBall, parlorProp]) {
    const shader = {
      uniforms: {} as Record<string, THREE.IUniform<unknown>>,
      vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader,
    };
    mat.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    const customSamplers = countCustomSamplers(shader.fragmentShader);
    const totalSamplers = countStandardBuiltins(mat) + customSamplers.length;
    const expected = mat === obsidianBall ? 6 : 4;
    assert.equal(customSamplers.length, expected,
      `${mat.name} requires ${expected} custom samplers, found ${customSamplers.join(', ')}`);
    assert.ok(
      totalSamplers <= 16,
      `${mat.name} exceeded 16 WebGL2 fragment texture units (${totalSamplers}): ${customSamplers.join(', ')}`,
    );
  }
});

test('parlor bounce controller runs sliced fallback, ramps arrival smoothly, toggles instantly, and disposes cleanly', async () => {
  const scene = buildParlorBounceScene();
  const controller = createParlorBounceController(scene, { useWorker: false });
  const stats = await controller.ready;
  assert.ok(stats !== null);
  assert.ok(stats.pageCount > 0);
  assert.ok(stats.textureBytes <= PARLOR_BOUNCE_SCENE.maxMemoryBytes);

  controller.update(1.0);
  assert.equal(PARLOR_BOUNCE_UNIFORMS.uBounceStrength.value, 0);

  controller.update(1.325);
  assert.ok(
    PARLOR_BOUNCE_UNIFORMS.uBounceStrength.value > 0.2 && PARLOR_BOUNCE_UNIFORMS.uBounceStrength.value < 0.9,
    `expected mid-ramp arrival strength, got ${PARLOR_BOUNCE_UNIFORMS.uBounceStrength.value}`,
  );

  controller.update(2.0);
  assert.equal(PARLOR_BOUNCE_UNIFORMS.uBounceStrength.value, 1);

  // Instant OFF/ON toggle preserves arrived state without restarting the 0.65 s arrival ramp
  controller.setEnabled(false);
  assert.equal(PARLOR_BOUNCE_UNIFORMS.uBounceStrength.value, 0);
  assert.equal(controller.stats()?.enabled, false);

  controller.update(2.1);
  assert.equal(PARLOR_BOUNCE_UNIFORMS.uBounceStrength.value, 0);

  controller.setEnabled(true);
  assert.equal(PARLOR_BOUNCE_UNIFORMS.uBounceStrength.value, 1);
  assert.equal(controller.stats()?.enabled, true);

  controller.update(2.116);
  assert.equal(PARLOR_BOUNCE_UNIFORMS.uBounceStrength.value, 1);

  controller.dispose();
  assert.equal(PARLOR_BOUNCE_UNIFORMS.uBounceStrength.value, 0);
  assert.equal(controller.stats(), null);
});
