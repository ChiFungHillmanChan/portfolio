import test from 'node:test';
import assert from 'node:assert/strict';
import { STARTS, TILES, mapFor, routeTo, routes } from '../../../portfolio/public/games/cluedo/map.js';
import { act, addPlayer, canAccuse, createRoom, roomCode, transferHost, view } from './game.mjs';
import worker, { TrainRoom } from './worker.mjs';

function lobby(size = 3, code = roomCode(), settings) {
  const room = createRoom(code, size, settings);
  const players = Array.from({ length: size }, (_, i) => addPlayer(room, 'Player ' + i));
  const online = new Set(players.map(p => p.id));
  const move = (id, type, data) => act(room, players[id], { type, ...data }, online);
  const state = id => view(room, players[id], online);
  return { room, players, online, move, state };
}

const entrance = room => TILES.find(tile => routes(tile, 1).has(room));

function corridorStep({ scene, players, turn }) {
  const from = players.find(p => p.id === turn).pos;
  const occupied = players.filter(p => p.id !== turn).map(p => p.pos);
  const to = [...mapFor(scene).routes(from, 1, occupied).keys()].find(tile => tile >= 9);
  assert.ok(Number.isInteger(to), 'A neighbouring corridor square must be open');
  return to;
}

function fixture(soloLevel) {
  const game = soloLevel ? lobby(3, '', { difficulty: soloLevel, autoMarks: false }) : lobby();
  if (soloLevel) {
    for (const p of game.players.slice(1)) {
      p.bot = true;
      delete p.token;
      game.online.delete(p.id);
    }
  }
  game.move(0, 'start');
  // Pin the cast and opener for scripted turns. Real draws are tested separately.
  game.room.first = game.room.turn = 0;
  game.players.forEach(p => Object.assign(p, { character: p.id, pos: STARTS[p.id] }));
  game.room.solution = [5, 11, 20];
  game.players[0].hand = [0, 6, 12, 13, 14, 15];
  game.players[1].hand = [1, 7, 16, 17, 2, 3];
  game.players[2].hand = [4, 8, 9, 10, 18, 19];
  return game;
}

test('lobby validates size, unique names, online seats and host authority', () => {
  for (const size of [2, 7, 4.5, '4', null]) assert.throws(() => createRoom('ABCDEF', size), { reason: 'invalid' });
  const { room, players, online, move } = lobby();
  assert.throws(() => addPlayer(room, 'Overflow'), { reason: 'full' });
  assert.throws(() => move(0, 'remove', { id: 1 }), { reason: 'offline' });
  assert.throws(() => move(1, 'start'), { reason: 'host' });
  online.delete(0);
  transferHost(room, online);
  assert.equal(room.host, 1);
  assert.throws(() => move(1, 'start'), { reason: 'waiting' });
  move(1, 'remove', { id: 0 });
  assert.throws(() => move(1, 'start'), { reason: 'waiting' });
  for (const name of [' ', 'x'.repeat(21), 'bad\nname', 3]) {
    assert.throws(() => addPlayer(room, name), { reason: 'invalid' });
  }
  assert.throws(() => addPlayer(room, ' PLAYER 2 '), { reason: 'duplicate' });
  const replacement = addPlayer(room, '小明');
  assert.equal(replacement.id, 0);
  assert.notEqual(replacement.token, players[0].token);
  online.add(0);
  move(1, 'start');
  assert.equal(room.turn, room.first);
  assert.ok(room.players.some(p => p.id === room.first));
  assert.throws(() => move(1, 'leave'), { reason: 'started' });
  assert.throws(() => addPlayer(room, 'Late'), { reason: 'started' });
});

for (const size of [3, 4, 5, 6]) {
  test(size + ' seats get distinct private hands and one hidden card per category', () => {
    const { room, players, move, state } = lobby(size);
    move(0, 'start');
    assert.equal(room.phase, 'roll');
    assert.equal(room.die, null);
    assert.equal(room.dice, null);
    assert.equal(new Set(players.map(p => p.character)).size, size);
    assert.deepEqual(state(0).players.map(p => p.pos), players.map(p => STARTS[p.character]));
    assert.ok(players.some(p => p.id === room.first));
    assert.equal(room.first, room.turn);
    assert.equal(new Set(STARTS).size, 6);
    assert.equal(room.turnNumber, 1);
    assert.equal(state(0).round, 1);
    const [who, tool, place] = room.solution;
    assert.ok(who >= 0 && who < 6 && tool >= 6 && tool < 12 && place >= 12 && place <= 20);
    const cards = [...room.solution, ...players.flatMap(p => p.hand)].sort((a, b) => a - b);
    assert.deepEqual(cards, Array.from({ length: 21 }, (_, i) => i));
    for (const p of players) {
      const mine = state(p.id);
      assert.equal(mine.first, room.turn);
      assert.deepEqual(mine.players.map(p => p.character), players.map(p => p.character));
      assert.equal(mine.solution, null);
      assert.deepEqual(mine.hand, p.hand);
      assert.ok(Math.abs(mine.hand.length - 18 / size) < 1);
      assert.ok(mine.players.every(other => !('token' in other || 'hand' in other)));
      assert.equal(JSON.stringify(mine).includes(p.token), false);
    }
  });
}

test('characters are drawn on entry and kept through the deal, independent of the first turn', t => {
  let draw = 1;
  t.mock.method(crypto, 'getRandomValues', values => values.fill(draw));
  const { room, players, move, state } = lobby(3);
  const tokens = players.map(p => p.token);
  const drawn = players.map(p => p.character);
  assert.deepEqual(drawn, [1, 2, 3]);
  move(0, 'start', { first: 0, cast: [0, 1, 2] });
  assert.equal(room.first, 1);
  const cast = players.map(p => p.character);
  assert.deepEqual(cast, drawn);
  const summoned = players.find(p => p.character !== p.id && p.id !== room.first);
  players[1].pos = 0;
  move(1, 'roll');
  move(1, 'move', { to: 8 });
  move(1, 'ask', { cards: [summoned.character, 6, 20] });
  assert.equal(summoned.pos, 8);
  const pending = room.pending;
  if (pending) move(pending.by, 'show', { card: state(pending.by).choices[0] });
  assert.equal(room.log.at(-1).summoned, summoned.id);
  move(1, 'solve', { cards: room.solution });
  assert.equal(room.host, 0);
  assert.deepEqual(players.map(p => p.token), tokens);
  assert.deepEqual(players.map(p => p.id), [0, 1, 2]);
  draw = 2;
  const fresh = lobby(3);
  fresh.move(0, 'start');
  assert.equal(fresh.room.first, 2);
  assert.notDeepEqual(fresh.players.map(p => p.character), cast);
  assert.ok(fresh.players.every(p => !tokens.includes(p.token)));
});

test('the host chooses Normal and both aids before the deal, and every client shares them', () => {
  for (const bad of [null, [], { difficulty: 'easy' }, { difficulty: 'hard' }, { enabled: true },
    { autoMarks: 1 }, { showHistory: 'false' }]) {
    assert.throws(() => createRoom('ABCDEF', 3, bad), { reason: 'invalid' });
  }
  const { room, move, state } = lobby();
  assert.deepEqual(room.settings, { difficulty: 'normal', autoMarks: true, showHistory: true });
  assert.throws(() => move(1, 'configure', { settings: { autoMarks: false } }), { reason: 'host' });
  assert.throws(() => move(0, 'configure', { settings: { difficulty: 'hard' } }), { reason: 'invalid' });
  move(0, 'configure', { settings: { autoMarks: false } });
  move(0, 'configure', { settings: { showHistory: false } });
  assert.deepEqual(state(1).settings, { difficulty: 'normal', autoMarks: false, showHistory: false });
  move(0, 'start', { settings: { autoMarks: true } });
  assert.throws(() => move(0, 'configure', { settings: { autoMarks: true } }), { reason: 'started' });
  assert.deepEqual(state(2).settings, { difficulty: 'normal', autoMarks: false, showHistory: false });
});

test('open seats and random characters are exclusive, including a simultaneous claim and a bot trade', () => {
  const room = createRoom('ABCDEF', 4);
  const first = addPlayer(room, 'A');
  const other = addPlayer(room, 'B');
  const online = new Set([first.id, other.id]);
  const choose = (p, type, to) => act(room, p, { type, to }, online);
  const before = first.character;
  choose(first, 'character', 'random');
  assert.notEqual(first.character, before);
  assert.notEqual(first.character, other.character);
  choose(first, 'character', before);
  assert.throws(() => choose(other, 'character', before), { reason: 'taken' });
  choose(first, 'seat', 3);
  assert.throws(() => choose(other, 'seat', 3), { reason: 'taken' });
  for (const n of [4, -1, null, '0', 2.5]) assert.throws(() => choose(first, 'seat', n), { reason: 'invalid' });
  const bot = addPlayer(room, 'C', true);
  assert.equal(bot.chair, 0);
  choose(other, 'seat', 'random');
  assert.notEqual(other.chair, 1);
  const former = bot.character;
  choose(first, 'character', former);
  assert.equal(first.character, former);
  assert.equal(bot.character, before);
  assert.equal(bot.pos, STARTS[before]);
  choose(first, 'seat', bot.chair);
  assert.equal(bot.chair, 3);
  assert.equal(room.host, first.id);
  const last = addPlayer(room, 'D');
  online.add(last.id);
  assert.deepEqual(room.players.map(p => p.chair), [0, 1, 2, 3]);
  assert.equal(new Set(room.players.map(p => p.character)).size, 4);
  const cast = room.players.map(p => p.character);
  act(room, first, { type: 'start' }, online);
  assert.deepEqual(room.players.map(p => p.character), cast);
  assert.throws(() => choose(first, 'seat', 'random'), { reason: 'started' });
  assert.throws(() => choose(other, 'character', 'random'), { reason: 'started' });
});

