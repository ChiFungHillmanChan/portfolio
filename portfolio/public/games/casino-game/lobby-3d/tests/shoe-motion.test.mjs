import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

let now = 0;
const context = vm.createContext({ console, clearTimeout, performance: { now: () => now } });
const load = file => vm.runInContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), context);
load('vendor/three-0.149.0.min.js');
for (const file of ['logic/layouts', 'logic/ik', 'logic/hand-paths', 'logic/baccarat-roads',
  'engine/tween', 'engine/assets', 'engine/cards', 'engine/shoe-motion', 'engine/table-motion']) load('src/' + file + '.js');
const { THREE, CASINO: C } = context;
C.assets = { canvasTexture: () => new THREE.Texture() };

function setup(game, left) {
  const L = C.layouts[game];
  const table = new THREE.Group();
  table.rotation.y = 0.73;
  table.position.set(2, 0.08, -1);
  const shoe = C.cards.makeShoe(L.decks);
  shoe.position.set(...L.shoePos);
  shoe.rotation.y = L.shoeYaw;
  shoe.userData.setCount(left);
  const discard = C.cards.makeDiscardTray(L.decks);
  discard.position.set(...L.discardPos);
  discard.userData.setCount(L.decks * 52 - left);
  table.add(shoe, discard);
  Object.assign(table.userData, { shoe, discard });
  table.updateMatrixWorld(true);
  return { L, table, shoe, discard };
}

const positions = mesh => {
  const matrix = new THREE.Matrix4();
  return Array.from({ length: mesh.count }, (_, i) => {
    mesh.getMatrixAt(i, matrix);
    return new THREE.Vector3().setFromMatrixPosition(matrix);
  });
};

for (const left of [208, 17]) {
  test('four-deck exchange from ' + left + ' remaining cards preserves the entire pack until reload', async () => {
    const { L, table, shoe, discard } = setup('baccarat', left);
    const { packets, draw } = C.baccaratRoads.shufflePlan();
    const names = [];
    let pass = 0;
    const app = { roomGen: 3 };
    let carried = 0;
    table.userData.dealerRig = { async play(app, name, { onProgress, refs, stacks, hold }) {
      const mesh = table.getObjectByName('shuffle-packet');
      names.push(name);
      assert.equal(mesh.count, 208);
      assert.equal(shoe.userData.remaining, 0);
      assert.equal(discard.userData.count, 0);
      assert.equal(shoe.getObjectByName('shoe-stock').visible, false);
      assert.equal(C.handPaths.validatePath(C.handPaths.PATHS[name]).length, 0);
      for (const path of Object.values(C.handPaths.PATHS[name].hands)) {
        for (const point of path) if (point.ref) assert.ok(refs[point.ref].every(Number.isFinite));
      }
      onProgress(0);
      const start = positions(mesh);
      // The used cards come out of the tray first, then the stock.
      if (name === 'carryPack') {
        assert.equal(start.filter(p => p.x > 0.45).length, left);
        assert.equal(start.filter(p => p.x < -0.45).length, carried ? 0 : 208 - left);
        carried++;
      }
      for (let i = 1; i <= 40; i++) {
        onProgress(i / 40);
        for (const p of positions(mesh)) {
          assert.ok(Number.isFinite(p.x + p.y + p.z));
          assert.ok(p.y > L.feltY, 'no card below the felt in ' + name);
        }
        // Both palms follow the cards, on opposite sides and above the felt.
        const palms = ['L', 'R'].map(side => hold(side, i / 40));
        if (palms[0] && palms[1]) assert.ok(palms[0].at[0] > palms[1].at[0], 'hands crossed in ' + name);
        for (const palm of palms) assert.ok(!palm || palm.at[1] > L.feltY + 0.02);
        for (const { at, half } of stacks(i / 40)) assert.ok([...at, ...half].every(Number.isFinite));
      }
      const end = positions(mesh);
      if (name === 'washShoe') {
        assert.equal(end.filter(p => p.x < -0.2).length, 104);
        assert.equal(end.filter(p => p.x > 0.2).length, 104);
      }
      if (name === 'rifflePacket') {
        const moved = end.map((p, index) => index).filter(i => start[i].distanceTo(end[i]) > 0.0001);
        assert.equal(moved.length, 52);
        assert.deepEqual(moved.sort((a, b) => end[a].y - end[b].y), Array.from(packets[pass++]));
      }
      if (name === 'squarePack') {
        assert.equal(pass, 4);
        assert.deepEqual(end.map((p, i) => i).sort((a, b) => end[b].y - end[a].y), Array.from(draw));
      }
      if (name === 'loadPack') {
        const pose = new THREE.Object3D();
        draw.forEach((id, i) => {
          C.cards.inShoe(pose, i);
          assert.ok(end[id].distanceTo(pose.position.applyMatrix4(shoe.matrix)) < 1e-6);
        });
      }
    } };
    await C.tableMotion.shuffle(app, table, L);
    assert.deepEqual(names, [...Array(left < 208 ? 2 : 1).fill('carryPack'), 'washShoe', ...Array(4).fill('rifflePacket'), 'squarePack', 'loadPack']);
    assert.equal(shoe.userData.remaining, 208);
    assert.equal(shoe.getObjectByName('shoe-stock').visible, true);
    assert.equal(discard.userData.count, 0);
    assert.equal(table.getObjectByName('shuffle-packet'), undefined);
  });
}

