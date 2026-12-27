import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { ParlorCameraRig } from '../src/render/camera-rig.ts';
import { FELT_Y, POCKETS } from '../src/sim/constants.ts';

test('a new viewport preceding the resize event never spins the overhead table', () => {
  const camera = new THREE.PerspectiveCamera(46, 568/320, 0.05, 30);
  const rig = new ParlorCameraRig(camera, []);
  rig.userWantsOverhead = true;
  // Each Node test file runs in its own process. Exercise the same resize
  // ordering as WebKit, including a late measurement of the two control rows.
  const frame = (w: number, h: number, top: number, bottom: number) => {
    Object.assign(globalThis, { innerWidth: w, innerHeight: h });
    rig.tableInsets = { top, bottom };
    rig.update(0.016, 0, { isTitle:false, isDraft:false, isShooting:false,
      training:true, cueX:0, cueZ:0, aimAngle:0, pullPower:0 });
    camera.updateMatrixWorld();
    assert.equal(camera.aspect, w/h);
    for (const { x, z } of POCKETS) {
      const p = new THREE.Vector3(x, FELT_Y, z).project(camera);
      const px = (1+p.x)*w/2, py = (1-p.y)*h/2;
      assert.ok(px > 4 && px < w-4 && py > top+4 && py < h-bottom-4,
        `pocket at ${px},${py} in ${w}×${h}`);
    }
  };

  frame(568, 320, 50, 58);
  frame(320, 568, 50, 58);
  frame(320, 568, 91, 66);
  frame(568, 320, 91, 66);
  frame(568, 320, 50, 58);
  frame(320, 568, 91, 66);
});
