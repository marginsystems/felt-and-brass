import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { ParlorAudio } from '../src/audio/parlor-audio.ts';
import { BallDetail } from '../src/render/ball-detail.ts';
import { CueAndAimRig } from '../src/render/cue-and-aim.ts';
import { AppLifecycle, disposeParlorGpu } from '../src/render/lifecycle.ts';
import { NumberedBalls } from '../src/render/numbered-balls.ts';
import { createRainyMidnightWindowMaterial } from '../src/render/window-shader.ts';

function createHarness(initialHidden = false) {
  const canvas = new EventTarget();
  const win = new EventTarget();
  const docTarget = new EventTarget();
  let hidden = initialHidden;
  Object.defineProperty(docTarget, 'hidden', {
    get: () => hidden,
    configurable: true,
  });
  const doc = docTarget as EventTarget & { readonly hidden: boolean };

  let nextId = 1;
  const scheduled = new Map<number, FrameRequestCallback>();
  const requestedIds: number[] = [];
  const cancelledIds: number[] = [];
  const frames: number[] = [];
  let pauses = 0;
  let resumes = 0;
  let contextLosses = 0;
  let contextRestores = 0;
  let disposes = 0;

  const lifecycle = new AppLifecycle({
    canvas,
    doc,
    win,
    requestFrame: (cb) => {
      const id = nextId++;
      scheduled.set(id, cb);
      requestedIds.push(id);
      return id;
    },
    cancelFrame: (id) => {
      cancelledIds.push(id);
      scheduled.delete(id);
    },
    onFrame: (now) => {
      frames.push(now);
    },
    onPause: () => {
      pauses++;
    },
    onResume: () => {
      resumes++;
    },
    onContextLost: () => {
      contextLosses++;
    },
    onContextRestored: () => {
      contextRestores++;
    },
    onDispose: () => {
      disposes++;
    },
  });

  const setHidden = (value: boolean) => {
    hidden = value;
    doc.dispatchEvent(new Event('visibilitychange'));
  };

  const flushFrame = (now: number) => {
    const entries = [...scheduled.entries()];
    assert.equal(entries.length, 1, `expected exactly 1 pending RAF, found ${entries.length}`);
    const [id, cb] = entries[0];
    scheduled.delete(id);
    cb(now);
  };

  const pageEvent = (type: 'pagehide' | 'pageshow', persisted: boolean) => {
    const event = new Event(type);
    Object.defineProperty(event, 'persisted', { value: persisted });
    win.dispatchEvent(event);
  };

  return {
    canvas,
    win,
    doc,
    lifecycle,
    scheduled,
    requestedIds,
    cancelledIds,
    frames,
    setHidden,
    flushFrame,
    pageEvent,
    counts: () => ({ pauses, resumes, contextLosses, contextRestores, disposes }),
  };
}

test('hidden tab cancels the single RAF handle and visible tab resumes without stacking chains', () => {
  const h = createHarness(false);

  // Visibility churn before assets finish loading must not start rendering early.
  h.setHidden(true);
  h.setHidden(false);
  assert.equal(h.scheduled.size, 0);
  assert.equal(h.lifecycle.pendingFrameId, null);

  h.lifecycle.start();
  assert.equal(h.scheduled.size, 1);
  assert.equal(h.lifecycle.pendingFrameId, 1);

  h.flushFrame(16);
  assert.deepEqual(h.frames, [16]);
  assert.equal(h.scheduled.size, 1);
  assert.equal(h.lifecycle.pendingFrameId, 2);

  // Redundant visible events while already running never stack a second RAF chain.
  h.setHidden(false);
  h.setHidden(false);
  assert.equal(h.scheduled.size, 1);
  assert.equal(h.lifecycle.pendingFrameId, 2);
  assert.deepEqual(h.requestedIds, [1, 2]);

  // Going hidden cancels the exact stored RAF handle and pauses rendering.
  h.setHidden(true);
  assert.equal(h.scheduled.size, 0);
  assert.equal(h.lifecycle.pendingFrameId, null);
  assert.deepEqual(h.cancelledIds, [2]);
  const pausedCounts = h.counts();
  assert.equal(pausedCounts.pauses, 2);

  // Returning to visible schedules exactly one fresh RAF handle.
  h.setHidden(false);
  assert.equal(h.scheduled.size, 1);
  assert.equal(h.lifecycle.pendingFrameId, 3);
  assert.equal(h.counts().resumes, pausedCounts.resumes + 1);

  h.flushFrame(500);
  assert.deepEqual(h.frames, [16, 500]);
  assert.equal(h.scheduled.size, 1);
  assert.equal(h.lifecycle.pendingFrameId, 4);

  h.lifecycle.dispose();
});

