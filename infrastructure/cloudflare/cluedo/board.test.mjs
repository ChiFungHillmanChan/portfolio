import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { act, addPlayer, createRoom, restoreBoard, RoomError, view } from './game.mjs';
import { gameView, gameClick, gameChange, revealCentre } from '../../../portfolio/public/games/cluedo/game.js';
import { deduce } from '../../../portfolio/public/games/cluedo/notebook.js';
import { read, save } from '../../../portfolio/public/games/cluedo/ui.js';
import { wheel } from '../../../portfolio/public/games/cluedo/opening.js';
import { singlePlayer, SOLO_KEY } from '../../../portfolio/public/games/cluedo/solo.js';
import { mapFor, PASSAGE, STARTS, TILES, routes } from '../../../portfolio/public/games/cluedo/map.js';

// Use the same DOM implementation as the portfolio's React test suite.
const { JSDOM } = createRequire(new URL('../../../portfolio/package.json', import.meta.url))('jsdom');
const $ = selector => document.querySelector(selector);
const all = selector => Array.from(document.querySelectorAll(selector));

function setup(size) {
  const { window } = new JSDOM('<main></main><dialog id="journal" class="ledger"></dialog><dialog id="modal"></dialog>', { url: 'http://127.0.0.1:8787' });
  Object.assign(globalThis, { window, document: window.document });
  Object.defineProperty(window, 'innerWidth', { value: 360 });
  window.Element.prototype.scrollIntoView = () => {};
  for (const panel of all('dialog')) {
    panel.showModal = function() { this.open = true; };
    panel.close = function() { this.open = false; this.onclose?.(); };
  }
  const room = createRoom('ABCDEF', size);
  const players = Array.from({ length: size }, (_, id) => addPlayer(room, 'Player ' + id));
  const online = new Set(players.map(p => p.id));
  const move = (seat, action) => act(room, players[seat], action, online);
  const state = () => view(room, players[0], online);
  const draw = () => { $('main').innerHTML = gameView(state()); };
  const send = action => { move(0, action); draw(); };
  const tap = selector => {
    const button = $(selector);
    assert.ok(button && !button.disabled, selector);
    gameClick(state(), button.dataset, send, draw);
  };
  move(0, { type: 'start' });
  room.turn = room.first = 0;
  players.forEach(p => Object.assign(p, { character: p.id, pos: STARTS[p.id] }));
  draw();
  return { room, players, state, draw, move, tap };
}

test('a phone player sees six named portraits, the full grid and a preview that can change until confirmed', () => {
  const { tap, players, state, draw, room } = setup(6);
  assert.equal(all('.grid-cell').length, TILES.length);
  assert.equal(all('.roster .art').length, 6);
  assert.equal(all('.room-label').length, 9);
  assert.equal(all('.portal').length, 4);
  assert.equal(all('.sealed i').length, 3);
  assert.equal($('.roll-caption').textContent, 'Sealed');
  const roll = $('.board-roll:not([hidden])');
  assert.equal(roll.querySelectorAll('.ivory-die').length, 2);
  assert.equal(roll.querySelector('.roll-prompt, .panel [data-action=roll]'), null);
  assert.equal(roll.textContent.trim(), '');
  assert.match(roll.getAttribute('aria-label'), /roll/i);
  assert.equal($('.rail .hand'), null);
  tap('.shortcuts [data-action=hand]');
  assert.equal(all('.pocket .hand .clue .card-name').length, 3);
  $('#modal').close();
  tap('.magnify');
  assert.ok($('.pan.enlarged'));
  tap('.magnify');
  tap('.board-roll[data-action=roll]');
  assert.equal($('.board-roll:not([hidden]), .panel [data-action=roll]'), null);
  room.die = 2;
  room.dice = [1, 1];
  draw();
  const legal = routes(STARTS[0], 2, STARTS.slice(1));
  assert.equal(all('.square').length, legal.size);
  const select = $('.route-picker');
  select.value = '6';
  gameChange(state(), select, draw);
  assert.equal(all('.square.trail').length, 2);
  assert.equal(players[0].pos, STARTS[0]);
  const first = legal.keys().next().value;
  tap('.square[data-id="' + first + '"]');
  assert.equal(all('.square.trail').length, 1);
  assert.equal(players[0].pos, STARTS[0]);
  tap('.game [data-action=move]');
  assert.equal(players[0].pos, first);
  assert.equal(room.phase, 'review');
  assert.ok($('.board-frame + .finish-turn[data-place=corridor] [data-action=end]:enabled'));
  assert.ok($('.finish-turn [data-action=solve]:enabled'));
  assert.equal($('.room-label[aria-pressed=true]'), null);
  assert.equal($('.room-label[aria-current]'), null);
  assert.equal($('[data-action=ask]'), null);
});

test('each detective sees their hand first, followed by the other seats in clockwise order', () => {
  const { room, players } = setup(6);
  // After trading seats the order around the table need not match account IDs.
  const order = [2, 5, 1, 3, 0, 4];
  room.players = order.map(id => players[id]);
  const online = new Set(order);
  for (const [index, id] of order.entries()) {
    const state = view(room, players[id], online);
    $('main').innerHTML = gameView(state);
    const visible = order.slice(index).concat(order.slice(0, index));
    assert.deepEqual(all('.roster li[data-seat]').map(item => Number(item.dataset.seat)), visible);
    assert.deepEqual(all('.notebook thead th[data-seat]').map(item => Number(item.dataset.seat)), visible);
    assert.deepEqual(all('.notebook [data-card="0"] [data-action=mark]').map(item => item.dataset.id),
      visible.map(seat => '0-' + seat));
    assert.deepEqual(state.players.map(p => p.id), order, 'Rendering must preserve the authoritative seat order');
    assert.equal($('.roster .active').dataset.seat, String(room.turn));
    assert.equal(all('.roster [data-action=hand]').length, 1);
    const portrait = $('.roster li:first-child button[data-action=hand]');
    assert.ok(portrait?.querySelector('.art-people'));
    gameClick(state, portrait.dataset, assert.fail);
    assert.deepEqual(all('#modal .hand .clue').map(card => Number(card.dataset.id)), [...state.hand].sort((a, b) => a - b));
    $('#modal').close();
    assert.equal(!!$('.board-roll[data-action=roll]:enabled:not([hidden])'), id === room.turn);
    assert.equal($('.panel [data-action=roll]'), null);
    assert.deepEqual(all('.roster .seat-index').map(n => n.textContent), ['1', '2', '3', '4', '5']);
    assert.deepEqual(all('.notebook thead .seat-index').map(n => n.textContent), ['1', '2', '3', '4', '5']);
    assert.deepEqual(all('.roster .card-total').map(n => n.textContent), visible.map(i => String(players[i].hand.length)));
    assert.equal($('.local-seat .hand-access'), null);
    assert.match(portrait.getAttribute('aria-label'), /View your hand/);
    assert.ok($('.local-seat button[data-action=log]'));
    assert.equal($('.roster li:not(.local-seat) button'), null);
  }
});

