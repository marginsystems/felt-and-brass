import assert from 'node:assert/strict';
import { test } from 'node:test';
import { frameSeconds, turnToward } from '../src/sim/steady.ts';

test('a frame stamped before the load ended counts as no time, never as negative time', () => {
  assert.equal(frameSeconds(1000, null), 0);
  assert.equal(frameSeconds(1000, 7000), 0);
  assert.equal(frameSeconds(1016, 1000), 0.016);
  assert.equal(frameSeconds(9000, 1000), 0.05);
});

test('aim turns the short way round and lands exactly on the ball', () => {
  let aim = 3.0;
  const goal = -3.0; // 0.28 away across the back, not 6 the long way
  for (let i = 0; i < 60; i++) {
    aim = turnToward(aim, goal, 1 / 60);
    assert.ok(aim >= 3.0 || aim === goal, `went the long way: ${aim}`);
  }
  assert.ok(Math.abs(Math.sin(aim - goal)) < 0.001);
});
