import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { BOUNDS, STARTS, TILES, ROOMS, coordinates, routes, walkDuration, TURN_FOCUS_MS, WALK_IN, WALK_OUT } from '../../../portfolio/public/games/cluedo/map.js';

// Exercise the actual scene graph, projection, animation and dice geometry.
// Only the GPU, canvas texture sources, RAF clock and element size are fakes.
const three = createRequire(import.meta.url)('../../../portfolio/public/games/cluedo/vendor/three-0.149.0.min.js');
const { JSDOM } = createRequire(new URL('../../../portfolio/package.json', import.meta.url))('jsdom');
const { document } = new JSDOM('<div class="pan"><div id="table"><img class="estate"></div></div>').window;
const target = document.querySelector('#table');
const pan = target.parentElement;
function viewport(side, manual = false) {
  pan.classList.toggle('enlarged', manual);
  for (const prop of ['clientWidth', 'clientHeight']) {
    Object.defineProperty(pan, prop, { value: side, configurable: true });
    Object.defineProperty(target, prop, { value: Math.round(side * (manual ? 1.84 : 1)), writable: true, configurable: true });
  }
}
viewport(720);
const events = {};
const motion = { matches: true };
let scene, camera, canvas, resize, tick, lost = false, frames = 0;
const context = new Proxy({}, { get: () => () => {} });
document.defaultView.HTMLCanvasElement.prototype.getContext = () => context;
class Renderer {
  shadowMap = {};
  constructor() {
    canvas = this.domElement = document.createElement('canvas');
    canvas.addEventListener = (name, fn) => { events[name] = fn; };
  }
  getContext() { return { isContextLost: () => lost }; }
  setSize(width, height) { Object.assign(this.domElement, { width, height }); }
  render(world, lens) {
    world.updateMatrixWorld();
    scene = world;
    camera = lens;
    frames++;
  }
}
Object.assign(globalThis, {
  window: { THREE: { ...three, WebGLRenderer: Renderer, TextureLoader: class { load() { return new three.Texture(); } } } },
  matchMedia: () => motion,
  document,
  cancelAnimationFrame: () => { tick = undefined; },
  requestAnimationFrame: fn => { tick = fn; return 1; },
  devicePixelRatio: 3,
  ResizeObserver: class {
    constructor(cb) { resize = cb; }
    observe() {}
    disconnect() {}
  },
});

const { mount, unmount } = await import('../../../portfolio/public/games/cluedo/board.js');
const players = [4, 0, 3, 5, 1, 2].map((character, id) => ({ id, character, pos: STARTS[character] }));
const state = { phase: 'turn', turn: 1, turnNumber: 4, size: 6, gameId: 'test', players };
const pieces = () => scene.children.filter(model => model.children[0]?.geometry?.type === 'LatheGeometry');
const dice = () => scene.children.filter(model => model.children.length === 7);

test('the 3D top faces match all 36 ordered rolls, including in reduced motion', () => {
  for (let a = 1; a <= 6; a++) {
    for (let b = 1; b <= 6; b++) {
      mount(target, { ...state, dice: [a, b], die: a + b });
      assert.equal(dice().length, 2);
      for (const [i, die] of dice().entries()) {
        const top = die.children.slice(1).filter(face => new three.Vector3(0, 0, 1)
          .applyQuaternion(face.getWorldQuaternion(new three.Quaternion())).y > .999);
        assert.equal(top.length, 1);
        assert.equal(top[0].children.length, [a, b][i]);
      }
      assert.equal(tick, undefined);
    }
  }
  unmount();
});

test('every clickable corridor and room lines up with the assigned character and its base', () => {
  const stateWithPawn = { ...state, size: 1, turn: 0 };
  for (const pos of [...ROOMS.keys(), ...TILES]) {
    const [x, y] = coordinates(pos);
    assert.ok(Math.min(x, y, 1 - x, 1 - y) > .03);
    mount(target, { ...stateWithPawn, players: [{ ...players[0], pos }] });
    const pawns = pieces();
    assert.equal(pawns.length, 6);
    const [pawn] = pawns.filter(p => p.visible);
    assert.equal(pawn, pawns[players[0].character]);
    const projected = pawn.position.clone().project(camera);
    assert.ok(Math.abs((projected.x + 1) / 2 - x) < .001);
    // The pawn's foot sits 1.5% lower so the raised portrait centres on its tile.
    assert.ok(Math.abs((1 - projected.y) / 2 - y - .015) < .001);
  }
  unmount();
});

test('six portraits fit across each room above the name and distance', () => {
  const radius = .365 / 14;
  for (const [pos, [left, top, right, bottom]] of BOUNDS.entries()) {
    mount(target, { ...state, players: players.map(p => ({ ...p, pos })) });
    const pins = pieces().filter(p => p.visible);
    assert.equal(pins.length, 6);
    for (const pawn of pins) {
      const centre = pawn.position.clone().add(new three.Vector3(0, .626, 0)).project(camera);
      const x = (centre.x + 1) / 2, y = (1 - centre.y) / 2;
      assert.ok(x - radius >= left / 1072 && x + radius <= right / 1072, 'room width ' + pos);
      assert.ok(y - radius >= top / 1080 && y + radius < (top + bottom) / 2160, 'upper portion ' + pos);
    }
  }
  unmount();
});

