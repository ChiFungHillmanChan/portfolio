import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { effects } from '../../../portfolio/public/games/cluedo/score.js';
import { mapFor, TURN_FOCUS_MS, walkDuration } from '../../../portfolio/public/games/cluedo/map.js';
import { planWalk } from '../../../portfolio/public/games/cluedo/studio-motion.js';
import { place } from '../../../portfolio/public/games/cluedo/studio-layout.js';

// Keep the real geometry, material, camera, bone and animation code. Stub
// only the browser's clock, layout, texture canvas and GPU submission.
const T = createRequire(import.meta.url)('../../../portfolio/public/games/cluedo/vendor/three-0.149.0.min.js');
const { JSDOM } = createRequire(new URL('../../../portfolio/package.json', import.meta.url))('jsdom');
const { window } = new JSDOM('<div class="pan"><div id="table"></div></div>', { url: 'http://localhost/' });
const { document } = window;
const pan = document.querySelector('.pan');
const motion = { matches: false };
const sounds = [];
effects.step = n => sounds.push(n);
const context = new Proxy({}, { get: () => () => ({ addColorStop() {} }) });
window.HTMLCanvasElement.prototype.getContext = () => context;
let scene,
  camera,
  tick,
  time = 0,
  lost = false,
  draws = 0,
  resize;
class Renderer {
  shadowMap = {};
  domElement = document.createElement('canvas');
  getContext() {
    return { isContextLost: () => lost };
  }
  setSize(width, height) {
    Object.assign(this.domElement, { width, height });
  }
  clearDepth() {}
  render(world, lens) {
    world.updateMatrixWorld();
    lens.updateMatrixWorld();
    scene = world;
    camera = lens;
    draws++;
  }
}
window.THREE = { ...T, WebGLRenderer: Renderer };
Object.assign(globalThis, {
  window,
  location: window.location,
  document,
  devicePixelRatio: 1,
  performance: { now: () => time },
  requestAnimationFrame: callback => {
    tick = callback;
    return 1;
  },
  cancelAnimationFrame: () => {
    tick = null;
  },
  ResizeObserver: class {
    constructor(fn) {
      resize = fn;
    }
    observe() {}
    disconnect() {}
  },
  matchMedia: () => motion,
});
const { mount, unmount } = await import('../../../portfolio/public/games/cluedo/board.js');
const map = mapFor('studio');
let table = document.querySelector('#table');
function size(width = 680, enlarged = false) {
  for (const prop of ['clientWidth', 'clientHeight']) {
    Object.defineProperty(pan, prop, { value: width, configurable: true });
    Object.defineProperty(table, prop, { value: Math.round(width * (enlarged ? 1.84 : 1)), configurable: true });
  }
  pan.classList.toggle('enlarged', enlarged);
}
function at(ms) {
  time = ms;
  const job = tick;
  tick = null;
  job?.(ms);
}
function start(from, to, interior = to < 9) {
  unmount();
  time = 0;
  size();
  const other = map.STARTS.filter(id => id !== from);
  const players = [from, other[0], other[1]].map((pos, id) => ({ pos, id, character: id }));
  const initial = { players, scene: 'studio', gameId: 'one', turnNumber: 3, turn: 0, me: 1, phase: 'turn' };
  const move = {
    player: 0,
    from,
    to,
    path: map.routeTo(from, to),
    passage: to < 9 && from < 9 && map.routes(from, 1).has(to),
  };
  const state = {
    ...initial,
    players: players.map(p => (p.id ? p : { ...p, pos: to })),
    phase: to < 9 ? 'suggest' : 'review',
    move,
  };
  table.removeAttribute('data-interior');
  mount(table, initial);
  table.toggleAttribute('data-interior', interior);
  mount(table, state);
  const plan = planWalk(move, state.players, initial.players);
  return { state, plan };
}
function subject() {
  return scene.getObjectByName('actor-0');
}

