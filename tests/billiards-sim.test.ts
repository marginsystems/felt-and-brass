import test from 'node:test';
import assert from 'node:assert/strict';

import { BilliardsSim } from '../src/sim/billiards-sim.ts';
import {
  BALL_RADIUS,
  POCKETS,
  RESTITUTION_RAIL,
  TABLE_HALF_D,
  TABLE_HALF_W,
} from '../src/sim/constants.ts';
import { getDailyParlorSeed } from '../src/sim/prng.ts';

function runUntilSettled(sim: BilliardsSim, maxSeconds = 12): ReturnType<BilliardsSim['drainEvents']> {
  const allEvents: ReturnType<BilliardsSim['drainEvents']> = [];
  const step = 1 / 60;
  for (let t = 0; t < maxSeconds; t += step) {
    sim.step(step);
    allEvents.push(...sim.drainEvents());
    if (sim.phase !== 'shooting') break;
  }
  return allEvents;
}

test('full-power break conserves bounds with zero tunneling and scatters rack cleanly', () => {
  const sim = new BilliardsSim(0x1898aa01);
  const ok = sim.strike({ angle: 0.0, power: 1.0, topSpin: 0.2, sideSpin: 0.0 });
  assert.equal(ok, true);

  const events = runUntilSettled(sim, 14);
  const ballHits = events.filter((e) => e.type === 'ball_hit');
  assert.ok(ballHits.length >= 6, `Expected vigorous break impacts, got ${ballHits.length}`);

  // Every non-potted ball must remain strictly inside table bounds!
  for (const b of sim.balls) {
    if (b.potted || b.shattered) continue;
    assert.ok(
      Math.abs(b.x) <= TABLE_HALF_W - b.radius + 0.025,
      `Ball ${b.id} escaped X bounds: ${b.x}`,
    );
    assert.ok(
      Math.abs(b.z) <= TABLE_HALF_D - b.radius + 0.025,
      `Ball ${b.id} escaped Z bounds: ${b.z}`,
    );
  }
});

test('direct pocket shot pots target ball and awards live score', () => {
  const sim = new BilliardsSim(0x2026);
  const cue = sim.getCueBall();
  // Keep only cue + 1 target lined up directly for top-right corner pocket
  const target = sim.balls[1];
  target.kind = 'solid';
  target.baseChips = 100;
  target.x = 1.05;
  target.z = -0.45;
  for (let i = 2; i < sim.balls.length; i++) {
    sim.balls[i].potted = true;
  }
  const pocket = POCKETS.find((p) => p.id === 'corner_tr')!;
  const dx = pocket.x - target.x;
  const dz = pocket.z - target.z;
  const dist = Math.hypot(dx, dz);
  cue.x = target.x - (dx / dist) * 0.25;
  cue.z = target.z - (dz / dist) * 0.25;

  const angle = Math.atan2(target.z - cue.z, target.x - cue.x);
  sim.strike({ angle, power: 0.55, topSpin: 0, sideSpin: 0 });
  const events = runUntilSettled(sim);

  assert.equal(target.potted, true, 'Target ball should be potted');
  assert.equal(target.pocketId, 'corner_tr');
  const potEvent = events.find((e) => e.type === 'pocket_pot');
  assert.ok(potEvent, 'Expected pocket_pot event');
  assert.ok(sim.totalScore >= 100, `Expected score >= 100, got ${sim.totalScore}`);
});

