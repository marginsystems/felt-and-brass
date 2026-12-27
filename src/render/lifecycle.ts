import * as THREE from 'three';

export interface DisposeTracker {
  readonly geometries: Set<THREE.BufferGeometry>;
  readonly materials: Set<THREE.Material>;
  readonly textures: Set<THREE.Texture>;
  readonly objects: Set<THREE.Object3D>;
}

export function createDisposeTracker(): DisposeTracker {
  return {
    geometries: new Set(),
    materials: new Set(),
    textures: new Set(),
    objects: new Set(),
  };
}

export function disposeTexture(value: unknown, seen: DisposeTracker): void {
  if (!(value instanceof THREE.Texture) || seen.textures.has(value)) return;
  seen.textures.add(value);
  value.dispose();
}

export function disposeGeometry(value: unknown, seen: DisposeTracker): void {
  if (!(value instanceof THREE.BufferGeometry) || seen.geometries.has(value)) return;
  seen.geometries.add(value);
  value.dispose();
}

export function disposeMaterial(value: unknown, seen: DisposeTracker): void {
  if (!(value instanceof THREE.Material) || seen.materials.has(value)) return;
  seen.materials.add(value);

  for (const prop of Object.values(value)) {
    if (prop instanceof THREE.Texture) disposeTexture(prop, seen);
  }

  if (value instanceof THREE.ShaderMaterial) {
    for (const uniform of Object.values(value.uniforms)) {
      const uniformValue = (uniform as { value?: unknown } | undefined)?.value;
      if (uniformValue instanceof THREE.Texture) {
        disposeTexture(uniformValue, seen);
      } else if (Array.isArray(uniformValue)) {
        for (const item of uniformValue) disposeTexture(item, seen);
      }
    }
  }

  value.dispose();
}

export function disposeObject3D(root: THREE.Object3D, seen = createDisposeTracker()): void {
  root.traverse((obj) => {
    if ('geometry' in obj) {
      disposeGeometry((obj as { geometry?: unknown }).geometry, seen);
    }
    if ('material' in obj) {
      const material = (obj as { material?: unknown }).material;
      if (Array.isArray(material)) {
        for (const item of material) disposeMaterial(item, seen);
      } else {
        disposeMaterial(material, seen);
      }
    }
    if (obj instanceof THREE.Light && !seen.objects.has(obj)) {
      seen.objects.add(obj);
      obj.dispose();
    }
  });

  if (root instanceof THREE.Scene) {
    disposeTexture(root.environment, seen);
    root.environment = null;
    if (root.background instanceof THREE.Texture) {
      disposeTexture(root.background, seen);
      root.background = null;
    }
    root.onBeforeRender = () => {};
  }
}

export interface ParlorGpuCleanupTargets {
  readonly scene: THREE.Scene;
  readonly renderer: Pick<THREE.WebGLRenderer, 'dispose' | 'getContext'>;
  readonly post?: { dispose(): void } | null;
  readonly bounce?: { dispose(): void } | null;
  readonly disposeLightfield?: () => void;
  readonly windowMaterial?: THREE.ShaderMaterial | null;
  readonly numbered?: { dispose(seen?: DisposeTracker): void } | null;
  readonly cueRig?: { dispose(seen?: DisposeTracker): void } | null;
  readonly vfx?: { dispose(seen?: DisposeTracker): void } | null;
  readonly ballMatLib?: { dispose(seen?: DisposeTracker): void } | null;
  readonly detail?: { dispose(seen?: DisposeTracker): void } | null;
  readonly shardGeo?: THREE.BufferGeometry | null;
  readonly audio?: { dispose(): void } | null;
}

/**
 * Deduplicates and releases every GPU/audio resource owned by the parlor app,
 * then disposes the WebGLRenderer and requests immediate context release.
 */
