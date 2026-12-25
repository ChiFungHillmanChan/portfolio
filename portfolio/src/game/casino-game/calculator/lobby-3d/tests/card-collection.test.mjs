// Sample the actual skin and the rigid card packet on the same frame clock.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { planPlayerCard, planDealerCard } from '../blackjack-live.js';

let now = 0;
const read = file => readFileSync(new URL('../' + file, import.meta.url));
const ctx = vm.createContext({
  console, AbortController, setTimeout, clearTimeout, TextDecoder, Blob,
  navigator: { userAgent: 'node-test-harness' }, performance: { now: () => now },
  URL: { createObjectURL: () => 'blob:stub', revokeObjectURL() {} },
  createImageBitmap: async () => ({ width: 2, height: 2, close() {} }),
});
ctx.self = ctx;
const load = file => vm.runInContext(read(file).toString(), ctx, { filename: file });
load('vendor/three-0.149.0.min.js');
load('vendor/three-addons-0.149.js');
for (const path of ['engine/tween', 'engine/assets', 'engine/rig', 'engine/face', 'engine/character', 'logic/humanize', 'engine/cards',
  'logic/layouts', 'logic/ik', 'logic/hand-paths', 'engine/table-motion']) load('src/' + path + '.js');
const { THREE: T, CASINO: C } = ctx;
before(async () => {
  ctx.fetch = async url => {
    ctx.bytes = read(url);
    const data = vm.runInContext('Uint8Array.from(bytes).buffer', ctx);
    return { ok: true, arrayBuffer: async () => data };
  };
  await C.character.preload('./assets/');
  assert.equal(C.character.ready, 'ready');
  C.assets.canvasTexture = () => new T.Texture();
});

function tableCards(L, used, bust, review) {
  if (L === C.layouts.baccarat) return [...L.playerSlots, ...L.bankerSlots]
    .map((pos, i) => ({ pos, spin: i % 3 === 2 ? Math.PI / 2 : 0 }));
  const fan = (seat, count, hand, stay) => {
    const angle = (L.seat.angleStart - seat * L.seat.angleStep) * Math.PI / 180;
    return Array.from({ length: count }, (_, card) => ({
      seat, stay, ...planPlayerCard({ ...L.seat, angle, feltY: L.feltY }, {
        card, count, hand, hands: hand === undefined ? 1 : 2, sideways: bust === 'double' && card === 2,
      }),
    }));
  };
  if (review) return [...fan(5, 2), ...fan(2, 2), ...fan(0, 2), planDealerCard(L, 0)];
  if (bust) {
    const hands = bust === 'split' ? [...fan(5, 3, 1), ...fan(5, 2, 0, true)] : fan(0, 3);
    return [...hands, ...fan(2, 2, undefined, true), { ...planDealerCard(L, 0), stay: true }];
  }
  const seats = Array.from({ length: L.seat.count }, (_, i) => fan(i, used && i === 5 ? 5 : 2));
  return [...seats.flat(), ...Array.from({ length: used ? 4 : 2 }, (_, i) => planDealerCard(L, i))];
}