test('blackjack washes two stocks, riffles six packets and inserts a separate yellow card at the actual cut', async () => {
  const { table, L, shoe } = setup('blackjack', 197);
  const names = [], moved = new Set();
  const cutRemaining = 213;
  let loaded;
  table.userData.dealerRig = { async play(app, name, { onProgress }) {
    names.push(name);
    const mesh = table.getObjectByName('shuffle-packet');
    const marker = table.getObjectByName('cut-card-aside');
    assert.equal(mesh.count, 312);
    assert.equal(C.handPaths.validatePath(C.handPaths.PATHS[name]).length, 0);
    onProgress(0);
    const start = positions(mesh);
    onProgress(0.5);
    if (name === 'insertCutCard') {
      // The pack stays whole. The yellow card comes in from the side.
      assert.ok(positions(mesh).every(p => Math.abs(p.x) < 1e-6));
      assert.ok(marker.position.x < -0.15 && marker.position.y > L.feltY + 0.1);
    }
    if (name === 'rifflePacket' && moved.size) {
      const top = Math.max(...Array.from(moved, i => start[i].y));
      for (const t of [0.89, 0.91, 0.94]) {
        onProgress(t);
        const packet = positions(mesh).filter((p, i) => !moved.has(i) && Math.abs(p.x) < 0.1);
        assert.equal(packet.length, 52);
        assert.ok(packet.every(p => p.y > top), 'packet clears the previous decks');
      }
    }
    onProgress(1);
    const end = positions(mesh);
    if (name === 'washShoe') {
      assert.equal(end.filter(p => p.x < -0.2).length, 156);
      assert.equal(end.filter(p => p.x > 0.2).length, 156);
    }
    if (name === 'rifflePacket') {
      const packet = start.map((p, i) => i).filter(i => end[i].distanceTo(start[i]) > 0.001);
      assert.equal(packet.length, 52);
      assert.equal(packet.filter(i => start[i].x < 0).length, 26);
      for (const i of packet) moved.add(i);
    }
    if (name === 'insertCutCard') {
      assert.equal(moved.size, 312);
      assert.equal(end.filter(p => p.y < marker.position.y).length, cutRemaining);
      assert.equal(marker.position.x, 0);
      assert.ok(marker.position.z < end[0].z - 0.01, 'yellow tab stands clear of the paper edges');
    }
    if (name === 'loadPack') loaded = marker.getWorldPosition(new THREE.Vector3());
  } };
  await C.tableMotion.shuffle({ roomGen: 1 }, table, L, { cutRemaining });
  assert.deepEqual(names, ['carryPack', 'carryPack', 'washShoe', ...Array(6).fill('rifflePacket'),
    'squarePack', 'insertCutCard', 'loadPack']);
  assert.equal(table.getObjectByName('cut-card-aside'), undefined);
  const marker = shoe.getObjectByName('shoe-cut-card');
  assert.ok(marker.visible);
  assert.ok(loaded.distanceTo(marker.getWorldPosition(new THREE.Vector3())) < 1e-6, 'no jump at reload');
  const z = marker.position.z;
  shoe.userData.takeCard();
  assert.ok(marker.position.z > z);
  assert.equal(shoe.userData.remaining, 311);
});

