import * as THREE from 'three';
import { REMIX } from '../remix.config.ts';
import type { BallKind } from '../sim/billiards-sim.ts';
import { patchParlorBounceMaterial } from './parlor-bounce.ts';
import { applyFinish, type Finishes } from './surfaces.ts';
import { disposeMaterial, disposeTexture, type DisposeTracker } from './lifecycle.ts';

const IVORY = REMIX.balls.ivory;

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

/** Draw vector marks in 2:1 longitude/latitude coordinates at a full 1K per axis.
 * Phones take 512 rows, the same pixel density as along the equator. */
function sphereCanvas(phone: boolean): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const [c, ctx] = createCanvas(1024, phone ? 512 : 1024);
  ctx.scale(2, phone ? 2 : 4);
  return [c, ctx];
}

function finalizeTexture(canvas: HTMLCanvasElement, isSrgb = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function drawNumberBadge(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  numText: string,
  ringColor = '#1c1814',
  bg = IVORY,
  textColor = '#141210',
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = ringColor;
  ctx.stroke();

  ctx.fillStyle = textColor;
  // The installed serif font may have no symbol coverage. Trace these
  // emblems so their shape stays identical on desktop and mobile.
  if (numText === '★') {
    ctx.beginPath();
    for (let i = 0; i < 10; ++i) {
      const angle = Math.PI * (i / 5 - 0.5);
      const radius = r * (i % 2 ? 0.31 : 0.73);
      ctx.lineTo(cx + radius * Math.cos(angle), cy + radius * Math.sin(angle));
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    return;
  }
  if (numText === '⊕') {
    ctx.strokeStyle = textColor;
    ctx.lineWidth = r * 0.12;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.57, 0, Math.PI * 2);
    ctx.moveTo(cx - r * 0.57, cy);
    ctx.lineTo(cx + r * 0.57, cy);
    ctx.moveTo(cx, cy - r * 0.57);
    ctx.lineTo(cx, cy + r * 0.57);
    ctx.stroke();
    ctx.restore();
    return;
  }
  ctx.font = `800 ${Math.round(r * 1.38)}px Georgia, "Times New Roman", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(numText, cx, cy + 1.5, r * 1.6);
  if (numText === '6' || numText === '9') ctx.fillRect(cx - r * 0.28, cy + r * 0.57, r * 0.56, r * 0.05);
  ctx.restore();
}

function buildCueTexture(phone: boolean): THREE.CanvasTexture {
  const [c, ctx] = sphereCanvas(phone);
  ctx.fillStyle = IVORY;
  ctx.fillRect(0, 0, 512, 256);

  // 6 Classic Pro-Cup Crimson Dots (4 around equator + 2 near poles so English spin visibly rotates!)
  ctx.fillStyle = REMIX.balls.cueDots;
  for (const x of [64, 192, 320, 448]) {
    ctx.beginPath();
    ctx.arc(x, 128, 12, 0, Math.PI * 2);
    ctx.fill();
  }
  // All longitudes meet at the poles. Full-width strips make the last two
  // dots round and opposite each other as the sphere rolls.
  ctx.fillRect(0, 0, 512, 12);
  ctx.fillRect(0, 244, 512, 12);
  return finalizeTexture(c, true);
}

/** One 1K paint atlas for every numbered ball. At 512 a badge still has more pixels than
 * the largest one a phone shows. */
function buildNumbers(phone: boolean): THREE.CanvasTexture {
  const size = phone ? 512 : 1024;
  const [c, ctx] = createCanvas(size, size);
  if (phone) ctx.scale(0.5, 0.5);
  ctx.fillStyle = IVORY;
  ctx.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 15; ++i) {
    drawNumberBadge(ctx, (i % 4 + 0.5) * 256, (Math.floor(i / 4) + 0.5) * 256, 94, String(i + 1));
  }
  return finalizeTexture(c);
}

function paintNumbers(mat: THREE.MeshPhysicalMaterial, numbers: THREE.Texture) {
  // The paint atlas owns UV0. Stripes and numbers must not depend on which
  // clearcoat finish is available in a particular room model.
  mat.map = numbers;
  mat.customProgramCacheKey = () => 'instanced-resin';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.ivory = { value: new THREE.Color(IVORY) };
    shader.vertexShader = `
      attribute vec4 instancePaint;
      flat varying vec4 vPaint;
    ` + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vPaint = instancePaint;
    `);
    shader.fragmentShader = `
      uniform vec3 ivory;
      flat varying vec4 vPaint;
    ` + shader.fragmentShader.replace('#include <map_fragment>', `
      #ifdef USE_MAP
        // Two labels with opposite meridians, facing out through the clear coat.
        vec2 p = vec2(fract(vMapUv.x * 2.), vMapUv.y) - 0.5;
        float edge = clamp(max(fwidth(vMapUv.x), 0.5 * fwidth(vMapUv.y)), 0.0005, 0.04);
        float lat = abs(p.y);
        float id = abs(vPaint.w) - 1.;
        vec2 labelCell = vec2(mod(id, 4.), 3. - floor(id * 0.25));
        float stripe = step(vPaint.w, 0.);
        vec3 paint = mix(vPaint.rgb, ivory, stripe * smoothstep(0.22 - edge, 0.22 + edge, lat));
        float piping = 1. - smoothstep(0.0, edge + 0.006, abs(lat - 0.22));
        paint = mix(paint, vec3(0.78, 0.53, 0.14), piping * stripe * 0.55);
        vec2 tile = clamp(p * 3. + 0.5, 0.05, 0.95);
        vec3 badge = texture2D(map, (labelCell + tile) * 0.25).rgb;
        diffuseColor.rgb = mix(badge, paint, smoothstep(0.13-edge, 0.13+edge, length(p)));
      #endif
    `);
  };
}

