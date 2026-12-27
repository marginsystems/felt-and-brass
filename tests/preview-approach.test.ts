import assert from 'node:assert/strict';
import test from 'node:test';
import { BilliardsSim } from '../src/sim/billiards-sim.ts';
import { BUMPER_RADIUS } from '../src/sim/constants.ts';
import { DRILLS, exampleStroke, practiceRack } from '../src/sim/practice.ts';

function compare(sim: BilliardsSim, ...shots: Parameters<BilliardsSim['predictShot']>[]) {
  // An unreachable bumper forces the full-table sweep on every tick while
  // leaving all contacts inside the playing surface unchanged.
  assert.equal(sim.bumper, null);
  const reference = new BilliardsSim();
  reference.balls = structuredClone(sim.balls);
  reference.relics = [...sim.relics];
  reference.bumper = { x: 10, z: 10, radius: BUMPER_RADIUS, pulse: 0 };
  for (const shot of shots) {
    assert.deepEqual(sim.predictShot(...shot), reference.predictShot(...shot));
  }
  assert.deepEqual(sim.balls, reference.balls);
  assert.deepEqual(sim.drainEvents(), []);
}

test('empty-cloth approach keeps every preview point through breaks, thin cuts and rail contacts', () => {
  const sim = new BilliardsSim(20261227, true);
  compare(sim, [0, 0.72], [0.12, 0.72], [-0.04, 0.72], [0, 0.05],
    [Math.PI, 1, 0.35, -0.8], [Math.PI / 2, 0.67, -0.55, 0.3]);
  sim.relics = ['split_mercury', 'cast_iron_break', 'ricochet_chalk'];
  sim.balls[1].kind = 'glass';
  compare(sim, [0, 1], [0.012, 0.95, -1], [-0.05, 0.85, 0.7, -0.7]);
});

test('extended guides keep exact pocket and leave paths for every lesson', () => {
  DRILLS.forEach((drill, index) => {
    const shot = exampleStroke(drill);
    compare(practiceRack(index), [shot.angle, shot.power, shot.topSpin, shot.sideSpin, true]);
  });
});

test('an in-place edit can wake the rack before the cue reaches it', () => {
  const sim = new BilliardsSim();
  sim.predictShot(0, 0.72);
  const target = sim.balls[1];
  target.vx = -0.2;
  compare(sim, [0, 0.72]);
  target.vx = 0;
  target.kind = 'magnet';
  compare(sim, [0.02, 0.72]);
  target.kind = 'solid';
  target.x = sim.balls[2].x - 0.025;
  compare(sim, [0, 0.72]);
});
