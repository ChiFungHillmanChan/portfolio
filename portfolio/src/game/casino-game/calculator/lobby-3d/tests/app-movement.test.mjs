import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

function setup({ phone = false, stride = false, reduced = false } = {}) {
  const dom = new JSDOM('<!doctype html><canvas id="stage"></canvas><button id="nav">Cashier</button><a href="#bar">Bar</a><input><textarea></textarea><select><option>Drink</option></select><div contenteditable="true" tabindex="0"><span>Editable</span></div>',
    { url: 'https://casino.test/lobby-3d/', runScripts: 'outside-only' });
  const { window } = dom, context = dom.getInternalVMContext();
  let now = 0, nextFrame;
  window.matchMedia = query => ({ matches: (phone && query === '(pointer: coarse)') || (reduced && /reduced-motion/.test(query)) });
  if (phone) {
    Object.defineProperty(window.screen, 'width', { value: 844 });
    Object.defineProperty(window.screen, 'height', { value: 390 });
    window.innerWidth = 844; window.innerHeight = 390;
  }
  window.requestAnimationFrame = fn => { nextFrame = fn; };
  Object.defineProperty(window.performance, 'now', { value: () => now });
  const load = file => vm.runInContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), context, { filename: file });
  load('vendor/three-0.149.0.min.js');
  window.THREE.WebGLRenderer = class {
    constructor() { this.shadowMap = {}; this.capabilities = { isWebGL2: true }; }
    setDrawingBufferSize(w, h, ratio) { this.size = [w, h, ratio]; }
    render(scene, camera) { this.count = (this.count || 0) + 1; scene.updateMatrixWorld(); camera.updateMatrixWorld(); }
  };
  window.CASINO = {
    floorplan: { WALK_RECTS: [{ id: 'floor', x0: -100, x1: 100, z0: -100, z1: 100 }], ZONES: [], EYE: 1.65 },
    world: { gateOpen: true, obstacles: [], anchors: [] },
  };
  load('src/engine/render-budget.js');
  load('src/engine/batch.js');
  if (stride) load('src/logic/humanize.js');
  load('src/engine/app.js');
  const app = window.CASINO.app, T = window.THREE;
  app.init();
  const frame = (ms = 50) => { now += ms; const callback = nextFrame; nextFrame = null; callback(now); };
  const key = (code, { type = 'keydown', target = window.document.activeElement, ...options } = {}) => {
    const event = new window.KeyboardEvent(type, { code, bubbles: true, cancelable: true, ...options });
    target.dispatchEvent(event); return event;
  };
  function start(yaw = 0) {
    window.dispatchEvent(new window.Event('blur'));
    Object.assign(app.player, { x: 0, z: 0, yaw, pitch: 0.3 }); frame(0);
  }
  start();
  return { window, dom, app, T, frame, key, start, queued: () => !!nextFrame, distance: () => Math.hypot(app.player.x, app.player.z) };
}

test('WASD and arrow movement follows the real camera forward/right axes at every heading', () => {
  const h = setup();
  try {
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2, 0.73, -2.1]) {
      for (const [code, axis, sign] of [
        ['KeyW', 'forward', 1], ['KeyS', 'forward', -1], ['KeyD', 'right', 1], ['KeyA', 'right', -1],
        ['ArrowUp', 'forward', 1], ['ArrowDown', 'forward', -1], ['ArrowRight', 'right', 1], ['ArrowLeft', 'right', -1],
      ]) {
        h.start(yaw);
        const expected = axis === 'forward' ? h.app.camera.getWorldDirection(new h.T.Vector3())
          : new h.T.Vector3(1, 0, 0).applyQuaternion(h.app.camera.getWorldQuaternion(new h.T.Quaternion()));
        expected.y = 0; expected.normalize().multiplyScalar(sign);
        h.key(code); h.frame();
        const actual = new h.T.Vector3(h.app.player.x, 0, h.app.player.z);
        assert.ok(actual.clone().normalize().distanceTo(expected) < 1e-8, `${code} at yaw ${yaw} follows camera ${axis}`);
        assert.ok(Math.abs(actual.length() - 3.2 * 0.05) < 1e-8);
      }
    }
  } finally { h.dom.window.close(); }
});

