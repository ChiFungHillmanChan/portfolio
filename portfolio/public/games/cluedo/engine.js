import { PASSAGE, mapFor } from './map.js';
import { CARD_IDS, deduce, markKey } from './deduction.js';

// The player ID is stable even when someone changes seats before the deal.
const groups = [[0, 5], [6, 11], [12, 20]];
const botNames = ['Iris', 'Noah', 'Theo', 'Zoe', 'Owen', 'Mia'];
export const DEFAULT_SETTINGS = Object.freeze({ difficulty: 'normal', autoMarks: true, showHistory: true });
export const SOLO_DIFFICULTIES = Object.freeze(['easy', 'normal', 'hard']);
const errors = {
  invalid: 'Check your name, player count or selection.',
  missing: 'Room not found. Check the room code.',
  comingSoon: 'This board is coming soon.',
  expired: 'Your seat is no longer available.',
  duplicate: 'Someone in this room already has that name.',
  full: 'All seats are taken.',
  taken: 'That choice is no longer available.',
  capacity: 'All five rooms are in use. Join an existing room or try again later.',
  dailyLimit: 'Today’s room limit has been reached. Join a room or play solo until 00:00 UTC.',
  verification: 'Verification failed or expired. Please try again.',
  rateLimited: 'Too many attempts. Please wait a moment and try again.',
  started: 'This game has already started.',
  host: 'Only the host can do that.',
  hostKey: 'Enter a valid host key to open a room.',
  waiting: 'Wait for every seat to be filled and online.',
  turn: 'That action is unavailable right now.',
  range: 'Choose a reachable destination on the board.',
  offline: 'Only disconnected players can be skipped or removed.',
  busy: 'Please try again in a moment.',
};

export class RoomError extends Error {
  constructor(reason) {
    super(errors[reason]);
    this.reason = reason;
  }
}

export function check(ok, reason = 'invalid') {
  if (!ok) throw new RoomError(reason);
}

function randomBelow(limit) {
  const value = new Uint32Array(1);
  const bound = Math.floor(2 ** 32 / limit) * limit;
  do crypto.getRandomValues(value); while (value[0] >= bound);
  return value[0] % limit;
}

export function roomCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  return Array.from({ length: 6 }, () => letters[randomBelow(letters.length)]).join('');
}

function startingPosition(room, character) {
  return { character, pos: mapFor(room.scene).STARTS[character], out: false, hand: [] };
}

// The studio playtest used a 24 × 25 grid after the nine room IDs. The
// redesigned streets have their own IDs. History still describes the old turn.
const oldStudioTile = pos => pos >= 9 && pos <= 608;

// Upgrade saved rooms without redealing or invalidating anyone's reconnect token.
export function restoreBoard(room) {
  let restored = false;
  if (room.scene === undefined) {
    room.scene = 'manor';
    restored = true;
  }
  for (const [index, p] of room.players.entries()) {
    if (p.chair === undefined) {
      p.chair = index;
      restored = true;
    }
    if (p.character === undefined) {
      p.character = p.id;
      restored = true;
    }
    if (room.scene === 'studio' && oldStudioTile(p.pos)) {
      p.pos = mapFor(room.scene).STARTS[p.character];
      restored = true;
    }
  }
  const { move } = room;
  if (room.scene === 'studio' && move &&
      (oldStudioTile(move.from) || oldStudioTile(move.to) || move.path?.some(oldStudioTile))) {
    room.move = null;
    restored = true;
  }
  if (room.round !== undefined) return restored;
  if (room.dice === undefined) {
    const { STARTS } = mapFor(room.scene);
    for (const player of room.players) {
      const moved = room.pending?.player === player.id ||
        room.log.some(entry => entry.type === 'ask' && entry.player === player.id);
      player.pos = moved && Number.isInteger(player.car) ? player.car - 12 : STARTS[player.id];
      delete player.car;
      delete player.passes;
    }
    room.move = null;
    room.dice = null;
    room.die = null;
    if (room.phase === 'turn') room.phase = 'roll';
  }
  room.first = room.log[0]?.player ?? room.turn;
  room.round = room.gameId ? 1 : 0;
  let previous = null;
  let turnNumber = 0;
  for (const entry of room.log) {
    if (previous !== null && seat(room, entry.player) < seat(room, previous)) room.round++;
    if (entry.player !== previous) turnNumber++;
    previous = entry.player;
    Object.assign(entry, { turnNumber, round: room.round });
    if (entry.type === 'ask') entry.passed = passedPlayers(room, entry);
  }
  if (room.turn !== null && previous !== null && seat(room, room.turn) < seat(room, previous)) room.round++;
  if (room.pending) room.pending.passed = passedPlayers(room, room.pending);
  return true;
}

