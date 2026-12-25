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

// A device that needs `gpu` ms for the full picture and `cpu` ms to prepare
// it, on a screen that shows whole refreshes of `refresh` ms.
function run(governor, { gpu = 0, cpu = 2, refresh = 1000 / 60, period = 1000 / 60, seconds = 60, floor = 0 }) {
  const scales = [];
  for (let t = 0; t < seconds * 1000;) {
    const need = Math.max(period, floor, cpu, gpu * governor.scale ** 2);
    const interval = Math.ceil(need / refresh - 1e-6) * refresh;
    if (governor.sample(interval, period, cpu)) scales.push(governor.scale);
    t += interval;
  }
  return scales;
}

test('a device that keeps up always draws the full picture', () => {
  const governor = budget.governor();
  assert.deepEqual(run(governor, { gpu: 12 }), []);
  assert.deepEqual(run(governor, { gpu: 12, period: 1000 / 30 }), []);
  assert.equal(governor.scale, 1);
});

test('a slow graphics chip gets fewer pixels until it is on time, and settles', () => {
  for (const gpu of [20, 24, 28, 32, 40]) {
    const governor = budget.governor();
    run(governor, { gpu, seconds: 20 });
    assert.ok(governor.scale < 1 && governor.scale >= 0.6, `${gpu} ms: ${governor.scale}`);
    assert.ok(gpu * governor.scale ** 2 <= 1000 / 60, `${gpu} ms is still late at ${governor.scale}`);
    const changes = run(governor, { gpu, seconds: 600 });
    assert.ok(changes.length <= 6, `${gpu} ms: changed ${changes.length} times in ten minutes`);
    assert.ok(gpu * governor.scale ** 2 <= 1000 / 60);
  }
});

test('fewer pixels are given back where they did not help', () => {
  // A busy processor, and a phone that saves its battery at 30 Hz.
  for (const device of [{ cpu: 30 }, { cpu: 9, floor: 33 }, { cpu: 4, floor: 33 }]) {
    const governor = budget.governor();
    run(governor, { ...device, seconds: 20 });
    assert.equal(governor.scale, 1, JSON.stringify(device));
    assert.deepEqual(run(governor, { ...device, seconds: 120 }), []);
  }
});

test('stalls and changes of pace are not mistaken for a slow device', () => {
  const governor = budget.governor();
  for (let i = 0; i < 400; i++) assert.equal(governor.sample(i % 5 ? 1000 / 60 : 900, 1000 / 60, 3), false);
  // Standing still never makes the picture sharper only to lose it again.
  const slow = budget.governor();
  run(slow, { gpu: 26, seconds: 20 });
  const { scale } = slow;
  assert.deepEqual(run(slow, { gpu: 26, period: 1000 / 30, seconds: 300 }), []);
  assert.equal(slow.scale, scale);
});

test('a light that cannot reach a surface is not worked out, and the shader still has every light', () => {
  const chunk = T.ShaderChunk.lights_fragment_begin;
  const calls = chunk.match(/RE_Direct\( directLight, geometry, material, reflectedLight \);/g).length;
  const guarded = chunk.match(/if \( directLight\.visible && dot\( geometry\.normal, directLight\.direction \) > 0\.0 \) \{ RE_Direct\(/g).length;
  assert.ok(calls >= 3);
  assert.equal(guarded, calls);
});
