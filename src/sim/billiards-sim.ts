import { REMIX } from '../remix.config.ts';
import {
  BALL_RADIUS,
  BUMPER_RADIUS,
  CUE_BREAK_POS,
  GRAVITY,
  GLASS_SHATTER_SPEED,
  JAW_GAP_CORNER,
  JAW_GAP_SIDE,
  JAW_KNUCKLE_R,
  MAGNET_ACCEL,
  MAGNET_RANGE,
  MAX_SHOT_SPEED,
  MIN_SHOT_SPEED,
  MU_ROLL,
  MU_SLIDE,
  POCKETS,
  RACK_FOOT_SPOT,
  RESTITUTION_BUMPER,
  SHARD_RADIUS,
  SPIN_DECEL,
  STOP_SPEED_EPS,
  SUBSTEP_DT,
  TABLE_HALF_D,
  TABLE_HALF_W,
  TIP_OFFSET,
  type PocketDef,
} from './constants.ts';
import { SeededRng } from './prng.ts';
import { impact, nextContact, separateOverlaps } from './contact.ts';
import { ShotGuide } from './guide.ts';
import {
  LAST_ANTE,
  RELICS,
  getAnteSpec,
  type AnteSpec,
  type RackFormation,
  type RelicId,
} from './relics.ts';

const LIP_WIDTH = 0.042;
const POCKET_REACH = Math.max(...POCKETS.map(p =>
  Math.abs(Math.abs(p.z) - TABLE_HALF_D) + p.radius * Math.max(1, REMIX.relicPower.pocketScale) + LIP_WIDTH,
));

export type BallKind =
  | 'cue'
  | 'solid'
  | 'stripe'
  | 'iron8'
  | 'gold'
  | 'glass'
  | 'magnet'
  | 'obsidian'
  | 'phantom'
  | 'shard';

export interface BallState {
  id: number;
  number: number; // 0 = cue, 1..15 = pool balls, 99 = phantom, 100+ = shard
  kind: BallKind;
  x: number;
  z: number;
  vx: number;
  vz: number;
  wx: number; // angular velocity around X (rolling along +Z)
  wy: number; // angular velocity around Y (side English spin)
  wz: number; // angular velocity around Z (rolling along -X)
  radius: number;
  mass: number;
  baseChips: number;
  potted: boolean;
  shattered: boolean;
  pocketId: string | null;
  dropProgress: number; // 0 -> 1 visual pocket drop
  railBounces: number;
  touchedByCueThisShot: boolean;
  crossedDrawTrailThisShot: boolean;
  lifeRemaining: number; // >0 for crystal shards
}

export interface Vec2 {
  x: number;
  z: number;
}

export interface BumperPin {
  x: number;
  z: number;
  radius: number;
  pulse: number; // visual flash decay 0..1
}

export interface ShotInput {
  angle: number;      // radians in XZ plane (+X = 0, +Z = PI/2)
  power: number;      // [0.05..1.0]
  topSpin: number;    // [-1..1] (-1 = backspin draw, +1 = topspin follow)
  sideSpin: number;   // [-1..1] (-1 = left english, +1 = right english)
}

export interface AimPrediction {
  cuePath: Vec2[];
  ghostPos: Vec2 | null;
  targetPath: Vec2[] | null;
  leavePath: Vec2[] | null;
  targetPocketId: string | null;
  hitKind: 'ball' | 'rail' | 'bumper' | 'pocket' | 'none';
  hitBallId: number | null;
  hitPocketId: string | null;
}

interface Preview extends ShotInput {
  practice: boolean;
  shotIndex: number;
  mercuryUsed: boolean;
  nextBallId: number;
  layout: BallState[];
  sim: BilliardsSim;
  prediction: AimPrediction;
}

// Ball in hand, practice and the public simulation API can edit a ball in
// place. Compare the physical state, without serializing the rack each frame.
function sameLayout(current: BallState[], saved: BallState[]): boolean {
  if (current.length !== saved.length) return false;
  for (let i = 0; i < current.length; i++) {
    const a = current[i], b = saved[i];
    if (a.id !== b.id || a.kind !== b.kind || a.x !== b.x || a.z !== b.z ||
        a.vx !== b.vx || a.vz !== b.vz || a.wx !== b.wx || a.wy !== b.wy || a.wz !== b.wz ||
        a.radius !== b.radius || a.mass !== b.mass || a.potted !== b.potted ||
        a.shattered !== b.shattered || a.lifeRemaining !== b.lifeRemaining) return false;
  }
  return true;
}

// A break preview spends many ticks crossing empty cloth. Find the first
// possible X contact with a frozen rack. If anything could move on its own
// (including overlap correction or a pocket lip), use the full table.
function frozenRackFront(balls: BallState[]): number {
  const cue = balls[0];
  if (cue.kind !== 'cue' || cue.potted || cue.shattered || cue.radius !== BALL_RADIUS) return -Infinity;
  let front = TABLE_HALF_W - BALL_RADIUS - JAW_KNUCKLE_R;
  for (let i = 1; i < balls.length; i++) {
    const b = balls[i];
    if (b.potted || b.shattered || b.radius !== BALL_RADIUS || b.kind === 'magnet' || b.kind === 'shard' ||
        b.vx || b.vz || b.wx || b.wy || b.wz ||
        Math.abs(b.z) >= TABLE_HALF_D - POCKET_REACH ||
        Math.abs(b.x) >= TABLE_HALF_W - BALL_RADIUS - JAW_KNUCKLE_R) return -Infinity;
    front = Math.min(front, b.x - 2 * BALL_RADIUS);
    if (cue.x >= front) return -Infinity;
    for (let j = 1; j < i; j++) {
      const dx = b.x - balls[j].x, dz = b.z - balls[j].z;
      if (dx * dx + dz * dz <= (2 * BALL_RADIUS) ** 2) return -Infinity;
    }
  }
  return front;
}

export type SimEvent =
  | { type: 'cue_strike'; x: number; z: number; power: number; heavyBreak: boolean }
  | { type: 'ball_hit'; x: number; z: number; speed: number; ballA: number; ballB: number; ironImpact: boolean }
  | { type: 'rail_hit'; x: number; z: number; speed: number; ballId: number }
  | { type: 'bumper_hit'; x: number; z: number; speed: number; chips: number; multAdd: number }
  | { type: 'shockwave'; x: number; z: number }
  | { type: 'mercury_split'; x: number; z: number; phantomId: number }
  | { type: 'glass_shatter'; x: number; z: number; chips: number; multAdd: number; ballId: number }
  | { type: 'draw_trail_boost'; x: number; z: number; chips: number; multAdd: number; ballId: number }
  | {
      type: 'pocket_pot';
      x: number;
      z: number;
      pocketId: string;
      ballId: number;
      kind: BallKind;
      chipsDelta: number;
      multDelta: number;
      multFactor: number;
      railBounces: number;
      isGoldenPocket: boolean;
      isCornerBank: boolean;
      purifiedObsidian: boolean;
      cursedObsidian: boolean;
      chainCount: number;
    }
  | { type: 'scratch'; x: number; z: number; insured: boolean; chipsDelta: number }
  | { type: 'vampiric_refund'; x: number; z: number }
  | { type: 'shot_settled'; shotTotal: number; chips: number; mult: number; pots: number }
  | { type: 'ante_cleared'; ante: number; unusedBonus: number; rackScore: number; totalScore: number }
  | { type: 'run_failed'; ante: number; rackScore: number; targetScore: number; totalScore: number };