test('a phone can check each notes section without losing the selected route or replacing the board', () => {
  const { tap, room, draw, players } = setup(6);
  tap('.board-roll');
  room.die = 3;
  room.dice = [1, 2];
  draw();
  tap('.room-label[data-range=far]');
  const table = $('#table');
  const stop = $('.square[aria-pressed=true]');
  const selected = $('.route-picker').value;
  assert.equal($('.game').dataset.view, 'board');
  tap('.shortcuts [data-action=notes]');
  assert.equal($('.game').dataset.view, 'notes');
  assert.equal($('.shortcuts [aria-pressed=true]').dataset.action, 'notes');
  assert.ok($('.notes .sheet-action'));
  for (const [group, count] of [[0, 6], [1, 6], [2, 9]]) {
    tap(`.book-tabs [data-id="${group}"]`);
    assert.equal($('.book-tabs [aria-pressed=true]').dataset.id, String(group));
    assert.equal($('.sheet').dataset.page, String(group));
    assert.equal(all(`.sheet tbody[data-group="${group}"] [data-card]`).length, count);
  }
  tap('.sheet-action');
  assert.equal($('.game').dataset.view, 'board');
  assert.equal($('.shortcuts [aria-pressed=true]').dataset.action, 'top');
  assert.equal($('#table'), table);
  assert.equal($('.square[aria-pressed=true]'), stop);
  assert.equal($('.route-picker').value, selected);
  tap('.shortcuts [data-action=notes]');
  document.documentElement.lang = 'zh-HK';
  draw();
  assert.equal($('.game').dataset.view, 'notes');
  assert.equal($('.sheet').dataset.page, '2');
  assert.match($('.book-tabs [aria-pressed=true]').textContent, /房間/);
  tap('.shortcuts [data-action=top]');
  tap('.game [data-action=move]');
  assert.equal(players[0].pos, Number(stop.dataset.id));
  const next = setup(3);
  next.draw();
  assert.equal($('.game').dataset.view, 'board');
  assert.equal($('.sheet').dataset.page, '0');
});

test('a roll unlocks corner portals for a one-step preview, never an immediate passage or accusation', () => {
  for (const [from, to] of PASSAGE.entries()) {
    const { room, players, tap, draw, move } = setup(3);
    players[0].pos = from;
    draw();
    const solve = () => move(0, { type: 'solve', cards: room.solution });
    const passage = () => move(0, { type: 'passage', to });
    assert.equal($('.panel button:enabled'), null);
    assert.equal(all('.game [data-action=roll]:not([hidden])').length, 1);
    assert.equal($('.portal:enabled, [data-action=solve]'), null);
    assert.throws(solve, RoomError);
    if (to != null) assert.throws(passage, RoomError);
    tap('.board-roll');
    assert.equal(room.phase, 'turn');
    assert.equal($('[data-action=solve]'), null);
    assert.throws(solve, RoomError);
    if (to == null) {
      assert.equal($('.portal:enabled'), null);
      continue;
    }
    assert.throws(passage, RoomError);
    const dice = [...room.dice];
    assert.equal(all('.portal:enabled').length, 1);
    tap('.portal:enabled');
    assert.equal(players[0].pos, from);
    assert.equal(room.phase, 'turn');
    assert.equal(room.move, null);
    assert.equal($('[data-action=confirm-passage], [data-action=solve]'), null);
    assert.equal($('.room-label[aria-pressed=true]').dataset.id, String(to));
    assert.match($('#path-info').textContent, /passage/i);
    tap('.game [data-action=move]');
    assert.equal(players[0].pos, to);
    assert.deepEqual(room.move.path, [to]);
    assert.equal(room.move.passage, true);
    assert.deepEqual(room.dice, dice);
    assert.equal(room.phase, 'suggest');
    assert.equal($('.room-label[aria-current="location"]').dataset.id, String(to));
    assert.equal($('.board-roll:not([hidden]), [data-action=end], [data-action=solve]'), null);
    assert.throws(solve, RoomError);
    assert.ok($('[data-action=skip-suggestion]:enabled'));
    assert.ok($('.draft[data-step="0"]'));
    assert.equal($('[data-action=ask]'), null);
    tap('.shortcuts [data-action=log]');
    assert.match($('.log').textContent, /secret passage/);
    assert.ok($('.notes .notebook'));
    tap('.ledger [data-action=log]');
    tap('[data-action=skip-suggestion]');
    assert.equal(room.phase, 'review');
    assert.equal(room.turn, 0);
    assert.ok($('.finish-turn[data-place=room] [data-action=solve]:enabled'));
    move(0, { type: 'solve', cards: room.solution });
    assert.equal(room.winner, 0);
  }
});

test('a review without a rolled move cannot expose or submit an accusation', () => {
  const { room, move, draw } = setup(3);
  room.phase = 'review';
  const from = STARTS[0];
  const to = routes(from, 1).keys().next().value;
  const motion = { player: 0, from, to, path: [to] };
  for (const [dice, movement] of [
    [null, motion],
    [[3, 2], null],
    [[3, 2], { ...motion, player: 1 }],
    [[3, 2], { ...motion, to: from }],
    [[3, 2], { ...motion, path: [] }]
  ]) {
    room.dice = dice;
    room.die = dice ? 5 : null;
    room.move = movement;
    draw();
    assert.equal($('[data-action=solve]'), null);
    assert.throws(() => move(0, { type: 'solve', cards: room.solution }), RoomError);
    assert.equal(room.winner, null);
  }
});

