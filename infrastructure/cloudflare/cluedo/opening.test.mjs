import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { opening, preferHD, shouldOpen } from '../../../portfolio/public/games/cluedo/opening.js';
import { coordinates, STARTS } from '../../../portfolio/public/games/cluedo/map.js';

const { JSDOM } = createRequire(new URL('../../../portfolio/package.json', import.meta.url))('jsdom');
const { window } = new JSDOM('<dialog id="opening"></dialog>', { url: 'http://127.0.0.1:8794/' });
// Exercise direct streaming here. The iPad cases explicitly use WebKit.
Object.defineProperty(window.navigator, 'vendor', { value: 'Google Inc.', configurable: true });
const { document } = window;
const $ = selector => document.querySelector(selector);
const stage = $('#opening');
stage.showModal = () => stage.setAttribute('open', '');
stage.close = () => stage.removeAttribute('open');
const video = window.HTMLMediaElement.prototype;
video.play = async () => {};
video.load = video.pause = () => {};
Object.assign(globalThis, { window, document, matchMedia: () => ({ matches: false }) });

function deal(t, count = 6, full = true) {
  window.localStorage.setItem('midnight:intro', JSON.stringify(full));
  document.documentElement.lang = 'en';
  const players = Array.from({ length: count }, (_, id) => ({ id, name: 'P' + id, character: 5-id }));
  const state = { me: 0, first: count-1, turn: count-1, players, phase: 'roll', turnNumber: 1, gameId: crypto.randomUUID() };
  let signal, src;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    signal = options.signal;
    src = _url;
    return { ok: true, blob: async () => new Blob(['local video']) };
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.ok(shouldOpen(state));
  const done = t.mock.fn();
  const film = opening(state, done);
  t.after(film.finish);
  assert.equal(shouldOpen(state), true, 'A reload before landing must still require the wheel');
  return { film, done, state, signal, src };
}

test('the camera enters after midnight, widens, and finishes before the diagram and wheel', async t => {
  const { film, state, done, signal } = deal(t);
  await setImmediate();
  const movie = $('video');
  const plan = $('.floor-plan');
  assert.ok(movie.classList.contains('running'));
  t.mock.timers.tick(5800);
  assert.equal($('.draw-stage').hidden, true);
  assert.equal(plan.hidden, true);
  movie.currentTime = 6.3;
  movie.ontimeupdate();
  assert.equal($('.film.overhead'), null);
  movie.currentTime = 8.3;
  movie.ontimeupdate();
  assert.ok($('.film.overhead'));
  t.mock.timers.tick(4200);
  movie.onended();
  assert.equal(plan.hidden, false);
  assert.equal(plan.querySelectorAll('.ink-room').length, 9);
  assert.equal(plan.querySelectorAll('text')[8].textContent, 'Study');
  document.documentElement.lang = 'zh-HK';
  film.translate();
  assert.equal(plan.querySelectorAll('text')[8].textContent, '書房');
  assert.deepEqual([...plan.querySelectorAll('circle')].map(pin => Number(pin.getAttribute('cx'))),
    state.players.map(p => coordinates(STARTS[p.character])[0] * 1072));
  t.mock.timers.tick(1649);
  assert.equal($('.draw-stage').hidden, true);
  t.mock.timers.tick(1);
  assert.equal($('.draw-stage').hidden, false);
  assert.equal($('.film').hidden, true);
  assert.equal(movie.hasAttribute('src'), false);
  assert.equal(signal.aborted, true);
  t.mock.timers.tick(2990);
  assert.equal($('.winner'), null);
  assert.equal($('.role').textContent, '');
  assert.equal($('.draw-stage h2').textContent, '誰先開始？');
  const end = new window.Event('animationend', { bubbles: true });
  Object.defineProperty(end, 'animationName', { value: 'spin-wheel' });
  $('.medal').dispatchEvent(end);
  assert.equal($('.winner'), null, 'Nested animations must not reveal the result');
  $('.rotor').dispatchEvent(end);
  assert.equal(shouldOpen(state), false);
  assert.equal($('.winner bdi').textContent, 'P5');
  assert.equal($('.draw-stage.landed h2').textContent, 'P5 先開始');
  t.mock.timers.tick(1450);
  assert.equal(done.mock.callCount(), 1);
  assert.equal(stage.childElementCount, 0);
  film.finish();
  assert.equal(done.mock.callCount(), 1);
});

