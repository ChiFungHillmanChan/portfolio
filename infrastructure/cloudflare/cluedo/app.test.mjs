import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { setImmediate, setTimeout } from 'node:timers/promises';
import test from 'node:test';
import { read, save } from '../../../portfolio/public/games/cluedo/ui.js';
import { cardName } from '../../../portfolio/public/games/cluedo/cards.js';
import { artwork } from '../../../portfolio/public/games/cluedo/evidence.js';
import { singlePlayer, SOLO_KEY } from '../../../portfolio/public/games/cluedo/solo.js';
import { routes } from '../../../portfolio/public/games/cluedo/map.js';
import { act, addPlayer, createRoom, verdict, view } from './game.mjs';

const { JSDOM } = createRequire(new URL('../../../portfolio/package.json', import.meta.url))('jsdom');
const html = readFileSync(new URL('../../../portfolio/public/games/cluedo/index.html', import.meta.url), 'utf8');
const { window } = new JSDOM(html, { url: 'http://127.0.0.1:8794/', pretendToBeVisual: true });
// Exercise direct streaming here. The iPad cases explicitly use WebKit.
Object.defineProperty(window.navigator, 'vendor', { value: 'Google Inc.', configurable: true });
const $ = selector => window.document.querySelector(selector);
const all = selector => [...window.document.querySelectorAll(selector)];
const downloads = [], sockets = [], sources = [];
const loops = () => sources.filter(source => source.loop);
const effects = () => sources.filter(source => !source.loop);
const soloFile = () => JSON.parse(window.localStorage.getItem(SOLO_KEY));
const savedGame = () => soloFile()?.game ?? null;
let reduced = false;
function click(selector) {
  const button = $(selector);
  assert.ok(button && !button.disabled, selector);
  button.click();
}
const action = name => click('[data-action="' + name + '"]');
function stopWheel() {
  // jsdom has no CSS timeline. Simulate the end of the rotor, not a player's click.
  if ($('.draw-stage').hidden) $('.skip-film').click();
  if ($('.deal-stage')) $('.skip-film').click();
  assert.equal($('.winner'), null);
  assert.equal($('.skip-film').hidden, true);
  const end = new window.Event('animationend', { bubbles: true });
  Object.defineProperty(end, 'animationName', { value: 'spin-wheel' });
  $('.rotor').dispatchEvent(end);
  assert.ok($('.draw-stage.landed .winner'));
}
function completeOpening() {
  stopWheel();
  $('.skip-film').click();
}
function change(selector, value, event = 'change') {
  const input = $(selector);
  input.value = value;
  input.dispatchEvent(new window.Event(event, { bubbles: true }));
}

class TestAudio {
  state = 'suspended';
  currentTime = 0;
  sampleRate = 44100;
  constructor() { TestAudio.current = this; }
  async resume() { this.state = 'running'; }
  async suspend() { this.state = 'suspended'; }
  createGain() {
    return { gain: { setTargetAtTime(value) { this.value = value; } }, connect() {} };
  }
  createBuffer(channels, length, sampleRate) {
    const samples = Array.from({ length: channels }, () => new Float32Array(length));
    return { length, sampleRate, getChannelData: index => samples[index] };
  }
  async decodeAudioData(buffer) {
    const header = new DataView(buffer);
    if (buffer.byteLength < 44 || header.getUint32(0) !== 0x52494646) return buffer;
    const audio = this.createBuffer(1, (buffer.byteLength - 44) / 2, header.getUint32(24, true));
    audio.getChannelData(0).set(Float32Array.from(new Int16Array(buffer, 44), x => x / 32768));
    return audio;
  }
  createBufferSource() {
    return { connect(node) { this.output = node; }, start() { sources.push(this); } };
  }
}
class TestSocket {
  static OPEN = 1;
  readyState = 1;
  messages = [];
  constructor(url) {
    this.url = url;
    sockets.push(this);
  }
  send(json) { this.messages.push(json === 'ping' ? json : JSON.parse(json)); }
  receive(message) { this.onmessage({ data: JSON.stringify(message) }); }
  close() { this.readyState = 3; }
}
const modal = window.HTMLDialogElement.prototype;
modal.showModal = function() { this.setAttribute('open', ''); };
modal.close = function() {
  if (!this.hasAttribute('open')) return;
  this.removeAttribute('open');
  this.dispatchEvent(new window.Event('close'));
};
Object.defineProperty(modal, 'open', { get() { return this.hasAttribute('open'); } });
window.HTMLMediaElement.prototype.play = async function() {};
window.HTMLMediaElement.prototype.pause = function() {};
window.HTMLMediaElement.prototype.load = function() {};
window.AudioContext = TestAudio;
window.Element.prototype.scrollIntoView = () => {};
Object.assign(globalThis, {
  window, document: window.document, history: window.history, location: window.location,
  WebSocket: TestSocket,
  addEventListener: window.addEventListener.bind(window),
  matchMedia: () => ({ matches: reduced }),
  scrollTo() {},
  async fetch(url) {
    downloads.push(url);
    if (url === './table-sounds.wav') {
      const wav = readFileSync(new URL('../../../portfolio/public/games/cluedo/table-sounds.wav', import.meta.url));
      return { ok: true, arrayBuffer: async () => new Uint8Array(wav).buffer };
    }
    const media = new Blob(['media'], { type: 'video/mp4' });
    return { ok: true, blob: async () => media, arrayBuffer: () => media.arrayBuffer() };
  },
});
await import('../../../portfolio/public/games/cluedo/app.js');

test('choosing a board precedes modes, preserves both decks and offers direct code entry', () => {
  assert.deepEqual(all('.board-box').map(b => b.dataset.id), ['manor', 'studio']);
  assert.equal($('.modes'), null);
  assert.match($('.tabletop-notes').textContent, /Playing on a physical board and need notes\?/);
  assert.equal($('.tabletop-notes a').getAttribute('href'), './notes.html');
  assert.equal($('.tabletop-notes a').textContent.trim(), 'Tabletop note sheet');
  assert.equal($('.picker-links [data-action=join]').textContent.trim(), 'Join room');
  action('join');
  assert.ok($('#entry[data-mode=join] #code'));
  assert.ok($('#header [data-action=boards]'));
  assert.ok($('#entry h2'));
  assert.equal($('#entry .tabs, [data-action=create], .host-details, #host-key'), null);
  assert.equal(document.documentElement.dataset.scene, undefined);
  // A stale tab must not silently select the manor for a guest.
  const stale = document.createElement('button');
  stale.type = 'button';
  stale.dataset.action = 'create';
  $('#entry').append(stale);
  stale.click();
  stale.remove();
  assert.ok($('#entry[data-mode=join] #code'));
  assert.equal(document.documentElement.dataset.scene, undefined);
  action('boards');
  click('.board-box[data-id="studio"]');
  assert.equal(document.title, 'Lucky Break');
  assert.ok($('#header [data-action=boards]'));
  assert.equal(all('[data-action=boards]').length, 1);
  assert.equal(cardName(10), 'Imperial Sword');
  action('settings');
  change('#language', 'zh-HK');
  action('dismiss-settings');
  assert.equal(document.title, '大吉利是');
  assert.match($('#header [data-action=boards]').textContent, /選擇棋盤/);
  assert.deepEqual(Array.from({ length: 21 }, (_, id) => cardName(id)), [
    '十三姨', '大隻強', '喪標', '光頭王', '收租婆', '的士陳',
    '攞你命三千', '摺凳', '拖鞋', '血滴子', '尚方寶劍', '含笑半步癲',
    '麻雀館', '茶餐廳', '卡拉OK', '古裝客棧', '電影廠大堂', '夜總會', '海鮮檔', '武館', '唐樓天台'
  ]);
  action('boards');
  assert.equal($('#header [data-action=boards]'), null);
  assert.equal($('.picker-links [data-action=join]').textContent.trim(), '加入房間');
  assert.match($('.tabletop-notes').textContent, /使用實體棋盤時，需要記錄線索嗎？/);
  assert.equal($('.tabletop-notes a').textContent.trim(), '實體棋盤紀錄表');
  action('settings');
  change('#language', 'en');
  action('dismiss-settings');
  assert.equal(cardName(10), 'Rope');
  assert.equal(sockets.length, 0);
  assert.equal(savedGame(), null);
});