test('a cut during play is dealt aside by hand without costing a card or entering the discard count', async () => {
  const { table, L, shoe, discard } = setup('blackjack', 202);
  const frames = new Set(), calls = [];
  const app = {
    scene: new THREE.Group(), roomGen: 1, onFrame: f => frames.add(f), offFrame: f => frames.delete(f),
  };
  shoe.userData.setCutRemaining(201);
  const marker = shoe.getObjectByName('shoe-cut-card');
  let palm;
  table.userData.dealerRig = {
    handContactWorld: () => palm,
    async play(app, name, { on, onProgress, refs }) {
      assert.equal(name, 'blackjackDeal');
      palm = new THREE.Vector3(...refs.shoe);
      const current = app.scene.children.at(-1);
      calls.push(current.userData.card);
      on.grab(palm, { side: 'L' });
      onProgress(0.22);
      assert.ok(current.visible, 'card is visible in the drawing hand');
      if (!current.userData.card) {
        assert.ok(current.children[0].visible && !marker.visible);
        assert.equal(shoe.userData.remaining, 201);
      }
      palm.set(...refs.target);
      on.release(palm);
      now += 1000;
      for (const frame of frames) frame();
    },
  };
  const pitch = r => C.tableMotion.pitch(app, table, C.cards.makeCard({ r, s: 0 }, 'red'), L.dealerSlots[0]);
  await pitch(3);
  assert.ok(shoe.userData.cutAtFront);
  await pitch(9);
  assert.deepEqual(calls.map(card => card?.r ?? null), [3, null, 9]);
  assert.equal(shoe.userData.remaining, 200);
  assert.equal(discard.userData.count, 110);
  assert.ok(table.getObjectByName('cut-card-aside'));
  assert.equal(frames.size, 0);
  await C.tableMotion.shuffle({ roomGen: 1, REDUCED: true }, table, L, { cutRemaining: 189 });
  assert.equal(table.getObjectByName('cut-card-aside'), undefined);
  assert.equal(shoe.userData.cutRemaining, 189);
  assert.ok(marker.visible);
});

test('cancelled insertion restores the prior cut and does not leave a second marker on the felt', async () => {
  const { table, L, shoe, discard } = setup('blackjack', 271);
  shoe.userData.setCutRemaining(171);
  const marker = shoe.getObjectByName('shoe-cut-card');
  const before = marker.position.clone();
  table.userData.dealerRig = { async play(app, name, { onProgress }) {
    onProgress(0.55);
    if (name === 'insertCutCard') C.shoeMotion.cancel(table);
  } };
  await C.tableMotion.shuffle({ roomGen: 1 }, table, L, { cutRemaining: 213 });
  assert.equal(table.getObjectByName('cut-card-aside'), undefined);
  assert.equal(table.getObjectByName('shuffle-packet'), undefined);
  assert.equal(shoe.userData.remaining, 271);
  assert.equal(discard.userData.count, 41);
  assert.equal(shoe.userData.cutRemaining, 171);
  assert.ok(marker.visible && marker.position.equals(before));
});

test('interruption restores the original stock and discards without leaking temporary meshes', async () => {
  const { table, L, shoe, discard } = setup('baccarat', 18);
  let active = true, released = false;
  table.userData.dealerRig = { async play(app, name, { onProgress }) {
    assert.ok(active);
    onProgress(0.55);
    if (name === 'rifflePacket') {
      table.getObjectByName('shuffle-packet').addEventListener('dispose', () => { released = true; });
      active = false;
    }
  } };
  await C.tableMotion.shuffle({ roomGen: 4 }, table, L, { alive: () => active });
  assert.ok(released);
  assert.equal(shoe.userData.remaining, 18);
  assert.equal(discard.userData.count, 190);
  assert.equal(table.getObjectByName('shuffle-packet'), undefined);
  assert.equal(shoe.getObjectByName('shoe-follower').visible, true);
});

test('reduced motion exchanges all six blackjack decks without waiting on a rig', async () => {
  const { table, L, shoe, discard } = setup('blackjack', 31);
  table.userData.dealerRig = { play() { assert.fail('unexpected animation'); } };
  await C.tableMotion.shuffle({ roomGen: 1, REDUCED: true }, table, L);
  assert.equal(shoe.userData.remaining, 312);
  assert.equal(discard.userData.count, 0);
  const follower = shoe.getObjectByName('shoe-follower'), z = follower.position.z;
  shoe.userData.takeCard();
  assert.ok(follower.position.z > z);
  assert.equal(shoe.getObjectByName('shoe-stock').count, 311);
});

test('a previous dealer cannot overwrite a fresh shoe when a player leaves mid-shuffle', async () => {
  const { table, L, shoe, discard } = setup('baccarat', 15);
  let resume;
  const paused = new Promise(resolve => { resume = resolve; });
  table.userData.dealerRig = { play: () => paused };
  const pending = C.tableMotion.shuffle({ roomGen: 1 }, table, L);
  assert.equal(shoe.userData.remaining, 0);
  C.shoeMotion.cancel(table);
  assert.equal(table.getObjectByName('shuffle-packet'), undefined);
  await C.tableMotion.shuffle({ roomGen: 1, REDUCED: true }, table, L);
  shoe.userData.takeCard();
  resume();
  await pending;
  assert.equal(shoe.userData.remaining, 207);
  assert.equal(discard.userData.count, 0);
  assert.equal(shoe.getObjectByName('shoe-stock').visible, true);
  assert.equal(shoe.getObjectByName('shoe-edges').visible, true);
});
