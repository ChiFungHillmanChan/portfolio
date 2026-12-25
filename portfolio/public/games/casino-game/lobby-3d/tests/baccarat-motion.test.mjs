import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
await import('../src/logic/layouts.js');
await import('../src/logic/ik.js');
await import('../src/logic/hand-paths.js');
await import('../src/engine/table-motion.js');
await import('../src/floor/baccarat-motion.js');
const C = globalThis.CASINO;
globalThis.THREE = { Vector3: class {
  constructor(x, y, z) { Object.assign(this, { x, y, z }); }
  toArray() { return [this.x, this.y, this.z]; }
} };

test('baccarat routes every slot through a reachable service point and draws exactly one card per grip', async () => {
  const app = { roomGen: 1, REDUCED: false };
  const table = { userData: { dealerRig: {} }, localToWorld: p => ({ toArray: () => [4 + p.z, p.y, 7 - p.x] }) };
  let draws = 0;
  table.userData.shoe = { userData: { takeCard: () => draws++ } };
  const calls = [];
  C.cards = { async dealCardWithDealer(a, rig, mesh, from, to, options) {
    calls.push({ from, to, options, rotationAtShoe: { ...mesh.rotation } });
    options.onGrab();
  } };
  for (const hand of ['player', 'banker']) for (let index = 0; index < 3; index++) {
    const mesh = { rotation: { set(x, y, z) { Object.assign(this, { x, y, z }); } } };
    await C.baccaratMotion.deal(app, table, mesh, { hand, index, pos: C.layouts.baccarat[hand + 'Slots'][index], sideways: index === 2 });
  }
  assert.equal(draws, 6);
  assert.equal(new Set(calls.map(c => JSON.stringify(c.options.rigTarget))).size, 1, 'outboard cards never stretch either arm across the body');
  for (const call of calls) {
    assert.equal(call.options.action, 'baccaratDeal');
    assert.equal(call.options.deal.table, table);
    assert.equal(call.options.deal.layout, C.layouts.baccarat);
    assert.equal(call.rotationAtShoe.z, 0, 'third cards leave shoe straight');
    assert.equal(call.rotationAtShoe.y, Math.PI, 'shoe card starts face down');
    assert.ok(call.options.gestureMs >= 1500, 'deliberate two-hand cadence');
    assert.deepEqual(call.options.rigTarget, [4 + C.baccaratMotion.RELEASE[2], C.baccaratMotion.RELEASE[1], 7 - C.baccaratMotion.RELEASE[0]]);
    assert.notDeepEqual(call.options.rigTarget, call.to, 'display slot and reachable hand release are distinct');
  }
  assert.equal(calls[2].options.rotationZ, Math.PI / 2);
  assert.equal(calls[5].options.rotationZ, Math.PI / 2);
});

test('reduced baccarat reveals and consumes one card even with a missing dealer', async () => {
  const { app, T, table } = sceneHarness();
  C.assets = {};
  await import('../src/engine/cards.js');
  const hooks = new Set();
  app.onFrame = fn => hooks.add(fn);
  app.offFrame = fn => hooks.delete(fn);
  app.REDUCED = true;
  let draws = 0;
  table.userData.shoe = { userData: { takeCard: () => draws++ } };
  table.userData.dealerRig = null;
  const mesh = new T.Group();
  const finished = C.baccaratMotion.deal(app, table, mesh, {
    hand: 'player', pos: C.layouts.baccarat.playerSlots[0],
  }, { durationScale: 0.00001 });
  await new Promise(resolve => setImmediate(resolve));
  for (const hook of hooks) hook();
  await finished;
  assert.equal(draws, 1);
  assert.ok(new T.Vector3(0, 0, 1).applyQuaternion(mesh.quaternion).y > 0.999);
  assert.equal(hooks.size, 0);
});

function sceneHarness() {
  const context = vm.createContext({ console });
  vm.runInContext(readFileSync(new URL('../vendor/three-0.149.0.min.js', import.meta.url), 'utf8'), context);
  const T = globalThis.THREE = context.THREE;
  const scene = new T.Scene(), table = new T.Group(), played = [];
  scene.add(table); table.position.set(5, 0, -3); table.rotation.y = Math.PI / 2;
  table.userData.dealerRig = { play: async (app, name) => { played.push(name); } };
  const app = { roomGen: 1, scene };
  return { T, app, table, played };
}