function settingsFor(code, changes, previous = DEFAULT_SETTINGS) {
  check(changes && typeof changes === 'object' && !Array.isArray(changes));
  check(Object.keys(changes).every(key => Object.hasOwn(DEFAULT_SETTINGS, key)));
  const { difficulty, autoMarks, showHistory } = { ...previous, ...changes };
  // The Worker assigns a nonempty code before it reads any host options.
  check(code === '' ? SOLO_DIFFICULTIES.includes(difficulty) : difficulty === 'normal');
  check(typeof autoMarks === 'boolean' && typeof showHistory === 'boolean');
  return { difficulty, autoMarks, showHistory };
}

export function createRoom(code, size, settings = DEFAULT_SETTINGS, scene = 'manor') {
  check(Number.isInteger(size) && size >= 3 && size <= 6);
  check(scene === 'manor' || scene === 'studio');
  return {
    code, size, scene, settings: settingsFor(code, settings), players: [], host: 0,
    phase: 'lobby', gameId: null, turn: null, solution: null, pending: null,
    first: null, round: 0, turnNumber: 0, dice: null, die: null, move: null,
    winner: null, winReason: null, log: [],
  };
}

function nameTaken(room, name) {
  return room.players.some(p => p.name.toLowerCase() === name.toLowerCase());
}

export function addPlayer(room, name, bot = false) {
  check(room.phase === 'lobby', 'started');
  check(room.players.length < room.size, 'full');
  check(typeof name === 'string');
  name = name.trim().normalize('NFC');
  check(name && name.length <= 20 && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(name));
  check(!nameTaken(room, name), 'duplicate');
  let id = 0;
  while (room.players.some(p => p.id === id)) id++;
  const chair = [...Array(room.size).keys()].find(n => !room.players.some(p => p.chair === n));
  const available = [...mapFor(room.scene).STARTS.keys()].filter(n => !room.players.some(p => p.character === n));
  const character = available[randomBelow(available.length)];
  const player = { id, chair, name, bot, ...startingPosition(room, character) };
  if (!bot) player.token = crypto.randomUUID();
  room.players.push(player);
  room.players.sort((a, b) => a.chair - b.chair);
  return player;
}

// An empty seat, an unused portrait or a computer's choice is available at once.
// A human trade needs both players to agree to the same pair of values.
export function freeChoices(room, type) {
  const field = type === 'seat' ? 'chair' : 'character';
  const options = type === 'seat' ? room.size : mapFor(room.scene).STARTS.length;
  return [...Array(options).keys()].filter(value => !room.players.some(p => !p.bot && p[field] === value));
}

function clearOffers(room, id) {
  for (const p of room.players) {
    if (p.id === id || p.offer?.to === id) delete p.offer;
  }
}