test('cushion reflection and Ricochet Chalk bank multiplier math', () => {
  const sim = new BilliardsSim(0x4444);
  sim.addRelic('ricochet_chalk');
  const cue = sim.getCueBall();
  const target = sim.balls[1];
  target.kind = 'solid';
  target.baseChips = 100;
  for (let i = 2; i < sim.balls.length; i++) {
    sim.balls[i].potted = true;
  }

  // Test pure rail bounce tracking on cue ball first
  cue.x = 0.0;
  cue.z = 0.0;
  target.x = -1.0;
  target.z = 0.0;
  sim.strike({ angle: Math.PI / 2 - 0.18, power: 0.48, topSpin: 0, sideSpin: 0 });
  const evs = runUntilSettled(sim);
  const railHits = evs.filter((e) => e.type === 'rail_hit');
  assert.ok(railHits.length >= 1, 'Expected at least 1 cushion rebound');

  // Start fresh for the one-cushion bank into the top side pocket.
  const sim2 = new BilliardsSim(0x4445);
  sim2.addRelic('ricochet_chalk');
  const cue2 = sim2.getCueBall();
  const t2 = sim2.balls[1];
  t2.kind = 'solid';
  t2.baseChips = 100;
  for (let i = 2; i < sim2.balls.length; i++) sim2.balls[i].potted = true;

  // Bank the target off the bottom rail (+Z), past the side_b jaw and into side_t.
  const railZ = TABLE_HALF_D - BALL_RADIUS;
  const sideT = POCKETS.find((p) => p.id === 'side_t')!;
  t2.x = 0.25;
  t2.z = 0.32;
  const dzIn = railZ - t2.z;
  const dzOut = railZ - sideT.z;
  // A straight hit with no side spin lets the cushion grip at this shallow
  // tangent speed. The sphere retains 1 − 1/3.5 = 5/7 of the tangent velocity.
  const fracIn = dzIn / (dzIn + dzOut * (5 / 7) / RESTITUTION_RAIL);
  const hitX = t2.x + (sideT.x - t2.x) * fracIn;
  const bdx = hitX - t2.x;
  const bdz = railZ - t2.z;
  const blen = Math.hypot(bdx, bdz);
  cue2.x = t2.x - (bdx / blen) * 0.22;
  cue2.z = t2.z - (bdz / blen) * 0.22;

  const angle = Math.atan2(bdz, bdx);
  const guide = sim2.predictShot(angle, 0.72, 0, 0, true);
  assert.equal(guide.targetPocketId, sideT.id);
  assert.ok(guide.targetPath?.some(p => Math.abs(p.z - railZ) < 1e-8));
  sim2.strike({ angle, power: 0.72, topSpin: 0, sideSpin: 0 });
  const evs2 = runUntilSettled(sim2);
  const pot2 = evs2.find((e) => e.type === 'pocket_pot' && e.ballId === t2.id);
  assert.ok(pot2 && pot2.type === 'pocket_pot', 'Expected banked target to pot');
  assert.ok(pot2.railBounces >= 1, `Expected >= 1 rail bounce, got ${pot2.railBounces}`);
  assert.ok(pot2.multDelta >= 2.0, `Expected Ricochet Chalk +2.0x per bank, got ${pot2.multDelta}`);
  // Base 100 * (1 + 2.0) = 300+
  assert.ok(sim2.totalScore >= 300, `Expected bank-multiplied score >= 300, got ${sim2.totalScore}`);
});

test('Magnet Ball pulls nearby rolling ball along a curved trajectory', () => {
  const sim = new BilliardsSim(0x7777);
  const cue = sim.getCueBall();
  const mag = sim.balls[1];
  for (let i = 2; i < sim.balls.length; i++) sim.balls[i].potted = true;

  mag.kind = 'magnet';
  mag.x = 0.0;
  mag.z = 0.16; // 16cm off cue line, well inside 34cm magnet radius!
  cue.x = -0.55;
  cue.z = 0.0;

  sim.strike({ angle: 0.0, power: 0.38, topSpin: 0, sideSpin: 0 });
  for (let i = 0; i < 40; i++) sim.step(1 / 60);

  // Cue ball launched at angle 0 (z=0) MUST curve toward +Z (where magnet sits at z=+0.16)!
  assert.ok(cue.z > 0.015, `Expected magnet pull toward +Z, got cue.z=${cue.z}`);
});

test('Glass Ball shatters on high-speed impact into 3 crystal shards and awards shatter bonus', () => {
  const sim = new BilliardsSim(0x8888);
  const cue = sim.getCueBall();
  const glass = sim.balls[1];
  for (let i = 2; i < sim.balls.length; i++) sim.balls[i].potted = true;

  glass.kind = 'glass';
  glass.x = 0.0;
  glass.z = 0.0;
  cue.x = -0.35;
  cue.z = 0.0;

  sim.strike({ angle: 0.0, power: 0.85, topSpin: 0, sideSpin: 0 });
  const events: ReturnType<BilliardsSim['drainEvents']> = [];
  let sawShards = 0;
  for (let i = 0; i < 60; i++) {
    sim.step(1 / 60);
    events.push(...sim.drainEvents());
    const shardsNow = sim.balls.filter((b) => b.kind === 'shard').length;
    if (shardsNow > sawShards) sawShards = shardsNow;
  }

  assert.equal(glass.shattered, true, 'Glass ball must shatter on fast impact');
  assert.equal(sawShards, 3, 'Glass shatter must spawn 3 crystal shards');
  const shatterEv = events.find((e) => e.type === 'glass_shatter');
  assert.ok(shatterEv && shatterEv.type === 'glass_shatter');
  assert.equal(shatterEv.chips, 280);
});