export type RunPhase = 'aiming' | 'shooting' | 'draft' | 'victory_choice' | 'gameover';

export interface RunStats {
  totalPots: number;
  bankPots: number;
  glassShatters: number;
  bumperHits: number;
  bestShotScore: number;
  antesCleared: number;
}

export class BilliardsSim {
  readonly seed: number;
  readonly isDaily: boolean;
  private rng: SeededRng;

  phase: RunPhase = 'aiming';
  ante: number = 1;
  anteSpec: AnteSpec = getAnteSpec(1);
  relics: RelicId[] = [];
  draftChoices: RelicId[] = [];

  balls: BallState[] = [];
  bumper: BumperPin | null = null;
  goldenPocketId: string | null = null;
  drawTrail: Vec2[] = [];

  rackScore: number = 0;
  totalScore: number = 0;
  shotsRemaining: number = 5;
  shotIndexInRack: number = 0;

  // Live current-shot combo state
  shotChips: number = 0;
  shotMult: number = 1.0;
  potsThisShot: number = 0;
  caromTriggeredThisShot: boolean = false;
  scratchedThisShot: boolean = false;
  vampiricRefundedThisShot: boolean = false;

  // Per-rack one-shot relic flags
  mercuryUsedThisRack: boolean = false;
  insuranceUsedThisRack: boolean = false;
  castIronUsedThisShot: boolean = false;
  recordingDrawTrail: boolean = false;
  drawTrailLength: number = 0;

  stats: RunStats = {
    totalPots: 0,
    bankPots: 0,
    glassShatters: 0,
    bumperHits: 0,
    bestShotScore: 0,
    antesCleared: 0,
  };

  private nextBallId: number = 100;
  private accumulator: number = 0;
  private shotElapsed: number = 0;
  private pendingEvents: SimEvent[] = [];
  private lastImpact = new Map<string, number>();
  private guide: ShotGuide | null = null;
  private preview: Preview | null = null;
  private previewOnly = false;
  private readonly cueOnly: BallState[] = [];
  private readonly liveBalls: BallState[] = [];
  private readonly brokenGlass: { ball: BallState; impactVx: number; impactVz: number }[] = [];

  constructor(seed: number = 0x1898f317, isDaily: boolean = false) {
    this.seed = seed >>> 0;
    this.isDaily = isDaily;
    this.rng = new SeededRng(this.seed);
    this.setupAnte(1);
  }

  hasRelic(id: RelicId): boolean {
    return this.relics.includes(id);
  }

  addRelic(id: RelicId): void {
    if (!this.relics.includes(id)) {
      this.relics.push(id);
    }
  }

  /** Effective pocket drop radius accounting for Gilded Corner Jaws relic. */
  getPocketDropRadius(pocket: PocketDef): number {
    return pocket.radius * (this.hasRelic('gilded_jaws') ? REMIX.relicPower.pocketScale : 1.0);
  }

  /** Current live score including active in-progress shot combo (for live HUD & OWA scoreboard). */
  getLiveRackScore(): number {
    const inFlight = Math.max(0, Math.round(this.shotChips * this.shotMult));
    return this.rackScore + inFlight;
  }

  getLiveTotalScore(): number {
    const inFlight = Math.max(0, Math.round(this.shotChips * this.shotMult));
    return this.totalScore + inFlight;
  }

  drainEvents(): SimEvent[] {
    if (this.pendingEvents.length === 0) return [];
    const evs = this.pendingEvents;
    this.pendingEvents = [];
    return evs;
  }

  private emit(ev: SimEvent): void {
    if (!this.previewOnly) this.pendingEvents.push(ev);
  }

  getCueBall(): BallState {
    const cue = this.balls.find((b) => b.kind === 'cue');
    if (!cue) throw new Error('Cue ball missing from simulation');
    return cue;
  }

  setupAnte(anteNum: number): void {
    this.ante = anteNum;
    this.anteSpec = getAnteSpec(anteNum);
    this.phase = 'aiming';
    this.rackScore = 0;
    this.shotsRemaining = this.anteSpec.shots;
    this.shotIndexInRack = 0;
    this.shotChips = 0;
    this.shotMult = 1.0;
    this.potsThisShot = 0;
    this.caromTriggeredThisShot = false;
    this.scratchedThisShot = false;
    this.vampiricRefundedThisShot = false;
    this.mercuryUsedThisRack = false;
    this.insuranceUsedThisRack = false;
    this.castIronUsedThisShot = false;
    this.recordingDrawTrail = false;
    this.drawTrailLength = 0;
    this.drawTrail = [];
    this.accumulator = 0;
    this.shotElapsed = 0;
    this.nextBallId = 100;

    // Configure optional central Brass Bumper Pin
    if (this.anteSpec.hasNativeBumper || this.hasRelic('brass_bumper')) {
      this.bumper = {
        x: REMIX.bumper.x,
        z: REMIX.bumper.z,
        radius: BUMPER_RADIUS,
        pulse: 0,
      };
    } else {
      this.bumper = null;
    }

    // Configure rotating Golden Pocket on Ante 3+
    if (this.anteSpec.goldenPocket) {
      this.goldenPocketId = this.rng.pick(POCKETS).id;
    } else {
      this.goldenPocketId = null;
    }

    this.balls = this.buildRackBalls(this.anteSpec);
  }

  private buildRackBalls(spec: AnteSpec): BallState[] {
    const out: BallState[] = [];
    // Cue ball at break head spot
    out.push(this.createBall(0, 0, 'cue', CUE_BREAK_POS.x, CUE_BREAK_POS.z));

    const spots = this.generateFormationSpots(spec.formation);
    const totalObjectBalls = spots.length;

    // Assign special ball kinds cleanly
    const kinds: BallKind[] = new Array(totalObjectBalls).fill('solid');
    for (let i = 0; i < totalObjectBalls; i++) {
      if (i % 2 === 1) kinds[i] = 'stripe';
    }

    // Reserve middle spot for Cast-Iron 8-Ball
    const eightIdx = Math.min(4, Math.floor(totalObjectBalls / 2));
    if (spec.heavyEight && totalObjectBalls >= 5) {
      kinds[eightIdx] = 'iron8';
    }

    const availableIndices: number[] = [];
    for (let i = 0; i < totalObjectBalls; i++) {
      if (i !== eightIdx) availableIndices.push(i);
    }
    const shuffled = this.rng.shuffle(availableIndices);
    let cursor = 0;
    const assignSpecial = (kind: BallKind, count: number) => {
      for (let c = 0; c < count && cursor < shuffled.length; c++) {
        kinds[shuffled[cursor++]] = kind;
      }
    };

    const extraGlass = this.hasRelic('crystal_rack') ? REMIX.relicPower.extraGlass : 0;
    const extraMagnet = this.hasRelic('lodestone_core') ? REMIX.relicPower.extraMagnets : 0;

    assignSpecial('gold', spec.goldCount);
    assignSpecial('glass', spec.glassCount + extraGlass);
    assignSpecial('magnet', spec.magnetCount + extraMagnet);
    assignSpecial('obsidian', spec.obsidianCount);

    // Even formation slots are solids and odd slots are stripes. Special
    // balls keep their slot's number except for the dedicated black eight.
    for (let i = 0; i < totalObjectBalls; i++) {
      const kind = kinds[i];
      const num = kind === 'iron8' ? 8 : (i % 2 ? 9 : 1) + Math.floor(i / 2);
      const spot = spots[i];
      out.push(this.createBall(i + 1, num, kind, spot.x, spot.z));
    }

    return out;
  }

