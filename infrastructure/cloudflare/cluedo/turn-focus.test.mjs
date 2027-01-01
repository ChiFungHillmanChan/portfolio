import { effects } from '../../../portfolio/public/games/cluedo/score.js';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { STARTS, coordinates, pawnOffset, TURN_FOCUS_MS } from '../../../portfolio/public/games/cluedo/map.js';

const three = createRequire(import.meta.url)('../../../portfolio/public/games/cluedo/vendor/three-0.149.0.min.js');
const { JSDOM } = createRequire(new URL('../../../portfolio/package.json', import.meta.url))('jsdom');
const { document } = new JSDOM('<div class="pan"></div>').window;
const pan = document.querySelector('.pan');
const motion = { matches: false };
const context = new Proxy({}, { get: () => () => {} });
document.defaultView.HTMLCanvasElement.prototype.getContext = () => context;

// The camera and dice have independent frame requests. Run
// each still-pending callback once per simulated display frame.
const pending = new Map();
let now, serial = 0, scene;
function advance(ms) {
  now += ms;
  for (const [id, fn] of [...pending]) {
    if (pending.delete(id)) fn(now);
  }
}
class Renderer {
  shadowMap = {};
  domElement = document.createElement('canvas');
  getContext() { return { isContextLost: () => false }; }
  setSize() {}
  render(world) {
    scene = world;
    scene.updateMatrixWorld();
  }
}
Object.assign(globalThis, {
  document, devicePixelRatio: 1,
  window: { THREE: { ...three, WebGLRenderer: Renderer, TextureLoader: class { load() { return new three.Texture(); } } } },
  matchMedia: () => motion,
  requestAnimationFrame(fn) { pending.set(++serial, fn); return serial; },
  cancelAnimationFrame(id) { pending.delete(id); },
  ResizeObserver: class { observe() {} disconnect() {} },
});

const { mount, unmount, focusTurn } = await import('../../../portfolio/public/games/cluedo/board.js');
const players = [
  { id: 2, character: 1, pos: STARTS[1] },
  { id: 5, character: 4, pos: STARTS[4] },
  { id: 1, character: 0, pos: STARTS[0] },
];
const first = { gameId: 'case', size: 3, players, me: 1, phase: 'roll', turnNumber: 1, turn: 2 };
const side = 390;
function replaceBoard(enlarged = false) {
  pan.innerHTML = '<div id="table" class="flat"><img class="estate"></div>';
  const table = pan.firstElementChild;
  pan.classList.toggle('enlarged', enlarged);
  for (const size of ['clientWidth', 'clientHeight']) {
    Object.defineProperty(pan, size, { value: side, configurable: true });
    Object.defineProperty(table, size, { value: enlarged ? Math.round(side * 1.84) : side });
  }
  return table;
}
function assertRestored(table) {
  assert.equal(table.classList.contains('turn-focus'), false);
  assert.equal(table.dataset.player, undefined);
  assert.equal(table.style.transform, '');
  assert.equal(table.style.transformOrigin, '');
  assert.equal(table.querySelector('span[aria-hidden]'), null);
}
test.beforeEach(t => {
  now = 0;
  t.mock.method(performance, 'now', () => now);
  motion.matches = false;
  pan.scrollLeft = pan.scrollTop = 0;
});
test.afterEach(() => {
  unmount();
  assert.equal(pending.size, 0, 'no animation survives leaving the board');
});

test('after the wheel, redrawing the deal neither restarts nor extends the longer focus or slow pull-back', () => {
  const old = replaceBoard();
  mount(old, first);
  assert.equal(old.dataset.player, '2');
  advance(500);
  const middle = old.style.transform;
  assert.ok(Number(middle.match(/scale\((.+?)\)/)[1]) > 1.5);
  const table = replaceBoard();
  mount(table, { ...first, players: structuredClone(players) });
  assertRestored(old);
  assert.equal(table.style.transform, middle);
  advance(560);
  assert.equal(table.style.transform, middle, 'the player remains centred for a longer look');
  advance(410);
  const zoom = Number(table.style.transform.match(/scale\((.+?)\)/)[1]);
  assert.ok(zoom > 1.1 && zoom < Number(middle.match(/scale\((.+?)\)/)[1]), 'slow zoom out');
  advance(TURN_FOCUS_MS - 1471);
  assert.ok(table.classList.contains('turn-focus'));
  advance(1);
  assertRestored(table);
  advance(100);
  assert.equal(pending.size, 0);
  mount(table, { ...first });
  assertRestored(table);
  assert.equal(pending.size, 0);
});