test('backspin draw reverses cue ball direction after straight impact vs topspin follow', () => {
  const runCase = (topSpin: number) => {
    const sim = new BilliardsSim(0x9999);
    const cue = sim.getCueBall();
    const target = sim.balls[1];
    for (let i = 2; i < sim.balls.length; i++) sim.balls[i].potted = true;
    cue.x = -0.45;
    cue.z = 0.0;
    target.x = 0.0;
    target.z = 0.0;
    sim.strike({ angle: 0.0, power: 0.55, topSpin, sideSpin: 0 });
    // Sample 0.45s after strike (after impact + spin grip, before target rebounds back from far rail)
    for (let i = 0; i < 27; i++) sim.step(1 / 60);
    return { x: cue.x, vx: cue.vx };
  };

  const drawState = runCase(-1.0);
  const followState = runCase(1.0);
  assert.ok(
    drawState.vx < -0.25 && followState.vx > 0.35,
    `Expected draw vx (${drawState.vx.toFixed(3)}) < -0.25 and follow vx (${followState.vx.toFixed(3)}) > 0.35`,
  );
  assert.ok(
    drawState.x < -0.05 && followState.x > 0.05,
    `Expected draw x (${drawState.x.toFixed(3)}) < -0.05 and follow x (${followState.x.toFixed(3)}) > 0.05`,
  );
});

test('Daily Parlor seed produces identical deterministic racks and relic drafts', () => {
  const fixedDate = new Date('2026-12-12T12:00:00Z');
  const d1 = getDailyParlorSeed(fixedDate);
  const d2 = getDailyParlorSeed(fixedDate);
  assert.equal(d1.seed, d2.seed);

  const simA = new BilliardsSim(d1.seed, true);
  const simB = new BilliardsSim(d2.seed, true);
  assert.deepEqual(
    simA.balls.map((b) => ({ kind: b.kind, x: b.x, z: b.z })),
    simB.balls.map((b) => ({ kind: b.kind, x: b.x, z: b.z })),
  );
  simA.prepareRelicDraft();
  simB.prepareRelicDraft();
  assert.deepEqual(simA.draftChoices, simB.draftChoices);
});

test('Split-Shot Mercury, Brass Bumper Pin, and Parlor Insurance relics function accurately', () => {
  // 1. Split-Shot Mercury spawns phantom twin on first contact
  const simM = new BilliardsSim(0x5551);
  simM.addRelic('split_mercury');
  simM.strike({ angle: 0.0, power: 0.7, topSpin: 0, sideSpin: 0 });
  const evM = runUntilSettled(simM);
  assert.ok(evM.some((e) => e.type === 'mercury_split'), 'Expected mercury_split event');

  // 2. Parlor Insurance saves first scratch with +100 chips and refunds shot
  const simI = new BilliardsSim(0x5552);
  simI.addRelic('parlor_insurance');
  const cue = simI.getCueBall();
  for (let i = 1; i < simI.balls.length; i++) simI.balls[i].potted = true;
  const cornerTL = POCKETS.find((p) => p.id === 'corner_tl')!;
  cue.x = cornerTL.x + 0.20;
  cue.z = cornerTL.z + 0.20;
  const shotsBefore = simI.shotsRemaining;
  simI.strike({
    angle: Math.atan2(cornerTL.z - cue.z, cornerTL.x - cue.x),
    power: 0.55,
    topSpin: 0,
    sideSpin: 0,
  });
  const evI = runUntilSettled(simI);
  const scratchEv = evI.find((e) => e.type === 'scratch');
  assert.ok(scratchEv && scratchEv.type === 'scratch' && scratchEv.insured === true);
  assert.equal(simI.shotsRemaining, shotsBefore, 'Insured scratch should refund shot');
  assert.ok(simI.totalScore >= 100, 'Insured scratch should grant +100 composure chips');

  // 3. Brass Bumper Pin scores +120 chips and +1.0x mult on impact
  const simB = new BilliardsSim(0x5553);
  simB.addRelic('brass_bumper');
  simB.setupAnte(1);
  assert.ok(simB.bumper !== null);
  const cueB = simB.getCueBall();
  for (let i = 1; i < simB.balls.length; i++) simB.balls[i].potted = true;
  cueB.x = simB.bumper!.x - 0.35;
  cueB.z = simB.bumper!.z;
  simB.strike({ angle: 0.0, power: 0.5, topSpin: 0, sideSpin: 0 });
  const evB = runUntilSettled(simB);
  assert.ok(evB.some((e) => e.type === 'bumper_hit'), 'Expected bumper_hit event');
  assert.ok(simB.totalScore >= 240, `Expected bumper score >= 240 (120 * 2.0x), got ${simB.totalScore}`);
});