function buildIron8Texture(phone: boolean): THREE.CanvasTexture {
  const [c, ctx] = sphereCanvas(phone);
  ctx.fillStyle = '#25282e';
  ctx.fillRect(0, 0, 512, 256);

  // Forged hammered cast-iron grain speckles
  // Coprime rotations avoid the diagonal rows of a fixed pixel stride.
  for (let i = 0; i < 4200; i++) {
    const x = (i * 166.6127) % 512;
    const y = (i * 119.7971) % 256;
    const v = 26 + ((i * 29) % 34);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    ctx.fillRect(x, y, 0.85, 0.85);
  }

  // Riveted brass equatorial band
  ctx.fillStyle = '#8b6830';
  ctx.fillRect(0, 116, 512, 24);
  ctx.fillStyle = '#d4aa58';
  for (let x = 16; x < 512; x += 32) {
    ctx.beginPath();
    ctx.arc(x, 128, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  drawNumberBadge(ctx, 128, 128, 36, '8', '#d4aa58', '#17191d', '#f0cf7b');
  drawNumberBadge(ctx, 384, 128, 36, '8', '#d4aa58', '#17191d', '#f0cf7b');
  return finalizeTexture(c, true);
}

function buildGoldBullionTexture(phone: boolean): THREE.CanvasTexture {
  const [c, ctx] = sphereCanvas(phone);
  ctx.fillStyle = '#f9c95b';
  ctx.fillRect(0, 0, 512, 256);

  // Twin engraved borders. Let the light field supply all of the glints.
  ctx.fillStyle = '#ad7019';
  for (const y of [82, 174]) {
    ctx.fillRect(0, y - 3, 512, 1.2);
    ctx.fillRect(0, y + 2, 512, 1.2);
    for (let x = 4; x < 512; x += 8) {
      ctx.beginPath();
      ctx.arc(x, y, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawNumberBadge(ctx, 128, 128, 34, '★', '#7c4c0b', '#f7d265', '#4f2c04');
  drawNumberBadge(ctx, 384, 128, 34, '★', '#7c4c0b', '#f7d265', '#4f2c04');
  return finalizeTexture(c, true);
}

function buildMagnetTexture(phone: boolean): THREE.CanvasTexture {
  const [c, ctx] = sphereCanvas(phone);
  // Deep anodized cobalt + warm brushed copper poles
  ctx.fillStyle = '#1b3564';
  ctx.fillRect(0, 0, 512, 256);

  // Copper coil bands
  ctx.fillStyle = '#c46f3b';
  ctx.fillRect(0, 54, 512, 26);
  ctx.fillRect(0, 176, 512, 26);
  ctx.fillStyle = '#8b4125';
  for (let y = 0; y <= 24; y += 4) {
    ctx.fillRect(0, y + 54, 512, 1);
    ctx.fillRect(0, y + 177, 512, 1);
  }

  // Luminous cyan equator seam
  ctx.fillStyle = '#7cd8ff';
  ctx.fillRect(0, 122, 512, 12);

  drawNumberBadge(ctx, 128, 128, 30, '⊕', '#7cd8ff', '#102244', '#b4eeff');
  drawNumberBadge(ctx, 384, 128, 30, '⊕', '#7cd8ff', '#102244', '#b4eeff');
  return finalizeTexture(c, true);
}

function buildObsidianTextures(phone: boolean): { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture } {
  const [c, ctx] = sphereCanvas(phone);
  const [ec, ectx] = sphereCanvas(phone);

  ctx.fillStyle = '#141116';
  ctx.fillRect(0, 0, 512, 256);
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, 512, 256);

  // Glowing molten amber volcanic cracks across the obsidian surface
  const drawCracks = (target: CanvasRenderingContext2D, color: string, lw: number) => {
    target.strokeStyle = color;
    target.lineWidth = lw;
    target.lineCap = 'round';
    const paths = [
      [[20, 70], [95, 112], [155, 92], [230, 145], [310, 118], [410, 165], [492, 120]],
      [[95, 112], [118, 175], [175, 205]],
      [[230, 145], [260, 72], [320, 48]],
      [[350, 140], [390, 95], [445, 76]],
    ];
    for (const p of paths) {
      target.beginPath();
      target.moveTo(p[0][0], p[0][1]);
      for (let i = 1; i < p.length; i++) target.lineTo(p[i][0], p[i][1]);
      target.stroke();
    }
  };

  drawCracks(ctx, '#ff7714', 4.5);
  drawCracks(ectx, '#ff5900', 7.0);
  drawCracks(ectx, '#ffce54', 2.4);

  return { map: finalizeTexture(c, true), emissiveMap: finalizeTexture(ec, true) };
}

export class BallMaterialLibrary {
  private readonly cache = new Map<string, THREE.Material>();
  private readonly phone: boolean;
  private readonly numbers: THREE.CanvasTexture;
  private readonly ownTextures = new Set<THREE.Texture>();
  private finishes: Finishes = { anisotropy: 1 };

  constructor(phone = false) {
    this.phone = phone;
    this.numbers = buildNumbers(phone);
    this.ownTextures.add(this.numbers);
  }

  setFinishes(finishes: Finishes): void {
    this.finishes = finishes;
    this.numbers.anisotropy = finishes.anisotropy;
  }

  getMaterial(kind: BallKind): THREE.Material {
    const key = kind === 'solid' || kind === 'stripe' ? 'numbered' : kind;
    const hit = this.cache.get(key);
    if (hit) return hit;

    let mat: THREE.MeshPhysicalMaterial;
    if (kind === 'cue' || kind === 'solid' || kind === 'stripe') {
      mat = new THREE.MeshPhysicalMaterial({
        map: kind === 'cue' ? buildCueTexture(this.phone) : null,
        roughness: 0.14,
        metalness: 0.0,
        clearcoat: 0.86,
        clearcoatRoughness: 0.091,
        envMapIntensity: 1.75,
      });
      if (kind !== 'cue') paintNumbers(mat, this.numbers);
    } else if (kind === 'iron8') {
      mat = new THREE.MeshPhysicalMaterial({
        map: buildIron8Texture(this.phone),
        roughness: 0.55,
        metalness: 0.84,
        clearcoat: 0.25,
        clearcoatRoughness: 0.28,
        envMapIntensity: 1.3,
      });
    } else if (kind === 'gold') {
      mat = new THREE.MeshPhysicalMaterial({
        map: buildGoldBullionTexture(this.phone),
        roughness: 0.21,
        metalness: 0.94,
        clearcoat: 0.65,
        clearcoatRoughness: 0.06,
        envMapIntensity: 1.7,
      });
    } else if (kind === 'glass') {
      mat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0xc8f4ff),
        emissive: new THREE.Color(0x288cb8),
        emissiveIntensity: 0.35,
        roughness: 0.098,
        metalness: 0.0,
        transparent: true,
        opacity: 0.62,
        clearcoat: 1.0,
        clearcoatRoughness: 0.02,
        ior: 1.52,
        reflectivity: 1.0,
        envMapIntensity: 2.2,
      });
    } else if (kind === 'magnet') {
      mat = new THREE.MeshPhysicalMaterial({
        map: buildMagnetTexture(this.phone),
        emissive: new THREE.Color(0x164488),
        emissiveIntensity: 0.28,
        roughness: 0.24,
        metalness: 0.68,
        clearcoat: 0.85,
        clearcoatRoughness: 0.05,
        envMapIntensity: 1.6,
      });
    } else if (kind === 'obsidian') {
      mat = new THREE.MeshPhysicalMaterial({
        ...buildObsidianTextures(this.phone),
        emissive: new THREE.Color(0xff7218),
        emissiveIntensity: 1.85,
        roughness: 0.20,
        metalness: 0.0,
        clearcoat: 0.9,
        clearcoatRoughness: 0.06,
        envMapIntensity: 1.35,
      });
    } else if (kind === 'phantom') {
      mat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0xdcf0ff),
        emissive: new THREE.Color(0x6db4f0),
        emissiveIntensity: 0.85,
        roughness: 0.04,
        metalness: 0.96,
        transparent: true,
        opacity: 0.84,
        clearcoat: 1.0,
        envMapIntensity: 2.0,
      });
    } else {
      // Crystal Shard
      mat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0xb6f4ff),
        emissive: new THREE.Color(0x4ed4ff),
        emissiveIntensity: 1.65,
        roughness: 0.05,
        metalness: 0.15,
        clearcoat: 1.0,
        envMapIntensity: 1.8,
      });
    }

    mat.name = 'Ball_' + key;
    for (const tex of [mat.map, mat.emissiveMap]) {
      if (tex) this.ownTextures.add(tex);
    }
    const metal = kind === 'iron8' || kind === 'magnet' || kind === 'gold';
    applyFinish(mat, metal ? this.finishes.brass : this.finishes.polish, kind === 'iron8' ? 0.65 : 0.23);
    mat.clearcoatRoughnessMap = mat.roughnessMap;
    for (const tex of [mat.map, mat.emissiveMap]) {
      if (tex) tex.anisotropy = this.finishes.anisotropy;
    }
    patchParlorBounceMaterial(mat);
    this.cache.set(key, mat);
    return mat;
  }

  /** Deep grounded contact AO shadow disc placed 0.5mm over the wool baize beneath each ball. */
  createContactShadowTexture(): THREE.CanvasTexture {
    const [c, ctx] = createCanvas(128, 128);
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 60);
    g.addColorStop(0.0, 'rgba(0, 4, 2, 0.90)');
    g.addColorStop(0.32, 'rgba(0, 6, 3, 0.72)');
    g.addColorStop(0.58, 'rgba(0, 8, 4, 0.34)');
    g.addColorStop(0.82, 'rgba(0, 8, 4, 0.08)');
    g.addColorStop(1.0, 'rgba(0, 8, 4, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    return finalizeTexture(c, true);
  }

  dispose(seen?: DisposeTracker): void {
    for (const tex of this.ownTextures) {
      if (seen) disposeTexture(tex, seen);
      else tex.dispose();
    }
    for (const mat of this.cache.values()) {
      if (seen) disposeMaterial(mat, seen);
      else mat.dispose();
    }
    this.ownTextures.clear();
    this.cache.clear();
  }
}
