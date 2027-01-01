// Use isolated local Wrangler state, --var LOCAL_TEST:1 and Node 24.
import assert from 'node:assert/strict';
import { on, once } from 'node:events';
import test from 'node:test';
import { mapFor } from '../../../portfolio/public/games/cluedo/map.js';

const host = '127.0.0.1:' + Number(process.env.CLUEDO_TEST_PORT || 8787);

// Approach the nearest room, even when a small roll only reaches a corridor.
function destination(state, avoid = []) {
  const { routes, routeTo } = mapFor(state.scene);
  const from = state.players.find((p) => p.id === state.turn).pos;
  const blocked = state.players.filter((p) => p.id !== state.turn).map((p) => p.pos);
  const path = Array.from({ length: 9 }, (_, goal) => routeTo(from, goal, blocked))
    .filter((steps, goal) => steps.length && !avoid.includes(goal + 12))
    .sort((a, b) => a.length - b.length)[0];
  assert.ok(path, 'A route to a room is required from the starting corridors');
  const to = path[Math.min(path.length, state.die) - 1];
  const legal = routes(from, state.die, blocked);
  assert.ok(legal.has(to));
  return { from, to, path: legal.get(to) };
}

async function connect(t, room, hello, rejection) {
  const socket = new WebSocket(`ws://${host}/api/rooms/${room}`, {
    headers: { Origin: process.env.CLUEDO_TEST_ORIGIN || `http://${host}` },
  });
  let ownsRoom = false;
  const messages = on(socket, 'message', { close: ['close'], signal: t.signal });
  const send = (message) => socket.send(JSON.stringify(message));
  // A plain socket disconnect reserves a room for reconnection. Explicitly release
  // every room, including those whose host changed during a test.
  t.after(async () => {
    try {
      if (ownsRoom && socket.readyState === WebSocket.OPEN) {
        const closed = once(socket, 'close', { signal: AbortSignal.timeout(3000) });
        send({ type: 'close' });
        const [event] = await closed;
        assert.equal(event.code, 4004);
      }
    } finally {
      socket.close();
    }
  });
  async function read(type) {
    const { done, value } = await messages.next();
    assert.ok(!done, `Socket closed before ${type}`);
    if (type === 'pong') return assert.equal(value[0].data, 'pong');
    const data = JSON.parse(value[0].data);
    if (data.type === 'session') ownsRoom = hello.type === 'create';
    if (data.type === 'state') ownsRoom = data.host === data.me;
    if (['left', 'closed', 'finished'].includes(data.type)) ownsRoom = false;
    if (data.type === 'error' && type !== 'error') throw new Error(data.error, { cause: data.reason });
    assert.equal(data.type, type, data.error);
    return data;
  }

  await Promise.race([
    once(socket, 'open'),
    once(socket, 'error').then(() => assert.fail(`Cannot open local room on ${host}`)),
  ]);
  send(hello);
  if (rejection) {
    assert.equal((await read('error')).reason, rejection);
    return;
  }
  const { code, token } = await read('session');
  assert.match(code, /^[A-Z]{6}$/);
  assert.ok(token);
  return { socket, code, token, send, read };
}

