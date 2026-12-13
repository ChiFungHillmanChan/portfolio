import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { openCardLive, closeCardLive, cardRoundInFlight } from '../blackjack-live.js';
import { makeDeck, validateSeats } from '../blackjack-rules.js';
import { getTable } from '../../js/wallet/table-config.js';
import { createWalletClient } from '../../js/wallet/wallet-client.js';

const flush = () => new Promise(resolve => setImmediate(resolve));
const find = selector => document.querySelector(selector);
const chip = amount => find(`button[aria-label="${amount} chips"]`).click();
const seat = index => find(`button[data-seat="${index}"]`).click();
const bet = (id = 'main') => find(`button[data-spot="${id}"]`).click();
const deal = () => find('.bj3-deal');
const action = name => [...document.querySelectorAll('#bjActions button')]
  .find(button => button.textContent.trim().toUpperCase().startsWith(name));

// Choose the first Fisher–Yates swaps for the scripted draws. Prefer
// spades so the short side-bet fixtures have known suits.
function scriptShoe(t, ranks) {
  const cards = Array.from({ length: 6 }, makeDeck).flat();
  const swaps = ranks.map(rank => {
    let index = cards.findIndex(card => card.r === rank && card.s === 0);
    if (index < 0) index = cards.findIndex(card => card.r === rank);
    assert.notEqual(index, -1);
    cards[index] = cards.at(-1);
    cards.pop();
    return index;
  });
  let draw = 0;
  t.mock.method(crypto, 'getRandomValues', out => {
    out[0] = swaps[draw++] ?? 0;
    return out;
  });
  return () => { draw = 0; };
}

async function session(t, ranks, {
  game = 'blackjack', gameId = game + '-micro', balance = 5000, loseFirstResponse = false,
} = {}) {
  const dom = new JSDOM('<body></body>', { url: 'https://casino.test/lobby-3d/' });
  const { window } = dom;
  Object.assign(globalThis, {
    window, document: window.document,
    MutationObserver: window.MutationObserver, ResizeObserver: class { observe() {} disconnect() {} },
  });
  // Some Node releases expose storage through a getter without a setter.
  for (const name of ['sessionStorage', 'localStorage']) {
    Object.defineProperty(globalThis, name, { configurable: true, value: window[name] });
  }
  t.after(() => { closeCardLive(); window.close(); });

  // Real table, shoe, card meshes and chip stacks. Skip wall-clock delays,
  // rendering and canvas drawing, and finish each animation in one frame.
  let now = 0;
  const performance = { now: () => now += 1000 };
  const context = vm.createContext({ console, clearTimeout, performance, requestAnimationFrame: fn => fn(performance.now()) });
  const load = file => vm.runInContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), context);
  load('vendor/three-0.149.0.min.js');
  for (const file of ['logic/layouts', 'logic/hand-paths', 'engine/tween', 'engine/assets', 'engine/cards',
    'engine/chips3d', 'engine/shoe-motion', 'engine/table-motion', 'logic/baccarat-roads',
    'floor/baccarat-motion', 'floor/tables/' + game + '-table']) {
    load('src/' + file + '.js');
  }
  const { CASINO: C, THREE } = context;
  const settlements = [], collections = [];
  const createStacks = C.chips.createBetStacks;
  C.chips.createBetStacks = (...args) => {
    const stacks = createStacks(...args), settle = stacks.settle;
    stacks.settle = (...call) => { settlements.push(call); return settle(...call); };
    return stacks;
  };
  const collect = C.tableMotion.collect;
  C.tableMotion.collect = (...args) => {
    collections.push(Array.from(args[2], mesh => mesh.userData.seat));
    return collect(...args);
  };
  Object.assign(globalThis, { CASINO: C, THREE });
  C.assets.canvasTexture = () => new THREE.Texture();
  const rig = C.floor.tables[game]();
  C.floor[game + 'Rigs'] = new Map([['live', rig]]);
  const views = [];
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1600, height: 900 });
  const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.05, 120);
  function tapMain(index) {
    const [x, , z] = rig.userData.bj.spotLocal(index, 'main');
    const hit = new THREE.Vector3(x, rig.userData.bj.feltY, z).project(camera);
    canvas.dispatchEvent(new window.MouseEvent('click', { clientX: 800 * (1 + hit.x), clientY: 450 * (1 - hit.y) }));
  }
  C.world = { anchorById: () => null };
  C.app = {
    player: { x: 1.9, z: 0.4 }, camera, renderer: { domElement: canvas }, scene: new THREE.Scene(),
    REDUCED: true, roomGen: 1, onFrame: fn => fn(), offFrame() {}, banner() {},
    async glideTo([x, , z], look, ms, { eyeY = 1.65 } = {}) {
      camera.position.set(x, eyeY, z);
      camera.lookAt(...look);
      camera.updateMatrixWorld();
      views.push({ x, look, distance: camera.position.distanceTo(new THREE.Vector3(...look)) });
    },
  };
  t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
  if (game === 'baccarat') {
    // Stub the scoreboard canvas redraw and script the first physical deal.
    rig.userData.bac.pushRound = round => rig.userData.bac.rounds.push(round);
    C.baccaratRoads.buildShoe = () => [...ranks.map(r => ({ r, s: 0 })), ...makeDeck()];
  }
  const rewind = game === 'blackjack' && scriptShoe(t, ranks);

  let nextId = 0;
  const bets = [], payouts = [];
  const open = async (confirmed, user = 'player') => {
    const walletClient = createWalletClient({
      storage: window.localStorage, randomId: () => String(++nextId),
      async post(path, payload) {
        if (path === 'wallet-get' && confirmed) {
          return { status: 200, body: { ok: true, balance, openRounds: { [gameId]: confirmed } } };
        }
        if (path === 'wallet-bet') {
          bets.push(payload);
          if (loseFirstResponse && bets.length === 1) return { status: 0 };
        }
        if (path === 'wallet-payout') payouts.push(payload.payout);
        return { status: 200, body: { ok: true, balance } };
      },
    });
    await walletClient.load();
    if (rewind) rewind();
    openCardLive({ game, table: { id: 'live', gameId, tierName: 'Test' },
      walletClient, getUserId: () => user });
    await flush();
  };
  await open();
  const { shoe, discard, bac } = rig.userData;
  return { open, bets, payouts, views, tapMain, settlements, collections,
    shoe: shoe.userData, discard: discard.userData, rounds: bac?.rounds };
}