test('watching UTH from practice resizes only the view and preserves floor access and position', () => {
  const h = setup();
  try {
    const { app, window } = h;
    window.CASINO.world.gateOpen = false;
    const start = { ...app.player }, stage = window.document.querySelector('#stage');
    let width = 760;
    Object.defineProperty(stage, 'clientWidth', { get: () => width });
    app.walkTo(5, 7);
    app.inputLocked = true;
    app.setTrainingView(camera => camera.position.set(5, 2, 6));
    h.key('KeyW'); h.frame();
    assert.equal(app.renderer.size[0], width);
    assert.equal(app.camera.position.x, 5);
    width = window.innerWidth;
    app.setTrainingView(null);
    app.inputLocked = false;
    h.frame();
    assert.equal(app.renderer.size[0], width);
    assert.equal(app.camera.position.x, start.x);
    assert.deepEqual({ ...app.player }, start);
    assert.equal(window.CASINO.world.gateOpen, false);
  } finally { h.dom.window.close(); }
});

test('diagonal movement is normalized and opposite steering keys cancel', () => {
  const h = setup();
  try {
    h.key('KeyW'); h.key('KeyD'); h.frame();
    assert.ok(Math.abs(h.distance() - 0.16) < 1e-8);
    h.start(); h.key('KeyW'); h.key('KeyS'); h.key('KeyA'); h.key('KeyD'); h.frame();
    assert.equal(h.distance(), 0);
  } finally { h.dom.window.close(); }
});

test('Shift runs faster while buttons/links retain focus and native activation keys', () => {
  const h = setup();
  try {
    for (const selector of ['button', 'a']) for (const code of ['ShiftLeft', 'ShiftRight']) {
      h.start(); const control = h.window.document.querySelector(selector); control.focus();
      assert.equal(h.key('Enter').defaultPrevented, false);
      assert.equal(h.key('Space').defaultPrevented, false);
      h.key(code, { shiftKey: true }); h.key('KeyW', { shiftKey: true }); h.frame();
      assert.ok(Math.abs(h.distance() - 0.16 * 1.8) < 1e-8, selector + ': Shift runs after navigation focus');
    }
    h.start(); h.key('KeyE'); h.key('KeyW'); h.frame();
    assert.ok(Math.abs(h.distance() - 0.16) < 1e-8, 'E is not an undocumented run modifier');
  } finally { h.dom.window.close(); }
});

test('typing and editable arrow navigation are never captured, including nested editable elements', () => {
  const h = setup();
  try {
    for (const selector of ['input', 'textarea', 'select', '[contenteditable]']) {
      h.start(); const field = h.window.document.querySelector(selector); field.focus();
      const target = field.querySelector('span') || field;
      h.key('KeyW', { target });
      assert.equal(h.key('ArrowRight', { target }).defaultPrevented, false, selector);
      h.key('ShiftLeft', { target, shiftKey: true }); h.frame();
      assert.equal(h.distance(), 0, selector + ': editing does not move the camera');
    }
  } finally { h.dom.window.close(); }
});

test('steering arrows prevent scrolling and focus/blur clears held movement and sprint', () => {
  const h = setup();
  try {
    assert.equal(h.key('ArrowRight').defaultPrevented, true);
    h.frame(); assert.ok(h.distance() > 0);
    h.window.document.querySelector('input').focus();
    const stopped = h.distance(); h.frame();
    assert.equal(h.distance(), stopped, 'focus entering an editor stops previously held movement');
    h.window.document.querySelector('button').focus(); h.start();
    h.key('ShiftLeft', { shiftKey: true }); h.key('KeyW', { shiftKey: true });
    h.window.dispatchEvent(new h.window.Event('blur')); h.frame();
    assert.equal(h.distance(), 0);
    h.key('KeyW'); h.frame();
    assert.ok(Math.abs(h.distance() - 0.16) < 1e-8, 'blur also clears sprint state');
  } finally { h.dom.window.close(); }
});

test('Shift state is recovered from the movement event after leaving a text field', () => {
  const h = setup();
  try {
    h.window.document.querySelector('input').focus();
    h.key('ShiftLeft', { shiftKey: true });
    h.window.document.querySelector('button').focus();
    h.key('KeyW', { shiftKey: true }); h.frame();
    assert.ok(Math.abs(h.distance() - 0.16 * 1.8) < 1e-8);
    h.key('ShiftLeft', { type: 'keyup', shiftKey: false });
    const prior = h.distance(); h.frame();
    assert.ok(Math.abs(h.distance() - prior - 0.16) < 1e-8, 'releasing Shift resumes walk speed');
  } finally { h.dom.window.close(); }
});

