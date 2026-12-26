// Run from the project root on a Mergestorm Linux box. See docs/room-environment.md.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { chromium } from 'playwright';

const source = await readFile('public/hdr/env_parlor.hdr');
const loader = stripTypeScriptTypes(await readFile('src/render/room-environment.ts', 'utf8'));
const sha = data => createHash('sha256').update(data).digest('hex');
const args = ['--mute-audio', '--enable-webgl'];
if (process.env.MERGESTORM_BOX === '1') {
  if (process.env.SWIFT) args.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader');
  else args.push('--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist');
}
const server = await chromium.launchServer({ headless: true, args });
try {
  assert.ok(server.process().spawnargs.includes('--mute-audio'));
  const browser = await chromium.connect(server.wsEndpoint());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });

  // Keep the harness isolated from the app. Only these files are visible to the page.
  let atlas;
  const js = 'text/javascript';
  const files = new Map([
    ['/', { contentType: 'text/html', body: '<link rel="icon" href="data:,"><script type="importmap">{"imports":{"three":"/three.module.js"}}</script>' }],
    ['/three.module.js', { contentType: js, path: 'node_modules/three/build/three.module.js' }],
    ['/three.core.js', { contentType: js, path: 'node_modules/three/build/three.core.js' }],
    ['/HDRLoader.js', { contentType: js, path: 'node_modules/three/examples/jsm/loaders/HDRLoader.js' }],
    ['/room.js', { contentType: js, body: loader }],
    ['/hdr/env_parlor.hdr', { body: source }],
  ]);
  await page.route('**/*', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/capture') {
      atlas = request.postDataBuffer();
      files.set('/hdr/room-pmrem.bin', { body: atlas });
      return route.fulfill({ status: 204 });
    }
    return route.fulfill(files.get(path) ?? { status: 404 });
  });
  await page.goto('http://127.0.0.1/?mute=1');
  const result = await page.evaluate(async () => {
    const T = await import('/three.module.js');
    const { HDRLoader } = await import('/HDRLoader.js');
    const { loadRoomEnvironment } = await import('/room.js');
    const renderer = new T.WebGLRenderer();
    const gl = renderer.getContext();
    const hdr = await new HDRLoader().loadAsync('./hdr/env_parlor.hdr');
    hdr.mapping = T.EquirectangularReflectionMapping;
    const generator = new T.PMREMGenerator(renderer);
    const target = generator.fromEquirectangular(hdr);
    const { width, height, texture } = target;
    if (texture.type !== T.HalfFloatType || texture.format !== T.RGBAFormat) throw Error('Expected RGBA16F');
    renderer.setRenderTarget(target);
    const native = gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE) === gl.HALF_FLOAT;
    const data = new (native ? Uint16Array : Float32Array)(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, native ? gl.HALF_FLOAT : gl.FLOAT, data);
    if (gl.getError() !== gl.NO_ERROR) throw Error('CubeUV readback failed');
    // Every binary16 value is exactly representable as binary32.
    const halves = native ? data : Uint16Array.from(data, v => T.DataUtils.toHalfFloat(v));
    await fetch('/capture', { method: 'POST', body: halves });
    const baked = await loadRoomEnvironment();

    // A live PMREM, the loaded atlas, and a second context with float targets
    // disabled must produce the same reflections at several angles and finishes.
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', { alpha: false, antialias: false });
    const getExtension = context.getExtension.bind(context);
    context.getExtension = name => /^EXT_color_buffer_/.test(name) ? null : getExtension(name);
    const fallback = new T.WebGLRenderer({ canvas, context });
    const scene = new T.Scene();
    const camera = new T.OrthographicCamera(-3, 3, 0.625, -0.625, 0.01, 10);
    const geometry = new T.SphereGeometry(0.46, 96, 64);
    [0.02, 0.11, 0.27, 0.45, 0.7, 1].forEach((roughness, i) => {
      const material = new T.MeshPhysicalMaterial({ metalness: i < 4 ? 1 : 0, roughness, clearcoat: i === 4 ? 1 : 0 });
      const ball = new T.Mesh(geometry, material);
      ball.position.x = i - 2.5;
      scene.add(ball);
    });
    function render(r, env) {
      const g = r.getContext();
      r.setRenderTarget(null);
      r.setSize(768, 160);
      r.toneMapping = T.AgXToneMapping;
      scene.environment = env;
      r.render(scene, camera);
      const pixels = new Uint8Array(768 * 160 * 4);
      g.readPixels(0, 0, 768, 160, g.RGBA, g.UNSIGNED_BYTE, pixels);
      if (g.getError() !== g.NO_ERROR || !pixels.some((v, i) => i % 4 !== 3 && v > 100)) throw Error('Invalid reflection render');
      return pixels;
    }
    for (const angle of [0, 1.1, 3.3]) {
      camera.position.set(0, 4 * Math.sin(angle), 4 * Math.cos(angle));
      camera.lookAt(0, 0, 0);
      const reference = render(renderer, texture);
      for (const r of [renderer, fallback]) {
        const pixels = render(r, baked);
        const mismatch = reference.findIndex((v, i) => pixels[i] !== v);
        if (mismatch >= 0) throw Error('Reflection mismatch at byte ' + mismatch + ' (' + reference[mismatch] + ' vs ' + pixels[mismatch] + ')');
      }
    }
    return { width, height, revision: T.REVISION, native };
  });
  assert.deepEqual(errors, []);
  assert.equal(result.revision, '186');
  assert.equal(atlas.length, 768 * 1024 * 8);
  console.log('Six pixel-identical renders, including three without float targets.', result);
  const metadata = { ...result, format: 'RGBA16F-LE', sourceSha256: sha(source), atlasSha256: sha(atlas) };
  await writeFile('public/hdr/room-pmrem.bin', atlas);
  await writeFile('public/hdr/room-pmrem.json', JSON.stringify(metadata, null, 2) + '\n');
  console.log(metadata);
} finally {
  await server.close();
}