  private generateFormationSpots(formation: RackFormation): Vec2[] {
    const gap = BALL_RADIUS * 2.025;
    const dx = gap * Math.cos(Math.PI / 6); // tight hex spacing
    const fx = RACK_FOOT_SPOT.x;
    const fz = RACK_FOOT_SPOT.z;
    const spots: Vec2[] = [];

    if (formation === 'diamond') {
      // Iconic 9-ball diamond (1-2-3-2-1)
      const cols = [
        [0],
        [-0.5, 0.5],
        [-1, 0, 1],
        [-0.5, 0.5],
        [0],
      ];
      cols.forEach((ys, ci) => {
        for (const y of ys) spots.push({ x: fx + (ci - 1) * dx, z: fz + y * gap });
      });
    } else if (formation === 'triangle') {
      // 10-ball classic break triangle (1-2-3-4)
      for (let row = 0; row < 4; row++) {
        for (let k = 0; k <= row; k++) {
          spots.push({
            x: fx + row * dx,
            z: fz + (k - row * 0.5) * gap,
          });
        }
      }
    } else if (formation === 'corridor') {
      // Split twin columns inviting bank & cut combinations (10 balls)
      for (let i = 0; i < 4; i++) {
        spots.push({ x: 0.28 + i * gap * 1.65, z: -0.22 });
        spots.push({ x: 0.28 + i * gap * 1.65, z: 0.22 });
      }
      spots.push({ x: 0.55, z: 0.0 });
      spots.push({ x: 0.92, z: 0.0 });
    } else if (formation === 'bumper_diamond') {
      // 10-ball diamond flanking center bumper
      const cols = [[0], [-0.5, 0.5], [-1, 0, 1], [-0.5, 0.5], [0]];
      cols.forEach((ys, ci) => {
        for (const y of ys) spots.push({ x: fx + 0.08 + (ci - 1) * dx, z: y * gap });
      });
      spots.push({ x: 0.20, z: -0.34 });
    } else if (formation === 'crown') {
      // 11-ball parlor crown arc
      const cols = [[0], [-0.5, 0.5], [-1, 0, 1], [-1.5, -0.5, 0.5, 1.5]];
      cols.forEach((ys, ci) => {
        for (const y of ys) spots.push({ x: fx + ci * dx, z: y * gap });
      });
      spots.push({ x: 0.16, z: 0.28 });
    } else if (formation === 'lodestone_wings') {
      // Twin wing clusters around the upper/lower lanes (11 balls)
      for (let r = 0; r < 3; r++) {
        for (let k = 0; k <= r; k++) {
          spots.push({ x: 0.42 + r * dx, z: -0.27 + (k - r * 0.5) * gap });
        }
      }
      for (let r = 0; r < 2; r++) {
        for (let k = 0; k <= r; k++) {
          spots.push({ x: 0.54 + r * dx, z: 0.27 + (k - r * 0.5) * gap });
        }
      }
      spots.push({ x: 0.92, z: 0.0 });
      spots.push({ x: 0.25, z: 0.0 });
    } else if (formation === 'fortress') {
      // 12-ball hex fortress
      const cols = [[-0.5, 0.5], [-1, 0, 1], [-1.5, -0.5, 0.5, 1.5], [-1, 0, 1]];
      cols.forEach((ys, ci) => {
        for (const y of ys) spots.push({ x: 0.46 + ci * dx, z: y * gap });
      });
    } else {
      // Grand Parlor 13-ball royal formation
      const cols = [[0], [-0.5, 0.5], [-1, 0, 1], [-1.5, -0.5, 0.5, 1.5], [-1, 0, 1]];
      cols.forEach((ys, ci) => {
        for (const y of ys) spots.push({ x: 0.42 + ci * dx, z: y * gap });
      });
    }

    return spots;
  }

  private createBall(id: number, number: number, kind: BallKind, x: number, z: number): BallState {
    let mass = 1.0;
    let baseChips = REMIX.balls.chips;
    let radius = BALL_RADIUS;
    let lifeRemaining = 0;

    switch (kind) {
      case 'cue':
        mass = 1.0;
        baseChips = 0;
        break;
      case 'iron8':
        mass = REMIX.balls.iron.mass;
        baseChips = REMIX.balls.iron.chips;
        break;
      case 'gold':
        mass = REMIX.balls.gold.mass;
        baseChips = REMIX.balls.gold.chips;
        break;
      case 'glass':
        mass = REMIX.balls.glass.mass;
        baseChips = REMIX.balls.glass.chips;
        break;
      case 'magnet':
        mass = REMIX.balls.magnet.mass;
        baseChips = REMIX.balls.magnet.chips;
        break;
      case 'obsidian':
        mass = REMIX.balls.obsidian.mass;
        baseChips = 140;
        break;
      case 'phantom':
        mass = 1.0;
        baseChips = 0;
        break;
      case 'shard':
        mass = 0.28;
        baseChips = REMIX.balls.shardChips;
        radius = SHARD_RADIUS;
        lifeRemaining = REMIX.balls.shardSeconds;
        break;
      default:
        mass = 1.0;
        baseChips = REMIX.balls.chips;
    }

    return {
      id,
      number,
      kind,
      x,
      z,
      vx: 0,
      vz: 0,
      wx: 0,
      wy: 0,
      wz: 0,
      radius,
      mass,
      baseChips,
      potted: false,
      shattered: false,
      pocketId: null,
      dropProgress: 0,
      railBounces: 0,
      touchedByCueThisShot: false,
      crossedDrawTrailThisShot: false,
      lifeRemaining,
    };
  }

