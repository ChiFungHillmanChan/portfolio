import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { mapFor } from '../../../portfolio/public/games/cluedo/map.js';
import { TILT, place } from '../../../portfolio/public/games/cluedo/studio-layout.js';
import { opening, shouldOpen } from '../../../portfolio/public/games/cluedo/opening.js';
import { cardName } from '../../../portfolio/public/games/cluedo/cards.js';
import { endTime, shot, trackStudio } from '../../../portfolio/public/games/cluedo/studio-flight.js';

const { JSDOM } = createRequire(new URL('../../../portfolio/package.json', import.meta.url))('jsdom');
const { window } = new JSDOM('<dialog id="opening"></dialog><div id="table"></div>', { url: 'http://localhost/' });
const { document } = window;
const $ = selector => document.querySelector(selector);
const stage = $('#opening');
stage.showModal = () => stage.setAttribute('open', '');
stage.close = () => stage.removeAttribute('open');
document.documentElement.dataset.scene = 'studio';
const motion = { matches: false };
Object.assign(globalThis, { window, document, location: window.location, matchMedia: () => motion });
const players = [5, 0, 3].map((character, id) => ({ id, character, name: 'P' + id, pos: id + 3 }));
const state = { scene: 'studio', gameId: 'studio', players, size: 3, me: 0, first: 2, turn: 2, phase: 'roll', turnNumber: 1 };

function start(t, { brief = false, reduced = false, hand } = {}) {
  document.documentElement.lang = 'zh-HK';
  window.sessionStorage.clear();
  window.localStorage.setItem('midnight:intro', JSON.stringify(!brief));
  motion.matches = reduced;
  const fetch = t.mock.method(globalThis, 'fetch', async () => ({ ok: false }));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const film = opening({ ...state, hand }, () => {});
  t.after(() => {
    film.finish();
    assert.equal(fetch.mock.callCount(), 0, 'Neither manor clip should be requested');
  });
  assert.equal($('video'), null);
  assert.equal($('.hub').textContent, '吉');
  return film;
}

test('the studio title cuts to all nine sets, assigned starts and the actual first player', t => {
  const film = start(t);
  assert.equal(stage.getAttribute('aria-label'), '大吉利是');
  assert.equal($('.film-text img').getAttribute('src'), './studio/title.webp');
  assert.match($('.film-text p').textContent, /監製/);
  t.mock.timers.tick(3500);
  assert.equal($('.floor-plan').hidden, false);
  const sets = [...document.querySelectorAll('.ink-room')];
  assert.equal(sets.length, 9);
  assert.equal($('.harbour-map').getAttribute('src'), './studio/sets.webp');
  assert.equal($('.ink-room > rect'), null);
  assert.equal(document.querySelectorAll('.ink-room text')[4].textContent, '電影廠大堂');
  const { STARTS, coordinates } = mapFor('studio');
  assert.deepEqual([...document.querySelectorAll('.ink-pins circle')].map(pin => +pin.getAttribute('cx')),
    players.map(p => coordinates(STARTS[p.character])[0] * 1072));
  for (const lang of ['zh-HK', 'en']) {
    document.documentElement.lang = lang;
    film.translate();
    assert.deepEqual([...document.querySelectorAll('.ink-room text')].map(el => el.textContent),
      sets.map((_, i) => cardName(12 + i)));
  }
  t.mock.timers.tick(2100);
  assert.equal($('.draw-stage').hidden, false);
  assert.ok(shouldOpen(state));
  t.mock.timers.tick(4000);
  assert.equal($('.winner bdi').textContent, 'P2');
  assert.equal(shouldOpen(state), false);
});

test('the gate opens before crossing and the crane aligns the table with the live map', () => {
  for (const aspect of [16/9, 1, 390/844]) {
    assert.equal(shot(0, aspect).doors, 0);
    let pose = shot(0, aspect);
    for (let n = 1; n <= 552; n++) {
      const next = shot(n / 60, aspect);
      if (pose.z > 0 && next.z <= 0) {
        assert.equal(next.doors, 1);
        assert.ok(Math.abs(next.x) < 3 && next.y < 4.6);
      }
      assert.ok(Math.hypot(next.x-pose.x, next.y-pose.y, next.z-pose.z) < .25);
      pose = next;
    }
    assert.equal(pose.pitch, -Math.asin(TILT));
    const viewHeight = 2 * Math.tan(pose.fov * Math.PI / 360) * (pose.y - 1.08) / TILT;
    assert.ok(Math.abs(8 / viewHeight - Math.min(.88, .99 * aspect)) < .0001);
  }
});