test('starting while hidden waits until the tab becomes visible', () => {
  const h = createHarness(true);
  h.lifecycle.start();
  assert.equal(h.scheduled.size, 0);
  assert.equal(h.lifecycle.pendingFrameId, null);

  h.setHidden(false);
  assert.equal(h.scheduled.size, 1);
  h.flushFrame(32);
  assert.deepEqual(h.frames, [32]);

  h.lifecycle.dispose();
});

test('webglcontextlost calls preventDefault, cancels pending RAF, and webglcontextrestored resumes cleanly', () => {
  const h = createHarness(false);
  h.lifecycle.start();
  assert.equal(h.lifecycle.pendingFrameId, 1);

  const lostEvent = new Event('webglcontextlost', { cancelable: true });
  h.canvas.dispatchEvent(lostEvent);

  assert.equal(lostEvent.defaultPrevented, true);
  assert.equal(h.lifecycle.isContextLost, true);
  assert.equal(h.lifecycle.pendingFrameId, null);
  assert.equal(h.scheduled.size, 0);
  assert.deepEqual(h.cancelledIds, [1]);
  assert.equal(h.counts().contextLosses, 1);
  assert.equal(h.counts().pauses, 1);

  // Becoming visible while context is still lost must NOT restart the loop.
  h.setHidden(false);
  assert.equal(h.scheduled.size, 0);
  assert.equal(h.lifecycle.pendingFrameId, null);

  // Restoring context while visible resumes exactly one RAF chain.
  h.canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(h.lifecycle.isContextLost, false);
  assert.equal(h.counts().contextRestores, 1);
  assert.equal(h.scheduled.size, 1);
  assert.equal(h.lifecycle.pendingFrameId, 2);

  h.flushFrame(64);
  assert.deepEqual(h.frames, [64]);

  // If context restores while hidden, stay paused until visibility returns.
  h.setHidden(true);
  const lostWhileHidden = new Event('webglcontextlost', { cancelable: true });
  h.canvas.dispatchEvent(lostWhileHidden);
  assert.equal(lostWhileHidden.defaultPrevented, true);
  h.canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(h.lifecycle.isContextLost, false);
  assert.equal(h.scheduled.size, 0);

  h.setHidden(false);
  assert.equal(h.scheduled.size, 1);

  h.lifecycle.dispose();
});

test('pagehide respects bfcache persistence and makes non-persisted teardown strictly idempotent', () => {
  const h = createHarness(false);
  h.lifecycle.start();
  assert.equal(h.lifecycle.pendingFrameId, 1);

  // Persisted pagehide (bfcache) pauses RAF without disposing GPU resources.
  h.pageEvent('pagehide', true);
  assert.equal(h.lifecycle.disposed, false);
  assert.equal(h.counts().disposes, 0);
  assert.equal(h.scheduled.size, 0);
  assert.deepEqual(h.cancelledIds, [1]);

  // Persisted pageshow resumes a single RAF chain.
  h.pageEvent('pageshow', true);
  assert.equal(h.scheduled.size, 1);
  assert.equal(h.lifecycle.pendingFrameId, 2);

  // Non-persisted pagehide runs full disposal once and cancels the pending RAF.
  h.pageEvent('pagehide', false);
  assert.equal(h.lifecycle.disposed, true);
  assert.equal(h.counts().disposes, 1);
  assert.equal(h.scheduled.size, 0);
  assert.deepEqual(h.cancelledIds, [1, 2]);

  // Repeated pagehide, direct dispose(), visibilitychange, and context events are no-ops.
  h.pageEvent('pagehide', false);
  h.lifecycle.dispose();
  h.setHidden(false);
  h.canvas.dispatchEvent(new Event('webglcontextrestored'));
  const postDisposeLost = new Event('webglcontextlost', { cancelable: true });
  h.canvas.dispatchEvent(postDisposeLost);

  assert.equal(postDisposeLost.defaultPrevented, false);
  assert.equal(h.counts().disposes, 1);
  assert.equal(h.scheduled.size, 0);
  assert.equal(h.lifecycle.pendingFrameId, null);
});