test('two modes and a persistent settings panel work through the film, wheel and local verdict', async t => {
  t.mock.method(crypto, 'getRandomValues', data => data.fill(36));
  const warning = t.mock.method(console, 'warn', () => {});
  assert.deepEqual(all('.board-box').map(b => b.dataset.id), ['manor', 'studio']);
  assert.equal($('.modes'), null);
  click('.board-box[data-id="manor"]');
  assert.ok($('#header [data-action=boards]'));
  assert.deepEqual(all('.modes button').map(b => b.dataset.action), ['solo', 'friends']);
  assert.equal(downloads.length, 0);
  action('settings');
  assert.equal($('#music').checked, true);
  assert.equal($('#effects').checked, true);
  assert.equal($('#effects-volume').value, '45');
  click('#effects');
  assert.ok($('#effects-volume').disabled);
  assert.ok($('#music').checked && !$('#volume').disabled);
  assert.equal($('#auto-marks').checked, true);
  assert.equal($('#show-history').checked, true);
  assert.equal($('#difficulty').value, 'normal');
  assert.deepEqual(all('#difficulty option:enabled').map(o => o.value), ['easy', 'normal', 'hard']);
  click('#auto-marks');
  assert.equal($('#volume').value, '37');
  change('#language', 'zh-HK');
  assert.equal(document.documentElement.lang, 'zh-HK');
  assert.equal($('#settings h2').textContent, '設定');
  click('#music');
  assert.ok($('#volume').disabled);
  action('dismiss-settings');
  action('solo');
  assert.ok($('#modal[open] #solo-setup'));
  assert.equal($('[name=solo-size]:checked').value, '3');
  assert.equal($('#solo-setup [name=solo-difficulty]:checked').value, 'normal');
  assert.equal($('#solo-auto-marks').checked, false);
  assert.equal($('#solo-show-history').checked, true);
  assert.equal(savedGame(), null);
  assert.equal(downloads.length, 0);
  action('solo-start');
  await setImmediate();
  assert.ok($('#opening[open] .film video.running'));
  const gear = $('#opening .opening-actions .skip-film + .open-settings');
  assert.ok(gear.querySelector('svg'));
  assert.equal(gear.getAttribute('aria-label'), '設定');
  assert.equal($('#opening .skip-film').textContent, '跳過片頭 ›');
  assert.deepEqual(downloads, ['./arrival.mp4']);
  assert.equal(sockets.length, 0);
  click('#opening [data-action="settings"]');
  change('#language', 'en');
  assert.match($('#opening .film-text').textContent, /Ashwick Manor/);
  assert.equal(gear.getAttribute('aria-label'), 'Settings');
  assert.equal($('#opening .skip-film').textContent, 'Skip intro ›');
  assert.equal($('.roster .active b').textContent, 'You');
  click('#intro');
  assert.ok($('.film.brief'));
  assert.equal($('#opening .opening-actions .open-settings'), gear);
  assert.equal($('#opening .skip-film').hidden, true);
  assert.equal(all('.wheel .slot').length, 3);
  assert.equal($('.winner'), null);
  action('dismiss-settings');
  stopWheel();
  assert.equal($('.winner bdi').textContent, 'You');
  click('.skip-film');
  await setImmediate();
  assert.ok(!$('#opening').open && !$('#opening').children.length);
  assert.equal($('#opening').oncancel, null);
  assert.equal(all('.ruled-out').length, 6);
  assert.equal(all('.notebook [data-mark="✓"]').length, 6);
  const pencil = $('.notebook td button:enabled');
  pencil.click();
  assert.equal(pencil.textContent, '×');
  assert.ok(pencil.isConnected);
  action('settings');
  assert.equal($('#auto-marks'), null);
  assert.equal($('#settings .game-settings'), null);
  assert.equal($('.book-head [data-action=settings]'), null);
  assert.match($('.mark-mode').textContent, /Auto marks off/);
  assert.equal(all('.ruled-out').length, 6);
  assert.equal(all('.notebook [data-mark="×"]').length, 1);
  action('dismiss-settings');
  assert.equal($('[data-action=solve]'), null);
  click('.board-roll');
  click('.square[data-action=target]');
  assert.equal($('[data-action=solve]'), null);
  click('.game [data-action=move]');
  assert.equal(savedGame().phase, 'review');
  assert.ok($('.finish-turn [data-action=solve]'));
  action('solve');
  assert.equal($('#modal select'), null);
  assert.equal($('#modal [data-action=settings]'), null);
  assert.equal(all('.accusation .gallery [data-action=accuse-card]').length, 6);
  click('[data-action="accuse-card"][data-id="3"]');
  click('[data-action="accuse-card"][data-id="8"]');
  assert.equal(all('.accusation .gallery [data-action=accuse-card]').length, 9);
  assert.equal($('#modal [data-action=settings]'), null);
  assert.equal($('.case-choice[data-id="1"]').dataset.card, '8');
  action('review-solve');
  assert.equal($('#modal [data-action=settings]'), null);
  assert.equal(all('#modal .card-name')[1].textContent, 'Lead pipe');
  action('edit-solve');
  assert.equal($('#modal [data-action=settings]'), null);
  assert.equal($('.case-choice[data-id="0"]').dataset.card, '3');
  click('.case-choice[data-id="2"]');
  click('[data-action="accuse-card"][data-id="16"]');
  action('review-solve');
  assert.deepEqual(all('#modal .card-name').map(el => el.textContent), ['Felix', 'Lead pipe', 'Billiard room']);
  // Change the accusation to the answer on this deterministic local deal.
  action('edit-solve');
  click('.case-choice[data-id="0"]');
  const answer = savedGame().solution;
  for (const id of answer) click(`[data-action=accuse-card][data-id="${id}"]`);
  action('review-solve');
  action('confirm-solve');
  assert.ok($('#accusation-film[open] .accuser .art'));
  assert.equal($('#accusation-film h3').textContent, 'You');
  assert.equal($('#accusation-film video').getAttribute('src'), './accusation.mp4');
  assert.equal($('#accusation-film .case-stamp').textContent, '');
  assert.equal($('#modal .unseal'), null);
  assert.equal(window.localStorage.getItem(SOLO_KEY), null, 'discard the deal before showing the film');
  assert.equal(window.sessionStorage.length, 0);
  $('#accusation-film video').onended();
  assert.match($('.case-stamp.solved').textContent, /Case solved/);
  assert.equal($('#modal .unseal'), null);
  click('.skip-accusation');
  assert.equal($('#accusation-film').childElementCount, 0);
  assert.ok($('#modal[open] .unseal'));
  assert.equal(all('#modal .clue').length, 3);
  assert.equal(location.search, '');
  assert.equal(window.sessionStorage.length, 0);
  assert.equal(read('music', 'localStorage'), false);
  assert.equal(read('effects', 'localStorage'), false);
  assert.equal(read('lang', 'localStorage'), 'en');
  assert.equal(read('auto-marks', 'localStorage'), false);
  assert.equal(read('intro', 'localStorage'), false);
  click('#modal [data-action="settings"]');
  change('#language', 'zh-HK');
  assert.equal($('#modal h2').textContent, '你勝出了！');
  change('#language', 'en');
  action('dismiss-settings');
  click('#modal [data-action="solo"]');
  action('solo-start');
  assert.ok($('.film.brief'));
  assert.ok($('#opening .opening-actions .open-settings svg'));
  assert.equal($('#opening .skip-film').hidden, true);
  assert.deepEqual(downloads, ['./arrival.mp4', './board-reveal.mp4', './board-reveal.mp4']);
  completeOpening();
  await setImmediate();
  action('settings');
  action('exit');
  action('confirm-exit');
  await setImmediate();
  assert.ok($('.modes'));
  assert.equal(window.sessionStorage.length, 0);
  assert.equal(sockets.length, 0);
  assert.ok(warning.mock.callCount() <= 1, 'Devices without WebGL should try only once');
});

test('a single loop obeys volume, mute, hidden-tab pause and resume without loading again', async () => {
  action('settings');
  click('#music');
  await setImmediate();
  assert.equal(loops().length, 1);
  const musicGain = loops()[0].output.gain;
  assert.equal(musicGain.value, .37);
  change('#volume', '14', 'input');
  assert.equal($('#settings output[for=volume]').textContent, '14%');
  assert.equal($('#effects').checked, false);
  assert.ok($('#effects-volume').disabled);
  assert.equal(musicGain.value, .14);
  click('#music');
  await setTimeout(105);
  assert.equal(TestAudio.current.state, 'suspended');
  assert.equal(musicGain.value, 0);
  click('#music');
  await setImmediate();
  assert.equal(TestAudio.current.state, 'running');
  assert.equal(musicGain.value, .14);
  for (const hidden of [true, false]) {
    Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
    document.dispatchEvent(new window.Event('visibilitychange'));
    await setTimeout(105);
    assert.equal(TestAudio.current.state, hidden ? 'suspended' : 'running');
  }
  assert.equal(loops().length, 1);
  assert.equal(downloads.filter(url => url.endsWith('.mp3')).length, 1);
  click('#music');
  action('dismiss-settings');
});