  /** Fire a cue strike from the aiming state. Returns false if not currently aiming. */
  strike(input: ShotInput): boolean {
    if (this.phase !== 'aiming') return false;
    const cue = this.getCueBall();
    if (cue.potted) this.respotCueBall();

    const p = Math.max(0.05, Math.min(1.0, input.power));
    const length = Math.max(1, Math.hypot(input.sideSpin, input.topSpin));
    const topSpin = input.topSpin / length;
    const sideSpin = input.sideSpin / length;
    // Natural pivot length model for a level cue. Strike the right side and
    // the white starts to the left of the shaft. The guide uses this impulse too.
    const offset = sideSpin * cue.radius * TIP_OFFSET;
    const launch = input.angle - Math.atan(offset / REMIX.shot.pivotLength);
    const dx = Math.cos(launch);
    const dz = Math.sin(launch);
    const speed = MIN_SHOT_SPEED + (MAX_SHOT_SPEED - MIN_SHOT_SPEED) * Math.pow(p, 1.22);

    this.shotIndexInRack += 1;
    const isHeavyBreak = this.shotIndexInRack === 1 && this.hasRelic('cast_iron_break');
    cue.mass = isHeavyBreak ? REMIX.relicPower.breakMass : 1.0;
    this.castIronUsedThisShot = false;

    cue.vx = dx * speed;
    cue.vz = dz * speed;

    // The pad spans 44% of the radius. At center the ball slides until the cloth
    // develops natural roll. A distant stop shot therefore needs some low tip.
    const spinFactor = topSpin * TIP_OFFSET * REMIX.shot.topSpin;
    cue.wx = (cue.vz / cue.radius) * spinFactor;
    cue.wz = (-cue.vx / cue.radius) * spinFactor;
    cue.wy = sideSpin * REMIX.shot.sideSpin * (speed / MAX_SHOT_SPEED);

    // Reset per-shot tracking
    this.shotChips = 0;
    this.shotMult = 1.0;
    this.potsThisShot = 0;
    this.caromTriggeredThisShot = false;
    this.scratchedThisShot = false;
    this.vampiricRefundedThisShot = false;
    this.shotElapsed = 0;
    this.accumulator = 0;
    this.lastImpact.clear();
    this.drawTrail = [];
    this.drawTrailLength = 0;
    // The draw trail only awards chips. It cannot change a predicted path.
    this.recordingDrawTrail = !this.previewOnly && this.hasRelic('velvet_draw') && topSpin <= -0.25;
    if (this.recordingDrawTrail) {
      this.drawTrail.push({ x: cue.x, z: cue.z });
    }

    for (const b of this.balls) {
      b.railBounces = 0;
      b.touchedByCueThisShot = false;
      b.crossedDrawTrailThisShot = false;
    }

    this.shotsRemaining = Math.max(0, this.shotsRemaining - 1);
    this.phase = 'shooting';
    this.emit({ type: 'cue_strike', x: cue.x, z: cue.z, power: p, heavyBreak: isHeavyBreak });
    return true;
  }

  /** Only the school keeps a full record. Sample the live tick positions,
   * including contacts, before scratch recovery can move the cue ball. */
  recordStroke(): AimPrediction {
    this.guide = new ShotGuide(this.getCueBall(), false, true, true);
    return this.guide.result;
  }

  /** Advance the simulation deterministically by `dt` seconds (using fixed 240Hz substeps). */
  step(dt: number): void {
    // Update visual pocket drop animations & bumper flash even while aiming
    for (const b of this.balls) {
      if (b.potted && b.dropProgress < 1) {
        b.dropProgress = Math.min(1, b.dropProgress + dt * 3.8);
      }
    }
    if (this.bumper && this.bumper.pulse > 0) {
      this.bumper.pulse = Math.max(0, this.bumper.pulse - dt * 3.4);
    }

    if (this.phase !== 'shooting') return;

    const clampedDt = Math.min(dt, 0.08);
    this.accumulator += clampedDt;
    while (this.accumulator >= SUBSTEP_DT) {
      this.substep(SUBSTEP_DT);
      this.guide?.sample(false);
      this.accumulator -= SUBSTEP_DT;
      // Decide at a fixed tick boundary even if a render frame contains many ticks.
      if (this.shotElapsed > 0.08 && this.areAllBallsAtRest()) {
        this.guide?.sample(true);
        this.guide = null;
        this.settleShot();
        break;
      }
    }
  }