test('only both participants can approve a trade, and turn order follows the new seat numbers', () => {
  const { room, players, move, state } = lobby(6);
  const tokens = players.map(p => p.token);
  const [a, b] = players.map(p => p.character);
  assert.throws(() => move(0, 'character', { to: 'random' }), { reason: 'taken' });
  assert.throws(() => move(0, 'seat', { to: 1, accept: 1 }), { reason: 'taken' });
  move(0, 'character', { to: b, ask: 1 });
  assert.equal(state(0).players[0].offer.give, a);
  assert.equal(state(1).players[0].offer.want, b);
  assert.ok(!state(2).players.some(p => p.offer));
  assert.throws(() => move(2, 'decline', { from: 0 }), { reason: 'taken' });
  assert.throws(() => move(2, 'character', { to: a, accept: 0 }), { reason: 'taken' });
  move(1, 'decline', { from: 0 });
  assert.throws(() => move(1, 'character', { to: a, accept: 0 }), { reason: 'taken' });
  move(0, 'character', { to: b, ask: 1 });
  move(1, 'character', { to: a, accept: 0 });
  assert.deepEqual(players.slice(0, 2).map(p => p.character), [b, a]);
  move(0, 'seat', { to: 1, ask: 1 });
  move(1, 'seat', { to: 0, accept: 0 });
  assert.deepEqual(room.players.map(p => p.id), [1, 0, 2, 3, 4, 5]);
  assert.deepEqual(players.map(p => p.token), tokens);
  assert.equal(room.host, 0);
  move(4, 'seat', { to: 3, ask: 3 });
  move(0, 'start');
  assert.ok(!room.players.some(p => p.offer));
  assert.equal(players[1].pos, STARTS[a]);
  room.first = room.turn = 1;
  move(1, 'roll');
  move(1, 'move', { to: routes(players[1].pos, 1).keys().next().value });
  move(1, 'end');
  assert.equal(room.turn, 0);
});

test('a suggestion requires a new room, and stopping early on a corridor is still legal', () => {
  const { players, move, state } = fixture();
  players[0].pos = 3;
  move(0, 'roll');
  assert.throws(() => move(0, 'move', { to: 3 }), { reason: 'range' });
  assert.throws(() => move(0, 'ask', { cards: [5, 9, 15] }), { reason: 'turn' });
  assert.throws(() => move(0, 'end'), { reason: 'turn' });
  move(0, 'move', { to: entrance(3) });
  assert.ok(state(0).die >= 2);
  assert.equal(state(0).move.path.length, 1);
  assert.throws(() => move(0, 'ask', { cards: [5, 9, 15] }), { reason: 'turn' });
});

test('only the current player rolls once and everyone sees the same dice until the next turn', () => {
  const { move, state, players } = fixture();
  players[0].pos = entrance(4);
  const cards = [1, 7, 16];
  assert.throws(() => move(0, 'ask', { cards }), { reason: 'turn' });
  assert.throws(() => move(0, 'move', { to: 4 }), { reason: 'turn' });
  assert.throws(() => move(1, 'roll'), { reason: 'turn' });
  move(0, 'roll', { die: 100, dice: [50, 50] });
  const { dice, die } = state(0);
  assert.equal(dice.length, 2);
  assert.ok(dice.every(n => Number.isInteger(n) && n >= 1 && n <= 6));
  assert.equal(die, dice[0] + dice[1]);
  assert.deepEqual(state(1).dice, dice);
  assert.equal(state(1).die, die);
  assert.equal(state(1).phase, 'turn');
  assert.throws(() => move(0, 'roll'), { reason: 'turn' });
  assert.throws(() => move(0, 'ask', { cards }), { reason: 'turn' });
  move(0, 'move', { to: 4 });
  assert.deepEqual(state(2).move, { player: 0, from: entrance(4), to: 4, path: [4] });
  move(0, 'ask', { cards });
  assert.deepEqual(state(2).pending.dice, dice);
  assert.equal(state(2).pending.die, die);
  assert.equal(state(2).die, die);
  move(1, 'show', { card: 1 });
  assert.equal(state(2).log[0].die, die);
  assert.equal(state(2).die, die);
  move(0, 'end');
  assert.equal(state(0).phase, 'roll');
  assert.equal(state(0).turnNumber, 2);
  assert.equal(state(0).die, null);
  assert.equal(state(0).dice, null);
  assert.equal(state(0).move, null);
  assert.equal(players[1].pos, 4);
});

test('only the first matching player can show a card and only the pair can see it', () => {
  const { room, move, state } = fixture();
  const cards = [1, 7, 18];
  room.players[0].pos = entrance(6);
  move(0, 'roll');
  move(0, 'move', { to: 6 });
  assert.throws(() => move(1, 'ask', { cards }), { reason: 'turn' });
  for (const bad of [[1, 7, 19], [6, 1, 12], [1, 2, 18], [1, 7, 21], [1, 7], [1, '7', 18], null]) {
    assert.throws(() => move(0, 'ask', { cards: bad }), { reason: 'invalid' });
  }
  assert.equal(room.players[1].pos, STARTS[1]);
  move(0, 'ask', { cards });
  assert.equal(room.phase, 'show');
  assert.equal(room.pending.by, 1);
  assert.equal(room.pending.summoned, 1);
  assert.equal(room.pending.from, STARTS[1]);
  assert.equal(state(2).players[1].pos, 6);
  assert.deepEqual(state(1).choices, [1, 7]);
  assert.deepEqual(state(0).choices, []);
  assert.deepEqual(state(2).choices, []);
  assert.throws(() => move(2, 'show', { card: 18 }), { reason: 'turn' });
  assert.throws(() => move(1, 'show', { card: 17 }), { reason: 'invalid' });
  assert.throws(() => move(0, 'solve', { cards }), { reason: 'turn' });
  assert.throws(() => move(0, 'skip-suggestion'), { reason: 'turn' });
  assert.throws(() => move(0, 'skip'), { reason: 'offline' });
  move(1, 'show', { card: 7 });
  assert.equal(state(0).log.at(-1).seen, 7);
  assert.equal(state(1).log.at(-1).seen, 7);
  assert.deepEqual(state(2).log.at(-1), {
    type: 'ask', player: 0, cards, by: 1, dice: room.dice, die: room.die, summoned: 1, from: STARTS[1],
    passed: [], round: 1, turnNumber: 1,
  });
  assert.throws(() => move(0, 'ask', { cards }), { reason: 'turn' });
  move(0, 'end');
  assert.equal(room.turn, 1);
});

test('only offline players can be skipped or have the server answer for them', () => {
  const { room, online, move, state } = fixture();
  assert.throws(() => move(1, 'skip'), { reason: 'offline' });
  online.delete(1);
  room.players[0].pos = entrance(6);
  move(0, 'roll');
  move(0, 'move', { to: 6 });
  move(0, 'ask', { cards: [1, 11, 18] });
  move(2, 'skip');
  assert.equal(state(0).log.at(-1).seen, 1);
  assert.equal(state(2).log.at(-1).seen, undefined);
  move(0, 'end');
  move(2, 'skip');
  assert.equal(room.turn, 2);
  assert.equal(room.phase, 'roll');
  assert.equal(room.turnNumber, 3);
  assert.deepEqual(room.log.at(-1), { type: 'skip', player: 1, round: 1, turnNumber: 2 });
});

test('passes stop before the first responder and a full rotation starts the next round', () => {
  const { players, move, state } = fixture();
  players[0].pos = entrance(6);
  move(0, 'roll');
  move(0, 'move', { to: 6 });
  move(0, 'ask', { cards: [5, 11, 18] });
  assert.deepEqual(state(1).pending.passed, [1]);
  move(2, 'show', { card: 18 });
  assert.deepEqual(state(1).log.at(-1).passed, [1]);
  move(0, 'end');
  for (const id of [1, 2]) {
    players[id].pos = entrance(8);
    move(id, 'roll');
    move(id, 'move', { to: 8 });
    move(id, 'ask', { cards: [5, 11, 20] });
    assert.deepEqual(state(0).log.at(-1).passed, id === 1 ? [2, 0] : [0, 1]);
    move(id, 'end');
  }
  assert.equal(state(0).round, 2);
  move(0, 'roll');
  move(0, 'move', { to: corridorStep(state(0)) });
  move(0, 'solve', { cards: [5, 11, 20] });
  assert.deepEqual(state(2).log.map(e => [e.type, e.round, e.turnNumber]), [
    ['move', 1, 1], ['ask', 1, 1], ['move', 1, 2], ['ask', 1, 2],
    ['move', 1, 3], ['ask', 1, 3], ['move', 2, 4], ['solve', 2, 4],
  ]);
});

test('the original first seat anchors rounds after elimination and host migration', () => {
  const { room, players, online, move, state } = lobby(4);
  room.host = 2;
  move(2, 'start');
  room.first = room.turn = 2;
  const wrong = [...room.solution];
  wrong[0] = (wrong[0] + 1) % 6;
  move(2, 'roll');
  move(2, 'move', { to: corridorStep(state(2)) });
  move(2, 'solve', { cards: wrong });
  online.delete(2);
  transferHost(room, online);
  assert.equal(room.host, 0);
  for (const id of [3, 0, 1]) {
    assert.equal(room.round, 1);
    assert.equal(room.turn, id);
    players[id].pos = entrance(0);
    move(id, 'roll');
    move(id, 'move', { to: 0 });
    move(id, 'end');
  }
  assert.equal(state(0).round, 2);
  assert.equal(room.turn, 3);
  assert.equal(room.turnNumber, 5);
});

