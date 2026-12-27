import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

/**
 * Gentle Photographic Parlor Depth-of-Field Pass:
 * Keeps the entire active billiards table razor sharp while softly melting distant background parlor walls.
 */
class ParlorBokehPass extends Pass {
  private readonly fsQuad: FullScreenQuad;
  private readonly sceneRT: THREE.WebGLRenderTarget;
  readonly material: THREE.ShaderMaterial;

  constructor(
    width: number,
    height: number,
    sceneRT: THREE.WebGLRenderTarget,
    depthTexture: THREE.DepthTexture,
    near: number,
    far: number,
  ) {
    super();
    this.sceneRT = sceneRT;
    this.needsSwap = true;
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: sceneRT.texture },
        tDepth: { value: depthTexture },
        uResolution: { value: new THREE.Vector2(width, height) },
        uCameraNear: { value: near },
        uCameraFar: { value: far },
        uFocusDist: { value: 2.3 },
        uAperture: { value: 0.0042 },
        uMaxBlur: { value: 4.5 },
        uEnabled: { value: 1.0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        #include <packing>
        uniform sampler2D tDiffuse;
        uniform sampler2D tDepth;
        uniform vec2 uResolution;
        uniform float uCameraNear;
        uniform float uCameraFar;
        uniform float uFocusDist;
        uniform float uAperture;
        uniform float uMaxBlur;
        uniform float uEnabled;
        varying vec2 vUv;

        // The resolved targets have only level zero. The focus mask can send
        // adjacent pixels down different paths, so avoid implicit derivatives.
        float getLinearDepth(vec2 uv) {
          float fragCoordZ = textureLod(tDepth, uv, 0.0).x;
          float viewZ = perspectiveDepthToViewZ(fragCoordZ, uCameraNear, uCameraFar);
          return -viewZ;
        }

        float getCoC(float depth) {
          float d = max(depth, 0.1);
          float f = max(uFocusDist, 0.4);
          // Only soften distant parlor backdrop behind the table so all balls & rails stay crisp!
          float dist = max(0.0, d - (f + (uFocusDist < 0.4 ? 0.37 : 1.15)));
          float coc = (dist / (d + 0.8)) * uAperture * 900.0;
          return clamp(coc, 0.0, uMaxBlur);
        }

        void main() {
          vec4 centerCol = textureLod(tDiffuse, vUv, 0.0);
          if (uEnabled < 0.5) {
            gl_FragColor = centerCol;
            return;
          }

          float centerDepth = getLinearDepth(vUv);
          float centerCoC = getCoC(centerDepth);
          if (centerCoC < 0.35) {
            gl_FragColor = centerCol;
            return;
          }

          vec2 texel = 1.0 / uResolution;
          vec3 acc = centerCol.rgb;
          float totalW = 1.0;

          const float GOLDEN_ANGLE = 2.39996323;
          const int SAMPLES = 12;
          for (int i = 1; i <= SAMPLES; i++) {
            float fi = float(i);
            float r = sqrt(fi / float(SAMPLES)) * centerCoC;
            float theta = fi * GOLDEN_ANGLE;
            vec2 off = vec2(cos(theta), sin(theta)) * r * texel;
            vec2 suv = clamp(vUv + off, vec2(0.001), vec2(0.999));

            float sDepth = getLinearDepth(suv);
            float sCoC = getCoC(sDepth);
            float w = (sDepth < centerDepth - 0.15) ? smoothstep(0.2, 1.8, sCoC) : 1.0;
            w = max(w, 0.08);
            vec3 sCol = textureLod(tDiffuse, suv, 0.0).rgb;
            acc += sCol * w;
            totalW += w;
          }

          gl_FragColor = vec4(acc / totalW, centerCol.a);
        }
      `,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    _readBuffer: THREE.WebGLRenderTarget,
  ): void {
    this.material.uniforms.tDiffuse.value = this.sceneRT.texture;
    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
    } else {
      renderer.setRenderTarget(writeBuffer);
    }
    this.fsQuad.render(renderer);
  }

  override setSize(width: number, height: number): void {
    this.material.uniforms.uResolution.value.set(width, height);
  }

  override dispose(): void {
    this.material.dispose();
    this.fsQuad.dispose();
  }
}

/**
 * Final Photographic Finishing Pass:
 * - True Troy Sobotka / Blender 4.4 AgX Punchy filmic tone mapping (exact golden highlight roll-off!)
 * - Warm vintage parlor contrast, gentle optical vignette, and whisper-fine film sensor grain
 */
class OpticalFilmPass extends Pass {
  private readonly fsQuad: FullScreenQuad;
  readonly material: THREE.ShaderMaterial;

  constructor(bloom: THREE.Texture | null) {
    super();
    this.needsSwap = false;
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tBloom: { value: bloom },
        uTime: { value: 0 },
        uExposure: { value: 1.06 },
        uVignette: { value: 0.28 },
        uGrain: { value: 0.005 },
        uSlowMoTint: { value: 0.0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform sampler2D tBloom;
        uniform float uTime;
        uniform float uExposure;
        uniform float uVignette;
        uniform float uGrain;
        uniform float uSlowMoTint;
        varying vec2 vUv;

        vec3 agxDefaultContrastApprox(vec3 x) {
          vec3 x2 = x * x;
          vec3 x4 = x2 * x2;
          return + 15.5     * x4 * x2
                 - 40.14    * x4 * x
                 + 31.96    * x4
                 - 6.868    * x2 * x
                 + 0.4298   * x2
                 + 0.1191   * x
                 - 0.00232;
        }

        vec3 agxToneMapping(vec3 color) {
          const mat3 agx_mat = mat3(
            0.842479062253094, 0.0423282422610123, 0.0423756549057051,
            0.0784335999999992, 0.878468636469772, 0.0784336,
            0.0792237451477643, 0.0791661274605434, 0.879142973793104
          );
          const mat3 agx_mat_inv = mat3(
            1.19687900512017, -0.0528968517574562, -0.0529716355144438,
            -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
            -0.0990297440797205, -0.0989611768448433, 1.15107367264116
          );
          const float min_ev = -12.47393;
          const float max_ev = 4.026069;

          vec3 val = max(color, vec3(1e-6));
          val = agx_mat * val;
          val = clamp(log2(val), min_ev, max_ev);
          val = (val - min_ev) / (max_ev - min_ev);
          val = agxDefaultContrastApprox(val);
          val = agx_mat_inv * val;

          // AgX Punchy rich cinema parlor grade
          vec3 lumaW = vec3(0.2126, 0.7152, 0.0722);
          float luma = dot(val, lumaW);
          val = pow(max(val, vec3(0.0)), vec3(1.05));
          val = mix(vec3(luma), val, 1.22);
          val = (val - 0.31) * 1.115 + 0.31;
          return clamp(val, 0.0, 1.0);
        }

        float hash12(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }

        void main() {
          vec2 fromCenter = vUv - 0.5;
          float r2 = dot(fromCenter, fromCenter);

          // Balance the warm pendants against the cool indirect window fill.
          vec3 light = texture2D(tDiffuse, vUv).rgb;
          ${bloom ? 'light += texture2D(tBloom, vUv).rgb;' : ''}
          vec3 hdr = light * vec3(0.95, 1.0, 1.18) * uExposure;
          vec3 col = agxToneMapping(hdr);

          // Dramatic golden-edge slow-mo punch during epic bank/shatter chains
          float vigStrength = uVignette + uSlowMoTint * 0.22;
          float vig = 1.0 - r2 * vigStrength * 2.15;
          col *= clamp(vig, 0.52, 1.0);
          col = mix(col, col * vec3(1.06, 1.02, 0.94), uSlowMoTint * 0.5);

          float n = hash12(gl_FragCoord.xy + fract(uTime * 17.31) * 100.0) - 0.5;
          float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
          float grainWeight = uGrain * (1.0 - smoothstep(0.65, 1.0, luma));
          col = clamp(col + n * grainWeight, 0.0, 1.0);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(null);
    this.fsQuad.render(renderer);
  }

  override dispose(): void {
    this.material.dispose();
    this.fsQuad.dispose();
  }
}

// Keep r186's HDR threshold, Gaussian kernels and mip weights. On the MSAA
// path the film shader can add the final half-size bloom texture itself.
// This avoids a full-resolution additive draw back into the scene buffer.
class LensBloom extends UnrealBloomPass {
  private readonly quad = new FullScreenQuad();
  private readonly chain = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly triangle = new THREE.BufferGeometry();
  private readonly vertical: THREE.ShaderMaterial[] = [];

  // Submit the fixed blur chain in one renderer.render(). Three still owns
  // each draw and uniform upload. Every stage overwrites the entire color
  // target, with no depth, mip generation or multisample resolve between them.
  private buildChain(): void {
    this.chain.matrixWorldAutoUpdate = false;
    this.triangle.setAttribute('position', new THREE.Float32BufferAttribute([-1,-1,0, 3,-1,0, -1,3,0], 3));
    this.triangle.setAttribute('uv', new THREE.Float32BufferAttribute([0,0, 2,0, 0,2], 2));

    const addStage = (material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget) => {
      const stage = new THREE.Mesh(this.triangle, material);
      stage.frustumCulled = false;
      stage.renderOrder = this.chain.children.length;
      if (stage.renderOrder > 0) stage.onBeforeRender = renderer => renderer.setRenderTarget(target);
      this.chain.add(stage);
    };

    let previous = this.renderTargetBright;
    for (let i = 0; i < this.nMips; ++i) {
      const horizontal = this.separableBlurMaterials[i];
      const vertical = horizontal.clone();
      this.vertical.push(vertical);
      // Share the uniform updated by UnrealBloomPass.setSize(), but keep
      // distinct materials so each direction always binds its own input.
      vertical.uniforms.invSize = horizontal.uniforms.invSize;
      horizontal.uniforms.colorTexture.value = previous.texture;
      horizontal.uniforms.direction.value.set(1, 0);
      vertical.uniforms.colorTexture.value = this.renderTargetsHorizontal[i].texture;
      vertical.uniforms.direction.value.set(0, 1);
      previous = this.renderTargetsVertical[i];
      addStage(horizontal, this.renderTargetsHorizontal[i]);
      addStage(vertical, previous);
    }
    addStage(this.compositeMaterial, this.renderTargetsHorizontal[0]);
  }

  extract(renderer: THREE.WebGLRenderer, source: THREE.Texture): void {
    if (!this.chain.children.length) this.buildChain();
    const filter = this.materialHighPassFilter;
    filter.uniforms.tDiffuse.value = source;
    filter.uniforms.luminosityThreshold.value = this.threshold;
    this.quad.material = filter;
    renderer.setRenderTarget(this.renderTargetBright);
    this.quad.render(renderer);

    this.compositeMaterial.uniforms.bloomRadius.value = this.radius;
    renderer.setRenderTarget(this.renderTargetsHorizontal[0]);
    renderer.render(this.chain, this.camera);
  }

  override dispose(): void {
    for (const material of this.vertical) material.dispose();
    this.triangle.dispose();
    this.quad.dispose();
    super.dispose();
  }
}

export interface PostPipeline {
  inspect: () => { width: number; height: number; samples: number; depthBits: number; canvasDepth: boolean; complete: boolean; mode: string };
  render: (time: number, dt: number, focusDistance: number, isOverhead: boolean, slowMoAmount: number, title?: boolean) => void;
  setSize: (width: number, height: number, pixelRatio: number) => void;
  /** Compiles every material, hidden ones included, and draws one full frame, so play never waits for a shader. */
  warmUp: () => Promise<void>;
  dispose: () => void;
}

export function createPostPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  phone = false,
): PostPipeline {
  const pixelRatio = renderer.getPixelRatio();
  const w = Math.max(2, Math.floor(window.innerWidth * pixelRatio));
  const h = Math.max(2, Math.floor(window.innerHeight * pixelRatio));

  // Adapt the rendering kit's attachment test to Three r186 and our lens pipeline.
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const float = !!gl.getExtension('EXT_color_buffer_float');
  const hdr = float || !!gl.getExtension('EXT_color_buffer_half_float');
  const colorFormat = hdr ? gl.RGBA16F : gl.RGBA8;
  const colorType = hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const multisampled = (format: number) =>
    !!gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES)?.includes(4);
  const samples = [colorFormat, gl.DEPTH_COMPONENT24].every(multisampled) ? 4 : 0;
  // Nothing reads the alpha of the scene. Without it HDR color takes four bytes
  // instead of eight, times four samples, and the film curve hides the shorter mantissa.
  const packed = phone && float && samples > 0 && multisampled(gl.R11F_G11F_B10F);
  const color = packed
    ? { type: THREE.UnsignedInt101111Type, format: THREE.RGBFormat }
    : { type: colorType, format: THREE.RGBAFormat };
  const limit = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_TEXTURE_SIZE));
  const sampleScale = (width: number, height: number) =>
    !samples && 2 * Math.max(width, height) <= limit ? 2 : 1;
  let scale = sampleScale(w, h);
  const depthTexture = new THREE.DepthTexture(w * scale, h * scale);
  depthTexture.type = THREE.UnsignedIntType;
  depthTexture.format = THREE.DepthFormat;

  const sceneRT = new THREE.WebGLRenderTarget(w * scale, h * scale, {
    samples,
    resolveDepthBuffer: true,
    ...color,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    depthTexture,
  });

  const focused = new THREE.WebGLRenderTarget(w, h, {
    ...color,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
  });

  const filtered = samples ? null : focused.clone();
  const bokehPass = new ParlorBokehPass(w, h, sceneRT, depthTexture, camera.near, camera.far);
  // Crisp selective HDR specular halation ONLY on hot lamp bulbs & crystal shatters — zero brass flare washout!
  // UnrealBloomPass allocates its own half-float buffers, independent of the scene.
  const bloomPass = hdr ? new LensBloom(new THREE.Vector2(w, h), 0.10, 0.30, 1.95) : null;
  if (packed && bloomPass) {
    const { renderTargetBright, renderTargetsHorizontal, renderTargetsVertical } = bloomPass;
    for (const target of [renderTargetBright, ...renderTargetsHorizontal, ...renderTargetsVertical]) {
      target.texture.type = color.type;
      target.texture.format = color.format;
    }
  }
  // Three r186 SMAA also allocates two half-float intermediate targets.
  const edgePass = samples ? null : hdr ? new SMAAPass() : new FXAAPass();
  if (edgePass instanceof FXAAPass) {
    // r186 uses implicit gradients in a variable-length search. On D3D11
    // the early return also leaves ANGLE's return temporary undefined on
    // some paths. Keep the original UV for flat pixels and sample once.
    edgePass.material.fragmentShader = edgePass.material.fragmentShader
      .replace('texture( tex2D, uv )', 'textureLod( tex2D, uv, 0.0 )')
      .replace(/if \( ShouldSkipPixel\( luminance \) \) \{\s*return Sample\( tex2D, uv \);\s*\}/,
        'if ( !ShouldSkipPixel( luminance ) ) {')
      .replace('return Sample( tex2D, uv );', '} return Sample( tex2D, uv );');
  }
  const filterName = hdr ? 'SMAA' : 'FXAA';
  const filmPass = new OpticalFilmPass(samples && bloomPass ? bloomPass.renderTargetsHorizontal[0].texture : null);
  edgePass?.setSize(w, h);

  function draw(overhead: boolean): void {
    // No lens blur in overhead. With native MSAA the scene is already at
    // display resolution and can go directly to bloom extraction and film.
    sceneRT.resolveDepthBuffer = !overhead;
    sceneRT.storeMultisampledDepthBuffer = !overhead;
    renderer.setRenderTarget(sceneRT);
    renderer.render(scene, camera);
    let source = sceneRT;
    if (!overhead || !samples) {
      bokehPass.render(renderer, focused, sceneRT);
      source = focused;
    }
    if (edgePass && filtered) {
      // Resolve SSAA before filtering. Keep the original pre-AA blend here.
      bloomPass?.render(renderer, filtered, source, 0, false);
      edgePass.render(renderer, filtered, source, 0, false);
      source = filtered;
    } else {
      bloomPass?.extract(renderer, source.texture);
    }
    filmPass.render(renderer, focused, source);
  }

  let smoothFocus = 2.4;
  let disposed = false;

  return {
    inspect() {
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(sceneRT);
      const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      const actual = gl.getParameter(gl.SAMPLES);
      const depthBits = gl.getParameter(gl.DEPTH_BITS);
      renderer.setRenderTarget(previous);
      const canvasDepth = gl.getContextAttributes()?.depth ?? false;
      return { width: sceneRT.width, height: sceneRT.height, samples: actual, depthBits, canvasDepth, complete,
        mode: samples ? 'MSAA' : scale > 1 ? 'SSAA + ' + filterName : filterName };
    },
    async warmUp() {
      // Programs depend on the target they draw into, so compile for the one the game uses.
      renderer.setRenderTarget(sceneRT);
      const compiled = renderer.compileAsync(scene, camera);
      renderer.setRenderTarget(null);
      await Promise.race([compiled, new Promise((done) => setTimeout(done, 5000))]);

      const before: Array<[THREE.Object3D, boolean, boolean]> = [];
      scene.traverse((o) => {
        before.push([o, o.visible, o.frustumCulled]);
        o.visible = true;
        o.frustumCulled = false;
      });
      draw(false);
      for (const [o, visible, culled] of before) {
        o.visible = visible;
        o.frustumCulled = culled;
      }
    },
    render(time, dt, focusDistance, isOverhead, slowMoAmount, title = false) {
      const alpha = 1 - Math.exp(-dt * 6.5);
      smoothFocus += (THREE.MathUtils.clamp(focusDistance, 0.8, 6.0) - smoothFocus) * alpha;

      const optics = bokehPass.material.uniforms;
      const pixelHeight = optics.uResolution.value.y;
      optics.uAperture.value = (title ? 0.015 : 0.006) * pixelHeight / 900;
      optics.uMaxBlur.value = (title ? 0.010 : 0.005) * pixelHeight;
      optics.uFocusDist.value = title ? 0.25 : smoothFocus;
      bokehPass.material.uniforms.uEnabled.value = isOverhead ? 0.0 : 1.0;
      bokehPass.material.uniforms.uCameraNear.value = camera.near;
      bokehPass.material.uniforms.uCameraFar.value = camera.far;

      filmPass.material.uniforms.uTime.value = time;
      filmPass.material.uniforms.uExposure.value = isOverhead ? 1.065 : 1.135;
      filmPass.material.uniforms.uSlowMoTint.value = slowMoAmount;

      draw(isOverhead);
    },

    setSize(width, height, pr) {
      const rw = Math.max(2, Math.floor(width * pr));
      const rh = Math.max(2, Math.floor(height * pr));
      scale = sampleScale(rw, rh);
      sceneRT.setSize(rw * scale, rh * scale);
      focused.setSize(rw, rh);
      filtered?.setSize(rw, rh);
      edgePass?.setSize(rw, rh);
      bokehPass.setSize(rw, rh);
      bloomPass?.setSize(rw, rh);
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      bokehPass.dispose();
      bloomPass?.dispose();
      edgePass?.dispose();
      filmPass.dispose();
      depthTexture.dispose();
      sceneRT.dispose();
      focused.dispose();
      filtered?.dispose();
    },
  };
}