  private substep(dt: number, bodies = this.balls): void {
    this.shotElapsed += dt;
    // Snapshot membership before any collision spawns a twin or glass shards.
    const live = this.liveBalls;
    let count = 0;
    for (const b of bodies) {
      if (b.potted || b.shattered) continue;
      if (b.kind === 'shard') {
        b.lifeRemaining -= dt;
        if (b.lifeRemaining <= 0) {
          b.shattered = true;
          continue;
        }
      }
      live[count++] = b;
    }
    live.length = count;
    // Magnet pairs exchange equal and opposite impulses. Fade out the force
    // at low speeds so a cluster does not tow itself indefinitely.
    for (const mag of live) {
      if (mag.kind !== 'magnet') continue;
      for (const other of live) {
        if (other.kind === 'shard' || (other.kind === 'magnet' && other.id <= mag.id)) continue;
        const dx = mag.x - other.x, dz = mag.z - other.z;
        const dist = Math.hypot(dx, dz);
        const gap = dist - mag.radius - other.radius;
        if (gap <= 0 || dist >= MAGNET_RANGE) continue;
        // A passing magnet bends rolling balls without dislodging a frozen rack.
        const speed = Math.max(Math.hypot(other.vx, other.vz),
          other.kind === 'magnet' ? Math.hypot(mag.vx, mag.vz) : 0);
        const moving = Math.max(0, Math.min(1, (speed - 0.15) / 0.40));
        // Ease off within one ball diameter so attraction does not chatter
        // against the separating impulse at hard contact.
        const approach = Math.min(1, gap / (mag.radius + other.radius));
        const pull = MAGNET_ACCEL * (1 - dist / MAGNET_RANGE) * moving * approach * dt / dist;
        other.vx += dx * pull;
        other.vz += dz * pull;
        mag.vx -= dx * pull * other.mass / mag.mass;
        mag.vz -= dz * pull * other.mass / mag.mass;
      }
    }
    // Sliding friction, rolling resistance and side English decay
    for (const b of live) {
      if (!b.vx && !b.vz && !b.wx && !b.wz && !b.wy) continue;
      // Bottom contact velocity relative to the cloth, v + omega x (-R*up).
      const slipX = b.vx + b.wz * b.radius;
      const slipZ = b.vz - b.wx * b.radius;
      const slipMag = Math.hypot(slipX, slipZ);

      if (slipMag > 0.015) {
        // Sliding regime: friction opposes slip velocity at contact patch!
        const maxImpulse = MU_SLIDE * GRAVITY * dt;
        const nx = slipX / slipMag;
        const nz = slipZ / slipMag;
        // Solid sphere I = 2/5 m R^2 -> linear gets 1, angular gets 5/2 -> total slip reduces by 7/2 * mu * g * dt
        const dvLin = Math.min(maxImpulse, slipMag / 3.5);
        b.vx -= nx * dvLin;
        b.vz -= nz * dvLin;
        const dw = (2.5 * dvLin) / b.radius;
        b.wz -= nx * dw;
        b.wx += nz * dw;
      } else {
        // Pure rolling regime: smooth worsted baize rolling resistance
        const speed = Math.hypot(b.vx, b.vz);
        if (speed > STOP_SPEED_EPS) {
          const decel = MU_ROLL * GRAVITY * dt * (b.kind === 'shard' ? 1.8 : 1.0);
          const nextSpeed = Math.max(0, speed - decel);
          const ratio = nextSpeed / speed;
          b.vx *= ratio;
          b.vz *= ratio;
          b.wx = b.vz / b.radius;
          b.wz = -b.vx / b.radius;
        } else {
          b.vx = 0;
          b.vz = 0;
          b.wx = 0;
          b.wz = 0;
        }
      }

      // A level cue has no massé. English changes the cut and rebound at
      // contact. Vertical-axis spin alone cannot steer a rolling ball.
      b.wy = Math.sign(b.wy) * Math.max(0, Math.abs(b.wy) - SPIN_DECEL * dt);
    }

    this.moveBalls(live, dt);

    // Velvet Draw Trail recording & ball crossing boost
    if (this.recordingDrawTrail) {
      const cue = this.getCueBall();
      if (!cue.potted && this.drawTrailLength < 1.25 && this.drawTrail.length > 0) {
        const last = this.drawTrail[this.drawTrail.length - 1];
        const segLen = Math.hypot(cue.x - last.x, cue.z - last.z);
        if (segLen >= 0.045) {
          this.drawTrail.push({ x: cue.x, z: cue.z });
          this.drawTrailLength += segLen;
        }
      }
    }
    if (this.drawTrail.length >= 2) {
      for (const b of live) {
        if (b.kind === 'cue' || b.kind === 'phantom' || b.kind === 'shard' || b.crossedDrawTrailThisShot) continue;
        if (Math.hypot(b.vx, b.vz) < 0.05) continue;
        for (let i = 0; i < this.drawTrail.length; i++) {
          const pt = this.drawTrail[i];
          if (Math.hypot(b.x - pt.x, b.z - pt.z) < 0.048) {
            b.crossedDrawTrailThisShot = true;
            const chips = REMIX.relicPower.drawTrailChips;
            const multAdd = REMIX.relicPower.drawTrailMult;
            this.shotChips += chips;
            this.shotMult = roundMult(this.shotMult + multAdd);
            this.emit({ type: 'draw_trail_boost', x: b.x, z: b.z, chips, multAdd, ballId: b.id });
            break;
          }
        }
      }
    }

    // Check the pocket mouths and protect the table boundaries.
    for (const b of bodies) {
      if (b.potted || b.shattered) continue;
      // All six pockets are on the long rails. Skip the pocket search for
      // balls in the middle of the bed, especially during a lengthy preview.
      if (Math.abs(b.z) < TABLE_HALF_D - POCKET_REACH && Math.abs(b.x) < TABLE_HALF_W - b.radius) continue;

      // Check pocket drop & gentle lip funnel
      let nearPocket = false;
      let dropped = false;
      for (const p of POCKETS) {
        const dx = p.x - b.x;
        const dz = p.z - b.z;
        if (Math.abs(dx) > POCKET_REACH || Math.abs(dz) > POCKET_REACH) continue;
        const dropR = this.getPocketDropRadius(p);
        const dist = Math.hypot(dx, dz);
        if (dist < dropR) {
          this.handleBallPotted(b, p);
          dropped = true;
          break;
        }
        if (dist < dropR + LIP_WIDTH) {
          nearPocket = true;
          // Lip gravity pulls ball cleanly into pocket throat when perched on the edge
          const pull = 2.6 * (1.0 - (dist - dropR) / LIP_WIDTH);
          b.vx += (dx / dist) * pull * dt;
          b.vz += (dz / dist) * pull * dt;
        }
      }
      if (dropped) continue;

      // Correct any penetration caused by a new shard or overlapping spawn.
      const inCornerZ = Math.abs(b.z) > TABLE_HALF_D - JAW_GAP_CORNER;
      const inCornerX = Math.abs(b.x) > TABLE_HALF_W - JAW_GAP_CORNER;
      const inSideX = Math.abs(b.x) < JAW_GAP_SIDE;

      const maxX = TABLE_HALF_W - b.radius;
      const maxZ = TABLE_HALF_D - b.radius;

      if (!inCornerZ) b.x = Math.max(-maxX, Math.min(maxX, b.x));
      if (!inCornerX && !inSideX) b.z = Math.max(-maxZ, Math.min(maxZ, b.z));
      // Absolute anti-tunneling envelope: if ball is deep past the rail mouth inside a pocket lane, pot it cleanly!
      if (Math.abs(b.x) > TABLE_HALF_W + 0.025 || Math.abs(b.z) > TABLE_HALF_D + 0.025) {
        if (nearPocket || inCornerX || inCornerZ || inSideX) {
          const nearest = this.findNearestPocket(b.x, b.z);
          this.handleBallPotted(b, nearest);
        } else {
          b.x = Math.max(-maxX, Math.min(maxX, b.x));
          b.z = Math.max(-maxZ, Math.min(maxZ, b.z));
        }
      }
    }
  }

  private moveBalls(live: BallState[], dt: number): void {
    const broken = this.brokenGlass;
    broken.length = 0;
    separateOverlaps(live, this.bumper);
    let remaining = dt;
    // Bound the work in pathological stacks of touching balls. If they jam,
    // defer motion to the next tick instead of tunneling through the rack.
    for (let contact = 0; remaining > 0 && contact < 48; ++contact) {
      const hit = nextContact(live, this.bumper, remaining);
      const travel = hit?.time ?? remaining;
      for (const ball of live) {
        if (ball.shattered) continue;
        ball.x += travel * ball.vx;
        ball.z += travel * ball.vz;
      }
      if (!hit) break;
      remaining -= travel;
      this.guide?.contact(hit);
      const { ball, other, nx, nz } = hit;
      if (hit.kind === 'bumper' && this.bumper) {
        const speed = ball.vx * nx + ball.vz * nz;
        const kick = Math.max(speed * RESTITUTION_BUMPER, 0.95);
        ball.vx -= (kick + speed) * nx;
        ball.vz -= (kick + speed) * nz;
        this.bumper.pulse = 1;
        this.stats.bumperHits += 1;
        const { chips, mult: multAdd } = REMIX.bumper;
        this.shotChips += chips;
        this.shotMult = roundMult(this.shotMult + multAdd);
        this.emit({ type: 'bumper_hit', x: this.bumper.x, z: this.bumper.z, speed, chips, multAdd });
      } else {
        const speed = impact(ball, other, nx, nz);
        // Magnets can hold two balls together, and a spinning ball can stay
        // pressed against a rail. Resolve every impact, but score and sound a
        // rapid string of soft taps as one contact. Hard re-hits still count.
        const key = ball.id + '/' + (other?.id ?? 'rail');
        const last = this.lastImpact.get(key) ?? -Infinity;
        this.lastImpact.set(key, this.shotElapsed);
        if (speed < Math.min(0.4, GLASS_SHATTER_SPEED) && this.shotElapsed - last < 0.10) continue;
        const cueContact = other && (ball.kind === 'cue' || other.kind === 'cue');
        if (!cueContact && speed < 0.035) continue;
        if (other) {
          this.handleBallCollisionMechanics(ball, other, speed, broken);
        } else {
          ball.railBounces += 1;
          this.emit({ type: 'rail_hit', x: ball.x, z: ball.z, speed, ballId: ball.id });
        }
      }
    }
    for (const s of broken) this.spawnGlassShards(s.ball, s.impactVx, s.impactVz);
  }