test('notes remain visible, rule out held cards, auto-mark passes and reveal, and preserve private pencil marks', () => {
  const { room, players, tap, move, state, draw } = setup(5);
  room.solution = [5, 11, 20];
  const hands = [[0, 1, 12, 13], [2, 3, 14, 15], [6, 7, 8, 16], [4, 9, 17], [10, 18, 19]];
  players.forEach((p, id) => { p.hand = hands[id]; });
  players[0].pos = 8;
  draw();
  assert.deepEqual(all('.section th span').map(el => el.textContent), ['People', 'Weapons', 'Rooms']);
  const marks = () => all('.notebook td button').map(el => el.textContent);
  assert.equal(marks().length, 105);
  assert.deepEqual(all('.ruled-out').map(el => Number(el.dataset.card)), [0,1,12,13]);
  assert.equal(marks().filter(m => m === '✓').length, 4);
  const cell = key => $('.notebook [data-action=mark][data-id="' + key + '"]');
  assert.equal(cell('0-0').textContent, '✓');
  assert.equal(cell('0-1').textContent, '×');
  assert.equal(cell('6-0').textContent, '×');
  tap('.notebook [data-id="6-2"]');
  tap('.notebook [data-id="7-3"]');
  tap('.board-roll');
  assert.equal($('[data-action=stay]'), null);
  assert.ok($('.room-label[data-id="8"]').disabled);
  tap('.room-label[data-id="0"]');
  tap('.game [data-action=move]');
  tap('[data-action=choose][data-id="0"]');
  tap('[data-action=choose][data-id="6"]');
  tap('[data-action=ask]');
  assert.equal($('.roster [data-seat="1"] .response-mark').textContent, '×');
  assert.equal($('.roster [data-seat="2"] .response-mark').textContent, '?');
  assert.equal($('.roster [data-seat="3"] .response-mark'), null);
  move(2, { type: 'show', card: 6 });
  draw();
  assert.equal(cell('6-2').textContent, '✓');
  assert.equal(cell('6-1').textContent, '×');
  assert.equal(cell('7-3').textContent, '×');
  assert.equal(all('.ruled-out').length, 5);
  room.settings.autoMarks = false;
  draw();
  assert.equal(cell('6-2').textContent, '×');
  assert.equal(cell('6-1').textContent, '');
  assert.equal(all('.ruled-out').length, 4);
  room.settings.autoMarks = true;
  draw();
  assert.equal(cell('6-2').textContent, '✓');
  tap('.shortcuts [data-action=log]');
  assert.equal(all('.log-round[open]').length, 1);
  assert.equal(all('.log .clue .illustration').length, 3);
  assert.match($('.passes').textContent, /Player 1/);
  assert.doesNotMatch($('.passes').textContent, /Player [234]/);
  assert.match($('.revealed').textContent, /Candlestick/);
  tap('.ledger [data-action=log]');
  document.documentElement.lang = 'zh-HK';
  tap('[data-action=solve]');
  assert.equal($('#modal h2').textContent, '提出指控');
  tap('[data-action=review-solve]');
  assert.equal(room.phase, 'review');
  assert.equal(all('#modal .clue').length, 3);
  tap('[data-action=confirm-solve]');
  assert.equal(players[0].out, true);
  revealCentre(state());
  assert.equal(all('#modal .unseal .card-name').length, 3);
  assert.equal(all('.sealed .art').length, 0);
  assert.equal(all('.sealed i').length, 3);
  assert.equal(room.phase, 'roll');
});

test('a public refutation never reveals an unseen card, and only forced replies propagate', () => {
  const { state } = setup(4);
  const s = state();
  s.hand = [3, 6, 8, 15];
  s.log = [{ type: 'ask', player: 1, cards: [0, 7, 12], by: 3, passed: [2], seen: 7 }];
  let { marks, owners } = deduce(s);
  assert.equal(owners.has(7), false);
  for (const id of [0, 7, 12]) {
    assert.equal(marks.get(id + '-3'), '?');
    assert.equal(marks.get(id + '-2'), '×');
    assert.equal(marks.has(id + '-1'), false);
  }
  // A different reply rules out two options in the first response.
  s.log.push({ type: 'ask', player: 0, cards: [0, 6, 15], by: 1, passed: [], seen: 0 });
  s.log.push({ type: 'ask', player: 0, cards: [3, 8, 12], by: 2, passed: [1], seen: 12 });
  // Player two could not have shown 12 if they passed in the first suggestion.
  s.log[0].passed = [];
  ({ marks, owners } = deduce(s));
  assert.equal(owners.get(0), 1);
  assert.equal(owners.get(12), 2);
  assert.equal(owners.get(7), 3);
  assert.equal(marks.get('7-3'), '✓');
  s.log.push({ type: 'ask', player: 1, cards: [4, 11, 20], by: null, passed: [2,3,0] });
  ({ marks } = deduce(s));
  assert.equal(marks.has('11-1'), false);
  assert.equal(marks.get('11-3'), '×');
  assert.equal(deduce(s, false).marks.size, s.hand.length);
});

test('the wheel stops under the pointer for every opener and for nonsequential seat IDs', () => {
  for (const size of [3, 4, 5, 6]) {
    const { state } = setup(size);
    const s = state();
    s.players.push(s.players.shift());
    s.players[0].name = '<b>Guest</b>';
    for (const [i, player] of s.players.entries()) {
      s.first = player.id;
      $('main').innerHTML = wheel(s);
      const angle = parseFloat($('.wheel').style.getPropertyValue('--finish'));
      assert.equal((angle + 360 * i / size) % 360, 0);
      assert.equal(all('.slot').length, size);
      assert.equal($('.winner'), null, 'The draw has not landed yet');
      assert.equal($('.slot b'), null);
    }
  }
});