test('a spectator sees the next player at their summoned seat in a shared room', () => {
  const table = replaceBoard();
  const asker = { ...players[0], pos: 7 };
  const before = { ...first, phase: 'suggest', players: [asker, ...players.slice(1)] };
  mount(table, before);
  const moved = [asker, { ...players[1], pos: 7 }, players[2]];
  mount(table, { ...before, phase: 'show', players: moved });
  advance(240);
  assertRestored(table);
  mount(table, { ...first, turn: 5, turnNumber: 2, players: moved });
  advance(500);
  assert.equal(table.dataset.player, '5');
  const [, dx, dy, zoom] = table.style.transform
    .match(/translate3d\((.+?)px,\s*(.+?)px,\s*0\) scale\((.+?)\)/).map(Number);
  const [x, y] = coordinates(7);
  assert.ok(zoom > 1.5);
  assert.ok(Math.abs(dx + (x + pawnOffset(1, 2)) * side * zoom - side / 2) < 1);
  assert.ok(Math.abs(dy + y * side * zoom - side / 2) < 1);
  advance(TURN_FOCUS_MS - 500);
  assertRestored(table);
  assert.equal(pending.size, 0);
});

test('an immediate roll interrupts focus and enlarged dice clear each other and the floor', () => {
  const table = replaceBoard();
  mount(table, { ...first, me: first.turn });
  advance(220);
  assert.ok(table.classList.contains('turn-focus'));
  mount(table, { ...first, me: first.turn, phase: 'turn', dice: [6, 3], die: 9 });
  assertRestored(table);
  const dice = scene.children.filter(o => o.children.length === 7);
  assert.equal(dice.length, 2);
  // Measure the real rounded mesh vertices, independently of the formula
  // used by the renderer to separate moving cubes.
  const point = new three.Vector3();
  for (let elapsed = 20; elapsed <= 1040; elapsed += 20) {
    advance(20);
    const [left, right] = dice.map(die => {
      assert.ok(die.visible);
      const mesh = die.children[0];
      const positions = mesh.geometry.attributes.position;
      const bounds = new three.Box3();
      for (let i = 0; i < positions.count; i++) {
        bounds.expandByPoint(point.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld));
      }
      assert.ok(bounds.min.y >= -1e-6, 'die above the floor at ' + elapsed);
      return bounds;
    });
    assert.ok(left.max.x < right.min.x, 'dice separated at ' + elapsed);
    if (elapsed === 520) assert.ok(dice.every(die => Math.abs(die.scale.x - 1.8) < .001));
  }
  assert.ok(dice.every(die => Math.abs(die.scale.x - .68) < .001));
  assertRestored(table);
  assert.equal(pending.size, 0);
});

test('flat boards respect mid-turn resume, manual zoom, panning, reduced motion and exit', () => {
  let table = replaceBoard();
  focusTurn(table, { ...first, phase: 'turn', turnNumber: 4, dice: [4, 1] });
  assertRestored(table);
  const roll = n => focusTurn(table, { ...first, turnNumber: n });
  roll(5);
  advance(300);
  assert.ok(table.classList.contains('turn-focus'));
  pan.classList.add('enlarged');
  advance(16);
  assertRestored(table);
  table = replaceBoard(true);
  pan.scrollLeft = 75;
  pan.scrollTop = 92;
  roll(6);
  advance(300);
  assert.ok(table.classList.contains('turn-focus'));
  pan.scrollLeft = 128;
  advance(16);
  assertRestored(table);
  assert.deepEqual([pan.scrollLeft, pan.scrollTop], [128, 92]);
  motion.matches = true;
  roll(7);
  assertRestored(table);
  assert.equal(pending.size, 0);
  motion.matches = false;
  roll(8);
  advance(120);
  unmount();
  assertRestored(table);
});

test('a shoe tap follows each landed step and never repeats on a redraw or after leaving', t => {
  const sound = t.mock.method(effects, 'step', () => {});
  const table = replaceBoard();
  const from = players[0].pos;
  const path = [from + 1, from + 2, from + 3];
  const to = path.at(-1);
  mount(table, { ...first, phase: 'turn' });
  const moved = { ...first, phase: 'review', players: [{ ...players[0], pos: to }, ...players.slice(1)],
    move: { from, path, to, player: players[0].id } };
  mount(table, moved);
  advance(340);
  assert.equal(sound.mock.callCount(), 0);
  advance(150);
  assert.equal(sound.mock.callCount(), 1);
  mount(replaceBoard(), { ...moved });
  advance(10);
  assert.equal(sound.mock.callCount(), 1);
  advance(180);
  advance(180);
  assert.deepEqual(sound.mock.calls.map(c => c.arguments[0]), [1, 2, 3]);
  unmount();
  advance(500);
  assert.equal(sound.mock.callCount(), 3);
});