const sixNaturals = [14, 14, 14, 14, 14, 14, 9, 10, 10, 10, 10, 10, 10];
const betAll = h => { for (let i = 0; i < 6; i++) h.tapMain(i); };

test('all six circles on the felt accept wagers and resolve together', async t => {
  const h = await session(t, sixNaturals);
  h.tapMain(0); h.tapMain(5);
  find('.bj3-clear').click();
  assert.ok(deal().disabled);
  betAll(h);
  h.tapMain(2); find('.bj3-undo').click();
  deal().click(); await flush();
  assert.deepEqual(h.bets.map(call => call.bets), [{ main: 300 }]);
  assert.deepEqual(h.payouts, [6 * 125]);
  assert.equal(h.shoe.remaining, 312 - 13, 'six naturals need only the dealer upcard');
  assert.equal(h.settlements.length, 6);
  assert.ok(h.settlements.every(([, outcome, profit]) => outcome === 'win' && profit === 75));
});

test('two seats share one debit, keep separate side bets and advance immediately on hitting 21', async t => {
  // First seat has a pair of nines, second has 17. Dealer shows a ten.
  const h = await session(t, [9, 10, 10, 9, 7, 4, 9]);
  const table = h.views.at(-1);
  assert.equal(table.x, 0, 'seated at center despite approaching on the right');
  assert.equal(find('[data-seat][aria-pressed="true"]').dataset.seat, '2');
  bet(); bet();
  seat(5); bet(); bet('perfectPair'); bet('twentyOnePlus3');
  deal().click(); await flush();
  assert.deepEqual(h.bets.map(call => call.bets), [{ main: 150, perfectPair: 50, twentyOnePlus3: 50 }]);
  assert.ok(action('STAND').classList.contains('bj3-gold'), '18 suggests standing');
  const first = h.views.at(-1);
  assert.ok(first.look[0] > 0 && first.distance < table.distance, 'zoom on the right-hand seat');
  const stand = action('STAND');
  stand.click(); stand.click(); await flush();
  assert.ok(h.views.at(-1).look[0] < 0, 'camera follows the next decision');
  assert.ok(!action('STAND').classList.contains('bj3-gold'), '17 is below the suggestion threshold');
  const hit = action('HIT');
  hit.click(); hit.click(); await flush();
  assert.equal(action('HIT'), undefined);
  assert.equal(h.shoe.remaining, 312 - 7);
  assert.deepEqual(h.payouts, [1300 + 300 + 200], 'pair, flush and second seat win');
  assert.equal(cardRoundInFlight(), false);
});

