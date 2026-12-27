import assert from 'node:assert/strict';
import test from 'node:test';
import { Texture, type BufferAttribute } from 'three';
import { ContactShadows } from '../src/render/contact-shadows.ts';
import { BALL_RADIUS, FELT_Y } from '../src/sim/constants.ts';

const ball = { kind: 'cue', x: 0.25, z: -0.16, potted: false, shattered: false } as const;
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} vs ${b}`);

test('one draw keeps the size, tint and height of contact shadows as balls leave the bed', () => {
  const texture = new Texture();
  const mesh = new ContactShadows(texture);
  const shard = { ...ball, x: 0.42, kind: 'shard' as const };
  const glass = { ...ball, kind: 'glass' as const };
  mesh.sync([ball, { ...ball, potted: true }, glass, { ...shard, shattered: true }, shard]);
  assert.equal(mesh.geometry.drawRange.count, 18);
  assert.equal(mesh.material.map, texture);
  assert.equal(mesh.material.depthWrite, false);
  assert.equal(mesh.material.vertexColors, true);
  assert.equal(mesh.material.transparent, true);
  close(mesh.position.y, FELT_Y + 0.0008);
  const { position: p, color, uv } = mesh.geometry.attributes;
  close(p.getX(1) - p.getX(0), 3.38 * BALL_RADIUS);
  close(p.getX(9) - p.getX(8), 1.69 * BALL_RADIUS);
  close((p.getZ(0) + p.getZ(2)) / 2, ball.z);
  assert.deepEqual([uv.getX(0), uv.getY(0), uv.getX(3), uv.getY(3)], [0, 1, 1, 0]);
  for (const [i, alpha] of [0.92, 0.44, 0.30].entries()) {
    for (let v = 0; v < 4; ++v) close(color.getW(i * 4 + v), alpha);
  }
  mesh.sync([shard]);
  assert.equal(mesh.geometry.drawRange.count, 6);
  close(color.getW(0), 0.30);
  close((p.getX(1) + p.getX(0)) / 2, shard.x);
  mesh.sync([]);
  assert.equal(mesh.visible, false);
  mesh.sync([ball]);
  assert.equal(mesh.visible, true);
  close(color.getW(0), 0.92);
});

test('an unchanged rack skips uploads and capacity grows for glass fragments', () => {
  const mesh = new ContactShadows(new Texture());
  mesh.sync([ball]);
  const p = mesh.geometry.getAttribute('position') as BufferAttribute;
  const color = mesh.geometry.getAttribute('color') as BufferAttribute;
  const v = p.version, c = color.version;
  mesh.sync([ball]);
  assert.equal(p.version, v);
  mesh.sync([{ ...ball, z: 0.25 }]);
  assert.ok(p.version > v);
  assert.equal(color.version, c);
  const many = Array.from({ length: 50 }, (_, i) => ({ ...ball, x: i / 50 }));
  mesh.sync(many);
  assert.equal(mesh.geometry.drawRange.count, many.length * 6);
  close(mesh.geometry.attributes.color.getW(199), 0.92);
});
