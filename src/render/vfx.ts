import * as THREE from 'three';
import { ChalkPuff } from './chalk-puff.ts';
import { BUMPER_RADIUS, FELT_Y, MAGNET_RANGE, POCKETS } from '../sim/constants.ts';
import type { BallState, BumperPin, Vec2 } from '../sim/billiards-sim.ts';
import { RELIC_BY_ID, type RelicId } from '../sim/relics.ts';
import { applyParlorBounceToObject, patchParlorBounceMaterial } from './parlor-bounce.ts';
import { createDisposeTracker, disposeGeometry, disposeObject3D, type DisposeTracker } from './lifecycle.ts';

interface BurstParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  vrx: number;
  vry: number;
  age: number;
  maxAge: number;
  gravity: number;
  scale0: number;
}

interface ExpandingRing {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  age: number;
  maxAge: number;
  maxRadius: number;
}

/** Delicate etched cobalt-gold dashed magnetic compass field shader (felt weave remains 100% readable underneath!). */
function createMagnetFieldMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSeed;
      varying vec2 vUv;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0 || r < 0.10) discard;

        float ang = atan(p.y, p.x);

        // 1. Hairline etched dashed outer compass ring (cobalt-gold filigree)
        float outerRing = exp(-pow((r - 0.94) / 0.022, 2.0));
        float dashes = smoothstep(0.05, 0.30, sin(ang * 24.0 + uTime * 0.65 + uSeed));
        float outerAlpha = outerRing * (0.28 + 0.72 * dashes) * 0.44;

        // 2. Two ultra-fine concentric inward-pulling magnetic wave ripples
        float wave1R = fract(1.0 - (uTime * 0.36 + uSeed * 0.37));
        float wave2R = fract(1.0 - (uTime * 0.36 + uSeed * 0.37 + 0.5));
        float w1 = exp(-pow((r - (0.14 + wave1R * 0.78)) / 0.018, 2.0)) * sin(wave1R * 3.14159) * 0.24;
        float w2 = exp(-pow((r - (0.14 + wave2R * 0.78)) / 0.018, 2.0)) * sin(wave2R * 3.14159) * 0.20;

        // 3. Tiny engraved inner reticle ring hugging the Magnet Ball
        float innerRing = exp(-pow((r - 0.18) / 0.018, 2.0)) * 0.28;

        // 4. Feather-soft translucent field shimmer (never obscures emerald wool weave!)
        float fieldVeil = smoothstep(0.96, 0.20, r) * 0.045;

        float alpha = clamp(outerAlpha + w1 + w2 + innerRing + fieldVeil, 0.0, 0.40);
        vec3 cobalt = vec3(0.42, 0.78, 1.15);
        vec3 brass = vec3(0.95, 0.80, 0.44);
        // Subtle warm brass-gold accents on the dashed compass ticks, cool cobalt on inward waves
        vec3 col = mix(cobalt, brass, outerRing * dashes * 0.45);

        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/** Delicate engraved brass-gold pocket filigree halo (highlights inner rim richly without over-blooming wood/brass!). */
function createGoldenPocketMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0 || r < 0.48) discard;

        float ang = atan(p.y, p.x);
        // Razor-crisp gilded lip ring hugging the brass pocket throat
        float mainRim = exp(-pow((r - 0.68) / 0.065, 2.0));
        float outerFiligree = exp(-pow((r - 0.88) / 0.032, 2.0))
                            * (0.35 + 0.65 * smoothstep(0.1, 0.45, sin(ang * 16.0 - uTime * 1.4)));
        float shimmer = 0.85 + 0.15 * sin(ang * 6.0 + uTime * 2.6);

        float alpha = clamp((mainRim * 0.76 + outerFiligree * 0.42) * shimmer, 0.0, 0.82);
        // Calibrated antique-gold radiance (luminous without washing out into white bloom flare!)
        vec3 col = mix(vec3(1.18, 0.84, 0.24), vec3(1.48, 1.18, 0.56), mainRim * 0.55);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/** Delicate clockwork brass compass halo beneath the turned Brass Bumper Pin. */
function createBumperHaloMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPulse: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uPulse;
      varying vec2 vUv;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0 || r < 0.42) discard;

        float ang = atan(p.y, p.x);
        float ticks = smoothstep(0.1, 0.4, sin(ang * 18.0 + uTime * 0.8));
        float ring1 = exp(-pow((r - 0.86) / 0.038, 2.0)) * (0.42 + 0.58 * ticks);
        float ring2 = exp(-pow((r - 0.62) / 0.045, 2.0));
        float alpha = clamp((ring1 * 0.42 + ring2 * 0.30) * (1.0 + uPulse * 1.25), 0.0, 0.85);
        vec3 col = mix(vec3(1.15, 0.84, 0.30), vec3(1.55, 1.26, 0.62), uPulse);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/** Fine etched expanding shockwave ripple (replaces thick opaque ring geometry!). */
function createShockwaveMaterial(color: THREE.Color): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: color },
      uProgress: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uProgress;
      varying vec2 vUv;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;

        float ang = atan(p.y, p.x);
        // Razor-crisp primary thin shockwave + subtle trailing secondary echo!
        float lead = exp(-pow((r - 0.92) / 0.038, 2.0));
        float echo = exp(-pow((r - 0.74) / 0.032, 2.0)) * (0.45 + 0.55 * sin(ang * 20.0));
        float fade = (1.0 - uProgress) * (1.0 - uProgress * 0.35);
        float alpha = clamp((lead * 0.78 + echo * 0.32) * fade, 0.0, 0.82);
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/**
 * Parlor Atmospheric & Roguelike Table VFX:
 *  - Floating warm lamplight dust motes inside the 3 emerald pendant cones (auto-faded to 0 in Overhead View!)
 *  - Delicate etched cobalt-gold magnetic field shader rings beneath Magnet Balls
 *  - Delicate etched antique-gold pocket filigree halo & brass bumper compass halo
 *  - 3D Crystal Shatter bursts, crisp thin golden shockwave ripples & blue chalk strike puffs
 *  - Emerald Velvet Draw Trail chalk ribbon & miniature 3D Brass Relic Tokens on the front rail!
 */
export class ParlorVfxSystem {
  readonly group = new THREE.Group();

  private readonly dustPoints: THREE.Points;
  private readonly dustMat: THREE.PointsMaterial;
  private readonly dustSeeds: Float32Array;
  private dustFade: number = 1.0;

  private readonly particles: BurstParticle[] = [];
  private readonly rings: ExpandingRing[] = [];

