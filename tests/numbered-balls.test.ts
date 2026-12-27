import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { REMIX } from '../src/remix.config.ts';
import { BallDetail } from '../src/render/ball-detail.ts';
import { NumberedBalls } from '../src/render/numbered-balls.ts';
import { ShadowCache } from '../src/render/shadow-cache.ts';

test('numbered resin keeps paint, roll and depth shadows across pots and changes of detail', () => {
  const detail = new BallDetail();
  const material = new THREE.MeshPhysicalMaterial();
  const balls = new NumberedBalls(detail, material);
  const [close, distant] = balls.children as THREE.InstancedMesh[];
  assert.equal(close.geometry.getAttribute('uv'), detail.close.getAttribute('uv'));
  assert.equal(distant.geometry.index, detail.distant.index);
  assert.ok(close.castShadow && close.receiveShadow && distant.castShadow && distant.receiveShadow);
  const pose = new THREE.Mesh(detail.close, material);
  const shadow = new ShadowCache();
  const submit = (count: number, number = 9) => {
    balls.begin();
    for (let i = 0; i < count; ++i) {
      pose.position.set(i / 4, 0.85, -0.15);
      pose.updateMatrixWorld();
      balls.put(pose, i ? 2 : number, !i);
    }
    balls.finish();
    return shadow.changed([balls]);
  };
  assert.ok(submit(2));
  assert.equal(submit(2), false);
  assert.ok(close.visible && !distant.visible);
  const paint = close.geometry.attributes.instancePaint;
  const expected = new THREE.Color(REMIX.balls.colors[0]);
  assert.equal(paint.getW(0), -9);
  assert.equal(paint.getX(0), Math.fround(expected.r));
  assert.equal(paint.getY(0), Math.fround(expected.g));
  assert.equal(paint.getZ(0), Math.fround(expected.b));
  assert.equal(paint.getW(1), 2);
  assert.ok(submit(1)); // Last ball vanishes without moving the first.
  assert.equal(close.count, 1);
  assert.equal(submit(1, 10), false);
  assert.equal(paint.getW(0), -10);
  pose.rotation.y = 1.15;
  assert.ok(submit(1, 10));
  const transform = new THREE.Matrix4();
  close.getMatrixAt(0, transform);
  assert.deepEqual(transform.elements, pose.matrixWorld.elements.map(Math.fround));
  pose.geometry = detail.distant;
  assert.ok(submit(1, 10));
  assert.ok(!close.visible && distant.visible);
  assert.equal(distant.geometry.attributes.instancePaint.getW(0), -10);
  assert.ok(submit(0));
  assert.equal(submit(0), false);
  assert.ok(submit(18));
  assert.equal(balls.children.length, 3);
  assert.equal(distant.count, 16);
  assert.equal((balls.children[2] as THREE.InstancedMesh).count, 2);
  assert.equal(submit(18), false);
  assert.ok(submit(1));
  assert.ok(!balls.children[2].visible);
});
