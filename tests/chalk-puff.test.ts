import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4 } from 'three';
import { ChalkPuff } from '../src/render/chalk-puff.ts';
import { FELT_Y } from '../src/sim/constants.ts';

test('a strike reuses one batch with independent drift, radius and alpha per particle', () => {
  const puff = new ChalkPuff();
  const matrix = new Matrix4();
  const colors = puff.geometry.getAttribute('color');
  const buffer = puff.instanceMatrix;
  assert.equal(puff.visible, false);
  assert.equal(puff.material.depthWrite, false);
  assert.ok(puff.material.transparent && puff.material.vertexColors);
  for (const x of [-0.72, 0.1]) {
    puff.emit(x, 0.25);
    puff.update(0.2);
    assert.equal(puff.count, 10);
    assert.ok(puff.visible);
    assert.deepEqual(puff.position.toArray(), [x, FELT_Y + 0.028, 0.25]);
    for (let i = 0; i < puff.count; i++) {
      puff.getMatrixAt(i, matrix);
      const e = matrix.elements;
      assert.ok(e[0] > 0.5 && e[0] < 1.3 && e[0] === e[5] && e[5] === e[10]);
      assert.ok(e[13] > 0 && e[13] < 0.09);
      assert.ok(Math.hypot(e[12], e[14]) < 0.09);
      assert.ok(colors.getW(i) > 0.45 && colors.getW(i) < 0.66);
    }
    puff.update(0.48);
    assert.equal(puff.count, 0);
    assert.equal(puff.visible, false);
    assert.equal(puff.instanceMatrix, buffer);
  }
});