test('an eliminated solo player can resume, show cards and watch the remaining detectives finish', t => {
  t.mock.method(crypto, 'getRandomValues', data => data.fill(36));
  setup(3);
  Object.assign(globalThis, { location: window.location, history: window.history });
  let state, result;
  const local = () => singlePlayer(s => { state = s; }, r => { result = r; });
  local().start();
  assert.equal(location.search, '?solo');
  assert.ok(state.solo);
  assert.equal(state.players.filter(p => p.bot).length, 2);
  assert.equal(state.solution, null);
  const id = state.gameId;
  const game = local();
  assert.equal(game.resume(), true);
  assert.equal(state.gameId, id);
  assert.equal(state.turn, state.me);
  game.send({ type: 'roll' });
  const [self, ...others] = state.players;
  const path = routes(self.pos, state.die, others.map(p => p.pos));
  const corridor = [...path.keys()].find(pos => pos >= 9);
  game.send({ type: 'move', to: corridor });
  assert.equal(state.phase, 'review');
  const held = state.hand[0];
  const cards = [0, 6, 12];
  cards[Math.min(2, Math.floor(held/6))] = held;
  game.send({ type: 'solve', cards });
  assert.equal(result, undefined);
  assert.equal(state.players[0].out, true);
  assert.equal(state.phase, 'roll');
  assert.equal(state.solution, null);
  const spectator = local();
  assert.equal(spectator.resume(), true);
  assert.equal(state.gameId, id);
  assert.ok(state.players[0].out);
  // Vary the dice so even deterministic bot routes can advance.
  let seed = 9;
  crypto.getRandomValues.mock.mockImplementation(data => data.fill((seed++ % 61) + 1));
  let answered = 0;
  for (let i = 0; !result && i < 1000; i++) {
    assert.notEqual(state.turn, state.me);
    assert.equal(state.solution, null);
    if (state.pending?.by === state.me) {
      spectator.send({ type: 'show', card: state.choices[0] });
      answered++;
    } else spectator.send({ type: 'advance' });
  }
  assert.ok(result && !result.won);
  assert.ok(answered > 0);
  assert.equal(result.solution.length, 3);
  assert.equal(window.localStorage.getItem(SOLO_KEY), null);
  assert.equal(local().resume(), false);
  game.start();
  assert.notEqual(state.gameId, id);
  game.exit();
  assert.equal(state, null);
});

test('resuming a studio playtest moves only obsolete street positions without redealing', () => {
  setup(3);
  Object.assign(globalThis, { location: window.location, history: window.history });
  let state;
  const local = () => singlePlayer(s => { state = s; }, assert.fail);
  local().start(3, {}, 'studio');
  const { game } = JSON.parse(window.localStorage.getItem(SOLO_KEY));
  window.localStorage.removeItem(SOLO_KEY);
  game.players.forEach((p, i) => Object.assign(p, { character: [5, 0, 3][i], pos: [9, 4, 608][i] }));
  Object.assign(game, {
    turn: 1, phase: 'suggest', die: 4, dice: [2, 2],
    move: { player: 1, from: 1, to: 4, path: [112, 113, 114, 4] },
  });
  game.log.push({ type: 'move', player: 1, from: 1, to: 4, turnNumber: game.turnNumber, round: game.round });
  const notes = { game: game.gameId, marks: { '7-1': '?' } };
  save('notebook', notes);
  save('solo', game);
  const expected = structuredClone(game);
  const studio = mapFor('studio');
  expected.players[0].pos = studio.STARTS[5];
  expected.players[2].pos = studio.STARTS[3];
  expected.move = null;
  assert.equal(local().resume(), true);
  assert.deepEqual(state.players.map(p => p.pos), expected.players.map(p => p.pos));
  assert.deepEqual(JSON.parse(window.localStorage.getItem(SOLO_KEY)).game, expected);
  assert.deepEqual(state.caseStore.read('notebook'), notes);
  assert.equal(read('solo'), null);
  assert.equal(read('notebook'), null);
  assert.equal(restoreBoard(expected), false);
});

test('current studio and manor moves survive restoration unchanged', () => {
  for (const scene of ['studio', 'manor']) {
    const board = mapFor(scene);
    const room = createRoom('', 3, {}, scene);
    const player = addPlayer(room, 'A');
    const from = player.pos;
    const to = [...board.routes(from, 1).keys()].find(pos => pos >= 9);
    assert.ok(Number.isInteger(to));
    player.pos = to;
    room.move = { player: player.id, from, to, path: [to] };
    const saved = structuredClone(room);
    assert.equal(restoreBoard(room), false);
    assert.deepEqual(room, saved);
  }
});

test('every solo size and AI level restores its own hand and locked preferences', () => {
  setup(3);
  Object.assign(globalThis, { location: window.location, history: window.history });
  let state;
  const local = () => singlePlayer(s => { state = s; }, assert.fail);
  for (const size of [3, 4, 5, 6]) {
    for (const difficulty of ['easy', 'normal', 'hard']) {
      const settings = { difficulty, autoMarks: size % 2 === 0, showHistory: size > 4 };
      local().start(size, settings);
      const { hand, gameId, first } = state;
      assert.equal(state.size, size);
      assert.equal(state.players.filter(p => p.bot).length, size - 1);
      assert.equal(hand.length, Math.ceil(18 / size));
      assert.equal(state.solution, null);
      assert.equal(new Set(state.players.map(p => p.character)).size, size);
      const restored = local();
      assert.ok(restored.resume());
      assert.equal(state.gameId, gameId);
      assert.equal(state.first, first);
      assert.deepEqual(state.settings, settings);
      assert.deepEqual(state.hand, hand);
      assert.ok(state.players.every(p => !('hand' in p || 'token' in p)));
      restored.exit();
      assert.equal(window.localStorage.getItem(SOLO_KEY), null);
    }
  }
  assert.throws(() => local().start(6, { difficulty: 'impossible' }), { reason: 'invalid' });
});