test('long games retain complete rounds when the history fills up', () => {
  const { room, players, online, move } = fixture();
  online.delete(1);
  online.delete(2);
  for (let i = 0; i < 86; i++) {
    players[0].pos = entrance(8);
    move(0, 'roll');
    move(0, 'move', { to: 8 });
    move(0, 'end');
    move(0, 'skip');
    move(0, 'skip');
  }
  assert.equal(room.log.length, 255);
  assert.deepEqual(room.log.slice(0, 3).map(e => [e.round, e.player]), [[2, 0], [2, 1], [2, 2]]);
  assert.equal(room.log.at(-1).round, 86);
});

test('all starts reach every room, moves obey the roll and cannot cross occupied squares', () => {
  for (const start of STARTS) {
    const destinations = routes(start, Infinity);
    for (let goal = 0; goal < 9; goal++) {
      const path = destinations.get(goal);
      assert.equal(path.at(-1), goal);
      assert.ok(path.slice(0, -1).every(pos => pos >= 9));
    }
  }
  const { room, move, players, state } = fixture();
  const path = routeTo(STARTS[0], 7, STARTS.slice(1, 3));
  move(0, 'roll');
  room.dice = [1, 1];
  room.die = 2;
  assert.throws(() => move(1, 'move', { to: path[0] }), { reason: 'turn' });
  for (const to of [STARTS[0], path[2], String(path[0]), 0, -1, 99.5, null]) {
    assert.throws(() => move(0, 'move', { to, die: 100 }), { reason: 'range' });
  }
  players[1].pos = path[0];
  assert.throws(() => move(0, 'move', { to: path[0] }), { reason: 'range' });
  players[1].pos = STARTS[1];
  move(0, 'move', { to: path[1], path: [999] });
  assert.deepEqual(state(1).move, { player: 0, from: STARTS[0], to: path[1], path: path.slice(0, 2) });
  assert.deepEqual(state(1).log[0], {
    type: 'move', player: 0, from: STARTS[0], to: path[1], die: 2, dice: [1, 1], round: 1, turnNumber: 1,
  });
  assert.equal(state(1).phase, 'review');
  assert.throws(() => move(0, 'move', { to: path[2] }), { reason: 'turn' });
  assert.throws(() => move(0, 'ask', { cards: [0, 6, 12] }), { reason: 'turn' });
  move(0, 'end');
  assert.equal(room.turn, 1);
});

test('a trapped player can pass without suggesting or faking a move', () => {
  const { players, move, state } = fixture();
  const from = TILES.find(tile => routes(tile, 1).size === 1);
  const [block] = routes(from, 1).keys();
  players[0].pos = from;
  players[1].pos = block;
  move(0, 'roll');
  assert.throws(() => move(0, 'solve', { cards: [5, 11, 20] }), { reason: 'turn' });
  assert.throws(() => move(0, 'move', { to: block }), { reason: 'range' });
  assert.throws(() => move(0, 'move', { to: from }), { reason: 'range' });
  move(0, 'end');
  assert.equal(state(0).turn, 1);
  assert.equal(state(0).log.at(-1).type, 'blocked');
  assert.equal(state(0).move, null);
});

const cornerLinks = [[0, 8], [2, 6], [6, 2], [8, 0]];

test('every corner passage needs a roll and records the dice before a suggestion', () => {
  for (const [from, to] of cornerLinks) {
    const { players, move, state } = fixture();
    players[0].pos = from;
    players[1].pos = to;
    assert.throws(() => move(1, 'passage', { to: from }), { reason: 'turn' });
    assert.throws(() => move(0, 'move', { to }), { reason: 'turn' });
    assert.throws(() => move(0, 'passage', { to }), { reason: 'turn' });
    assert.equal(state(0).phase, 'roll');
    assert.equal(state(0).move, null);
    assert.deepEqual(state(0).log, []);
    move(0, 'roll');
    const { die, dice } = state(0);
    assert.equal(die, dice[0] + dice[1]);
    for (const wrong of [0, 1, 2, 3, 4, 5, 6, 7, 8, STARTS[0], null, undefined, String(to)]) {
      if (wrong !== to) assert.throws(() => move(0, 'passage', { to: wrong }), { reason: 'turn' });
    }
    move(0, 'move', { to });
    const s = state(2);
    assert.equal(s.phase, 'suggest');
    assert.equal(s.die, die);
    assert.deepEqual(s.dice, dice);
    assert.equal(s.players[0].pos, to);
    assert.deepEqual(s.move, { player: 0, from, to, path: [to], passage: true });
    assert.deepEqual(s.log, [{
      type: 'move', player: 0, from, to, die, dice, passage: true, round: 1, turnNumber: 1,
    }]);
    assert.throws(() => move(0, 'passage', { to: from }), { reason: 'turn' });
    assert.throws(() => move(0, 'roll'), { reason: 'turn' });
    assert.throws(() => move(0, 'ask', { cards: [5, 11, from + 12] }), { reason: 'invalid' });
    move(0, 'ask', { cards: [5, 11, to + 12] });
    assert.equal((state(1).pending || state(1).log.at(-1)).cards[2], to + 12);
  }
});

test('noncorner rooms and every corridor tile forbid a passage, even with a forged origin', () => {
  const { players, move, state } = fixture();
  move(0, 'roll');
  for (const from of [1, 3, 4, 5, 7, ...TILES]) {
    players[0].pos = from;
    assert.throws(() => move(0, 'passage', { from: 0, to: 8 }), { reason: 'turn' });
    if (!routes(from, state(0).die).has(8)) {
      assert.throws(() => move(0, 'move', { from: 0, to: 8, passage: true }), { reason: 'range' });
    }
    assert.equal(players[0].pos, from);
  }
  assert.deepEqual(state(0).log, []);
  assert.equal(state(0).phase, 'turn');
});

test('walking from the ballroom to the billiard room uses the corridor, not a passage', () => {
  const { room, players, move, state } = fixture();
  players[0].pos = 1;
  move(0, 'roll');
  room.dice = [3, 3];
  room.die = 6;
  move(0, 'move', { to: 4 });
  const s = state(1);
  assert.deepEqual(s.move, { player: 0, from: 1, to: 4, path: [215, 239, 240, 241, 242, 4] });
  assert.equal(s.log.at(-1).passage, undefined);
  assert.equal(s.phase, 'suggest');
});

test('rooms accept multiple players, both secret passages work after a roll and suggesting is optional', () => {
  for (const [from, to] of cornerLinks) {
    const { players, move, state } = fixture();
    players[0].pos = from;
    players[1].pos = to;
    move(0, 'roll');
    assert.throws(() => move(0, 'passage', { to }), { reason: 'turn' });
    move(0, 'move', { to });
    assert.equal(players[0].pos, to);
    assert.deepEqual(state(1).move.path, [to]);
    assert.equal(state(1).move.passage, true);
    assert.equal(state(1).log[0].passage, true);
    assert.deepEqual(state(1).log[0].dice, state(0).dice);
    assert.equal(state(1).phase, 'suggest');
    assert.throws(() => move(0, 'move', { to: from }), { reason: 'turn' });
    move(0, 'end');
    assert.equal(state(0).turn, 1);
  }
});

test('accusations require rolling, moving and reaching review on the current turn', () => {
  for (const route of ['corridor', 'ask', 'skip-suggestion']) {
    const { room, players, move, state } = fixture();
    players[0].pos = 0;
    const cards = [5, 11, 20];
    const tooSoon = () => {
      const before = structuredClone(room);
      assert.equal(canAccuse(state(0), 0), false);
      assert.throws(() => move(0, 'solve', {
        cards, phase: 'review', die: 6, dice: [3, 3], move: { player: 0, from: 0, to: 8, path: [8] },
      }), { reason: 'turn' });
      assert.deepEqual(room, before);
    };
    tooSoon();
    assert.throws(() => move(0, 'skip-suggestion'), { reason: 'turn' });
    move(0, 'roll');
    tooSoon();
    assert.throws(() => move(0, 'skip-suggestion'), { reason: 'turn' });
    move(0, 'move', { to: route === 'corridor' ? entrance(0) : 8 });
    if (route !== 'corridor') {
      assert.equal(room.phase, 'suggest');
      tooSoon();
      assert.throws(() => move(1, 'skip-suggestion'), { reason: 'turn' });
      if (route === 'ask') {
        move(0, 'ask', { cards });
        assert.equal(state(0).log.at(-1).by, null);
        assert.equal(state(0).log.at(-1).summoned, null);
      } else {
        move(0, 'skip-suggestion');
        assert.equal(room.pending, null);
        assert.deepEqual(room.log.map(entry => entry.type), ['move']);
        assert.throws(() => move(0, 'ask', { cards }), { reason: 'turn' });
      }
    }
    assert.equal(room.phase, 'review');
    assert.equal(canAccuse(state(0), 0), true);
    assert.equal(canAccuse(state(1), 1), false);
    assert.throws(() => move(0, 'skip-suggestion'), { reason: 'turn' });
    assert.throws(() => move(1, 'solve', { cards }), { reason: 'turn' });
    assert.throws(() => move(0, 'solve', { cards: [5, 20, 11] }), { reason: 'invalid' });
    move(0, 'solve', { cards });
    assert.equal(state(0).winner, 0);
    assert.equal(state(1).winReason, 'solved');
    assert.deepEqual(state(2).solution, cards);
  }
});

test('an incomplete or stale review cannot substitute for a roll and a real move', () => {
  const { room, move, state } = fixture();
  move(0, 'roll');
  move(0, 'move', { to: corridorStep(room) });
  const { die, dice, move: path } = room;
  for (const missing of [
    { die: 0 }, { dice: null }, { dice: [die] }, { move: null },
    { move: { ...path, player: 1 } }, { move: { ...path, path: [] } }, { move: { ...path, to: path.from } },
  ]) {
    Object.assign(room, { die, dice, move: path }, missing);
    assert.equal(canAccuse(state(0), 0), false);
    assert.throws(() => move(0, 'solve', { cards: room.solution }), { reason: 'turn' });
    assert.equal(room.phase, 'review');
    assert.equal(room.log.length, 1);
  }
});