export function disposeParlorGpu(targets: ParlorGpuCleanupTargets): void {
  const seen = createDisposeTracker();

  targets.post?.dispose();
  targets.bounce?.dispose();
  targets.disposeLightfield?.();

  if (targets.windowMaterial) {
    const streetUniform = targets.windowMaterial.uniforms?.uStreet;
    if (streetUniform) {
      disposeTexture(streetUniform.value, seen);
      streetUniform.value = null;
    }
    disposeMaterial(targets.windowMaterial, seen);
  }

  targets.numbered?.dispose(seen);
  targets.cueRig?.dispose(seen);
  targets.vfx?.dispose(seen);
  targets.ballMatLib?.dispose(seen);
  targets.detail?.dispose(seen);
  disposeGeometry(targets.shardGeo, seen);
  targets.audio?.dispose();

  disposeObject3D(targets.scene, seen);
  targets.scene.clear();

  try {
    targets.renderer.dispose();
  } catch {
    // Ignore renderer teardown failures if the context was already lost.
  }

  try {
    const gl = targets.renderer.getContext() as {
      isContextLost?: () => boolean;
      getExtension?: (name: string) => unknown;
    } | null | undefined;
    if (gl && !gl.isContextLost?.()) {
      (gl.getExtension?.('WEBGL_lose_context') as { loseContext?: () => void } | null)?.loseContext?.();
    }
  } catch {
    // Ignore missing or already-lost WebGL contexts during page teardown.
  }
}

export interface LifecycleHost {
  readonly canvas: EventTarget;
  readonly doc: EventTarget & { readonly hidden: boolean };
  readonly win: EventTarget;
  readonly requestFrame: (cb: FrameRequestCallback) => number;
  readonly cancelFrame: (id: number) => void;
  readonly onFrame: (now: number) => void;
  readonly onPause: () => void;
  readonly onResume: () => void;
  readonly onContextLost?: () => void;
  readonly onContextRestored?: () => void;
  readonly onDispose: () => void;
}

/**
 * Owns the single requestAnimationFrame handle plus page visibility,
 * WebGL context loss/restore, and idempotent non-persisted pagehide teardown.
 */
export class AppLifecycle {
  private readonly host: LifecycleHost;
  private rafId: number | null = null;
  private running = false;
  private contextLost = false;
  private _disposed = false;

  constructor(host: LifecycleHost) {
    this.host = host;
    host.doc.addEventListener('visibilitychange', this.handleVisibilityChange);
    host.canvas.addEventListener('webglcontextlost', this.handleContextLost);
    host.canvas.addEventListener('webglcontextrestored', this.handleContextRestored);
    host.win.addEventListener('pagehide', this.handlePageHide);
    host.win.addEventListener('pageshow', this.handlePageShow);
  }

  get disposed(): boolean {
    return this._disposed;
  }

  get isContextLost(): boolean {
    return this.contextLost;
  }

  get pendingFrameId(): number | null {
    return this.rafId;
  }

  start(): void {
    if (this._disposed) return;
    this.running = true;
    this.scheduleFrame();
  }

  scheduleFrame(): void {
    if (this.rafId !== null || !this.canSchedule()) return;
    this.rafId = this.host.requestFrame(this.tick);
  }

  cancelFrame(): void {
    if (this.rafId !== null) {
      this.host.cancelFrame(this.rafId);
      this.rafId = null;
    }
  }

  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    this.running = false;
    this.cancelFrame();
    this.host.doc.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.host.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.host.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    this.host.win.removeEventListener('pagehide', this.handlePageHide);
    this.host.win.removeEventListener('pageshow', this.handlePageShow);
    this.host.onDispose();
  }

  private canSchedule(): boolean {
    return this.running && !this._disposed && !this.contextLost && !this.host.doc.hidden;
  }

  private readonly tick: FrameRequestCallback = (now: number): void => {
    this.rafId = null;
    if (!this.canSchedule()) return;
    this.host.onFrame(now);
    this.scheduleFrame();
  };

  private readonly handleVisibilityChange = (): void => {
    if (this._disposed) return;
    if (this.host.doc.hidden) {
      this.cancelFrame();
      this.host.onPause();
    } else {
      this.host.onResume();
      this.scheduleFrame();
    }
  };

  private readonly handleContextLost = (event: Event): void => {
    if (this._disposed) return;
    event.preventDefault();
    this.contextLost = true;
    this.cancelFrame();
    this.host.onPause();
    this.host.onContextLost?.();
  };

  private readonly handleContextRestored = (): void => {
    if (this._disposed) return;
    this.contextLost = false;
    this.host.onResume();
    this.host.onContextRestored?.();
    this.scheduleFrame();
  };

  private readonly handlePageHide = (event: Event): void => {
    if ((event as PageTransitionEvent).persisted === true) {
      this.cancelFrame();
      this.host.onPause();
      return;
    }
    this.dispose();
  };

  private readonly handlePageShow = (event: Event): void => {
    if (this._disposed) return;
    if ((event as PageTransitionEvent).persisted === true) {
      this.host.onResume();
      this.scheduleFrame();
    }
  };
}
