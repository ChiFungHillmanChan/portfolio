// Sample the actual skin and the rigid card packet on the same frame clock.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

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
for (const path of ['engine/tween', 'engine/assets', 'engine/rig', 'engine/character', 'engine/cards',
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

for (const [game, seed, used] of [
  ['blackjack', 'audit-size-5', 0], ['blackjack', 'audit-size-0', 204], ['baccarat', 'audit-size-0', 132],
]) test(game + ' rotates the packet at the fingertips and sets it down on ' + used + ' discards', async () => {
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
  C.character.attach(app, root, { seed }, impl => { dealer = impl; });
  dealer.setIdle(app);
  const locations = game === 'blackjack'
    ? Array.from({ length: L.seat.count }, (_, i) => {
      const [x, z] = L.seatPoint((L.seat.angleStart - i * L.seat.angleStep) * Math.PI / 180, L.seat.cardsR);
      return [x, L.cardY, z];
    }) : [...L.playerSlots, ...L.bankerSlots];
  const cards = locations.map((pos, i) => {
    const card = C.cards.makeCard({ r: i + 2, s: 0 }, 'red');
    card.userData.seat = i;
    card.position.copy(table.localToWorld(new T.Vector3(...pos)));
    const spin = game === 'blackjack'
      ? Math.PI / 2 - (L.seat.angleStart - i * L.seat.angleStep) * Math.PI / 180
      : i % 3 === 2 ? Math.PI / 2 : 0;
    card.rotation.set(-Math.PI / 2, 0, table.rotation.y + spin);
    app.scene.add(card);
    return card;
  });
  const halfWidth = C.layouts.CARD_W / 2, halfHeight = C.layouts.CARD_H / 2;
  let carried = 0, touches = 0;
  const { grab, release, edge, inset } = C.handPaths.discard;
  const speed = 1.25;
  table.userData.dealerRig = {
    handContactWorld: dealer.handContactWorld,
    play(a, name, opts) {
      assert.equal(opts.ms, C.handPaths.PATHS[name].dur * speed);
      return dealer.play(a, name, { ...opts, on: {
        contact(w, { contactWorld }) {
          touches++;
          const target = cards.some(card => {
            const tip = card.worldToLocal(contactWorld.clone());
            return Math.abs(tip.x) <= halfWidth && Math.abs(tip.y) <= halfHeight && Math.abs(tip.z) < 0.006;
          });
          assert.ok(target, 'finger contacts the face of a card before moving it');
        },
      }, onProgress(t) {
        opts.onProgress(t);
        if (name !== 'discardPacket') return;
        const packet = table.getObjectByName('discard-packet');
        if (t >= grab && t < release) {
          const pin = packet.worldToLocal(dealer.handContactWorld('R'));
          assert.ok(pin.distanceTo(new T.Vector3(-edge, 0, -inset)) < 0.001);
          const tip = digit => packet.worldToLocal(dealer.group.getObjectByName(digit + '_04_leaf_r')
            .getWorldPosition(new T.Vector3()));
          assert.ok(tip('index').y < 0 && tip('thumb').y > 0, 'fingers straddle the packet during the turn');
          if (packet.position.x < L.discardPos[0] + 0.18) {
            assert.ok(packet.position.y > Math.max(surface, L.feltY + 0.08), 'clears the tray wall');
          }
          carried++;
        }
        if (t >= release) {
          assert.ok(Math.abs(packet.position.x - L.discardPos[0]) < 0.001);
          assert.ok(Math.abs(packet.position.z - L.discardPos[2]) < 0.001);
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
  assert.equal(touches, game === 'blackjack' ? L.seat.count : 2);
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