test('eliminated players still answer, the last survivor wins and a rematch needs a fresh room', () => {
  const { room, players, move, state } = fixture();
  const oldGame = room.gameId;
  const cards = [0, 6, 12];
  move(0, 'roll');
  move(0, 'move', { to: corridorStep(state(0)) });
  move(0, 'solve', { cards });
  assert.equal(players[0].out, true);
  assert.deepEqual(state(0).solution, room.solution);
  assert.equal(state(1).solution, null);
  assert.equal(state(2).solution, null);
  assert.equal(room.turn, 1);
  assert.throws(() => move(0, 'solve', { cards: room.solution }), { reason: 'turn' });
  assert.throws(() => move(0, 'roll'), { reason: 'turn' });
  players[1].pos = entrance(0);
  move(1, 'roll');
  assert.throws(() => move(0, 'move', { to: 0 }), { reason: 'turn' });
  move(1, 'move', { to: 0 });
  assert.throws(() => move(0, 'ask', { cards }), { reason: 'turn' });
  assert.throws(() => move(0, 'skip-suggestion'), { reason: 'turn' });
  move(1, 'ask', { cards });
  assert.equal(state(0).pending.by, 0);
  move(0, 'show', { card: 6 });
  move(1, 'solve', { cards });
  assert.equal(room.phase, 'finished');
  assert.equal(room.winner, 2);
  assert.equal(room.winReason, 'last');
  for (const p of players) assert.deepEqual(state(p.id).solution, room.solution);
  assert.throws(() => move(2, 'lobby'), { reason: 'expired' });
  assert.throws(() => move(0, 'lobby'), { reason: 'expired' });
  assert.throws(() => move(0, 'start'), { reason: 'expired' });
  const fresh = lobby();
  assert.deepEqual(fresh.room.log, []);
  assert.equal(fresh.room.solution, null);
  assert.ok(fresh.players.every(p => !p.out && p.hand.length === 0 && p.pos === STARTS[p.character]));
  fresh.move(0, 'start');
  assert.notEqual(fresh.room.gameId, oldGame);
});

test('computer players have unique names, cannot host and leave with the last human', () => {
  const room = createRoom('ABCDEF', 4);
  const host = addPlayer(room, 'iris');
  const online = new Set([host.id]);
  act(room, host, { type: 'bot' }, online);
  const bot = room.players[1];
  assert.ok(bot.bot && bot.name !== 'Iris' && !bot.token);
  const guest = addPlayer(room, 'Guest');
  online.add(guest.id);
  assert.throws(() => act(room, guest, { type: 'bot' }, online), { reason: 'host' });
  act(room, host, { type: 'remove', id: bot.id }, online);
  assert.deepEqual(room.players, [host, guest]);
  act(room, host, { type: 'bot' }, online);
  act(room, host, { type: 'bot' }, online);
  assert.equal(new Set(room.players.map(p => p.name)).size, 4);
  assert.throws(() => act(room, host, { type: 'bot' }, online), { reason: 'full' });
  act(room, host, { type: 'leave' }, online);
  assert.equal(room.host, guest.id);
  act(room, guest, { type: 'leave' }, online);
  assert.deepEqual(room.players, []);
});

test('a bot can show a private clue but cannot treat another player’s unanswered guess as proof', () => {
  const { room, players, online, move, state } = fixture();
  players[1].bot = true;
  delete players[1].token;
  online.delete(1);
  assert.throws(() => move(0, 'advance'), { reason: 'turn' });
  assert.throws(() => move(0, 'bot'), { reason: 'started' });
  players[0].pos = entrance(6);
  move(0, 'roll');
  move(0, 'move', { to: 6 });
  move(0, 'ask', { cards: [1, 7, 18] });
  assert.throws(() => move(0, 'skip'), { reason: 'offline' });
  assert.throws(() => move(2, 'advance'), { reason: 'host' });
  move(0, 'advance');
  assert.equal(room.phase, 'review');
  assert.equal(state(0).log.at(-1).seen, 1);
  assert.equal(state(2).log.at(-1).seen, undefined);
  move(0, 'end');
  assert.throws(() => move(0, 'skip'), { reason: 'offline' });
  room.log.push({ type: 'ask', player: 2, cards: [5, 11, 20], by: null });
  move(0, 'advance');
  assert.equal(room.phase, 'turn');
  move(0, 'advance');
  assert.equal(room.phase, 'suggest');
  move(0, 'advance');
  const guess = room.pending || room.log.at(-1);
  assert.ok(guess.cards.every(card => !players[1].hand.includes(card)));
});

test('a bot can summon the player obstructing its only remaining room', () => {
  const { room, players, move, online } = fixture();
  room.turn = 1;
  players[1].bot = true;
  online.delete(1);
  players[1].pos = entrance(4);
  const door = routeTo(players[1].pos, 0, []).at(-2);
  players[0].pos = door;
  assert.deepEqual(routeTo(players[1].pos, 0, [door]), []);
  room.solution[2] = 12;
  players[0].hand[players[0].hand.indexOf(12)] = 20;
  for (const owner of [players[0], players[2]]) {
    for (const card of owner.hand.filter(n => n >= 12)) {
      room.log.push({ type: 'ask', player: 1, by: owner.id, seen: card, cards: [5, 11, card] });
    }
  }
  move(0, 'advance');
  move(0, 'advance');
  assert.equal(room.phase, 'suggest');
  move(0, 'advance');
  assert.equal(room.pending.summoned, 0);
  assert.equal(players[0].pos, 4);
});

test('Easy can show a different clue, while Normal and Hard remember the same questioner', t => {
  t.mock.method(crypto, 'getRandomValues', values => values.fill(1));
  for (const level of ['easy', 'normal', 'hard']) {
    const { room, players, move } = fixture(level);
    room.log.push({ type: 'ask', player: 0, by: 1, seen: 1, cards: [1, 7, 18] });
    players[0].pos = entrance(6);
    move(0, 'roll');
    move(0, 'move', { to: 6 });
    move(0, 'ask', { cards: [1, 7, 18] });
    move(0, 'advance');
    assert.equal(room.log.at(-1).seen, level === 'easy' ? 7 : 1);
  }
});

test('Hard rolls before using a passage to an unresolved room', () => {
  const { room, players, move } = fixture('hard');
  room.turn = 1;
  players[1].pos = 0;
  move(0, 'advance');
  assert.equal(room.phase, 'turn');
  assert.equal(room.move, null);
  assert.equal(room.die, room.dice[0] + room.dice[1]);
  move(0, 'advance');
  assert.equal(room.phase, 'suggest');
  assert.equal(room.move.passage, true);
  assert.equal(players[1].pos, 8);
  assert.deepEqual(room.log.at(-1).dice, room.dice);
});

test('all bot levels roll, move and skip the suggestion before accusing with a known answer', () => {
  for (const level of ['easy', 'normal', 'hard']) {
    const { room, players, move } = fixture(level);
    room.turn = 1;
    players[1].pos = 0;
    room.log.push({ type: 'ask', player: 1, by: null, cards: [5, 11, 20] });
    for (const phase of ['turn', 'suggest', 'review', 'finished']) {
      move(0, 'advance');
      assert.equal(room.phase, phase, level);
    }
    assert.deepEqual(room.log.map(entry => entry.type), ['ask', 'move', 'solve']);
    assert.equal(room.log[1].player, 1);
    assert.equal(room.log[1].passage, true);
    assert.equal(room.log[1].dice.length, 2);
    assert.equal(room.winner, 1);
  }
});

test('only Hard infers an owner from public answers, without reading another player’s private card', t => {
  // A roll of two keeps the bot in a corridor, so no new reply can affect its decision.
  t.mock.method(crypto, 'getRandomValues', values => values.fill(0));
  for (const level of ['easy', 'normal', 'hard']) {
    for (const ambiguous of [true, false]) {
      const { room, players, move, state } = fixture(level);
      room.turn = 1;
      // The bot has seen every dealt card except 0. Players 2 and 0 then
      // exchange a private answer, which could also be card 6 in one case.
      for (const owner of [players[0], players[2]]) {
        for (const seen of owner.hand.filter(id => id !== 0)) {
          const cards = [1, 7, 16];
          cards[Math.min(2, Math.floor(seen / 6))] = seen;
          room.log.push({ type: 'ask', player: 1, by: owner.id, seen, cards });
        }
      }
      room.log.push({ type: 'ask', player: 2, by: 0, seen: 0, cards: [0, ambiguous ? 6 : 7, 16] });
      assert.equal(state(1).log.at(-1).seen, undefined);
      move(0, 'advance');
      assert.equal(room.phase, 'turn');
      move(0, 'advance');
      assert.equal(room.phase, 'review');
      assert.equal(room.move.player, 1);
      move(0, 'advance');
      if (level === 'hard' && !ambiguous) {
        assert.equal(room.winReason, 'solved');
        assert.equal(room.winner, 1);
      } else {
        assert.equal(room.phase, 'roll');
        assert.equal(room.turn, 2);
        assert.equal(room.winner, null);
      }
    }
  }
});

