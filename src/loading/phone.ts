import type * as THREE from 'three';
import type { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';

/** Phones and tablets load these in place of the desktop files. They hold the same
 * room with textures that stay compressed on the graphics card.
 * scripts/build-phone-files.mjs writes them. See docs/phone-files.md. */
export const PHONE_FILES = {
  room: './phone/parlor.glb',
  lightmaps: { table: './phone/lm_table.ktx2', arch: './phone/lm_arch.ktx2', props: './phone/lm_props.ktx2' },
  street: './phone/street.ktx2',
  reflections: './phone/reflections.ktx2',
  roomLight: './phone/room-light.ktx2',
} as const;

export interface PhoneFiles {
  /** For the pictures inside the room model. */
  readonly ktx2: KTX2Loader;
  load(url: string, progress?: (fraction: number) => void): Promise<THREE.Texture>;
  /** Stops the transcoder workers. Textures that arrived stay valid. */
  dispose(): void;
}

async function download(url: string, signal: AbortSignal, progress?: (fraction: number) => void): Promise<ArrayBuffer> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Unable to load ${url} (${response.status})`);
  const total = Number(response.headers.get('Content-Length'));
  if (!progress || !response.body || !total) return response.arrayBuffer();
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.length;
    progress(Math.min(0.96, size / total));
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes.buffer;
}

/** The transcoder is a separate chunk. A computer never requests it. */
export async function openPhoneFiles(renderer: THREE.WebGLRenderer, signal: AbortSignal): Promise<PhoneFiles> {
  const { KTX2Loader } = await import('three/examples/jsm/loaders/KTX2Loader.js');
  const ktx2 = new KTX2Loader().detectSupport(renderer).setWorkerLimit(2);
  let open = true;
  return {
    ktx2,
    async load(url, progress) {
      const data = await download(url, signal, progress);
      const texture = await new Promise<THREE.Texture>((resolve, reject) => ktx2.parse(data, resolve, reject));
      progress?.(1);
      return texture;
    },
    dispose() {
      if (!open) return;
      open = false;
      ktx2.dispose();
    },
  };
}
