import * as THREE from 'three';

/**
 * Procedural Cinematic Rainy Midnight Victorian Skyline & Wet Glass Shader
 * applied directly to `WindowGlass_North` (sitting cleanly behind the real 3D mahogany mullions!).
 *
 * Uses world-space window coordinates so UV orientation never matters:
 *  - Deep stormy indigo-blue twilight sky warming toward misty gaslight city horizon
 *  - Layered Victorian gabled rooftops, brick chimneys & distant Gothic spire silhouette
 *  - Soft golden-amber streetlamp & parlor window bokeh lights with atmospheric fog depth
 *  - Animated diagonal falling midnight rain streaks + slow water drops beading on the glass pane
 */
export function createRainyMidnightWindowMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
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

      // Layered Victorian gabled skyline profile height in [0.12 .. 0.48]
      float skylineHeight(float x) {
        // Distant main terrace row
        float seg = floor(x * 7.5);
        float fx = fract(x * 7.5);
        float baseH = 0.24 + 0.12 * hash11(seg + 11.7);
        // Pitched Victorian gable roof
        float gable = (0.5 - abs(fx - 0.5)) * 0.11 * step(0.35, hash11(seg + 3.1));
        // Occasional tall chimney stack
        float chim = step(0.76, fx) * step(fx, 0.87) * step(0.45, hash11(seg + 19.3)) * 0.08;
        // Iconic distant Gothic clock/church spire near left-center
        float spireDist = abs(x - 0.31);
        float spire = max(0.0, 0.26 - spireDist * 5.2) * step(spireDist, 0.055);
        return max(baseH + gable + chim, 0.30 + spire);
      }

      float softBokeh(vec2 uv, vec2 center, float radius) {
        float d = length((uv - center) * vec2(1.46, 1.0));
        return smoothstep(radius, radius * 0.22, d);
      }

      void main() {
        // Exact normalized coordinates across the 2.88m x 1.96m North bay window
        float wx = clamp((vWorldPos.x + 1.44) / 2.88, 0.0, 1.0);
        float wy = clamp((vWorldPos.y - 0.97) / 1.96, 0.0, 1.0);
        vec2 uv = vec2(wx, wy);

        // 1. Deep Rainy Midnight Indigo-Teal Sky with Misty Gaslight Horizon Haze
        vec3 zenithCol = vec3(0.018, 0.032, 0.072);
        vec3 midSkyCol = vec3(0.042, 0.072, 0.145);
        vec3 horizonFog = vec3(0.115, 0.125, 0.165);
        vec3 amberHaze = vec3(0.24, 0.145, 0.075);

        vec3 col = mix(horizonFog, midSkyCol, smoothstep(0.15, 0.62, wy));
        col = mix(col, zenithCol, smoothstep(0.55, 1.0, wy));
        // Soft warm urban gaslight glow rising gently behind the foggy skyline
        float cityGlow = exp(-pow((wy - 0.18) * 3.6, 2.0)) * (0.45 + 0.55 * sin(wx * 3.14159));
        col += amberHaze * cityGlow * 0.46;

        // Subtle drifting storm cloud bands catching moonlight
        float cloud = sin(wx * 5.2 + uTime * 0.04) * cos(wy * 4.1 - wx * 1.8) * 0.5 + 0.5;
        float cloud2 = sin(wx * 11.0 - uTime * 0.025 + wy * 3.0) * 0.5 + 0.5;
        col += vec3(0.025, 0.042, 0.078) * cloud * cloud2 * smoothstep(0.32, 0.92, wy);

        // 2. Far Misty Silhouette Layer + Closer Dark Victorian Rooftops
        float farH = skylineHeight(wx * 1.15 + 0.23) + 0.06;
        if (wy < farH) {
          vec3 farBldg = mix(vec3(0.045, 0.056, 0.088), vec3(0.026, 0.035, 0.062), smoothstep(0.0, farH, wy));
          col = farBldg;
        }

        float nearH = skylineHeight(wx);
        if (wy < nearH) {
          // Dark rain-slick slate rooftops & brick facades
          col = mix(vec3(0.022, 0.024, 0.036), vec3(0.012, 0.015, 0.024), smoothstep(0.0, nearH, wy));

          // Warm lit distant apartment windows scattered in the Victorian buildings
          vec2 winGrid = vec2(wx * 26.0, wy * 16.0);
          vec2 cell = floor(winGrid);
          vec2 f = fract(winGrid);
          float rnd = hash21(cell + 7.13);
          if (rnd > 0.68 && wy < nearH - 0.045 && wy > 0.05) {
            float inPane = smoothstep(0.24, 0.30, f.x) * smoothstep(0.76, 0.70, f.x)
                         * smoothstep(0.20, 0.28, f.y) * smoothstep(0.80, 0.72, f.y);
            vec3 warmWin = mix(vec3(1.15, 0.68, 0.24), vec3(1.35, 0.92, 0.48), hash21(cell + 21.4));
            col += warmWin * inPane * (0.45 + 0.55 * hash21(cell + 2.7));
          }
        }

        // 3. Soft Golden-Amber Bokeh Streetlamps & Distant Coach Lanterns along the Misty Street!
        vec2 lamps[7];
        lamps[0] = vec2(0.11, 0.14);
        lamps[1] = vec2(0.24, 0.21);
        lamps[2] = vec2(0.41, 0.13);
        lamps[3] = vec2(0.56, 0.20);
        lamps[4] = vec2(0.70, 0.15);
        lamps[5] = vec2(0.84, 0.23);
        lamps[6] = vec2(0.93, 0.12);

        for (int i = 0; i < 7; i++) {
          float fi = float(i);
          float r = 0.032 + 0.018 * hash11(fi * 4.3 + 1.2);
          float b = softBokeh(uv, lamps[i], r);
          float halo = softBokeh(uv, lamps[i], r * 2.8) * 0.24;
          float flicker = 0.92 + 0.08 * sin(uTime * (2.2 + fi * 0.7) + fi * 3.1);
          vec3 lampCol = (i == 1 || i == 5)
            ? vec3(0.55, 0.78, 1.15) * 0.55  // cool distant moonlight/gas reflection
            : vec3(1.25, 0.76, 0.28);        // warm Victorian amber streetlamp bokeh!
          col += lampCol * (b * 0.65 + halo) * flicker;
        }

        // 4. Animated Diagonal Falling Rain Streaks outside the glass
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
            float streakY = smoothstep(0.05, 0.55, fr.y) * smoothstep(0.98, 0.55, fr.y);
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
          float bead = smoothstep(0.16, 0.06, dist);
          // Warm specular catchlight rim on each water bead from the parlor & streetlamps!
          float glint = smoothstep(0.09, 0.02, length(delta - vec2(-0.04, 0.05)));
          col += vec3(0.22, 0.28, 0.36) * bead * 0.35 + vec3(0.95, 0.80, 0.52) * glint * 0.42;
        }

        // Subtle dark corner vignette inside the recessed bay window frame for architectural depth
        float frameEdge = smoothstep(0.0, 0.06, wx) * smoothstep(1.0, 0.94, wx)
                        * smoothstep(0.0, 0.08, wy) * smoothstep(1.0, 0.92, wy);
        col *= 0.62 + 0.38 * frameEdge;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
    depthWrite: true,
    depthTest: true,
  });
}