test('computer players solve from private clues while an eliminated host watches, then the deal expires', () => {
  for (const size of [3, 4, 5, 6]) {
    const room = createRoom('ABCDEF', size);
    const host = addPlayer(room, 'Detective');
    const online = new Set([host.id]);
    const move = (type, extra) => act(room, host, { type, ...extra }, online);
    while (room.players.length < size) move('bot');
    move('start');
    room.first = room.turn = host.id;
    assert.ok(view(room, host, online).players.every(p => p.online));
    const cards = [0, 6, 12];
    cards[Math.min(Math.floor(host.hand[0] / 6), 2)] = host.hand[0];
    move('roll');
    move('move', { to: corridorStep(room) });
    move('solve', { cards });
    assert.equal(host.out, true);
    for (let step = 0; step < 1000 && room.phase !== 'finished'; step++) {
      if (room.pending?.by === host.id) {
        move('show', { card: view(room, host, online).choices[0] });
        continue;
      }
      const actor = room.players.find(p => p.id === (room.pending?.by ?? room.turn));
      const before = view(room, actor, online);
      move('advance');
      if (room.phase === 'finished') {
        assert.equal(before.phase, 'review');
        assert.equal(before.move.player, actor.id);
        assert.equal(before.die, before.dice[0] + before.dice[1]);
        const known = new Set([...before.hand, ...before.log.map(e => e.seen)]);
        const mine = before.log.filter(e => e.type === 'ask' && e.player === actor.id && e.by === null);
        for (const [i, answer] of room.solution.entries()) {
          const others = Array.from({ length: i === 2 ? 9 : 6 }, (_, n) => 6 * i + n).filter(n => n !== answer);
          assert.ok(mine.some(e => e.cards[i] === answer) || others.every(n => known.has(n)));
        }
      }
    }
    assert.equal(room.winReason, 'solved');
    assert.ok(room.players.slice(1).every(p => !p.out));
    assert.throws(() => move('lobby'), { reason: 'expired' });
    assert.throws(() => move('advance'), { reason: 'expired' });
  }
});

test('only the dedicated game origin can open or join rooms, and all codes share one admission limit', async () => {
  const limiter = { limit: async () => ({ success: true }) };
  const env = { SOCKET_LIMIT: limiter, CREATE_LIMIT: limiter, ROOMS: { getByName: key => ({ fetch: url => ({ key, url }) }) } };
  const site = 'https://cluedo.hillmanchan.com';
  const portfolio = 'https://hillmanchan.com';
  const route = (path, origin, target = site) => worker.fetch(new Request(target + path, {
    headers: { Origin: origin, Upgrade: 'websocket', 'CF-Connecting-IP': '192.0.2.10' },
  }), env);
  assert.equal((await route('/api/rooms/new', 'https://example.com')).status, 403);
  assert.equal((await route('/api/rooms/new', portfolio, 'https://example.com')).status, 403);
  assert.equal((await route('/api/rooms/bad', site)).status, 404);
  for (const other of [portfolio, 'https://www.hillmanchan.com', 'https://cluedo.workers.dev',
    'http://cluedo.hillmanchan.com', 'http://127.0.0.1:8787', 'https://cluedo.hillmanchan.com.example.com']) {
    assert.equal((await route('/api/rooms/new', other)).status, 403);
    assert.equal((await route('/api/rooms/ABCDEF', other, other)).status, 403);
    assert.equal((await route('/api/rooms/ABCDEF', site, other)).status, 403);
  }
  assert.deepEqual(await route('/api/rooms/ABCDEF', site), { key: 'station', url: 'https://room/ABCDEF' });
  const created = await route('/api/rooms/new?code=ABCDEF', site);
  assert.equal(created.key, 'station');
  assert.match(created.url, /^https:\/\/room\/[A-HJ-NP-Z]{6}\/new$/);
  const loopback = 'http://127.0.0.1:8787';
  const rewritten = 'http://cluedo.hillmanchan.com';
  for (const local of [1, '1']) {
    env.LOCAL_TEST = local;
    for (const origin of [loopback, rewritten]) {
      assert.equal((await route('/api/rooms/new', origin, origin)).key, 'station');
    }
    assert.equal((await route('/api/rooms/new', loopback, rewritten)).status, 403);
    assert.equal((await route('/api/rooms/new', rewritten, loopback)).status, 403);
    assert.equal((await route('/api/rooms/new', site)).status, 403);
    assert.equal((await route('/api/rooms/new', portfolio, portfolio)).status, 403);
  }
});

function station(env = { LOCAL_TEST: '1' }) {
  const sockets = [];
  const records = new Map();
  const metadata = new Map();
  const storage = {
    kv: {
      list: () => structuredClone([...records, ...metadata]),
      put: (key, value) => (key === '!station' ? metadata : records).set(key, structuredClone(value)),
      delete: key => records.delete(key),
    },
    setAlarm(time) { this.due = time; },
    deleteAlarm() { this.due = null; },
  };
  const ctx = { storage, getWebSockets: tag => sockets.filter(ws => !tag || tag === ws.tag) };
  let server = new TrainRoom(ctx, env);
  function pending(code, creating) {
    const socket = {
      tag: code, attachment: { code, creating, deadline: Date.now() + 30000 },
      readyState: 1, messages: [],
      serializeAttachment(value) { this.attachment = value; },
      deserializeAttachment() { return this.attachment; },
      send(value) { this.messages.push(JSON.parse(value)); },
      close(code) { this.code = code; this.readyState = 3; },
    };
    sockets.push(socket);
    return socket;
  }
  async function open(action, creating = false, code = 'ABCDEF') {
    const socket = pending(code, creating);
    await server.webSocketMessage(socket, JSON.stringify(action));
    return socket;
  }
  return {
    storage, records, metadata, pending, open, server,
    wake() { server = new TrainRoom(ctx, env); return server; },
  };
}

function issueTicket(server, ticket) {
  return server.fetch(new Request('https://room/public-ticket', {
    method: 'POST', headers: { 'X-Room-Ticket': ticket },
  }));
}

test('public tickets require an explicit opt-in, survive hibernation and admit just one host', async t => {
  let now = 100000;
  t.mock.method(Date, 'now', () => now);
  const ticket = crypto.randomUUID();
  const create = { type: 'create', name: 'A', size: 3, ticket };
  const disabled = station();
  assert.equal((await issueTicket(disabled.server, ticket)).status, 403);
  const { server, wake, open, records, metadata } = station({ PUBLIC_ROOMS: '1' });
  assert.equal((await issueTicket(server, 'bad')).status, 400);
  assert.equal((await open(create, true)).messages[0].reason, 'verification');
  const response = await issueTicket(server, ticket);
  assert.deepEqual(await response.json(), { ticket });
  assert.equal(records.size, 0);
  now += 89999;
  wake();
  const [host, duplicate] = await Promise.all([open(create, true), open(create, true, 'SECOND')]);
  assert.equal(host.messages[0].type, 'session');
  assert.equal(duplicate.messages[0].reason, 'verification');
  assert.equal(records.size, 1);
  assert.equal(metadata.get('!station').admitted, 1);
  assert.equal(JSON.stringify([[...records], [...metadata], host.attachment, host.messages]).includes(ticket), false);
  wake();
  assert.equal((await open(create, true, 'SECOND')).messages[0].reason, 'verification');
});

test('unclaimed tickets expire at 90 seconds and do not occupy lobbies or leak quota', async t => {
  let now = 100000;
  t.mock.method(Date, 'now', () => now);
  const { server, wake, open, records, storage, metadata } = station({ PUBLIC_ROOMS: '1' });
  const ticket = crypto.randomUUID();
  for (let i = 0; i < 36; i++) {
    assert.equal((await issueTicket(server, i ? crypto.randomUUID() : ticket)).status, 200);
  }
  assert.equal((await issueTicket(server, crypto.randomUUID())).status, 429);
  assert.equal(records.size, 0);
  assert.equal(storage.due, now + 90000);
  now += 90000;
  const restored = wake();
  await restored.alarm();
  assert.equal(metadata.get('!station').tickets.length, 0);
  assert.equal(metadata.get('!station').admitted, 0);
  const create = { type: 'create', size: 3, name: 'Guest', ticket };
  assert.equal((await open(create, true)).messages[0].reason, 'verification');
  assert.equal((await issueTicket(restored, crypto.randomUUID())).status, 200);
});

test('a failed public handshake burns the ticket without charging a room', async () => {
  const { server, wake, open, metadata } = station({ PUBLIC_ROOMS: '1' });
  const ticket = crypto.randomUUID();
  await issueTicket(server, ticket);
  const create = { type: 'create', size: 3, name: '', ticket };
  assert.equal((await open(create, true)).messages[0].reason, 'invalid');
  assert.equal(metadata.get('!station').admitted, 0);
  wake();
  assert.equal((await open({ ...create, name: 'A' }, true)).messages[0].reason, 'verification');
});

test('successful creates share the 150-room UTC quota across releases, auth methods and wakes', async t => {
  let now = Date.UTC(2027, 0, 1, 23, 59, 59);
  t.mock.method(Date, 'now', () => now);
  const hostKey = crypto.randomUUID();
  const { open, wake, metadata, records, server } = station({ HOST_KEY: hostKey, PUBLIC_ROOMS: '1' });
  const create = { type: 'create', name: 'A', size: 3, hostKey };
  assert.equal((await open({ ...create, name: '' }, true)).messages[0].reason, 'invalid');
  for (let i = 0; i < 149; i++) {
    const host = await open(create, true);
    assert.equal(host.messages[0].type, 'session');
    await server.webSocketMessage(host, '{"type":"close"}');
  }
  const ticket = crypto.randomUUID();
  assert.equal((await issueTicket(server, ticket)).status, 200);
  const host = await open({ ...create, hostKey: undefined, ticket }, true);
  const restored = wake();
  assert.equal(metadata.get('!station').admitted, 150);
  assert.equal((await open(create, true, 'SECOND')).messages[0].reason, 'dailyLimit');
  assert.equal((await issueTicket(restored, crypto.randomUUID())).status, 429);
  assert.equal((await open({ type: 'join', name: 'Guest' })).messages[0].type, 'session');
  await restored.webSocketMessage(host, '{"type":"bot"}');
  assert.equal(records.get('ABCDEF').players.length, 3);
  now += 1000;
  assert.equal((await open(create, true, 'SECOND')).messages[0].type, 'session');
  assert.equal(metadata.get('!station').admitted, 1);
});

