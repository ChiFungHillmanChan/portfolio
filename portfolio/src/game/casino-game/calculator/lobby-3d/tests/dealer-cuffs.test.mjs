import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStage } from '../tools/motion-audit.mjs';
import { mount } from '../tools/motion-scenarios.js';

// The clips have longer forearms than the bind pose, so this needs a dealer
// who is standing at a table. The cuff used to sit over the ball of the
// thumb, a wrist's breadth from the sleeve, with bare skin between the two.
test('the sleeve closes over the shirt cuff, which shows by about two centimetres', async () => {
  const { C, THREE, clock } = await createStage(), scene = new THREE.Scene();
  const { app, hooks } = C.motionAudit.makeApp(scene, { camera: new THREE.PerspectiveCamera() });
  C.app = app;
  mount(C, app, 'uth', 'uth:main');
  for (let i = 0; i < 90; i++) await clock.step(1000 / 60, hooks);
  scene.updateMatrixWorld(true);
  const mesh = scene.getObjectByName('SuperHero_Male'), p = mesh.geometry.attributes.position;
  for (const [side, sign] of [['L', 1], ['R', -1]]) {
    const cuff = scene.getObjectByName('ShirtCuff' + side), { radiusTop, radiusBottom, height } = cuff.geometry.parameters;
    let hem = 0;
    for (let i = 0; i < p.count; i++) {
      if (Math.abs(p.getX(i) * sign - 0.68) > 0.0005) continue;
      const v = cuff.worldToLocal(mesh.localToWorld(mesh.boneTransform(i, new THREE.Vector3().fromBufferAttribute(p, i))));
      const shows = height / 2 - v.y, radius = radiusBottom + (radiusTop - radiusBottom) * (v.y / height + 0.5);
      hem++;
      assert.ok(shows > 0.015 && shows < 0.035, `${side} cuff shows ${(shows * 1000).toFixed(1)} mm`);
      assert.ok(Math.hypot(v.x, v.z) > radius + 0.001, `${side} sleeve goes round the cuff`);
      assert.ok(v.y > -height / 2 + 0.01, `${side} cuff starts inside the sleeve`);
    }
    assert.ok(hem > 12, 'the sleeve has a hem');
  }
});