test('the same 3D room stays on screen until switching back to the board', () => {
  const { plan, state } = start(1012, 4);
  const room = scene.getObjectByName('set-4');
  const actor = subject();
  const duration = walkDuration(state.move, state);
  assert.ok(plan.duration === duration && table.classList.contains('walking'));
  assert.equal(scene.getObjectByName('die'), undefined);
  assert.equal(table.querySelector('.walk-trail'), null);
  at(780);
  const expected = plan.sample(time).pose;
  assert.ok(camera.zoom > 3.9);
  assert.ok(Math.abs(actor.position.x - expected.x) < 1e-6);
  assert.ok(Math.abs(actor.position.z - expected.z) < 1e-6);
  assert.ok(actor.getObjectByName('shin').quaternion.angleTo(new T.Quaternion()) > 0.05);
  const old = table;
  table = document.createElement('div');
  table.setAttribute('data-interior', '');
  old.replaceWith(table);
  size(390, true);
  pan.scrollLeft = 268;
  pan.scrollTop = 150;
  mount(table, { ...state });
  assert.ok(!old.classList.contains('walking') && table.classList.contains('walking'));
  assert.ok(Math.abs(actor.position.x - expected.x) < 1e-6);
  at(plan.arrival + 10);
  assert.equal(table.dataset.step, String(state.move.path.length));
  at(duration + 1);
  assert.ok(!table.classList.contains('walking') && table.classList.contains('inside-set'));
  assert.equal(scene.getObjectByName('set-4'), room);
  assert.equal(subject(), actor);
  assert.equal(actor.position.y, place(4).h);
  const focus = actor.position
    .clone()
    .add(new T.Vector3(0, 36, 0))
    .project(camera);
  const x = ((1 + focus.x) / 2) * table.clientWidth - pan.scrollLeft;
  const y = ((1 - focus.y) / 2) * table.clientHeight - pan.scrollTop;
  assert.ok(Math.abs(x / pan.clientWidth - 0.5) < 0.01);
  assert.ok(Math.abs(y / pan.clientHeight - 0.245) < 0.01);
  table.removeAttribute('data-interior');
  table.dispatchEvent(new window.Event('studio-view'));
  assert.equal(camera.zoom, 1);
  assert.equal(pan.scrollLeft, 268);
  assert.equal(pan.scrollTop, 150);
  assert.equal(tick, null);
  pan.scrollLeft = pan.scrollTop = 0;
  unmount();
});

test('skip, interrupted turn, suspended tab, GL recovery and reduced motion release controls', () => {
  const { state } = start(1026, 5);
  at(504);
  table.dispatchEvent(new window.CustomEvent('studio-view', { detail: { skip: true } }));
  assert.equal(tick, null);
  assert.ok(!table.classList.contains('walking'));
  assert.equal(subject().position.x, place(5).x);
  start(3, 1006);
  at(712);
  mount(table, { ...state, move: null, turn: 1, turnNumber: 4, phase: 'turn' });
  assert.equal(camera.zoom, 1);
  assert.equal(tick, null);
  const { plan } = start(1003, 3);
  const before = draws;
  size(0);
  at(400);
  assert.equal(draws, before);
  size(680);
  resize();
  assert.ok(draws > before);
  lost = true;
  const canvas = table.querySelector('canvas');
  canvas.dispatchEvent(new window.Event('webglcontextlost'));
  assert.ok(table.classList.contains('flat') && !table.classList.contains('walking'));
  lost = false;
  canvas.dispatchEvent(new window.Event('webglcontextrestored'));
  assert.ok(!table.classList.contains('flat'));
  assert.equal(subject().position.x, place(3).x);
  at(plan.duration);
  motion.matches = true;
  start(6, 2);
  assert.equal(tick, null);
  assert.equal(subject().position.z, place(2).z);
  assert.ok(!table.classList.contains('walking'));
  motion.matches = false;
  unmount();
});

test('a corner start and a passage do not expose a jump across the model', () => {
  for (const [from, to] of [
    [1000, 0],
    [1017, 6],
    [1018, 2],
    [1036, 8],
    [0, 8],
    [6, 2],
  ]) {
    const { plan } = start(from, to);
    let last = subject().position.clone(),
      before = 0;
    for (let ms = 0; ms <= plan.duration; ms += 1000 / 30) {
      at(ms);
      const p = subject().position;
      const torso = p
        .clone()
        .add(new T.Vector3(0, 38, 0))
        .project(camera);
      assert.ok(Math.abs(torso.x) < 1 && Math.abs(torso.y) < 1, `${from} to ${to} lost at ${ms}`);
      const fade = +table.style.getPropertyValue('--passage-fade');
      if (last.distanceTo(p) > 50) assert.ok(fade > 0.99 && before > 0.99);
      last = p.clone();
      before = fade;
    }
  }
  unmount();
});

test('only the entrance being used unfolds and keeps its hinges clear of the actor', () => {
  const { plan } = start(1044, 4);
  const grille = scene.getObjectByName('folding gates');
  const closed = grille.instanceMatrix.array.slice();
  const gate = plan.gates[0];
  const m = new T.Matrix4();
  let crossed = false;
  for (let ms = 0; ms < plan.duration; ms += 1000 / 60) {
    at(ms);
    const actor = subject().position;
    if (Math.abs(actor.z - gate.z) > 8) continue;
    crossed = true;
    let changed = 0;
    for (let k = 0; k < grille.count; k++) {
      grille.getMatrixAt(k, m);
      if (m.elements.some((v, j) => v !== closed[k * 16 + j])) changed++;
      const pivot = new T.Vector3().setFromMatrixPosition(m);
      assert.ok(Math.hypot(pivot.x - actor.x, pivot.z - actor.z) > 24);
    }
    assert.equal(changed, 8);
  }
  at(plan.duration);
  assert.ok(crossed);
  assert.deepEqual(grille.instanceMatrix.array, closed);
  unmount();
});

