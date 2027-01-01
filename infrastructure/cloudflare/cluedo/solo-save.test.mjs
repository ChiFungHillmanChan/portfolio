import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { singlePlayer, SOLO_KEY } from '../../../portfolio/public/games/cluedo/solo.js';
import { read, save } from '../../../portfolio/public/games/cluedo/ui.js';
import { routes } from '../../../portfolio/public/games/cluedo/map.js';

const { JSDOM } = createRequire(new URL('../../../portfolio/package.json', import.meta.url))('jsdom');
const html = readFileSync(new URL('../../../portfolio/public/games/cluedo/index.html', import.meta.url), 'utf8');
const url = 'https://cluedo.hillmanchan.com/';
const snapshot = () => JSON.parse(window.localStorage.getItem(SOLO_KEY));
const $ = query => document.querySelector(query);

function browser(t, search = '', saved = null) {
  const { window } = new JSDOM(html, { url: url + search, pretendToBeVisual: true });
  t.after(() => window.close());
  if (saved) window.localStorage.setItem(SOLO_KEY, JSON.stringify(saved));
  Object.assign(globalThis, {
    window, location: window.location, history: window.history, document: window.document,
    addEventListener: window.addEventListener.bind(window), matchMedia: () => ({ matches: true }), scrollTo() {}
  });
  const dialog = window.HTMLDialogElement.prototype;
  Object.defineProperty(dialog, 'open', { get() { return this.hasAttribute('open'); } });
  dialog.close = function() { this.removeAttribute('open'); };
  dialog.showModal = function() { this.setAttribute('open', ''); };
  window.Element.prototype.scrollIntoView = () => {};
  window.localStorage.setItem('midnight:music', 'false');
  window.localStorage.setItem('midnight:effects', 'false');
}

function controller() {
  let state;
  return { ...singlePlayer(next => { state = next; }, assert.fail), get state() { return state; } };
}

test('an independent window resumes the same turn, hand, roll, notes and log without a room', t => {
  t.mock.method(crypto, 'getRandomValues', data => data.fill(36));
  browser(t);
  const original = controller();
  original.start(6, { difficulty: 'hard' });
  original.send({ type: 'roll' });
  const { gameId, caseStore } = original.state;
  const notes = { game: gameId, seat: 0, marks: { '4-2': '?' }, suspects: { '4-2': [1, 3] } };
  const log = { game: gameId, open: { 1: false } };
  caseStore.save('notebook', notes);
  caseStore.save('log-sections', log);
  caseStore.save('opening', gameId);
  assert.equal(window.sessionStorage.length, 0);
  const saved = snapshot();
  window.close();
  browser(t, '', saved);
  const roomNotes = { game: 'friends', seat: 1, marks: { '6-4': '!' } };
  save('notebook', roomNotes);
  const fresh = controller();
  assert.equal(fresh.saved().id, gameId);
  assert.equal(fresh.resume(), true);
  assert.equal(location.search, '?solo');
  assert.deepEqual(snapshot().game, saved.game);
  assert.equal(fresh.state.phase, 'turn');
  assert.deepEqual(fresh.state.hand, original.state.hand);
  assert.deepEqual(fresh.state.dice, original.state.dice);
  assert.equal(fresh.state.solution, null);
  assert.deepEqual(fresh.state.caseStore.read('notebook'), notes);
  assert.deepEqual(fresh.state.caseStore.read('log-sections'), log);
  assert.equal(fresh.state.caseStore.read('opening'), gameId);
  fresh.exit();
  assert.equal(snapshot(), null);
  assert.deepEqual(read('notebook'), roomNotes);
  assert.equal(window.localStorage.getItem('midnight:music'), 'false');
});

test('a stale tab cannot overwrite, clear or revive a case taken over by another tab', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  browser(t);
  const first = controller();
  first.start();
  const old = first.state;
  const second = controller();
  assert.equal(second.resume(), true);
  const newer = snapshot();
  old.caseStore.save('notebook', { game: old.gameId, marks: {} });
  first.send({ type: 'roll' });
  first.exit();
  assert.equal(first.state, null);
  assert.deepEqual(snapshot(), newer);
  assert.equal(first.start(), false);
  assert.equal(first.start(4, {}, 'manor', 'obsolete'), false);
  assert.equal(first.start(4, {}, 'manor', old.gameId), true);
  assert.notEqual(first.state.gameId, old.gameId);
  assert.deepEqual(snapshot().details, {});
  first.exit();
  second.send({ type: 'roll' });
  assert.equal(second.state, null);
  assert.equal(snapshot(), null);
});

test('storage failures warn and keep the current game playable without overwriting the old save', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  browser(t);
  const first = controller();
  first.start();
  const previous = snapshot();
  const next = controller();
  const blocked = t.mock.method(window.Storage.prototype, 'setItem', () => { throw new Error('quota'); });
  next.start(3, {}, 'manor', previous.game.gameId);
  assert.match($('#status').textContent, /Can’t save progress/);
  assert.equal($('#status').hidden, false);
  assert.equal(next.savedHere, false);
  const notes = { game: next.state.gameId, marks: { '2-1': '?' } };
  next.state.caseStore.save('notebook', notes);
  assert.deepEqual(next.state.caseStore.read('notebook'), notes);
  next.exit();
  assert.deepEqual(snapshot(), previous);
  blocked.mock.restore();
  first.exit();
  Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } });
  document.documentElement.lang = 'zh-HK';
  next.start();
  assert.ok(next.state.solo);
  assert.match($('#status').textContent, /無法儲存進度/);
  next.exit();
});