test('the room picture keeps the three proposed cards in view and protects a private answer', () => {
  const { players, room, tap, move, draw } = setup(3);
  players[0].pos = 8;
  players[0].hand = [0, 6, 12, 13, 18, 19];
  players[1].hand = [1, 2, 3, 7, 8, 14];
  players[2].hand = [4, 9, 10, 15, 16, 17];
  room.solution = [5, 11, 20];
  draw();
  tap('.board-roll');
  assert.equal($('[data-action=stay]'), null);
  assert.ok($('.room-label[data-id="8"]').disabled);
  tap('.room-label[data-id="0"]');
  tap('.game [data-action=move]');
  assert.equal($('.draft').dataset.step, '0');
  assert.equal(all('.gallery .clue').length, 6);
  assert.equal(all('.gallery .owned').length, 1);
  tap('[data-action=choose][data-id="1"]');
  assert.equal($('.draft').dataset.step, '1');
  assert.equal($('[data-action=ask]'), null);
  tap('[data-action=choose][data-id="8"]');
  assert.equal($('.draft').dataset.step, '2');
  assert.equal(room.pending, null);
  tap('[data-action=pick][data-id="1"]');
  tap('[data-action=pick][data-id="0"]');
  tap('[data-action=choose][data-id="2"]');
  tap('.view-board');
  draw();
  assert.ok($('.inquiry').hidden);
  tap('.view-scene');
  tap('[data-action=choose][data-id="7"]');
  assert.deepEqual(all('.draft .card-name').map(el => el.textContent), ['Ivy', 'Dagger', 'Kitchen']);
  assert.equal(room.phase, 'suggest');
  tap('[data-action=ask]');
  assert.deepEqual(room.pending.cards, [2, 7, 12]);
  assert.equal($('.inquiry h2').textContent, 'Kitchen');
  assert.equal(all('.inquiry .clue').length, 3);
  assert.equal(all('.inquiry .revealed').length, 0);
  assert.ok($('.board-frame').hasAttribute('inert'));
  tap('.view-board');
  assert.ok($('.inquiry').hidden);
  assert.ok(!$('.view-scene').hidden);
  tap('.view-scene');
  move(1, { type: 'show', card: 7 });
  draw();
  assert.equal($('.inquiry .revealed .card-name').textContent, 'Dagger');
  assert.ok($('.inquiry .testimony .receipt-player .art-people'));
  assert.equal($('.receipt-card').textContent.trim(), 'Dagger');
  assert.ok(!$('.panel').textContent.includes('Dagger'));
  assert.ok($('.inquiry .testimony .receipt-card[data-action=inspect][data-id="7"] .art'));
  assert.equal($('.inquiry .receipt-back'), null);
  tap('.inquiry .receipt-card');
  assert.equal($('#modal .inspect .card-name').textContent, 'Dagger');
  $('#modal').close();
  assert.ok($('.reconstruction .figure'));
  assert.equal($('.roster [data-response=showed] .response-mark').textContent, '✓');
  assert.equal($('.roster [data-response=deciding]'), null);
  assert.ok($('.surface .finish-turn [data-action=end]'));
  assert.ok($('.surface .finish-turn [data-action=solve]'));
  assert.ok($('.notebook tr[data-card="7"]').classList.contains('ruled-out'));
  const publicView = view(room, players[2], new Set([0,1,2]));
  assert.ok(!('seen' in publicView.log.at(-1)));
  $('main').innerHTML = gameView(publicView);
  assert.equal(all('.inquiry .clue').length, 3);
  assert.equal(all('.inquiry .revealed').length, 0);
  assert.equal($('.inquiry .reply').textContent, 'Player 1 showed a card.');
  assert.ok($('.inquiry .testimony .receipt-back'));
  assert.equal($('.inquiry .receipt-card, .inquiry [data-action=inspect], .inquiry [data-action=show]'), null);
  move(0, { type: 'end' });
  draw();
  assert.equal($('.inquiry'), null);
});

test('route taps leave the board, its zoom and the private notebook mounted', () => {
  const { tap } = setup(3);
  tap('.board-roll');
  tap('.magnify');
  const board = $('#table'), notes = $('.notebook');
  tap('.room-label:enabled');
  assert.equal(board, $('#table'));
  assert.equal(notes, $('.notebook'));
  assert.ok($('.pan.enlarged'));
  assert.ok($('.room-label[aria-pressed=true]'));
  tap('.square');
  assert.equal(board, $('#table'));
  assert.equal($('.room-label[aria-pressed=true]'), null);
  assert.ok($('.square[aria-pressed=true]'));
});

test('automatic marks stay consistent with every private hand through repeated passes and replies', () => {
  for (const size of [3, 4, 5, 6]) {
    const { room, players, move } = setup(size);
    const online = new Set(players.map(p => p.id));
    function checkNotes() {
      for (const p of players) {
        const state = view(room, p, online);
        const { marks, owners } = deduce(state);
        for (const [id, owner] of owners) {
          assert.ok(players[owner].hand.includes(id));
          assert.ok(!room.solution.includes(id));
        }
        for (const [key, mark] of marks) {
          if (mark === '?') continue;
          const [id, seat] = key.split('-').map(Number);
          assert.equal(players[seat].hand.includes(id), mark === '✓');
        }
        for (const card of p.hand) assert.equal(owners.get(card), p.id);
        assert.equal(deduce(state, false).marks.size, p.hand.length);
      }
    }
    for (let index = 0; index < 42; index++) {
      const actor = room.turn;
      // Vary the rooms and card categories independently of movement rolls.
      room.phase = 'suggest';
      players[actor].pos = (index * 5) % 9;
      const cards = [index % 6, 6 + (Math.floor(index / 6) + index) % 6, 12 + players[actor].pos];
      move(actor, { type: 'ask', cards });
      if (room.pending) {
        checkNotes();
        const responder = room.pending.by;
        const choices = view(room, players[responder], online).choices;
        move(responder, { type: 'show', card: choices[index % choices.length] });
      }
      checkNotes();
      move(actor, { type: 'end' });
    }
  }
});