test('baccarat collection carries one packet to the rotated table discard and detaches its cards', async () => {
  const h = sceneHarness(), dealt = [];
  const { playerSlots, bankerSlots } = C.layouts.baccarat;
  for (const pos of [...playerSlots, ...bankerSlots]) {
    const card = new h.T.Group();
    card.position.copy(h.table.localToWorld(new h.T.Vector3(...pos)));
    h.app.scene.add(card);
    dealt.push(card);
  }
  h.table.userData.dealerRig.play = async (app, name, opts) => {
    h.played.push(name);
    if (name !== 'discardPacket') return;
    const packet = h.table.getObjectByName('discard-packet');
    assert.equal(packet.children.length, 6);
    opts.onProgress(C.handPaths.discard.release);
    assert.ok(packet.position.y - C.layouts.CARD_W / 2 * Math.sin(packet.rotation.z) > C.layouts.baccarat.feltY,
      'the low edge of the tilted packet is still above the tray floor');
    opts.onProgress(1);
  };
  await C.baccaratMotion.collect(h.app, h.table, dealt);
  const destination = h.table.localToWorld(new h.T.Vector3(...C.layouts.baccarat.discardPos));
  for (const card of dealt) {
    assert.equal(card.parent, h.app.scene);
    assert.ok(Math.abs(card.position.x - destination.x) < 1e-7);
    assert.ok(Math.abs(card.position.z - destination.z) < 1e-7);
  }
  assert.equal(h.app.scene.children.length, 7, 'temporary packet removed');
  assert.deepEqual(h.played, ['collectRow', 'discardPacket', 'baccaratRest']);
});

test('room cancellation during collection does not restore old cards or start another pose', async () => {
  const h = sceneHarness(), card = new h.T.Group(); h.app.scene.add(card);
  h.table.userData.dealerRig.play = async (app, name, opts) => {
    h.played.push(name);
    if (name !== 'discardPacket') return;
    await new Promise(resolve => setImmediate(resolve));
    app.roomGen++;
    opts.onProgress(1);
  };
  await C.baccaratMotion.collect(h.app, h.table, [card]);
  assert.notEqual(card.parent, h.app.scene, 'old card is not resurrected in scene');
  assert.deepEqual(h.played, ['collectHand', 'discardPacket']);
  assert.equal(h.table.getObjectByName('discard-packet'), undefined);
  assert.equal(h.app.scene.children.length, 1);
});

test('baccarat Banker payout accounts for commission and cancels without a later gesture', async () => {
  const h = sceneHarness(), stake = new h.T.Group();
  stake.position.set(0.5, 0.825, 0.4); h.table.add(stake);
  C.chips = {
    CHIP_H: 0.005,
    makeChip(value) { const chip = new h.T.Group(); chip.userData.value = value; return chip; },
    async slideStack(app, mesh, to) { mesh.position.set(...to); },
  };
  const paid = await C.baccaratMotion.settle(h.app, h.table, stake, true, 475);
  assert.equal(paid.children.reduce((sum, chip) => sum + chip.userData.value, 0), 475);
  assert.ok(Math.abs(paid.position.x - 0.565) < 1e-7);
  assert.deepEqual(h.played, ['payStack']);
  assert.equal(stake.position.x, 0.5, 'original stake remains in place');
  h.played.length = 0;
  h.table.userData.dealerRig.play = async (app, name) => { h.played.push(name); app.roomGen++; };
  assert.equal(await C.baccaratMotion.settle(h.app, h.table, stake, false, 0), null);
  assert.deepEqual(h.played, ['receiveStack'], 'no bank transfer after cancelled pickup');
  assert.equal(h.table.getObjectByName('collection-rake'), undefined);
});

