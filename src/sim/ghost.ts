import { BilliardsSim, type SimEvent, type Vec2 } from './billiards-sim.ts';
import { BALL_RADIUS, JAW_KNUCKLES, JAW_KNUCKLE_R, POCKETS, TABLE_HALF_D, TABLE_HALF_W } from './constants.ts';
import { SeededRng } from './prng.ts';

const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);

export function canPlace(sim: BilliardsSim, point: Vec2): boolean {
  if (!(Math.abs(point.x) <= TABLE_HALF_W - BALL_RADIUS && Math.abs(point.z) <= TABLE_HALF_D - BALL_RADIUS)) return false;
  return !POCKETS.some(p => distance(p, point) < p.radius + BALL_RADIUS)
    && !JAW_KNUCKLES.some(j => distance(j, point) < BALL_RADIUS + JAW_KNUCKLE_R)
    && !sim.balls.some(b => b.kind !== 'cue' && !b.potted && distance(b, point) < b.radius + BALL_RADIUS + 0.002);
}

/**
 * Three-ball rotation. Start with the cue in hand on an open table. One miss,
 * scratch, wrong first contact or out-of-order pot costs the entire rack.
 */
export class GhostMatch {
  player = 0;
  ghost = 0;
  next = 1;
  placing = true;
  message = '';
  private first: number | null = null;
  private potted: number[] = [];
  private scratch = false;
  private rng: SeededRng;

  constructor(seed: number) {
    this.rng = new SeededRng(seed);
  }

  get complete(): boolean { return this.player >= 3 || this.ghost >= 3; }

  rack(): BilliardsSim {
    this.next = 1;
    this.message = '';
    this.placing = true;
    this.beginShot();
    const sim = new BilliardsSim(this.rng.int(1, 0x7fffffff));
    sim.bumper = sim.goldenPocketId = null;
    sim.anteSpec = { ...sim.anteSpec, goldenPocket: false, targetScore: Infinity };
    sim.shotsRemaining = 3;
    const cue = sim.getCueBall();
    sim.balls = [cue];
    // Separate the three lanes so a rack never opens with frozen balls.
    const lanes = this.rng.shuffle([-0.83, 0, 0.83]);
    const spots = lanes.map(x => ({ x: x + this.rng.range(-0.17, 0.17), z: this.rng.range(-0.42, 0.42) }));
    spots.forEach((p, i) => {
      sim.balls.push({ ...cue, ...p, kind: 'solid', id: i + 1, number: i + 1 });
    });
    cue.x = -Math.sign(spots[0].x) * 0.4;
    cue.z = 0;
    return sim;
  }

  beginShot(): void {
    this.first = null;
    this.potted = [];
    this.scratch = false;
  }

  record(ev: SimEvent): void {
    if (this.message) return;
    if (ev.type === 'ball_hit' && this.first === null && (ev.ballA === 0 || ev.ballB === 0)) {
      this.first = ev.ballA || ev.ballB;
    } else if (ev.type === 'pocket_pot') this.potted.push(ev.ballId);
    else if (ev.type === 'scratch') this.scratch = true;
    else if (ev.type === 'shot_settled') {
      if (this.scratch) this.message = 'Scratch. The ghost takes the rack.';
      else if (this.first === null) this.message = 'No contact. The ghost takes the rack.';
      else if (this.first !== this.next) this.message = `Wrong first contact. Hit the ${this.next} first.`;
      else if (!this.potted.length) this.message = 'Missed pot. The ghost takes the rack.';
      else if (this.potted.some((n, i) => n !== this.next + i)) this.message = 'Out of order. The ghost takes the rack.';
      if (this.message) this.ghost++;
      else {
        this.next += this.potted.length;
        if (this.next > 3) {
          this.player++;
          this.message = 'Clean run-out. You take the rack.';
        }
      }
    }
  }
}
