import * as THREE from 'three';
import type { BallKind } from '../sim/billiards-sim.ts';
import { patchParlorBounceMaterial } from './parlor-bounce.ts';

const SOLID_COLORS: Record<number, string> = {
  1: '#e0a51d', // rich vintage mustard-gold
  2: '#1b4796', // deep parlor royal cobalt
  3: '#b82528', // crimson lacquer
  4: '#5c2473', // royal plum
  5: '#d45a1a', // burnt tangerine
  6: '#14663c', // deep racing emerald
  7: '#7a1f24', // oxblood burgundy
  8: '#1b1d22', // forged iron 8
  9: '#e0a51d',
  10: '#1b4796',
  11: '#b82528',
  12: '#5c2473',
  13: '#d45a1a',
  14: '#14663c',
  15: '#7a1f24',
};

const IVORY = '#f5edd6';

function createCanvas(w = 512, h = 256): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function finalizeTexture(canvas: HTMLCanvasElement, isSrgb = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 16;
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
  ctx.font = `700 ${Math.round(r * 1.28)}px Georgia, "Times New Roman", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(numText, cx, cy + 1.5);
  ctx.restore();
}

function buildCueTexture(): THREE.CanvasTexture {
  const [c, ctx] = createCanvas(512, 256);
  // Warm subtle phenolic ivory sheen
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#fbf5e6');
  grad.addColorStop(0.5, '#f4ead2');
  grad.addColorStop(1, '#eee1c3');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // 6 Classic Pro-Cup Crimson Dots (4 around equator + 2 near poles so English spin visibly rotates!)
  ctx.fillStyle = '#c4242b';
  for (const x of [64, 192, 320, 448]) {
    ctx.beginPath();
    ctx.arc(x, 128, 12, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.ellipse(256, 22, 42, 10, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(256, 234, 42, 10, 0, 0, Math.PI * 2);
  ctx.fill();
  return finalizeTexture(c, true);
}

function buildStandardBallTexture(num: number, isStripe: boolean): THREE.CanvasTexture {
  const [c, ctx] = createCanvas(512, 256);
  const color = SOLID_COLORS[num] ?? '#b82528';

  if (isStripe) {
    ctx.fillStyle = IVORY;
    ctx.fillRect(0, 0, 512, 256);
    // Wide equatorial band with thin gold pinstripe borders
    ctx.fillStyle = color;
    ctx.fillRect(0, 62, 512, 132);
    ctx.fillStyle = 'rgba(232, 196, 112, 0.55)';
    ctx.fillRect(0, 60, 512, 3);
    ctx.fillRect(0, 193, 512, 3);
  } else {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 512, 256);
    // Subtle vintage radial darkening near poles for rich phenolic depth
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, 'rgba(0,0,0,0.16)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.04)');
    grad.addColorStop(1, 'rgba(0,0,0,0.16)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);
  }

  // Two opposing crisp vintage number medallions
  drawNumberBadge(ctx, 128, 128, 34, String(num));
  drawNumberBadge(ctx, 384, 128, 34, String(num));
  return finalizeTexture(c, true);
}

function buildIron8Texture(): THREE.CanvasTexture {
  const [c, ctx] = createCanvas(512, 256);
  ctx.fillStyle = '#25282e';
  ctx.fillRect(0, 0, 512, 256);

  // Forged hammered cast-iron grain speckles
  for (let i = 0; i < 2400; i++) {
    const x = (i * 73) % 512;
    const y = (i * 139) % 256;
    const v = 26 + ((i * 29) % 34);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    ctx.fillRect(x, y, 3, 2);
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

function buildGoldBullionTexture(): THREE.CanvasTexture {
  const [c, ctx] = createCanvas(512, 256);
  const grad = ctx.createLinearGradient(0, 0, 512, 256);
  grad.addColorStop(0, '#e5b842');
  grad.addColorStop(0.5, '#ffe07d');
  grad.addColorStop(1, '#c89124');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // Subtle hammered gold filigree ring
  ctx.strokeStyle = 'rgba(130, 82, 12, 0.45)';
  ctx.lineWidth = 4;
  ctx.strokeRect(0, 82, 512, 92);

  drawNumberBadge(ctx, 128, 128, 34, '★', '#7c4c0b', '#f7d265', '#4f2c04');
  drawNumberBadge(ctx, 384, 128, 34, '★', '#7c4c0b', '#f7d265', '#4f2c04');
  return finalizeTexture(c, true);
}

function buildMagnetTexture(): THREE.CanvasTexture {
  const [c, ctx] = createCanvas(512, 256);
  // Deep anodized cobalt + warm brushed copper poles
  ctx.fillStyle = '#1b3564';
  ctx.fillRect(0, 0, 512, 256);

  // Copper coil bands
  ctx.fillStyle = '#c46f3b';
  ctx.fillRect(0, 54, 512, 26);
  ctx.fillRect(0, 176, 512, 26);

  // Luminous cyan equator seam
  ctx.fillStyle = '#7cd8ff';
  ctx.fillRect(0, 122, 512, 12);

  drawNumberBadge(ctx, 128, 128, 30, '⊕', '#7cd8ff', '#102244', '#b4eeff');
  drawNumberBadge(ctx, 384, 128, 30, '⊕', '#7cd8ff', '#102244', '#b4eeff');
  return finalizeTexture(c, true);
}

function buildObsidianTextures(): { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture } {
  const [c, ctx] = createCanvas(512, 256);
  const [ec, ectx] = createCanvas(512, 256);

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
  private readonly obsidianPair: { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture };

  constructor() {
    this.obsidianPair = buildObsidianTextures();
  }

  getMaterial(kind: BallKind, num: number): THREE.Material {
    const key = kind === 'solid' || kind === 'stripe' ? `${kind}_${num}` : kind;
    const hit = this.cache.get(key);
    if (hit) return hit;

    let mat: THREE.MeshPhysicalMaterial;
    if (kind === 'cue') {
      mat = new THREE.MeshPhysicalMaterial({
        map: buildCueTexture(),
        roughness: 0.055,
        metalness: 0.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.02,
        envMapIntensity: 1.75,
      });
    } else if (kind === 'solid' || kind === 'stripe') {
      mat = new THREE.MeshPhysicalMaterial({
        map: buildStandardBallTexture(num, kind === 'stripe'),
        roughness: 0.055,
        metalness: 0.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.02,
        envMapIntensity: 1.75,
      });
    } else if (kind === 'iron8') {
      mat = new THREE.MeshPhysicalMaterial({
        map: buildIron8Texture(),
        roughness: 0.44,
        metalness: 0.84,
        clearcoat: 0.25,
        clearcoatRoughness: 0.28,
        envMapIntensity: 1.3,
      });
    } else if (kind === 'gold') {
      mat = new THREE.MeshPhysicalMaterial({
        map: buildGoldBullionTexture(),
        roughness: 0.16,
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
        roughness: 0.03,
        metalness: 0.05,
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
        map: buildMagnetTexture(),
        emissive: new THREE.Color(0x164488),
        emissiveIntensity: 0.28,
        roughness: 0.18,
        metalness: 0.68,
        clearcoat: 0.85,
        clearcoatRoughness: 0.05,
        envMapIntensity: 1.6,
      });
    } else if (kind === 'obsidian') {
      mat = new THREE.MeshPhysicalMaterial({
        map: this.obsidianPair.map,
        emissiveMap: this.obsidianPair.emissiveMap,
        emissive: new THREE.Color(0xff7218),
        emissiveIntensity: 1.85,
        roughness: 0.14,
        metalness: 0.18,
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
}