test('reduced motion skips both the film download and spinning animation, preserving the first turn', async () => {
  reduced = true;
  const loaded = downloads.length;
  save('intro', true, 'localStorage');
  action('solo');
  action('solo-start');
  await setTimeout(12);
  assert.ok($('.deal-stage[data-phase=hand]'));
  assert.ok($('.draw-stage[hidden]'));
  stopWheel();
  assert.equal(downloads.length, loaded);
  const first = $('.winner bdi').textContent;
  assert.equal($('.roster .active b').textContent, first);
  click('.skip-film');
  action('settings');
  action('exit');
  action('confirm-exit');
  reduced = false;
});

test('settings still work in memory when storage is readable but writes are blocked', t => {
  t.mock.method(window.Storage.prototype, 'setItem', () => { throw new Error('full'); });
  assert.equal(save('volume', 72, 'localStorage'), false);
  assert.equal(read('volume', 'localStorage'), 72);
  save('volume', null, 'localStorage');
  assert.equal(read('volume', 'localStorage'), null);
});

test('solo computers wait for settings to close and for the tab to become visible', async t => {
  t.mock.method(crypto, 'getRandomValues', data => data.fill(1));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  save('intro', false, 'localStorage');
  action('solo');
  action('solo-start');
  completeOpening();
  assert.equal($('.roster .active b').textContent, 'Iris');
  action('settings');
  t.mock.timers.tick(5000);
  assert.equal($('.panel').dataset.phase, 'roll');
  action('dismiss-settings');
  t.mock.timers.tick(1949);
  assert.equal($('.panel').dataset.phase, 'roll');
  t.mock.timers.tick(1);
  assert.equal($('.panel').dataset.phase, 'turn');
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  document.dispatchEvent(new window.Event('visibilitychange'));
  t.mock.timers.tick(5000);
  assert.equal($('.panel').dataset.phase, 'turn');
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  document.dispatchEvent(new window.Event('visibilitychange'));
  t.mock.timers.tick(1160);
  assert.ok(['suggest', 'review'].includes($('.panel').dataset.phase));
  action('settings');
  action('exit');
  action('confirm-exit');
  assert.equal(window.sessionStorage.length, 0);
});

test('solo setup survives language and gear changes, locks at deal and leaves room difficulty alone', t => {
  const before = sockets.length;
  const keys = ['solo-size', 'solo-difficulty', 'auto-marks', 'show-history'];
  const saved = keys.map(key => read(key, 'localStorage'));
  t.after(() => keys.forEach((key, i) => save(key, saved[i], 'localStorage')));
  action('solo');
  click('[name=solo-size][value="6"]');
  click('#solo-setup [name=solo-difficulty][value=easy]');
  assert.match($('#solo-count').textContent, /You \+ 5 AI/);
  assert.match($('#solo-hint').textContent, /repeat/);
  if ($('#solo-auto-marks').checked) click('#solo-auto-marks');
  if ($('#solo-show-history').checked) click('#solo-show-history');
  click('#modal [data-action=settings]');
  assert.equal($('#difficulty').value, 'easy');
  assert.equal($('#auto-marks').checked, false);
  assert.equal($('#show-history').checked, false);
  change('#difficulty', 'hard');
  change('#language', 'zh-HK');
  assert.equal($('#modal-title').textContent, '單人遊戲');
  assert.equal($('#solo-count').textContent, '你與 5 位電腦玩家');
  assert.match($('#solo-hint').textContent, /其他玩家/);
  assert.equal($('#solo-setup [name=solo-difficulty]:checked').value, 'hard');
  change('#language', 'en');
  action('dismiss-settings');
  action('solo-start');
  assert.equal($('#modal').open, false);
  assert.equal(all('.wheel .slot').length, 6);
  assert.equal(savedGame().players.filter(p => p.bot).length, 5);
  assert.deepEqual(savedGame().settings, { difficulty: 'hard', autoMarks: false, showHistory: false });
  completeOpening();
  assert.equal(all('.roster .art').length, 6);
  assert.match($('.mark-mode').textContent, /Auto marks off/);
  action('settings');
  assert.equal($('#settings .game-settings'), null);
  action('exit');
  action('confirm-exit');
  assert.equal(savedGame(), null);
  action('solo');
  assert.equal($('#solo-setup [name=solo-size]:checked').value, '6');
  assert.equal($('#solo-setup [name=solo-difficulty]:checked').value, 'hard');
  action('close');
  action('friends');
  action('create');
  assert.equal($('#room-difficulty').value, 'normal');
  assert.equal(all('#room-difficulty option:disabled').length, 2);
  assert.equal($('#entry .numbers input:checked').value, '3');
  action('modes');
  assert.equal(sockets.length, before);
});

function solveFromCorridor(game, online) {
  const detective = game.players.find(p => p.id === game.turn);
  const occupied = game.players.filter(p => p !== detective).map(p => p.pos);
  act(game, detective, { type: 'roll' }, online);
  const paths = routes(detective.pos, game.die, occupied);
  const to = [...paths.keys()].find(pos => pos >= 9);
  act(game, detective, { type: 'move', to }, online);
  assert.equal(game.phase, 'review');
  act(game, detective, { type: 'solve', cards: game.solution }, online);
}

test('a private room expires immediately while its final board and log stay in memory until exit', async () => {
  const game = createRoom('ABCDEF', 3);
  const host = addPlayer(game, 'A');
  const me = addPlayer(game, 'B');
  addPlayer(game, 'C');
  const online = new Set([0, 1, 2]);
  action('friends');
  change('#name', 'B', 'input');
  change('#code', 'abcdef', 'input');
  click('#entry [type="submit"]');
  const socket = sockets.at(-1);
  assert.equal(socket.url, 'ws://127.0.0.1:8794/api/rooms/ABCDEF');
  socket.onopen();
  assert.deepEqual(socket.messages, [{ type: 'join', name: 'B' }]);
  socket.receive({ type: 'session', code: game.code, token: me.token });
  socket.receive(view(game, me, online));
  assert.equal($('.room-code').textContent, 'ABCDEF');
  assert.ok($('.game-settings').disabled);
  assert.equal($('#room-auto-marks').checked, true, 'The host picks game options');
  assert.equal(all('.cast-choice').length, 6);
  assert.equal($('.cast-choice.mine').dataset.id, String(me.character));
  action('settings');
  assert.ok($('#settings .game-settings').disabled);
  act(game, host, { type: 'start' }, online);
  save('intro', false, 'localStorage');
  socket.receive(view(game, me, online));
  assert.equal($('#settings').open, false);
  assert.equal($('[data-rule]'), null);
  completeOpening();
  click('.notebook td button:enabled');
  action('log');
  await setImmediate();
  assert.equal(read('notebook').game, game.gameId);
  const [pencil, mark] = Object.entries(read('notebook').marks)[0];
  assert.equal(read('ABCDEF').game, game.gameId);
  assert.equal(location.search, '?room=ABCDEF');
  solveFromCorridor(game, online);
  socket.receive(verdict(game, me));
  assert.ok($('#accusation-film[open]'));
  assert.equal($('.accuser h3').textContent, me.id === game.winner ? 'You' : game.players.find(p => p.id === game.winner).name);
  assert.equal($('#table'), null);
  assert.equal($('.ledger[open]'), null);
  assert.equal($('.ledger').children.length, 0);
  assert.equal($('.notebook'), null);
  assert.equal(location.search, '');
  assert.equal(window.sessionStorage.length, 0);
  assert.equal(socket.readyState, 3);
  assert.equal(all('#modal .clue').length, 0);
  click('.skip-accusation');
  assert.equal(all('#modal .clue').length, 3);
  assert.ok($('#modal [data-action="join"]'));
  const sent = socket.messages.length;
  click('#modal [data-action=return-board]');
  assert.ok($('.panel[data-phase=finished] .review-summary'));
  assert.equal($('#modal').children.length, 0);
  assert.equal(all('#table .piece').length, 3);
  assert.equal($('.board-roll,.finish-turn,[data-action="solve"],#header .code,.sheet-action'), null);
  assert.equal($('.notebook [data-action=mark]:enabled,.notebook [data-action=note-row]:enabled'), null);
  assert.equal($(`.notebook [data-id="${pencil}"]`).dataset.mark, mark);
  click('.roster [data-action=hand]');
  assert.equal(all('#modal .clue').length, me.hand.length);
  action('close');
  action('log');
  assert.match($('#journal .log').textContent, /Case solved/);
  assert.equal($('#journal .log-round small').textContent, '1 player');
  assert.deepEqual(all('#journal .log .clue').map(b => Number(b.dataset.id)), game.solution);
  const section = $('#journal details');
  section.open = false;
  section.dispatchEvent(new window.Event('toggle'));
  click('#journal [data-action=log]');
  click('.panel [data-action=results]');
  assert.ok($('#modal[open] .unseal'));
  action('close');
  assert.equal(window.sessionStorage.length, 0);
  click('.panel [data-action=exit]');
  click('#modal [data-action=close]');
  assert.ok($('#table'));
  click('.panel [data-action=exit]');
  action('confirm-exit');
  assert.equal($('#table,.notebook,.review-summary,.ledger .records,.unseal'), null);
  assert.equal($('#modal').contentBuilder, null);
  assert.equal(socket.messages.length, sent);
  assert.equal(window.sessionStorage.length, 0);
  assert.ok($('.modes'));
});

