import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitFelt } from '../felt-input.js';
import '../src/engine/table-motion.js';
import '../src/logic/hand-paths.js';

const { tableMotion, handPaths } = globalThis.CASINO;

test('the blackjack draw and pitch are at least 1.5 times faster with the same release point', async () => {
  const C = globalThis.CASINO;
  const samples = [];
  globalThis.THREE = { Vector3: class {
    constructor(...p) { this.toArray = () => p; }
  } };
  C.layouts = { blackjack: { feltY: 0.83, shoeMouth: [0.51, 0.86, 0.17] } };
  C.cards = { dealCardWithDealer(...args) { samples.push(args.at(-1)); } };
  for (const durationScale of [1, 2.5]) {
    const table = { userData: {}, localToWorld: p => p };
    await tableMotion.pitch({}, table, { rotation: { set() {} } }, [0, 0.833, 1], { durationScale });
  }
  const [play, review] = samples;
  assert.ok(play.gestureMs <= 1450 / 1.5);
  const oldSlide = 180 + 255 * Math.sqrt(1 - play.rigTarget[2] - handPaths.deal.inset);
  assert.ok(play.ms <= oldSlide / 1.5);
  assert.ok(Math.abs(play.ms / oldSlide - play.gestureMs / 1450) < 1e-8);
  assert.equal(review.ms, play.ms * 2.5);
  assert.equal(review.gestureMs, play.gestureMs * 2.5);
  assert.deepEqual(review.rigTarget, play.rigTarget);
});

test('riffle separates two packets, pivots on outside edges and interleaves bottom to top', () => {
  const order = [];
  for (let step = 0; step <= 200; step++) {
    const t = step / 200;
    for (let i = 0; i < 24; i++) {
      const { x, y, z, tilt, yaw } = tableMotion.riffleLeaf(i, t);
      const side = i < 12 ? -1 : 1;
      assert.ok([x, y, z, tilt, yaw].every(Number.isFinite));
      assert.ok(x * side >= 0 && tilt * side >= 0, 'inner edge lifts');
      assert.ok(y - 0.07 * Math.abs(Math.sin(tilt)) > 0.0006, 'outer edge above cloth');
      if (t === 0.33) assert.ok(Math.abs(x) > 0.07, 'packet fully split');
      if (t === 0.44) assert.ok(Math.abs(tilt) > 0.3);
      if (t === 1) {
        assert.ok(!x && !z && !tilt && !yaw, 'squared after the riffle');
        order.push({ i, y });
      }
    }
  }
  order.sort((a, b) => a.y - b.y);
  assert.deepEqual(order.map(o => o.i), Array.from({ length: 12 }, (_, i) => [i, i + 12]).flat());
});

test('a short reach uses direct hand contact and a cancelled reach never moves the stack', async () => {
  const app = { roomGen: 2 };
  const table = { userData: {}, localToWorld: v => v };
  const from = [-0.1, 0.825, -0.1], to = [-0.1, 0.825, -0.23];
  const moves = [];
  globalThis.THREE = { Vector3: class {
    constructor(...values) { this.toArray = () => values; }
  } };
  table.userData.dealerRig = { async play(a, action, { refs, onProgress }) {
    assert.equal(action, 'gatherPalm');
    assert.ok(refs.target[1] - from[1] < 0.015);
    onProgress(0.33);
    assert.equal(moves.length, 0, 'no movement before contact');
    onProgress(0.57);
    a.roomGen++;
    onProgress(1);
  } };
  await tableMotion.gather(app, table, from, to, t => moves.push(t));
  assert.equal(moves.length, 1);
  assert.ok(Math.abs(moves[0] - 0.5) < 1e-6);
  app.REDUCED = true;
  await tableMotion.gather(app, table, from, to, t => moves.push(t));
  assert.equal(moves.at(-1), 1);
});

test('card and stack actions have valid paths for the two dealer rigs', () => {
  for (const name of ['squareRows', 'gatherPalm', 'drawRake', 'stackTransfer', 'loadPacket', 'blackjackDeal',
    'collectHand', 'splitPair', 'payStack', 'receiveStack']) {
    assert.deepEqual(handPaths.validatePath(handPaths.PATHS[name]), [], name);
  }
});

test('small landscape chip rails leave the nearest bet accessible', () => {
  for (const roulette of [true, false]) {
    for (const [w, h, rail] of [[844, 390, 112], [667, 375, 135], [1024, 768, 156], [1440, 900, 140]]) {
      const { zoom, lift } = fitFelt(w, h, h - rail, roulette);
      assert.ok(h * (0.5 + (roulette ? 0.18 : 0.31) * zoom) - lift <= h - rail - 7);
      assert.ok(h * (0.5 - (roulette ? 0.24 : 0.46) * zoom) - lift > 0);
      if (w === 1440) assert.deepEqual({ zoom, lift }, { zoom: 1, lift: 0 });
    }
  }
});