test('covered phone and hidden tab stop submitting frames and wake on rotation or return', () => {
  const h = setup({ phone: true });
  const { window: w, app } = h;
  const resize = () => w.dispatchEvent(new w.Event('resize'));
  try {
    const count = app.renderer.count;
    assert.ok(w.document.documentElement.classList.contains('is-mobile'));
    w.innerWidth = 390; w.innerHeight = 844;
    resize(); h.frame();
    assert.equal(app.renderer.count, count);
    assert.equal(h.queued(), false);
    w.innerWidth = 812; w.innerHeight = 375;
    resize(); h.frame();
    assert.equal(app.renderer.count, count + 1);
    assert.equal(app.camera.aspect, 812 / 375);
    assert.equal(app.renderer.size[0], 812);
    let state = 'hidden';
    Object.defineProperty(w.document, 'visibilityState', { get: () => state });
    const notify = () => w.document.dispatchEvent(new w.Event('visibilitychange'));
    notify(); h.frame();
    assert.equal(app.renderer.count, count + 1);
    assert.equal(h.queued(), false);
    state = 'visible';
    notify(); h.frame(2000);
    assert.equal(app.renderer.count, count + 2);
  } finally { h.dom.window.close(); }
});

test('walking dips the view on each footfall, sounds the step as the foot lands, and settles level', () => {
  const h = setup({ stride: true });
  try {
    const { app } = h, EYE = 1.65;
    const steps = [], lows = [];
    let clock = 0, low = Infinity, high = -Infinity, side = 0, falling = false, previous = EYE;
    h.window.CASINO.sound = { play: name => { if (name === 'step') steps.push(clock); } };
    h.start(0);
    assert.ok(Math.abs(app.camera.position.y - EYE) < 1e-9, 'standing still, the view is level');
    h.key('KeyW');
    for (let i = 0; i < 180; i++) {
      h.frame(1000 / 60); clock += 1 / 60;
      const y = app.camera.position.y;
      low = Math.min(low, y); high = Math.max(high, y);
      // At yaw 0 the camera's right is -X, and the player walks along +Z.
      side = Math.max(side, Math.abs(app.camera.position.x - app.player.x));
      if (falling && y > previous) lows.push(clock - 1 / 60);   // the frame before was the bottom of a dip
      falling = y < previous; previous = y;
      assert.ok(Math.abs(app.camera.position.z - app.player.z) < 1e-9, 'the bob never pushes the view ahead of the feet');
    }
    assert.ok(high - low > 0.012 && high - low < 0.03, 'a stride moves the eye about 2 cm: ' + (high - low));
    assert.ok(side > 0.005 && side < 0.02, 'with a little sway from foot to foot: ' + side);
    assert.ok(steps.length >= 6 && steps.length <= 9, 'two to three footfalls a second: ' + steps.length);
    for (const at of steps.slice(1)) {
      assert.ok(lows.some(t => Math.abs(t - at) < 0.05), 'each step sounds at the bottom of a dip, at ' + at.toFixed(2));
    }
    assert.ok(Math.abs(Math.hypot(app.player.x, app.player.z) - 3.2 * 3) < 0.05, 'the bob changes nothing about how far the player gets');

    h.key('KeyW', { type: 'keyup' });
    const heard = steps.length;
    for (let i = 0; i < 90; i++) h.frame(1000 / 60);
    assert.ok(Math.abs(app.camera.position.y - EYE) < 1e-3, 'stopping eases the view back to standing height');
    assert.ok(Math.abs(app.camera.position.x - app.player.x) < 1e-3);
    assert.equal(steps.length, heard, 'and no step sounds once the player has stopped');

    // A table shot raises or lowers the camera: that is not a walk.
    app.player.eyeY = 2.4;
    h.frame(); h.frame();
    assert.ok(Math.abs(app.camera.position.y - 2.4) < 1e-9);
  } finally { h.dom.window.close(); }
});

test('reduced motion keeps the walking view level and the footsteps on their old beat', () => {
  const h = setup({ stride: true, reduced: true });
  try {
    const { app } = h;
    let steps = 0;
    h.window.CASINO.sound = { play: name => { if (name === 'step') steps++; } };
    h.start(0);
    h.key('KeyW');
    for (let i = 0; i < 60; i++) {
      h.frame(50);
      assert.equal(app.camera.position.y, 1.65);
      assert.equal(app.camera.position.x, app.player.x);
    }
    assert.ok(steps >= 5 && steps <= 7, 'a step about every 0.45 s: ' + steps);
  } finally { h.dom.window.close(); }
});
