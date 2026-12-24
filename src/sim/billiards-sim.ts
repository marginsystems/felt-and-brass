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
  JAW_KNUCKLES,
  MAGNET_ACCEL,
  MAGNET_RANGE,
  MAX_SHOT_SPEED,
  MIN_SHOT_SPEED,
  MU_ROLL,
  MU_SLIDE,
  MU_SPIN_Y,
  POCKETS,
  RACK_FOOT_SPOT,
  RESTITUTION_BALL,
  RESTITUTION_BUMPER,
  RESTITUTION_RAIL,
  SHARD_RADIUS,
  STOP_SPEED_EPS,
  SUBSTEP_DT,
  TABLE_HALF_D,
  TABLE_HALF_W,
  type PocketDef,
} from './constants.ts';
import { SeededRng } from './prng.ts';
import {
  LAST_ANTE,
  RELICS,
  getAnteSpec,
  type AnteSpec,
  type RackFormation,
  type RelicId,
} from './relics.ts';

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
  hitKind: 'ball' | 'rail' | 'bumper' | 'pocket' | 'none';
  hitBallId: number | null;
  hitPocketId: string | null;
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
    this.pendingEvents.push(ev);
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

    let stdNum = 1;
    for (let i = 0; i < totalObjectBalls; i++) {
      const kind = kinds[i];
      let num: number;
      if (kind === 'iron8') {
        num = 8;
      } else {
        if (stdNum === 8) stdNum++;
        num = stdNum++;
        if (num > 15) num = ((num - 1) % 7) + 1;
      }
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
    const topSpin = Math.max(-1.0, Math.min(1.0, input.topSpin));
    const sideSpin = Math.max(-1.0, Math.min(1.0, input.sideSpin));

    const dx = Math.cos(input.angle);
    const dz = Math.sin(input.angle);
    const speed = MIN_SHOT_SPEED + (MAX_SHOT_SPEED - MIN_SHOT_SPEED) * Math.pow(p, 1.22);

    this.shotIndexInRack += 1;
    const isHeavyBreak = this.shotIndexInRack === 1 && this.hasRelic('cast_iron_break');
    cue.mass = isHeavyBreak ? REMIX.relicPower.breakMass : 1.0;
    this.castIronUsedThisShot = false;

    cue.vx = dx * speed;
    cue.vz = dz * speed;

    // Authentic cue-ball spin initialization:
    // Center hit (topSpin=0) starts as a true stun strike (wx=0, wz=0) so short/medium shots stop cleanly
    // while cloth sliding friction naturally transitions long shots into pure rolling.
    // Positive topSpin drives follow; negative topSpin drives reverse backspin draw!
    const spinFactor = topSpin * REMIX.shot.topSpin;
    cue.wx = (cue.vz / cue.radius) * spinFactor;
    cue.wz = (-cue.vx / cue.radius) * spinFactor;
    cue.wy = sideSpin * REMIX.shot.sideSpin * Math.pow(p, 0.85);

    // Reset per-shot tracking
    this.shotChips = 0;
    this.shotMult = 1.0;
    this.potsThisShot = 0;
    this.caromTriggeredThisShot = false;
    this.scratchedThisShot = false;
    this.vampiricRefundedThisShot = false;
    this.shotElapsed = 0;
    this.accumulator = 0;
    this.drawTrail = [];
    this.drawTrailLength = 0;
    this.recordingDrawTrail = this.hasRelic('velvet_draw') && topSpin <= -0.25;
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
      this.accumulator -= SUBSTEP_DT;
      this.shotElapsed += SUBSTEP_DT;
    }

    if (this.areAllBallsAtRest() && this.shotElapsed > 0.08) {
      this.settleShot();
    }
  }

  private substep(dt: number): void {
    const active = this.balls.filter((b) => !b.potted && !b.shattered);

    // 1. Update crystal shard lifetimes & remove expired shards
    for (const b of active) {
      if (b.kind === 'shard') {
        b.lifeRemaining -= dt;
        if (b.lifeRemaining <= 0) {
          b.shattered = true;
        }
      }
    }

    const live = this.balls.filter((b) => !b.potted && !b.shattered);

    // 2. Magnet Ball attractive curve force on nearby rolling balls
    const magnets = live.filter((b) => b.kind === 'magnet');
    if (magnets.length > 0) {
      for (const mag of magnets) {
        for (const other of live) {
          if (other.id === mag.id || other.kind === 'shard') continue;
          const dx = mag.x - other.x;
          const dz = mag.z - other.z;
          const dist = Math.hypot(dx, dz);
          const minSep = mag.radius + other.radius + 0.002;
          if (dist > minSep && dist < MAGNET_RANGE) {
            const otherSpeed = Math.hypot(other.vx, other.vz);
            const magSpeed = Math.hypot(mag.vx, mag.vz);
            // Pull active moving balls strongly so curved shots feel magical yet stationary balls don't drift forever!
            if (otherSpeed > 0.06 || magSpeed > 0.06) {
              const strength = MAGNET_ACCEL * (1.0 - dist / MAGNET_RANGE);
              const nx = dx / dist;
              const nz = dz / dist;
              other.vx += nx * strength * dt;
              other.vz += nz * strength * dt;
              // Newton's 3rd reaction (lighter on heavy magnet)
              mag.vx -= nx * strength * 0.22 * dt;
              mag.vz -= nz * strength * 0.22 * dt;
            }
          }
        }
      }
    }

    // 3. Cloth physics: sliding friction (follow/draw spin!) + rolling resistance + side English decay
    for (const b of live) {
      // Contact point velocity relative to cloth: v_slip = v - omega x (-R*up)
      // Since rolling without slip is vx = -wz*R, vz = wx*R:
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

      // Gentle swerve curve from side English while sliding
      if (Math.abs(b.wy) > 0.05) {
        const speed = Math.hypot(b.vx, b.vz);
        if (speed > 0.08) {
          const perpX = -b.vz / speed;
          const perpZ = b.vx / speed;
          const swerve = b.wy * 0.0016 * dt;
          b.vx += perpX * swerve;
          b.vz += perpZ * swerve;
        }
        const wyDecel = MU_SPIN_Y * 60.0 * dt;
        b.wy = Math.abs(b.wy) <= wyDecel ? 0 : b.wy - Math.sign(b.wy) * wyDecel;
      } else {
        b.wy = 0;
      }

      // Integrate position
      b.x += b.vx * dt;
      b.z += b.vz * dt;
    }

    // 4. Velvet Draw Trail recording & ball crossing boost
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

    // 5. Pairwise ball-ball collisions (4 relaxation passes for crisp rack breaks!)
    const newlyShattered: { ball: BallState; impactVx: number; impactVz: number }[] = [];
    for (let iter = 0; iter < 4; iter++) {
      for (let i = 0; i < live.length; i++) {
        const a = live[i];
        if (a.shattered || a.potted) continue;
        for (let j = i + 1; j < live.length; j++) {
          const b = live[j];
          if (b.shattered || b.potted) continue;

          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const minDist = a.radius + b.radius;
          const distSq = dx * dx + dz * dz;
          if (distSq >= minDist * minDist || distSq < 1e-12) continue;

          const dist = Math.sqrt(distSq);
          const nx = dx / dist;
          const nz = dz / dist;
          const overlap = minDist - dist;

          const invMa = 1 / a.mass;
          const invMb = 1 / b.mass;
          const invSum = invMa + invMb;

          // Positional resolution
          a.x -= nx * overlap * (invMa / invSum);
          a.z -= nz * overlap * (invMa / invSum);
          b.x += nx * overlap * (invMb / invSum);
          b.z += nz * overlap * (invMb / invSum);

          // Relative velocity along normal
          const rvx = b.vx - a.vx;
          const rvz = b.vz - a.vz;
          const vn = rvx * nx + rvz * nz;
          if (vn >= 0) continue;

          const impactSpeed = -vn;
          const jImp = (-(1 + RESTITUTION_BALL) * vn) / invSum;
          a.vx -= jImp * invMa * nx;
          a.vz -= jImp * invMa * nz;
          b.vx += jImp * invMb * nx;
          b.vz += jImp * invMb * nz;

          // Subtle collision-induced throw from side spin
          if (Math.abs(a.wy) > 0.5) {
            const tx = -nz;
            const tz = nx;
            const throwDv = Math.max(-0.18, Math.min(0.18, a.wy * 0.004 * impactSpeed));
            b.vx += tx * throwDv;
            b.vz += tz * throwDv;
          }

          if (iter === 0) {
            this.handleBallCollisionMechanics(a, b, impactSpeed, newlyShattered);
          }
        }
      }
    }

    // Spawn crystal shards for any Glass Ball shattered during this substep
    for (const s of newlyShattered) {
      this.spawnGlassShards(s.ball, s.impactVx, s.impactVz);
    }

    // 6. Central Brass Bumper Pin collision
    if (this.bumper) {
      const bm = this.bumper;
      for (const b of live) {
        if (b.potted || b.shattered) continue;
        const dx = b.x - bm.x;
        const dz = b.z - bm.z;
        const minD = b.radius + bm.radius;
        const dSq = dx * dx + dz * dz;
        if (dSq < minD * minD && dSq > 1e-10) {
          const d = Math.sqrt(dSq);
          const nx = dx / d;
          const nz = dz / d;
          b.x = bm.x + nx * minD;
          b.z = bm.z + nz * minD;
          const vn = b.vx * nx + b.vz * nz;
          if (vn < 0) {
            const kick = Math.max(-vn * RESTITUTION_BUMPER, 0.95);
            b.vx += (kick - vn) * nx;
            b.vz += (kick - vn) * nz;
            bm.pulse = 1.0;
            this.stats.bumperHits += 1;
            const chips = REMIX.bumper.chips;
            const multAdd = REMIX.bumper.mult;
            this.shotChips += chips;
            this.shotMult = roundMult(this.shotMult + multAdd);
            this.emit({ type: 'bumper_hit', x: bm.x, z: bm.z, speed: -vn, chips, multAdd });
          }
        }
      }
    }

    // 7. Pocket checks, funnel lip gravity, jaw knuckles, and cushion rail rebounds!
    for (const b of this.balls) {
      if (b.potted || b.shattered) continue;

      // Check pocket drop & gentle lip funnel
      let nearPocket = false;
      let dropped = false;
      for (const p of POCKETS) {
        const dropR = this.getPocketDropRadius(p);
        const dx = p.x - b.x;
        const dz = p.z - b.z;
        const dist = Math.hypot(dx, dz);
        if (dist < dropR) {
          this.handleBallPotted(b, p);
          dropped = true;
          break;
        }
        if (dist < dropR + 0.042) {
          nearPocket = true;
          // Lip gravity pulls ball cleanly into pocket throat when perched on the edge
          const pull = 2.6 * (1.0 - (dist - dropR) / 0.042);
          b.vx += (dx / dist) * pull * dt;
          b.vz += (dz / dist) * pull * dt;
        }
      }
      if (dropped) continue;

      // Jaw knuckle collisions (authentic rubber pocket corner rattle)
      for (const k of JAW_KNUCKLES) {
        const dx = b.x - k.x;
        const dz = b.z - k.z;
        const minD = b.radius + JAW_KNUCKLE_R;
        const dSq = dx * dx + dz * dz;
        if (dSq < minD * minD && dSq > 1e-10) {
          const d = Math.sqrt(dSq);
          const nx = dx / d;
          const nz = dz / d;
          b.x = k.x + nx * minD;
          b.z = k.z + nz * minD;
          const vn = b.vx * nx + b.vz * nz;
          if (vn < 0) {
            b.vx -= (1 + RESTITUTION_RAIL) * vn * nx;
            b.vz -= (1 + RESTITUTION_RAIL) * vn * nz;
            b.railBounces += 1;
            this.emit({ type: 'rail_hit', x: b.x, z: b.z, speed: -vn, ballId: b.id });
          }
        }
      }

      // Main 4 cushions (ONLY where not inside a pocket jaw opening!)
      const inCornerZ = Math.abs(b.z) > TABLE_HALF_D - JAW_GAP_CORNER;
      const inCornerX = Math.abs(b.x) > TABLE_HALF_W - JAW_GAP_CORNER;
      const inSideX = Math.abs(b.x) < JAW_GAP_SIDE;

      const maxX = TABLE_HALF_W - b.radius;
      const maxZ = TABLE_HALF_D - b.radius;

      // Left / Right short cushions
      if (!inCornerZ) {
        if (b.x < -maxX) {
          b.x = -maxX;
          if (b.vx < 0) {
            const impact = -b.vx;
            b.vx = impact * RESTITUTION_RAIL;
            // Side English shifts rebound angle along Z!
            b.vz += b.wy * b.radius * 0.24;
            b.wy *= 0.62;
            b.railBounces += 1;
            this.emit({ type: 'rail_hit', x: b.x, z: b.z, speed: impact, ballId: b.id });
          }
        } else if (b.x > maxX) {
          b.x = maxX;
          if (b.vx > 0) {
            const impact = b.vx;
            b.vx = -impact * RESTITUTION_RAIL;
            b.vz -= b.wy * b.radius * 0.24;
            b.wy *= 0.62;
            b.railBounces += 1;
            this.emit({ type: 'rail_hit', x: b.x, z: b.z, speed: impact, ballId: b.id });
          }
        }
      }

      // Top / Bottom long cushions
      if (!inCornerX && !inSideX) {
        if (b.z < -maxZ) {
          b.z = -maxZ;
          if (b.vz < 0) {
            const impact = -b.vz;
            b.vz = impact * RESTITUTION_RAIL;
            b.vx -= b.wy * b.radius * 0.24;
            b.wy *= 0.62;
            b.railBounces += 1;
            this.emit({ type: 'rail_hit', x: b.x, z: b.z, speed: impact, ballId: b.id });
          }
        } else if (b.z > maxZ) {
          b.z = maxZ;
          if (b.vz > 0) {
            const impact = b.vz;
            b.vz = -impact * RESTITUTION_RAIL;
            b.vx += b.wy * b.radius * 0.24;
            b.wy *= 0.62;
            b.railBounces += 1;
            this.emit({ type: 'rail_hit', x: b.x, z: b.z, speed: impact, ballId: b.id });
          }
        }
      }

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
      const previouslyTouchedCount = this.balls.filter((x) => x.touchedByCueThisShot).length;
      if (!otherBall.touchedByCueThisShot) {
        otherBall.touchedByCueThisShot = true;
        if (previouslyTouchedCount >= 1 && !this.caromTriggeredThisShot) {
          this.caromTriggeredThisShot = true;
          this.shotChips += REMIX.scoring.caromChips;
        }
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

    // Phantom Twin vanishes harmlessly if pocketed (never counts as scratch!)
    if (ball.kind === 'phantom') {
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
      if (b.kind === 'shard' && b.lifeRemaining > 0) return false;
    }
    return true;
  }

  private settleShot(): void {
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

  /**
   * Honest analytical swept-circle aiming raycast showing cue line, ghost ball at contact,
   * and target ball trajectory (plus extra rail bounce preview with Ricochet Chalk!).
   */
  predictShot(angle: number): AimPrediction {
    const cue = this.getCueBall();
    const ox = cue.x;
    const oz = cue.z;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    const R = cue.radius;
    const maxBounces = this.hasRelic('ricochet_chalk') ? 2 : 1;

    const cuePath: Vec2[] = [{ x: ox, z: oz }];
    let curX = ox;
    let curZ = oz;
    let dirX = dx;
    let dirZ = dz;

    for (let seg = 0; seg < maxBounces; seg++) {
      let bestT = 6.0;
      let hitKind: AimPrediction['hitKind'] = 'none';
      let hitBall: BallState | null = null;
      let hitPocketId: string | null = null;
      let hitNormalX = 0;
      let hitNormalZ = 0;

      // 1. Swept circle vs all active object balls
      for (const b of this.balls) {
        if (b.id === cue.id || b.potted || b.shattered) continue;
        const sumR = R + b.radius;
        const fx = curX - b.x;
        const fz = curZ - b.z;
        const bDot = fx * dirX + fz * dirZ;
        const cVal = fx * fx + fz * fz - sumR * sumR;
        if (bDot >= 0 && cVal > 0) continue;
        const disc = bDot * bDot - cVal;
        if (disc < 0) continue;
        const t = -bDot - Math.sqrt(disc);
        if (t > 0.001 && t < bestT) {
          bestT = t;
          hitKind = 'ball';
          hitBall = b;
        }
      }

      // 2. Swept circle vs Brass Bumper Pin
      if (this.bumper) {
        const sumR = R + this.bumper.radius;
        const fx = curX - this.bumper.x;
        const fz = curZ - this.bumper.z;
        const bDot = fx * dirX + fz * dirZ;
        const cVal = fx * fx + fz * fz - sumR * sumR;
        const disc = bDot * bDot - cVal;
        if (disc >= 0) {
          const t = -bDot - Math.sqrt(disc);
          if (t > 0.001 && t < bestT) {
            bestT = t;
            hitKind = 'bumper';
            hitBall = null;
            const hx = curX + dirX * t;
            const hz = curZ + dirZ * t;
            const nl = Math.hypot(hx - this.bumper.x, hz - this.bumper.z) || 1;
            hitNormalX = (hx - this.bumper.x) / nl;
            hitNormalZ = (hz - this.bumper.z) / nl;
          }
        }
      }

      // 3. Swept circle vs 4 inner rail planes
      const maxX = TABLE_HALF_W - R;
      const maxZ = TABLE_HALF_D - R;
      const planes = [
        { t: dirX < -1e-6 ? (-maxX - curX) / dirX : Infinity, nx: 1, nz: 0 },
        { t: dirX > 1e-6 ? (maxX - curX) / dirX : Infinity, nx: -1, nz: 0 },
        { t: dirZ < -1e-6 ? (-maxZ - curZ) / dirZ : Infinity, nx: 0, nz: 1 },
        { t: dirZ > 1e-6 ? (maxZ - curZ) / dirZ : Infinity, nx: 0, nz: -1 },
      ];
      for (const pl of planes) {
        if (pl.t > 0.001 && pl.t < bestT) {
          bestT = pl.t;
          hitKind = 'rail';
          hitBall = null;
          hitNormalX = pl.nx;
          hitNormalZ = pl.nz;
        }
      }

      const endX = curX + dirX * bestT;
      const endZ = curZ + dirZ * bestT;
      cuePath.push({ x: endX, z: endZ });

      // Check if rail impact actually lands inside a pocket mouth
      if (hitKind === 'rail') {
        for (const p of POCKETS) {
          if (Math.hypot(endX - p.x, endZ - p.z) < this.getPocketDropRadius(p) + 0.025) {
            hitKind = 'pocket';
            hitPocketId = p.id;
            break;
          }
        }
      }

      if (hitKind === 'ball' && hitBall) {
        // Compute honest target ball deflection line!
        const tdx = hitBall.x - endX;
        const tdz = hitBall.z - endZ;
        const tlen = Math.hypot(tdx, tdz) || 1;
        const tnx = tdx / tlen;
        const tnz = tdz / tlen;
        const targetLen = this.hasRelic('ricochet_chalk') ? 0.95 : 0.62;
        const targetEnd = this.traceSimpleRay(hitBall.x, hitBall.z, tnx, tnz, targetLen, hitBall.radius);
        return {
          cuePath,
          ghostPos: { x: endX, z: endZ },
          targetPath: [{ x: hitBall.x, z: hitBall.z }, targetEnd],
          hitKind: 'ball',
          hitBallId: hitBall.id,
          hitPocketId: null,
        };
      }

      if (hitKind === 'pocket' || hitKind === 'none') {
        return {
          cuePath,
          ghostPos: { x: endX, z: endZ },
          targetPath: null,
          hitKind,
          hitBallId: null,
          hitPocketId,
        };
      }

      // Reflect for next segment using exact cushion restitution so bank previews are 100% honest!
      const dot = dirX * hitNormalX + dirZ * hitNormalZ;
      const bounceE = hitKind === 'bumper' ? RESTITUTION_BUMPER : RESTITUTION_RAIL;
      const rx = dirX - (1 + bounceE) * dot * hitNormalX;
      const rz = dirZ - (1 + bounceE) * dot * hitNormalZ;
      const rlen = Math.hypot(rx, rz) || 1;
      dirX = rx / rlen;
      dirZ = rz / rlen;
      curX = endX + hitNormalX * 0.002;
      curZ = endZ + hitNormalZ * 0.002;

      if (seg === maxBounces - 1) {
        // Add a crisp short rebound stub so player sees the bank angle!
        const stubLen = this.hasRelic('ricochet_chalk') ? 0.55 : 0.28;
        const stubEnd = this.traceSimpleRay(curX, curZ, dirX, dirZ, stubLen, R);
        cuePath.push(stubEnd);
        return {
          cuePath,
          ghostPos: { x: endX, z: endZ },
          targetPath: null,
          hitKind,
          hitBallId: null,
          hitPocketId: null,
        };
      }
    }

    return {
      cuePath,
      ghostPos: null,
      targetPath: null,
      hitKind: 'none',
      hitBallId: null,
      hitPocketId: null,
    };
  }

  private traceSimpleRay(ox: number, oz: number, dx: number, dz: number, maxLen: number, r: number): Vec2 {
    const maxX = TABLE_HALF_W - r;
    const maxZ = TABLE_HALF_D - r;
    let bestT = maxLen;
    if (dx < -1e-6) bestT = Math.min(bestT, (-maxX - ox) / dx);
    if (dx > 1e-6) bestT = Math.min(bestT, (maxX - ox) / dx);
    if (dz < -1e-6) bestT = Math.min(bestT, (-maxZ - oz) / dz);
    if (dz > 1e-6) bestT = Math.min(bestT, (maxZ - oz) / dz);
    bestT = Math.max(0.02, bestT);
    return { x: ox + dx * bestT, z: oz + dz * bestT };
  }
}

function roundMult(v: number): number {
  return Math.round(v * 100) / 100;
}
