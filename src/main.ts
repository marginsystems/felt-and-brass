import './style.css';
import './mobile-table.css';
import './mobile-menus.css';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { readStreet } from './loading/street.ts';
import { openPhoneFiles, PHONE_FILES, type PhoneFiles } from './loading/phone.ts';

import { REMIX } from './remix.config.ts';
import { BilliardsSim, type BallState, type SimEvent } from './sim/billiards-sim.ts';
import { BALL_RADIUS, FELT_Y, POCKETS, SHARD_RADIUS, TABLE_HALF_D, TABLE_HALF_W } from './sim/constants.ts';
import { getDailyParlorSeed } from './sim/prng.ts';
import { RELIC_BY_ID, type RelicId } from './sim/relics.ts';
import { frameSeconds, turnToward } from './sim/steady.ts';

import { ParlorAudio } from './audio/parlor-audio.ts';
import { prepareStreet } from './render/window-shader.ts';
import { loadRoomEnvironment, phoneEnvironment } from './render/room-environment.ts';
import { compactShadowMap, phonePixelRatio } from './render/phone-budget.ts';
import { ContactShadows } from './render/contact-shadows.ts';
import { RoomVisibility } from './render/room-visibility.ts';
import { ShadowCache } from './render/shadow-cache.ts';
import { NumberedBalls } from './render/numbered-balls.ts';
import { BallDetail } from './render/ball-detail.ts';
import { BallReflections } from './render/ball-reflections.ts';
import { BallMaterialLibrary } from './render/ball-textures.ts';
import { ParlorCameraRig } from './render/camera-rig.ts';
import { CueAndAimRig } from './render/cue-and-aim.ts';
import { applyCyclesLightmapsToParlor, loadCyclesLightMaps } from './render/lightmap-material.ts';
import {
  createParlorBounceController,
  type ParlorBounceController,
  type ParlorBounceStats,
} from './render/parlor-bounce.ts';
import { buildParlorBounceScene } from './render/parlor-bounce-scene.ts';
import { createPostPipeline, type PostPipeline } from './render/post-pipeline.ts';
import type { ParlorManifest } from './render/types.ts';
import { ParlorVfxSystem } from './render/vfx.ts';
import {
  AppLifecycle,
  createDisposeTracker,
  disposeObject3D,
  disposeParlorGpu,
  disposeTexture,
} from './render/lifecycle.ts';
import { setLabel } from './ui/label.ts';
import { ShotSchool } from './ui/school.ts';
import { loadParlorLightfield, setLightfieldEnabled, disposeParlorLightfield } from './render/lightfield.ts';
import { PracticeMarks } from './render/chalk.ts';
import { canPlace, GhostMatch } from './sim/ghost.ts';
import { exampleStroke, judgeDrill, practiceRack } from './sim/practice.ts';

const MUTE_KEY = 'felt-and-brass.muted';
const BEST_KEY = 'felt-and-brass.best-run';
const SHOT_KEY = 'felt-and-brass.has-shot';
const TOUCH = window.matchMedia('(pointer: coarse)').matches;
// Phones and tablets load public/phone/ and draw into smaller buffers. An iPad with a
// trackpad reports a fine pointer. No Mac has touch points.
const HANDHELD = TOUCH || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const pixelRatio = () => HANDHELD
  ? phonePixelRatio(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1)
  : window.devicePixelRatio || 1;
// A silent QA launch survives reloads without changing anyone's stored preference.
const silentLaunch = new URLSearchParams(location.search).get('mute') === '1';

/** The HUD is refreshed every frame; this touches the page only when a text really changes. */
function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private windows can refuse storage; the game plays the same without it.
  }
}

declare global {
  interface Window {
    OWA?: {
      score?: (value: number, opts?: { unit?: string; board?: string }) => void;
      open?: (url: string) => boolean;
    };
    __FELT__?: {
      ready: boolean;
      startRun: (daily?: boolean) => void;
      setOverhead: (on: boolean) => void;
      setAim: (angle: number, power?: number) => void;
      fireShot: (angle: number, power: number, topSpin?: number, sideSpin?: number) => void;
      setupShowcaseAction: () => void;
      openRelicDraftDemo: () => void;
      openSummaryDemo: (victory?: boolean) => void;
      setCleanCoverMode: (on: boolean, portrait?: boolean) => void;
      getBounceStats: () => ParlorBounceStats | null;
      inspectRender: PostPipeline['inspect'];
      tablePoints: () => { x: number; y: number; type: 'ball' | 'pocket' }[];
      setLightfieldEnabled: typeof setLightfieldEnabled;
      lightfieldReady: boolean;
      setBounceEnabled: (on: boolean) => void;
      setCamera: (
        pos: readonly [number, number, number],
        target: readonly [number, number, number],
        fov?: number,
        hideLamp?: boolean,
      ) => void;
      getState: () => {
        phase: string;
        ante: number;
        rackScore: number;
        totalScore: number;
        shotsRemaining: number;
        relics: RelicId[];
        practice: number;
        match: { player: number; ghost: number; placing: boolean; next: number; message: string } | null;
        made: boolean | null;
        aim: number;
        cue: [number, number];
        tip: [number, number];
        power: number;
      };
    };
  }
}

interface BallVisual {
  mesh: THREE.Mesh;
  kind: BallState['kind'];
  number: number;
}

class FeltAndBrassApp {
  private readonly canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly post: PostPipeline;

  private readonly audio = new ParlorAudio();
  private readonly reflections = new BallReflections();
  private readonly ballMatLib = new BallMaterialLibrary(HANDHELD);
  private readonly contacts = new ContactShadows(this.ballMatLib.createContactShadowTexture());
  private readonly detail = new BallDetail();
  private numbered!: NumberedBalls;
  private readonly shardGeo = new THREE.OctahedronGeometry(SHARD_RADIUS * 1.15, 0);
  private readonly activeBallIds = new Set<number>();

  private readonly ballsGroup = new THREE.Group();
  private readonly ballVisuals = new Map<number, BallVisual>();
  private readonly cueRig = new CueAndAimRig();
  private readonly marks = new PracticeMarks();
  private match: GhostMatch | null = null;
  private readonly school = new ShotSchool(this.marks,
    (index, keepAim) => this.playDrill(index, keepAim), () => this.returnToTitle(), () => this.resetControls());
  private readonly bounce: ParlorBounceController;
  private readonly lifecycle: AppLifecycle;
  private readonly listenerAbort = new AbortController();
  private streetRequest: AbortController | null = null;
  private dracoLoader: DRACOLoader | null = null;
  private phoneFiles: PhoneFiles | null = null;
  private layoutObserver: ResizeObserver | null = null;

  private vfx!: ParlorVfxSystem;
  private camRig!: ParlorCameraRig;
  private windowMaterial: THREE.ShaderMaterial | null = null;
  private sim: BilliardsSim;

  private isTitle: boolean = true;
  private isPaused: boolean = false;
  private needsRedraw = true;
  private isLoaded: boolean = false;
  private cleanCoverMode: boolean = false;
  private coverFocusDistance: number = 2.6;

  // Player aiming & cue pullback controls
  private aimAngle: number = 0.0;
  private aimGoal: number | null = null; // where a tap on the table is turning the cue to
  private pullPower: number = 0.0;
  private topSpin: number = 0.0;
  private sideSpin: number = 0.0;
  private spaceCharging: boolean = false;
  private lessonPowerHold = 0;
  private pointerId: number | null = null;
  private pointerMode: 'none' | 'aim' | 'pull' = 'none';
  private pointerStartX: number = 0;
  private pointerStartY: number = 0;
  private pointerLastX: number = 0;
  private powerAxis: 'x' | 'y' | null = null;
  private powerPointer: number | null = null;
  private spinPointer: number | null = null;

  private nudging: { sign: number; held: number } | null = null;
  private keysHeld = new Set<string>();
  private slowMoTimer: number = 0;
  private lastReportedScore: number = -1;
  private bestRun = Math.max(0, Number(readStored(BEST_KEY)) || 0);
  private runIsBest = false;
  private lastTime: number | null = null;
  private elapsedTime: number = 0;
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpAxis = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();

  // DOM References
  private readonly elLoading = document.getElementById('loading-overlay')!;
  private readonly elLoadBar = document.getElementById('loading-bar-fill')!;
  private readonly elLoadStatus = document.getElementById('loading-status')!;
  private readonly elTitle = document.getElementById('title-overlay')!;
  private readonly elHud = document.getElementById('hud')!;
  private readonly elRelicOverlay = document.getElementById('relic-overlay')!;
  private readonly elPauseOverlay = document.getElementById('pause-overlay')!;
  private readonly elEndOverlay = document.getElementById('end-overlay')!;
  private readonly elCalloutLayer = document.getElementById('callout-layer')!;

  private readonly elAnteLabel = document.getElementById('hud-ante-label')!;
  private readonly elModeBadge = document.getElementById('hud-mode-badge')!;
  private readonly elRackScore = document.getElementById('hud-rack-score')!;
  private readonly elTargetScore = document.getElementById('hud-target-score')!;
  private readonly elTotalScore = document.getElementById('hud-total-score')!;
  private readonly elProgressFill = document.getElementById('hud-progress-fill')!;
  private readonly elShotChips = document.getElementById('hud-shot-chips')!;
  private readonly elShotMult = document.getElementById('hud-shot-mult')!;
  private readonly elShotChain = document.getElementById('hud-shot-chain')!;
  private readonly elRelicStrip = document.getElementById('hud-relic-strip')!;
  private readonly elTableBanner = document.getElementById('hud-table-banner')!;
  private readonly elShotsPips = document.getElementById('hud-shots-pips')!;
  private readonly elShotsText = document.getElementById('hud-shots-text')!;
  private readonly elPowerRail = document.querySelector<HTMLElement>('.power-rail')!;
  private lastPowerPercent = -1;
  private readonly elPowerFill = document.getElementById('hud-power-fill')!;
  private readonly strokePrompt = document.getElementById('stroke-prompt')!;
  private readonly elPowerPct = document.getElementById('hud-power-pct')!;
  private readonly elStatusHint = document.getElementById('hud-status-hint')!;
  private readonly elPowerPlaque = document.getElementById('power-plaque')!;
  private readonly elSpinPad = document.getElementById('spin-ball-pad')!;
  private readonly elSpinDot = document.getElementById('spin-tip-dot')!;
  private readonly elSpinVert = document.getElementById('hud-spin-vert')!;
  private readonly elSpinSide = document.getElementById('hud-spin-side')!;
  private readonly elBtnCam = document.getElementById('btn-cam-toggle') as HTMLButtonElement;
  private readonly elBtnMute = document.getElementById('btn-mute')!;

  private readonly elFine = document.getElementById('fine-label')!;
  private readonly elCoach = document.getElementById('coach')!;
  private readonly elCoachGoal = document.getElementById('coach-goal')!;
  private readonly elCoachHow = document.getElementById('coach-how')!;
  private readonly elCoachRules = document.getElementById('coach-rules')!;

  private lastRelicStripKey: string = '';
  private lastPips: string = '';
  private hasShot = readStored(SHOT_KEY) === '1';

  constructor() {
    this.ballsGroup.add(this.contacts);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      depth: false, // Only the final full-screen film pass draws to the canvas. The scene owns its depth buffer.
      antialias: false, // The multisampled offscreen scene resolves before the lens pass.
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(pixelRatio());
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    // OpticalFilmPass performs Blender 4.4 AgX tone mapping directly in linear HDR!
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene.background = new THREE.Color(0x070c0a);
    this.camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.05, 40);
    this.post = createPostPipeline(this.renderer, this.scene, this.camera, HANDHELD);