test('split 21s skip both decisions and doubling charges only the next seat’s stake', async t => {
  const h = await session(t, [10, 5, 10, 10, 6, 14, 14, 10, 9]);
  bet(); bet(); seat(5); bet();
  deal().click(); await flush();
  action('SPLIT').click(); await flush();
  assert.equal(h.shoe.remaining, 312 - 7);
  action('DOUBLE').click(); await flush();
  assert.deepEqual(h.bets.map(call => [call.bets.main, !!call.topUp]), [[150, false], [50, true], [100, true]]);
  assert.deepEqual(h.payouts, [100 + 100 + 400], 'split 21s pay even money');
});

test('a natural skips play and the next round continues through the same shoe', async t => {
  const h = await session(t, [14, 9, 10, 14, 9, 7, 8]);
  bet(); deal().click(); await flush();
  assert.deepEqual(h.payouts, [125]);
  assert.equal(h.shoe.remaining, 312 - 3);
  bet(); deal().click(); await flush();
  assert.ok(action('STAND').classList.contains('bj3-gold'), 'soft 18 also suggests standing');
  action('STAND').click(); await flush();
  assert.deepEqual(h.payouts, [125, 100]);
  assert.equal(h.shoe.remaining, 312 - 7);
});

test('even money locks in a 1:1 win without drawing against an ace', async t => {
  const h = await session(t, [13, 14, 14, 10]);
  bet(); deal().click(); await flush();
  const accept = action('EVEN MONEY'), compete = action('COMPETE');
  assert.ok(accept && compete);
  assert.match(accept.textContent, /50 now/);
  assert.match(compete.textContent, /75 or push/);
  assert.equal(action('HIT'), undefined);
  assert.deepEqual(h.settlements, []);
  accept.click(); compete.click(); await flush();
  assert.deepEqual(h.payouts, [100]);
  assert.deepEqual(h.settlements, [['2:main', 'win', 50]]);
  assert.equal(h.shoe.remaining, 309);
});

for (const [up, second, expected] of [[14, 13, 50], [14, 2, 125], [10, 14, 50], [12, 3, 125]]) {
  test('blackjack checks dealer ' + up + ' + ' + second + ' before paying, without extra draws', async t => {
    const h = await session(t, [14, up, 11, second]);
    bet(); deal().click(); await flush();
    if (up === 14) {
      assert.deepEqual(h.payouts, []);
      action('COMPETE').click(); await flush();
    }
    assert.deepEqual(h.payouts, [expected]);
    assert.deepEqual(h.settlements, [['2:main', expected === 50 ? 'push' : 'win', expected - 50]]);
    assert.equal(h.discard.count, 4);
    assert.equal(h.shoe.remaining, 308);
  });
}

test('a guaranteed natural pays before a different seat decides and cannot pay twice', async t => {
  const h = await session(t, [10, 14, 9, 8, 11, 8]);
  bet(); seat(5); bet(); deal().click(); await flush();
  assert.ok(action('STAND'));
  assert.deepEqual(h.settlements, [['2:main', 'win', 75]]);
  assert.deepEqual(h.payouts, [], 'another hand can still double or split');
  action('STAND').click(); await flush();
  assert.deepEqual(h.settlements, [['2:main', 'win', 75], ['5:main', 'win', 50]]);
  assert.deepEqual(h.payouts, [225]);
});

test('a waiting natural is paid in view before the dealer draws again for an ordinary hand', async t => {
  const h = await session(t, [10, 14, 12, 8, 11, 2, 5]);
  bet(); seat(5); bet(); deal().click(); await flush();
  assert.deepEqual(h.settlements, []);
  action('STAND').click(); await flush();
  assert.deepEqual(h.settlements, [['2:main', 'win', 75], ['5:main', 'win', 50]]);
  assert.deepEqual(h.views.at(-3).look, h.views.at(-1).look, 'show payout at the table');
  assert.deepEqual(h.views.at(-4).look, h.views.at(-2).look, 'return to dealer for the next draw');
  assert.deepEqual(h.payouts, [225]);
  assert.equal(h.shoe.remaining, 312 - 7);
});