for (const [game, seed, used, bust] of [
  ['blackjack', 'audit-size-5', 0], ['blackjack', 'audit-size-0', 204], ['baccarat', 'audit-size-0', 132],
  ['blackjack', 'audit-size-0', 42, 'split'], ['blackjack', 'audit-size-5', 63, 'double'],
  ['blackjack', 'review-blackjack', 7],
]) test(bust ? 'blackjack immediately mucks a busted ' + bust + ' without disturbing live cards'
  : game + ' rotates the packet at the fingertips and sets it down on ' + used + ' discards', async () => {
  const L = C.layouts[game], hooks = new Set();
  const app = { scene: new T.Scene(), roomGen: 1, onFrame: f => hooks.add(f), offFrame: f => hooks.delete(f) };
  const table = new T.Group(), root = new T.Group(), discard = C.cards.makeDiscardTray(L.decks);
  app.scene.add(table);
  table.position.set(5, 0.07, -3); table.rotation.y = 0.73;
  table.add(root, discard);
  root.position.z = game === 'blackjack' ? -0.18 : -0.74;
  discard.position.set(...L.discardPos);
  discard.userData.setCount(used);
  const surface = L.feltY + discard.userData.surface;
  table.userData.discard = discard;
  let dealer;
  C.character.attach(app, root, { seed, blackjack: game === 'blackjack' }, impl => { dealer = impl; });
  dealer.setIdle(app);
  const review = seed === 'review-blackjack';
  const live = [], cards = [];
  tableCards(L, used, bust, review).forEach(({ pos, spin, seat = null, stay }, i) => {
    const card = C.cards.makeCard({ r: i % 13 + 2, s: 0 }, 'red');
    card.userData.seat = seat;
    card.position.copy(table.localToWorld(new T.Vector3(...pos)));
    card.rotation.set(-Math.PI / 2, 0, table.rotation.y + spin);
    app.scene.add(card);
    if (stay) live.push({ card, position: card.position.clone(), rotation: card.quaternion.clone() });
    else cards.push(card);
  });
  const halfWidth = C.layouts.CARD_W / 2, halfHeight = C.layouts.CARD_H / 2;
  let carried = 0, touches = 0;
  const phases = [];
  const previous = {};
  let first;
  const { grab, release, edge, inset } = C.handPaths.discard;
  const speed = 1.25;
  table.userData.dealerRig = {
    handContactWorld: dealer.handContactWorld,
    play(a, name, opts) {
      const slower = opts.ms / (C.handPaths.PATHS[name].dur * speed);
      if (/^collect/.test(name)) assert.ok(slower >= 1 && slower < 1.6, 'far cards take longer');
      else assert.equal(slower, 1);
      phases.push(name);
      const path = C.handPaths.PATHS[name];
      assert.equal(C.handPaths.validatePath(path).length, 0);
      if (name.startsWith('sweep')) {
        assert.ok(Object.values(path.hands).every(track => !track.at(-1).rest));
      }
      return dealer.play(a, name, { ...opts, on: {
        contact(w, { contactWorld, side }) {
          touches++;
          const target = cards.some(card => {
            const tip = card.worldToLocal(contactWorld.clone());
            return Math.abs(tip.x) <= halfWidth && Math.abs(tip.y) <= halfHeight && Math.abs(tip.z) < 0.006;
          });
          assert.ok(target, name + ' ' + side + ' finger contacts the face of a card before moving it');
          if (name === 'sweepStart') first = cards.filter(card => card.userData.seat === 5).at(-1);
        },
      }, onProgress(t) {
        opts.onProgress(t);
        for (const { card, position, rotation } of live) {
          assert.ok(card.parent === app.scene && card.position.equals(position) && card.quaternion.equals(rotation));
        }
        if (game === 'blackjack') for (const bone of ['Head', 'hand_l', 'hand_r', 'lowerarm_l', 'lowerarm_r']) {
          const pos = dealer.group.getObjectByName(bone).getWorldPosition(new T.Vector3());
          const elbow = bone.startsWith('lowerarm');
          const clearance = pos.y - table.position.y - L.feltY;
          assert.ok(clearance > (elbow ? 0.05 : 0.03), bone + ' clips the felt during ' + name);
          if (previous[bone]) assert.ok(previous[bone].distanceTo(pos) < 0.05, bone + ' jumped during ' + name);
          previous[bone] = pos;
        }
        if (review) {
          // The close-up at the chip rack exposed a raised spare elbow
          // and a bent wrist even when the fingertips hit every mark.
          const joint = name => dealer.group.getObjectByName(name).getWorldPosition(new T.Vector3());
          assert.ok(previous.Head.y - table.position.y > 1.18, 'head stays above the bank');
          assert.ok(Math.abs(joint('upperarm_l').y - joint('upperarm_r').y) < 0.17, 'shoulders stay balanced');
          for (const side of ['l', 'r']) {
            const shoulder = joint('upperarm_' + side);
            const elbow = previous['lowerarm_' + side], wrist = previous['hand_' + side];
            const fingers = joint('middle_01_' + side).sub(wrist);
            assert.ok(wrist.clone().sub(elbow).angleTo(fingers) < 1.1, name + ' wrist folds back');
            assert.ok(shoulder.y > elbow.y, name + ' elbow above shoulder');
            if (name === 'sweepStart' && side === 'l' && t >= 0.64) {
              const sleeve = table.worldToLocal(elbow.clone().lerp(wrist, 0.55));
              assert.ok(sleeve.y > L.feltY + 0.210, 'sleeve clears the shoe during pickup');
            }
          }
        }
        const releasing = (name === 'sweepDealer' || name === 'sweepFinish') && t > 0.85;
        if (first && name.startsWith('sweep') && !releasing) {
          const tip = ['L', 'R'].map(side => first.worldToLocal(dealer.handContactWorld(side)));
          assert.ok(tip.some(v => Math.abs(v.x) <= halfWidth && Math.abs(v.y) <= halfHeight && Math.abs(v.z) < 0.006),
            name + ' packet leaves the fingertips at ' + t + ' ' + JSON.stringify(tip));
        }
        if (name !== 'discardPacket') return;
        const packet = table.getObjectByName('discard-packet');
        if (t >= grab && t < release) {
          const pin = packet.worldToLocal(dealer.handContactWorld('R'));
          // The index presses on the upper face, the thumb gives way to
          // the thickness underneath.
          assert.ok(Math.hypot(pin.x - edge, pin.z + inset) < 0.001);
          const tip = digit => packet.worldToLocal(dealer.group.getObjectByName(digit + '_04_leaf_r')
            .getWorldPosition(new T.Vector3()));
          assert.ok(tip('index').y > 0 && tip('thumb').y < 0, 'fingers straddle the packet during the turn');
          if (Math.abs(packet.position.x - L.discardPos[0]) < 0.18) {
            const low = packet.position.y - halfWidth * Math.abs(Math.sin(packet.rotation.z));
            assert.ok(low > surface, 'the low edge stays above the stock');
          }
          carried++;
        }
        if (t >= release) {
          const u = (t - release) / (C.handPaths.discard.landed - release);
          const loose = u < 1 ? 0.03 : 0.001;
          assert.ok(Math.abs(packet.position.x - L.discardPos[0]) < loose);
          assert.ok(Math.abs(packet.position.z - L.discardPos[2]) < loose);
          assert.ok(packet.position.y >= surface, 'vertical drop ends on top of the stock');
        }
      } });
    },
  };
  let complete = false;
  const action = C.tableMotion.collect(app, table, cards, L, () => true, speed).then(() => { complete = true; });
  for (let step = 0; step < 1400 && !complete; step++) {
    now += 10;
    for (const hook of [...hooks]) hook(0.01);
    await Promise.resolve();
  }
  await action;
  assert.ok(carried > 90);
  if (bust) {
    assert.deepEqual(phases, ['collectHand', 'discardPacket']);
    assert.equal(touches, 1);
  } else if (review) {
    assert.deepEqual(phases, ['sweepStart', 'sweepPass', 'sweepNext', 'sweepNext', 'sweepFinish', 'discardPacket']);
    assert.equal(touches, 5);
  } else if (game === 'blackjack') {
    assert.deepEqual(phases, ['sweepStart', 'sweepNext', 'sweepNext', 'sweepPass',
      'sweepNext', 'sweepNext', 'sweepNext', 'sweepDealer', 'discardPacket']);
    assert.equal(touches, L.seat.count + 3, 'one contact per seat, one handoff and both hands on the dealer row');
  } else assert.equal(touches, 2);
  assert.equal(discard.userData.count, used + cards.length);
  assert.equal(table.getObjectByName('discard-packet'), undefined);
  for (const card of cards) {
    assert.ok(new T.Vector3(0, 0, 1).applyQuaternion(card.quaternion).y < -0.999, 'all cards face down');
    const { y } = table.worldToLocal(card.position.clone());
    assert.ok(y >= surface - 1e-6 && y < L.feltY + discard.userData.surface);
  }
  dealer.dispose();
  assert.equal(hooks.size, 0);
});