test('five concurrent rooms allow joins but block a sixth until a slot is free', { timeout: 15000 }, async (t) => {
  const create = { type: 'create', name: 'Ada', size: 3 };
  async function openRoom() {
    const owner = await connect(t, 'new', create);
    assert.equal((await owner.read('state')).phase, 'lobby');
    return owner;
  }

  const rooms = await Promise.all(Array.from({ length: 5 }, openRoom));
  assert.equal(new Set(rooms.map((owner) => owner.code)).size, 5);
  await connect(t, 'new', create, 'capacity');

  const [owner] = rooms;
  const guest = await connect(t, owner.code, { type: 'join', name: 'Hugo' });
  assert.equal((await guest.read('state')).players.length, 2);
  await owner.read('state');
  guest.send({ type: 'close' });
  assert.equal((await guest.read('error')).reason, 'host');
  owner.send({ type: 'close' });
  await Promise.all([owner.read('closed'), guest.read('closed')]);
  await connect(t, owner.code, { type: 'resume', token: owner.token }, 'missing');

  const replacement = await openRoom();
  await connect(t, 'new', create, 'capacity');
  replacement.send({ type: 'leave' });
  await replacement.read('left');
  // Two simultaneous creates competing for the final slot must never both win.
  const race = await Promise.allSettled([openRoom(), openRoom()]);
  assert.equal(race.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(race.find((result) => result.status === 'rejected').reason.cause, 'capacity');
});

test('a studio invitation and a reconnected guest use the board selected by the host', { timeout: 15000 }, async t => {
  const host = await connect(t, 'new', { type: 'create', name: 'Director', scene: 'studio', size: 3 });
  assert.equal((await host.read('state')).scene, 'studio');
  const guest = await connect(t, host.code, { type: 'join', name: 'Chan' });
  assert.equal((await guest.read('state')).scene, 'studio');
  await host.read('state');
  guest.socket.close();
  await host.read('state');
  const resumed = await connect(t, host.code, { type: 'resume', token: guest.token });
  assert.equal((await resumed.read('state')).scene, 'studio');
  await host.read('state');
  host.send({ type: 'bot' });
  await host.read('state');
  await resumed.read('state');
  host.send({ type: 'start' });
  const [a, b] = await Promise.all([host.read('state'), resumed.read('state')]);
  assert.equal(a.scene, 'studio');
  assert.equal(b.scene, 'studio');
  assert.deepEqual(a.players, b.players);
});

for (const scene of ['manor', 'studio']) for (const size of [3, 4, 5, 6]) {
  test(`${scene} with ${size} players can open, fill, play and automatically release a room`, { timeout: 15000 }, async (t) => {
    const owner = await connect(t, 'new', { type: 'create', name: 'Ada', size, scene });
    const { code } = owner;
    const seats = [owner];
    const update = async (phase, clients = seats) => Promise.all(clients.map(async (client) => {
      const state = await client.read('state');
      assert.equal(state.phase, phase);
      assert.equal(state.code, code);
      assert.equal(state.size, size);
      assert.equal(state.scene, scene);
      assert.ok(state.players.every((p) => !('hand' in p || 'token' in p)));
      if (phase !== 'finished' && !state.players.find((p) => p.id === state.me).out) {
        assert.equal(state.solution, null);
      }
      return state;
    }));

    await update('lobby');
    owner.send({ type: 'start' });
    assert.equal((await owner.read('error')).reason, 'waiting');
    for (let i = 1; i < size; i++) {
      seats.push(await connect(t, code, { type: 'join', name: `Player ${i}` }));
      for (const view of await update('lobby')) assert.equal(view.players.length, i + 1);
    }
    await connect(t, code, { type: 'join', name: 'Extra' }, 'full');
    owner.send({ type: 'start' });
    const start = await update('roll');
    const dealt = new Set(start.flatMap((view) => view.hand));
    assert.equal(dealt.size, 18);
    assert.equal(start.reduce((sum, view) => sum + view.hand.length, 0), 18);
    assert.equal(new Set(start.map((view) => view.me)).size, size);
    const first = start.findIndex(view => view.me === view.first);
    assert.ok(first >= 0);
    assert.equal(new Set(start[0].players.map(p => p.character)).size, size);
    assert.ok(start.every(view => view.turn === start[first].me && view.first === view.turn));
    for (const view of start) assert.deepEqual(view.players, start[0].players);

    // Only the test knows all hands. Each client sees one hand and no solution.
    const solution = Array.from({ length: 21 }, (_, i) => i).filter((card) => !dealt.has(card));
    assert.equal(start[0].die, null);
    owner.send({ type: 'ask', cards: solution });
    assert.equal((await owner.read('error')).reason, 'turn');
    const other = seats[(first + 1) % size];
    other.send({ type: 'roll' });
    assert.equal((await other.read('error')).reason, 'turn');

    let asker = first;
    let turn = start[0];
    let round = 1;
    while (turn.phase === 'roll') {
      assert.equal(turn.round, round);
      assert.ok(turn.turnNumber <= 10 * size, 'A player should have reached a room');
      const client = seats[asker];
      client.send({ type: 'solve', cards: solution });
      assert.equal((await client.read('error')).reason, 'turn');
      client.send({ type: 'roll' });
      const rolled = await update('turn');
      client.send({ type: 'solve', cards: solution });
      assert.equal((await client.read('error')).reason, 'turn');
      const { dice, die } = rolled[0];
      assert.equal(dice.length, 2);
      assert.ok(dice.every((d) => Number.isInteger(d) && d >= 1 && d <= 6));
      assert.equal(die, dice[0] + dice[1]);
      for (const view of rolled) assert.deepEqual(view.dice, dice);
      client.send({ type: 'roll' });
      assert.equal((await client.read('error')).reason, 'turn');
      client.send({ type: 'move', to: -1 });
      await client.read('error');
      // For six players, make sure the next seat cannot refute with the room.
      const avoid = size === 6 ? start[(asker + 1) % size].hand : [];
      const { from, to, path } = destination(rolled[0], avoid);
      client.send({ type: 'move', to });
      const moved = await update(to < 9 ? 'suggest' : 'review');
      for (const view of moved) {
        assert.equal(view.players.find((p) => p.id === view.turn).pos, to);
        // A long enough roll can cross a corridor between two nearby rooms.
        // Only a direct room-to-room step uses a secret passage.
        const passage = from < 9 && to < 9 && path.length === 1 ? { passage: true } : {};
        assert.deepEqual(view.move, { player: view.turn, from, to, path, ...passage });
        assert.deepEqual(view.log.at(-1), {
          type: 'move', player: view.turn, from, to, die, dice, round, turnNumber: turn.turnNumber, ...passage,
        });
      }
      turn = moved[0];
      // Complete one circuit first, including anyone who arrived on an early roll.
      if (turn.phase === 'suggest' && round > 1) break;
      client.send({ type: 'end' });
      [turn] = await update('roll');
      asker = (asker + 1) % size;
      if (asker === first) round++;
    }

    const { die, turnNumber } = turn;
    assert.deepEqual(turn.log.slice(0, size).map((event) => event.player), start.map((_, i) => start[(i + first) % size].me));
    assert.ok(turn.log.slice(0, size).every((event) => event.round === 1));
    assert.equal(turn.log[size].round, 2);
    const location = turn.move.to + 12;
    const order = Array.from({ length: size - 1 }, (_, i) => (asker + 1 + i) % size);
    // Nominate the next player's character and force a refutation. If all
    // weapons are in the asker's hand, use another player's suspect card.
    const others = order.flatMap((i) => start[i].hand);
    const weapon = others.find((card) => card >= 6 && card < 12);
    const suspect = weapon === undefined ? others.find((card) => card < 6) : turn.players[order[0]].character;
    const cards = [suspect, weapon ?? solution[1], location];
    if (size === 6) {
      // The middle three opponents hold nine cards, at most eight of them
      // rooms. Force a responder with other seats both before and after them.
      const known = order.slice(1, -1).flatMap((i) => start[i].hand).find((id) => id < 12);
      cards[0] = known < 6 ? known : solution[0];
      cards[1] = known < 6 ? solution[1] : known;
    }
    const summoned = turn.players.find((p) => p.character === cards[0]);
    const responder = order.find((i) => start[i].hand.some((id) => cards.includes(id)));
    const passed = order.slice(0, order.indexOf(responder)).map((i) => start[i].me);
    if (size === 6) assert.ok(passed.length >= 1 && passed.length <= 3);
    const choices = cards.filter((id) => start[responder].hand.includes(id));
    const [card] = choices;
    seats[asker].send({ type: 'ask', cards: cards.with(2, location === 12 ? 13 : 12) });
    await seats[asker].read('error');
    seats[asker].send({ type: 'ask', cards });
    for (const view of await update('show')) {
      assert.equal(view.turnNumber, turnNumber);
      assert.equal(view.round, round);
      assert.deepEqual(view.pending.passed, passed);
      assert.equal(view.pending.die, die);
      assert.deepEqual(view.pending.dice, turn.dice);
      assert.equal(view.pending.summoned, summoned?.id ?? null);
      assert.equal(view.pending.from, summoned?.pos ?? null);
      if (summoned) assert.equal(view.players.find((p) => p.id === summoned.id).pos, turn.move.to);
      assert.deepEqual(view.pending.cards, cards);
      assert.equal(view.pending.by, start[responder].me);
      assert.deepEqual(view.choices, view.me === start[responder].me ? choices : []);
    }
    seats[responder].send({ type: 'show', card });
    for (const view of await update('review')) {
      const last = view.log.at(-1);
      assert.equal(view.turnNumber, turnNumber);
      assert.equal(last.round, round);
      assert.equal(last.turnNumber, turnNumber);
      assert.deepEqual(last.passed, passed);
      assert.equal(last.die, die);
      assert.equal(last.by, start[responder].me);
      if ([start[asker].me, start[responder].me].includes(view.me)) assert.equal(last.seen, card);
      else assert.ok(last.seen == null);
    }

    const reconnect = responder === 0 ? asker : responder;
    const { token, socket } = seats[reconnect];
    socket.close();
    for (const view of await update('review', seats.filter((seat) => seat.socket !== socket))) {
      assert.equal(view.players.find((p) => p.id === start[reconnect].me).online, false);
    }
    seats[reconnect] = await connect(t, code, { type: 'resume', token });
    const resumed = (await update('review'))[reconnect];
    assert.equal(resumed.die, die);
    assert.equal(resumed.me, start[reconnect].me);
    assert.deepEqual(resumed.hand, start[reconnect].hand);
    assert.equal(resumed.log.at(-1).seen, card);
    assert.deepEqual(resumed.log.at(-1).passed, passed);

    // Check both possible outcomes of an accusation in the very same turn.
    let winner = asker;
    if (size !== 3) {
      winner = order[0];
      seats[asker].send({ type: 'solve', cards });
      for (const view of await update('roll')) {
        assert.equal(view.die, null);
        assert.equal(view.turnNumber, turnNumber + 1);
        assert.equal(view.round, winner === first ? round + 1 : round);
        assert.equal(view.log.at(-1).round, round);
        assert.equal(view.log.at(-1).turnNumber, turnNumber);
        assert.equal(view.players.find((p) => p.id === start[asker].me).out, true);
        assert.equal(view.turn, start[winner].me);
        assert.deepEqual(view.solution, view.me === start[asker].me ? solution : null);
      }
      // Replacing the accuser's socket keeps the private reveal on that seat.
      const previous = seats[asker];
      const replaced = once(previous.socket, 'close');
      seats[asker] = await connect(t, code, { type: 'resume', token: previous.token });
      assert.equal((await replaced)[0].code, 4001);
      for (const view of await update('roll')) {
        assert.deepEqual(view.solution, view.me === start[asker].me ? solution : null);
      }
    }
    if (winner !== asker) {
      seats[winner].send({ type: 'roll' });
      const [rolled] = await update('turn');
      const { to } = destination(rolled);
      seats[winner].send({ type: 'move', to });
      if (to < 9) {
        await update('suggest');
        seats[winner].send({ type: 'skip-suggestion' });
      }
      await update('review');
    }
    seats[winner].send({ type: 'solve', cards: solution });
    for (const [i, seat] of seats.entries()) {
      const result = await seat.read('finished');
      assert.deepEqual(result, {
        type: 'finished', winner: start[0].players[winner].name, won: i === winner,
        reason: 'solved', solution,
      });
    }
    await connect(t, code, { type: 'resume', token: seats[0].token }, 'missing');
    await connect(t, code, { type: 'join', name: 'New' }, 'missing');
  });
}

test('reconnected guests keep a selected seat, cast and host options across the deal', { timeout: 15000 }, async t => {
  const owner = await connect(t, 'new', { type: 'create', name: 'Host', size: 3, settings: { autoMarks: false } });
  await owner.read('state');
  let guest = await connect(t, owner.code, { type: 'join', name: 'Guest' });
  const both = async () => Promise.all([owner.read('state'), guest.read('state')]);
  const [lobby] = await both();
  assert.equal(lobby.settings.autoMarks, false);
  assert.equal(new Set(lobby.players.map(p => p.character)).size, 2);
  guest.send({ type: 'configure', settings: { autoMarks: true } });
  assert.equal((await guest.read('error')).reason, 'host');
  owner.send({ type: 'configure', settings: { showHistory: false } });
  await both();
  guest.send({ type: 'seat', to: 2 });
  await both();
  guest.send({ type: 'character', to: 'random' });
  const [latest] = await both();
  const chosen = latest.players[1].character;
  assert.notEqual(chosen, lobby.players[1].character);
  guest.socket.close();
  assert.equal((await owner.read('state')).players[1].online, false);
  guest = await connect(t, owner.code, { type: 'resume', token: guest.token });
  for (const state of await both()) {
    assert.deepEqual(state.settings, { difficulty: 'normal', autoMarks: false, showHistory: false });
    assert.equal(state.players[1].character, chosen);
    assert.equal(state.players[1].chair, 2);
  }
  owner.send({ type: 'bot' });
  await both();
  owner.send({ type: 'start' });
  for (const state of await both()) {
    assert.equal(state.players[2].character, chosen);
    assert.equal(state.players[2].id, 1);
    assert.equal(state.phase, 'roll');
  }
  owner.send({ type: 'configure', settings: { autoMarks: true } });
  assert.equal((await owner.read('error')).reason, 'started');
  guest.send({ type: 'seat', to: 0 });
  assert.equal((await guest.read('error')).reason, 'started');
});

test('six live clients can ping, drop five seats and resume the same roll in reverse order', { timeout: 20000 }, async t => {
  const host = await connect(t, 'new', { type: 'create', name: 'A', size: 6 });
  const seats = [host];
  const update = () => Promise.all(seats.map(client => client.read('state')));
  await update();
  for (const name of ['B', 'C', 'D', 'E', 'F']) {
    seats.push(await connect(t, host.code, { type: 'join', name }));
    await update();
  }
  host.send({ type: 'start' });
  const start = await update();
  seats[start[0].turn].send({ type: 'roll' });
  const snapshot = await update();
  const heartbeat = () => Promise.all(seats.map(async client => {
    client.socket.send('ping');
    await client.read('pong');
  }));
  await heartbeat();
  const away = [];
  while (seats.length > 1) {
    const client = seats.shift();
    away.push(client);
    const closed = once(client.socket, 'close', { signal: AbortSignal.timeout(3000) });
    client.socket.close(4007, 'Page hidden');
    const states = await update();
    assert.ok(states.every(state => state.players.filter(p => p.online).length === seats.length));
    const [event] = await closed;
    assert.equal(event.code, 4007);
    assert.equal(event.wasClean, true);
  }
  await heartbeat();
  let resumed;
  for (const { code, token } of away.reverse()) {
    seats.unshift(await connect(t, code, { type: 'resume', token }));
    resumed = await update();
  }
  await heartbeat();
  assert.equal(resumed[0].host, 5);
  for (const [index, state] of resumed.entries()) {
    const before = snapshot[index];
    for (const key of ['code', 'me', 'phase', 'gameId', 'turn', 'hand', 'dice', 'players', 'idleAt']) {
      assert.deepEqual(state[key], before[key], key);
    }
  }
  seats[5].send({ type: 'close' });
  await Promise.all(seats.map(client => client.read('closed')));
  await connect(t, host.code, { type: 'resume', token: host.token }, 'missing');
});

test('a refresh preserves a single occupied room and its last deliberate exit releases it', { timeout: 10000 }, async t => {
  const owner = await connect(t, 'new', { type: 'create', name: 'Solo host', size: 3 });
  const before = await owner.read('state');
  for (const code of [4007, 1000]) {
    const client = code === 4007 ? owner : await connect(t, owner.code, { type: 'resume', token: owner.token });
    if (client !== owner) {
      const state = await client.read('state');
      assert.deepEqual(state.players, before.players);
      assert.equal(state.idleAt, before.idleAt);
    }
    const closed = once(client.socket, 'close', { signal: AbortSignal.timeout(3000) });
    client.socket.close(code);
    const [event] = await closed;
    assert.equal(event.code, code);
    assert.equal(event.wasClean, true);
  }
  await connect(t, owner.code, { type: 'resume', token: owner.token }, 'missing');
});

test('only the human host can advance computer seats', { timeout: 15000 }, async (t) => {
  const owner = await connect(t, 'new', { type: 'create', name: 'Ada', size: 3 });
  await owner.read('state');
  owner.send({ type: 'bot' });
  const first = await owner.read('state');
  assert.equal(first.players.length, 2);
  owner.send({ type: 'bot' });
  const full = await owner.read('state');
  assert.equal(full.players.filter((p) => p.bot && p.online).length, 2);
  await connect(t, owner.code, { type: 'resume' }, 'expired');
  owner.send({ type: 'remove', id: full.players[2].id });
  assert.equal((await owner.read('state')).players.length, 2);
  const guest = await connect(t, owner.code, { type: 'join', name: 'Hugo' });
  await guest.read('state');
  await owner.read('state');
  guest.send({ type: 'advance' });
  assert.equal((await guest.read('error')).reason, 'host');

  // The next seat is a bot. Hosting must pass to the remaining human instead.
  owner.send({ type: 'leave' });
  await owner.read('left');
  const inherited = await guest.read('state');
  assert.equal(inherited.host, inherited.me);
  async function move(type, payload) {
    guest.send({ type, ...payload });
    return guest.read('state');
  }
  await move('bot');
  let start = await move('start');
  for (let i = 0; i < 12 && start.turn !== start.me; i++) {
    start = start.pending?.by === start.me ? await move('show', { card: start.choices[0] }) : await move('advance');
  }
  assert.equal(start.turn, start.me);
  guest.send({ type: 'advance' });
  assert.equal((await guest.read('error')).reason, 'turn');
  const { to } = destination(await move('roll'));
  let state = await move('move', { to });
  if (state.phase === 'suggest') state = await move('ask', { cards: [0, 6, to + 12] });
  if (state.phase === 'show') state = await move('advance');
  assert.equal(state.phase, 'review');
  const bot = await move('end');
  assert.equal(bot.phase, 'roll');
  assert.ok(bot.players.find((p) => p.id === bot.turn).bot);
  assert.equal((await move('advance')).phase, 'turn');
  state = await move('advance');
  assert.equal(state.move.player, bot.turn);
  if (state.phase === 'suggest') state = await move('advance');
  if (state.phase === 'show') {
    if (state.pending.by === state.me) {
      guest.send({ type: 'advance' });
      assert.equal((await guest.read('error')).reason, 'turn');
      state = await move('show', { card: state.choices[0] });
    } else {
      state = await move('advance');
      assert.ok(state.log.at(-1).seen == null);
    }
  }
  assert.equal(state.phase, 'review');
  if (state.move.to < 9) assert.equal(state.log.at(-1).player, bot.turn);
});
