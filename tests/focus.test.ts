import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';
import { createPostPipeline } from '../src/render/post-pipeline.ts';

test('the actual fallback edge shader reads the resolved frame at level zero', (t) => {
  // Inspect the shader that the composer receives, so a change to the Three.js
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
  assert.match(pass.material.fragmentShader, /textureLod\(\s*tex2D,\s*uv,\s*0\.0\s*\)/);
  assert.doesNotMatch(pass.material.fragmentShader, /\btexture(?:2D)?\s*\(\s*tex2D\b/);
});