test('a request or turn during the film starts the required wheel and stays pending', async () => {
  for (const show of [true, false]) {
    const game = createRoom('CAMERA', 3);
    const host = addPlayer(game, 'Host');
    const me = addPlayer(game, 'Guest');
    addPlayer(game, 'Third');
    const online = new Set([0, 1, 2]);
    action('friends');
    change('#name', me.name, 'input');
    change('#code', game.code, 'input');
    click('#entry [type="submit"]');
    const socket = sockets.at(-1);
    socket.onopen();
    socket.receive({ type: 'session', code: game.code, token: me.token });
    socket.receive(view(game, me, online));
    act(game, host, { type: 'start' }, online);
    game.first = game.turn = host.id;
    save('intro', true, 'localStorage');
    socket.receive(view(game, me, online));
    await setImmediate();
    socket.receive(view(game, me, online));
    assert.ok($('#opening[open] video.running'));
    const request = view(game, me, online);
    if (show) {
      const cards = [0, 6, 12];
      const card = me.hand[0];
      cards[card < 6 ? 0 : card < 12 ? 1 : 2] = card;
      request.phase = 'show';
      request.pending = { player: host.id, cards, passed: [], by: me.id };
      request.choices = [card];
    } else {
      request.turn = me.id;
      request.turnNumber = 2;
      click('.skip-film');
      assert.ok($('#opening[open] .deal-stage'));
    }
    const before = socket.messages.length;
    socket.receive(request);
    assert.ok($('#opening[open] .draw-stage:not([hidden])'));
    completeOpening();
    assert.equal($('#opening').open, false);
    assert.ok(show ? $('.inquiry button.clue[data-action="show"]') : $('.board-roll:not([hidden])'));
    assert.equal(socket.messages.length, before);
    socket.receive({ type: 'closed' });
    if ($('#modal').open) action('close');
  }
});

for (const scenario of ['verdict', 'skip', 'fast roll', 'other player']) {
  test(`multiplayer miss, private cards and continued play after ${scenario}`, t => {
    if (scenario === 'verdict') t.mock.timers.enable({ apis: ['setTimeout'] });
    const game = createRoom('SECRET', 3);
    const host = addPlayer(game, 'Host');
    const me = addPlayer(game, 'Reader');
    const third = addPlayer(game, 'Third');
    const online = new Set([0, 1, 2]);
    const actor = scenario === 'other player' ? host : me;
    action('friends');
    change('#name', me.name, 'input');
    change('#code', game.code, 'input');
    click('#entry [type="submit"]');
    const socket = sockets.at(-1);
    t.after(() => { if (socket.readyState === 1) socket.receive({ type: 'closed' }); });
    socket.onopen();
    socket.receive({ type: 'session', code: game.code, token: me.token });
    const publish = () => socket.receive(view(game, me, online));
    publish();
    act(game, host, { type: 'start' }, online);
    game.first = game.turn = actor.id;
    host.hand = [2, 6, 9, 12, 16, 19];
    me.hand = [18, 14, 8, 3, 1, 0];
    third.hand = [4, 7, 10, 13, 15, 20];
    game.solution = [5, 11, 17];
    publish();
    completeOpening();
    assert.ok($('#header .open-settings svg'));
    act(game, actor, { type: 'roll' }, online);
    const blocked = game.players.filter(p => p !== actor).map(p => p.pos);
    const to = [...routes(actor.pos, game.die, blocked).keys()].find(pos => pos >= 9);
    act(game, actor, { type: 'move', to }, online);
    publish();
    const wrong = [0, 6, 12];
    if (actor === me) {
      action('solve');
      for (const id of wrong) click(`[data-action=accuse-card][data-id="${id}"]`);
      action('review-solve');
      action('confirm-solve');
      assert.deepEqual(socket.messages.at(-1), { type: 'solve', cards: wrong });
    }
    act(game, actor, { type: 'solve', cards: wrong }, online);
    publish();
    assert.ok($('#accusation-film[open]'));
    assert.equal($('.unseal'), null);
    if (scenario === 'fast roll') {
      act(game, third, { type: 'roll' }, online);
      publish();
      assert.ok($('#accusation-film[open]'));
      $('#accusation-film video').onended();
      assert.ok($('.case-stamp.missed'));
      click('.skip-accusation');
    } else if (scenario === 'verdict') {
      $('#accusation-film video').onended();
      t.mock.timers.tick(1299);
      assert.ok($('.case-stamp.missed'));
      assert.equal($('.unseal'), null);
      t.mock.timers.tick(1);
    } else {
      click('.skip-accusation');
    }
    assert.equal($('#accusation-film[open]'), null);
    if (actor !== me) {
      assert.equal($('#modal[open],.unseal,.private-solution'), null);
      assert.ok($('.sealed').disabled);
      assert.ok($('.board-roll:not([hidden])'));
      assert.equal(read('private-reveal'), null);
      return;
    }
    assert.equal(game.turn, third.id);
    assert.equal($('.board-roll:not([hidden]),[data-action=solve],[data-action=ask]'), null);
    const title = $('#modal[open] .private-solution');
    assert.ok(title);
    assert.deepEqual(all('.unseal .clue').map(el => Number(el.className.match(/evidence-(\d+)/)[1])), game.solution);
    assert.deepEqual(read('private-reveal'), { game: game.gameId, me: me.id });
    publish();
    assert.equal($('#modal .private-solution'), title);
    click('#modal [data-action=return-board]');
    publish();
    assert.equal($('#modal[open]'), null);
    click('.sealed');
    assert.ok($('#modal[open] .private-solution'));
    // Even if the private result is open, a live request must be actionable.
    third.pos = 2;
    if (game.phase === 'roll') act(game, third, { type: 'roll' }, online);
    act(game, third, { type: 'move', to: 6 }, online);
    act(game, third, { type: 'ask', cards: [3, 11, 18] }, online);
    publish();
    assert.equal($('#modal[open],.unseal'), null);
    click('.inquiry [data-action=show][data-id="18"]');
    assert.deepEqual(socket.messages.at(-1), { type: 'show', card: 18 });
    act(game, me, socket.messages.at(-1), online);
    publish();
    assert.equal($('#modal[open]'), null);
    assert.equal(view(game, third, online).log.at(-1).seen, 18);
    assert.equal(view(game, host, online).log.at(-1).seen, undefined);
    if (scenario === 'verdict') {
      // Two wrong guesses leave the host as the last active player.
      click('.sealed');
      act(game, third, { type: 'solve', cards: wrong }, online);
      assert.equal(game.winner, host.id);
      socket.receive(verdict(game, me));
      assert.equal($('#modal .private-solution'), null);
      click('.skip-accusation');
      assert.match($('#modal-title').textContent, /Host wins/);
      assert.equal(all('#modal .unseal .clue').length, 3);
      action('close');
      assert.equal(all('.roster .out').length, 2);
      action('log');
      assert.equal(all('.log .answer').filter(el => el.textContent.includes('Wrong solution')).length, 2);
      assert.deepEqual(all('.log li:first-child .log-event:last-child .clue').map(b => Number(b.dataset.id)), wrong);
      window.dispatchEvent(new window.Event('pagehide'));
      assert.equal($('#table,.ledger .records,.notebook,.unseal'), null);
      assert.equal(window.sessionStorage.length, 0);
    } else socket.receive({ type: 'closed' });
    assert.equal(read('private-reveal'), null);
  });
}