test('old case log rounds survive the engine history rollover without exposing private replies', t => {
  t.mock.method(crypto, 'getRandomValues', data => data.fill(36));
  browser(t);
  controller().start();
  const data = snapshot();
  data.game.log = Array.from({ length: 256 }, (_, i) => ({
    type: 'ask', round: 1 + Math.floor(i / 3), turnNumber: i + 1,
    player: 1, by: 2, passed: [], seen: 4, cards: [4, 7, 12]
  }));
  data.game.round = 87;
  data.game.turnNumber = 259;
  window.localStorage.setItem(SOLO_KEY, JSON.stringify(data));
  const local = controller();
  local.resume();
  local.send({ type: 'roll' });
  const [self, ...others] = local.state.players;
  const reachable = routes(self.pos, local.state.die, others.map(p => p.pos));
  local.send({ type: 'move', to: [...reachable.keys()][0] });
  assert.equal(snapshot().earlier.length, 3);
  assert.ok(snapshot().earlier.every(event => !('seen' in event)));
  const restored = controller();
  assert.equal(restored.resume(), true);
  assert.equal(restored.state.log.length, 257);
  assert.deepEqual(restored.state.log, local.state.log);
});

test('a corrupted or non-solo snapshot never opens as a local case', t => {
  browser(t);
  const local = controller();
  local.start();
  const data = snapshot();
  for (const value of ['invalid', '{}', JSON.stringify({ ...data, game: { ...data.game, code: 'ROOMAA' } }),
    JSON.stringify({ ...data, game: { ...data.game, phase: 'finished' } }),
    JSON.stringify({ ...data, game: { ...data.game, scene: 'studio' } })]) {
    window.localStorage.setItem(SOLO_KEY, value);
    assert.equal(controller().resume(), false);
    assert.equal(controller().saved(), null);
  }
});

test('home offers a one-click return, protects the existing game on cancel, and honours an invite', async t => {
  t.mock.method(crypto, 'getRandomValues', data => data.fill(36));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(console, 'warn', () => {});
  browser(t);
  const seed = controller();
  seed.start();
  seed.state.caseStore.save('opening', seed.state.gameId);
  const data = snapshot();
  browser(t, '?room=ABCDEF&solo', data);
  await import('../../../portfolio/public/games/cluedo/app.js?solo-invite');
  assert.ok($('#entry #code'));
  assert.equal($('#table'), null);
  assert.deepEqual(snapshot(), data);
  browser(t, '', data);
  await import('../../../portfolio/public/games/cluedo/app.js?solo-home');
  assert.match($('.picker-links [data-action=resume-solo]').textContent, /Continue solo game/);
  $('.board-box[data-id=manor]').click();
  $('[data-action=solo]').click();
  $('[data-action=solo-start]').click();
  assert.ok($('[data-action=replace-solo]'));
  $('#modal .review-actions [data-action=close]').click();
  assert.deepEqual(snapshot(), data);
  $('[data-action=boards]').click();
  $('.picker-links [data-action=resume-solo]').click();
  assert.equal(location.search, '?solo');
  assert.equal($('#opening').open, false);
  assert.ok($('#table'));
  assert.deepEqual(snapshot().game, data.game);
  browser(t, '?solo', snapshot());
  await import('../../../portfolio/public/games/cluedo/app.js?solo-auto');
  assert.ok($('#table'));
  assert.equal($('#opening').open, false);
  assert.deepEqual(snapshot().game, data.game);
});

test('a new case replaces the local save only after confirmation in the active language', async t => {
  t.mock.method(crypto, 'getRandomValues', data => data.fill(36));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(console, 'warn', () => {});
  browser(t);
  const seed = controller();
  seed.start();
  seed.state.caseStore.save('notebook', { game: seed.state.gameId, marks: { '7-2': '?' } });
  const data = snapshot();
  browser(t, '', data);
  document.documentElement.lang = 'zh-HK';
  save('lang', 'zh-HK', 'localStorage');
  await import('../../../portfolio/public/games/cluedo/app.js?solo-new');
  assert.match($('.picker-links [data-action=resume-solo]').textContent, /繼續單人遊戲/);
  $('.board-box[data-id=manor]').click();
  $('[data-action=solo]').click();
  $('[name=solo-size][value="6"]').click();
  $('[data-action=solo-start]').click();
  assert.deepEqual(snapshot(), data);
  assert.equal($('[data-action=replace-solo]').textContent, '取代存檔');
  $('[data-action=replace-solo]').click();
  assert.notEqual(snapshot().game.gameId, data.game.gameId);
  assert.equal(snapshot().game.size, 6);
  assert.equal(snapshot().details.notebook, undefined);
  assert.equal(location.search, '?solo');
});