test('blackjack collects the right split first, skips empty seats and adds the dealer row last', async () => {
  const { T, app, table, played } = sceneHarness(), L = C.layouts.blackjack;
  const at = (seat, offset, index = 0) => {
    const angle = (L.seat.angleStart - L.seat.angleStep * seat) * Math.PI / 180;
    const [x, z] = L.seatPoint(angle, L.seat.cardsR - index * L.seat.stackDr, offset);
    return [x, L.cardY + 0.0015 * index, z];
  };
  const world = p => table.localToWorld(new T.Vector3(...p));
  const card = (seat, pos) => {
    const mesh = new T.Group();
    mesh.position.copy(world(pos));
    mesh.userData = { seat, card: { r: 8, s: 0 } };
    app.scene.add(mesh);
    return mesh;
  };
  const pair = [card(3, at(3, 0)), card(3, at(3, 0, 1))];
  const plans = pair.map((mesh, index) => ({ mesh, pos: at(3, index ? -L.seat.splitDx : L.seat.splitDx) }));
  const rig = table.userData.dealerRig;
  rig.play = async (a, name, { onProgress }) => {
    assert.equal(name, 'splitPair');
    const { first, lift, second } = C.handPaths.parted;
    onProgress(first - 0.01);
    assert.ok(pair[1].position.distanceTo(world(at(3, 0, 1))) < 1e-7);
    onProgress((lift + second) / 2);
    const [x, , z] = world(plans[1].pos).toArray();
    assert.ok(Math.hypot(pair[1].position.x - x, pair[1].position.z - z) < 1e-7);
    assert.ok(pair[1].position.y > pair[0].position.y + 1e-4, 'the upper card stays on top while they overlap');
    assert.ok(pair[0].position.distanceTo(world(at(3, 0))) < 1e-7);
    onProgress(1);
  };
  await C.tableMotion.split(app, table, plans);
  assert.ok(pair[0].position.distanceTo(world(plans[0].pos)) < 1e-7);
  assert.ok(pair[1].position.distanceTo(world(plans[1].pos)) < 1e-7);
  const hands = [
    [pair[0], card(3, at(3, L.seat.splitDx, 1))],
    [pair[1], card(3, at(3, -L.seat.splitDx, 1))],
    [card(0, at(0, 0)), card(0, at(0, 0, 1))],
    L.dealerSlots.map(pos => card(null, pos)),
  ];
  const cards = hands.flat();
  const packet = [];
  const order = [hands[1], hands[0], [], hands[2], hands[3]];
  rig.play = async (a, name, { onProgress }) => {
    const next = order[played.length];
    played.push(name);
    if (name === 'discardPacket') {
      assert.equal(table.getObjectByName('discard-packet').children.length, cards.length);
      onProgress(1);
      return;
    }
    const starts = cards.map(mesh => mesh.position.clone());
    onProgress(0.45);
    cards.forEach((mesh, i) => assert.equal(mesh.position.distanceTo(starts[i]) > 1e-6, packet.includes(mesh),
      'only the existing packet moves on approach'));
    onProgress(1);
    packet.push(...next);
    const pile = table.worldToLocal(packet[0].position.clone());
    cards.forEach((mesh, i) => {
      assert.equal(mesh.position.distanceTo(starts[i]) > 1e-6, packet.includes(mesh));
      if (!packet.includes(mesh)) return;
      const p = table.worldToLocal(mesh.position.clone());
      assert.ok(Math.hypot(p.x - pile.x, p.z - pile.z) < 1e-6, 'all collected cards travel together');
    });
    assert.equal(table.getObjectByName('collection-rake'), undefined);
  };
  table.userData.discard = { userData: { count: 7, setCount(n) { this.count = n; } } };
  await C.tableMotion.collect(app, table, cards, L);
  assert.deepEqual(played, ['sweepStart', 'sweepNext', 'sweepPass', 'sweepNext', 'sweepDealer', 'discardPacket']);
  assert.equal(table.userData.discard.userData.count, 7 + cards.length);
  assert.ok(cards.every(mesh => mesh.parent === app.scene));
});

test('a busted hand goes straight to the tray without disturbing other hands', async () => {
  const { app, T, table, played } = sceneHarness(), L = C.layouts.blackjack;
  const [active, bust, house] = [[2, 0.19, 1.01], [5, 0.83, 0.58], [null, -0.30, 0.39]].map(([seat, x, z]) => {
    const mesh = new T.Group();
    mesh.position.copy(table.localToWorld(new T.Vector3(x, L.cardY, z)));
    mesh.userData = { seat, card: { r: 8, s: 0 } };
    app.scene.add(mesh);
    return mesh;
  });
  const held = active.position.clone(), dealer = house.position.clone();
  table.userData.discard = { userData: { count: 5, setCount(n) { this.count = n; } } };
  await C.tableMotion.collect(app, table, [bust], L);
  assert.deepEqual(played, ['collectHand', 'discardPacket']);
  assert.ok(active.position.equals(held) && house.position.equals(dealer));
  assert.equal(table.userData.discard.userData.count, 6);
  app.REDUCED = true;
  table.userData.dealerRig = null;
  await C.tableMotion.collect(app, table, [house, active], L);
  assert.equal(table.userData.discard.userData.count, 8);
  assert.equal(table.getObjectByName('discard-packet'), undefined);
});

test('leaving a blackjack game during a sweep stops the handoff and discard', async () => {
  const { app, T, table, played } = sceneHarness(), L = C.layouts.blackjack;
  const cards = [0, 3, 5].map(seat => {
    const mesh = new T.Group();
    const [x, z] = L.seatPoint((L.seat.angleStart - seat * L.seat.angleStep) * Math.PI / 180, L.seat.cardsR);
    mesh.position.copy(table.localToWorld(new T.Vector3(x, L.cardY, z)));
    mesh.userData.seat = seat;
    app.scene.add(mesh);
    return mesh;
  });
  let alive = true;
  const before = cards.map(mesh => mesh.position.clone());
  table.userData.dealerRig.play = async (a, name, { onProgress }) => {
    played.push(name);
    if (name === 'sweepNext') {
      onProgress(0.5);
      alive = false;
    }
    onProgress(1);
  };
  await C.tableMotion.collect(app, table, cards, L, () => alive);
  assert.deepEqual(played, ['sweepStart', 'sweepNext']);
  assert.ok(cards[0].position.equals(before[0]) && cards[1].position.equals(before[1]));
  assert.equal(table.getObjectByName('discard-packet'), undefined);
});