test('all crosses or the last unowned item circle only the name in each category without reading the answer', () => {
  const { players, room, draw, tap } = setup(3);
  // A known hand plus private, unanswered questions covers all three sections.
  players[0].hand = [0, 6, 12, 13, 14, 15];
  room.log = [];
  room.solution = [5, 11, 20];
  draw();
  assert.equal($('.notebook .highlight'), null);
  room.log = [{ type: 'ask', player: 0, cards: [5, 11, 20], by: null, passed: [1, 2], seen: null }];
  draw();
  const highlights = () => all('.notebook tr.highlight').map(row => Number(row.dataset.card));
  assert.deepEqual(highlights(), [5, 11, 20]);
  assert.ok(all('.notebook .highlight [data-action=note-row]').every(button => button.title.includes('Every player')));
  const ink = '.notebook th[scope=row] button span svg.lead-circle';
  assert.equal(all(ink + '.sketch').length, 3);
  assert.ok(all(ink).every(svg => svg.getAttribute('aria-hidden') === 'true' && svg.querySelector('path')));
  assert.equal($('.notebook td .lead-circle'), null);
  assert.equal($('.notebook .ruled-out .lead-circle'), null);
  draw();
  assert.equal(all(ink).length, 3);
  assert.equal(all(ink + '.sketch').length, 0, 'The same clue does not animate again every turn');
  assert.ok(!$('.highlight.ruled-out'));
  assert.deepEqual(all('.notebook .section small').map(el => el.textContent), ['1 left', '1 left', '1 left']);
  room.log = [1, 2, 3, 4, 16, 17, 18, 19].map((seen, i) => ({
    type: 'ask', by: i % 2 + 1, player: 0, seen, passed: [], cards: seen < 6 ? [seen, 6, 12] : [0, 6, seen]
  }));
  draw();
  assert.deepEqual(highlights(), [5, 20]);
  assert.equal(all(ink).length, 2);
  assert.ok(all('.notebook .highlight [data-action=note-row]').every(button => button.title.includes('Only card')));
  assert.equal(all('.notebook .ruled-out').length, 14);
  tap('.notebook [data-action=note-zoom][data-id="20"]');
  assert.ok($('#modal .detail-name.highlight .lead-circle'));
  assert.equal($('#modal .detail-name').textContent, 'Study');
  $('#modal').close();
  tap('[data-action=note-help]');
  assert.match($('.legend').textContent, /red circle/);
  document.documentElement.lang = 'zh-HK';
  tap('[data-action=note-help]');
  assert.match($('.legend').textContent, /紅圈/);
});

test('pencil highlights update instantly, survive redraws and clear on edits and contradictions', () => {
  const { players, room, draw, tap } = setup(3);
  players[0].hand = [0, 6, 12, 13, 14, 15];
  room.settings.autoMarks = false;
  draw();
  const mark = (card, seat) => tap('.notebook [data-id="' + card + '-' + seat + '"]');
  const highlighted = () => all('.notebook tr.highlight').map(row => Number(row.dataset.card));
  for (const seat of [0, 1]) mark(1, seat);
  assert.deepEqual(highlighted(), []);
  tap('.notebook [data-action=note-zoom][data-id="1"]');
  const selector = '#modal [data-id="1-2"]';
  const sameButton = $(selector);
  tap(selector);
  assert.equal($(selector), sameButton);
  assert.deepEqual(highlighted(), [1]);
  assert.ok($('#modal .detail-name.highlight .lead-circle'));
  assert.ok($('.notebook [data-card="1"] th .lead-circle'));
  tap(selector);
  assert.deepEqual(highlighted(), []);
  assert.equal($('#modal .detail-name.highlight'), null);
  assert.equal($('.lead-circle'), null);
  $('#modal').close();
  mark(1, 2); // ✓
  for (let card = 2; card < 5; card++) for (let n = 0; n < 3; n++) mark(card, 1);
  assert.deepEqual(highlighted(), [5]);
  assert.ok($('.notebook [data-card="5"] th .lead-circle'));
  assert.ok($('.notebook tr[data-card="1"].ruled-out'));
  draw();
  assert.deepEqual(highlighted(), [5]);
  for (const value of ['!', '']) {
    mark(4, 1);
    assert.equal($('.notebook [data-id="4-1"]').dataset.mark, value);
    assert.deepEqual(highlighted(), [], 'Pencil annotations are not proof of ownership');
  }
  for (const card of [4, 5]) for (const seat of [0, 1, 2]) mark(card, seat);
  assert.deepEqual(highlighted(), []);
  assert.equal($('.notebook .section small').textContent, 'Check marks');
  assert.equal($('.notebook .lead-circle'), null);
  mark(4, 1);
  assert.deepEqual(highlighted(), [5]);
  assert.equal($('.notebook .section small').textContent, '1 left');
  assert.ok($('.notebook tr[data-card="0"].ruled-out'));
});

test('seat guesses survive redraw, migrate old digits and give way to new evidence', () => {
  const { room, players, draw } = setup(6);
  players[0].hand = [0, 6, 12];
  room.settings.autoMarks = true;
  const notes = {
    game: room.gameId, seat: 0,
    marks: { '2-1': '?', '3-2': '!', '4-3': '3', '5-2': '×', '0-0': '!' },
    suspects: { '2-1': [5, 3, 2, 4, 2, 1, 0, 6], '3-2': [1], '5-2': [3], '0-0': [1, 4] }
  };
  save('notebook', notes);
  const cell = id => $(`.notebook td [data-action=mark][data-id="${id}"]`);
  for (let i = 0; i < 2; i++) {
    draw();
    assert.equal(cell('2-1').textContent, '? (1,2,3,4,5)');
    assert.equal(cell('3-2').textContent, '! (1)');
    assert.equal(cell('4-3').textContent, '? (3)');
    assert.equal(cell('5-2').textContent, '×');
    assert.equal(cell('0-0').textContent, '✓');
    assert.ok(cell('0-0').disabled);
    assert.match(cell('2-1').title, /Player 1 or Player 2 or Player 3 or Player 4 or Player 5/);
  }
  $('main').innerHTML = gameView(view(room, players[4], new Set([0, 1, 2, 3, 4, 5])));
  assert.equal($('.notebook .guess-numbers'), null);
  assert.deepEqual(all('.roster [data-seat]').map(li => li.dataset.seat), ['4', '5', '0', '1', '2', '3']);
  assert.deepEqual(all('.roster .seat-index').map(el => el.textContent), ['1', '2', '3', '4', '5']);
  draw();
  room.log = [{ type: 'ask', player: 0, cards: [2, 6, 12], by: 1, passed: [], seen: 2 }];
  draw();
  assert.equal(cell('2-1').textContent, '✓');
  assert.ok(cell('2-1').disabled);
  assert.equal(cell('2-1').querySelector('.guess-numbers'), null);
  assert.equal(cell('3-2').textContent, '! (1)');
  assert.deepEqual(read('notebook'), notes, 'automatic evidence never edits the private journal');
});