function choosePlace(room, player, action, online) {
  const { type } = action;
  const { STARTS } = mapFor(room.scene);
  const field = type === 'seat' ? 'chair' : 'character';
  const limit = type === 'seat' ? room.size : STARTS.length;
  let to = action.to;
  if (to === 'random') {
    const open = freeChoices(room, type);
    check(open.length, 'taken');
    to = open[randomBelow(open.length)];
  }
  check(Number.isInteger(to) && to >= 0 && to < limit && to !== player[field]);
  const other = room.players.find(p => p[field] === to);
  if (action.ask !== undefined || action.accept !== undefined) {
    check(other && !other.bot && online.has(other.id), 'taken');
    if (action.ask === other.id) {
      player.offer = { type, to: other.id, give: player[field], want: to };
      return;
    }
    const offer = other.offer;
    check(action.accept === other.id && offer?.to === player.id && offer.type === type &&
      offer.give === to && offer.want === player[field], 'taken');
  } else {
    check(!other || other.bot, 'taken');
  }
  clearOffers(room, player.id);
  if (other) {
    clearOffers(room, other.id);
    other[field] = player[field];
    if (type === 'character') other.pos = STARTS[other.character];
  }
  player[field] = to;
  if (type === 'character') player.pos = STARTS[to];
  else room.players.sort((a, b) => a.chair - b.chair);
}