test('a remote turn or request to show a card reaches people reading a phone sheet', t => {
  const game = createRoom('WINDOW', 3);
  const host = addPlayer(game, 'Host');
  const me = addPlayer(game, 'Reader');
  const third = addPlayer(game, 'Third');
  const online = new Set([0, 1, 2]);
  action('friends');
  change('#name', me.name, 'input');
  change('#code', game.code, 'input');
  click('#entry [type="submit"]');
  const socket = sockets.at(-1);
  t.after(() => { if (socket.readyState === 1) socket.receive({ type: 'closed' }); });
  socket.onopen();
  socket.receive({ type: 'session', code: game.code, token: me.token });
  socket.receive(view(game, me, online));
  act(game, host, { type: 'start' }, online);
  game.first = game.turn = host.id;
  // Two matching cards dealt in reverse order. The suggested weapon belongs
  // to the asker and must never be an option for the responder.
  host.hand = [2, 6, 9, 12, 16, 19];
  me.hand = [18, 14, 8, 3, 1, 0];
  third.hand = [4, 7, 10, 13, 15, 20];
  game.solution = [5, 11, 17];
  host.pos = 6;
  save('intro', false, 'localStorage');
  socket.receive(view(game, me, online));
  completeOpening();
  click('.shortcuts [data-action="notes"]');
  click('.shortcuts [data-action="hand"]');
  game.phase = 'suggest';
  act(game, host, { type: 'ask', cards: [3, 9, 18] }, online);
  const request = view(game, me, online);
  assert.deepEqual(request.choices, [3, 18]);
  const count = socket.messages.length;
  socket.receive(request);
  socket.receive(request);
  assert.equal(all('#modal .return-board').length, 1);
  assert.match($('#modal .return-board').textContent, /Show a card/);
  assert.ok($('#modal .pocket'));
  click('#modal .return-board');
  assert.equal($('#modal').open, false);
  assert.equal($('.game').dataset.view, 'board');
  assert.equal(socket.messages.length, count);
  assert.equal($('.panel [data-action="show"]'), null);
  const choices = () => all('.inquiry button.clue[data-action=show]:enabled').map(card => Number(card.dataset.id));
  assert.deepEqual(choices(), [3, 18]);
  click('.roster [data-action=hand]');
  assert.ok($('#modal[open] .pocket'));
  assert.deepEqual(all('#modal .hand [data-action=inspect]').map(card => Number(card.dataset.id)), [0, 1, 3, 8, 14, 18]);
  assert.equal($('#modal [data-action=show]'), null);
  click('#modal [data-action=close]');
  assert.equal($('#modal').open, false);
  assert.deepEqual(choices(), [3, 18]);
  const weapon = $('.inquiry .clue.evidence-9');
  assert.ok(weapon && !weapon.matches('button:enabled'));
  weapon.click();
  assert.equal(socket.messages.length, count);
  click('.inquiry button.clue[data-action=show][data-id="18"]');
  assert.deepEqual(socket.messages.slice(count), [{ type: 'show', card: 18 }]);
  act(game, me, socket.messages.at(-1), online);
  assert.equal(view(game, host, online).log.at(-1).seen, 18);
  assert.equal(view(game, third, online).log.at(-1).seen, undefined);
  socket.receive(view(game, me, online));
  assert.equal($('.inquiry [data-action=show]'), null);
  assert.ok($('.inquiry .testimony .receipt-card[data-action=inspect] .art'));
  click('.shortcuts [data-action="log"]');
  click('#journal [data-action="settings"]');
  act(game, host, { type: 'end' }, online);
  socket.receive(view(game, me, online));
  assert.match($('#journal .return-board').textContent, /Your turn/);
  click('#settings .return-board');
  assert.equal($('dialog[open]'), null);
  assert.equal(socket.messages.length, count + 1);
  solveFromCorridor(game, online);
  socket.receive(verdict(game, me));
  click('.skip-accusation');
  click('#modal [data-action="join"]');
  assert.ok($('#entry #code'));
  assert.equal($('#entry #code').value, '');
  assert.equal($('#table,.unseal,.notebook'), null);
  action('modes');
});

test('an expired seat clears only its own case on return, including if the tab missed the verdict', () => {
  save('ABCDEF', { code: 'ABCDEF', token: 'fixture', game: 'old' });
  save('opening', 'old');
  save('notebook', { game: 'old', marks: { '5-4': '?' } });
  save('log-sections', { game: 'different' });
  action('friends');
  change('#name', 'B', 'input');
  change('#code', 'ABCDEF', 'input');
  click('#entry [type="submit"]');
  const socket = sockets.at(-1);
  socket.onopen();
  assert.equal(socket.messages[0].type, 'resume');
  socket.receive({ type: 'error', reason: 'missing', error: 'Room not found' });
  for (const key of ['ABCDEF', 'opening', 'notebook']) assert.equal(read(key), null);
  assert.equal(read('log-sections').game, 'different');
  assert.equal(read('music', 'localStorage'), false);
});

test('outside taps dismiss hand, cards, journal and settings but leave inside interactions alone', () => {
  if (!document.querySelector('.modes')) action('modes');
  save('intro', false, 'localStorage');
  action('solo');
  action('solo-start');
  completeOpening();
  const closeOutside = selector => {
    const panel = $(selector);
    assert.ok(panel.open, selector);
    panel.getBoundingClientRect = () => ({ left: 40, top: 60, right: 450, bottom: 780 });
    const touch = clientX => panel.dispatchEvent(new window.MouseEvent('click', { clientX, clientY: 70, bubbles: true }));
    touch(65);
    assert.ok(panel.open);
    touch(10);
    assert.equal(panel.open, false);
  };
  action('hand');
  assert.ok($('.pocket'));
  closeOutside('#modal');
  action('hand');
  click('.pocket .hand [data-action=inspect]');
  assert.ok($('.inspect'));
  closeOutside('#modal');
  action('log');
  assert.ok($('#journal .records'));
  click('#journal [data-action=settings]');
  assert.equal($('#settings .game-settings'), null);
  closeOutside('#settings');
  assert.ok($('#journal').open);
  closeOutside('#journal');
  action('log');
  click('#journal [data-action=settings]');
  click('#case-log');
  assert.equal($('#journal').open, false);
  assert.equal(read('case-log', 'localStorage'), false);
  assert.equal($('.seat-log,.shortcuts [data-action=log]'), null);
  action('dismiss-settings');
  click('.local-seat .player-token');
  assert.ok($('.pocket .clue'));
  closeOutside('#modal');
  action('settings');
  assert.equal($('#case-log').checked, false);
  click('#case-log');
  assert.equal(all('.seat-log,.shortcuts [data-action=log]').length, 2);
  action('exit');
  action('confirm-exit');
  assert.ok($('.modes'));
});

test('the phone entry form moves to the room code and keeps its inputs while adjusting options', () => {
  const before = sockets.length;
  action('friends');
  const stable = ['.boarding', '.ticket', '#entry', '.tabs', '.seat-form', '#name', '#entry [type=submit]'].map($);
  const sameForm = () => {
    assert.ok(document.body.classList.contains('room-entry'));
    assert.ok(stable.every(node => node.isConnected), 'a mode switch keeps the form and controls mounted');
    assert.equal($('#name').value, '阿晴');
  };
  change('#name', '阿晴', 'input');
  sameForm();
  assert.equal($('#entry').dataset.mode, 'join');
  assert.ok($('#entry .host-details').disabled);
  assert.equal($('#entry .guest-details').hasAttribute('inert'), false);
  $('#name').focus();
  const enter = composing => $('#name').dispatchEvent(new window.KeyboardEvent('keydown', {
    key: 'Enter', isComposing: composing, cancelable: true, bubbles: true
  }));
  assert.ok(enter(true));
  assert.equal(document.activeElement, $('#name'));
  assert.equal(enter(false), false);
  assert.equal(document.activeElement, $('#code'));
  change('#code', 'abcdef', 'input');
  assert.ok(enter(false));
  action('create');
  sameForm();
  assert.equal($('#entry').dataset.mode, 'create');
  assert.equal($('#entry .host-details').disabled, false);
  assert.ok($('#entry .guest-details').hasAttribute('inert'));
  assert.equal($('#code'), null);
  assert.ok($('#entry').checkValidity(), 'old join fields cannot block the host');
  click('.numbers input[value="6"]');
  click('#entry .entry-options');
  assert.ok($('#settings').open);
  const initial = $('#auto-marks').checked;
  click('#auto-marks');
  assert.equal($('#room-auto-marks').checked, !initial);
  click('#auto-marks');
  action('dismiss-settings');
  assert.equal($('#name').value, '阿晴');
  assert.equal($('.numbers input:checked').value, '6');
  click('#entry [data-action="join"]');
  sameForm();
  assert.equal($('#code').value, 'ABCDEF');
  assert.equal($('#entry .tabs [aria-pressed=true]').dataset.action, 'join');
  assert.ok($('#entry .host-details').disabled);
  assert.equal($('#entry .guest-details').hasAttribute('inert'), false);
  for (let i = 0; i < 3; i++) {
    action('create');
    sameForm();
    assert.equal($('.numbers input:checked').value, '6');
    action('join');
    sameForm();
    assert.equal($('#code').value, 'ABCDEF');
  }
  action('create');
  click('.numbers input[value="3"]');
  action('join');
  assert.equal(sockets.length, before);
  action('modes');
});

