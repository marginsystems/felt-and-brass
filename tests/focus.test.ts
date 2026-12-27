import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';
import { createPostPipeline } from '../src/render/post-pipeline.ts';

test('the actual fallback edge shader reads the resolved frame at level zero', (t) => {
  // Inspect the shader that the lens pipeline receives, so a change to the Three.js
  // sampling helper cannot silently disable the explicit LOD fix.
  const resize = t.mock.method(FXAAPass.prototype, 'setSize');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { innerWidth: 640, innerHeight: 360 },
  });
  t.after(() => Reflect.deleteProperty(globalThis, 'window'));
  const renderer = {
    getPixelRatio: () => 1,
    getContext: () => ({
      getExtension: () => null,
      getInternalformatParameter: () => new Int32Array(),
      getParameter: () => 4096,
    }),
  } as unknown as THREE.WebGLRenderer;
  const pipeline = createPostPipeline(renderer, new THREE.Scene(), new THREE.PerspectiveCamera());
  t.after(() => pipeline.dispose());
  const pass = resize.mock.calls[0]?.this as FXAAPass;
  assert.ok(pass instanceof FXAAPass, 'missing FXAA fallback');
  assert.match(pass.material.fragmentShader, /if \( !ShouldSkipPixel/);
  assert.equal(pass.material.fragmentShader.match(/return Sample\( tex2D, uv \);/g)?.length, 1);
  assert.match(pass.material.fragmentShader, /textureLod\(\s*tex2D,\s*uv,\s*0\.0\s*\)/);
  assert.doesNotMatch(pass.material.fragmentShader, /\btexture(?:2D)?\s*\(\s*tex2D\b/);
});

test('overhead MSAA bypasses the lens copy and restores depth blur after rotation', (t) => {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { innerWidth: 390, innerHeight: 844 },
  });
  t.after(() => Reflect.deleteProperty(globalThis, 'window'));
  const scene = new THREE.Scene();
  let target: THREE.WebGLRenderTarget | null = null;
  const draws: Array<{
    target: THREE.WebGLRenderTarget | null;
    source?: THREE.Texture;
    bloom?: THREE.Texture;
  }> = [];
  const renderer = {
    getPixelRatio: () => 2,
    getContext: () => ({
      getExtension: () => ({}),
      getInternalformatParameter: () => new Int32Array([4]),
      getParameter: () => 4096,
    }),
    setRenderTarget: (rt: THREE.WebGLRenderTarget | null) => { target = rt; },
    render: (object: THREE.Mesh | THREE.Scene) => {
      const uniforms = object instanceof THREE.Mesh && object.material instanceof THREE.ShaderMaterial
        ? object.material.uniforms : null;
      draws.push({ target, source: uniforms?.tDiffuse?.value, bloom: uniforms?.tBloom?.value });
    },
  } as unknown as THREE.WebGLRenderer;
  const pipeline = createPostPipeline(renderer, scene, new THREE.PerspectiveCamera());
  t.after(() => pipeline.dispose());
  for (const overhead of [false, true, false]) {
    draws.length = 0;
    pipeline.render(1, 1 / 60, 2, overhead, 0);
    const rt = draws[0].target!;
    assert.equal(rt.samples, 4);
    assert.equal(rt.resolveDepthBuffer, !overhead);
    assert.equal(rt.storeMultisampledDepthBuffer, !overhead);
    const fullSize = draws.filter(draw => draw.target?.width === rt.width);
    assert.equal(fullSize.length, overhead ? 1 : 2);
    assert.equal(rt.width * rt.height, 780 * 1688);
    const film = draws.at(-1)!;
    assert.equal(film.target, null);
    assert.equal(film.source, fullSize.at(-1)!.target!.texture);
    assert.equal(film.bloom, draws.at(-2)!.target!.texture);
    assert.equal(draws.at(-2)!.target!.width, rt.width / 2);
    pipeline.setSize(rt.height / 2, rt.width / 2, 2);
  }
});
