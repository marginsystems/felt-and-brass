import * as THREE from 'three';

const panorama = `vec3 col = texture2D(uStreet, streetUV).rgb * vec3(0.10, 0.18, 0.39);
        col /= 1.0 + col * 0.55;`;
// The phone picture holds the half of the panorama that faces the window, 45 degrees up and
// down, top row first. The glass tint and highlight curve above are already in it, so eight
// compressed bits are enough. See packStreet in scripts/build-phone-files.mjs.
const phoneStreet = `streetUV = vec2(2.0 * streetUV.x, 1.5 - 2.0 * streetUV.y);
        vec3 col = texture2D(uStreet, streetUV).rgb / 0.55;`;

/** The north panes face -Z. The panoramic exterior stays at infinity while
 * the rain and beads remain on the real glass, behind the wood mullions. */
export function createRainyMidnightWindowMaterial(phone = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uStreet: { value: null },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uStreet;
      varying vec3 vWorldPos;

      float hash11(float p) {
        p = fract(p * 0.1031);
        p *= p + 33.33;
        p *= p + p;
        return fract(p);
      }

      float hash21(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      void main() {
        // Exact normalized coordinates across the 2.88m x 1.96m North bay window
        float wx = clamp((vWorldPos.x + 1.44) / 2.88, 0.0, 1.0);
        float wy = clamp((vWorldPos.y - 0.97) / 1.96, 0.0, 1.0);
        vec2 uv = vec2(wx, wy);

        // Match the Cycles camera rays. The glass absorbs warm street lighting.
        vec3 ray = normalize(vWorldPos - cameraPosition);
        vec2 streetUV = vec2(atan(ray.z, ray.x) * 0.159154943 + 0.5, asin(ray.y) * 0.318309886 + 0.5);
        ${phone ? phoneStreet : panorama}

        // Animated Diagonal Falling Rain Streaks outside the glass
        for (int layer = 0; layer < 2; layer++) {
          float fl = float(layer);
          vec2 rUv = uv * vec2(44.0 + fl * 26.0, 5.5 + fl * 3.0);
          rUv.x += uv.y * (4.2 + fl * 1.4); // slight wind slant
          rUv.y += uTime * (4.2 + fl * 2.1);
          vec2 id = floor(rUv);
          vec2 fr = fract(rUv);
          float seed = hash21(id + fl * 31.7);
          if (seed > 0.72) {
            float xOff = 0.2 + 0.6 * hash21(id + 5.1);
            float streakX = exp(-pow((fr.x - xOff) * 18.0, 2.0));
            float streakY = smoothstep(0.05, 0.55, fr.y) * (1.0 - smoothstep(0.55, 0.98, fr.y));
            float alpha = (0.14 - fl * 0.04) * streakX * streakY;
            // Rain catches subtle warm streetlamp amber low & cool moonlight silver high
            vec3 rainTint = mix(vec3(0.85, 0.72, 0.52), vec3(0.55, 0.72, 0.95), wy);
            col += rainTint * alpha;
          }
        }

        // 5. Delicate Condensation Droplets & Slow Trickling Beads on the Windowpane Glass!
        vec2 dropGrid = uv * vec2(18.0, 11.0);
        vec2 dCol = floor(dropGrid);
        float colSeed = hash11(dCol.x * 13.7 + 4.1);
        float dropFlow = dropGrid.y + uTime * (0.16 + 0.14 * colSeed) + colSeed * 9.0;
        vec2 dCell = vec2(dCol.x, floor(dropFlow));
        vec2 dFr = vec2(fract(dropGrid.x), fract(dropFlow));
        float dRnd = hash21(dCell + 9.2);
        if (dRnd > 0.58) {
          vec2 center = vec2(0.5 + 0.26 * sin(dCell.y * 2.3 + colSeed * 6.0), 0.35 + 0.3 * dRnd);
          vec2 delta = (dFr - center) * vec2(1.0, 1.55);
          float dist = length(delta);
          float bead = 1.0 - smoothstep(0.06, 0.16, dist);
          // Warm specular catchlight rim on each water bead from the parlor & streetlamps!
          float glint = 1.0 - smoothstep(0.02, 0.09, length(delta - vec2(-0.04, 0.05)));
          col += vec3(0.22, 0.28, 0.36) * bead * 0.35 + vec3(0.95, 0.80, 0.52) * glint * 0.42;
        }

        // Subtle dark corner vignette inside the recessed bay window frame for architectural depth
        float frameEdge = smoothstep(0.0, 0.06, wx) * (1.0 - smoothstep(0.94, 1.0, wx))
                        * smoothstep(0.0, 0.08, wy) * (1.0 - smoothstep(0.92, 1.0, wy));
        col *= 0.62 + 0.38 * frameEdge;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
    depthWrite: true,
    depthTest: true,
  });
}

/** RGBA16F filtering is core WebGL2 but automatic mip generation also
 * requires renderability. Average the panorama in linear HDR on those
 * devices. The source is a power-of-two equirectangular image. */
export function prepareStreet(texture: THREE.DataTexture, floatTargets: boolean, maxAnisotropy: number): void {
  texture.wrapS = THREE.RepeatWrapping;
  texture.anisotropy = Math.min(maxAnisotropy, 16);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = floatTargets;
  if (!floatTargets) {
    const { data, width, height } = texture.image;
    if (!(data instanceof Uint16Array) || data.length !== width * height * 4) {
      throw new Error('Expected a half-float RGBA panorama');
    }
    const { fromHalfFloat, toHalfFloat } = THREE.DataUtils;
    const levels = [{ data, width, height }];
    let prev = levels[0];
    while (prev.width > 1 || prev.height > 1) {
      const w = Math.max(1, prev.width >> 1);
      const h = Math.max(1, prev.height >> 1);
      const output = new Uint16Array(w * h * 4);
      const row = prev.height > 1 ? 4 * prev.width : 0;
      const column = prev.width > 1 ? 4 : 0;
      const p = prev.data;
      for (let y = 0; y < h; ++y) {
        for (let x = 0; x < w; ++x) {
          const src = 8 * (y * prev.width + x);
          const dst = 4 * (y * w + x);
          for (let c = 0; c < 3; ++c) {
            const i = src + c;
            output[dst + c] = toHalfFloat(0.25 * (fromHalfFloat(p[i]) + fromHalfFloat(p[i + column])
              + fromHalfFloat(p[i + row]) + fromHalfFloat(p[i + row + column])));
          }
          output[dst + 3] = 0x3c00; // opaque
        }
      }
      prev = { data: output, width: w, height: h };
      levels.push(prev);
    }
    texture.mipmaps = levels;
  }
  texture.needsUpdate = true;
}