test('the write estimate follows room saves, survives deletes and warns once per UTC threshold', async t => {
  let now = Date.UTC(2027, 0, 1, 23, 59, 59);
  t.mock.method(Date, 'now', () => now);
  const warning = t.mock.method(console, 'warn', () => {});
  const { open, wake, records, metadata, storage } = station({ LOCAL_TEST: '1', PUBLIC_ROOMS: '1' });
  const create = { type: 'create', size: 3, name: 'A' };
  const host = await open(create, true);
  const action = '{"type":"configure","settings":{"showHistory":false}}';
  const put = t.mock.method(storage.kv, 'put');
  for (const threshold of [50000, 70000, 90000]) {
    metadata.get('!station').writes = threshold - 1;
    const restored = wake();
    put.mock.resetCalls();
    await restored.webSocketMessage(host, action);
    assert.equal(put.mock.callCount(), 1, 'no additional row per move');
    assert.equal(records.get('ABCDEF').stationWrites, threshold);
    const next = wake();
    await next.webSocketMessage(host, action);
    assert.equal(records.get('ABCDEF').stationWrites, threshold + 1);
    if (threshold >= 70000) {
      assert.equal((await open(create, true, 'SECOND')).messages[0].reason, 'dailyLimit');
      assert.equal((await issueTicket(next, crypto.randomUUID())).status, 429);
    }
  }
  assert.equal(warning.mock.callCount(), 3);
  await wake().webSocketMessage(host, '{"type":"close"}');
  assert.equal(records.size, 0);
  assert.ok(metadata.get('!station').writes > 90000);
  wake();
  assert.equal((await open(create, true)).messages[0].reason, 'dailyLimit');
  now += 1000;
  assert.equal((await open(create, true)).messages[0].type, 'session');
  assert.ok(metadata.get('!station').writes < 10);
});

test('throttled seat messages neither write nor extend idle expiry, even after a wake and reconnect', async t => {
  let now = 100000;
  t.mock.method(Date, 'now', () => now);
  const { open, wake, records, storage, server } = station();
  const host = await open({ type: 'create', name: 'A', size: 3 }, true);
  const action = '{"type":"configure","settings":{"autoMarks":true}}';
  for (let i = 0; i < 32; i++) await server.webSocketMessage(host, action);
  const saved = records.get('ABCDEF');
  const put = t.mock.method(storage.kv, 'put');
  const next = wake();
  const returned = await open({ type: 'resume', token: host.messages[0].token });
  now += 499;
  await next.webSocketMessage(returned, action);
  assert.equal(returned.messages.at(-1).reason, 'rateLimited');
  assert.equal(put.mock.callCount(), 0);
  assert.deepEqual(records.get('ABCDEF'), saved);
  now++;
  await next.webSocketMessage(returned, action);
  assert.equal(returned.messages.at(-1).type, 'state');
  await next.webSocketMessage(returned, '{"type":"close"}');
  assert.equal(records.size, 0);
});

test('lobby inactivity depends on human guests, then switches to one hour on start', async t => {
  let now = 100000;
  t.mock.method(Date, 'now', () => now);
  const { server, open, records } = station();
  const host = await open({ type: 'create', name: 'A', size: 3 }, true);
  const expiry = () => records.get('ABCDEF').idleAt;
  assert.equal(expiry(), now + 600000);
  now += 100;
  await server.webSocketMessage(host, '{"type":"bot"}');
  assert.equal(expiry(), now + 600000);
  const guest = await open({ type: 'join', name: 'Guest' });
  assert.equal(expiry(), now + 900000);
  await server.webSocketMessage(guest, '{"type":"leave"}');
  assert.equal(expiry(), now + 600000);
  await server.webSocketMessage(host, '{"type":"bot"}');
  await server.webSocketMessage(host, '{"type":"start"}');
  assert.equal(expiry(), now + 3600000);
});

test('the host chooses a board once and everyone returns to that board after hibernation', async () => {
  const { open, records, server, wake } = station();
  const create = (scene, code) => open({ type: 'create', name: 'A', size: 3, scene }, true, code);
  for (const bad of [null, 'unknown', ['studio'], 0]) {
    const rejected = await create(bad, 'ABCDEF');
    assert.equal(rejected.messages[0].reason, 'invalid');
  }
  assert.equal(records.size, 0);
  const old = await create(undefined, 'LEGACY');
  assert.equal(old.messages.at(-1).scene, 'manor');
  delete records.get('LEGACY').scene;
  const host = await create('studio', 'ABCDEF');
  const other = await open({ type: 'join', name: 'B', scene: 'manor' });
  assert.equal(other.messages.at(-1).scene, 'studio');
  for (const type of ['bot', 'start']) await server.webSocketMessage(host, JSON.stringify({ type }));
  const initial = host.messages.at(-1);
  assert.equal(initial.scene, 'studio');
  assert.deepEqual(initial.players.map(p => p.pos), initial.players.map(p => mapFor('studio').STARTS[p.character]));
  wake();
  const resumed = await open({ type: 'resume', token: host.messages[0].token, scene: 'manor' });
  assert.equal(resumed.messages.at(-1).scene, 'studio');
  assert.deepEqual(resumed.messages.at(-1).players, initial.players);
  const legacy = await open({ type: 'resume', token: old.messages[0].token }, false, 'LEGACY');
  assert.equal(legacy.messages.at(-1).scene, 'manor');
  assert.equal(records.get('LEGACY').scene, 'manor');
});

test('the studio uses its own starts for trades and its central doors for human and computer moves', () => {
  const board = mapFor('studio');
  const room = createRoom('', 3, {}, 'studio');
  const host = addPlayer(room, 'A');
  const bot = addPlayer(room, 'B', true);
  const other = addPlayer(room, 'C', true);
  const online = new Set([host.id]);
  const move = action => act(room, host, action, online);
  move({ type: 'character', to: bot.character });
  for (const p of room.players) assert.equal(p.pos, board.STARTS[p.character]);
  move({ type: 'start' });
  const door = board.TILES.find(pos => board.routes(pos, 1).has(4) && !routes(pos, 1).has(4));
  assert.ok(Number.isInteger(door));
  room.turn = host.id;
  room.phase = 'turn';
  room.die = 2;
  host.pos = door;
  move({ type: 'move', to: 4 });
  assert.deepEqual(room.move.path, [4]);
  move({ type: 'end' });
  assert.equal(room.turn, bot.id);
  bot.pos = door;
  // Make the central lobby the bot's only remaining location.
  bot.hand = [12, 13, 14, 15, 17, 18];
  room.log.push({ type: 'ask', player: bot.id, by: other.id, seen: 19, cards: [0, 6, 19] });
  room.log.push({ type: 'ask', player: bot.id, by: other.id, seen: 20, cards: [0, 6, 20] });
  move({ type: 'advance' });
  move({ type: 'advance' });
  assert.equal(bot.pos, 4);
  assert.equal(room.phase, 'suggest');
});

async function walkToReview(server, socket) {
  await server.webSocketMessage(socket, '{"type":"roll"}');
  const state = socket.messages.at(-1);
  assert.equal(state.phase, 'turn');
  assert.equal(state.turn, state.me);
  await server.webSocketMessage(socket, JSON.stringify({ type: 'move', to: corridorStep(state) }));
  assert.equal(socket.messages.at(-1).phase, 'review');
}

test('only failed accusers see the solution early, then the final answer releases all seats and stored data', async () => {
  const { records, open, wake } = station();
  const sockets = [await open({ type: 'create', size: 4, name: 'A' }, true)];
  for (const name of ['B', 'C', 'D']) sockets.push(await open({ type: 'join', name }));
  const tokens = sockets.map(ws => ws.messages[0].token);
  const snapshots = () => sockets.map(ws => ws.messages.at(-1));
  const solutions = () => snapshots().map(s => s.solution);
  let server = wake();
  const send = (id, action) => server.webSocketMessage(sockets[id], JSON.stringify(action));
  await send(0, { type: 'start' });
  const original = records.get('ABCDEF');
  const order = original.players.map((_, i) => (original.first + i) % original.size);
  const answer = original.solution;
  const wrong = [(answer[0] + 1) % 6, answer[1], answer[2]];
  assert.deepEqual(solutions(), [null, null, null, null]);
  await send(order[0], { type: 'solve', cards: answer });
  assert.equal(snapshots()[order[0]].reason, 'turn');
  assert.deepEqual(records.get('ABCDEF'), original);
  await walkToReview(server, sockets[order[0]]);
  await send(order[0], { type: 'solve', cards: wrong });
  assert.deepEqual(order.map(id => solutions()[id]), [answer, null, null, null]);
  assert.ok(snapshots().every(s => s.log.at(-1).correct === false && !('solution' in s.log.at(-1))));
  server = wake();
  sockets[order[0]] = await open({ type: 'resume', token: tokens[order[0]] });
  assert.deepEqual(order.map(id => solutions()[id]), [answer, null, null, null]);
  await walkToReview(server, sockets[order[1]]);
  await send(order[1], { type: 'solve', cards: wrong });
  assert.deepEqual(order.map(id => solutions()[id]), [answer, answer, null, null]);
  await walkToReview(server, sockets[order[2]]);
  await send(order[2], { type: 'solve', cards: answer });
  assert.deepEqual(solutions(), [answer, answer, answer, answer]);
  for (const [i, socket] of sockets.entries()) {
    assert.deepEqual(socket.messages.at(-1), {
      type: 'finished', solution: answer, winner: original.players[order[2]].name, won: i === order[2], reason: 'solved',
    });
    assert.equal(socket.code, 4005);
    assert.equal(socket.attachment, null);
  }
  assert.equal(records.size, 0);
  assert.equal(server.rooms.size, 0);
  assert.equal(server.due, Infinity);
  wake();
  const stale = await open({ type: 'resume', token: tokens[0] });
  assert.equal(stale.messages[0].reason, 'missing');
});