test('the 3D shot renders both the road reflection and the stage, then releases its context', () => {
  const three = createRequire(import.meta.url)('../../../portfolio/public/games/cluedo/vendor/three-0.149.0.min.js');
  window.HTMLCanvasElement.prototype.getContext = function () {
    return new Proxy({ canvas:this }, { get: (ctx,key) => ctx[key] || (() => ({ addColorStop() {} })) });
  };
  let tick, freed = false, complete = false, scene, camera;
  const views = [];
  window.THREE = {
    ...three,
    WebGLRenderer: class {
      domElement = document.createElement('canvas');
      setSize() {}
      setRenderTarget() {}
      render(world, lens) {
        scene = world;
        camera = lens;
        views.push({ height:lens.position.y, street:world.children[0].visible, stage:world.children[1].visible });
      }
      dispose() {}
      forceContextLoss() { freed = true; }
    }
  };
  Object.assign(globalThis, {
    devicePixelRatio: 1, cancelAnimationFrame() {},
    requestAnimationFrame(fn) { tick = fn; return 1; }
  });
  const map = mapFor('studio');
  const seats = players.map(p => ({ ...p, pos: map.STARTS[p.character] }));
  const release = trackStudio(stage, [new three.Texture()], () => { complete = true; }, seats);
  assert.ok($('.studio-camera'));
  tick(0);
  assert.ok(views[0].height < 0 && views[1].height > 0 && views[1].street);
  tick(7000);
  assert.ok(views.at(-1).stage && !views.at(-1).street);
  tick(endTime * 1000);
  assert.ok(complete);
  assert.ok(stage.classList.contains('sets-ready'));
  scene.updateMatrixWorld();
  camera.updateMatrixWorld();
  const model = scene.getObjectByName('Fortune Film Studios');
  const cast = model.children.filter(child => child.name.startsWith('actor-'));
  assert.equal(cast.length, seats.length);
  for (const p of seats) {
    const actor = model.getObjectByName('actor-' + p.character);
    const { x, h, z } = place(p.pos);
    assert.ok(actor.visible);
    assert.equal(actor.position.x, x);
    assert.equal(actor.position.z, z);
    assert.ok(Math.abs(actor.position.y - h) < 2);
  }
  for (const id of [...map.TILES, ...map.ROOMS.keys()]) {
    const { x, h, z } = place(id);
    const projected = model.localToWorld(new three.Vector3(x, h, z)).project(camera);
    const [u, v] = map.coordinates(id);
    assert.ok(Math.abs(projected.x - (2*u-1) * .88) < .0001);
    assert.ok(Math.abs(projected.y - (1-2*v) * .88) < .0001);
  }
  const backdrop = document.createElement('div');
  const canvas = $('.studio-camera');
  stage.append(backdrop);
  release.hold(backdrop);
  assert.equal(backdrop.firstElementChild, canvas);
  for (const actor of cast) assert.equal(scene.getObjectByName(actor.name), actor);
  assert.ok(views.at(-1).stage && !views.at(-1).street);
  const held = views.length;
  window.dispatchEvent(new window.Event('resize'));
  assert.equal(views.length, held + 1);
  $('.studio-camera').dispatchEvent(new window.Event('webglcontextlost'));
  assert.equal(stage.classList.contains('sets-ready'), false);
  release();
  assert.equal($('.studio-camera'), null);
  assert.ok(freed);
  window.dispatchEvent(new window.Event('resize'));
  assert.equal(views.length, held + 1);
  backdrop.remove();
});

