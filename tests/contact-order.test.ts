import assert from 'node:assert/strict';
import test from 'node:test';
import { BilliardsSim, type BallState } from '../src/sim/billiards-sim.ts';
import { BALL_RADIUS as R, SUBSTEP_DT, TABLE_HALF_W } from '../src/sim/constants.ts';
import { impact, nextContact, separateOverlaps } from '../src/sim/contact.ts';

const resting = new BilliardsSim().getCueBall();
function ball(id: number, x: number, vx = 0): BallState {
  return { ...resting, id, number: id, kind: id === 0 ? 'cue' : 'solid', x, z: 0, vx };
}

test('a moving ball can hit a resting ball on either side of it in the array', () => {
  const mover = ball(0, 0, 1);
  const target = ball(1, 2 * R + 0.002);
  const far = ball(2, 0.8);
  const forward = nextContact([mover, far, target], null, SUBSTEP_DT);
  const reverse = nextContact([target, far, mover], null, SUBSTEP_DT);
  assert.ok(forward && reverse);
  assert.equal(forward.ball, mover);
  assert.equal(forward.other, target);
  assert.equal(reverse.ball, target);
  assert.equal(reverse.other, mover);
  assert.ok(Math.abs(forward.time - 0.002) < 1e-12);
  assert.equal(reverse.time, forward.time);
  assert.equal(reverse.nx, -forward.nx);
});

test('spin alone cannot close a gap, but resting overlaps still separate', () => {
  const a = ball(0, 0);
  const b = ball(1, R);
  b.wx = 17;
  b.wy = 35;
  const balls = [a, b];
  assert.equal(nextContact(balls, null, SUBSTEP_DT), null);
  separateOverlaps(balls);
  assert.ok(Math.abs(b.x - a.x - 2 * R) < 1e-12);
  assert.equal(nextContact(balls, null, SUBSTEP_DT), null);
});

test('a slow Z-only mover still reaches the bumper with inactive balls behind it', () => {
  const mover = ball(0, 0);
  mover.vz = -0.001;
  const bumper = { x: 0, z: -(2 * R + 0.000002), radius: R, pulse: 0 };
  const removed = { ...ball(1, 2 * R, -1), shattered: true };
  const hit = nextContact([mover, removed, ball(2, 0.7)], bumper, SUBSTEP_DT);
  assert.ok(hit);
  assert.equal(hit.kind, 'bumper');
  assert.equal(hit.ball, mover);
  assert.ok(Math.abs(hit.time - 0.002) < 1e-12);
});

test('simultaneous rail and ball hits retain the last contact in traversal order', () => {
  const rail = ball(0, TABLE_HALF_W - R, 1);
  const mover = ball(1, 0, 1);
  const target = ball(2, 2 * R);
  const tail = ball(3, -0.8);
  const pairLast = nextContact([rail, mover, target, tail], null, SUBSTEP_DT);
  assert.equal(pairLast?.time, 0);
  assert.equal(pairLast?.ball, mover);
  assert.equal(pairLast?.other, target);
  const railLast = nextContact([mover, target, rail, tail], null, SUBSTEP_DT);
  assert.equal(railLast?.time, 0);
  assert.equal(railLast?.kind, 'rail');
  assert.equal(railLast?.ball, rail);
});

test('an impact wakes the next ball in a chain during the same tick', () => {
  const a = ball(0, 0, 1);
  const b = ball(1, 2 * R);
  const c = ball(2, 4 * R + 0.001);
  const balls = [a, b, c];
  const first = nextContact(balls, null, SUBSTEP_DT);
  assert.ok(first && first.time === 0 && first.ball === a && first.other === b);
  impact(a, b, first.nx, first.nz);
  const second = nextContact(balls, null, SUBSTEP_DT);
  assert.ok(second && second.time > 0 && second.time < SUBSTEP_DT);
  assert.equal(second.ball, b);
  assert.equal(second.other, c);
});