  private handleBallCollisionMechanics(
    a: BallState,
    b: BallState,
    impactSpeed: number,
    newlyShattered: { ball: BallState; impactVx: number; impactVz: number }[],
  ): void {
    const ironImpact = a.kind === 'iron8' || b.kind === 'iron8' || a.mass > 1.8 || b.mass > 1.8;
    this.emit({
      type: 'ball_hit',
      x: (a.x + b.x) * 0.5,
      z: (a.z + b.z) * 0.5,
      speed: impactSpeed,
      ballA: a.id,
      ballB: b.id,
      ironImpact,
    });

    // Track cue ball touching multiple object balls -> Carom / Kiss bonus!
    const cueBall = a.kind === 'cue' ? a : b.kind === 'cue' ? b : null;
    const otherBall = cueBall === a ? b : cueBall === b ? a : null;
    if (cueBall && otherBall && otherBall.kind !== 'phantom' && otherBall.kind !== 'shard') {
      if (!otherBall.touchedByCueThisShot) {
        if (!this.caromTriggeredThisShot && this.balls.some(x => x.touchedByCueThisShot)) {
          this.caromTriggeredThisShot = true;
          this.shotChips += REMIX.scoring.caromChips;
        }
        otherBall.touchedByCueThisShot = true;
      }

      // Cast-Iron Break relic radial shockwave on first contact of shot #1!
      if (this.shotIndexInRack === 1 && this.hasRelic('cast_iron_break') && !this.castIronUsedThisShot) {
        this.castIronUsedThisShot = true;
        const cx = otherBall.x;
        const cz = otherBall.z;
        for (const target of this.balls) {
          if (target.potted || target.shattered || target.kind === 'cue') continue;
          const dx = target.x - cx;
          const dz = target.z - cz;
          const d = Math.hypot(dx, dz);
          if (d > 0.001 && d < 0.44) {
            const kick = REMIX.relicPower.shockwaveSpeed * (1.0 - d / 0.44);
            target.vx += (dx / d) * kick;
            target.vz += (dz / d) * kick;
          }
        }
        this.shotChips += REMIX.relicPower.shockwaveChips;
        this.emit({ type: 'shockwave', x: cx, z: cz });
      }

      // Split-Shot Mercury relic: spawn glowing phantom twin on first contact once per rack!
      if (this.hasRelic('split_mercury') && !this.mercuryUsedThisRack && impactSpeed > 0.45) {
        this.mercuryUsedThisRack = true;
        const baseAngle = Math.atan2(otherBall.z - cueBall.z, otherBall.x - cueBall.x);
        const splitAngle = baseAngle + (cueBall.z >= 0 ? -0.52 : 0.52);
        const speed = Math.max(1.4, impactSpeed * 0.85);
        const spawnX = cueBall.x + Math.cos(splitAngle) * (BALL_RADIUS * 2.15);
        const spawnZ = cueBall.z + Math.sin(splitAngle) * (BALL_RADIUS * 2.15);
        const clampedX = Math.max(-(TABLE_HALF_W - BALL_RADIUS), Math.min(TABLE_HALF_W - BALL_RADIUS, spawnX));
        const clampedZ = Math.max(-(TABLE_HALF_D - BALL_RADIUS), Math.min(TABLE_HALF_D - BALL_RADIUS, spawnZ));
        const twin = this.createBall(this.nextBallId++, 99, 'phantom', clampedX, clampedZ);
        twin.vx = Math.cos(splitAngle) * speed;
        twin.vz = Math.sin(splitAngle) * speed;
        this.balls.push(twin);
        this.emit({ type: 'mercury_split', x: clampedX, z: clampedZ, phantomId: twin.id });
      }
    }

    // Shard kissing an object ball scores bonus shatter-kiss chips!
    if ((a.kind === 'shard' && b.kind !== 'cue' && b.kind !== 'shard') || (b.kind === 'shard' && a.kind !== 'cue' && a.kind !== 'shard')) {
      this.shotChips += 25;
    }

    // Glass Ball shatter trigger on crisp high-speed impact!
    if (impactSpeed >= GLASS_SHATTER_SPEED) {
      if (a.kind === 'glass' && !a.shattered) {
        a.shattered = true;
        newlyShattered.push({ ball: a, impactVx: b.vx, impactVz: b.vz });
      }
      if (b.kind === 'glass' && !b.shattered) {
        b.shattered = true;
        newlyShattered.push({ ball: b, impactVx: a.vx, impactVz: a.vz });
      }
    }
  }

  private spawnGlassShards(glassBall: BallState, impactVx: number, impactVz: number): void {
    const chips = REMIX.balls.glassBreakChips;
    const multAdd = REMIX.balls.glassBreakMult;
    this.shotChips += chips;
    this.shotMult = roundMult(this.shotMult + multAdd);
    this.stats.glassShatters += 1;

    this.emit({
      type: 'glass_shatter',
      x: glassBall.x,
      z: glassBall.z,
      chips,
      multAdd,
      ballId: glassBall.id,
    });

    const baseAng = Math.atan2(glassBall.vz + impactVz * 0.4, glassBall.vx + impactVx * 0.4);
    const spread = [-0.58, 0.0, 0.58];
    for (let i = 0; i < 3; i++) {
      const ang = baseAng + spread[i];
      const spd = 2.4 + i * 0.25;
      const sx = Math.max(
        -(TABLE_HALF_W - SHARD_RADIUS),
        Math.min(TABLE_HALF_W - SHARD_RADIUS, glassBall.x + Math.cos(ang) * 0.032),
      );
      const sz = Math.max(
        -(TABLE_HALF_D - SHARD_RADIUS),
        Math.min(TABLE_HALF_D - SHARD_RADIUS, glassBall.z + Math.sin(ang) * 0.032),
      );
      const shard = this.createBall(this.nextBallId++, 100 + i, 'shard', sx, sz);
      shard.vx = Math.cos(ang) * spd;
      shard.vz = Math.sin(ang) * spd;
      this.balls.push(shard);
    }
  }