test('disposeParlorGpu deduplicates and releases every subsystem, scene resource, renderer, and WebGL context', () => {
  const scene = new THREE.Scene();

  const envTex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const streetTex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const sharedMap = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const lightMap = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const pointsMap = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  scene.environment = envTex;

  const sharedGeo = new THREE.BoxGeometry(1, 1, 1);
  const sharedMat = new THREE.MeshStandardMaterial({ map: sharedMap, lightMap });
  const meshA = new THREE.Mesh(sharedGeo, sharedMat);
  const meshB = new THREE.Mesh(sharedGeo, sharedMat);

  const windowMaterial = createRainyMidnightWindowMaterial();
  windowMaterial.uniforms.uStreet.value = streetTex;
  const windowGeo = new THREE.PlaneGeometry(2, 2);
  const windowMesh = new THREE.Mesh(windowGeo, windowMaterial);

  const pointsGeo = new THREE.BufferGeometry();
  const pointsMat = new THREE.PointsMaterial({ map: pointsMap });
  const dust = new THREE.Points(pointsGeo, pointsMat);

  const lineGeo = new THREE.BufferGeometry();
  const lineMat = new THREE.LineBasicMaterial();
  const trail = new THREE.Line(lineGeo, lineMat);

  const keyLight = new THREE.DirectionalLight(0xffffff, 1);
  const shadowRT = new THREE.WebGLRenderTarget(16, 16);
  keyLight.shadow.map = shadowRT;

  const detail = new BallDetail();
  const ballResin = new THREE.MeshPhysicalMaterial();
  const numbered = new NumberedBalls(detail, ballResin);
  const cueRig = new CueAndAimRig();
  const shardGeo = new THREE.OctahedronGeometry(0.01, 0);

  scene.add(meshA, meshB, windowMesh, dust, trail, keyLight, numbered, cueRig.group);

  const disposeCounts = new Map<string, number>();
  const track = (name: string, target: { dispose: () => void }) => {
    const orig = target.dispose.bind(target);
    target.dispose = () => {
      disposeCounts.set(name, (disposeCounts.get(name) ?? 0) + 1);
      orig();
    };
  };

  track('envTex', envTex);
  track('streetTex', streetTex);
  track('sharedMap', sharedMap);
  track('lightMap', lightMap);
  track('pointsMap', pointsMap);
  track('sharedGeo', sharedGeo);
  track('sharedMat', sharedMat);
  track('windowGeo', windowGeo);
  track('windowMaterial', windowMaterial);
  track('pointsGeo', pointsGeo);
  track('pointsMat', pointsMat);
  track('lineGeo', lineGeo);
  track('lineMat', lineMat);
  track('shadowRT', shadowRT);
  track('detailClose', detail.close);
  track('detailDistant', detail.distant);
  track('ballResin', ballResin);
  track('shardGeo', shardGeo);

  let postDisposed = 0;
  let bounceDisposed = 0;
  let lightfieldDisposed = 0;
  let rendererDisposed = 0;
  let contextLostCalls = 0;
  let audioClosed = 0;

  const audio = new ParlorAudio();
  const origAudioDispose = audio.dispose.bind(audio);
  audio.dispose = () => {
    audioClosed++;
    origAudioDispose();
  };

  const renderer = {
    dispose: () => {
      rendererDisposed++;
    },
    getContext: () => ({
      isContextLost: () => false,
      getExtension: (name: string) =>
        name === 'WEBGL_lose_context' ? { loseContext: () => { contextLostCalls++; } } : null,
    }),
  } as unknown as THREE.WebGLRenderer;

  disposeParlorGpu({
    scene,
    renderer,
    post: { dispose: () => { postDisposed++; } },
    bounce: { dispose: () => { bounceDisposed++; } },
    disposeLightfield: () => { lightfieldDisposed++; },
    windowMaterial,
    numbered,
    cueRig,
    detail,
    shardGeo,
    audio,
  });

  for (const [name, count] of disposeCounts.entries()) {
    assert.equal(count, 1, `expected ${name} to be disposed exactly once, got ${count}`);
  }
  assert.equal(postDisposed, 1);
  assert.equal(bounceDisposed, 1);
  assert.equal(lightfieldDisposed, 1);
  assert.equal(audioClosed, 1);
  assert.equal(rendererDisposed, 1);
  assert.equal(contextLostCalls, 1);
  assert.equal(windowMaterial.uniforms.uStreet.value, null);
  assert.equal(scene.environment, null);
  assert.equal(scene.children.length, 0);
});