test('skipping in the board reveal leaves no stale video or double spin', async t => {
  const { done } = deal(t, 4);
  await setImmediate();
  const movie = $('video');
  movie.onended();
  $('.skip-film').click();
  assert.equal($('.draw-stage').hidden, false);
  assert.equal(movie.onended, null);
  assert.equal(movie.ontimeupdate, null);
  assert.equal(movie.onerror, null);
  $('.skip-film').click();
  assert.equal(done.mock.callCount(), 0);
  t.mock.timers.tick(4000);
  t.mock.timers.tick(1450);
  assert.equal(done.mock.callCount(), 1);
  assert.equal(stage.childElementCount, 0);
});

test('a failed playback still introduces the rooms, then shows the selected player', async t => {
  t.mock.method(video, 'play', async () => { throw new Error('autoplay blocked'); });
  const { done } = deal(t, 5);
  await setImmediate();
  t.mock.timers.tick(1800);
  assert.equal($('.floor-plan').hidden, false);
  assert.equal($('.draw-stage').hidden, true);
  t.mock.timers.tick(1650);
  assert.equal($('.winner'), null);
  t.mock.timers.tick(4000);
  assert.equal($('.winner bdi').textContent, 'P4');
  $('.skip-film').click();
  assert.equal(done.mock.callCount(), 1);
});

test('a stalled decoder cannot hold up a solo or private room opening', async t => {
  const { done } = deal(t, 3);
  await setImmediate();
  t.mock.timers.tick(12000);
  assert.equal($('.floor-plan').hidden, false);
  t.mock.timers.tick(1650);
  assert.equal($('.draw-stage').hidden, false);
  t.mock.timers.tick(4000);
  $('.skip-film').click();
  assert.equal(done.mock.callCount(), 1);
});

test('intro off downloads only the short shot, waits one second and forces the draw', async t => {
  const { done, state, src } = deal(t, 6, false);
  assert.equal(src, './board-reveal.mp4');
  await setImmediate();
  assert.ok($('.film.brief .running'));
  assert.equal($('.skip-film').hidden, true);
  t.mock.timers.tick(999);
  assert.equal($('.draw-stage').hidden, true);
  t.mock.timers.tick(1);
  assert.equal($('.draw-stage').hidden, false);
  assert.equal($('.skip-film').hidden, true);
  const cancel = new window.Event('cancel', { cancelable:true });
  stage.oncancel(cancel);
  assert.equal(cancel.defaultPrevented, true);
  $('.skip-film').click();
  t.mock.timers.tick(2990);
  assert.equal(done.mock.callCount(), 0);
  assert.equal($('.winner'), null);
  assert.equal($('.draw-stage h2').textContent, 'Who goes first?');
  t.mock.timers.tick(1010);
  assert.equal($('.winner bdi').textContent, 'P5');
  assert.equal(shouldOpen(state), false);
  assert.equal($('.skip-film').textContent, 'Play');
  $('.skip-film').click();
  assert.equal(done.mock.callCount(), 1);
});

test('a blocked quick clip still starts the wheel after one second', async t => {
  t.mock.method(video, 'play', async () => { throw new Error('power saver'); });
  deal(t, 3, false);
  await setImmediate();
  assert.ok($('.film.brief'));
  t.mock.timers.tick(1000);
  assert.equal($('.film').hidden, true);
  assert.equal($('.draw-stage').hidden, false);
  assert.equal($('.winner'), null);
});


test('desktop streams the HD source without a second download and cancels it on skip', async t => {
  t.mock.method(globalThis, 'matchMedia', query => ({ matches: query.includes('min-width') }));
  const { film, src } = deal(t);
  await setImmediate();
  const movie = $('video');
  assert.equal(movie.getAttribute('src'), './arrival-hd.mp4');
  assert.equal(src, undefined, 'the phone clip was not requested');
  assert.ok(movie.muted && movie.hasAttribute('playsinline'));
  assert.ok(movie.classList.contains('running'));
  film.spin();
  assert.equal(movie.hasAttribute('src'), false);
  assert.equal($('.draw-stage').hidden, false);
  assert.equal($('.winner'), null);
  t.mock.timers.tick(4000);
  assert.ok($('.winner'));
});