test('a manual name mark cycles independently of the cells, stays private and yields to a revealed card', () => {
  const { players, room, draw, tap } = setup(3);
  players[0].hand = [0, 6, 12, 13, 14, 15];
  players[1].hand = [1, 2, 3, 7, 8, 16];
  players[2].hand = [4, 9, 10, 17, 18, 19];
  room.solution = [5, 11, 20];
  draw();
  const row = '.notebook tr[data-card="2"]';
  const name = row + ' [data-action=note-row]';
  const cell = row + ' [data-action=mark][data-id="2-2"]';
  tap(cell);
  tap(name);
  assert.ok($(row + '.ruled-out'));
  assert.equal(read('notebook').names[2], 'strike');
  assert.ok(!$('#modal').open);
  tap(name);
  assert.ok($(row + '.highlight .lead-circle'));
  assert.equal($(row + '.ruled-out'), null);
  assert.equal(read('notebook').names[2], 'circle');
  draw();
  assert.ok($(row + '.highlight .lead-circle'));
  assert.equal($(cell).textContent, '×');
  $('main').innerHTML = gameView(view(room, players[2], new Set([0, 1, 2])));
  assert.equal($(row + '.highlight'), null, 'A second seat never inherits the first seat’s private circle');
  draw();
  tap(name);
  assert.equal($(row + '.highlight, ' + row + '.ruled-out'), null);
  assert.equal(read('notebook').names?.[2], undefined);
  assert.equal($(cell).textContent, '×');
  tap(name);
  tap(name);
  room.log = [{ type: 'ask', player: 0, cards: [2, 6, 12], by: 1, passed: [], seen: 2 }];
  draw();
  assert.ok($(row + '.ruled-out'));
  assert.equal($(row + ' .lead-circle'), null);
  assert.ok($(row + ' [data-id="2-1"][data-mark="✓"]:disabled'));
});

test('only the responder sees their previous recipients when reminders are enabled', () => {
  const { players, room, tap, draw } = setup(3);
  players[0].hand = [0, 1, 6, 12, 13, 14];
  players[1].name = '<First>';
  room.log = [1, 1, 2].map((player, i) => ({
    type: 'ask', by: 0, player, cards: [0, 7, 15], passed: [], seen: 0, round: 1, turnNumber: i + 1
  }));
  room.turn = 2;
  room.phase = 'show';
  room.pending = { by: 0, cards: [0, 7, 15], player: 2, passed: [] };
  draw();
  assert.equal($('.inquiry button.clue[data-action=show] .shown-all').textContent, 'Shown to <First>, Player 2');
  assert.equal($('.inquiry .shown-brief bdi').textContent, 'Player 2');
  assert.match($('.inquiry .shown-brief').textContent, /\+1/);
  assert.equal($('.inquiry .shown-brief').getAttribute('aria-label'), 'Shown to <First>, Player 2');
  assert.equal($('.inquiry first'), null);
  tap('.roster .local-seat [data-action=hand]');
  assert.equal($('.hand .hand-history').getAttribute('aria-label'), 'Shown to <First>, Player 2');
  assert.equal($('.hand first'), null);
  tap('.hand .clue[data-id="0"]');
  assert.equal(all('.card-history .participant').length, 2);
  assert.equal($('.card-history first'), null);
  $('#modal').close();
  room.settings.showHistory = false;
  draw();
  assert.ok($('.inquiry button.clue[data-action=show]'));
  assert.equal($('.inquiry .shown-all, .inquiry .shown-brief'), null);
  tap('.roster .local-seat [data-action=hand]');
  assert.equal($('.hand .hand-history'), null);
  tap('.hand .clue[data-id="0"]');
  assert.ok($('.inspect'));
  assert.equal($('.card-history'), null);
  $('#modal').close();
  tap('.shortcuts [data-action=log]');
  assert.ok($('.ledger .log'));
  assert.equal($('.ledger .revealed'), null);
  tap('.ledger [data-action=log]');
});


test('the room badges distinguish exact arrivals, short rolls, secret passages and blocked doors', () => {
  const { players, room, draw, tap } = setup(3);
  const start = STARTS[0];
  const paths = routes(start, Infinity, [STARTS[1], STARTS[2]]);
  const possible = [...paths].filter(([to]) => to < 9);
  const [nearest, steps] = possible[0];
  const [far, distant] = possible.at(-1);
  room.phase = 'turn';
  room.die = steps.length;
  draw();
  const label = n => $('.room-label[data-id="' + n + '"]');
  assert.equal(all('.route-tag').length, 9);
  assert.deepEqual(all('.quick-rooms button').map(b => Number(b.dataset.id)), possible.slice(0, 3).map(([to]) => to));
  assert.equal($('.quick-rooms button').dataset.range, 'near');
  tap('.quick-rooms button');
  assert.equal($('.room-label[aria-pressed=true]').dataset.id, String(nearest));
  assert.equal(players[0].pos, start);
  assert.equal($('.quick-rooms [aria-pressed=true]').dataset.id, String(nearest));
  assert.equal(label(nearest).dataset.range, 'near');
  assert.match(label(nearest).textContent, /✓/);
  assert.equal(label(far).dataset.range, 'far');
  const missing = distant.length - steps.length;
  assert.ok(label(far).getAttribute('aria-label').includes(missing + ' short'));
  tap('.room-label[data-id="' + far + '"]');
  assert.ok($('#path-info').textContent.includes(missing + ' short'));
  assert.match($('.partial-move').textContent, /Stop in corridor/);
  assert.equal($('.square[aria-pressed=true]').dataset.stop, 'Stop here');
  assert.equal($('.square[aria-pressed=true]').dataset.id, String(distant[room.die - 1]));
  tap('.room-label[data-id="' + nearest + '"]');
  assert.equal($('.partial-move'), null);
  assert.match($('.game [data-action=move]').textContent, /Enter/);
  assert.equal(players[0].pos, start);
  players[0].pos = 0;
  players[1].pos = [...routes(0, 1).keys()].find(pos => pos >= 9);
  draw();
  assert.equal(label(0).dataset.range, 'here');
  assert.equal(label(8).dataset.range, 'near');
  assert.match(label(8).textContent, /✓ 1 step/);
  assert.equal(label(4).dataset.range, 'blocked');
  assert.ok(label(4).disabled);
});