test('only settled winnings survive an interrupted multi-seat hand in the same tab', async t => {
  const h = await session(t, [10, 14, 9, 8, 11]);
  bet(); seat(5); bet(); deal().click(); await flush();
  assert.ok(action('STAND'));
  closeCardLive();
  const [{ roundId, bets }] = h.bets;
  await h.open({ roundId, bets });
  assert.deepEqual(h.payouts, [125]);
  assert.equal(h.bets.length, 1);
});

test('each natural chooses independently and the next seat plays against the same ace', async t => {
  const h = await session(t, [14, 10, 8, 14, 11, 14, 9, 10]);
  bet(); seat(3); bet(); seat(5); bet();
  deal().click(); await flush();
  assert.match(find('#bjActions').textContent, /Seat 6/);
  action('EVEN MONEY').click(); await flush();
  assert.deepEqual(h.settlements, [['5:main', 'win', 50]]);
  assert.match(find('#bjActions').textContent, /Seat 4/);
  action('COMPETE').click(); await flush();
  assert.match(find('#bjActions').textContent, /Seat 3/);
  assert.equal(action('EVEN MONEY'), undefined);
  action('STAND').click(); await flush();
  assert.deepEqual(h.payouts, [150], 'even money wins, competing natural pushes and 17 loses');
  assert.equal(h.settlements.length, 3);
});

test('a bust is mucked and the stake collected before moving to another seat', async t => {
  const h = await session(t, [10, 10, 6, 6, 8, 10, 12, 2]);
  bet(); seat(5); bet(); deal().click(); await flush();
  action('HIT').click(); await flush();
  assert.deepEqual(h.settlements, [['5:main', 'lose', 0]]);
  assert.deepEqual(h.collections, [[5, 5, 5]]);
  assert.equal(h.discard.count, 3);
  assert.match(find('#bjActions').textContent, /Seat 3/);
  action('STAND').click(); await flush();
  assert.deepEqual(h.payouts, [50]);
  assert.equal(h.discard.count, 8);
  assert.deepEqual(h.collections[1], [2, null, 2, null, null]);
  assert.equal(h.settlements.length, 2);
});

test('a busted split takes only its own cards and chips, leaving the second hand in play', async t => {
  const h = await session(t, [8, 10, 8, 6, 10, 9, 7]);
  bet(); deal().click(); await flush();
  action('SPLIT').click(); await flush();
  action('HIT').click(); await flush();
  assert.match(find('#bjActions').textContent, /Seat 3B/);
  assert.deepEqual(h.collections, [[2, 2, 2]]);
  assert.deepEqual(h.settlements, [['2:main', 'lose', 0]]);
  action('STAND').click(); await flush();
  assert.deepEqual(h.payouts, [50]);
  assert.deepEqual(h.settlements.at(-1), ['2:main2', 'push', 0]);
  assert.equal(h.discard.count, 7);
});

test('a doubled bust takes both stakes and mucks the sideways card without a dealer draw', async t => {
  const h = await session(t, [10, 12, 6, 8]);
  bet(); deal().click(); await flush();
  action('DOUBLE').click(); await flush();
  assert.deepEqual(h.collections, [[2, 2, 2], [null]]);
  assert.deepEqual(h.settlements, [['2:main', 'lose', 0]]);
  assert.equal(h.discard.count, 4);
  assert.deepEqual(h.payouts, [0]);
});

test('a pending wager reopens with its original seats and repeats the same wallet request', async t => {
  const h = await session(t, [9, 14, 10, 9, 10, 9], { loseFirstResponse: true });
  bet(); seat(5); bet('perfectPair');
  assert.ok(deal().disabled, 'side bets need a main bet at that seat');
  bet(); deal().click(); await flush();
  closeCardLive(); await h.open();
  assert.match(deal().textContent, /retry/i);
  deal().click(); await flush();
  assert.deepEqual(h.bets, [h.bets[0], h.bets[0]]);
  action('STAND').click(); await flush();
  assert.deepEqual(h.payouts, [1300 + 125]);
});