    this.scene.add(this.ballsGroup);
    this.scene.add(this.cueRig.group, this.marks);

    // Kick off async 2.5D GPU lightfield bake immediately on a background Web Worker
    this.bounce = createParlorBounceController(buildParlorBounceScene());
    this.lifecycle = new AppLifecycle({
      canvas: this.renderer.domElement,
      doc: document,
      win: window,
      requestFrame: (cb) => requestAnimationFrame(cb),
      cancelFrame: (id) => cancelAnimationFrame(id),
      onFrame: this.renderFrame,
      onPause: () => {
        this.resetControls();
        this.lastTime = null;
      },
      onResume: () => {
        this.resetControls();
        this.lastTime = null;
        this.needsRedraw = true;
      },
      onContextRestored: () => {
        // Every runtime texture (room CubeUV, lightfield, bounce volume, street HDR,
        // lightmaps, ball canvases) retains its CPU backing data and re-uploads once
        // Three.js resets GL state, so only the manual shadow map needs a refresh.
        this.renderer.shadowMap.needsUpdate = true;
      },
      onDispose: () => this.teardownResources(),
    });

    // Initialize initial rack immediately for live beauty title view!
    this.sim = this.titleRack();
    document.getElementById('btn-draft-skip')!.textContent = `DECLINE RELIC (+${REMIX.scoring.declineRelicBonus} SCORE BONUS)`;
    this.setupDailyBadge();
    this.showBestRun();
    this.audio.setMuted(silentLaunch || readStored(MUTE_KEY) === '1');
    this.showMuteState();
    this.bindUiEvents();
    this.bindInputEvents();
    this.exposeQaHarness();

