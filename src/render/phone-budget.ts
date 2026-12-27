import * as THREE from 'three';

/** Keep the display's own resolution on phones up to three million pixels, which covers
 * 430 x 739 at 3x. Larger or denser screens draw that many, never under 2x. */
export function phonePixelRatio(width: number, height: number, deviceRatio: number): number {
  return Math.min(deviceRatio, Math.max(2, Math.sqrt(3e6 / (width * height))));
}

/** Three gives every shadow map a full RGBA color buffer that nothing samples. One byte per
 * pixel is enough to complete the framebuffer. The depth texture matches Three r186, which
 * also applies the bounds of the shadow camera when it makes the map. Set them first. */
export function compactShadowMap(shadow: THREE.DirectionalLightShadow): THREE.WebGLRenderTarget {
  const { x, y } = shadow.mapSize;
  const depthTexture = new THREE.DepthTexture(x, y, THREE.UnsignedIntType);
  depthTexture.name = 'Key shadow';
  depthTexture.format = THREE.DepthFormat;
  depthTexture.compareFunction = THREE.LessEqualCompare;
  depthTexture.minFilter = depthTexture.magFilter = THREE.LinearFilter;
  shadow.camera.updateProjectionMatrix();
  return new THREE.WebGLRenderTarget(x, y, { format: THREE.RedFormat, depthTexture });
}