test('the room creator can choose aids, shuffle, switch seats, offer a trade and lock the deal', () => {
  action('friends');
  action('create');
  assert.equal($('#room-difficulty').value, 'normal');
  assert.equal(all('#room-difficulty option:disabled').length, 2);
  if (!$('#room-auto-marks').checked) click('#room-auto-marks');
  if ($('#room-show-history').checked) click('#room-show-history');
  change('#name', 'Keeper', 'input');
  click('#entry [type="submit"]');
  const socket = sockets.at(-1);
  socket.onopen();
  const create = socket.messages[0];
  assert.equal(create.type, 'create');
  assert.deepEqual(create.settings, { difficulty: 'normal', autoMarks: true, showHistory: false });
  const game = createRoom('UMPIRE', create.size, create.settings);
  const me = addPlayer(game, create.name);
  const guest = addPlayer(game, 'A <guest>');
  const online = new Set([0, 1]);
  const publish = () => socket.receive(view(game, me, online));
  function apply(expectedType) {
    const command = socket.messages.at(-1);
    assert.equal(command.type, expectedType);
    act(game, me, command, online);
    publish();
  }
  socket.receive({ type: 'session', code: game.code, token: me.token });
  publish();
  assert.equal(all('.lobby li:not(.empty)').length, 2);
  assert.equal($('.lobby guest'), null);
  assert.equal($('.lobby').dataset.pane, 'cast');
  assert.match($('.lobby-tabs [data-id=seats]').textContent, /2\/3/);
  const count = socket.messages.length;
  click('.lobby-tabs [data-id=seats]');
  assert.equal($('.lobby').dataset.pane, 'seats');
  publish();
  assert.equal($('.lobby-tabs [aria-pressed=true]').dataset.id, 'seats');
  click('.lobby-tabs [data-id=rules]');
  assert.equal($('.lobby').dataset.pane, 'rules');
  click('.lobby-tabs [data-id=cast]');
  assert.equal(socket.messages.length, count);
  assert.ok($('.lobby [data-action=start]').disabled);
  const before = me.character;
  action('random-character');
  apply('character');
  assert.notEqual(me.character, before);
  click('.cast-choice[data-id="' + before + '"]');
  apply('character');
  assert.equal(me.character, before);
  click('.empty [data-action=seat]');
  apply('seat');
  assert.equal(me.chair, 2);
  assert.equal($('.your-seat').dataset.chair, '2');
  click('.cast-choice[data-id="' + guest.character + '"]');
  action('offer-swap');
  apply('character');
  assert.equal(all('.trade').length, 1);
  act(game, guest, { type: 'character', to: before, accept: me.id }, online);
  publish();
  assert.equal($('.trade'), null);
  assert.equal(guest.character, before);
  click('#room-auto-marks');
  apply('configure');
  assert.equal(game.settings.autoMarks, false);
  action('bot');
  apply('bot');
  assert.equal($('.lobby [data-action=start]').disabled, false);
  action('start');
  apply('start');
  completeOpening();
  assert.ok($('.roster li[title^=Keeper]').classList.contains('p' + me.character));
  assert.match($('.mark-mode').textContent, /Auto marks off/);
  action('players');
  assert.equal(all('.guest-roster li').length, 3);
  assert.equal(all('.guest-roster .active').length, 1);
  assert.equal($('.guest-roster guest'), null);
  assert.match($('.guest-roster').textContent, /A <guest>/);
  click('#modal [data-action=close]');
  action('settings');
  assert.equal($('.game-settings'), null);
  closeRoom();
  function closeRoom() {
    action('exit');
    action('close-room');
    action('confirm-close');
    assert.equal(socket.messages.at(-1).type, 'close');
    socket.receive({ type: 'closed' });
    assert.equal($('.lobby'), null);
    assert.equal(read(game.code), null);
  }
});

test('a seat survives repeated failures, an iPad sleep, a silent connection and a closed tab', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(Math, 'random', () => 0);
  const game = createRoom('ABCDEF', 3);
  const host = addPlayer(game, 'Keeper');
  const me = addPlayer(game, 'Guest');
  addPlayer(game, 'Friend');
  const online = new Set([0, 1, 2]);
  act(game, host, { type: 'start' }, online);
  const state = { ...view(game, me, online), idleAt: Date.now() + 3600000 };
  const accepted = socket => {
    socket.receive({ type: 'session', code: game.code, token: me.token });
    socket.receive(state);
    assert.equal($('#reconnecting').hidden, true);
    assert.equal($('#app').inert, false);
    assert.equal(read('ABCDEF').game, state.gameId);
    assert.ok(!window.location.href.includes(me.token));
  };
  const resume = () => {
    const replacement = sockets.at(-1);
    replacement.onopen();
    assert.deepEqual(replacement.messages, [{ type: 'resume', token: me.token }]);
    return replacement;
  };
  action('friends');
  change('#name', 'Guest', 'input');
  change('#code', game.code, 'input');
  click('#entry [type=submit]');
  let socket = sockets.at(-1);
  socket.onopen();
  accepted(socket);
  completeOpening();
  click('.notebook td button:enabled');
  const notes = read('notebook');
  assert.equal(document.cookie, 'midnight-seat=' + game.code + '.' + me.token);
  for (const delay of [650, 1300, 2600, 5200, 10400, 20000, 20000]) {
    socket.close();
    socket.onclose({ code: 1006 });
    assert.equal($('#reconnecting').hidden, false);
    assert.equal($('#app').inert, true);
    const previous = sockets.length;
    t.mock.timers.tick(delay);
    assert.equal(sockets.length, previous + 1);
    socket = resume();
  }
  accepted(socket);
  assert.deepEqual(read('notebook'), notes);
  const previous = sockets.length;
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
  window.dispatchEvent(new window.Event('offline'));
  t.mock.timers.tick(180000);
  assert.equal(sockets.length, previous);
  delete window.navigator.onLine;
  window.dispatchEvent(new window.Event('online'));
  socket = resume();
  accepted(socket);
  t.mock.timers.tick(30000);
  assert.equal(socket.messages.at(-1), 'ping');
  socket.onmessage({ data: 'pong' });
  t.mock.timers.tick(30000);
  assert.equal(socket.messages.filter(m => m === 'ping').length, 2);
  t.mock.timers.tick(9000);
  assert.equal($('#reconnecting').hidden, false);
  action('retry');
  socket = resume();
  accepted(socket);
  assert.deepEqual(read('notebook'), notes);
  action('settings');
  action('exit');
  action('confirm-exit');
  assert.ok($('.resume-room').textContent.includes(game.code));
  window.sessionStorage.clear();
  action('resume');
  socket = resume();
  accepted(socket);
  assert.ok($('#table'));
  socket.onclose({ code: 4002 });
  assert.equal($('#table'), null);
  assert.equal(read(game.code), null);
  assert.equal(document.cookie, '');
  assert.equal($('.resume-room'), null);
});

function clickTarget(target, detail, touchTime) {
  assert.ok(target?.matches('button[data-action=target]:enabled'));
  const event = new window.MouseEvent('click', { bubbles: true, cancelable: true, detail });
  if (touchTime != null) {
    Object.defineProperties(event, { pointerType: { value: 'touch' }, timeStamp: { value: touchTime } });
  }
  target.dispatchEvent(event);
}