  private readonly goldenHalo: THREE.Mesh;
  private readonly goldenHaloMat: THREE.ShaderMaterial;
  private readonly goldenBeacon: THREE.PointLight;
  // A small warm-green secondary lobe where the pocket beacon meets the cloth.
  private readonly reflectedBeacon = new THREE.PointLight(0xc8dc75, 0, 0.32, 2);
  private readonly bumperGroup: THREE.Group;
  private readonly bumperHaloMat: THREE.ShaderMaterial;
  private readonly magnetPool: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial }[] = [];
  private readonly drawTrailMesh: THREE.Line;
  private readonly relicTrayGroup = new THREE.Group();
  private renderedRelicKey: string = '';

  private readonly shardGeo = new THREE.OctahedronGeometry(0.011, 0);
  private readonly puffs = [new ChalkPuff()];
  private readonly unitQuadGeo = new THREE.PlaneGeometry(2.0, 2.0);

  constructor(relicTrayCenter: [number, number, number]) {
    this.unitQuadGeo.rotateX(-Math.PI / 2);
    this.group.add(this.puffs[0]);

    // 1. Floating Warm Parlor Dust Motes (soft bokeh sprite, tucked inside 3 lamp cones, faded to 0 in Overhead View!)
    const dustSpriteCanvas = document.createElement('canvas');
    dustSpriteCanvas.width = 64;
    dustSpriteCanvas.height = 64;
    const dctx = dustSpriteCanvas.getContext('2d')!;
    const dg = dctx.createRadialGradient(32, 32, 0, 32, 32, 30);
    dg.addColorStop(0.0, 'rgba(255, 240, 198, 1.0)');
    dg.addColorStop(0.35, 'rgba(255, 224, 150, 0.52)');
    dg.addColorStop(1.0, 'rgba(255, 210, 120, 0.0)');
    dctx.fillStyle = dg;
    dctx.fillRect(0, 0, 64, 64);
    const dustTex = new THREE.CanvasTexture(dustSpriteCanvas);

    const count = 64;
    const pos = new Float32Array(count * 3);
    this.dustSeeds = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const lampIdx = i % 3;
      const lampX = (lampIdx - 1) * 0.68;
      const r = Math.sqrt(Math.random()) * 0.48;
      const th = Math.random() * Math.PI * 2;
      pos[i * 3 + 0] = lampX + Math.cos(th) * r;
      pos[i * 3 + 1] = FELT_Y + 0.24 + Math.random() * 0.78;
      pos[i * 3 + 2] = Math.sin(th) * r * 0.65;
      this.dustSeeds[i * 3 + 0] = Math.random() * 100;
      this.dustSeeds[i * 3 + 1] = 0.22 + Math.random() * 0.45;
      this.dustSeeds[i * 3 + 2] = 0.012 + Math.random() * 0.024;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dustMat = new THREE.PointsMaterial({
      map: dustTex,
      color: 0xffe4aa,
      size: 0.024,
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.dustPoints = new THREE.Points(dustGeo, this.dustMat);
    this.group.add(this.dustPoints);

    // 2. Refined Gilded Pocket Filigree Rim & Localized Warm Glow (zero over-blooming of table corner!)
    this.goldenHaloMat = createGoldenPocketMaterial();
    this.goldenHalo = new THREE.Mesh(this.unitQuadGeo, this.goldenHaloMat);
    this.goldenHalo.scale.setScalar(0.112);
    this.goldenHalo.visible = false;
    this.group.add(this.goldenHalo);

    this.goldenBeacon = new THREE.PointLight(0xffcc58, 0, 0.52, 2.0);
    this.group.add(this.goldenBeacon, this.reflectedBeacon);

    // 3. Resonant Turned-Brass Bumper Pin + Delicate Clockwork Brass Compass Halo
    this.bumperGroup = new THREE.Group();
    const matBrass = new THREE.MeshStandardMaterial({
      color: 0xe3b84f,
      metalness: 0.94,
      roughness: 0.20,
      envMapIntensity: 1.55,
    });
    const matRubber = new THREE.MeshStandardMaterial({
      color: 0x7b1d26,
      roughness: 0.48,
      metalness: 0.05,
    });
    const baseMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(BUMPER_RADIUS * 0.96, BUMPER_RADIUS * 1.02, 0.018, 28),
      matBrass,
    );
    baseMesh.position.y = 0.009;
    baseMesh.castShadow = true;
    this.bumperGroup.add(baseMesh);

    const rubberRing = new THREE.Mesh(
      new THREE.CylinderGeometry(BUMPER_RADIUS, BUMPER_RADIUS, 0.022, 28),
      matRubber,
    );
    rubberRing.position.y = 0.028;
    rubberRing.castShadow = true;
    this.bumperGroup.add(rubberRing);

    const capDome = new THREE.Mesh(
      new THREE.SphereGeometry(BUMPER_RADIUS * 0.88, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.52),
      matBrass,
    );
    capDome.position.y = 0.037;
    capDome.castShadow = true;
    this.bumperGroup.add(capDome);

    this.bumperHaloMat = createBumperHaloMaterial();
    const bumperAura = new THREE.Mesh(this.unitQuadGeo, this.bumperHaloMat);
    bumperAura.position.y = 0.0025;
    bumperAura.scale.setScalar(BUMPER_RADIUS * 1.85);
    this.bumperGroup.add(bumperAura);

    applyParlorBounceToObject(this.bumperGroup);
    this.bumperGroup.visible = false;
    this.group.add(this.bumperGroup);

    // 4. Delicate Etched Cobalt-Gold Magnetic Field Shader Pool (up to 6 Magnet Balls)
    for (let i = 0; i < 6; i++) {
      const mMat = createMagnetFieldMaterial();
      mMat.uniforms.uSeed.value = i * 1.73;
      const mesh = new THREE.Mesh(this.unitQuadGeo, mMat);
      mesh.scale.setScalar(MAGNET_RANGE);
      mesh.visible = false;
      this.group.add(mesh);
      this.magnetPool.push({ mesh, mat: mMat });
    }

    // 5. Velvet Draw Trail luminous emerald chalk ribbon
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(60 * 3), 3));
    const trailMat = new THREE.LineBasicMaterial({
      color: new THREE.Color(0.45, 1.9, 1.2),
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
    this.drawTrailMesh = new THREE.Line(trailGeo, trailMat);
    this.drawTrailMesh.visible = false;
    this.drawTrailMesh.frustumCulled = false;
    this.group.add(this.drawTrailMesh);

    // 6. Miniature 3D Brass Relic Tokens resting on the front mahogany table rail tray
    this.relicTrayGroup.position.set(relicTrayCenter[0], relicTrayCenter[1], relicTrayCenter[2]);
    this.group.add(this.relicTrayGroup);
  }

  spawnChalkPuff(x: number, z: number): void {
    let puff = this.puffs.find(item => !item.visible);
    if (!puff) {
      // A rapid practice retry can overlap the previous puff.
      puff = new ChalkPuff();
      this.puffs.push(puff);
      this.group.add(puff);
    }
    puff.emit(x, z);
  }

  spawnGlassShatter(x: number, z: number): void {
    this.spawnRing(x, z, 0.36, new THREE.Color(0.75, 1.75, 2.2), 0.56);
    for (let i = 0; i < 20; i++) {
      const mat = patchParlorBounceMaterial(
        new THREE.MeshPhysicalMaterial({
          color: 0xc8f6ff,
          emissive: 0x45ccff,
          emissiveIntensity: 1.45,
          roughness: 0.05,
          clearcoat: 1.0,
          transparent: true,
          opacity: 0.95,
        }),
      );
      const m = new THREE.Mesh(this.shardGeo, mat);
      m.position.set(x, FELT_Y + 0.03, z);
      this.group.add(m);
      const ang = Math.random() * Math.PI * 2;
      const spd = 0.55 + Math.random() * 1.45;
      this.particles.push({
        mesh: m,
        vx: Math.cos(ang) * spd,
        vy: 0.75 + Math.random() * 1.15,
        vz: Math.sin(ang) * spd,
        vrx: (Math.random() - 0.5) * 14,
        vry: (Math.random() - 0.5) * 14,
        age: 0,
        maxAge: 0.75 + Math.random() * 0.35,
        gravity: 3.4,
        scale0: 0.55 + Math.random() * 0.95,
      });
    }
  }

  spawnShockwave(x: number, z: number, colorHex = 0xf2c252, maxR = 0.44): void {
    const col = new THREE.Color(colorHex).multiplyScalar(1.45);
    this.spawnRing(x, z, maxR, col, 0.52);
  }

  spawnPocketBurst(x: number, z: number, isGolden: boolean): void {
    const col = isGolden ? new THREE.Color(1.65, 1.25, 0.35) : new THREE.Color(1.1, 1.5, 1.0);
    this.spawnRing(x, z, isGolden ? 0.24 : 0.16, col, isGolden ? 0.62 : 0.38);
  }

  private spawnRing(x: number, z: number, maxRadius: number, color: THREE.Color, maxAge: number): void {
    const mat = createShockwaveMaterial(color);
    const mesh = new THREE.Mesh(this.unitQuadGeo, mat);
    mesh.position.set(x, FELT_Y + 0.0038, z);
    mesh.scale.setScalar(0.03);
    this.group.add(mesh);
    this.rings.push({ mesh, mat, age: 0, maxAge, maxRadius });
  }

  syncRelicTokens(relics: readonly RelicId[]): void {
    const key = relics.join(',');
    if (key === this.renderedRelicKey) return;
    this.renderedRelicKey = key;

    while (this.relicTrayGroup.children.length > 0) {
      this.relicTrayGroup.remove(this.relicTrayGroup.children[0]);
    }

    const spacing = 0.088;
    const startX = -((relics.length - 1) * spacing) * 0.5;
    const matBrass = patchParlorBounceMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xe6bc54,
        metalness: 0.92,
        roughness: 0.24,
        envMapIntensity: 1.35,
      }),
    );

    relics.forEach((id, i) => {
      const def = RELIC_BY_ID[id];
      const accentMat = patchParlorBounceMaterial(
        new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(def.accent),
          emissive: new THREE.Color(def.accent),
          emissiveIntensity: 0.25,
          roughness: 0.18,
          metalness: 0.4,
          clearcoat: 0.9,
        }),
      );

      const token = new THREE.Group();
      token.position.set(startX + i * spacing, 0.0, 0.0);

      const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.025, 0.008, 18), matBrass);
      plinth.position.y = 0.004;
      token.add(plinth);

      let emblem: THREE.Mesh;
      if (def.shape === 'chalk') {
        emblem = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.024, 0.024), accentMat);
        emblem.position.y = 0.020;
      } else if (def.shape === 'prism') {
        emblem = new THREE.Mesh(new THREE.OctahedronGeometry(0.017, 0), accentMat);
        emblem.position.y = 0.024;
      } else if (def.shape === 'ring') {
        emblem = new THREE.Mesh(new THREE.TorusGeometry(0.014, 0.005, 10, 20), accentMat);
        emblem.position.y = 0.022;
      } else if (def.shape === 'pin') {
        emblem = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.015, 0.026, 16), matBrass);
        emblem.position.y = 0.020;
      } else {
        emblem = new THREE.Mesh(new THREE.SphereGeometry(0.015, 14, 12), accentMat);
        emblem.position.y = 0.022;
      }
      token.add(emblem);
      this.relicTrayGroup.add(token);
    });
  }

  update(
    dt: number,
    time: number,
    balls: readonly BallState[],
    bumper: BumperPin | null,
    goldenPocketId: string | null,
    drawTrail: readonly Vec2[],
    isOverhead: boolean = false,
  ): void {
    // 1. Drift floating parlor dust motes gently & fade cleanly to 0 in Overhead Tactical View!
    const targetDustFade = isOverhead ? 0.0 : 1.0;
    this.dustFade += (targetDustFade - this.dustFade) * Math.min(1, dt * 10.0);
    this.dustMat.opacity = 0.27 * this.dustFade;
    this.dustPoints.visible = this.dustFade > 0.01;

    if (this.dustPoints.visible) {
      const posAttr = this.dustPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < posAttr.count; i++) {
        const seed = this.dustSeeds[i * 3 + 0];
        const spd = this.dustSeeds[i * 3 + 1];
        const amp = this.dustSeeds[i * 3 + 2];
        const x = posAttr.getX(i) + Math.sin(time * spd + seed) * amp * dt;
        const y = posAttr.getY(i) + Math.cos(time * spd * 0.7 + seed) * amp * 0.4 * dt;
        const z = posAttr.getZ(i) + Math.cos(time * spd * 0.9 + seed * 1.3) * amp * dt;
        posAttr.setXYZ(i, x, y, z);
      }
      posAttr.needsUpdate = true;
    }

    // 2. Refined Gilded Pocket Rim Halo & Localized Warm Pocket Glow
    if (goldenPocketId) {
      const p = POCKETS.find((pk) => pk.id === goldenPocketId);
      if (p) {
        this.goldenHalo.visible = true;
        this.goldenHalo.position.set(p.x, FELT_Y + 0.0036, p.z);
        this.goldenHaloMat.uniforms.uTime.value = time;
        this.goldenBeacon.position.set(p.x, FELT_Y + 0.09, p.z);
        this.goldenBeacon.intensity = 0.105 + Math.sin(time * 3.8) * 0.026;
        this.reflectedBeacon.position.set(p.x * 0.935, FELT_Y + 0.014, p.z * 0.84);
        this.reflectedBeacon.intensity = this.goldenBeacon.intensity * 0.048;
      }
    } else {
      this.goldenHalo.visible = false;
      this.goldenBeacon.intensity = this.reflectedBeacon.intensity = 0;
    }

    // 3. Central Brass Bumper Pin + Delicate Clockwork Halo
    if (bumper) {
      this.bumperGroup.visible = true;
      this.bumperGroup.position.set(bumper.x, FELT_Y, bumper.z);
      const scalePop = 1.0 + bumper.pulse * 0.12;
      this.bumperGroup.scale.set(scalePop, 1.0 + bumper.pulse * 0.06, scalePop);
      this.bumperHaloMat.uniforms.uTime.value = time;
      this.bumperHaloMat.uniforms.uPulse.value = bumper.pulse;
    } else {
      this.bumperGroup.visible = false;
    }

    // 4. Delicate Etched Cobalt-Gold Magnetic Field Shaders beneath Magnet Balls
    let mIdx = 0;
    for (const b of balls) {
      if (b.kind === 'magnet' && !b.potted && !b.shattered && mIdx < this.magnetPool.length) {
        const entry = this.magnetPool[mIdx++];
        entry.mesh.visible = true;
        entry.mesh.position.set(b.x, FELT_Y + 0.0026, b.z);
        entry.mat.uniforms.uTime.value = time;
      }
    }
    for (; mIdx < this.magnetPool.length; mIdx++) {
      this.magnetPool[mIdx].mesh.visible = false;
    }

    // 5. Velvet Draw Trail Ribbon
    if (drawTrail.length >= 2) {
      const count = Math.min(60, drawTrail.length);
      const arr = (this.drawTrailMesh.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
      for (let i = 0; i < count; i++) {
        arr[i * 3 + 0] = drawTrail[i].x;
        arr[i * 3 + 1] = FELT_Y + 0.0035;
        arr[i * 3 + 2] = drawTrail[i].z;
      }
      this.drawTrailMesh.geometry.getAttribute('position').needsUpdate = true;
      this.drawTrailMesh.geometry.setDrawRange(0, count);
      this.drawTrailMesh.visible = true;
    } else {
      this.drawTrailMesh.visible = false;
    }

    // 6. Active burst particles
    for (const puff of this.puffs) puff.update(dt);
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.maxAge) {
        this.group.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.particles.splice(i, 1);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y = Math.max(FELT_Y + 0.006, p.mesh.position.y + p.vy * dt);
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += p.vrx * dt;
      p.mesh.rotation.y += p.vry * dt;
      const t = p.age / p.maxAge;
      p.mesh.scale.setScalar(p.scale0 * (1 - t * 0.65));
      (p.mesh.material as THREE.Material & { opacity: number }).opacity = (1 - t) * 0.9;
    }

    // 7. Expanding thin etched shockwave ripples
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.age += dt;
      if (r.age >= r.maxAge) {
        this.group.remove(r.mesh);
        r.mat.dispose();
        this.rings.splice(i, 1);
        continue;
      }
      const t = r.age / r.maxAge;
      const ease = 1 - Math.pow(1 - t, 3);
      r.mesh.scale.setScalar(0.03 + r.maxRadius * ease);
      r.mat.uniforms.uProgress.value = t;
    }
  }

  dispose(seen = createDisposeTracker()): void {
    disposeObject3D(this.group, seen);
    disposeGeometry(this.shardGeo, seen);
    disposeGeometry(this.unitQuadGeo, seen);
    this.particles.length = 0;
    this.rings.length = 0;
    this.puffs.length = 0;
    this.magnetPool.length = 0;
    this.relicTrayGroup.clear();
    this.group.clear();
    this.renderedRelicKey = '';
  }
}