    void this.loadParlorAssets();
  }

  private setLoading(pct: number, text: string): void {
    this.elLoadBar.style.width = `${Math.max(4, Math.min(100, pct))}%`;
    if (this.elLoading.dataset.failed) return;
    setText(this.elLoadStatus, text);
  }

  private setupDailyBadge(): void {
    const daily = getDailyParlorSeed();
    const el = document.getElementById('daily-seed-label');
    if (el) el.textContent = `Daily Seed ${daily.displayCode}`;
  }

  private showBestRun(): void {
    const el = document.getElementById('best-run-label');
    if (el && this.bestRun > 0) el.textContent = `Your best ${this.bestRun.toLocaleString()} pts`;
  }

  /** Saves the run if it is the best one on this device. The daily seed counts too: it is the same game. */
  private saveBestRun(score: number): void {
    if (score <= this.bestRun) return;
    this.bestRun = score;
    this.runIsBest = true;
    writeStored(BEST_KEY, String(score));
    this.showBestRun();
  }

  dispose(): void {
    this.lifecycle.dispose();
  }

  private teardownResources(): void {
    this.listenerAbort.abort();
    this.layoutObserver?.disconnect();
    this.layoutObserver = null;
    this.streetRequest?.abort();
    this.streetRequest = null;
    this.dracoLoader?.dispose();
    this.dracoLoader = null;
    this.phoneFiles?.dispose();
    this.phoneFiles = null;
    this.resetControls();
    this.lastTime = null;
    this.ballVisuals.clear();

    const windowMaterial = this.windowMaterial;
    this.windowMaterial = null;

    disposeParlorGpu({
      scene: this.scene,
      renderer: this.renderer,
      post: this.post,
      bounce: this.bounce,
      disposeLightfield: disposeParlorLightfield,
      windowMaterial,
      numbered: this.numbered ?? null,
      cueRig: this.cueRig,
      vfx: this.vfx ?? null,
      ballMatLib: this.ballMatLib,
      detail: this.detail,
      shardGeo: this.shardGeo,
      audio: this.audio,
    });
  }

  private async loadParlorAssets(): Promise<void> {
    if (this.lifecycle.disposed) return;
    const streetRequest = new AbortController();
    this.streetRequest = streetRequest;
    let dracoLoader: DRACOLoader | null = null;
    let loadedRoot: THREE.Object3D | null = null;
    let loadedEnv: THREE.DataTexture | null = null;
    let loadedStreet: THREE.Texture | null = null;
    let loadedMaps: Record<string, THREE.Texture> | null = null;
    const disposePendingLoads = () => {
      const seen = createDisposeTracker();
      disposeTexture(loadedEnv, seen);
      disposeTexture(loadedStreet, seen);
      if (loadedMaps) {
        for (const tex of Object.values(loadedMaps)) disposeTexture(tex, seen);
      }
      if (loadedRoot) disposeObject3D(loadedRoot, seen);
      loadedRoot = null;
      loadedEnv = null;
      loadedStreet = null;
      loadedMaps = null;
    };
    try {
      this.setLoading(6, 'Opening the parlor…');
      const manifestLoad = fetch('./parlor_manifest.json', { signal: streetRequest.signal }).then(response => {
        if (!response.ok) throw new Error(`Unable to load parlor manifest (${response.status})`);
        return response.json() as Promise<ParlorManifest>;
      });

      // The room and lightmaps report a failed manifest. They wait for it further down.
      manifestLoad.catch(() => {});
      const phone = HANDHELD ? await openPhoneFiles(this.renderer, streetRequest.signal) : null;
      if (this.lifecycle.disposed) {
        phone?.dispose();
        return;
      }
      this.phoneFiles = phone;

      // Load the room, lightmaps and HDR data concurrently.
      const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
      dracoLoader = new DRACOLoader();
      this.dracoLoader = dracoLoader;
      dracoLoader.setDecoderPath('./draco/');
      // Each Draco worker owns a WASM heap. Keep room for the decoded textures.
      if (TOUCH || navigator.hardwareConcurrency <= 4) dracoLoader.setWorkerLimit(2);
      const gltfLoader = new GLTFLoader();
      gltfLoader.setDRACOLoader(dracoLoader);
      if (phone) gltfLoader.setKTX2Loader(phone.ktx2);
      // Report overlapping transfers together. Keep decode and shader warmup
      // separate so a cached room cannot make a slow sky appear to stall.
      const progress = { room: 0, lamps: 0, maps: 0, street: 0, field: 0 };
      let shown = 6;
      const update = (part: keyof typeof progress, value: number) => {
        if (streetRequest.signal.aborted || progress[part] >= value) return;
        progress[part] = Math.min(value, 1);
        const { room, lamps, maps, street, field } = progress;
        const pct = Math.floor(6 + (phone
          ? room * 50 + lamps * 4 + maps * 12 + street * 7 + field * 11
          : room * 20 + lamps * 4 + maps * 4 + street * 33 + field * 23));
        if (pct <= shown) return;
        shown = pct;
        this.setLoading(pct, `Setting the table · ${pct}%`);
      };
      // Only the GLB and lightmaps depend on the manifest. Start the large
      // panorama and reflection transfers on the first network round trip.
      const streetLoad = (phone
        ? phone.load(PHONE_FILES.street, fraction => update('street', fraction))
        : fetch('./skies/parlor/cobblestone_street_night_4k.hdr', { signal: streetRequest.signal })
          .then(response => readStreet(response, fraction => update('street', fraction))))
        .then(tex => {
          if (this.lifecycle.disposed) tex.dispose();
          else loadedStreet = tex;
          return tex;
        });
      const hdrLoad = (phone
        ? phone.load(PHONE_FILES.roomLight).then(phoneEnvironment)
        : loadRoomEnvironment(streetRequest.signal))
        .then(hdr => {
          if (this.lifecycle.disposed) hdr.dispose();
          else {
            loadedEnv = hdr;
            update('lamps', 1);
          }
          return hdr;
        });
      const lightfield = loadParlorLightfield(streetRequest.signal,
        phone ? () => phone.load(PHONE_FILES.reflections) : undefined).then(ready => { update('field', 1); return ready; });
      // Release the decoder pool and GLTF parser cache as soon as the scene
      // is available, even when the sky or probes are still streaming.
      const activeDraco = dracoLoader;
      const roomLoad = manifestLoad
        .then(manifest => gltfLoader.loadAsync(phone ? PHONE_FILES.room : manifest.glb, e => {
          update('room', Math.min(0.96, e.loaded / (e.total || 15900000)));
        }))
        .then(gltf => {
          if (this.lifecycle.disposed) disposeObject3D(gltf.scene);
          else {
            loadedRoot = gltf.scene;
            update('room', 1);
          }
          return gltf.scene;
        })
        .finally(() => {
          activeDraco.dispose();
          if (this.dracoLoader === activeDraco) this.dracoLoader = null;
        });
      const lightmapLoad = manifestLoad
        .then(manifest => loadCyclesLightMaps(manifest, maxAniso, (done, total) => update('maps', done / total),
          phone ? { files: PHONE_FILES.lightmaps, load: url => phone.load(url) } : undefined))
        .then(maps => {
          if (this.lifecycle.disposed) {
            const seen = createDisposeTracker();
            for (const tex of Object.values(maps)) disposeTexture(tex, seen);
          } else {
            loadedMaps = maps;
          }
          return maps;
        });
      const [manifest, parlorRoot, lightmaps, environment, street, ready] = await Promise.all([
        manifestLoad, roomLoad, lightmapLoad, hdrLoad, streetLoad, lightfield,
      ]);

      phone?.dispose();
      this.phoneFiles = null;

      if (this.lifecycle.disposed) {
        disposePendingLoads();
        disposeParlorLightfield();
        return;
      }

      // The offline CubeUV atlas works even without float color attachments.
      this.scene.environment = environment;
      loadedEnv = null;
      const { lampMeshes, windowMaterial, finishes } = applyCyclesLightmapsToParlor(parlorRoot, manifest, lightmaps, !!phone);
      loadedMaps = null;
      this.ballMatLib.setFinishes(finishes);
      const resin = this.ballMatLib.getMaterial('solid');
      this.reflections.attach(resin);
      this.numbered = new NumberedBalls(this.detail, resin);
      this.ballsGroup.add(this.numbered);
      this.cueRig.setFinishes(finishes);
      if (window.__FELT__) window.__FELT__.lightfieldReady = ready;
      const gl = this.renderer.getContext();
      if (!phone && street instanceof THREE.DataTexture) {
        prepareStreet(street, !!(gl.getExtension('EXT_color_buffer_float') ||
          gl.getExtension('EXT_color_buffer_half_float')), maxAniso);
      } else street.anisotropy = Math.min(maxAniso, 16);
      if (windowMaterial) windowMaterial.uniforms.uStreet.value = street;
      else street.dispose();
      loadedStreet = null;
      this.windowMaterial = windowMaterial;
      this.scene.add(parlorRoot);
      loadedRoot = null;
      // GLB fixtures never move. Camera changes only toggle the pendant's
      // visibility. Leave the cue, balls, live lights and VFX dynamic.
      parlorRoot.updateWorldMatrix(true, true);
      parlorRoot.traverse(node => {
        node.matrixAutoUpdate = false;
        node.matrixWorldAutoUpdate = false;
      });

      // 4. Calibrated live overhead Three.js shadow light + 3 crisp specular lamp point lights!
      this.setupLiveTableLighting(manifest);

      // 5. Initialize VFX & Camera Rig
      this.vfx = new ParlorVfxSystem(manifest.table.relicTrayCenter);
      this.scene.add(this.vfx.group);
      const casters = [this.ballsGroup, this.cueRig.group, this.vfx.group];
      const shadow = new ShadowCache();
      const room = new RoomVisibility(parlorRoot);
      this.renderer.shadowMap.autoUpdate = false;
      // Called after the graph has current world matrices, before the shadow pass.
      this.scene.onBeforeRender = (renderer) => {
        room.update(this.camera);
        const height = renderer.getRenderTarget()?.height ?? this.canvas.height;
        this.numbered.begin();
        for (const { mesh, kind, number } of this.ballVisuals.values()) {
          if (kind === 'shard') continue;
          const numbered = kind === 'solid' || kind === 'stripe';
          if (numbered) mesh.updateMatrixWorld();
          this.detail.select(mesh, this.camera, height);
          if (numbered) this.numbered.put(mesh, number, kind === 'stripe');
        }
        this.numbered.finish();
        if (shadow.changed(casters)) this.renderer.shadowMap.needsUpdate = true;
      };
      this.camRig = new ParlorCameraRig(this.camera, lampMeshes);
      const topBar = this.elHud.querySelector<HTMLElement>('.table-top')!;
      const bottomBar = this.elHud.querySelector<HTMLElement>('.table-bottom')!;
      // Only measure on layout changes. Desktop wrappers use display:contents.
      const fit = new ResizeObserver(() => {
        if (this.lifecycle.disposed) return;
        this.camRig.tableInsets = topBar.offsetHeight
          ? { top: topBar.offsetHeight, bottom: bottomBar.offsetHeight } : null;
        this.needsRedraw = true;
      });
      this.layoutObserver = fit;
      fit.observe(topBar);
      fit.observe(bottomBar);

      this.syncBallMeshes(0);
      this.pointAimAtNearestBall();
      this.updateHud();
      this.updateSpinWidget();

      this.setLoading(92, 'Chalking the cue…');
      await this.post.warmUp();
      if (this.lifecycle.disposed) return;

      this.setLoading(100, 'Welcome to the Velvet Parlor');
      this.isLoaded = true;
      if (window.__FELT__) window.__FELT__.ready = true;

      this.elLoading.classList.add('hidden');
      this.elTitle.classList.remove('hidden');

      this.lifecycle.start();
    } catch (err) {
      streetRequest.abort();
      disposePendingLoads();
      if (this.lifecycle.disposed) return;
      loadingFailed(err);
    } finally {
      if (this.streetRequest === streetRequest) this.streetRequest = null;
      if (dracoLoader && this.dracoLoader === dracoLoader) {
        dracoLoader.dispose();
        this.dracoLoader = null;
      }
      this.phoneFiles?.dispose();
      this.phoneFiles = null;
    }
  }

  private setupLiveTableLighting(manifest: ParlorManifest): void {
    // Primary shadow-casting overhead billiard key light (crisp ball & cue contact shadows without washing out emerald baize!)
    const keyLight = new THREE.DirectionalLight(REMIX.look.tableLight, REMIX.look.tableLightPower);
    keyLight.position.set(0.0, 2.65, -0.18);
    keyLight.target.position.set(0.0, FELT_Y, 0.0);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.left = -1.55;
    keyLight.shadow.camera.right = 1.55;
    keyLight.shadow.camera.top = 0.95;
    keyLight.shadow.camera.bottom = -0.95;
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 3.2;
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.normalBias = 0.0014;
    keyLight.shadow.radius = 2.5;
    if (HANDHELD) keyLight.shadow.map = compactShadowMap(keyLight.shadow);
    this.scene.add(keyLight);
    this.scene.add(keyLight.target);

    // Three warm tungsten specular accents inside the 3 emerald shades -> crisp triple reflections on rolling balls!
    for (const lamp of manifest.lamps) {
      const pt = new THREE.PointLight(0xffd794, 0.44, 2.8, 2.0);
      pt.position.set(lamp.position[0], lamp.position[1], lamp.position[2]);
      pt.castShadow = false;
      this.scene.add(pt);
    }

    // Subtle cool twilight fill from North window so phenolic balls have dimensional rim separation
    const rim = new THREE.DirectionalLight(0x7ca2db, 0.22);
    rim.position.set(0.0, 2.1, -3.2);
    this.scene.add(rim);
  }

  // =========================================================================
  // RUN LIFECYCLE & UI FLOW
  // =========================================================================

  private titleRack(): BilliardsSim {
    const sim = new BilliardsSim(0x1898f317);
    // A still life near the camera. Live racks always come from setupAnte.
    // Offsets across and into the view, in metres. The 8 sits between a
    // striped ball and the spotted cue ball to catch both in its clear coat.
    const positions = [
      [-0.079, -0.048], [0.094, 0.026], [-0.19, 0.31], [0.17, 0.38],
      [-0.047, 0.058], [0, 0], [-0.12, 0.15], [0.073, 0.17],
      [0.175, 0.096], [-0.365, 0.176], [0.27, 0.14],
    ];
    sim.balls.forEach((b, i) => {
      if (!positions[i]) return;
      const [across, depth] = positions[i];
      b.x = -0.34 + 0.54 * across + 0.842 * depth;
      b.z = 0.06 + 0.842 * across - 0.54 * depth;
    });
    return sim;
  }

  private nextGhostRack(fresh = false): void {
    const game = fresh || !this.match || this.match.complete ? new GhostMatch(Date.now()) : this.match;
    this.startNewRun(false, -1, game);
    this.camRig.userWantsOverhead = true;
    this.elBtnCam.classList.add('active');
    this.showMatch();
  }

  private showMatch(): void {
    const game = this.match;
    if (!game) return;
    const rolling = this.sim.phase === 'shooting';
    const opening = this.sim.shotIndexInRack === 0;
    this.elBtnCam.disabled = game.placing;
    const names = ['','yellow 1','blue 2','red 3'];
    setText(document.getElementById('match-score')!, `You ${game.player}  ·  ${game.ghost} Ghost`);
    setText(document.getElementById('match-goal')!, game.complete ?
      (game.player > game.ghost ? 'You beat the ghost!' : 'The ghost wins.') :
      game.message || (game.placing ? TOUCH ? 'Tap to place the white.' :
      'Ball in hand. Click the cloth or use arrows. Enter to set.' :
      rolling ? 'Shot in play' : `Pot the ${names[game.next]}.`));
    setText(document.getElementById('match-rule')!, game.complete ? game.message : game.message ? '' :
      'Play 1, 2, 3 in order. A miss or scratch loses the rack.');
    const action = document.getElementById('match-action')!;
    action.classList.toggle('hidden', !game.message && (!opening || rolling));
    action.textContent = game.complete ? 'New match' : game.message ? 'Next rack' : game.placing ? 'Set cue ball' : 'Reposition';
    document.getElementById('btn-restart-pause')!.textContent = 'NEW MATCH';
  }

  private setCueAt(x: number, y: number): void {
    if (!this.match?.placing) return;
    const eye = this.camera.position;
    this.tmpVec.set(2 * x / innerWidth - 1, 1 - 2 * y / innerHeight, 0.5).unproject(this.camera).sub(eye);
    const t = (FELT_Y + BALL_RADIUS - eye.y) / this.tmpVec.y;
    const point = { x: eye.x + t * this.tmpVec.x, z: eye.z + t * this.tmpVec.z };
    if (t > 0) this.placeCue(point);
  }

  private placeCue(point: { x: number; z: number }): void {
    if (canPlace(this.sim, point)) {
      Object.assign(this.sim.getCueBall(), point);
      this.pointAimAtNearestBall();
      this.showMatch();
    } else {
      setText(document.getElementById('match-goal')!, 'Choose clear cloth, away from balls and pockets.');
    }
  }

  private playDrill(index: number, keepAim = false): void {
    const previous = keepAim ? this.school.shot : null;
    const overhead = !this.school.active || this.camRig.userWantsOverhead;
    this.startNewRun(false, index);
    this.camRig.userWantsOverhead = overhead;
    this.elBtnCam.classList.toggle('active', overhead);
    if (previous) {
      this.aimAngle = previous.angle;
      this.sideSpin = previous.sideSpin;
      this.topSpin = previous.topSpin;
      this.updateSpinWidget();
    }
  }

  private restart(): void {
    if (this.match) this.nextGhostRack(true);
    else if (this.school.active) this.playDrill(this.school.index);
    else this.startNewRun(this.sim.isDaily);
  }

  private returnToTitle(): void {
    this.resetControls();
    this.isPaused = false;
    this.isTitle = true;
    this.school.reset();
    this.match = null;
    this.elHud.classList.remove('ghost');
    this.sim = this.titleRack();
    this.clearBallVisuals();
    this.elCalloutLayer.replaceChildren();
    this.elPauseOverlay.classList.add('hidden');
    this.elHud.classList.add('hidden');
    this.elTitle.classList.remove('hidden');
  }

  private startNewRun(isDaily: boolean, drill = -1, match: GhostMatch | null = null): void {
    this.match = match;
    this.elHud.classList.toggle('ghost', !!match);
    this.resetControls();
    this.school.reset(drill);
    this.elCalloutLayer.replaceChildren();
    this.audio.unlock();
    const seed = isDaily
      ? getDailyParlorSeed().seed
      : ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 0x1898f317;
    this.sim = match ? match.rack() : drill >= 0 ? practiceRack(drill) : new BilliardsSim(seed, isDaily);
    this.isTitle = false;
    this.isPaused = false;
    this.lastReportedScore = -1;
    this.runIsBest = false;
    this.pullPower = 0;
    this.topSpin = 0;
    this.sideSpin = 0;
    this.slowMoTimer = 0;
    if (this.camRig) this.camRig.userWantsOverhead = TOUCH;

    this.clearBallVisuals();
    this.syncBallMeshes(0);
    this.pointAimAtNearestBall();
    this.updateSpinWidget();
    this.updateHud();

    this.elTitle.classList.add('hidden');
    this.elRelicOverlay.classList.add('hidden');
    this.elPauseOverlay.classList.add('hidden');
    this.elEndOverlay.classList.add('hidden');
    if (!this.cleanCoverMode) this.elHud.classList.remove('hidden');
    this.elBtnCam.disabled = false;
    this.elBtnCam.classList.toggle('active', TOUCH);
  }

  /** Turns the cue to the ball under the finger or pointer, or else to that spot on the table. */
  private aimAtScreen(x: number, y: number): void {
    const cue = this.sim.getCueBall();
    let goal: { x: number; z: number } | null = null;
    let nearest = TOUCH ? 34 : 24;
    for (const b of this.sim.balls) {
      if (b.kind === 'cue' || b.potted || b.shattered) continue;
      this.tmpVec.set(b.x, FELT_Y + b.radius, b.z).project(this.camera);
      if (this.tmpVec.z > 1) continue;
      const away = Math.hypot((this.tmpVec.x * 0.5 + 0.5) * window.innerWidth - x, (0.5 - this.tmpVec.y * 0.5) * window.innerHeight - y);
      if (away < nearest) {
        nearest = away;
        goal = b;
      }
    }
    if (!goal) {
      this.tmpVec.set((x / window.innerWidth) * 2 - 1, 1 - (y / window.innerHeight) * 2, 0.5).unproject(this.camera);
      const eye = this.camera.position;
      const reach = (FELT_Y - eye.y) / (this.tmpVec.y - eye.y);
      const spot = { x: eye.x + (this.tmpVec.x - eye.x) * reach, z: eye.z + (this.tmpVec.z - eye.z) * reach };
      if (reach > 0 && Math.abs(spot.x) <= TABLE_HALF_W + 0.06 && Math.abs(spot.z) <= TABLE_HALF_D + 0.06) goal = spot;
    }
    // Right beside the cue ball a tap says nothing about a direction.
    if (goal && Math.hypot(goal.x - cue.x, goal.z - cue.z) > 0.12) this.aimGoal = Math.atan2(goal.z - cue.z, goal.x - cue.x);
  }

  private pointAimAtNearestBall(): void {
    this.aimGoal = null;
    const cue = this.sim.getCueBall();
    let bestDist = Infinity;
    let bestTarget: BallState | null = null;
    for (const b of this.sim.balls) {
      if (b.kind === 'cue' || b.potted || b.shattered || b.kind === 'obsidian') continue;
      if (this.match && b.id !== this.match.next) continue;
      const d = Math.hypot(b.x - cue.x, b.z - cue.z);
      if (d < bestDist) {
        bestDist = d;
        bestTarget = b;
      }
    }
    if (bestTarget) {
      this.aimAngle = Math.atan2(bestTarget.z - cue.z, bestTarget.x - cue.x);
    } else {
      this.aimAngle = 0;
    }
  }

  private openRelicDraftOverlay(unusedBonus: number): void {
    const eyebrow = document.getElementById('draft-cleared-eyebrow')!;
    eyebrow.textContent = `ANTE ${this.sim.anteSpec.roman} CLEARED · +${unusedBonus} UNUSED SHOT BONUS`;

    const container = document.getElementById('draft-cards')!;
    container.innerHTML = '';

    for (const relicId of this.sim.draftChoices) {
      const def = RELIC_BY_ID[relicId];
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'relic-card';
      card.innerHTML = `
        <div class="relic-card-top">
          <div class="relic-medallion" style="color:${def.accent};border-color:${def.accent}">${def.glyph}</div>
          <span class="relic-tag">${def.tag}</span>
        </div>
        <div class="relic-card-name">${def.name}</div>
        <div class="relic-card-desc">${def.description}</div>
        <div class="relic-card-cta">PLACE ON RAIL →</div>
      `;
      card.addEventListener('click', () => {
        this.audio.playRelicSelect();
        this.sim.selectRelicAndAdvance(relicId);
        this.elHud.inert = false;
        this.elRelicOverlay.classList.add('hidden');
        this.clearBallVisuals();
        this.syncBallMeshes(0);
        this.pointAimAtNearestBall();
        this.updateHud();
        this.spawnCallout(`RELIC: ${def.name.toUpperCase()}`, 0, 0, 'gold');
      });
      container.appendChild(card);
    }

    this.elHud.inert = true;
    this.elRelicOverlay.scrollTop = 0;
    this.elRelicOverlay.classList.remove('hidden');
    container.querySelector('button')?.focus({ preventScroll: true });
  }

  private openEndOverlay(isVictory: boolean): void {
    const eyebrow = document.getElementById('end-eyebrow')!;
    const title = document.getElementById('end-title')!;
    const subtitle = document.getElementById('end-subtitle')!;
    const statsEl = document.getElementById('end-stats')!;
    const btnEndless = document.getElementById('btn-endless')!;

    if (isVictory) {
      eyebrow.textContent = REMIX.words.winEyebrow;
      title.textContent = REMIX.words.winTitle;
      subtitle.textContent = REMIX.words.winText;
      btnEndless.classList.remove('hidden');
    } else {
      eyebrow.textContent = `STOPPED AT ANTE ${this.sim.anteSpec.roman} · ${this.sim.anteSpec.title}`;
      title.textContent = REMIX.words.loseTitle;
      subtitle.textContent = `Rack tally ${this.sim.rackScore.toLocaleString()} fell short of the ${this.sim.anteSpec.targetScore.toLocaleString()} target.`;
      btnEndless.classList.add('hidden');
    }

    this.reportOwaScore();
    const boardLabel = this.sim.isDaily ? 'DAILY PARLOR BOARD' : 'HIGH-SCORE LEDGER';
    const owaBadge =
      this.sim.totalScore > 0
        ? `<div class="owa-score-pill">✦ ${this.sim.totalScore.toLocaleString()} PTS POSTED · ${boardLabel}</div>`
        : '';

    let totalLabel = 'TOTAL RUN SCORE';
    if (this.runIsBest) totalLabel = 'NEW BEST RUN';
    else if (this.bestRun > 0) totalLabel = `TOTAL RUN · BEST ${this.bestRun.toLocaleString()}`;

    statsEl.innerHTML = `
      <div class="stat-box"><div class="num">${this.sim.totalScore.toLocaleString()}</div><div class="lbl">${totalLabel}</div></div>
      <div class="stat-box"><div class="num">${this.sim.stats.bestShotScore.toLocaleString()}</div><div class="lbl">BEST SINGLE SHOT</div></div>
      <div class="stat-box"><div class="num">${this.sim.stats.totalPots}</div><div class="lbl">BALLS POTTED</div></div>
      <div class="stat-box"><div class="num">${this.sim.stats.bankPots} / ${this.sim.stats.glassShatters}</div><div class="lbl">BANKS / SHATTERS</div></div>
      ${owaBadge}
    `;

    this.elHud.inert = true;
    this.elEndOverlay.scrollTop = 0;
    this.elEndOverlay.classList.remove('hidden');
    document.getElementById('btn-play-again')!.focus({ preventScroll: true });
  }

  private reportOwaScore(): void {
    if (this.school.active || this.match) return;
    const score = this.sim.totalScore;
    if (score > 0 && score !== this.lastReportedScore) {
      this.lastReportedScore = score;
      this.saveBestRun(score);
      try {
        window.OWA?.score?.(score, {
          unit: 'pts',
          board: this.sim.isDaily ? 'daily' : 'high-score',
        });
      } catch {
        // Ignore if host wrapper is absent in local dev
      }
    }
  }

  // =========================================================================
  // BALL MESH SYNC & EVENT HANDLERS
  // =========================================================================

  private clearBallVisuals(): void {
    for (const vis of this.ballVisuals.values()) {
      this.ballsGroup.remove(vis.mesh);
    }
    this.contacts.visible = false;
    this.ballVisuals.clear();
    this.cueRig.reset();
  }

  private syncBallMeshes(dt: number): void {
    this.reflections.begin();
    this.contacts.sync(this.sim.balls);
    const activeIds = this.activeBallIds;
    activeIds.clear();

    for (const b of this.sim.balls) {
      if (b.shattered) continue;
      if (b.potted && b.dropProgress >= 1) continue;
      activeIds.add(b.id);

      let vis = this.ballVisuals.get(b.id);
      if (!vis || vis.kind !== b.kind || vis.number !== b.number) {
        if (vis) {
          this.ballsGroup.remove(vis.mesh);
        }
        const geo = b.kind === 'shard' ? this.shardGeo : this.detail.close;
        const mat = this.ballMatLib.getMaterial(b.kind);
        this.reflections.attach(mat);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = b.kind !== 'shard' && b.kind !== 'phantom';
        mesh.receiveShadow = true;
        // Random clean initial orientation for racked object balls so numerals catch light naturally
        mesh.rotation.set(
          ((b.id * 1.37) % 1.2) - 0.6,
          (b.id * 2.13) % (Math.PI * 2),
          ((b.id * 0.71) % 0.8) - 0.4,
        );
        if (this.isTitle) {
          if (b.kind === 'iron8') mesh.rotation.set(-0.31, -1.16, 0.18, 'YXZ');
          if (b.number === 1) mesh.rotation.set(-0.39, -1.06, -0.31, 'YXZ');
          if (b.number === 10) mesh.rotation.set(-0.5, -0.57, -0.56, 'YXZ');
        }
        // Numbered meshes are pose records. Their shared instanced draw
        // is selected after the camera and detail levels have updated.
        if (b.kind !== 'solid' && b.kind !== 'stripe') this.ballsGroup.add(mesh);

        vis = { mesh, kind: b.kind, number: b.number };
        this.ballVisuals.set(b.id, vis);
      }

      // Compute exact vertical position (resting on felt OR smoothly dropping into dark pocket well!)
      const dropY = b.potted ? b.dropProgress * b.dropProgress * 0.145 : 0;
      vis.mesh.position.set(b.x, FELT_Y + b.radius - dropY, b.z);

      // Apply authentic 3D rolling & English spin quaternion increment!
      if (!b.potted && dt > 0 && (b.wx || b.wy || b.wz)) {
        const wMag = Math.hypot(b.wx, b.wy, b.wz);
        if (wMag > 1e-4) {
          this.tmpAxis.set(b.wx / wMag, b.wy / wMag, b.wz / wMag);
          this.tmpQuat.setFromAxisAngle(this.tmpAxis, wMag * dt);
          vis.mesh.quaternion.premultiply(this.tmpQuat);
        }
      }
      this.reflections.add(b, vis.mesh);
    }

    for (const [id, vis] of this.ballVisuals.entries()) {
      if (!activeIds.has(id)) {
        this.ballsGroup.remove(vis.mesh);
        this.ballVisuals.delete(id);
      }
    }
  }

  private handleSimEvents(events: SimEvent[]): void {
    for (const ev of events) {
      if (this.school.active || this.match) {
        if (this.match) {
          this.match.record(ev);
          if (ev.type === 'shot_settled') {
            this.showMatch();
            if (!this.match.message) {
              this.topSpin = this.sideSpin = 0;
              this.updateSpinWidget();
              this.pointAimAtNearestBall();
            }
          }
        }
        if (ev.type === 'shot_settled' && this.school.shot) {
          this.school.finish(judgeDrill(this.school.current, this.sim, this.school.shot, this.school.record?.targetPath));
        }
        if (ev.type === 'pocket_pot') {
          this.audio.playPocketPot(1, false, ev.railBounces);
          this.vfx.spawnPocketBurst(ev.x, ev.z, false);
        }
        if (ev.type === 'scratch') this.audio.playScratch(false);
        if (!['cue_strike', 'rail_hit', 'ball_hit'].includes(ev.type)) continue;
      }
      switch (ev.type) {
        case 'cue_strike':
          this.audio.playCueStrike(ev.power, ev.heavyBreak);
          this.vfx.spawnChalkPuff(ev.x, ev.z);
          if (ev.heavyBreak) {
            this.camRig.addShake(0.015);
            this.spawnCallout('CAST-IRON BREAK!', ev.x, ev.z, 'gold');
          }
          break;

        case 'ball_hit':
          if (ev.speed > 0.14) {
            this.audio.playBallClack(ev.speed, ev.ironImpact);
            if (ev.speed > 3.2 || ev.ironImpact) {
              this.camRig.addShake(Math.min(0.014, ev.speed * 0.0028));
            }
          }
          break;

        case 'rail_hit':
          if (ev.speed > 0.18) {
            this.audio.playRailThump(ev.speed);
          }
          break;

        case 'shockwave':
          this.vfx.spawnShockwave(ev.x, ev.z, 0xf2c252, 0.50);
          this.camRig.addShake(0.022);
          break;

        case 'mercury_split':
          this.audio.playRelicProc();
          this.vfx.spawnShockwave(ev.x, ev.z, 0x99dcff, 0.28);
          this.spawnCallout('MERCURY TWIN!', ev.x, ev.z, 'cyan');
          break;

        case 'glass_shatter':
          this.audio.playGlassShatter();
          this.vfx.spawnGlassShatter(ev.x, ev.z);
          this.triggerSlowMo(0.52, ev.x, ev.z, 0.020);
          this.spawnCallout(`SHATTER +${ev.chips} · +${ev.multAdd}×`, ev.x, ev.z, 'cyan');
          break;

        case 'bumper_hit':
          this.audio.playBumperPing();
          this.vfx.spawnShockwave(ev.x, ev.z, 0xffcc52, 0.28);
          this.camRig.addShake(0.012);
          this.spawnCallout(`${REMIX.words.bumperName} +${ev.chips} · +${ev.multAdd}×`, ev.x, ev.z, 'gold');
          break;

        case 'draw_trail_boost':
          this.audio.playRelicProc();
          this.spawnCallout(`VELVET DRAW +${ev.chips}`, ev.x, ev.z, 'emerald');
          break;

        case 'pocket_pot': {
          this.vfx.spawnPocketBurst(ev.x, ev.z, ev.isGoldenPocket);
          if (ev.cursedObsidian) {
            this.audio.playScratch(false);
            this.spawnCallout(`${REMIX.balls.obsidian.curseLabel} ${ev.chipsDelta}`, ev.x, ev.z, 'crimson');
          } else {
            this.audio.playPocketPot(ev.chainCount, ev.isGoldenPocket, ev.railBounces);
            const parts: string[] = [];
            if (ev.purifiedObsidian) parts.push(REMIX.balls.obsidian.label);
            else if (ev.kind === 'gold') parts.push(REMIX.balls.gold.label);
            else if (ev.kind === 'glass') parts.push(REMIX.balls.glass.label);
            else if (ev.kind === 'iron8') parts.push(REMIX.balls.iron.label);
            else if (ev.kind === 'shard') parts.push('SHARD');

            if (ev.railBounces > 0) parts.push(`${ev.railBounces}× BANK!`);
            if (ev.isGoldenPocket) parts.push(`GOLDEN ×${REMIX.scoring.goldenPocketFactor}!`);
            if (ev.chainCount >= 2) parts.push(`${ev.chainCount}× CHAIN!`);

            const label =
              parts.length > 0
                ? `${parts.join(' · ')} +${ev.chipsDelta}`
                : `+${ev.chipsDelta} CHIPS`;
            this.spawnCallout(label, ev.x, ev.z, ev.isGoldenPocket || ev.railBounces > 0 ? 'gold' : 'emerald');

            // Epic slow-mo punch on 2+ banks, golden pocket bank, or multi-pot chain!
            if (ev.railBounces >= 2 || ev.chainCount >= 2 || (ev.isGoldenPocket && ev.railBounces >= 1)) {
              this.triggerSlowMo(0.55, ev.x, ev.z, 0.015);
            }
          }
          break;
        }

        case 'vampiric_refund':
          this.audio.playRelicProc();
          this.spawnCallout(`VAMPIRIC COMBO · +${REMIX.relicPower.refundShots} SHOT!`, ev.x, ev.z, 'crimson');
          break;

        case 'scratch':
          this.audio.playScratch(ev.insured);
          if (ev.insured) {
            this.spawnCallout(`PARLOR INSURANCE · +${ev.chipsDelta}`, ev.x, ev.z, 'emerald');
          } else {
            this.spawnCallout(`SCRATCH -${REMIX.scoring.scratchPenalty}`, ev.x, ev.z, 'crimson');
          }
          break;

        case 'shot_settled':
          if (ev.shotTotal > 0) {
            const cue = this.sim.getCueBall();
            this.spawnCallout(`+${ev.shotTotal.toLocaleString()} PTS`, cue.x, cue.z, 'gold');
            this.reportOwaScore();
          }
          if (this.sim.phase === 'aiming') {
            this.pointAimAtNearestBall();
          }
          break;

        case 'ante_cleared':
          this.audio.playAnteClear();
          this.reportOwaScore();
          if (this.sim.phase === 'draft') {
            this.openRelicDraftOverlay(ev.unusedBonus);
          } else if (this.sim.phase === 'victory_choice') {
            this.openEndOverlay(true);
          }
          break;

        case 'run_failed':
          this.audio.playScratch(false);
          this.openEndOverlay(false);
          break;
      }
    }
  }

  private triggerSlowMo(duration: number, x: number, z: number, shake: number): void {
    this.slowMoTimer = Math.max(this.slowMoTimer, duration);
    this.camRig.triggerCinematicPunch(x, z, duration + 0.35, shake);
  }

  private spawnCallout(text: string, worldX: number, worldZ: number, tone: 'gold' | 'cyan' | 'emerald' | 'crimson'): void {
    if (this.cleanCoverMode || this.camRig.tableInsets) return;
    this.tmpVec.set(worldX, FELT_Y + 0.09, worldZ);
    this.tmpVec.project(this.camera);

    const sx = THREE.MathUtils.clamp((this.tmpVec.x * 0.5 + 0.5) * window.innerWidth, 140, window.innerWidth - 140);
    const sy = THREE.MathUtils.clamp((-this.tmpVec.y * 0.5 + 0.5) * window.innerHeight, 90, window.innerHeight - 120);

    const el = document.createElement('div');
    el.className = `gold-callout ${tone}`;
    el.textContent = text;
    el.style.left = `${sx}px`;
    el.style.top = `${sy}px`;
    this.elCalloutLayer.appendChild(el);
    window.setTimeout(() => el.remove(), 1380);
  }

  // =========================================================================
  // HUD UPDATES
  // =========================================================================

  // Only rack changes, strikes and simulation events can change these
  // labels. Keep score formatting and modifier lookups out of aiming frames.
  private updateScoreboard(): void {
    const spec = this.sim.anteSpec;
    setText(this.elAnteLabel, `ANTE ${spec.roman} · ${spec.title}`);
    setText(this.elModeBadge, this.sim.isDaily ? 'DAILY' : spec.isEndless ? 'ENDLESS' : 'RUN');

    const liveRack = this.sim.getLiveRackScore();
    const liveTotal = this.sim.getLiveTotalScore();
    setText(this.elRackScore, liveRack.toLocaleString());
    const target = spec.targetScore.toLocaleString();
    setText(this.elTargetScore, target);
    setText(this.elCoachGoal, `Score ${target} in ${this.sim.shotsRemaining} shots`);
    setText(
      this.elCoachHow,
      this.hasShot ? '' : TOUCH ? 'Tap a ball to aim. Pull down and let go to shoot.' : 'Click a ball to aim. Drag down and let go to shoot, or hold Space.',
    );
    setText(this.elTotalScore, liveTotal.toLocaleString());

    const pct = Math.min(100, (liveRack / Math.max(1, spec.targetScore)) * 100);
    this.elProgressFill.style.width = `${pct.toFixed(1)}%`;

    setText(this.elShotChips, String(this.sim.shotChips));
    setText(this.elShotMult, this.sim.shotMult.toFixed(1));
    setText(this.elShotChain, this.sim.potsThisShot >= 2 ? `${this.sim.potsThisShot}× CHAIN` : '');

    // Shots pips
    const maxPips = Math.max(spec.shots, this.sim.shotsRemaining);
    if (this.elShotsPips.childElementCount !== maxPips) {
      this.elShotsPips.innerHTML = '<span class="shot-pip"></span>'.repeat(maxPips);
      this.lastPips = '';
    }
    if (this.lastPips !== `${this.sim.shotsRemaining}`) {
      this.lastPips = `${this.sim.shotsRemaining}`;
      this.elShotsPips.setAttribute('aria-label', `${this.lastPips} shots left`);
      [...this.elShotsPips.children].forEach((pip, i) => pip.classList.toggle('spent', i >= this.sim.shotsRemaining));
    }
    setText(this.elShotsText, this.sim.shotsRemaining === 1 ? '1 FINAL SHOT' : `${this.sim.shotsRemaining} SHOTS LEFT`);

    // Active Relics Strip
    const rKey = this.sim.relics.join(',');
    if (rKey !== this.lastRelicStripKey) {
      this.lastRelicStripKey = rKey;
      this.elRelicStrip.innerHTML = this.sim.relics
        .map((id) => {
          const d = RELIC_BY_ID[id];
          return `<div class="relic-chip" title="${d.description}"><span class="glyph" style="color:${d.accent}">${d.glyph}</span><span>${d.name}</span></div>`;
        })
        .join('');
    }

    // Active Table Modifiers Banner (Golden Pocket / Brass Bumper / Obsidian Warning)
    const mods: string[] = [];
    if (this.sim.goldenPocketId) {
      const p = POCKETS.find((pk) => pk.id === this.sim.goldenPocketId);
      if (p) mods.push(`✦ GOLDEN POCKET (${REMIX.scoring.goldenPocketFactor}×)`);
    }
    if (this.sim.bumper) mods.push(`❂ ${REMIX.words.bumperName} (+${REMIX.bumper.chips} / +${REMIX.bumper.mult}×)`);
    if (this.sim.balls.some((b) => b.kind === 'obsidian' && !b.potted)) {
      mods.push('◆ BANK OBSIDIAN TO PURIFY');
    }
    setText(this.elCoachRules, mods.join('  ·  ')); // the smallest window has no room for the banner
    if (mods.length > 0) {
      setText(this.elTableBanner, mods.join('  ·  '));
      this.elTableBanner.classList.remove('hidden');
    } else {
      this.elTableBanner.classList.add('hidden');
    }
  }

  private updateHud(): void {
    this.updateScoreboard();
    this.updateStroke(false);
  }

  private updateStroke(scratchRisk: boolean): void {
    const percent = Math.round(this.pullPower * 100);
    if (this.lastPowerPercent !== percent) {
      this.lastPowerPercent = percent;
      this.elPowerFill.style.width = `${percent}%`;
    }
    const moving = this.sim.phase === 'shooting';
    const pulling = this.pullPower > 0.01;
    const done = this.school.result || this.match?.message;
    const prompt = done ? 'Choose the next shot above' : this.match?.placing ? 'Place the white, then set the cue ball'
      : moving ? 'Balls in play'
      : scratchRisk ? 'Scratch risk · Change the angle or spin'
      : pulling ? (TOUCH ? 'Release to shoot · Slide up to cancel' : 'Release to shoot · Esc to cancel')
      : this.school.active ? 'Pull down and release to shoot'
      : TOUCH ? 'Tap a ball or drag sideways to aim' : 'Click a ball or drag sideways to aim';
    if (pulling) setLabel(this.elPowerPct, `${percent}%`, 'power');
    else setLabel(this.elPowerPct, done ? 'SETTLED' : moving ? 'IN PLAY' : 'READY');
    setLabel(this.elStatusHint, prompt);
    this.elStatusHint.classList.toggle('scratch', scratchRisk);
    setText(this.strokePrompt, moving ? 'In play' : done ? 'Complete' :
      this.match?.placing ? 'Place cue' : scratchRisk ? 'Scratch' : pulling ? 'Release' : 'Pull on felt ↓');
    this.elPowerPlaque.classList.toggle('pulling', pulling);
    this.updateCoach();
  }

  /** Before the first shot at a rack: what to score, and for somebody who has never shot, how. */
  private updateCoach(): void {
    const sim = this.sim;
    this.elHud.classList.toggle('can-aim', this.canAimNow() && this.pullPower < 0.02);
    const show = !this.match && !this.school.active && sim.phase === 'aiming' && sim.shotIndexInRack === 0 && this.pullPower < 0.02 && !this.isTitle;
    this.elCoach.classList.toggle('hidden', !show);
  }

  private updateSpinWidget(): void {
    // Map sideSpin [-1..1] -> X, topSpin [-1..1] -> -Y, in shares of the pad: it is smaller on phones.
    this.elSpinDot.style.left = `${50 + this.sideSpin * 32}%`;
    this.elSpinDot.style.top = `${50 - this.topSpin * 32}%`;

    const vertical = Math.round(Math.abs(this.topSpin) * 100);
    const lateral = Math.round(Math.abs(this.sideSpin) * 100);
    const spin = [vertical ? `${vertical}% ${this.topSpin > 0 ? 'follow' : 'draw'}` : '',
      lateral ? `${lateral}% ${this.sideSpin > 0 ? 'right' : 'left'}` : ''].filter(Boolean).join(' · ') || 'Center';
    this.elSpinPad.setAttribute('aria-label', 'Cue ball strike point · ' + spin);
    this.elSpinPad.dataset.tip = spin;
    if (this.topSpin > 0) this.elSpinVert.textContent = `FOLLOW ${Math.round(this.topSpin * 100)}%`;
    else if (this.topSpin < 0) this.elSpinVert.textContent = `DRAW ${Math.round(-this.topSpin * 100)}%`;
    else this.elSpinVert.textContent = 'CENTER';

    if (this.sideSpin > 0) this.elSpinSide.textContent = `RIGHT ENG ${Math.round(this.sideSpin * 100)}%`;
    else if (this.sideSpin < 0) this.elSpinSide.textContent = `LEFT ENG ${Math.round(-this.sideSpin * 100)}%`;
    else this.elSpinSide.textContent = 'NO SIDE';
  }

  // =========================================================================
  // INPUTS & CONTROLS
  // =========================================================================

  private bindUiEvents(): void {
    document.getElementById('btn-review')!.onclick = () => {
      const { shot, result, index } = this.school;
      if (!result || !shot) return;
      this.playDrill(index, true);
      this.school.replaying = true;
      this.pullPower = shot.power;
      this.executeStrike();
    };
    document.getElementById('btn-ghost')!.onclick = () => this.nextGhostRack(true);
    document.getElementById('match-exit')!.onclick = () => this.returnToTitle();
    document.getElementById('match-action')!.onclick = () => {
      if (!this.match) return;
      if (this.match.message) return this.nextGhostRack();
      if (this.sim.shotIndexInRack) return;
      this.resetControls();
      this.match.placing = !this.match.placing;
      if (this.match.placing && !this.camRig.userWantsOverhead) this.toggleOverheadView();
      this.showMatch();
    };
    document.getElementById('btn-play-run')!.addEventListener('click', () => this.startNewRun(false));
    document.getElementById('btn-play-daily')!.addEventListener('click', () => this.startNewRun(true));
    // The arcade's frame blocks new tabs, so there the arcade opens the link. Enter on it must not start a run.
    const maker = document.getElementById('maker') as HTMLAnchorElement;
    maker.addEventListener('click', (e) => {
      if (window.OWA?.open?.(maker.href)) e.preventDefault();
    });
    maker.addEventListener('keydown', (e) => {
      if (e.code === 'Enter' || e.code === 'NumpadEnter') e.stopPropagation();
    });
    document.getElementById('btn-play-again')!.addEventListener('click', () => this.startNewRun(this.sim.isDaily));
    document.getElementById('btn-end-daily')!.addEventListener('click', () => this.startNewRun(true));
    document.getElementById('btn-endless')!.addEventListener('click', () => {
      this.audio.playRelicSelect();
      this.elEndOverlay.classList.add('hidden');
      this.sim.enterEndlessMode();
      this.openRelicDraftOverlay(0);
    });
    document.getElementById('btn-draft-skip')!.addEventListener('click', () => {
      this.audio.playRelicSelect();
      this.sim.selectRelicAndAdvance(null);
      this.reportOwaScore();
      this.elHud.inert = false;
      this.elRelicOverlay.classList.add('hidden');
      this.clearBallVisuals();
      this.syncBallMeshes(0);
      this.pointAimAtNearestBall();
      this.updateHud();
    });

    this.elBtnCam.addEventListener('click', () => this.toggleOverheadView());
    this.elBtnMute.addEventListener('click', () => this.toggleMute());
    document.getElementById('btn-pause')!.addEventListener('click', () => this.setPaused(!this.isPaused));
    document.getElementById('btn-resume')!.addEventListener('click', () => this.setPaused(false));
    document.getElementById('btn-restart-pause')!.addEventListener('click', () => this.restart());
    document.getElementById('btn-title-pause')!.addEventListener('click', () => this.returnToTitle());
    for (const [id, sign] of [['nudge-left', -1], ['nudge-right', 1]] as const) {
      const nudge = document.getElementById(id)!;
      const step = () => {
        if (!this.canAimNow()) return;
        this.aimAngle = (this.aimGoal ?? this.aimAngle) + sign * 0.0015;
        this.aimGoal = null;
      };
      nudge.onpointerdown = e => {
        if (e.button !== 0 || !this.canAimNow()) return;
        nudge.setPointerCapture(e.pointerId);
        step();
        this.nudging = { sign, held: 0 };
      };
      nudge.onlostpointercapture = () => { this.nudging = null; };
      nudge.onclick = e => { if (!e.detail) step(); };
    }

    // Spin widget click/drag & center reset
    document.getElementById('btn-spin-reset')!.addEventListener('click', () => {
      if (!this.canAimNow()) return;
      this.topSpin = 0;
      this.sideSpin = 0;
      this.updateSpinWidget();
    });

    const updateSpinFromPointer = (ev: PointerEvent) => {
      const rect = this.elSpinPad.getBoundingClientRect();
      const nx = ((ev.clientX - (rect.left + rect.width * 0.5)) / (rect.width * 0.32));
      const ny = -((ev.clientY - (rect.top + rect.height * 0.5)) / (rect.height * 0.32));
      const len = Math.hypot(nx, ny);
      if (len > 1) {
        this.sideSpin = nx / len;
        this.topSpin = ny / len;
      } else if (len < 0.16) {
        // Close to the middle means the middle: phones have no room for the CENTER button.
        this.sideSpin = 0;
        this.topSpin = 0;
      } else {
        this.sideSpin = nx;
        this.topSpin = ny;
      }
      this.updateSpinWidget();
    };
    this.elSpinPad.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (!this.canAimNow() || this.spinPointer !== null) return;
      this.spinPointer = e.pointerId;
      this.elSpinPad.setPointerCapture(e.pointerId);
      updateSpinFromPointer(e);
    });
    this.elSpinPad.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.spinPointer || !this.canAimNow()) return;
      e.stopPropagation();
      updateSpinFromPointer(e);
    });
    this.elSpinPad.addEventListener('pointerup', (e) => {
      if (e.pointerId !== this.spinPointer) return;
      this.spinPointer = null;
      this.elSpinPad.releasePointerCapture(e.pointerId);
    });

    this.elSpinPad.addEventListener('lostpointercapture', (e) => {
      if (this.spinPointer === e.pointerId) this.spinPointer = null;
    });
    this.elPowerPlaque.addEventListener('lostpointercapture', (e) => {
      if (this.powerPointer === e.pointerId) this.cancelPullback();
    });

    // Direct drag on bottom-left Power Plaque to pull cue & strike!
    this.elPowerPlaque.addEventListener('pointerdown', (e) => {
      if (!this.canAimNow()) return;
      e.stopPropagation();
      this.audio.unlock();
      if (this.pointerId !== null || this.powerPointer !== null || this.spaceCharging || e.button !== 0) return;
      this.commitAim();
      this.powerPointer = e.pointerId;
      this.powerAxis = null;
      this.pointerStartX = e.clientX;
      this.pointerStartY = e.clientY;
      this.pullPower = 0;
      this.elPowerPlaque.setPointerCapture(e.pointerId);
    });
    this.elPowerPlaque.addEventListener('pointermove', (e) => {
      if (this.powerPointer !== e.pointerId || !this.canAimNow()) return;
      e.stopPropagation();
      const dx = e.clientX - this.pointerStartX;
      const dy = e.clientY - this.pointerStartY;
      if (this.powerAxis === null) {
        if (Math.hypot(dx, dy) < 6) return;
        this.powerAxis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      }
      if (this.powerAxis === 'y') {
        this.pullPower = THREE.MathUtils.clamp((dy - 6) / 140, 0, 1);
      } else {
        const rect = this.elPowerRail.getBoundingClientRect();
        const fraction = (e.clientX - rect.left - this.elPowerRail.clientLeft) / this.elPowerRail.clientWidth;
        this.pullPower = dy < -14 ? 0 : THREE.MathUtils.clamp(fraction, 0, 1);
      }
    });
    this.elPowerPlaque.addEventListener('pointerup', (e) => {
      if (this.powerPointer !== e.pointerId || !this.canAimNow()) return;
      this.powerPointer = null;
      this.elPowerPlaque.releasePointerCapture(e.pointerId);
      if (this.pullPower >= 0.08) this.executeStrike();
      else this.pullPower = 0;
    });
  }

  private bindInputEvents(): void {
    const { signal } = this.listenerAbort;
    window.addEventListener('resize', () => {
      // Never release a pull measured against the previous orientation.
      if (this.pointerId !== null || this.powerPointer !== null) this.cancelPullback();
      const pr = pixelRatio();
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setPixelRatio(pr);
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.post.setSize(window.innerWidth, window.innerHeight, pr);
      this.needsRedraw = true;
    }, { signal });

    this.canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.pullPower > 0) {
        this.cancelPullback();
      }
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.match?.placing && !this.isPaused && e.button === 0) {
        this.setCueAt(e.clientX, e.clientY); // Placement never charges the shot.
        return;
      }
      if (!this.canAimNow()) return;
      if (e.button === 2) {
        this.cancelPullback();
        return;
      }
      // The same pointer pressing again means its release was missed, for example in another window.
      if (this.spaceCharging || this.powerPointer !== null || e.button !== 0 || (this.pointerId !== null && this.pointerId !== e.pointerId)) return;
      this.cancelPullback();
      this.audio.unlock();
      this.pointerId = e.pointerId;
      this.pointerMode = 'none';
      this.pointerStartX = e.clientX;
      this.pointerStartY = e.clientY;
      this.pointerLastX = e.clientX;
      this.canvas.setPointerCapture(e.pointerId);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (this.pointerId !== e.pointerId || !this.canAimNow()) return;
      const dxTotal = e.clientX - this.pointerStartX;
      const dyTotal = e.clientY - this.pointerStartY;

      if (this.pointerMode === 'none') {
        if (dyTotal > 12 && Math.abs(dyTotal) >= Math.abs(dxTotal) * 1.1) {
          this.commitAim();
          this.pointerMode = 'pull';
        } else if (Math.abs(dxTotal) > 8 && Math.abs(dxTotal) > Math.abs(dyTotal)) {
          this.pointerMode = 'aim';
        }
      }

      if (this.pointerMode === 'aim') {
        const fine = e.shiftKey ? 0.24 : 1.0;
        const deltaX = e.clientX - this.pointerLastX;
        this.aimGoal = null;
        this.aimAngle += deltaX * 0.0046 * fine;
        this.pointerLastX = e.clientX;
      } else if (this.pointerMode === 'pull') {
        // A full stroke fits a small window too.
        this.pullPower = THREE.MathUtils.clamp((dyTotal - 10) / Math.min(190, window.innerHeight * 0.4), 0.0, 1.0);
      }
    });

    this.canvas.addEventListener('pointerup', (e) => {
      if (this.pointerId !== e.pointerId) return;
      this.pointerId = null;
      this.canvas.releasePointerCapture(e.pointerId);
      if (this.pointerMode === 'pull' && this.pullPower >= 0.06) {
        this.executeStrike();
      } else {
        const tapped = Math.hypot(e.clientX - this.pointerStartX, e.clientY - this.pointerStartY) < 12;
        if (this.pointerMode === 'none' && tapped && this.canAimNow()) this.aimAtScreen(e.clientX, e.clientY);
        this.pullPower = 0;
      }
      this.pointerMode = 'none';
    });

    const dropPointer = (e: PointerEvent) => {
      if (this.pointerId !== e.pointerId) return;
      this.pointerId = null;
      this.cancelPullback();
    };
    this.canvas.addEventListener('pointercancel', dropPointer);
    this.canvas.addEventListener('lostpointercapture', dropPointer);

    window.addEventListener('keydown', (e) => {
      if (!this.isLoaded || e.metaKey || e.ctrlKey || e.altKey) return;
      if (this.school.choosing) {
        if (e.code === 'Escape') this.school.close();
        return;
      }
      if (this.match?.placing && !this.isPaused) {
        if (e.code === 'Enter' && !(e.target instanceof HTMLElement && e.target.closest('button, a'))) {
          e.preventDefault();
          if (!e.repeat) document.getElementById('match-action')!.click();
          return;
        }
        if (e.code.startsWith('Arrow')) {
          e.preventDefault();
          const cue = this.sim.getCueBall();
          const step = e.shiftKey ? 0.005 : 0.04;
          const right = e.code === 'ArrowRight' ? step : e.code === 'ArrowLeft' ? -step : 0;
          const down = e.code === 'ArrowDown' ? step : e.code === 'ArrowUp' ? -step : 0;
          const tall = this.camera.aspect < 0.9;
          this.placeCue({ x: cue.x + (tall ? -down : right), z: cue.z + (tall ? right : down) });
          return;
        }
      }
      if (e.repeat && !this.keysHeld.has(e.code)) return;
      if (e.target instanceof HTMLElement && e.target.closest('button, a') && (e.code === 'Enter' || (e.code === 'Space' && !this.canAimNow()))) return;
      if (e.code === 'Tab' && (this.isTitle || this.isPaused || !this.canAimNow() || this.school.active || this.match)) return;
      // Prevent scrolling on gameplay keys.
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) {
        e.preventDefault();
      }
      if (e.repeat) return;
      this.keysHeld.add(e.code);

      if (e.code === 'KeyM') {
        this.toggleMute();
        return;
      }
      if (this.isTitle) {
        if (e.code === 'Enter' || e.code === 'Space') this.startNewRun(false);
        return;
      }
      if (e.code === 'Escape') {
        if (this.pullPower > 0 || this.spaceCharging) {
          this.cancelPullback();
        } else if (this.match || this.school.active || this.sim.phase === 'aiming' || this.sim.phase === 'shooting') {
          this.setPaused(!this.isPaused);
        }
        return;
      }
      if (e.code === 'KeyP') {
        if (this.match || this.school.active || this.sim.phase === 'aiming' || this.sim.phase === 'shooting') {
          this.setPaused(!this.isPaused);
        }
        return;
      }
      if (e.code === 'KeyR' && !e.metaKey && !e.ctrlKey) {
        this.restart();
        return;
      }
      if (this.isPaused) return;
      if (e.code === 'KeyV' || e.code === 'Tab') {
        this.toggleOverheadView();
        return;
      }
      if (e.code === 'KeyC') {
        this.topSpin = 0;
        this.sideSpin = 0;
        this.updateSpinWidget();
        return;
      }
      if (e.code === 'Space' && this.canAimNow() && this.pointerId === null && this.powerPointer === null) {
        this.audio.unlock();
        this.commitAim();
        this.lessonPowerHold = 0;
        this.spaceCharging = true;
      }
    }, { signal });

    window.addEventListener('blur', () => this.resetControls(), { signal });
    window.addEventListener('keyup', (e) => {
      this.keysHeld.delete(e.code);
      if (e.code === 'Space' && this.spaceCharging) {
        this.spaceCharging = false;
        if (this.canAimNow() && this.pullPower >= 0.06) {
          this.executeStrike();
        } else {
          this.pullPower = 0;
        }
      }
    }, { signal });
  }

  private canAimNow(): boolean {
    return this.isLoaded && !this.lifecycle.disposed && !this.lifecycle.isContextLost && !this.isTitle && !this.isPaused && !this.school.choosing &&
      !this.match?.placing && !this.match?.message && !this.school.result && this.sim.phase === 'aiming';
  }

  private resetControls(): void {
    this.keysHeld.clear();
    this.nudging = null;
    this.spinPointer = null;
    this.aimGoal = null;
    this.cancelPullback();
  }

  private cancelPullback(): void {
    this.pullPower = 0;
    this.spaceCharging = false;
    this.pointerMode = 'none';
    this.powerPointer = null;
    this.pointerId = null;
  }

  private commitAim(): void {
    if (this.aimGoal !== null) this.aimAngle = this.aimGoal;
    this.aimGoal = null;
  }

  private executeStrike(): void {
    if (!this.canAimNow()) return;
    const cue = this.sim.getCueBall();
    this.commitAim();
    if (!this.hasShot) {
      this.hasShot = true;
      writeStored(SHOT_KEY, '1');
    }
    const power = Math.max(0.08, Math.min(1.0, this.pullPower));
    this.cueRig.triggerStrike(cue.x, cue.z, this.aimAngle, power, this.topSpin, this.sideSpin);
    if (this.school.active) {
      this.school.shot = { angle: this.aimAngle, power, topSpin: this.topSpin, sideSpin: this.sideSpin };
      this.school.update();
    }
    if (this.school.active) this.school.record = this.sim.recordStroke();
    this.match?.beginShot();
    this.sim.strike({
      angle: this.aimAngle,
      power,
      topSpin: this.topSpin,
      sideSpin: this.sideSpin,
    });
    if (this.match) this.showMatch();
    this.pullPower = 0;
    this.spaceCharging = false;
    this.updateHud();
  }

  private toggleOverheadView(): void {
    if (!this.camRig || this.isTitle || (this.match?.placing && this.camRig.userWantsOverhead)) return;
    this.camRig.userWantsOverhead = !this.camRig.userWantsOverhead;
    this.elBtnCam.classList.toggle('active', this.camRig.userWantsOverhead);
  }

  private toggleMute(): void {
    if (silentLaunch) return;
    writeStored(MUTE_KEY, this.audio.toggleMute() ? '1' : '0');
    const fade = this.elBtnMute.animate({ color: 'transparent' }, { duration: 90, fill: 'forwards' });
    fade.onfinish = () => {
      this.showMuteState();
      this.elBtnMute.animate([{ color: 'transparent', offset: 0 }], { duration: 160 }); // ends on the button's own color
      fade.cancel();
    };
  }

  private showMuteState(): void {
    const muted = this.audio.isMuted();
    this.elBtnMute.querySelector('span')!.textContent = muted ? 'MUTE' : 'SFX';
    this.elBtnMute.classList.toggle('active', muted);
    this.elBtnMute.setAttribute('aria-pressed', String(muted));
  }

  private setPaused(paused: boolean): void {
    this.isPaused = paused;
    this.resetControls();
    this.lastTime = null;
    this.elHud.inert = paused;
    this.elPauseOverlay.classList.toggle('hidden', !paused);
    if (paused) {
      const info = document.getElementById('pause-context')!;
      if (this.school.active) {
        const { current, result, hints } = this.school;
        info.textContent = result?.feedback ?? (hints ? current.goal + ' ' + current.tip : current.goal);
      } else if (this.match) {
        info.textContent = 'Pot 1, 2 and 3 in order. A miss or scratch loses the rack. First to three wins.';
      } else {
        const relics = this.sim.relics.map(id => RELIC_BY_ID[id].name);
        info.textContent = [
          this.elAnteLabel.textContent, this.elModeBadge.textContent,
          `${this.elTotalScore.textContent} total`, this.elCoachRules.textContent, ...relics,
        ].filter(Boolean).join(' · ');
      }
      this.elPauseOverlay.scrollTop = 0;
      document.getElementById('btn-resume')!.focus({ preventScroll: true });
    }
  }

  private processHeldKeys(dt: number): void {
    if (!this.canAimNow()) return;
    const fine = this.keysHeld.has('ShiftLeft') || this.keysHeld.has('ShiftRight') ? 0.25 : 1.0;

    if (this.aimGoal !== null) {
      this.aimAngle = turnToward(this.aimAngle, this.aimGoal, dt);
      if (this.aimAngle === this.aimGoal) this.aimGoal = null;
    }
    if (['KeyA', 'ArrowLeft', 'KeyD', 'ArrowRight'].some((k) => this.keysHeld.has(k))) this.aimGoal = null;
    if (this.keysHeld.has('KeyA') || this.keysHeld.has('ArrowLeft')) {
      this.aimAngle -= 1.25 * fine * dt;
    }
    if (this.keysHeld.has('KeyD') || this.keysHeld.has('ArrowRight')) {
      this.aimAngle += 1.25 * fine * dt;
    }

    if (this.nudging) {
      this.nudging.held += dt;
      if (this.nudging.held > 0.24) {
        this.aimAngle += this.nudging.sign * dt * 0.043;
        this.aimGoal = null;
      }
    }

    // Smooth English spin adjustment via W/S (follow/draw) and Q/E (left/right side)
    let spinChanged = false;
    if (this.keysHeld.has('KeyW') || this.keysHeld.has('ArrowUp')) {
      this.topSpin = Math.min(1, this.topSpin + 1.45 * fine * dt);
      spinChanged = true;
    }
    if (this.keysHeld.has('KeyS') || this.keysHeld.has('ArrowDown')) {
      this.topSpin = Math.max(-1, this.topSpin - 1.45 * fine * dt);
      spinChanged = true;
    }
    if (this.keysHeld.has('KeyQ')) {
      this.sideSpin = Math.max(-1, this.sideSpin - 1.45 * fine * dt);
      spinChanged = true;
    }
    if (this.keysHeld.has('KeyE')) {
      this.sideSpin = Math.min(1, this.sideSpin + 1.45 * fine * dt);
      spinChanged = true;
    }
    if (spinChanged) {
      const len = Math.hypot(this.sideSpin, this.topSpin);
      if (len > 1) {
        this.sideSpin /= len;
        this.topSpin /= len;
      }
      this.updateSpinWidget();
    }

    if (this.spaceCharging) {
      // Let players release at the recommended power even on slower displays.
      const mark = this.school.active && this.school.hints ? this.school.current.power : null;
      if (this.lessonPowerHold > 0 && this.pullPower === mark) {
        this.lessonPowerHold -= dt;
      } else {
        const next = Math.min(1, this.pullPower + dt * 0.92);
        if (mark && this.pullPower < mark && mark <= next) {
          this.pullPower = mark;
          this.lessonPowerHold = 0.2;
        } else this.pullPower = next;
      }
    }
  }

  // =========================================================================
  // MAIN ANIMATION LOOP
  // =========================================================================

  private readonly renderFrame = (now: number): void => {
    const rawDt = frameSeconds(now, this.lastTime);
    this.lastTime = now;
    if (!this.isLoaded) return;

    // The browser retains the last presented canvas behind the HTML menus.
    // Keep time current but touch WebGL only to replace an invalidated image.
    const frozen = this.isPaused || this.school.choosing || (!this.isTitle && this.elHud.inert);
    if (frozen && !this.needsRedraw) return;
    this.needsRedraw = false;

    if (!frozen) {
      this.elapsedTime += rawDt;
      this.bounce.update(this.elapsedTime);
      this.processHeldKeys(rawDt);

      // Brief 0.35x cinematic slow-mo punch during epic bank/shatter/multi-pot moments!
      let simScale = this.school.replaying ? 0.45 : 1;
      if (this.slowMoTimer > 0) {
        this.slowMoTimer = Math.max(0, this.slowMoTimer - rawDt);
        simScale = REMIX.look.slowMotion;
      }
      const simDt = rawDt * simScale;

      if (!this.isTitle) {
        this.sim.step(simDt);
        const evs = this.sim.drainEvents();
        if (evs.length > 0) {
          this.handleSimEvents(evs);
          this.updateScoreboard();
        }
      }

      this.syncBallMeshes(simDt);

      const cue = this.sim.getCueBall();
      const showAim = this.canAimNow() && !this.cleanCoverMode;
      const readyPower = this.school.active && this.school.hints ? this.school.current.power : 0.55;
      const pred = showAim ? this.sim.predictShot(this.aimAngle, this.pullPower ? Math.max(0.08, this.pullPower) : readyPower,
        this.topSpin, this.sideSpin, this.school.active) : null;

      this.cueRig.update(
        rawDt,
        showAim || (this.cleanCoverMode && !this.isTitle),
        cue.x,
        cue.z,
        this.cleanCoverMode ? 0.0 : this.aimAngle,
        this.cleanCoverMode ? 0.24 : this.pullPower,
        this.cleanCoverMode ? 0 : this.topSpin,
        this.cleanCoverMode ? 0 : this.sideSpin,
        pred,
      );

      if (this.windowMaterial) {
        this.windowMaterial.uniforms.uTime.value = this.elapsedTime;
      }

      let focusDistance = this.coverFocusDistance;
      let isOverhead = false;
      if (!this.cleanCoverMode) {
        const camState = this.camRig.update(rawDt, this.elapsedTime, {
          isTitle: this.isTitle,
          training: this.school.active || !!this.match,
          isDraft: !this.match && !this.school.active && this.sim.phase === 'draft',
          isShooting: this.sim.phase === 'shooting',
          cueX: cue.x,
          cueZ: cue.z,
          aimAngle: this.aimAngle,
          pullPower: this.pullPower,
        });
        focusDistance = camState.focusDistance;
        isOverhead = camState.isOverhead;
      }

      this.vfx.syncRelicTokens(this.sim.relics);
      this.vfx.update(
        rawDt,
        this.elapsedTime,
        this.sim.balls,
        this.sim.bumper,
        this.sim.goldenPocketId,
        this.sim.drawTrail,
        isOverhead,
      );

      if (!this.isTitle && !this.cleanCoverMode) {
        if (pred) {
          const drill = this.school.active && this.school.hints;
          const angle = drill ? exampleStroke(this.school.current).angle - this.aimAngle : 0;
          const delta = Math.atan2(Math.sin(angle), Math.cos(angle));
          const facingMark = drill && Math.abs(delta) < 0.0012;
          const aligned = facingMark && pred.targetPocketId === this.school.current.pocket;
          const label = aligned ? 'On line' : facingMark ? 'Check tip' : drill ? `${delta < 0 ? '‹ ' : ''}${Math.abs(THREE.MathUtils.radToDeg(delta)).toFixed(1)}°${delta > 0 ? ' ›' : ''}` : 'Fine aim';
          setText(this.elFine, label);
          this.elFine.classList.toggle('aligned', !!aligned);
        }
        this.updateStroke(!!pred?.hitPocketId);
        this.elHud.classList.toggle('overhead', isOverhead);
      }

      const slowTint = Math.min(1, this.slowMoTimer * 2.4);
      this.post.render(this.elapsedTime, rawDt, focusDistance, isOverhead, slowTint, this.isTitle);
    } else {
      this.post.render(this.elapsedTime, 0, 2.4, this.camRig.mode === 'overhead',
        Math.min(1, this.slowMoTimer * 2.4), this.isTitle);
    }
  };

  // =========================================================================
  // DETERMINISTIC QA & COVER CAPTURE HOOKS
  // =========================================================================

  private exposeQaHarness(): void {
    window.__FELT__ = {
      ready: false,
      startRun: (daily = false) => this.startNewRun(daily),
      setOverhead: (on: boolean) => {
        if (!this.camRig) return;
        this.camRig.userWantsOverhead = on;
        this.elBtnCam.classList.toggle('active', on);
      },
      setAim: (angle: number, power = 0) => {
        this.aimAngle = angle;
        this.pullPower = power;
      },
      fireShot: (angle: number, power: number, topSpin = 0, sideSpin = 0) => {
        this.aimAngle = angle;
        this.pullPower = power;
        this.topSpin = topSpin;
        this.sideSpin = sideSpin;
        this.updateSpinWidget();
        this.executeStrike();
      },
      setupShowcaseAction: () => {
        // Seed an exciting mid-run rack with Crystal Rack + Brass Bumper + Ricochet Chalk so action shot showcases shatter + combo callout!
        this.sim = new BilliardsSim(0x1898b007, false);
        this.sim.addRelic('crystal_rack');
        this.sim.addRelic('brass_bumper');
        this.sim.addRelic('ricochet_chalk');
        this.sim.setupAnte(3);
        // Place a crystal Glass Ball directly on the break line for an explosive crystal shatter!
        const cue = this.sim.getCueBall();
        const lead = this.sim.balls.find((b) => b.kind === 'glass') ?? this.sim.balls[1];
        lead.kind = 'glass';
        lead.x = 0.22;
        lead.z = 0.04;
        this.isTitle = false;
        this.cleanCoverMode = false;
        this.elTitle.classList.add('hidden');
        this.elHud.classList.remove('hidden');
        this.clearBallVisuals();
        this.syncBallMeshes(0);
        this.updateScoreboard();
        this.vfx.syncRelicTokens(this.sim.relics);
        this.aimAngle = Math.atan2(lead.z - cue.z, lead.x - cue.x);
        this.pullPower = 0.94;
        this.executeStrike();
      },
      openRelicDraftDemo: () => {
        this.sim.prepareRelicDraft();
        this.sim.phase = 'draft';
        this.openRelicDraftOverlay(300);
      },
      openSummaryDemo: (victory = true) => {
        this.elRelicOverlay.classList.add('hidden');
        this.openEndOverlay(victory);
      },
      setCleanCoverMode: (on: boolean, portrait = false) => {
        this.cleanCoverMode = on;
        this.elTitle.classList.toggle('hidden', on || !this.isTitle);
        this.elHud.classList.toggle('hidden', on || this.isTitle);
        if (!on && !this.isTitle) this.updateHud();
        this.elRelicOverlay.classList.add('hidden');
        this.elPauseOverlay.classList.add('hidden');
        this.elEndOverlay.classList.add('hidden');
        if (on && portrait && this.camRig) {
          this.isTitle = true;
          this.sim = this.titleRack();
          this.clearBallVisuals();
          this.syncBallMeshes(0);
          this.camRig.snapImmediate(new THREE.Vector3(-0.72, 0.976, 0.30), new THREE.Vector3(-0.34, 0.858, 0.06), 30);
          return;
        }
        if (on && this.camRig) {
          this.isTitle = false;
          // Showcase hero rack with exotic Gold, Glass, Magnet, Cast-Iron 8-Ball, far Golden Pocket & Brass Bumper under the 3 emerald lamps!
          this.sim = new BilliardsSim(0x1898c0de, false);
          this.sim.addRelic('crystal_rack');
          this.sim.addRelic('lodestone_core');
          this.sim.addRelic('brass_bumper');
          this.sim.addRelic('ricochet_chalk');
          this.sim.setupAnte(3);
          // Highlight the far top-right pocket in rich filigree gold so the near-left brass corner stays razor crisp with zero glare!
          this.sim.goldenPocketId = 'corner_tr';
          this.clearBallVisuals();
          this.syncBallMeshes(0);
          this.vfx.syncRelicTokens(this.sim.relics);
          const coverPos = new THREE.Vector3(-2.34, 1.56, 1.88);
          const coverTarget = new THREE.Vector3(0.06, 1.00, -0.06);
          this.coverFocusDistance = coverPos.distanceTo(coverTarget);
          this.camRig.snapImmediate(coverPos, coverTarget, 48, false);
          // Show cue stick poised gracefully behind the ivory cue ball for an iconic cover composition!
          const cue = this.sim.getCueBall();
          this.cueRig.update(0, true, cue.x, cue.z, 0.0, 0.25, 0, 0, null);
        }
      },
      inspectRender: this.post.inspect,
      tablePoints: () => {
        // Read-only screen coordinates for touch and obstruction checks.
        const point = (x: number, y: number, z: number, type: 'ball' | 'pocket') => {
          const ndc = new THREE.Vector3(x, y, z).project(this.camera);
          return { x: (1 + ndc.x) * innerWidth / 2, y: (1 - ndc.y) * innerHeight / 2, type };
        };
        return [
          ...POCKETS.map(p => point(p.x, FELT_Y, p.z, 'pocket')),
          ...this.sim.balls.filter(b => !b.potted && !b.shattered)
            .map(b => point(b.x, FELT_Y + b.radius, b.z, 'ball')),
        ];
      },
      setLightfieldEnabled,
      lightfieldReady: false,
      getBounceStats: () => this.bounce.stats(),
      setBounceEnabled: (on: boolean) => {
        this.bounce.setEnabled(on);
      },
      setCamera: (
        pos: readonly [number, number, number],
        target: readonly [number, number, number],
        fov = 48,
        hideLamp = false,
      ) => {
        if (!this.camRig) return;
        const p = new THREE.Vector3(pos[0], pos[1], pos[2]);
        const t = new THREE.Vector3(target[0], target[1], target[2]);
        this.coverFocusDistance = p.distanceTo(t);
        this.camRig.snapImmediate(p, t, fov, hideLamp);
      },
      getState: () => ({
        phase: this.sim.phase,
        ante: this.sim.ante,
        rackScore: this.sim.rackScore,
        totalScore: this.sim.totalScore,
        shotsRemaining: this.sim.shotsRemaining,
        relics: [...this.sim.relics],
        practice: this.school.index,
        match: this.match && { player: this.match.player, ghost: this.match.ghost, placing: this.match.placing,
          next: this.match.next, message: this.match.message },
        made: this.school.result?.made ?? null,
        aim: this.aimAngle,
        cue: [this.sim.getCueBall().x, this.sim.getCueBall().z],
        tip: [this.sideSpin, this.topSpin],
        power: this.pullPower,
      }),
    };
  }
}

function loadingFailed(error: unknown): void {
  console.error('[Felt & Brass] Unable to open the parlor', error);
  document.getElementById('loading-overlay')!.dataset.failed = 'true';
  document.getElementById('loading-status')!.textContent = 'Failed to load the parlor';
  document.getElementById('loading-tip')!.textContent = 'Check your connection and that WebGL 2 is enabled.';
  const reload = document.getElementById('btn-reload')!;
  reload.classList.remove('hidden');
  reload.onclick = () => location.reload();
}

try {
  new FeltAndBrassApp();
} catch (error) {
  loadingFailed(error);
}