test('Save Data, mobile data and intro off avoid the HD download', async t => {
  t.mock.method(globalThis, 'matchMedia', query => ({ matches: query.includes('min-width') }));
  t.after(() => { delete window.navigator.connection; });
  for (const connection of [{saveData: true}, {downlink: 1.5}, {effectiveType: '3g'}]) {
    Object.defineProperty(window.navigator, 'connection', {configurable: true, value: connection});
    assert.equal(preferHD(), false);
  }
  delete window.navigator.connection;
  assert.equal(preferHD(), true);
  const { src } = deal(t, 6, false);
  await setImmediate();
  assert.equal(src, './board-reveal.mp4');
  assert.equal($('.winner'), null);
});

test('a failed HD start falls back once and a late failure cannot restart a skipped film', async t => {
  t.mock.method(globalThis, 'matchMedia', query => ({ matches: query.includes('min-width') }));
  const play = t.mock.method(video, 'play', function () {
    return this.getAttribute('src') === './arrival-hd.mp4' ? Promise.reject(new Error('decoder')) : Promise.resolve();
  });
  const { film } = deal(t);
  await setImmediate();
  assert.equal(play.mock.callCount(), 2);
  assert.ok($('video').src.startsWith('blob:'));
  assert.equal($('.film').hidden, false);
  film.spin();
  t.mock.timers.tick(3200);
  assert.equal(play.mock.callCount(), 2);
  assert.equal($('video').hasAttribute('src'), false);
});

test('a stuck HD request cannot start over after a skip or block the mandatory wheel', async t => {
  t.mock.method(globalThis, 'matchMedia', query => ({ matches: query.includes('min-width') }));
  let reject;
  const play = t.mock.method(video, 'play', function () {
    return new Promise((_, fail) => { reject = fail; });
  });
  const { film } = deal(t);
  film.spin();
  reject(new Error('aborted'));
  await setImmediate();
  t.mock.timers.tick(3500);
  assert.equal(play.mock.callCount(), 1);
  assert.equal($('.draw-stage').hidden, false);
  assert.equal($('.winner'), null);
});

test('WebKit on an iPad uses a single seekable HD source and releases it before the draw', async t => {
  t.mock.method(globalThis, 'matchMedia', query => ({ matches: query.includes('min-width') }));
  Object.defineProperty(window.navigator, 'vendor', { value: 'Apple Computer, Inc.', configurable: true });
  t.after(() => Object.defineProperty(window.navigator, 'vendor', { value: 'Google Inc.', configurable: true }));
  const revoke = t.mock.method(URL, 'revokeObjectURL');
  const { film, src, signal } = deal(t);
  assert.equal(src, './arrival-hd.mp4');
  await setImmediate();
  const movie = $('video');
  assert.ok(movie.src.startsWith('blob:'));
  const url = movie.src;
  assert.ok(movie.classList.contains('running'));
  film.spin();
  assert.equal(signal.aborted, true);
  assert.equal(revoke.mock.callCount(), 1);
  assert.equal(revoke.mock.calls[0].arguments[0], url);
  assert.equal(movie.hasAttribute('src'), false);
  assert.equal($('.draw-stage').hidden, false);
  assert.equal($('.winner'), null);
});

test('a skip during the iPad download cannot start the film over the wheel', async t => {
  t.mock.method(globalThis, 'matchMedia', query => ({ matches: query.includes('min-width') }));
  Object.defineProperty(window.navigator, 'platform', { value: 'iPad', configurable: true });
  t.after(() => { delete window.navigator.platform; });
  const play = t.mock.method(video, 'play');
  const { film, signal } = deal(t);
  film.spin();
  await setImmediate();
  assert.equal(signal.aborted, true);
  assert.equal(play.mock.callCount(), 0);
  assert.equal($('video').hasAttribute('src'), false);
  assert.equal($('.draw-stage').hidden, false);
  assert.equal($('.winner'), null);
});