  private handleBallPotted(ball: BallState, pocket: PocketDef): void {
    ball.potted = true;
    ball.pocketId = pocket.id;
    ball.x = pocket.x;
    ball.z = pocket.z;
    ball.vx = 0;
    ball.vz = 0;
    ball.wx = 0;
    ball.wy = 0;
    ball.wz = 0;
    ball.dropProgress = 0;

    // A preview only needs the drop and pocket ID. The twin never scores.
    if (this.previewOnly || ball.kind === 'phantom') {
      return;
    }

    // Cue ball scratch!
    if (ball.kind === 'cue') {
      this.scratchedThisShot = true;
      if (this.hasRelic('parlor_insurance') && !this.insuranceUsedThisRack) {
        this.insuranceUsedThisRack = true;
        this.shotsRemaining += 1;
        this.shotChips += REMIX.relicPower.insuranceChips;
        this.emit({ type: 'scratch', x: pocket.x, z: pocket.z, insured: true, chipsDelta: REMIX.relicPower.insuranceChips });
      } else {
        this.shotChips = Math.max(0, this.shotChips - REMIX.scoring.scratchPenalty);
        this.emit({ type: 'scratch', x: pocket.x, z: pocket.z, insured: false, chipsDelta: -REMIX.scoring.scratchPenalty });
      }
      return;
    }

    // Crystal Shard pocketed -> bonus scoring shimmer!
    if (ball.kind === 'shard') {
      this.shotChips += ball.baseChips;
      this.emit({
        type: 'pocket_pot',
        x: pocket.x,
        z: pocket.z,
        pocketId: pocket.id,
        ballId: ball.id,
        kind: ball.kind,
        chipsDelta: ball.baseChips,
        multDelta: 0,
        multFactor: 1,
        railBounces: ball.railBounces,
        isGoldenPocket: pocket.id === this.goldenPocketId,
        isCornerBank: false,
        purifiedObsidian: false,
        cursedObsidian: false,
        chainCount: this.potsThisShot,
      });
      return;
    }

    // Standard / Exotic object ball potted!
    this.potsThisShot += 1;
    this.stats.totalPots += 1;
    const isGolden = pocket.id === this.goldenPocketId;
    const banks = ball.railBounces;
    if (banks > 0) this.stats.bankPots += 1;

    let chipsDelta = ball.baseChips;
    let multDelta = 0;
    let multFactor = 1;
    let purifiedObsidian = false;
    let cursedObsidian = false;
    const isCornerBank = pocket.isCorner && banks > 0 && this.hasRelic('gilded_jaws');

    if (ball.kind === 'obsidian') {
      if (banks > 0) {
        // Banked Obsidian purifies the curse into a huge reward!
        purifiedObsidian = true;
        chipsDelta = REMIX.balls.obsidian.bankedChips;
        multDelta += REMIX.balls.obsidian.bankedMult;
      } else {
        // Direct Obsidian pot triggers curse!
        cursedObsidian = true;
        chipsDelta = -REMIX.balls.obsidian.curseChips;
      }
    } else {
      // Bank multiplier
      if (banks > 0) {
        const perBank = this.hasRelic('ricochet_chalk') ? REMIX.relicPower.ricochetBankMult : REMIX.scoring.bankMult;
        multDelta += banks * perBank;
      }
      if (isCornerBank) {
        multDelta += REMIX.relicPower.cornerBankMult; // Brings corner bank bonus to 2.5x+!
      }
    }

    // Multi-pot chain bonus
    if (this.potsThisShot >= 2) {
      multDelta += REMIX.scoring.chainMult * (this.potsThisShot - 1);
    }

    // Golden Pocket doubles total shot multiplier!
    if (isGolden && !cursedObsidian) {
      multFactor = REMIX.scoring.goldenPocketFactor;
    }

    this.shotChips = Math.max(0, this.shotChips + chipsDelta);
    this.shotMult = roundMult((this.shotMult + multDelta) * multFactor);

    this.emit({
      type: 'pocket_pot',
      x: pocket.x,
      z: pocket.z,
      pocketId: pocket.id,
      ballId: ball.id,
      kind: ball.kind,
      chipsDelta,
      multDelta,
      multFactor,
      railBounces: banks,
      isGoldenPocket: isGolden,
      isCornerBank,
      purifiedObsidian,
      cursedObsidian,
      chainCount: this.potsThisShot,
    });

    // Vampiric Combo relic: 2+ pots in a single shot refunds +1 shot!
    if (this.hasRelic('vampiric_combo') && this.potsThisShot >= 2 && !this.vampiricRefundedThisShot) {
      this.vampiricRefundedThisShot = true;
      this.shotsRemaining += REMIX.relicPower.refundShots;
      this.emit({ type: 'vampiric_refund', x: pocket.x, z: pocket.z });
    }
  }