export function transferHost(room, online) {
  for (const p of room.players) {
    if (p.offer && (!online.has(p.id) || !online.has(p.offer.to))) delete p.offer;
  }
  if (!online.has(room.host)) {
    const humans = room.players.filter(p => !p.bot);
    const next = humans.find(p => online.has(p.id)) || humans[0];
    room.host = next?.id ?? null;
  }
}

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomBelow(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function start(room) {
  room.gameId = crypto.randomUUID();
  for (const p of room.players) {
    delete p.offer;
    Object.assign(p, startingPosition(room, p.character));
  }
  room.solution = groups.map(([min, max]) => min + randomBelow(max - min + 1));
  const deck = CARD_IDS.filter(card => !room.solution.includes(card));
  shuffle(deck).forEach((card, i) => room.players[i % room.size].hand.push(card));
  // Pick once, independently of the host, so all wheels land on the same seat.
  room.first = room.players[randomBelow(room.size)].id;
  room.round = 1;
  beginTurn(room, room.first);
}

// The original first player's place anchors every round, even after a host transfer
// or elimination. Seat IDs can be out of order after a lobby replacement.
function seat(room, id) {
  const start = room.players.findIndex(p => p.id === room.first);
  const index = room.players.findIndex(p => p.id === id);
  return (index - start + room.size) % room.size;
}

function clockwise(room, from = room.turn) {
  const next = room.players.findIndex(p => p.id === from) + 1;
  return [...room.players.slice(next), ...room.players.slice(0, next - 1)];
}

function passedPlayers(room, { player, by }) {
  const passed = [];
  for (const p of clockwise(room, player)) {
    if (p.id === by) break;
    passed.push(p.id);
  }
  return passed;
}

function beginTurn(room, id) {
  room.turn = id;
  room.turnNumber++;
  room.phase = 'roll';
  room.die = null;
  room.dice = null;
  room.move = null;
}

function nextTurn(room) {
  const next = clockwise(room).find(p => !p.out).id;
  if (seat(room, next) < seat(room, room.turn)) room.round++;
  beginTurn(room, next);
}

function log(room, entry) {
  // Keep reconnect snapshots bounded without cutting a round in half.
  if (room.log.length >= 256) {
    const oldest = room.log[0].round;
    room.log = room.log.filter(e => e.round !== oldest);
  }
  room.log.push({ ...entry, round: room.round, turnNumber: room.turnNumber });
}

function matches(player, cards) {
  // The question is always ordered person, weapon, room. Hands are shuffled.
  return cards.filter(card => player.hand.includes(card));
}

function reveal(room, card) {
  log(room, { type: 'ask', ...room.pending, seen: card });
  room.pending = null;
  room.phase = 'review';
}

function occupied(players, id) {
  return players.filter(p => p.id !== id).map(p => p.pos);
}

function movePlayer(room, player, to) {
  const from = player.pos;
  check(Number.isInteger(to), 'range');
  const move = { player: player.id, from, to };
  if (PASSAGE[from] === to) move.passage = true;
  const options = mapFor(room.scene).routes(from, room.die, occupied(room.players, player.id));
  check(to !== from && options.has(to), 'range');
  const path = options.get(to);
  room.move = { ...move, path };
  log(room, { type: 'move', ...move, die: room.die, dice: room.dice });
  player.pos = to;
  room.phase = to < 9 ? 'suggest' : 'review';
}

function investigate(room, player, cards) {
  check(cards[2] === player.pos + 12);
  const suspect = room.players.find(p => p.character === cards[0]);
  const from = suspect?.pos ?? null;
  if (suspect) suspect.pos = player.pos;
  // Eliminated players still hold clues and must answer.
  const by = clockwise(room).find(p => matches(p, cards).length)?.id ?? null;
  room.pending = {
    player: player.id, cards, by, die: room.die, dice: room.dice, summoned: suspect?.id ?? null, from,
  };
  room.pending.passed = passedPlayers(room, room.pending);
  if (by === null) reveal(room, null);
  else room.phase = 'show';
}

function solve(room, player, cards) {
  const correct = cards.every((card, i) => card === room.solution[i]);
  log(room, { type: 'solve', player: player.id, cards, correct });
  if (!correct) player.out = true;
  const remaining = room.players.filter(p => !p.out);
  if (!correct && remaining.length > 1) return nextTurn(room);
  room.winner = correct ? player.id : remaining[0].id;
  room.winReason = correct ? 'solved' : 'last';
  room.phase = 'finished';
  room.turn = null;
}

function computerDestination(state, from, targets) {
  const blocked = occupied(state.players, state.me);
  // One breadth-first search lists available rooms in order of distance.
  const options = mapFor(state.scene).routes(from, Infinity, blocked);
  const step = path => path[Math.min(path.length, state.die) - 1];
  // If the sole remaining lead is here, leave by a door and return on a later turn.
  const exit = [...options.keys()].find(pos => pos >= 9);
  if (targets.length === 1 && targets[0] === from && exit != null) return exit;
  let fallback;
  for (const [to, path] of options) {
    if (targets.includes(to)) return step(path);
    if (to < 9 && !fallback) fallback = path;
  }
  // If all target doors are blocked, use another room to summon a blocker.
  return fallback ? step(fallback) : exit;
}

// A computer player receives the same private view as a human. A card nobody
// could disprove is conclusive only when this player asked and doesn't hold it.
function computerMove(state) {
  if (state.phase === 'roll') return { type: 'roll' };
  const easy = state.settings.difficulty === 'easy';
  const hard = state.settings.difficulty === 'hard';
  if (state.phase === 'show') {
    if (easy) return { type: 'show', card: state.choices[randomBelow(state.choices.length)] };
    const previous = state.log.find(e => e.type === 'ask' && e.player === state.pending.player &&
      e.by === state.me && state.choices.includes(e.seen));
    return { type: 'show', card: previous?.seen ?? state.choices[0] };
  }
  const known = new Set(state.hand);
  const certain = [];
  for (const entry of state.log) {
    if (entry.type !== 'ask') continue;
    if (Number.isInteger(entry.seen)) known.add(entry.seen);
    if (entry.player === state.me && entry.by === null) {
      entry.cards.forEach((card, i) => {
        if (!known.has(card)) certain[i] = card;
      });
    }
  }
  // Hard also reads passes and public answers, just as the notebook does.
  // The human's choice of writing aids never affects computer knowledge.
  const evidence = hard ? deduce(state) : null;
  const candidates = groups.map(([min, max], i) => {
    if (certain[i] !== undefined) return [certain[i]];
    const options = CARD_IDS.slice(min, max + 1).filter(card => !known.has(card) && !evidence?.owners.has(card));
    const excludedByAll = evidence && options.find(card =>
      state.players.every(p => evidence.marks.get(markKey(card, p.id)) === '×'));
    return excludedByAll == null ? options : [excludedByAll];
  });
  const solved = candidates.every(options => options.length === 1);
  if (solved && state.phase === 'suggest') return { type: 'skip-suggestion' };
  if (solved && canAccuse(state, state.me)) {
    return { type: 'solve', cards: candidates.map(options => options[0]) };
  }
  if (state.phase === 'review') return { type: 'end' };
  const me = state.players.find(p => p.id === state.me);
  const [suspects, tools, rooms] = candidates;
  const targets = rooms.map(card => card - 12);
  if (state.phase === 'turn') {
    const to = computerDestination(state, me.pos, targets);
    return to == null ? { type: 'end' } : { type: 'move', to };
  }
  // Easy sometimes revisits a lead. Only proven conclusions can trigger an accusation.
  const pick = (choices, first) => easy && choices.length > 1 && randomBelow(3) === 0
    ? first + randomBelow(6) : choices[randomBelow(choices.length)];
  let suspect = pick(suspects, 0);
  if (!targets.includes(me.pos)) {
    const path = mapFor(state.scene).routeTo(me.pos, targets[0], []);
    const blocker = state.players.find(p => p.pos >= 9 && path.includes(p.pos));
    if (blocker) suspect = blocker.character;
  }
  return {
    type: 'ask',
    cards: [suspect, pick(tools, 6), me.pos + 12],
  };
}

// Starting a turn clears the previous roll and path. An old review screen
// or a delayed socket message cannot be used to accuse on a fresh turn.
export function canAccuse(room, seat) {
  return room.phase === 'review' && room.turn === seat &&
    room.die > 0 && room.dice?.length === 2 && room.move?.player === seat &&
    room.move.from !== room.move.to && room.move.path?.length > 0;
}

export function act(room, player, action, online) {
  check(room.phase !== 'finished', 'expired');
  const { type, cards, card } = action;
  const host = player.id === room.host;
  const lobby = room.phase === 'lobby';
  const playing = ['roll', 'turn', 'suggest', 'review'].includes(room.phase);
  switch (type) {
    case 'character':
    case 'seat':
      check(lobby, 'started');
      return choosePlace(room, player, action, online);
    case 'decline': {
      check(lobby, 'started');
      const other = room.players.find(p => p.id === action.from);
      check(other?.offer && (other.id === player.id || other.offer.to === player.id), 'taken');
      delete other.offer;
      return;
    }
    case 'configure':
      check(host, 'host');
      check(lobby, 'started');
      room.settings = settingsFor(room.code, action.settings, room.settings);
      return;
    case 'bot':
      check(host, 'host');
      addPlayer(room, botNames.find(name => !nameTaken(room, name)), true);
      return;
    case 'advance': {
      check(host, 'host');
      const actor = room.players.find(p => p.id === (room.pending?.by ?? room.turn));
      check(actor?.bot, 'turn');
      // Exactly one validated action per host request, including while the host watches.
      return act(room, actor, computerMove(view(room, actor, online)), online);
    }
    case 'leave':
    case 'remove': {
      check(lobby, 'started');
      const id = type === 'leave' ? player.id : action.id;
      if (type === 'remove') {
        check(host, 'host');
        check(!online.has(id), 'offline');
      }
      const index = room.players.findIndex(p => p.id === id);
      check(index >= 0);
      clearOffers(room, id);
      room.players.splice(index, 1);
      if (id === room.host) room.host = null;
      transferHost(room, online);
      if (room.host === null) room.players = [];
      return;
    }
    case 'start':
      check(host, 'host');
      check(lobby, 'started');
      check(room.players.length === room.size && room.players.every(p => p.bot || online.has(p.id)), 'waiting');
      return start(room);
    case 'roll':
      check(room.phase === 'roll' && room.turn === player.id, 'turn');
      room.dice = [randomBelow(6) + 1, randomBelow(6) + 1];
      room.die = room.dice[0] + room.dice[1];
      room.phase = 'turn';
      return;
    case 'passage':
      // Older clients may send this shortcut before a roll.
      throw new RoomError('turn');
    case 'move':
      check(room.turn === player.id && room.phase === 'turn', 'turn');
      return movePlayer(room, player, action.to);
    case 'skip-suggestion':
      check(room.turn === player.id && room.phase === 'suggest', 'turn');
      room.phase = 'review';
      return;
    case 'ask':
    case 'solve':
      check(room.turn === player.id && (type === 'ask' ? room.phase === 'suggest' : canAccuse(room, player.id)), 'turn');
      check(Array.isArray(cards) && cards.length === 3 && groups.every(([min, max], i) =>
        Number.isInteger(cards[i]) && cards[i] >= min && cards[i] <= max));
      if (type === 'ask') return investigate(room, player, cards);
      return solve(room, player, cards);
    case 'show':
      check(room.phase === 'show' && room.pending.by === player.id, 'turn');
      check(matches(player, room.pending.cards).includes(card));
      return reveal(room, card);
    case 'end':
      check(room.turn === player.id, 'turn');
      if (room.phase === 'turn') {
        check(!mapFor(room.scene).routes(player.pos, room.die, occupied(room.players, player.id)).size, 'turn');
        log(room, { type: 'blocked', player: player.id, die: room.die, dice: room.dice });
      } else {
        check(room.phase === 'review' || room.phase === 'suggest', 'turn');
      }
      return nextTurn(room);
    case 'skip':
      if (room.phase === 'show') {
        const { by, cards } = room.pending;
        const responder = room.players.find(p => p.id === by);
        check(!responder.bot && !online.has(by), 'offline');
        const answers = matches(responder, cards);
        return reveal(room, answers[randomBelow(answers.length)]);
      }
      check(playing, 'turn');
      check(!room.players.find(p => p.id === room.turn).bot && !online.has(room.turn), 'offline');
      log(room, { type: 'skip', player: room.turn });
      return nextTurn(room);
    default:
      throw new RoomError('invalid');
  }
}

// Explicit projections keep all tokens, other hands and unrevealed clues off the wire.
export function view(room, player, online) {
  const { code, size, gameId, host, phase, turn, pending, winner, winReason } = room;
  const me = player.id;
  return {
    type: 'state', code, size, gameId, host, me, phase, first: room.first, turn, pending, winner, winReason,
    scene: room.scene ?? 'manor', settings: { ...(room.settings || DEFAULT_SETTINGS) },
    dice: room.dice, die: room.die, move: room.move, round: room.round, turnNumber: room.turnNumber,
    // Only an incorrect accusation marks this authenticated seat out of play.
    solution: phase === 'finished' || player.out ? room.solution : null,
    hand: player.hand,
    choices: pending?.by === me ? matches(player, pending.cards) : [],
    players: room.players.map(({ id, name, bot, chair, character, pos, out, hand, offer }) => ({
      id, name, bot, chair, character, pos, out, count: hand.length, online: bot || online.has(id),
      ...(offer && (id === me || offer.to === me) ? { offer: { ...offer } } : {}),
    })),
    log: room.log.map(entry => {
      if (entry.type !== 'ask' || entry.player === me || entry.by === me) return entry;
      const { seen, ...publicEntry } = entry;
      return publicEntry;
    }),
  };
}

// Only the transient result travels after a match. It cannot rehydrate a room.
export function verdict(room, player) {
  return {
    type: 'finished',
    winner: room.players.find(p => p.id === room.winner)?.name ?? null,
    won: room.winner === player.id,
    reason: room.winReason ?? 'miss',
    // The winning accusation equals the solution. On a last-survivor win
    // the final public guess differs and would be absent from the local log.
    ...(room.winReason === 'last' && room.log.at(-1)?.type === 'solve' ?
      { lastGuess: room.log.at(-1).cards } : {}),
    solution: room.solution,
  };
}