for (const size of [3, 4, 5, 6]) {
  test('sealed case, shuffle and private deal before the wheel for ' + size + ' seats', t => {
    const { state, film, done } = deal(t, size, size % 2 === 0);
    const hand = [14, 6, 0, 13, 12, 4].slice(0, Math.ceil(18 / size));
    state.hand = hand;
    const phase = () => $('.deal-stage')?.dataset.phase;
    if (size % 2 === 0) $('video').onended();
    t.mock.timers.tick(size % 2 === 0 ? 1650 : 1000);
    assert.equal(phase(), 'seal');
    assert.deepEqual([...stage.querySelectorAll('.category-back b')].map(b => b.textContent),
      ['Suspect', 'Weapon', 'Room']);
    assert.equal($('.case-packet .illustration'), null);
    assert.ok($('.draw-stage').hidden);
    assert.equal($('.winner'), null);
    t.mock.timers.tick(1660);
    assert.equal(phase(), 'shuffle');
    t.mock.timers.tick(800);
    assert.equal(phase(), 'deal');
    assert.equal(stage.querySelectorAll('.to-seat').length, 18 - hand.length);
    assert.deepEqual([...stage.querySelectorAll('.deal-stage .clue')].map(el =>
      Number(el.className.match(/evidence-(\d+)/)[1])), [...hand].sort((a,b) => a-b));
    assert.equal(stage.querySelectorAll('.dealt-hand .deal-back').length, hand.length);
    t.mock.timers.tick(1442);
    assert.equal(phase(), 'hand');
    document.documentElement.lang = 'zh-HK';
    film.translate();
    assert.equal($('.deal-stage h2').textContent, '你的手牌');
    assert.equal($('.dealt-hand .card-name').textContent, '薇拉');
    t.mock.timers.tick(1999);
    assert.equal(phase(), 'hand');
    t.mock.timers.tick(1);
    assert.equal(phase(), 'close');
    assert.ok($('.opening-map .floor-plan:not([hidden])'));
    assert.equal(stage.querySelectorAll('.deal-seat').length, size);
    assert.equal($('.deal-seat.mine bdi').textContent, '你');
    assert.ok([...stage.querySelectorAll('.to-seat')].every(el => +el.dataset.recipient > 0));
    t.mock.timers.tick(1320);
    assert.equal($('.deal-stage'), null);
    assert.ok($('.opening-map:not([hidden]) .floor-plan'));
    assert.equal($('.draw-stage').hidden, false);
    assert.equal($('.winner'), null);
    assert.equal(shouldOpen(state), true);
    t.mock.timers.tick(4000);
    assert.equal($('.winner bdi').textContent, 'P' + (size - 1));
    t.mock.timers.tick(1450);
    assert.equal(done.mock.callCount(), 1);
  });
}

test('a live request or explicit skip during the deal cannot restart it or bypass the wheel', t => {
  const { state, film, done } = deal(t);
  state.hand = [3, 7, 12];
  $('.skip-film').click();
  assert.ok($('.deal-stage'));
  assert.ok($('.draw-stage').hidden);
  film.spin();
  assert.equal($('.deal-stage'), null);
  assert.equal($('.draw-stage').hidden, false);
  assert.equal($('.winner'), null);
  film.quickReveal();
  t.mock.timers.tick(3999);
  assert.equal($('.winner'), null);
  t.mock.timers.tick(1);
  assert.ok($('.winner'));
  $('.skip-film').click();
  t.mock.timers.tick(9000);
  assert.equal(done.mock.callCount(), 1);
  assert.equal(stage.childElementCount, 0);
});

