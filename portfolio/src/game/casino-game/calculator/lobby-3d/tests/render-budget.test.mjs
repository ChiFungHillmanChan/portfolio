import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = vm.createContext({});
for (const src of ['vendor/three-0.149.0.min.js', 'src/engine/render-budget.js']) {
  vm.runInContext(readFileSync(new URL('../' + src, import.meta.url), 'utf8'), ctx);
}
const { THREE: T, CASINO: { renderBudget: budget } } = ctx;

test('phones rotate, touch tablets keep portrait, and renderer size is bounded in both orientations', () => {
  for (const [w, h, coarse, touches, mobile, phone] of [
    [844, 390, true, 5, true, true],
    [768, 1024, true, 5, true, false],
    [1194, 834, true, 5, true, false],
    [1366, 1024, false, 5, true, false],
    [1440, 900, false, 0, false, false],
    [3840, 2160, false, 0, false, false],
  ]) {
    const profile = budget.profile(Math.min(w, h), coarse, touches);
    assert.equal(profile.mobile, mobile);
    assert.equal(profile.phone, phone);
    for (const dpr of [1, 2, 3]) {
      const ratio = budget.pixelRatio(profile, w, h, dpr);
      assert.equal(budget.pixelRatio(profile, h, w, dpr), ratio);
      assert.ok(ratio > 0 && ratio <= dpr);
      assert.ok(Math.floor(ratio * w) * Math.floor(ratio * h) <= profile.pixels);
    }
  }
});

test('idle submissions fall while motion remains smooth on 60, 90 and 120 Hz panels', () => {
  for (const screenHz of [60, 90, 120]) {
    for (const [active, reduced, target] of [[false, false, 30], [true, false, 60], [false, true, 12]]) {
      const tick = budget.clock();
      let frames = 0;
      for (let i = 0; i < screenHz * 4; i++) {
        const dt = tick(1000 * i / screenHz, active, reduced);
        if (dt !== null) frames++;
      }
      assert.equal(frames, target * 4);
      assert.equal(tick(20000, true, false), 0.05, 'no hidden-time backlog on resume');
    }
  }
});

test('frustum skips a rotated station behind the camera, then restores its current world matrices', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(55, 1.5, 0.05, 80);
  scene.matrixAutoUpdate = false;
  const station = new T.Group(), palm = new T.Object3D(), detail = new T.Object3D(), marker = new T.Object3D();
  station.position.set(0, 0, 6); station.rotation.y = Math.PI / 2;
  detail.userData.closeDetail = true;
  marker.visible = false;
  station.add(palm, detail, marker);
  scene.add(station);
  const visibility = budget.visibility();
  visibility.register(station, 3.6, 2);
  const update = z => {
    camera.position.set(0, 1, z);
    visibility.update(camera);
    scene.updateMatrixWorld();
  };
  update(0);
  assert.equal(station.visible, false);
  assert.equal(station.matrixWorldAutoUpdate, false);
  palm.position.set(0.5, 1, 0);
  update(21);
  assert.equal(station.visible, true);
  assert.equal(station.matrixWorldAutoUpdate, true);
  assert.ok(Math.abs(palm.matrixWorld.elements[14] - 5.5) < 1e-6);
  assert.equal(detail.visible, false);
  update(17.5);
  assert.equal(detail.visible, false, 'distance band prevents toggling');
  update(14);
  assert.equal(detail.visible, true);
  station.userData.seated = true;
  update(-10);
  assert.equal(station.visible, true);
  assert.equal(detail.visible, true);
  assert.equal(marker.visible, false, 'the animation owns marker visibility');
});