test('a last-survivor result is sent once and no completed game or history is persisted', async () => {
  const { open, records, server, storage, wake } = station();
  const clients = [await open({ type: 'create', size: 3, name: 'A' }, true)];
  for (const name of ['B', 'C']) clients.push(await open({ type: 'join', name }));
  await server.webSocketMessage(clients[0], '{"type":"start"}');
  const { solution, first } = records.get('ABCDEF');
  const wrong = [(solution[0]+1)%6, ...solution.slice(1)];
  const write = storage.kv.put;
  storage.kv.put = (key, value) => {
    assert.notEqual(value.phase, 'finished');
    write(key, value);
  };
  for (const i of [first, (first+1)%3]) {
    await walkToReview(server, clients[i]);
    await server.webSocketMessage(clients[i], JSON.stringify({ type: 'solve', cards: wrong }));
  }
  for (const client of clients) {
    const data = client.messages.at(-1);
    assert.equal(data.reason, 'last');
    assert.deepEqual(data.lastGuess, wrong);
    assert.equal(data.type, 'finished');
    assert.deepEqual(data.solution, solution);
    assert.ok(!('hand' in data || 'log' in data || 'code' in data || 'players' in data));
    await server.webSocketClose(client);
  }
  assert.equal(records.size, 0);
  assert.equal(storage.due, null);
  assert.equal(wake().rooms.size, 0);
});

test('old games restore without changing the deal, reconnect tokens or prior private clues', async () => {
  const { records, open, wake } = station();
  const { room, players } = fixture();
  delete room.first;
  delete room.round;
  delete room.dice;
  delete room.move;
  room.phase = 'turn';
  room.turn = 1;
  room.turnNumber = 2;
  room.die = 5;
  room.expiresAt = Date.now() + 60000;
  room.log.push({ type: 'ask', player: 0, by: 2, cards: [5, 11, 18], seen: 18 });
  for (const p of players) {
    delete p.character;
    delete p.pos;
    p.car = p.id === 0 ? 18 : 16;
    p.passes = 2;
  }
  records.set(room.code, room);
  wake();
  const resumed = await open({ type: 'resume', token: players[0].token }, false, room.code);
  const mine = resumed.messages.at(-1);
  assert.equal(mine.phase, 'roll');
  assert.deepEqual(mine.players.map(p => p.pos), [6, STARTS[1], STARTS[2]]);
  assert.deepEqual(mine.players.map(p => p.character), [0, 1, 2]);
  assert.deepEqual(mine.hand, players[0].hand);
  assert.equal(mine.log[0].seen, 18);
  assert.deepEqual(mine.log[0].passed, [1]);
  assert.equal(mine.log[0].round, 1);
  assert.equal(mine.log[0].turnNumber, 1);
  assert.equal(mine.turnNumber, 2);
  wake();
  assert.deepEqual(records.get(room.code).solution, room.solution);
  assert.equal(records.get(room.code).players[0].pos, 6);
});

test('hibernation restores seats, resume requires a private token and idle expiry clears the room', async () => {
  const { storage, records, open, wake } = station();
  let server = wake();
  assert.equal((await open({ type: 'create', size: 3, name: 'No' })).messages[0].reason, 'missing');
  const host = await open({ type: 'create', size: 3, name: 'A' }, true);
  await server.webSocketMessage(host, '{"type":"bot"}');
  assert.equal((await open({ type: 'resume' })).code, 4003);
  await server.webSocketMessage(host, '{"type":"remove","id":1}');
  const guest = await open({ type: 'join', name: 'B' });
  await open({ type: 'join', name: 'C' });
  await server.webSocketMessage(host, '{"type":"start"}');
  const old = host.messages.at(-1);
  assert.equal(old.phase, 'roll');
  const invalid = await open({ type: 'resume', token: 'guess' });
  assert.equal(invalid.code, 4003);
  assert.equal(host.readyState, 1);
  server = wake();
  const restored = await open({ type: 'resume', token: host.messages[0].token });
  assert.equal(host.code, 4001);
  assert.deepEqual(restored.messages.at(-1), old);
  await server.webSocketMessage(guest, 'invalid JSON');
  assert.equal(guest.messages.at(-1).reason, 'invalid');
  restored.close(1000);
  server.webSocketClose(restored);
  assert.equal(guest.messages.at(-1).host, 1);
  assert.equal(guest.messages.at(-1).players[0].online, false);
  await server.alarm();
  assert.equal(storage.due, server.rooms.get('ABCDEF').expiresAt);
  server.rooms.get('ABCDEF').expiresAt = 0;
  await server.alarm();
  assert.equal(guest.code, 4002);
  assert.equal(records.size, 0);
  const solo = await open({ type: 'create', size: 3, name: 'D' }, true);
  await server.webSocketMessage(solo, '{"type":"bot"}');
  await server.webSocketMessage(solo, '{"type":"leave"}');
  assert.equal(solo.messages.at(-1).type, 'left');
  assert.equal(storage.due, null);
  assert.equal(records.size, 0);
});

test('creation fails closed without the configured host key and never sends it to clients or storage', async () => {
  const hostKey = crypto.randomUUID();
  const action = { type: 'create', size: 3, name: 'Host', hostKey };
  for (const env of [{}, { HOST_KEY: '' }, { LOCAL_TEST: 'true' }]) {
    const { records, open } = station(env);
    assert.equal((await open(action, true)).messages[0].reason, 'hostKey');
    assert.equal(records.size, 0);
  }
  const { open, records } = station({ HOST_KEY: hostKey });
  for (const value of [undefined, '', 'wrong', null, 123]) {
    const denied = await open({ ...action, hostKey: value }, true);
    assert.equal(denied.code, 4003);
    assert.equal(denied.messages[0].reason, 'hostKey');
  }
  assert.equal(records.size, 0);
  const host = await open(action, true);
  const guest = await open({ type: 'join', name: 'Guest' });
  assert.equal(guest.messages[0].type, 'session');
  assert.equal(records.size, 1);
  const serialized = JSON.stringify([[...records], host.attachment, host.messages, guest.messages]);
  assert.equal(serialized.includes(hostKey), false);
});

test('concurrent creations admit exactly five, preserve active rooms and reuse freed slots', async t => {
  const { open, pending, records, wake } = station();
  const create = { type: 'create', name: 'A', size: 3 };
  pending('PENDNG', true);
  assert.equal((await open({ ...create, size: 7 }, true)).messages[0].reason, 'invalid');
  assert.equal((await open({ ...create, name: '' }, true)).messages[0].reason, 'invalid');
  assert.equal((await open({ type: 'join', name: 'B' })).messages[0].reason, 'missing');
  assert.equal(records.size, 0);
  const codes = ['AAAAAA', 'BBBBBB', 'CCCCCC', 'DDDDDD', 'EEEEEE', 'FFFFFF'];
  const hosts = await Promise.all(codes.map(code => open(create, true, code)));
  assert.equal(records.size, 5);
  assert.deepEqual([...records.keys()], codes.slice(0, 5));
  assert.ok(hosts.slice(0, 5).every(ws => ws.messages[0].type === 'session'));
  assert.equal(hosts[5].code, 4003);
  assert.equal(hosts[5].messages[0].reason, 'capacity');
  const server = wake();
  assert.equal((await open(create, true, codes[5])).messages[0].reason, 'capacity');
  const guest = await open({ type: 'join', name: 'Guest' }, false, codes[0]);
  assert.equal(guest.messages.at(-1).players.length, 2);
  assert.equal(hosts[1].messages.length, 2);
  assert.equal((await open({ type: 'resume', token: hosts[1].messages[0].token }, false, codes[0]))
    .messages[0].reason, 'expired');
  assert.equal(hosts[1].readyState, 1);
  await server.webSocketMessage(guest, '{"type":"close"}');
  assert.equal(guest.messages.at(-1).reason, 'host');
  await server.webSocketMessage(hosts[0], '{"type":"bot"}');
  await server.webSocketMessage(hosts[0], '{"type":"start"}');
  assert.equal(hosts[0].messages.at(-1).phase, 'roll');
  assert.equal((await open(create, true, codes[5])).messages[0].reason, 'capacity');
  await server.webSocketMessage(hosts[0], '{"type":"close","code":"BBBBBB"}');
  for (const ws of [hosts[0], guest]) {
    assert.equal(ws.messages.at(-1).type, 'closed');
    assert.equal(ws.code, 4004);
  }
  assert.equal(records.size, 4);
  assert.equal(records.has(codes[0]), false);
  assert.ok(hosts.slice(1, 5).every(ws => ws.readyState === 1 && ws.messages.length === 2));
  const replacement = await open(create, true, codes[5]);
  assert.equal(replacement.messages[0].type, 'session');
  await server.webSocketMessage(hosts[1], '{"type":"leave"}');
  assert.equal(records.size, 4);
  assert.equal((await open(create, true, codes[0])).messages[0].type, 'session');
  assert.equal(records.size, 5);
  // Both bots move four spaces and leave the host's exit open for this capacity check.
  t.mock.method(crypto, 'getRandomValues', values => values.fill(1));
  for (const type of ['bot', 'bot', 'start']) {
    await server.webSocketMessage(replacement, JSON.stringify({ type }));
  }
  for (let i = 0; i < 12 && records.get(codes[5]).turn !== 0; i++) {
    await server.webSocketMessage(replacement, '{"type":"advance"}');
    const state = replacement.messages.at(-1);
    if (state.pending?.by === 0) await server.webSocketMessage(replacement, JSON.stringify({ type: 'show', card: state.choices[0] }));
  }
  const answer = records.get(codes[5]).solution;
  await walkToReview(server, replacement);
  await server.webSocketMessage(replacement, JSON.stringify({ type: 'solve', cards: answer }));
  assert.equal(replacement.messages.at(-1).type, 'finished');
  assert.equal(records.has(codes[5]), false);
  assert.equal(records.size, 4);
  assert.equal((await open(create, true, codes[1])).messages[0].type, 'session');
});