test('the card fan returns to the local medallion and other backs follow their seats after rotation', t => {
  const { film, state } = deal(t, 4);
  state.hand = [0, 2, 6, 11, 15];
  const app = document.createElement('main');
  app.id = 'app';
  app.innerHTML = `<ol class="roster">${state.players.map(p =>
    `<li data-seat="${p.id}"><span class="player-medallion"><i class="portrait"></i></span></li>`
  ).join('')}</ol>`;
  document.body.append(app);
  t.after(() => app.remove());
  let portrait = false;
  const centres = () => portrait ? [[45, 80], [135, 80], [225, 80], [315, 80]] :
    [[70, 405], [955, 201], [955, 412], [955, 704]];
  app.querySelectorAll('.portrait').forEach((el, i) => {
    el.getBoundingClientRect = () => {
      const [x, y] = centres()[i];
      return { left: x - 20, top: y - 20, width: 40, height: 40 };
    };
  });
  const plan = $('.floor-plan');
  $('.skip-film').click();
  const panel = $('.deal-stage');
  Object.defineProperties(panel, {
    clientWidth: { get: () => portrait ? 360 : 1440 },
    clientHeight: { get: () => portrait ? 820 : 900 }
  });
  const cards = panel.querySelectorAll('.dealt-hand .clue');
  cards.forEach((card, i) => {
    Object.defineProperties(card, {
      offsetLeft: { value: 190 + 100 * i }, offsetTop: { value: 528 },
      offsetWidth: { value: 84 }, offsetHeight: { value: 112 }
    });
  });
  const property = (el, name) => parseFloat(el.style.getPropertyValue('--' + name));
  function check() {
    for (const el of panel.querySelectorAll('[data-recipient]')) {
      const xy = centres()[+el.dataset.recipient];
      assert.deepEqual([property(el, 'seat-x'), property(el, 'seat-y')], xy);
    }
    cards.forEach((card, i) => {
      const x = 232 + 100 * i + property(card, 'home-x');
      const y = 584 + property(card, 'home-y');
      assert.deepEqual([x, y], centres()[0]);
    });
  }
  t.mock.timers.tick(1660);
  t.mock.timers.tick(800);
  assert.equal($('.opening-map .floor-plan'), plan);
  assert.equal(panel.dataset.phase, 'deal');
  check();
  portrait = true;
  window.dispatchEvent(new window.Event('resize'));
  check();
  assert.equal(panel.style.getPropertyValue('--columns'), '3');
  t.mock.timers.tick(1442);
  t.mock.timers.tick(2000);
  assert.equal(panel.dataset.phase, 'close');
  check();
  t.mock.timers.tick(1320);
  assert.equal($('.opening-map .floor-plan'), plan);
  assert.equal($('.draw-stage').hidden, false);
  assert.ok(!panel.isConnected);
  film.finish();
  assert.ok(!plan.isConnected);
});

test('uneven hands follow the original deal order even when the viewer sits last', t => {
  const { state, film } = deal(t, 5);
  state.me = state.players[4].id;
  state.hand = [1, 7, 16];
  $('.skip-film').click();
  t.mock.timers.tick(1660);
  t.mock.timers.tick(800);
  const seats = [...stage.querySelectorAll('.deal-seat')];
  assert.deepEqual(seats.map(el => el.querySelector('bdi').textContent), ['You', 'P0', 'P1', 'P2', 'P3']);
  assert.deepEqual(seats.map(el => Number(el.querySelector('.deal-count').textContent)), [3, 4, 4, 4, 3]);
  const backs = [...stage.querySelectorAll('.to-seat')];
  assert.deepEqual(backs.map(el => +el.dataset.recipient), [1,2,3,4, 1,2,3,4, 1,2,3,4, 1,2,3]);
  assert.equal(stage.querySelectorAll('.to-seat .illustration').length, 0);
  assert.equal(stage.querySelectorAll('.dealt-hand .clue').length, 3);
  film.finish();
});

test('a long first-player name remains literal, complete and separate from the result in either language', t => {
  const { state, film } = deal(t, 3);
  const name = '嘉賓 <i>VIP</i> 陳小明';
  state.players.at(-1).name = name;
  film.spin();
  assert.equal($('.draw-stage h2 bdi'), null);
  t.mock.timers.tick(4000);
  const heading = $('.draw-stage h2');
  assert.equal(heading.querySelector('.long-name').textContent, name);
  assert.equal(heading.querySelector('i'), null);
  assert.equal(heading.textContent, name + ' goes first');
  document.documentElement.lang = 'zh-HK';
  film.translate();
  assert.equal(heading.textContent, name + ' 先開始');
});
