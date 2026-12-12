import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as live from '../blackjack-live.js';
const { planPlayerCard, planDealerCard, settleTitle } = live;

test('recovery follows the signed-in user, table and confirmed round through a failed payout', async () => {
  const saved = new Map();
  const storage = () => ({
    getItem: k => saved.get(k) || null,
    setItem: (k, value) => saved.set(k, value),
    removeItem: k => saved.delete(k),
  });
  let user = 'first', open = { roundId: 'round-a' }, online = false;
  const calls = [];
  const wallet = {
    openRound: () => open,
    payout: async (game, gross) => {
      calls.push([game, gross]);
      if (!online) throw new Error('offline');
      open = null;
    },
  };
  const connect = (id = 'baccarat-micro') => live.cardPayouts(wallet, id, () => user, storage);
  const original = connect();
  original.remember('round-a', 98);
  await assert.rejects(original.pay('round-a', 98), /offline/);
  assert.deepEqual(connect().pending(), { roundId: 'round-a', gross: 98 });
  assert.equal(connect('baccarat').pending(), null);
  user = 'second';
  assert.equal(connect().pending(), null);
  await assert.rejects(original.pay('round-a', 98), /round-changed/);
  user = 'first';
  open = { roundId: 'round-b' };
  assert.equal(connect().pending(), null);
  await assert.rejects(original.pay('round-a', 98), /round-changed/);
  open = { roundId: 'round-a', pending: true };
  assert.equal(connect().pending(), null);
  open.pending = false;
  online = true;
  await connect().pay('round-a', 98);
  assert.deepEqual(calls, [['baccarat-micro', 98], ['baccarat-micro', 98]]);
  assert.equal(saved.size, 0);
});

test('late payout confirmation cannot remove a later round’s recovery record', async () => {
  let saved, roundId = 'first', confirm;
  const wallet = {
    openRound: () => ({ roundId }),
    payout: () => new Promise(resolve => { confirm = resolve; }),
  };
  const payments = live.cardPayouts(wallet, 'blackjack', () => 'owner', () => ({
    getItem: () => saved, setItem: (_, value) => { saved = value; }, removeItem: () => { saved = null; },
  }));
  payments.remember(roundId, 1000);
  const pending = payments.pay(roundId, 1000);
  roundId = 'second';
  payments.remember(roundId, 0);
  confirm();
  await pending;
  assert.deepEqual(payments.pending(), { roundId, gross: 0 });
});

const seat = { angle: Math.PI / 2, cardsR: 1.02, stackDr: 0.062, splitDx: 0.14, feltY: 0.83 };

test('European deal goes clockwise from dealer left, up-card, then the same seat order', () => {
  assert.equal(typeof live.planInitialDeal, 'function');
  assert.deepEqual(live.planInitialDeal([4, 1, 3]).map((step) => [step.seat, step.card, step.faceDown]), [
    [4, 0, false], [3, 0, false], [1, 0, false], [null, 0, false],
    [4, 1, false], [3, 1, false], [1, 1, false],
  ]);
});

test('initial card lands flat at its painted seat bearing without a random orientation offset', () => {
  const p = planPlayerCard(seat);
  assert.equal(p.spin, 0);
  assert.ok(p.pos[1] - seat.feltY <= 0.004, 'thin card touches the felt');
});

test('planPlayerCard: hits stack TOWARD the dealer, newest on top', () => {
  const c0 = planPlayerCard(seat, { card: 0 });
  const c1 = planPlayerCard(seat, { card: 1 });
  const c4 = planPlayerCard(seat, { card: 4 });
  assert.ok(c1.pos[2] < c0.pos[2]);                    // closer to dealer (z shrinks at 90°)
  assert.ok(c1.pos[1] > c0.pos[1]);                    // physically on top
  assert.ok(Math.abs(c4.pos[2] - (1.02 - 4 * 0.062)) < 1e-9);
  assert.ok(Math.abs(c0.pos[0]) < 1e-9);               // seat at 90° is centered
});

test('planPlayerCard: double is sideways, split hands mirror left/right', () => {
  const dbl = planPlayerCard(seat, { card: 2, sideways: true });
  const flat = planPlayerCard(seat, { card: 2 });
  assert.ok(Math.abs(dbl.spin - flat.spin - Math.PI / 2) < 1e-9);
  const right = planPlayerCard(seat, { hand: 0, hands: 2, card: 0 });
  const left = planPlayerCard(seat, { hand: 1, hands: 2, card: 0 });
  assert.ok(Math.abs(right.pos[0] + left.pos[0]) < 1e-9); // symmetric about the radial
  assert.notEqual(Math.sign(right.pos[0]), Math.sign(left.pos[0]));
});

test('planDealerCard: two boxes then fans right, all face up', () => {
  const L = { dealerSlots: [[-0.085, 0.86, 0.16], [0.085, 0.86, 0.16]], fanDx: 0.17 };
  assert.deepEqual(planDealerCard(L, 0).pos.map((v) => +v.toFixed(4)), [-0.085, 0.86, 0.16]);
  const c2 = planDealerCard(L, 2);
  assert.ok(Math.abs(c2.pos[0] - (0.085 + 0.17)) < 1e-9);
  const c3 = planDealerCard(L, 3);
  assert.ok(c3.pos[0] > c2.pos[0]);
  assert.ok(c3.pos[1] > c2.pos[1]);                    // no z-fighting
});

// ---------- settleTitle: the round banner headline ----------
// Cards are {r, s}: r 2..14 (14 = ace), s 0..3.
const c = (r, s = 0) => ({ r, s });
const hand = (ranks, { stake = 500, isSplit = false } = {}) =>
  ({ cards: ranks.map((r, i) => c(r, i % 4)), stake, isSplit });

test('settleTitle: BUST only when every hand busted', () => {
  const busted = hand([10, 8, 7]);                       // 25
  assert.equal(settleTitle([busted], [0], [c(10), c(9)]), 'BUST');
});

test('settleTitle: split with one bust and one winner is not BUST', () => {
  const h1 = hand([8, 10, 7], { isSplit: true });        // 25 — busted
  const h2 = hand([8, 10, 2], { isSplit: true });        // 20 — beats dealer 19
  // rets: bust returns 0, winner returns 2x stake → main money is a push
  assert.equal(settleTitle([h1, h2], [0, 1000], [c(10), c(9)]), 'PUSH');
});

test('settleTitle: split with one bust and one loser is DEALER WINS', () => {
  const h1 = hand([8, 10, 7], { isSplit: true });        // 25 — busted
  const h2 = hand([8, 10], { isSplit: true });           // 18 — loses to 20
  assert.equal(settleTitle([h1, h2], [0, 0], [c(10), c(10, 1)]), 'DEALER WINS');
});

test('settleTitle: natural blackjack, plain win, push, dealer wins', () => {
  const bj = hand([14, 13]);                             // A + K
  assert.equal(settleTitle([bj], [1250], [c(10), c(9)]), 'BLACKJACK!');
  const twenty = hand([10, 10]);
  assert.equal(settleTitle([twenty], [1000], [c(10), c(8)]), 'YOU WIN');
  assert.equal(settleTitle([twenty], [500], [c(10), c(4, 1), c(6, 2)]), 'PUSH');
  const eighteen = hand([10, 8]);
  assert.equal(settleTitle([eighteen], [1000], [c(10), c(6, 1), c(9, 2)]), 'YOU WIN'); // dealer 25 busts
  assert.equal(settleTitle([eighteen], [0], [c(10), c(10, 1)]), 'DEALER WINS');        // dealer 20
});