test('one alarm releases only expired rooms and restores normal expiry after a reconnect', async t => {
  let now = 100000;
  t.mock.method(Date, 'now', () => now);
  const { server, open, storage, records } = station();
  const create = { type: 'create', name: 'A', size: 3 };
  const a = await open(create, true, 'AAAAAA');
  const originalExpiry = records.get('AAAAAA').expiresAt;
  now += 1000;
  const b = await open(create, true, 'BBBBBB');
  a.close(1000);
  await server.webSocketClose(a);
  const disconnected = records.get('AAAAAA').expiresAt;
  assert.equal(storage.due, disconnected);
  assert.ok(disconnected < records.get('BBBBBB').expiresAt);
  const resumed = await open({ type: 'resume', token: a.messages[0].token }, false, 'AAAAAA');
  assert.ok(records.get('AAAAAA').expiresAt > disconnected);
  // A resume doesn't count as play. A still expires first even if the two
  // creations happened in different milliseconds on the host machine.
  assert.equal(records.get('AAAAAA').expiresAt, originalExpiry);
  // The 2-minute reconnect alarm may fire early after the player returns.
  assert.ok(storage.due <= originalExpiry);
  assert.ok(storage.due < records.get('BBBBBB').expiresAt);
  server.rooms.get('BBBBBB').expiresAt = 0;
  await server.alarm();
  assert.equal(b.code, 4002);
  assert.equal(resumed.readyState, 1);
  assert.deepEqual([...records.keys()], ['AAAAAA']);
  assert.equal(storage.due, records.get('AAAAAA').expiresAt);
  // Delayed alarms must not block admission or accidentally delete a reused code.
  server.rooms.get('AAAAAA').expiresAt = 0;
  const replacement = await open(create, true, 'AAAAAA');
  assert.equal(resumed.code, 4002);
  await server.alarm();
  assert.equal(replacement.readyState, 1);
  assert.equal(records.size, 1);
});

test('a burst of game actions shares an alarm and an early wake never deletes a live case', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const { server, open, storage, records } = station();
  const setAlarm = t.mock.method(storage, 'setAlarm');
  const players = [await open({ type: 'create', size: 3, name: 'A' }, true)];
  for (const name of ['B', 'C']) {
    now += 100;
    players.push(await open({ type: 'join', name }));
  }
  now += 500;
  await server.webSocketMessage(players[0], '{"type":"start"}');
  const room = server.rooms.get('ABCDEF');
  const due = storage.due;
  now += 9200;
  await server.webSocketMessage(players[room.first], '{"type":"roll"}');
  assert.equal(setAlarm.mock.callCount(), 2, 'short lobby expiry is replaced on starting play');
  assert.equal(storage.due, due);
  now = due;
  await server.alarm();
  assert.equal(records.size, 1);
  assert.equal(storage.due, room.expiresAt);
  now = room.expiresAt;
  await server.alarm();
  assert.equal(records.size, 0);
  assert.equal(server.due, Infinity);
  assert.equal(setAlarm.mock.callCount(), 3);
});

test('a six-person game survives long absences without resets, then closes exactly one idle hour after the last action', async t => {
  let now = 100000;
  t.mock.method(Date, 'now', () => now);
  const { open, server, records, storage, wake } = station();
  const host = await open({ type: 'create', name: 'A', size: 6 }, true);
  const users = [host];
  for (const name of ['B', 'C', 'D', 'E', 'F']) users.push(await open({ type: 'join', name }));
  await server.webSocketMessage(host, '{"type":"start"}');
  const state = records.get('ABCDEF');
  const first = state.turn;
  const hour = 3600000;
  assert.equal(state.idleAt, now + hour);
  now += 14 * 60000;
  await server.webSocketMessage(users[first], '{"type":"roll"}');
  const expires = now + hour;
  const snapshot = users.map(ws => ws.messages.at(-1));
  assert.equal(records.get('ABCDEF').expiresAt, expires);
  for (const ws of users.slice(0, 5)) {
    ws.close(1006);
    await server.webSocketClose(ws, 1006);
  }
  assert.equal(records.get('ABCDEF').host, 5, 'the one remaining human can run the room');
  assert.equal(records.get('ABCDEF').expiresAt, expires);
  now += 58 * 60000;
  const restored = wake();
  await restored.alarm();
  assert.equal(storage.due, expires);
  const put = t.mock.method(storage.kv, 'put');
  for (const [index, ws] of users.slice(0, 5).entries()) {
    const reconnected = await open({ type: 'resume', token: ws.messages[0].token });
    const next = reconnected.messages.at(-1);
    assert.equal(next.me, snapshot[index].me);
    assert.deepEqual(next.hand, snapshot[index].hand);
    assert.deepEqual(next.dice, snapshot[index].dice);
    assert.equal(next.turn, first);
    assert.equal(next.gameId, snapshot[index].gameId);
    assert.equal(next.idleAt, expires);
    users[index] = reconnected;
  }
  assert.equal(put.mock.callCount(), 0, 'resuming a seat does not rewrite a deal');
  now = expires - 1;
  await restored.alarm();
  assert.equal(records.size, 1);
  now++;
  await restored.alarm();
  assert.equal(records.size, 0);
  assert.equal(restored.rooms.size, 0);
  assert.equal(restored.due, Infinity, 'the consumed alarm is not rescheduled');
  assert.ok(users.every(ws => ws.code === 4002));
});

test('leaving a lobby with only an offline guest releases it without any reconnection delay', async () => {
  const { server, open, storage, records } = station();
  const host = await open({ type: 'create', name: 'Keeper', size: 3 }, true);
  const guest = await open({ type: 'join', name: 'Guest' });
  await server.webSocketClose(guest, 4007);
  assert.equal(guest.code, 4007);
  assert.equal(records.size, 1);
  await server.webSocketMessage(host, '{"type":"leave"}');
  assert.equal(host.messages.at(-1).type, 'left');
  assert.equal(records.size, 0);
  assert.equal(storage.due, null);
});

test('all humans leaving closes immediately, bots cannot keep the room alive, and refresh grace never extends idle time', async t => {
  let now = 100000;
  t.mock.method(Date, 'now', () => now);
  const { server, open, storage, records } = station();
  const create = () => open({ type: 'create', name: 'Keeper', size: 3 }, true);
  const a = await create();
  for (const type of ['bot', 'bot', 'start']) await server.webSocketMessage(a, JSON.stringify({ type }));
  a.close(1000);
  await server.webSocketClose(a, 1000);
  assert.equal(records.size, 0);
  assert.equal(storage.due, null);
  const b = await create();
  const expires = records.get('ABCDEF').idleAt;
  b.close(4007);
  await server.webSocketClose(b, 4007);
  assert.equal(storage.due, now + 120000);
  now += 119000;
  const c = await open({ type: 'resume', token: b.messages[0].token });
  assert.equal(records.get('ABCDEF').expiresAt, expires);
  now += 1000;
  await server.alarm();
  assert.equal(storage.due, expires);
  now = expires - 5000;
  c.close(1006);
  await server.webSocketClose(c, 1006);
  assert.equal(storage.due, expires);
  now = expires;
  await server.alarm();
  assert.equal(records.size, 0);
  const d = await create();
  d.close(1006);
  await server.webSocketClose(d, 1006);
  now += 120000;
  await server.alarm();
  assert.equal(records.size, 0);
  assert.equal(server.due, Infinity);
});

test('the production room service rejects a preview even with a valid host key', async () => {
  const HOST_KEY = crypto.randomUUID();
  const { open, records } = station({ HOST_KEY });
  const action = { type: 'create', size: 3, name: 'Host', hostKey: HOST_KEY };
  const denied = await open({ ...action, scene: 'studio', LOCAL_TEST: '1', preview: true }, true);
  assert.equal(denied.messages.length, 1);
  assert.equal(denied.messages[0].reason, 'comingSoon');
  assert.equal(denied.code, 4003);
  assert.equal(records.size, 0);
  for (const scene of [undefined, 'manor']) {
    const host = await open({ ...action, scene }, true, scene ? 'CASTLE' : 'LEGACY');
    assert.equal(host.messages.at(-1).scene, 'manor');
  }
  assert.equal(records.size, 2);
});

test('preview rooms cannot be joined, resumed or played on a public server after a wake', async () => {
  const env = { LOCAL_TEST: '1' };
  const { open, wake, records } = station(env);
  const host = await open({ type: 'create', size: 3, name: 'Host', scene: 'studio' }, true);
  const token = host.messages[0].token;
  assert.equal(host.messages.at(-1).scene, 'studio');
  delete env.LOCAL_TEST;
  const server = wake();
  for (const action of [{ type: 'join', name: 'A' }, { type: 'resume', token }]) {
    const denied = await open(action);
    assert.equal(denied.messages[0].reason, 'comingSoon');
    assert.equal(denied.code, 4003);
  }
  await server.webSocketMessage(host, JSON.stringify({ type: 'bot' }));
  assert.equal(host.messages.at(-1).reason, 'comingSoon');
  assert.equal(records.get('ABCDEF').players.length, 1);
  await server.webSocketMessage(host, JSON.stringify({ type: 'close' }));
  assert.equal(records.size, 0);
});