function startMovement(t, size) {
  let seed = 36;
  t.mock.method(crypto, 'getRandomValues', data => data.fill(seed));
  save('intro', false, 'localStorage');
  action('solo');
  if (size) click(`[name=solo-size][value="${size}"]`);
  action('solo-start');
  completeOpening();
  t.after(() => {
    action('settings');
    action('exit');
    action('confirm-exit');
  });
  seed = 35; // A 12 from the opening square offers both near and far rooms.
  click('.board-roll:not([hidden])');
  return savedGame();
}

test('a missed solo accusation announces the actor, hides the solution and resumes the next turn', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const before = startMovement(t, 3);
  click('.square[data-action=target]');
  click('.game [data-action=move]');
  action('solve');
  const cards = [...before.solution];
  cards[0] = (cards[0] + 1) % 6;
  for (const id of cards) click(`[data-action=accuse-card][data-id="${id}"]`);
  action('review-solve');
  action('confirm-solve');
  const after = savedGame();
  assert.equal(after.gameId, before.gameId);
  assert.ok(after.players[0].out);
  assert.notEqual(after.turn, 0);
  assert.equal(after.phase, 'roll');
  assert.equal($('#accusation-film[open] h3').textContent, 'You');
  assert.ok($('.accuser .art'));
  assert.equal($('.case-stamp').textContent, '');
  assert.equal($('.unseal, .sealed .art, #modal[open]'), null);
  const clip = $('#accusation-film video');
  clip.onplaying();
  t.mock.timers.tick(2250);
  assert.deepEqual(savedGame(), after, 'the next player waits for the movie');
  clip.onended();
  assert.equal($('.case-stamp.missed').textContent.trim(), 'Wrong accusation');
  t.mock.timers.tick(1300);
  assert.equal($('#accusation-film[open], .unseal, .sealed .art, #modal[open]'), null);
  assert.ok($('.roster li.local-seat.out'));
  assert.equal($('.roster li.active').dataset.seat, String(after.turn));
  t.mock.timers.tick(1949);
  assert.equal(savedGame().phase, 'roll');
  t.mock.timers.tick(1);
  assert.equal(savedGame().phase, 'turn');
  assert.equal(savedGame().turn, after.turn);
});

test('rolling and writing share their own volume even when the music is muted', async t => {
  action('settings');
  if ($('#effects').checked) click('#effects');
  if (!$('#music').checked) click('#music');
  change('#volume', '14', 'input');
  await setImmediate();
  const music = loops().at(-1);
  assert.ok(music);
  click('#music');
  assert.ok(!$('#music').checked && $('#volume').disabled);
  click('#effects');
  assert.equal($('#effects-volume').disabled, false);
  change('#effects-volume', '62', 'input');
  assert.equal($('#settings output[for=effects-volume]').textContent, '62%');
  assert.equal(read('effects-volume', 'localStorage'), 62);
  assert.equal(read('effects', 'localStorage'), true);
  assert.equal(read('music', 'localStorage'), false);
  assert.equal($('#volume').value, '14');
  action('dismiss-settings');
  await setImmediate();
  const count = effects().length;
  startMovement(t);
  await setImmediate();
  assert.equal(effects().length, count + 1);
  const dice = effects().at(-1);
  const pencil = $('.notebook td [data-action=mark]:enabled');
  pencil.click();
  await setImmediate();
  assert.equal(effects().length, count + 2);
  const sound = effects().at(-1);
  assert.notEqual(sound.buffer, dice.buffer);
  assert.equal(sound.buffer.length / sound.buffer.sampleRate, .18);
  assert.equal(downloads.filter(path => path.endsWith('table-sounds.wav')).length, 1);
  assert.equal(sound.output, dice.output);
  for (const clip of [sound, dice]) {
    assert.ok(clip.buffer.getChannelData(0).some(sample => Math.abs(sample) > .0001));
  }
  assert.equal(sound.output.gain.value, .62);
  assert.notEqual(sound.output, music.output);
  assert.equal(music.output.gain.value, 0);
  assert.equal(TestAudio.current.state, 'running');
  action('settings');
  assert.equal($('#effects-volume').value, '62');
  click('#effects');
  action('dismiss-settings');
  const muted = effects().length;
  pencil.click();
  await setImmediate();
  assert.equal(effects().length, muted);
});

test('desktop and iPad can combine a mark and player numbers, with a compact phone cycle', t => {
  const before = startMovement(t, 6);
  assert.equal($('#header [data-action=hand],#header .code,#header [data-action=log],.panel [data-action=roll]'), null);
  assert.ok($('.roster li:first-child [data-action=log]'));
  assert.equal(all('.roster .card-total').length, 6);
  assert.ok(all('.notebook .auto[data-mark="✓"] .pencil').length > 0);
  const cell = $('.notebook tr:not(.ruled-out) td [data-action=mark][data-mark=""]:enabled');
  assert.ok(cell);
  const { id } = cell.dataset;
  let writes = 0;
  const wrote = () => { writes++; };
  document.addEventListener('midnight:write', wrote);
  t.after(() => document.removeEventListener('midnight:write', wrote));
  function point(pointerType) {
    const event = new window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
    Object.defineProperty(event, 'pointerType', { value: pointerType });
    cell.dispatchEvent(event);
  }
  point('mouse');
  assert.ok($('.mark-palette'));
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal($('.mark-palette'), null);
  point('mouse');
  assert.ok($('.mark-palette'));
  $('.book-head').click();
  assert.equal($('.mark-palette'), null);
  assert.equal(writes, 0);
  assert.equal(cell.dataset.mark, '');
  point('mouse');
  assert.deepEqual(all('.mark-palette [data-value]').map(b => b.dataset.value), ['×', '✓', '?', '!', '']);
  assert.deepEqual(all('.mark-palette [data-number]').map(b => b.dataset.number), ['1', '2', '3', '4', '5']);
  click('.mark-palette [data-value="?"]');
  assert.ok(cell.querySelector('.pencil.sketch'));
  for (const i of [3, 1]) click(`.mark-palette [data-number="${i}"]`);
  assert.equal(cell.textContent, '? (1,3)');
  assert.deepEqual(soloFile().details.notebook.suspects[id], [1,3]);
  click('.mark-palette [data-done]');
  assert.equal($('.mark-palette'), null);
  assert.equal(writes, 3);
  window.matchMedia = () => ({ matches: true });
  point('touch');
  assert.equal(writes, 3);
  assert.ok($('.mark-palette [data-number="3"][aria-pressed=true]'));
  click('.mark-palette [data-value="!"]');
  click('.mark-palette [data-number="3"]');
  assert.equal(cell.textContent, '! (1)');
  assert.equal(writes, 5);
  click('.mark-palette [data-value="✓"]');
  assert.equal($('.mark-palette'), null);
  assert.equal(cell.dataset.mark, '✓');
  assert.equal(cell.textContent, '✓');
  assert.ok(!soloFile().details.notebook.suspects[id]);
  point('mouse');
  click('.mark-palette [data-value=""]');
  assert.equal(writes, 7);
  assert.equal(cell.textContent, '');
  delete window.matchMedia;
  for (const mark of ['×', '?', '✓', '!', '']) {
    point('touch');
    assert.equal(cell.dataset.mark, mark);
    assert.equal(cell.textContent, mark);
    assert.ok(cell.isConnected);
    assert.equal(!!$('.quick-tags'), ['?', '!'].includes(mark));
    assert.equal(soloFile().details.notebook?.marks?.[id], mark || undefined);
  }
  assert.equal(writes, 12);
  assert.deepEqual(savedGame(), before);
});

for (const [kind, selector, phase] of [
  ['a reachable room', '.room-label[data-range=near]', 'suggest'],
  ['a corridor square', '.square[data-action=target]', 'review'],
  ['a distant room', '.room-label[data-range=far]', 'review']
]) {
  test(`two clicks on ${kind} commit exactly the previewed route`, t => {
    const before = startMovement(t);
    const target = $(selector);
    assert.ok(target, selector);
    const goal = Number(target.dataset.id);
    const [self, ...others] = before.players;
    const path = routes(self.pos, Infinity, others.map(p => p.pos)).get(goal);
    const expected = path.slice(0, before.die);
    clickTarget(target, 1);
    assert.equal(savedGame().move, null);
    assert.equal(target.getAttribute('aria-pressed'), 'true');
    assert.ok($('.game [data-action=move]:enabled'));
    if (path.length > before.die) {
      assert.ok($('.game .partial-move'));
      assert.ok(expected.at(-1) >= 9);
      assert.equal($('.square[aria-pressed=true]').dataset.id, String(expected.at(-1)));
    }
    clickTarget(target, 2);
    const after = savedGame();
    assert.equal(after.phase, phase);
    assert.equal(after.players[0].pos, expected.at(-1));
    assert.deepEqual(after.move.path, expected);
    assert.equal(after.log.filter(e => e.type === 'move').length, 1);
  });
}

