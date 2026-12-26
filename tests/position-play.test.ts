import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BilliardsSim, type BallState } from '../src/sim/billiards-sim.ts';
import { impact, separateOverlaps } from '../src/sim/contact.ts';
import { REMIX } from '../src/remix.config.ts';
import { BALL_RADIUS as R, SUBSTEP_DT, TABLE_HALF_W, TIP_OFFSET } from '../src/sim/constants.ts';

function layout() {
  const sim = new BilliardsSim();
  const cue = sim.getCueBall();
  const target: BallState = { ...cue, kind: 'solid', id: 1, number: 1, x: 0, z: 0, baseChips: 100 };
  sim.balls = [cue, target];
  return { sim, cue, target };
}

function close(actual: number, expected: number, tolerance = 1e-8): void {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} should be close to ${expected}`);
}

function finish(sim: BilliardsSim, hz = 60) {
  for (let tick = 0; tick < hz * 20 && sim.phase === 'shooting'; ++tick) sim.step(1 / hz);
  assert.notEqual(sim.phase, 'shooting', 'shot did not settle');
  return sim.drainEvents();
}

test('solids, stripes and the eight have distinct regulation numbers', () => {
  const sim = new BilliardsSim();
  for (let ante = 1; ante <= 10; ++ante) {
    sim.setupAnte(ante);
    assert.equal(new Set(sim.balls.map(b => b.number)).size, sim.balls.length);
    for (const b of sim.balls) {
      if (b.kind === 'solid') assert.ok(b.number >= 1 && b.number <= 7);
      if (b.kind === 'stripe') assert.ok(b.number >= 9 && b.number <= 15);
      if (b.kind === 'iron8') assert.equal(b.number, 8);
    }
  }
});

test('a full-power thin cut uses the instant of contact, independent of step alignment', () => {
  for (const offset of [0, 0.005, 0.012, 0.023]) {
    const { sim, cue, target } = layout();
    cue.x = -0.42 - offset;
    target.z = R * 1.95;
    const contactX = -Math.sqrt((2 * R) ** 2 - target.z ** 2);
    const guide = sim.predictShot(0, 1);
    assert.equal(guide.hitBallId, target.id);
    close(guide.ghostPos!.x, contactX);
    sim.strike({ angle: 0, power: 1, topSpin: 0, sideSpin: 0 });
    for (let i = 0; i < 30; ++i) sim.step(SUBSTEP_DT);
    const event = sim.drainEvents().find(e => e.type === 'ball_hit');
    assert.ok(event);
    close(event.x * 2, contactX);
  }
});

test('separating contact corrects overlap without a second impact', () => {
  const { cue, target } = layout();
  cue.x = -R;
  cue.vx = -0.5;
  target.vx = 0.2;
  target.mass = 2;
  separateOverlaps([cue, target]);
  close(target.x - cue.x, 2 * R);
  close(cue.x + 2 * target.x, -R);
  assert.equal(impact(cue, target, 1, 0), 0);
  close(cue.vx, -0.5);
  close(target.vx, 0.2);
  separateOverlaps([cue], { x: cue.x, z: cue.z, radius: 0.044, pulse: 0 });
  close(cue.x, -R - 2 * R / 3 + R + 0.044);
  close(cue.vx, -0.5);
});

test('cut throw, gearing English and spin transfer share one symmetric contact impulse', () => {
  const collision = (speed: number, spin: number, rolling = false, reverse = false) => {
    const { cue, target } = layout();
    cue.x = -2 * R;
    cue.vx = 1.4;
    cue.vz = speed;
    cue.wy = spin / R;
    cue.wz = rolling ? -cue.vx / R : 0;
    if (reverse) impact(target, cue, -1, 0);
    else impact(cue, target, 1, 0);
    close(cue.vx + target.vx, 1.4);
    close(cue.vz + target.vz, speed);
    return { cue, target };
  };
  const stun = collision(0.65, 0);
  assert.ok(stun.target.vz > 0);
  assert.ok(stun.target.vz > collision(0.65, 0, true).target.vz);
  close(collision(0.65, 0.65).target.vz, 0);
  const right = collision(0, 0.7);
  assert.ok(right.target.vz < 0 && right.target.wy < 0);
  assert.ok(right.cue.wy < 0.7 / R && right.cue.wy > 0);
  close(right.target.vz, -collision(0, -0.7).target.vz);
  close(right.target.vz, collision(0, 0.7, false, true).target.vz);
});

test('running English opens the rebound, check English shortens it and slip spins the ball', () => {
  const bounce = (spin: number) => {
    const { cue } = layout();
    cue.vx = 2;
    cue.vz = 0.8;
    cue.wy = spin;
    impact(cue, null, 1, 0);
    assert.ok(cue.vx < 0);
    return cue;
  };
  const plain = bounce(0);
  assert.ok(plain.wy > 0);
  assert.ok(bounce(70).vz > plain.vz);
  assert.ok(bounce(-70).vz < plain.vz);
});

test('a stop shot needs low tip at distance, and a drawing ball may reverse after the pot', () => {
  const shoot = (topSpin: number) => {
    const { sim, cue, target } = layout();
    cue.x = 0;
    cue.z = -0.11;
    target.z = -0.55;
    const shot = { angle: -Math.PI / 2, power: 0.55, topSpin, sideSpin: 0 };
    const guide = sim.predictShot(shot.angle, shot.power, topSpin, 0);
    assert.equal(guide.targetPocketId, 'side_t');
    assert.ok(guide.leavePath);
    sim.strike(shot);
    finish(sim);
    assert.equal(target.pocketId, guide.targetPocketId);
    return { sim, cue, guide };
  };
  const stop = shoot(-0.23);
  close(stop.cue.z, stop.guide.ghostPos!.z, 0.03);
  const draw = shoot(-0.75);
  assert.ok(draw.cue.z > -0.30 && !draw.sim.scratchedThisShot);
  assert.ok(draw.guide.leavePath!.at(-1)!.z > -0.30);
  const follow = shoot(0.50);
  assert.equal(follow.sim.scratchedThisShot, true);
  assert.equal(follow.guide.hitPocketId, 'side_t');
});

test('a soft shot falls short, a firm shot meets the ball and moving it invalidates the guide', () => {
  const { sim, cue, target } = layout();
  cue.x = -0.9;
  target.x = 0.7;
  const before = structuredClone(sim.balls);
  const soft = sim.predictShot(0, 0.05);
  assert.equal(soft.hitKind, 'none');
  assert.equal(soft.ghostPos, null);
  assert.ok(soft.cuePath.at(-1)!.x < target.x - 0.3);
  const firm = sim.predictShot(0, 0.9);
  assert.equal(firm.hitBallId, 1);
  assert.deepEqual(sim.balls, before);
  assert.equal(sim.shotIndexInRack, 0);
  assert.equal(sim.phase, 'aiming');
  assert.deepEqual(sim.drainEvents(), []);
  target.z = 0.12;
  assert.equal(sim.predictShot(0, 0.9).hitKind, 'rail');
});

test('a spinning rail prediction reaches the precise cushion and follows the live ball', () => {
  for (const side of [-1, 1]) {
    const { sim, cue } = layout();
    sim.balls = [cue];
    cue.x = 0.8;
    const guide = sim.predictShot(0, 0.55, 0, side);
    assert.equal(guide.hitKind, 'rail');
    close(guide.ghostPos!.x, TABLE_HALF_W - R);
    const travel = TABLE_HALF_W - R - 0.8;
    close(guide.ghostPos!.z, -side * travel * R * TIP_OFFSET / REMIX.shot.pivotLength);
    const end = guide.cuePath.at(-1)!;
    assert.ok(end.z * side > 0.02);
    sim.strike({ angle: 0, power: 0.55, topSpin: 0, sideSpin: side });
    for (let i = 0; i < 240; ++i) {
      sim.step(SUBSTEP_DT);
      if (cue.railBounces > 0 && cue.x <= end.x) break;
    }
    close(cue.z, end.z, 0.005);
  }
});

test('a fixed stroke has identical results at 30, 60, 120 and 144 Hz', () => {
  const shot = { angle: -0.013, power: 0.82, topSpin: 0.15, sideSpin: 0.70 };
  const play = (hz: number) => {
    const sim = new BilliardsSim(0x417);
    sim.addRelic('split_mercury');
    sim.addRelic('cast_iron_break');
    const prediction = sim.predictShot(shot.angle, shot.power, shot.topSpin, shot.sideSpin);
    assert.equal(sim.mercuryUsedThisRack, false);
    assert.equal(sim.castIronUsedThisShot, false);
    sim.strike(shot);
    const events = finish(sim, hz);
    assert.equal(events.find(e => e.type === 'ball_hit')?.ballB, prediction.hitBallId);
    const settled = sim.balls.map(({ id, x, z, pocketId }) => ({ id, x, z, pocketId }));
    return { events, settled, score: sim.totalScore };
  };
  const reference = play(30);
  for (const hz of [60, 120, 144]) assert.deepEqual(play(hz), reference);
});

test('jaw deflections and the extended practice guide agree with a live pot', () => {
  const { sim, cue, target } = layout();
  target.x = 0.5;
  cue.x = 0.068;
  const jaw = sim.predictShot(-Math.PI / 2, 0.6);
  assert.equal(jaw.hitKind, 'rail');
  assert.ok(jaw.ghostPos!.z > -0.605);

  cue.x = target.x = 0;
  cue.z = 0.53;
  target.z = 0.31;
  const shot = { angle: -Math.PI / 2, power: 0.45, topSpin: -0.22, sideSpin: 0 };
  const short = sim.predictShot(shot.angle, shot.power, shot.topSpin, 0);
  const extended = sim.predictShot(shot.angle, shot.power, shot.topSpin, 0, true);
  assert.equal(short.targetPocketId, null);
  assert.equal(extended.targetPocketId, 'side_t');
  sim.strike(shot);
  finish(sim);
  assert.equal(target.pocketId, extended.targetPocketId);
});

test('magnetic clusters settle without repeating a bank or carrying spin into the next shot', () => {
  const sim = new BilliardsSim(65573);
  sim.relics = ['brass_bumper', 'parlor_insurance', 'ricochet_chalk', 'split_mercury',
    'lodestone_core', 'crystal_rack', 'cast_iron_break', 'gilded_jaws'];
  sim.setupAnte(6);
  sim.strike({
    angle: -0.4066829141229391, power: 0.5359874312835745,
    topSpin: 0.45917779859155416, sideSpin: 0.557114842813462,
  });
  const events = finish(sim);
  assert.ok(events.some(e => e.type === 'rail_hit'));
  for (const b of sim.balls) {
    assert.ok(b.railBounces < 10, `unexpected bank count ${b.railBounces} for ball ${b.id}`);
    assert.equal(Math.hypot(b.wx, b.wy, b.wz, b.vx, b.vz), 0);
  }
});