test('a reload that confirms a lost bet response resumes the original seats without charging again', async t => {
  const h = await session(t, [9, 14, 10, 9, 10, 9], { loseFirstResponse: true });
  bet(); seat(5); bet(); bet('perfectPair');
  deal().click(); await flush();
  closeCardLive();
  const [{ roundId, bets }] = h.bets;
  await h.open({ roundId, bets });
  assert.match(deal().textContent, /resume/i);
  deal().click(); await flush();
  action('STAND').click(); await flush();
  assert.equal(h.bets.length, 1);
  assert.deepEqual(h.payouts, [1300 + 125]);
  assert.equal(h.shoe.remaining, 312 - 6);
});

test('a confirmed wager with a different round, stake or user cannot claim a saved allocation', async t => {
  const h = await session(t, [], { loseFirstResponse: true });
  bet(); seat(5); bet();
  deal().click(); await flush();
  const [{ roundId, bets }] = h.bets;
  for (const [confirmed, user] of [
    [{ roundId: 'other-round', bets }, 'player'],
    [{ roundId, bets: { main: 150 } }, 'player'],
    [{ roundId, bets }, 'other-player'],
  ]) {
    closeCardLive();
    await h.open(confirmed, user);
    assert.ok(deal().disabled);
    assert.doesNotMatch(deal().textContent, /resume/i);
    assert.equal(h.shoe.remaining, 312);
  }
  assert.equal(h.bets.length, 1);
  assert.deepEqual(h.payouts, []);
});

test('the earliest cut appears after 20% and reshuffles only after the crossing round settles', async t => {
  const h = await session(t, [
    ...Array(4).fill(sixNaturals).flat(),
    7, 7, 7, 7, 7, 7, 11, 13, 13, 13, 13, 13, 13, 12,
  ]);
  assert.equal(h.shoe.cutRemaining, 312 - 63);
  for (let i = 0; i < 4; i++) {
    betAll(h); deal().click(); await flush();
  }
  assert.equal(h.shoe.remaining, 312 - 52);
  betAll(h); deal().click(); await flush();
  assert.equal(h.shoe.remaining, 312 - 65, 'all 13 opening cards came from the old shoe');
  for (let i = 0; i < 6; i++) {
    action('STAND').click(); await flush();
  }
  assert.deepEqual(h.payouts, [750, 750, 750, 750, 0]);
  assert.equal(h.shoe.remaining, 312);
  assert.equal(h.discard.count, 0);
});

test('each seat needs its own minimum and the wallet caps stakes across all seats', async t => {
  const h = await session(t, [14, 14, 9, 10, 10, 11], { gameId: 'blackjack', balance: 6000 });
  bet(); seat(5); chip(100); bet();
  assert.ok(deal().disabled, 'a 100-chip hand is below the 500 minimum even beside a valid hand');
  chip(5000); bet();
  assert.ok(!deal().disabled);
  seat(2); bet(); // 10,600 across two otherwise valid hands would exceed the 10,000 main limit.
  assert.ok(!deal().disabled, 'refusing an over-limit chip preserves the valid board');
  chip(500); bet('perfectPair');
  assert.ok(deal().disabled, '6,100 across both seats exceeds the balance');
  find('.bj3-undo').click();
  deal().click(); await flush();
  assert.deepEqual(h.bets.map(call => call.bets), [{ main: 5600 }]);
  assert.deepEqual(h.payouts, [14000]);
});

test('the table cap includes main and side bets on different seats', () => {
  // The live tiers leave room for additional bet types. Use a tighter
  // cap here so it can bind before the individual type limits.
  const tier = { ...getTable('blackjack-micro'), maxTotalBet: 150 };
  const board = { 0: { main: 50 }, 4: { main: 50, perfectPair: 50 } };
  assert.equal(validateSeats(board, tier, 500).total, 150);
  board[0].twentyOnePlus3 = 50;
  assert.equal(validateSeats(board, tier, 500).reason, 'table-max');
});

test('the shared board still deals baccarat as a single seat with rounded banker commission', async t => {
  const h = await session(t, [4, 3, 14, 14, 2, 4], { game: 'baccarat' });
  assert.equal(find('[data-seat]'), null);
  bet('banker'); bet('tie'); bet('player'); find('.bj3-undo').click();
  deal().click(); await flush();
  assert.deepEqual(h.bets.map(call => call.bets), [{ banker: 50, tie: 50 }]);
  assert.equal(h.rounds[0].outcome, 'B');
  assert.deepEqual(h.payouts, [98]);
  assert.equal(h.shoe.remaining, 208 - 6);
  assert.equal(h.discard.count, 6);
  assert.equal(cardRoundInFlight(), false);
});
