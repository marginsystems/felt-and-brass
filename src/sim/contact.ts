import type { BallState, BumperPin, Vec2 } from './billiards-sim.ts';
import {
  JAW_GAP_CORNER, JAW_GAP_SIDE, JAW_KNUCKLE_R, JAW_KNUCKLES, MU_CUSHION,
  RESTITUTION_BALL, RESTITUTION_RAIL, TABLE_HALF_D, TABLE_HALF_W,
} from './constants.ts';

export interface Contact {
  time: number;
  ball: BallState;
  other: BallState | null;
  kind: 'ball' | 'rail' | 'bumper';
  // Outward from the ball, towards the other ball or cushion.
  nx: number;
  nz: number;
}

const EPSILON = 1e-8;

/** Earliest intersection of two moving discs in [0, limit]. Relative motion is linear
 * between changes in velocity at a fixed cloth tick or a rigid impact. */
function sweep(
  a: BallState, b: Vec2, radius: number, vx: number, vz: number, limit: number,
): number {
  const dx = b.x - a.x, dz = b.z - a.z;
  if (Math.abs(dx) > radius + Math.abs(vx) * limit ||
      Math.abs(dz) > radius + Math.abs(vz) * limit) return Infinity;
  const closing = dx * vx + dz * vz;
  if (closing <= EPSILON) return Infinity;
  const gap = dx * dx + dz * dz - radius * radius;
  if (gap <= 0) return 0;
  const disc = closing * closing - (vx * vx + vz * vz) * gap;
  return disc > 0 ? gap / (closing + Math.sqrt(disc)) : Infinity;
}

function circleContact(
  time: number, kind: Contact['kind'], ball: BallState, center: Vec2, other: BallState | null,
): Contact {
  const dx = center.x - ball.x + ((other?.vx ?? 0) - ball.vx) * time;
  const dz = center.z - ball.z + ((other?.vz ?? 0) - ball.vz) * time;
  const d = Math.hypot(dx, dz);
  return { time, kind, ball, other, nx: dx / d, nz: dz / d };
}

function separatePin(a: BallState, pin: Vec2, radius: number): void {
  const dx = a.x - pin.x, dz = a.z - pin.z;
  const clearance = a.radius + radius;
  if (dx * dx + dz * dz >= clearance * clearance - 1e-12) return;
  const d = Math.hypot(dx, dz);
  a.x = pin.x + clearance * (d ? dx / d : 1);
  a.z = pin.z + clearance * (d ? dz / d : 0);
}

/** Velocity-independent separation for spawned shards and the Mercury twin. */
export function separateOverlaps(balls: BallState[], bumper: BumperPin | null = null): void {
  for (let i = 0; i < balls.length; ++i) {
    const a = balls[i];
    for (let j = i + 1; j < balls.length; ++j) {
      const b = balls[j];
      const dx = b.x - a.x, dz = b.z - a.z, radius = a.radius + b.radius;
      if (dx * dx + dz * dz >= radius * radius - 1e-12) continue;
      const d = Math.hypot(dx, dz);
      const nx = d ? dx / d : 1, nz = d ? dz / d : 0;
      const shift = (radius - d) / (a.mass + b.mass);
      a.x -= nx * shift * b.mass;
      a.z -= nz * shift * b.mass;
      b.x += nx * shift * a.mass;
      b.z += nz * shift * a.mass;
    }
    if (bumper) separatePin(a, bumper, bumper.radius);
    if (Math.abs(a.x) >= TABLE_HALF_W - a.radius - JAW_KNUCKLE_R ||
        Math.abs(a.z) >= TABLE_HALF_D - a.radius - JAW_KNUCKLE_R) {
      for (const jaw of JAW_KNUCKLES) separatePin(a, jaw, JAW_KNUCKLE_R);
    }
  }
}

/** Search the remainder of one tick, including the pocket jaws. A 6.35 m/s break
 * covers 26 mm per tick, enough to change a thin cut by many degrees if the
 * contact normal is evaluated at the end of the tick. */
