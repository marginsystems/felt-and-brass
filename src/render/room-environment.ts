import * as THREE from 'three';

// Three r186 packs all roughness levels into a single CubeUV image.
const width = 768;
const height = 1024;

/** WebGL2 can filter RGBA16F even on devices that cannot render into it. */
export async function loadRoomEnvironment(signal?: AbortSignal): Promise<THREE.DataTexture> {
  const response = await fetch('./hdr/room-pmrem.bin', signal ? { signal } : undefined);
  if (!response.ok) throw new Error(`Unable to load room reflections (${response.status})`);
  const data = await response.arrayBuffer();
  if (data.byteLength !== width * height * 8) throw new Error('Invalid room reflection atlas');
  const texture = new THREE.DataTexture(
    new Uint16Array(data), width, height, THREE.RGBAFormat, THREE.HalfFloatType,
  );
  texture.name = 'Parlor CubeUV';
  texture.mapping = THREE.CubeUVReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.flipY = false; // gl.readPixels starts at the bottom row.
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}