  private findNearestPocket(x: number, z: number): PocketDef {
    let best = POCKETS[0];
    let bestDist = Infinity;
    for (const p of POCKETS) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < bestDist) {
        bestDist = d;
        best = p;
      }
    }
    return best;
  }

  private areAllBallsAtRest(): boolean {
    for (const b of this.balls) {
      if (b.potted || b.shattered) continue;
      if (Math.hypot(b.vx, b.vz) > STOP_SPEED_EPS) return false;
      // A drawing ball momentarily has zero center speed before reversing.
      if (Math.hypot(b.wx, b.wz) * b.radius > STOP_SPEED_EPS) return false;
      if (b.kind === 'shard' && b.lifeRemaining > 0) return false;
    }
    return true;
  }

  private settleShot(): void {
    // Residual side spin cannot leak into the next shot after the table settles.
    for (const b of this.balls) b.vx = b.vz = b.wx = b.wy = b.wz = 0;
    // Clean up phantom twins & expired shards
    this.balls = this.balls.filter((b) => b.kind !== 'phantom' && b.kind !== 'shard');

    const shotTotal = Math.max(0, Math.round(this.shotChips * this.shotMult));
    this.rackScore += shotTotal;
    this.totalScore += shotTotal;
    if (shotTotal > this.stats.bestShotScore) {
      this.stats.bestShotScore = shotTotal;
    }

    this.emit({
      type: 'shot_settled',
      shotTotal,
      chips: this.shotChips,
      mult: this.shotMult,
      pots: this.potsThisShot,
    });

    this.shotChips = 0;
    this.shotMult = 1.0;
    this.potsThisShot = 0;
    this.recordingDrawTrail = false;

    // Respot cue ball if scratched
    const cue = this.getCueBall();
    cue.mass = 1.0;
    if (cue.potted) {
      this.respotCueBall();
    }

    // Rotate Golden Pocket for next shot on Ante 3+
    if (this.anteSpec.goldenPocket) {
      const others = POCKETS.filter((p) => p.id !== this.goldenPocketId);
      this.goldenPocketId = this.rng.pick(others).id;
    }

    // Check if Ante target reached OR all non-obsidian object balls cleared!
    const remainingValuable = this.balls.filter(
      (b) => !b.potted && !b.shattered && b.kind !== 'cue' && b.kind !== 'obsidian',
    );
    const targetMet = this.rackScore >= this.anteSpec.targetScore;
    const tableCleared = remainingValuable.length === 0;

    if (targetMet || (tableCleared && this.rackScore >= Math.round(this.anteSpec.targetScore * REMIX.scoring.clearTableShare))) {
      // Ante Cleared! Award Unused Shots Bonus (for each remaining shot)
      const unusedBonus = this.shotsRemaining * REMIX.scoring.unusedShotBonus + (tableCleared ? REMIX.scoring.clearTableBonus : 0);
      this.rackScore += unusedBonus;
      this.totalScore += unusedBonus;
      this.stats.antesCleared += 1;

      this.emit({
        type: 'ante_cleared',
        ante: this.ante,
        unusedBonus,
        rackScore: this.rackScore,
        totalScore: this.totalScore,
      });

      if (this.ante === LAST_ANTE) {
        this.phase = 'victory_choice';
      } else {
        this.prepareRelicDraft();
        this.phase = 'draft';
      }
      return;
    }

    // If out of shots (or table emptied below target without shots), game over
    if (this.shotsRemaining <= 0 || tableCleared) {
      this.phase = 'gameover';
      this.emit({
        type: 'run_failed',
        ante: this.ante,
        rackScore: this.rackScore,
        targetScore: this.anteSpec.targetScore,
        totalScore: this.totalScore,
      });
      return;
    }

    this.phase = 'aiming';
  }

  respotCueBall(): void {
    const cue = this.getCueBall();
    cue.potted = false;
    cue.pocketId = null;
    cue.dropProgress = 0;
    cue.vx = 0;
    cue.vz = 0;
    cue.wx = 0;
    cue.wy = 0;
    cue.wz = 0;

    // Try classic head spot first, then offset cleanly if occupied
    const candidates: Vec2[] = [
      { x: CUE_BREAK_POS.x, z: 0.0 },
      { x: CUE_BREAK_POS.x, z: 0.16 },
      { x: CUE_BREAK_POS.x, z: -0.16 },
      { x: -0.88, z: 0.0 },
      { x: -0.40, z: 0.25 },
      { x: -0.40, z: -0.25 },
    ];
    for (const c of candidates) {
      const clear = this.balls.every((b) => {
        if (b.id === cue.id || b.potted || b.shattered) return true;
        return Math.hypot(b.x - c.x, b.z - c.z) > b.radius + cue.radius + 0.015;
      });
      if (clear) {
        cue.x = c.x;
        cue.z = c.z;
        return;
      }
    }
    cue.x = CUE_BREAK_POS.x;
    cue.z = 0.0;
  }

  prepareRelicDraft(): void {
    const unowned = RELICS.filter((r) => !this.relics.includes(r.id)).map((r) => r.id);
    const pool = unowned.length >= 3 ? unowned : RELICS.map((r) => r.id);
    this.draftChoices = this.rng.shuffle(pool).slice(0, 3);
  }

  selectRelicAndAdvance(relicId: RelicId | null): void {
    if (this.phase !== 'draft' && this.phase !== 'victory_choice') return;
    if (relicId) {
      this.addRelic(relicId);
    } else {
      this.totalScore += REMIX.scoring.declineRelicBonus;
    }
    this.draftChoices = [];
    this.setupAnte(this.ante + 1);
  }

  enterEndlessMode(): void {
    if (this.phase !== 'victory_choice') return;
    this.prepareRelicDraft();
    this.phase = 'draft';
  }

  /** Trace the same 240 Hz dynamics as the eventual strike. Limit the time
   * horizon and retain only the last aim, so a stationary mouse costs no ticks.
   * The layout is public and practice can move balls between requests. */
  predictShot(angle: number, power = 0.55, topSpin = 0, sideSpin = 0, practice = false): AimPrediction {
    const prev = this.preview;
    const layout = prev && sameLayout(this.balls, prev.layout)
      ? prev.layout : this.balls.map(b => ({ ...b }));
    if (prev && layout === prev.layout && angle === prev.angle && power === prev.power &&
        topSpin === prev.topSpin && sideSpin === prev.sideSpin && practice === prev.practice &&
        this.shotIndexInRack === prev.shotIndex && this.mercuryUsedThisRack === prev.mercuryUsed &&
        this.nextBallId === prev.nextBallId && this.bumper?.x === prev.sim.bumper?.x &&
        this.bumper?.z === prev.sim.bumper?.z && this.bumper?.radius === prev.sim.bumper?.radius &&
        this.relics.length === prev.sim.relics.length &&
        this.relics.every((id, i) => id === prev.sim.relics[i])) return prev.prediction;

    // Keep a separate solver per table. Restore the starting bodies in order
    // and discard any extra twins or shards left over from the previous aim.
    const sim = prev?.sim ?? new BilliardsSim(this.seed, this.isDaily);
    sim.previewOnly = true;
    sim.phase = 'aiming';
    for (let i = 0; i < layout.length; ++i) {
      if (sim.balls[i]) Object.assign(sim.balls[i], layout[i]);
      else sim.balls.push({ ...layout[i] });
    }
    sim.balls.length = layout.length;
    sim.bumper = this.bumper && { ...this.bumper };
    sim.relics = [...this.relics];
    sim.shotIndexInRack = this.shotIndexInRack;
    sim.mercuryUsedThisRack = this.mercuryUsedThisRack;
    sim.nextBallId = this.nextBallId;
    sim.strike({ angle, power, topSpin, sideSpin });
    const cue = sim.getCueBall();
    const guide = new ShotGuide(cue, this.hasRelic('ricochet_chalk'), practice);
    sim.guide = guide;
    const maxTicks = (practice ? 5 : 2.5) / SUBSTEP_DT;
    const front = sim.bumper ? -Infinity : frozenRackFront(layout);
    sim.cueOnly[0] = cue;
    let bodies = cue.x < front ? sim.cueOnly : sim.balls;
    for (let tick = 1; tick <= maxTicks; ++tick) {
      if (bodies === sim.cueOnly) {
        // Rolling only slows the cue. Sliding can add at most mu*g*dt to
        // either speed component. Restore the rack before any possible impact.
        const reach = (Math.max(Math.abs(cue.vx), Math.abs(cue.vz)) +
          MU_SLIDE * GRAVITY * SUBSTEP_DT) * SUBSTEP_DT + 1e-9;
        if (cue.x + reach >= front || cue.x - reach <= -TABLE_HALF_W + BALL_RADIUS + JAW_KNUCKLE_R ||
            Math.abs(cue.z) + reach >= TABLE_HALF_D - POCKET_REACH) bodies = sim.balls;
      }
      sim.substep(SUBSTEP_DT, bodies);
      if (guide.sample(tick === maxTicks)) break;
    }
    sim.guide = null;
    // Each guide owns its path points, so later aims cannot mutate old paths.
    this.preview = { angle, power, topSpin, sideSpin, practice, layout, sim,
      shotIndex: this.shotIndexInRack, mercuryUsed: this.mercuryUsedThisRack,
      nextBallId: this.nextBallId, prediction: guide.result };
    return guide.result;
  }
}

function roundMult(v: number): number {
  return Math.round(v * 100) / 100;
}