export function nextContact(balls: BallState[], bumper: BumperPin | null, limit: number): Contact | null {
  // Recheck after every impact. A stationary suffix cannot collide with
  // itself or a cushion, but earlier balls can still hit any ball in it.
  let lastMover = balls.length - 1;
  while (lastMover >= 0) {
    const b = balls[lastMover];
    if (!b.shattered && !b.potted && (b.vx !== 0 || b.vz !== 0)) break;
    --lastMover;
  }
  let hit: Contact | null = null;
  for (let i = 0; i <= lastMover; ++i) {
    const a = balls[i];
    if (a.shattered || a.potted) continue;
    for (let j = i + 1; j < balls.length; ++j) {
      const b = balls[j];
      if (b.shattered || b.potted) continue;
      // Most pairs are stationary while the cue crosses the table. Equal
      // velocities cannot close a gap during this constant-velocity sweep.
      if (a.vx === b.vx && a.vz === b.vz) continue;
      const time = sweep(a, b, a.radius + b.radius, a.vx - b.vx, a.vz - b.vz, limit);
      if (time <= limit) {
        hit = circleContact(time, 'ball', a, b, b);
        limit = time;
      }
    }

    if (a.vx === 0 && a.vz === 0) continue;
    if (bumper) {
      const time = sweep(a, bumper, a.radius + bumper.radius, a.vx, a.vz, limit);
      if (time <= limit) {
        hit = circleContact(time, 'bumper', a, bumper, null);
        limit = time;
      }
    }

    const maxX = TABLE_HALF_W - a.radius, maxZ = TABLE_HALF_D - a.radius;
    if (Math.abs(a.x) + Math.abs(a.vx) * limit < maxX - JAW_KNUCKLE_R &&
        Math.abs(a.z) + Math.abs(a.vz) * limit < maxZ - JAW_KNUCKLE_R) continue;

    for (const jaw of JAW_KNUCKLES) {
      const time = sweep(a, jaw, a.radius + JAW_KNUCKLE_R, a.vx, a.vz, limit);
      if (time <= limit) {
        hit = circleContact(time, 'rail', a, jaw, null);
        limit = time;
      }
    }
    if (Math.abs(a.vx) > EPSILON) {
      const nx = Math.sign(a.vx);
      const time = Math.max(0, (nx * maxX - a.x) / a.vx);
      if (time <= limit && Math.abs(a.z + time * a.vz) <= TABLE_HALF_D - JAW_GAP_CORNER) {
        hit = { time, kind: 'rail', ball: a, other: null, nx, nz: 0 };
        limit = time;
      }
    }
    if (Math.abs(a.vz) > EPSILON) {
      const nz = Math.sign(a.vz);
      const time = Math.max(0, (nz * maxZ - a.z) / a.vz);
      const x = Math.abs(a.x + time * a.vx);
      if (time <= limit && x <= TABLE_HALF_W - JAW_GAP_CORNER && x >= JAW_GAP_SIDE) {
        hit = { time, kind: 'rail', ball: a, other: null, nx: 0, nz };
        limit = time;
      }
    }
  }
  return hit;
}

/** XZ table, with vertical center motion constrained. The surface slip at
 * contact includes rolling spin and both balls' English. A rolling ball throws
 * less than a sliding stun ball. Friction cannot reverse slip during contact.
 * See Alciatore, TP A.17, https://drdavepoolinfo.com/technical_proofs/new/TP_A-17.pdf
 * and Mathavan, https://drdavepoolinfo.com/physics_articles/Mathavan_IMechE_2010.pdf
 */
export function impact(a: BallState, b: BallState | null, nx: number, nz: number): number {
  const vx = a.vx - (b?.vx ?? 0), vz = a.vz - (b?.vz ?? 0);
  const speed = nx * vx + nz * vz;
  if (speed <= 0) return 0;
  const invSum = 1 / a.mass + (b ? 1 / b.mass : 0);
  const normal = speed * (1 + (b ? RESTITUTION_BALL : RESTITUTION_RAIL)) / invSum;

  const slip = -nz * vx + nx * vz - a.radius * a.wy - (b ? b.radius * b.wy : 0);
  const vertical = a.radius * (a.wz * nx - a.wx * nz)
    + (b ? b.radius * (b.wz * nx - b.wx * nz) : 0);
  const surfaceSpeed = Math.hypot(slip, vertical);
  const friction = b ? 0.009951 + 0.108 * Math.exp(-0.77 * surfaceSpeed) : MU_CUSHION;
  // I = 2/5 mR². Translation and torque change slip by (1 + 5/2) J / m.
  const grip = Math.min(1 / (3.5 * invSum), friction * normal / Math.max(EPSILON, surfaceSpeed));
  const tangent = grip * slip, up = grip * vertical;
  const jx = normal * nx - tangent * nz, jz = normal * nz + tangent * nx;
  a.vx -= jx / a.mass;
  a.vz -= jz / a.mass;
  spinImpulse(a, nx, nz, tangent, up);
  if (b) {
    b.vx += jx / b.mass;
    b.vz += jz / b.mass;
    // Opposite impulse at the opposite pole gives the same torque sign.
    spinImpulse(b, nx, nz, tangent, up);
  }
  return speed;
}

function spinImpulse(ball: BallState, nx: number, nz: number, tangent: number, up: number): void {
  const factor = 2.5 / (ball.mass * ball.radius);
  ball.wy += tangent * factor;
  ball.wx += nz * up * factor;
  ball.wz -= nx * up * factor;
}
