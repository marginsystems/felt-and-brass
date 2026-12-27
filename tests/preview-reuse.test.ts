import assert from 'node:assert/strict';
import test from 'node:test';
import { BilliardsSim } from '../src/sim/billiards-sim.ts';
import { BALL_RADIUS, SUBSTEP_DT } from '../src/sim/constants.ts';
import { nextContact } from '../src/sim/contact.ts';
import { DRILLS, exampleStroke, practiceRack } from '../src/sim/practice.ts';

test('changing aim retains previous paths and never spends relics or advances the daily rack', () => {
  function rack() {
    const sim = new BilliardsSim(317, true);
    sim.relics = ['split_mercury', 'cast_iron_break', 'velvet_draw', 'ricochet_chalk'];
    const cue = sim.getCueBall();
    sim.balls = [cue, { ...cue, id: 1, number: 1, kind: 'glass', x: -0.2 }];
    return sim;
  }
  const sim = rack();
  const first = sim.predictShot(0, 1, -0.5);
  const saved = structuredClone(first);
  assert.equal(first.hitBallId, 1);
  for (const spin of [-1, 0.6, 1]) {
    const next = sim.predictShot(0.25, 0.45, -0.6, spin);
    assert.deepEqual(next, rack().predictShot(0.25, 0.45, -0.6, spin));
  }
  assert.deepEqual(first, saved);
  assert.deepEqual(sim.predictShot(0, 1, -0.5), saved);
  assert.deepEqual(sim.drainEvents(), []);

  function play(game: BilliardsSim) {
    const record = game.recordStroke();
    assert.ok(game.strike({ angle: 0, power: 1, topSpin: -0.5, sideSpin: 0 }));
    for (let frame = 0; frame < 1200 && game.phase === 'shooting'; ++frame) game.step(1 / 60);
    assert.notEqual(game.phase, 'shooting');
    const events = game.drainEvents();
    assert.ok(events.some(e => e.type === 'mercury_split'));
    assert.ok(events.some(e => e.type === 'glass_shatter'));
    assert.deepEqual(record.ghostPos, saved.ghostPos);
    const balls = game.balls;
    game.setupAnte(6);
    return { record, events, balls, stats: game.stats, next: game.balls, pocket: game.goldenPocketId };
  }
  assert.deepEqual(play(sim), play(rack()));
});

test('preview cache notices edits in place and changes between practice and run lines', () => {
  const sim = practiceRack(6);
  const { angle, power, topSpin, sideSpin } = exampleStroke(DRILLS[6]);
  const trace = (practice = true) => sim.predictShot(angle, power, topSpin, sideSpin, practice);
  const long = trace();
  assert.equal(trace(), long);
  assert.equal(long.targetPocketId, DRILLS[6].pocket);
  const short = trace(false);
  assert.notEqual(short, long);
  sim.addRelic('ricochet_chalk');
  assert.notEqual(trace(false), short);
  sim.bumper = { x: -0.2, z: 0.135, radius: 0.044, pulse: 0 };
  // A long chalk line continues past the bumper to a second cushion.
  // Use the short line to check the first contact in isolation.
  sim.relics.length = 0;
  assert.equal(trace(false).hitKind, 'bumper');
  sim.bumper.x = 0.8;
  assert.equal(trace(false).hitKind, 'ball');
  sim.balls[1].potted = true;
  assert.equal(trace().hitBallId, null);
  sim.balls[1].potted = false;
  sim.bumper = null;
  assert.deepEqual(trace(), long);
});

test('co-moving balls still collide when another ball changes their relative velocity', () => {
  const [a, b, c] = new BilliardsSim().balls;
  Object.assign(a, { x: 0, z: 0, vx: 1 });
  Object.assign(b, { x: BALL_RADIUS * 2, z: 0, vx: 1 });
  Object.assign(c, { x: BALL_RADIUS * 4 + 0.001, z: 0, vx: 0 });
  const hit = nextContact([a, b, c], null, SUBSTEP_DT);
  assert.equal(hit?.ball, b);
  assert.equal(hit?.other, c);
  b.vx = 0;
  assert.equal(nextContact([a, b, c], null, SUBSTEP_DT)?.time, 0);
});