test('the studio spotlights each turn once, cancels on a pan or roll, then stops drawing', () => {
  const players = map.STARTS.slice(0, 3).map((pos, id) => ({ id, pos, character: id }));
  const first = { players, scene: 'studio', gameId: 'focus', turnNumber: 1, turn: 0, me: 0, phase: 'roll' };
  table.removeAttribute('data-interior');
  unmount();
  size();
  time = 0;
  mount(table, first);
  at(655);
  assert.equal(table.dataset.player, '0');
  assert.ok(camera.zoom > 3 && !table.style.transform);
  const zoom = camera.zoom;
  mount(table, { ...first });
  assert.equal(camera.zoom, zoom);
  at(TURN_FOCUS_MS + 5);
  assert.equal(camera.zoom, 1);
  assert.equal(tick, null);
  mount(table, { ...first });
  assert.equal(tick, null);
  mount(table, { ...first, turnNumber: 2, turn: 1 });
  at(time + 575);
  assert.ok(camera.zoom > 3);
  pan.scrollLeft = 27;
  at(time + 17);
  assert.equal(camera.zoom, 1);
  assert.equal(tick, null);
  pan.scrollLeft = 0;
  mount(table, { ...first, turnNumber: 3 });
  at(time + 500);
  assert.ok(camera.zoom > 3);
  mount(table, { ...first, turnNumber: 3, phase: 'turn', dice: [6, 3] });
  assert.equal(table.dataset.player, undefined);
  assert.ok(!table.classList.contains('turn-focus'));
  at(time + 1120);
  assert.equal(camera.zoom, 1);
  assert.equal(tick, null);
  motion.matches = true;
  mount(table, { ...first, turnNumber: 4 });
  assert.equal(camera.zoom, 1);
  assert.equal(tick, null);
  motion.matches = false;
  unmount();
});

test('one sound per landing survives redraws and a request for a card interrupts the walk', () => {
  sounds.length = 0;
  const { state, plan } = start(1012, 4);
  for (let ms = 0; ms < plan.duration; ms += 28) {
    at(ms);
    if (ms % 280 === 0) mount(table, { ...state });
  }
  at(plan.duration + 1);
  assert.deepEqual(
    sounds,
    state.move.path.map((_, i) => i + 1)
  );
  const run = start(1012, 4);
  at(1700);
  mount(table, { ...run.state, phase: 'show', pending: { player: 0, by: 1, cards: [2, 8, 16] } });
  assert.equal(tick, null);
  assert.ok(table.classList.contains('inside-set') && !table.classList.contains('walking'));
  assert.equal(subject().position.z, place(4).z);
  unmount();
});

test('portrait and wide interiors fill their viewport without stretching a detective', () => {
  for (const [w, h] of [[374, 510], [371, 672], [810, 601]]) {
    const { plan } = start(1006, 3);
    size(w);
    for (const el of [pan, table]) Object.defineProperty(el, 'clientHeight', { value: h, configurable: true });
    resize();
    at(plan.duration + 1);
    const canvas = table.querySelector('canvas');
    assert.deepEqual([canvas.width, canvas.height], [w, h]);
    const pixels = pt => {
      const { x, y } = pt.project(camera);
      return new T.Vector2(w * (1 + x) / 2, h * (1 - y) / 2);
    };
    const centre = subject().position.clone().add(new T.Vector3(0, 36, 0));
    const p = pixels(centre.clone());
    const along = (x,y) => centre.clone().add(new T.Vector3(x, y, 0).applyQuaternion(camera.quaternion));
    assert.ok(Math.abs(p.distanceTo(pixels(along(10, 0))) - p.distanceTo(pixels(along(0, 10)))) < .001);
    assert.ok(Math.abs(p.x / w - .5) < .01 && Math.abs(p.y / h - .245) < .01);
    assert.ok(!scene.getObjectByName('actor-1').visible);
    table.removeAttribute('data-interior');
    size(w);
    table.dispatchEvent(new window.Event('studio-view'));
    assert.equal(camera.zoom, 1);
    assert.ok(scene.getObjectByName('actor-1').visible);
    unmount();
  }
});
