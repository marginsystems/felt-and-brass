import type { AimPrediction, BallState, Vec2 } from './billiards-sim.ts';
import type { Contact } from './contact.ts';
import { STOP_SPEED_EPS } from './constants.ts';

function point(b: Vec2): Vec2 {
  return { x: b.x, z: b.z };
}

/** Keep exact impacts and sample the curves between them at 3 cm intervals. */
class Track {
  readonly points: Vec2[];
  remaining: number;
  ball: BallState;

  constructor(ball: BallState, length: number) {
    this.ball = ball;
    this.points = [point(ball)];
    this.remaining = length;
  }

  sample(force = false): void {
    if (this.remaining <= 0) return;
    const b = this.ball;
    const prev = this.points[this.points.length - 1];
    const dx = b.x - prev.x, dz = b.z - prev.z;
    // Most 240 Hz steps are shorter than the sample interval. Bound the
    // distance first, keeping exact lengths at stops, impacts and crossings.
    const stopped = b.potted || b.shattered ||
      (Math.abs(b.vx) <= STOP_SPEED_EPS && Math.abs(b.vz) <= STOP_SPEED_EPS &&
       Math.hypot(b.vx, b.vz) <= STOP_SPEED_EPS && Math.hypot(b.wx, b.wz) * b.radius <= STOP_SPEED_EPS);
    const interval = Math.min(0.03, this.remaining);
    if (!force && !stopped && Math.abs(dx) + Math.abs(dz) < interval) return;
    const d = Math.hypot(dx, dz);
    if (d > 0 && (force || stopped || d >= interval)) {
      const fraction = Math.min(1, this.remaining / d);
      this.points.push({ x: prev.x + dx * fraction, z: prev.z + dz * fraction });
      this.remaining -= d;
    }
    if (stopped) this.remaining = 0;
  }
}

/** Listen only on an isolated shot copy. Stop a line at a second ball so a
 * crowded rack never gets a fictitious aim ray right through the next ball. */
export class ShotGuide {
  private cue: Track;
  private leave: Track | null = null;
  private target: Track | null = null;
  private chalk: boolean;
  private practice: boolean;
  private review: boolean;
  private rebounds = 0;
  readonly result: AimPrediction;

  constructor(cue: BallState, chalk: boolean, practice: boolean, review = false) {
    this.review = review;
    this.chalk = chalk;
    this.practice = practice;
    this.cue = new Track(cue, Infinity);
    this.result = {
      cuePath: this.cue.points, ghostPos: null, targetPath: null, leavePath: null,
      hitKind: 'none', hitBallId: null, hitPocketId: null, targetPocketId: null,
    };
  }

  contact(hit: Contact): void {
    const { ball, other, kind } = hit;
    if (this.target && this.leave) {
      for (const path of [this.target, this.leave]) {
        if (ball !== path.ball && other !== path.ball) continue;
        path.sample(true);
        if (other && !this.review) path.remaining = 0;
      }
      return;
    }
    const cue = this.cue.ball;
    if (ball !== cue && other !== cue) return;
    this.cue.sample(true);
    if (this.cue.remaining <= 0) return;
    this.result.ghostPos = point(cue);
    this.result.hitKind = kind;
    const object = ball === cue ? other : ball;
    if (object) {
      this.result.hitBallId = object.id;
      this.target = new Track(object, this.review ? Infinity : this.practice ? 3.2 : this.chalk ? 1.55 : 0.84);
      this.result.targetPath = this.target.points;
      this.leave = new Track(cue, this.review ? Infinity : this.practice ? 2.50 : this.chalk ? 0.80 : 0.45);
      this.result.leavePath = this.leave.points;
      this.cue.remaining = 0;
    } else if (!this.review && ++this.rebounds >= (this.practice || this.chalk ? 2 : 1)) {
      this.cue.remaining = Math.min(this.cue.remaining, this.practice || this.chalk ? 0.55 : 0.28);
    }
  }

  /** Returns true when the visible part of the preview is complete. */
  sample(finalTick: boolean): boolean {
    const cue = this.leave ?? this.cue;
    if (cue.remaining > 0 && cue.ball.potted) {
      this.result.hitPocketId = cue.ball.pocketId;
      if (!this.leave) {
        this.result.hitKind = 'pocket';
        this.result.ghostPos = point(cue.ball);
      }
    }
    if (this.target && this.target.remaining > 0 && this.target.ball.potted) {
      this.result.targetPocketId = this.target.ball.pocketId;
    }
    cue.sample(finalTick);
    this.target?.sample(finalTick);
    return cue.remaining <= 0 && (!this.target || this.target.remaining <= 0);
  }
}
