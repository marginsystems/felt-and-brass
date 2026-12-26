import assert from 'node:assert/strict';
import test from 'node:test';
import { DRILLS, exampleStroke, judgeDrill, practiceRack } from '../src/sim/practice.ts';
import { canPlace, GhostMatch } from '../src/sim/ghost.ts';
import type { SimEvent } from '../src/sim/billiards-sim.ts';
import { POCKETS } from '../src/sim/constants.ts';

for (const [i, d] of DRILLS.entries()) {
  test(`Shot school — ${d.name} has a playable solution at the displayed power and spin`, () => {
    const shot = exampleStroke(d);
    for (const fps of [30, 60, 120, 144]) {
      const sim = practiceRack(i);
      const guide = sim.predictShot(shot.angle, shot.power, shot.topSpin, shot.sideSpin, true);
      assert.equal(guide.targetPocketId, d.pocket);
      const record = sim.recordStroke();
      assert.equal(sim.strike(shot), true);
      for (let frame = 0; frame < 15 * fps && sim.phase === 'shooting'; frame++) sim.step(1 / fps);
      assert.notEqual(sim.phase, 'shooting');
      const result = judgeDrill(d, sim, shot, record.targetPath);
      assert.ok(result.made, result.feedback);
      assert.equal(record.targetPocketId, d.pocket);
      assert.deepEqual(record.ghostPos, guide.ghostPos);
      assert.ok(record.leavePath?.length);
      if (d.bank) {
        const jaw = [{ x: -1.2, z: d.bank.z }];
        assert.equal(judgeDrill(d, sim, shot, jaw).made, false);
      }
      if (d.zone) {
        sim.getCueBall().x = -1;
        assert.equal(judgeDrill(d, sim, shot, record.targetPath).made, false);
      }
      sim.scratchedThisShot = true;
      assert.equal(judgeDrill(d, sim, shot, record.targetPath).made, false);
    }
  });
}

test('ball in hand respects balls, pockets and cushion faces on every new pattern', () => {
  for (let seed = 1; seed < 101; seed++) {
    const match = new GhostMatch(seed);
    const sim = match.rack();
    assert.ok(canPlace(sim, sim.getCueBall()));
    assert.deepEqual(sim.balls.map(b => b.id), [0, 1, 2, 3]);
    assert.equal(sim.goldenPocketId, null);
    assert.equal(sim.bumper, null);
    for (const b of sim.balls.slice(1)) assert.equal(canPlace(sim, b), false);
    for (const p of POCKETS) assert.equal(canPlace(sim, p), false);
    assert.equal(canPlace(sim, { x: 0.087, z: -0.606 }), false);
    assert.equal(canPlace(sim, { x: 1.25, z: 0 }), false);
    assert.equal(canPlace(sim, { x: NaN, z: 0 }), false);
  }
});

function shot(game: GhostMatch, first: number, pots: number[], scratch = false) {
  game.beginShot();
  game.record({ type: 'ball_hit', ballA: first, ballB: 0, speed: 1, x: 0, z: 0, ironImpact: false });
  for (const ballId of pots) game.record({ type: 'pocket_pot', ballId } as SimEvent);
  if (scratch) game.record({ type: 'scratch', x: 0, z: 0, insured: false, chipsDelta: 0 });
  game.record({ type: 'shot_settled', shotTotal: 0, chips: 0, mult: 1, pots: pots.length });
}

test('the ghost takes one rack for a miss, a scratch, or an illegal first ball', () => {
  const match = new GhostMatch(1898);
  match.rack();
  shot(match, 1, []);
  assert.equal(match.ghost, 1);
  match.rack();
  shot(match, 1, [1,2], true);
  assert.equal(match.ghost, 2);
  match.rack();
  shot(match, 3, [1]);
  assert.equal(match.ghost, 3);
  assert.equal(match.complete, true);
});

test('three legal run-outs win even after a rack lost on the wrong pot order', () => {
  const game = new GhostMatch(932);
  game.rack();
  shot(game, 1, [1,3]);
  assert.equal(game.ghost, 1);
  for (let i = 0; i < 3; i++) {
    game.rack();
    assert.equal(game.complete, false);
    shot(game, 1, [1]);
    assert.equal(game.next, 2);
    assert.equal(game.message, '');
    shot(game, 2, [2,3]);
    assert.equal(game.player, i + 1);
  }
  assert.equal(game.complete, true);
});

test('guided drills can be played with whole pixels of pull and taps of fine aim', () => {
  for (const [i,d] of DRILLS.entries()) {
    for (const [drag, pad] of [[190,72],[156,56],[108,48]]) {
      const shot = exampleStroke(d);
      const start = Math.atan2(d.object.z - d.cue.z, d.object.x - d.cue.x);
      shot.angle = start + Math.round((shot.angle - start) / 0.0015) * 0.0015;
      shot.power = Math.round(shot.power * drag) / drag;
      shot.topSpin = Math.round(shot.topSpin * pad * .32) / (pad * .32);
      shot.sideSpin = Math.round(shot.sideSpin * pad * .32) / (pad * .32);
      const sim = practiceRack(i);
      const record = sim.recordStroke();
      sim.strike(shot);
      for (let frame = 0; frame < 900 && sim.phase === 'shooting'; ++frame) sim.step(1/60);
      const { made, feedback } = judgeDrill(d, sim, shot, record.targetPath);
      assert.ok(made, d.name + ' on a ' + pad + ' px pad. ' + feedback);
    }
  }
});