test('a private reply is ordered suspect, weapon, room even if dealt in reverse', () => {
  const { players, room, draw, state, tap } = setup(3);
  room.turn = 1;
  draw();
  tap('.shortcuts [data-action=notes]');
  assert.equal($('.notes .sheet-action'), null);
  players[0].hand = [18, 14, 8, 3, 1, 0];
  players[1].hand = [2, 6, 9, 12, 16, 19];
  players[2].hand = [4, 7, 10, 13, 15, 20];
  room.solution = [5, 11, 17];
  players[1].pos = 6;
  room.phase = 'suggest';
  act(room, players[1], { type: 'ask', cards: [3, 8, 18] }, new Set([0, 1, 2]));
  assert.deepEqual(state().choices, [3, 8, 18]);
  draw();
  assert.equal($('.game').dataset.view, 'notes');
  assert.match($('.notes .sheet-action').textContent, /Show a card/);
  tap('.sheet-action');
  assert.equal($('.game').dataset.view, 'board');
  const matches = all('.inquiry button.clue[data-action=show]:enabled');
  assert.deepEqual(matches.map(n => Number(n.dataset.id)), [3, 8, 18]);
  assert.ok(matches.every(card => card.querySelector('.illustration .art')));
  assert.equal(all('[data-action=show]').length, 3, 'No duplicate reply buttons outside the room');
  assert.deepEqual(players[0].hand, [18, 14, 8, 3, 1, 0]);
  assert.deepEqual(view(room, players[2], new Set([0, 1, 2])).choices, []);
  tap('.roster [data-action=hand]');
  assert.equal(all('#modal .pocket .clue').length, 6);
  $('#modal').close();
  assert.equal(room.phase, 'show');
  assert.deepEqual(state().choices, [3, 8, 18]);
  tap('.inquiry button.clue[data-action=show][data-id="8"]');
  assert.equal(room.phase, 'review');
  assert.equal(state().log.at(-1).seen, 8);
  assert.ok($('.inquiry .testimony .receipt-card[data-action=inspect][data-id="8"] .art'));
  assert.equal($('.inquiry .receipt-back'), null);
});

test('a question without a match shows every pass, then clears the scene after end turn', () => {
  const { room, players, draw, tap, state, move } = setup(6);
  room.solution = [1, 10, 19];
  const dealt = Array.from({ length: 21 }, (_, i) => i).filter(id => !room.solution.includes(id));
  players.forEach((p, i) => { p.hand = dealt.slice(i * 3, i * 3 + 3); });
  players[0].pos = 7;
  room.phase = 'suggest';
  draw();
  const invalid = () => assert.fail('Unconfirmed questions must stay private');
  gameClick(state(), { action: 'ask' }, invalid, draw);
  gameClick(state(), { action: 'choose', id: '8' }, invalid, draw);
  tap('[data-action=choose][data-id="1"]');
  gameClick(state(), { action: 'ask' }, invalid, draw);
  assert.equal($('.draft').dataset.step, '1');
  tap('[data-action=choose][data-id="10"]');
  assert.equal($('.draft .c2 .card-name').textContent, 'Hall');
  tap('[data-action=ask]');
  assert.equal(room.phase, 'review');
  assert.equal(all('.roster [data-response=passed]').length, 5);
  assert.equal(all('.roster [data-response=showed]').length, 0);
  assert.equal($('.inquiry .reply').textContent, 'Nobody could show a card.');
  assert.equal($('.inquiry .revealed'), null);
  assert.ok($('.room-art.wing-south'));
  tap('.view-board');
  // The app routes this action straight to the engine.
  const end = $('.finish-turn [data-action=end]');
  assert.equal(end.disabled, false);
  move(0, { type: end.dataset.action });
  draw();
  assert.equal($('.inquiry'), null);
  assert.equal($('.finish-turn'), null);
  assert.equal($('.roster .response-mark'), null);
  assert.equal(room.turn, 1);
});

test('the asker sees Iris’s portrait and the Hugo card as separate, inspectable evidence', () => {
  const { players, room, draw, move, tap } = setup(3);
  players[1].name = 'Iris';
  players[1].character = 4;
  players[0].hand = [0, 6, 7, 13, 16, 17];
  players[1].hand = [1, 3, 8, 9, 12, 19];
  players[2].hand = [2, 4, 10, 15, 18, 20];
  room.solution = [5, 11, 14];
  players[0].pos = 2;
  room.phase = 'suggest';
  move(0, { type: 'ask', cards: [1, 11, 14] });
  move(1, { type: 'show', card: 1 });
  draw();
  assert.equal($('.reconstruction h2').textContent, 'Conservatory');
  assert.equal($('.inquiry .evidence-14 .card-name').innerHTML, 'Conservatory');
  assert.equal($('.receipt .reply').textContent, 'Iris showed you Hugo.');
  assert.ok($('.receipt .receipt-player.p4 .art-people'));
  assert.ok($('.receipt button.evidence-1[data-id="1"] .art-people'));
  assert.equal($('.receipt-card').textContent.trim(), 'Hugo');
  assert.equal($('.testimony strong'), null);
  assert.doesNotMatch($('.panel').textContent, /Hugo/);
  tap('.receipt-card');
  assert.equal($('#modal .inspect .card-name').textContent, 'Hugo');
  assert.match($('#modal .card-history').textContent, /Iris/);
});