test('skip, intro off and reduced motion all keep the first-player draw', async t => {
  for (const [name, opts] of [['skip', {}], ['intro off', { brief: true }], ['reduced motion', { reduced: true }]]) {
    await t.test(name, t => {
      start(t, opts);
      if (opts.brief) {
        assert.equal($('.floor-plan').hidden, false);
        t.mock.timers.tick(1000);
      } else if (!opts.reduced) $('.skip-film').click();
      assert.equal($('.draw-stage').hidden, false);
      assert.ok($('.opening-map:not([hidden]) .floor-plan:not([hidden])'));
      assert.equal($('.opening-map .harbour-map').getAttribute('src'), './studio/sets.webp');
      assert.equal($('.winner'), null);
      assert.equal($('.skip-film').hidden, true);
      t.mock.timers.tick(opts.reduced ? 1250 : 4000);
      assert.equal($('.winner bdi').textContent, 'P2');
    });
  }
});

test('reduced motion holds the private cards on the same board and still identifies the first player', t => {
  const film = start(t, { reduced: true, hand: [1, 2, 6, 10, 12, 16] });
  const plan = $('.opening-map .floor-plan');
  assert.ok(plan && !plan.hidden);
  assert.equal($('.deal-stage').dataset.phase, 'hand');
  assert.equal(stage.querySelectorAll('.dealt-hand .clue').length, 6);
  assert.equal($('.deal-seat.mine .deal-count').textContent, '6');
  t.mock.timers.tick(1999);
  assert.equal($('.draw-stage').hidden, true);
  t.mock.timers.tick(1);
  assert.equal($('.deal-stage'), null);
  assert.equal($('.opening-map .floor-plan'), plan);
  assert.equal($('.draw-stage h2').textContent, '誰先開始？');
  t.mock.timers.tick(1250);
  assert.equal($('.draw-stage h2 bdi').textContent, 'P2');
  document.documentElement.lang = 'en';
  film.translate();
  assert.equal($('.draw-stage h2').textContent, 'P2 goes first');
  assert.equal($('.opening-map .floor-plan'), plan);
});

test('one renderer switches between manor pins and the studio cast without stale dice', async () => {
  const three = createRequire(import.meta.url)('../../../portfolio/public/games/cluedo/vendor/three-0.149.0.min.js');
  const table = $('#table');
  Object.defineProperty(table, 'clientWidth', { value: 640 });
  window.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) });
  let models, camera;
  window.THREE = {
    ...three,
    TextureLoader: class { load(name) { return Object.assign(new three.Texture(), { name }); } },
    WebGLRenderer: class {
      shadowMap = {};
      domElement = document.createElement('canvas');
      getContext() { return { isContextLost: () => false }; }
      setSize() {}
      render(scene, lens) { models = scene.children; camera = lens; lens.updateMatrixWorld(); }
    },
  };
  Object.assign(globalThis, {
    devicePixelRatio: 1, cancelAnimationFrame() {},
    ResizeObserver: class { observe() {} disconnect() {} },
  });
  motion.matches = true;
  const { mount, unmount } = await import('../../../portfolio/public/games/cluedo/board.js');
  for (const scene of ['manor', 'studio', 'manor']) {
    mount(table, { ...state, scene, gameId: scene });
    const pawn = scene === 'studio' ? models.find(m => m.name === 'actor-0') :
      models.find(m => m.visible && m.children[0]?.geometry?.type === 'LatheGeometry');
    const [x, y] = mapFor(scene).coordinates(players[1].pos);
    const pos = pawn.position.clone().project(camera);
    const offset = scene === 'studio' ? 0 : .015;
    assert.ok(Math.abs((pos.x + 1) / 2 - x) < .001 && Math.abs((1 - pos.y) / 2 - y - offset) < .001);
    if (scene === 'studio') {
      assert.equal(models.filter(m => m.name.startsWith('actor-') && m.visible).length, 3);
      assert.ok(pawn.getObjectByName('head'));
      assert.equal(pawn.children.filter(o => o.name === 'shoe').length, 2);
      assert.ok(models.some(m => m.getObjectByName('floor-4')));
    } else {
      const portrait = pawn.children.at(-1).children.at(-1);
      assert.equal(portrait.material.map.name, './people.webp');
    }
    assert.equal(models.filter(m => m.visible && m.name === 'die').length, scene === 'studio' ? 0 : 2);
    unmount();
  }
});