test('the animation clock stops after a deal, roll or walk and a lost context uses flat controls', t => {
  let now = 100;
  t.mock.method(performance, 'now', () => now);
  motion.matches = false;
  mount(target, { ...state, turnNumber: 1, phase: 'roll' });
  assert.ok(tick);
  now += TURN_FOCUS_MS + 1;
  tick();
  assert.equal(tick, undefined);
  assert.equal(canvas.width, 1440);
  const idle = frames;
  resize();
  assert.equal(frames, idle);
  // A live update while the mobile map is hidden should not render. Opening
  // the board at its previous size must still restore the current frame.
  target.clientWidth = 0;
  mount(target, { ...state, turnNumber: 2 });
  assert.equal(frames, idle);
  assert.equal(tick, undefined);
  target.clientWidth = 720;
  resize();
  assert.equal(frames, idle + 1);
  resize();
  assert.equal(frames, idle + 1);
  viewport(2200);
  resize();
  assert.equal(canvas.width, 1600);
  assert.equal(canvas.height, 1600);
  const roll = { ...state, turnNumber: 1, die: 8, dice: [3, 5] };
  mount(target, roll);
  now += 500;
  tick();
  assert.ok(dice().every(die => die.position.y > .612));
  now += 600;
  tick();
  assert.equal(tick, undefined);
  const actor = players[1];
  const path = [...routes(actor.pos, roll.die).values()].find(p => p.length === 5);
  const moving = pieces()[actor.character];
  const start = moving.position.clone();
  const move = { player: 1, path, from: actor.pos, to: path.at(-1) };
  mount(target, { ...roll, phase: 'review', move,
    players: players.map(p => p.id === actor.id ? { ...p, pos: path.at(-1) } : p) });
  now += WALK_IN + 100;
  tick();
  assert.ok(moving.position.y > start.y);
  assert.ok(moving.rotation.z > 0);
  now += walkDuration(move) - WALK_IN - 100;
  tick();
  assert.equal(tick, undefined);
  assert.equal(moving.position.y, start.y);
  assert.equal(moving.rotation.z, 0);
  assert.ok(moving.position.distanceTo(start) > .25);
  lost = true;
  events.webglcontextlost();
  assert.ok(target.classList.contains('flat'));
  assert.equal(tick, undefined);
  lost = false;
  events.webglcontextrestored();
  assert.equal(target.classList.contains('flat'), false);
  unmount();
  assert.equal(canvas.parentElement, null);
  assert.equal(canvas.width, 1);
  assert.equal(tick, undefined);
});

test('the close-up follows each step through rotation and restores the manual pan exactly', t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  motion.matches = false;
  const actor = players[state.turn];
  const path = [...routes(actor.pos, 12).values()].find(p => p.length === 12 && p.at(-1) >= 9);
  const move = { player: actor.id, from: actor.pos, to: path.at(-1), path };
  const next = { ...state, move, phase: 'review',
    players: players.map(p => p === actor ? { ...p, pos: move.to } : p) };
  for (const manual of [false, true]) {
    viewport(390, manual);
    pan.scrollLeft = manual ? 72 : 0;
    pan.scrollTop = manual ? 137 : 0;
    mount(target, state);
    const start = now;
    mount(target, next);
    assert.equal(target.dataset.steps, '12');
    assert.equal(target.querySelectorAll('.walk-trail circle').length, 12);
    const duration = walkDuration(move);
    const travel = duration - WALK_IN - WALK_OUT;
    for (let i = 0; i < path.length; i++) {
      now = start + WALK_IN + (i + .5) * travel / path.length;
      if (i === 3) viewport(560, manual);
      if (i === 7) mount(target, { ...next });
      tick();
      assert.equal(target.dataset.step, String(i));
      assert.equal(target.querySelectorAll('.walk-trail circle[fill="#ffe598"]').length, i);
      const [, x, y, scale] = target.style.transform.match(/translate3d\((.+?)px,\s*(.+?)px,\s*0\) scale\((.+?)\)/).map(Number);
      assert.ok(scale > 1.1);
      const pos = pieces()[actor.character].position.clone().project(camera);
      const u = x + (1 + pos.x) * target.clientWidth * scale / 2 - pan.scrollLeft;
      const v = y + (1 - pos.y) * target.clientWidth * scale / 2 - pan.scrollTop;
      assert.ok(u > 0 && u < pan.clientWidth && v > 0 && v < pan.clientHeight, 'actor in frame');
    }
    now = start + duration;
    tick();
    assert.equal(target.style.transform, '');
    assert.equal(target.querySelector('.walk-trail'), null);
    assert.equal(target.classList.contains('walking'), false);
    assert.equal(pan.classList.contains('enlarged'), manual);
    assert.equal(pan.scrollLeft, manual ? 72 : 0);
    assert.equal(pan.scrollTop, manual ? 137 : 0);
    assert.equal(tick, undefined);
    unmount();
  }
});

test('a passage uses its own crossing; context loss, reduced motion and exit remove the close-up', t => {
  let now = 100;
  t.mock.method(performance, 'now', () => now);
  viewport(430);
  pan.scrollLeft = pan.scrollTop = 0;
  const at = pos => players.map(p => p.id === state.turn ? { ...p, pos } : p);
  const move = { player: state.turn, from: 0, to: 8, path: [8], passage: true };
  for (const end of ['lost', 'reduce', 'exit']) {
    motion.matches = end === 'reduce';
    mount(target, { ...state, players: at(0) });
    mount(target, { ...state, phase: 'suggest', move, players: at(8) });
    if (motion.matches) {
      assert.equal(tick, undefined);
    } else {
      now += walkDuration(move) / 2;
      tick();
      assert.ok(target.classList.contains('walking'));
      assert.ok(target.querySelector('.walk-trail [stroke-dasharray]'));
      if (end === 'lost') {
        lost = true;
        events.webglcontextlost();
        assert.equal(target.style.transform, '');
        assert.equal(tick, undefined);
        lost = false;
        events.webglcontextrestored();
      } else unmount();
    }
    assert.equal(target.style.transform, '');
    assert.equal(target.querySelector('.walk-trail'), null);
    assert.equal(tick, undefined);
    unmount();
  }
});