test('disposeParlorGpu tolerates already-lost contexts and throwing renderer teardown', () => {
  let loseCalls = 0;
  const alreadyLostRenderer = {
    dispose: () => {
      throw new Error('renderer already disposed');
    },
    getContext: () => ({
      isContextLost: () => true,
      getExtension: () => ({ loseContext: () => { loseCalls++; } }),
    }),
  } as unknown as THREE.WebGLRenderer;

  assert.doesNotThrow(() => {
    disposeParlorGpu({ scene: new THREE.Scene(), renderer: alreadyLostRenderer });
  });
  assert.equal(loseCalls, 0);
});

test('ParlorAudio.dispose stops room tone and closes AudioContext idempotently', (t) => {
  let stopped = 0;
  let disconnected = 0;
  let closed = 0;
  const fakeNode = () => ({
    connect() {},
    disconnect() { disconnected++; },
    gain: { value: 0, setTargetAtTime() {} },
    frequency: { value: 0 },
    Q: { value: 0 },
    type: '',
    buffer: null as unknown,
    loop: false,
    start() {},
    stop() { stopped++; },
  });
  class FakeAudioContext {
    state = 'running';
    sampleRate = 48000;
    currentTime = 0;
    destination = {};
    createGain() { return fakeNode(); }
    createBuffer(_ch: number, len: number) { return { getChannelData: () => new Float32Array(len) }; }
    createBufferSource() { return fakeNode(); }
    createBiquadFilter() { return fakeNode(); }
    resume() { return Promise.resolve(); }
    close() {
      closed++;
      this.state = 'closed';
      return Promise.resolve();
    }
  }
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { AudioContext: FakeAudioContext },
  });
  t.after(() => Reflect.deleteProperty(globalThis, 'window'));

  const audio = new ParlorAudio();
  audio.unlock();
  audio.dispose();
  audio.dispose();
  audio.unlock(); // Disposed audio never reopens an AudioContext.
  assert.equal(stopped, 1);
  assert.equal(closed, 1);
  assert.ok(disconnected >= 3);
});

test('src/main.ts wires AppLifecycle and disposeParlorGpu with a single RAF loop', () => {
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  assert.match(main, /new AppLifecycle\(\{/);
  assert.match(main, /canvas:\s*this\.renderer\.domElement/);
  assert.match(main, /disposeParlorGpu\(/);
  assert.match(main, /dispose\(\):\s*void/);
  assert.equal(main.match(/requestAnimationFrame\(/g)?.length, 1);
  assert.equal(main.match(/cancelAnimationFrame\(/g)?.length, 1);
  assert.doesNotMatch(main, /window\.addEventListener\('pagehide'/);
  assert.doesNotMatch(main, /document\.addEventListener\('visibilitychange'/);
});