test('a second click on another target previews the new choice without moving', t => {
  const before = startMovement(t);
  clickTarget($('.room-label[data-range=near]'), 1);
  clickTarget($('.room-label[data-range=far]'), 2);
  assert.equal(savedGame().move, null);
  assert.ok($('.room-label[data-range=far][aria-pressed=true]'));
  const corridor = $('.square[data-action=target][aria-pressed=false]');
  clickTarget(corridor, 1);
  const different = $('.square[data-action=target][aria-pressed=false]');
  assert.notEqual(corridor, different);
  clickTarget(different, 2);
  assert.equal(different.getAttribute('aria-pressed'), 'true');
  assert.equal($('.room-label[aria-pressed=true]'), null);
  assert.deepEqual(savedGame(), before);
  click('.game [data-action=move]');
  assert.equal(savedGame().players[0].pos, Number(different.dataset.id));
});

test('a touch browser can send two single-click events, but slow taps and checking the hand do not confirm', t => {
  startMovement(t);
  const target = $('.room-label[data-range=near]');
  clickTarget(target, 1, 1000);
  clickTarget(target, 1, 2000);
  assert.equal(savedGame().move, null);
  click('.roster [data-action=hand]');
  click('#modal [data-action=close]');
  clickTarget(target, 1, 2200);
  assert.equal(savedGame().move, null);
  clickTarget(target, 1, 2400);
  assert.equal(savedGame().move.to, Number(target.dataset.id));
});

test('one confirmation button follows a preview between the desktop board, zoom and compact controls', t => {
  startMovement(t);
  let wide = true;
  t.mock.method(globalThis, 'matchMedia', query => ({ matches: wide && query.includes('min-width:970px') }));
  click('.room-label[data-range=far]');
  const control = $('.surface [data-action=move]');
  assert.ok(control?.classList.contains('partial-move'));
  click('.magnify');
  assert.equal($('.surface [data-action=move]'), control);
  click('.square[data-action=target]');
  assert.equal(all('.game [data-action=move]').length, 1);
  const next = $('.surface [data-action=move]');
  assert.ok(next && !next.classList.contains('partial-move'));
  wide = false;
  click('.magnify');
  assert.equal($('.panel [data-action=move]'), next);
  assert.equal(all('.game [data-action=move]').length, 1);
  assert.equal(savedGame().move, null);
});

test('skipping a suggestion keeps the turn open for a final accusation without asking anyone', t => {
  const before = startMovement(t);
  click('.room-label[data-range=near]');
  click('.game [data-action=move]');
  assert.equal(savedGame().phase, 'suggest');
  assert.equal($('[data-action=solve], [data-action=end]'), null);
  click('.draft [data-action=choose]');
  click('[data-action=skip-suggestion]');
  const after = savedGame();
  assert.equal(after.phase, 'review');
  assert.equal(after.turn, before.turn);
  assert.equal(after.turnNumber, before.turnNumber);
  assert.equal(after.pending, null);
  assert.equal(after.log.filter(entry => entry.type === 'move').length, 1);
  assert.ok(!after.log.some(entry => entry.type === 'ask'));
  assert.equal($('.inquiry'), null);
  assert.ok($('.finish-turn [data-action=end]'));
  click('.finish-turn [data-action=solve]');
  assert.ok($('#modal[open] .accusation'));
  assert.equal($('#modal [data-action=settings]'), null);
  click('#modal [data-action=close]');
  assert.equal(savedGame().phase, 'review');
});

test('a draft can pause before confirmation and the on-board end turn clears the result', t => {
  let seed = 36;
  t.mock.method(crypto, 'getRandomValues', data => data.fill(seed));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  save('intro', false, 'localStorage');
  action('solo');
  action('solo-start');
  completeOpening();
  seed = 35;
  click('.board-roll[data-action=roll]');
  assert.equal($('.board-roll:not([hidden])'), null);
  click('.room-label.open');
  click('.game [data-action=move]');
  assert.equal($('.draft').dataset.step, '0');
  click('.draft [data-id="1"]');
  action('settings');
  change('#language', 'zh-HK');
  action('dismiss-settings');
  assert.equal($('.draft').dataset.step, '1');
  click('.draft [data-id="6"]');
  t.mock.timers.tick(45000);
  assert.equal(savedGame().phase, 'suggest');
  assert.equal($('.draft .primary').textContent.trim(), '確認提問');
  click('.draft .primary');
  if (savedGame().phase === 'show') t.mock.timers.tick(1300);
  assert.equal(savedGame().phase, 'review');
  assert.ok($('.surface .inquiry .reconstruction'));
  click('.surface .finish-turn [data-action=end]');
  assert.equal(savedGame().phase, 'roll');
  assert.notEqual(savedGame().turn, 0);
  assert.equal($('.inquiry'), null);
  assert.equal($('.roster .response-mark'), null);
  action('settings');
  action('exit');
  action('confirm-exit');
});

test('studio solo, resume and changing back to the original board use the correct deal', t => {
  let seed = 36;
  t.mock.method(crypto, 'getRandomValues', data => data.fill(seed));
  action('boards');
  click('.board-box[data-id="studio"]');
  action('solo');
  action('solo-start');
  assert.equal($('#opening video'), null);
  assert.equal(savedGame().scene, 'studio');
  completeOpening();
  assert.equal(all('.studio-set').length, 9);
  assert.equal($('.room-label[data-id="4"] span').textContent, '電影廠大堂');
  const original = savedGame();
  assert.equal(singlePlayer(() => {}).resume(), true);
  window.dispatchEvent(new window.StorageEvent('storage', { key: SOLO_KEY }));
  assert.ok($('.modes'));
  action('resume-solo');
  assert.equal($('#opening').open, false);
  assert.equal(savedGame().scene, 'studio');
  assert.equal(savedGame().gameId, original.gameId);
  seed = 35;
  click('.board-roll');
  click('.room-label.open');
  click('.game [data-action=move]');
  const room = savedGame().players[0].pos;
  const backdrop = $('.inquiry .room-art.studio-backdrop .art-locations');
  assert.ok(backdrop);
  const reference = document.createElement('div');
  reference.innerHTML = artwork(12 + room);
  assert.ok(backdrop.isEqualNode(reference.firstElementChild));
  click('.draft [data-id="4"]');
  click('.inquiry .view-board');
  assert.ok($('.inquiry').hidden);
  click('.view-scene');
  assert.equal($('.draft').dataset.step, '1');
  assert.match($('.draft').textContent, /尚方寶劍/);
  assert.equal($('.inquiry .studio-backdrop .art-locations'), backdrop);
  click('.draft [data-id="10"]');
  assert.ok($('.draft .art-locations').isEqualNode(backdrop));
  assert.equal(document.documentElement.dataset.scene, 'studio');
  action('settings');
  action('exit');
  action('confirm-exit');
  action('boards');
  click('.board-box[data-id="manor"]');
  assert.equal(document.title, '午夜特快');
  assert.equal(cardName(16), '桌球室');
});

test('joining a studio room overrides a local manor selection and never sends the local choice', () => {
  action('friends');
  change('#name', 'Ming', 'input');
  change('#code', 'CINEMA', 'input');
  click('#entry [type=submit]');
  const socket = sockets.at(-1);
  socket.onopen();
  assert.deepEqual(socket.messages[0], { type: 'join', name: 'Ming' });
  const game = createRoom('CINEMA', 3, undefined, 'studio');
  addPlayer(game, 'Director');
  const me = addPlayer(game, 'Ming');
  socket.receive({ type: 'session', code: game.code, token: me.token });
  socket.receive(view(game, me, new Set([0, 1])));
  assert.equal($('.waiting-title h1').textContent, '大吉利是');
  assert.match($('.cast-list').textContent, /的士陳/);
  assert.equal(location.search, '?room=CINEMA');
  socket.receive({ type: 'closed' });
  action('friends');
  action('create');
  change('#name', 'Ming', 'input');
  click('#entry [type=submit]');
  const host = sockets.at(-1);
  host.onopen();
  assert.equal(host.messages[0].scene, 'studio');
  host.receive({ type: 'closed' });
});
