import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GAME_TABLES, BACCARAT_STAKES } from '../../js/wallet/table-config.js';
import { baccaratHit, baccaratReturns, baccaratSession, validateBaccarat } from '../baccarat-live.js';
import '../src/logic/layouts.js';
import '../src/logic/baccarat-roads.js';

const C = globalThis.CASINO;
const L = C.layouts.baccarat;

test('baccarat hit areas follow all six printed sectors and exclude the gaps', () => {
  for (const [seat, center] of L.seatAngles.entries()) {
    const hit = (f, offset = 0) => {
      const a = (center + offset) * Math.PI / 180;
      return baccaratHit(L, seat, L.feltRx * Math.cos(a) * f, L.feltRz * Math.sin(a) * f);
    };
    for (const [kind, [inner, outer]] of Object.entries(L.betBands)) {
      assert.equal(baccaratHit(L, seat, ...L.seatSpot(seat, kind)), kind);
      for (const angle of [0, L.betHalfAngle - 0.1, -L.betHalfAngle + 0.1]) {
        assert.equal(hit(inner + 0.001, angle), kind);
        assert.equal(hit(outer - 0.001, angle), kind);
      }
      assert.equal(hit(inner - 0.001), null);
      assert.equal(hit(outer + 0.001), null);
      assert.equal(hit(L.betFracs[kind], L.betHalfAngle + 0.1), null);
      assert.equal(baccaratHit(L, seat, ...L.seatSpot((seat + 1) % 6, kind)), null);
    }
  }
});

test('native wagers respect each baccarat tier, the balance and total cap', () => {
  for (const { gameId } of BACCARAT_STAKES) {
    const { betTypes, maxTotalBet } = GAME_TABLES[gameId];
    const validate = (bets, balance = maxTotalBet, cap = maxTotalBet) =>
      validateBaccarat(bets, betTypes, balance, cap);
    assert.equal(validate({ player: 0, banker: 0, tie: 0 }).reason, 'empty');
    for (const kind of ['player', 'tie', 'banker']) {
      const { min, max } = betTypes[kind];
      for (const value of [min, max]) {
        assert.deepEqual(validate({ [kind]: value }), { ok: true, total: value });
      }
      for (const value of [min - 1, max + 1, min + 0.5, -min, String(min), NaN]) {
        assert.equal(validate({ [kind]: value }).reason, kind + '-range');
      }
    }
    const bets = { player: betTypes.player.min, tie: betTypes.tie.min };
    const total = bets.player + bets.tie;
    assert.equal(validate(bets, total - 1).reason, 'balance');
    assert.equal(validate(bets, total, total - 1).reason, 'table-max');
    assert.equal(validate({ playerPair: betTypes.playerPair.min }).ok, false);
  }
});

test('baccarat returns include stakes, rounded commission and pushes on a tie', () => {
  const bets = { player: 1000, banker: 500, tie: 100 };
  const returns = (result) => Object.fromEntries(baccaratReturns(bets, result).map(r => [r.id, r.paid]));
  assert.deepEqual(returns('B'), { player: 0, banker: 975, tie: 0 });
  assert.deepEqual(returns('P'), { player: 2000, banker: 0, tie: 0 });
  assert.deepEqual(returns('T'), { player: 1000, banker: 500, tie: 900 });
  assert.deepEqual(baccaratReturns({ banker: 50, tie: 0 }, 'B'), [{ id: 'banker', stake: 50, paid: 98 }]);
});

test('a live six-card deal updates totals in order and records only completed rounds', async () => {
  const history = [], totals = [], cards = [];
  const table = { userData: { bac: { pushRound: round => history.push(round) } } };
  const game = {
    ...C,
    baccaratRoads: {
      ...C.baccaratRoads,
      buildShoe: () => Array.from({ length: 8 }, () =>
        [4, 3, 14, 14, 2, 4].map(r => ({ r, s: 0 }))).flat(),
    },
    cards: { makeCard: card => card },
    baccaratMotion: { deal() {}, rest() {} },
  };
  const session = baccaratSession(game, table);
  const result = await session.deal({ banker: 100 }, cards, () => true, line => totals.push(line));
  assert.deepEqual(cards.map(c => c.r), [4, 3, 14, 14, 2, 4]);
  assert.deepEqual(totals.map(line => line.match(/\d+/g).join('-')), ['4-0', '4-3', '5-3', '5-4', '7-4', '7-8']);
  assert.equal(history[0].outcome, 'B');
  assert.equal(result.returns[0].paid, 195);
  const interrupted = [];
  let recovered;
  await session.deal({ banker: 100 }, interrupted, () => interrupted.length === 0, () => {}, outcome => {
    assert.equal(interrupted.length, 0, 'record the result before the first deal animation');
    recovered = outcome;
  });
  assert.deepEqual(recovered.returns, [{ id: 'banker', stake: 100, paid: 195 }]);
  assert.equal(history.length, 1);
});
