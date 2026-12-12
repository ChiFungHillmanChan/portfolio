import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({ console });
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
    table.userData.dealerRig = { async play(app, name, { onProgress, refs }) {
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
      if (name === 'unloadShoe') {
        assert.equal(start.filter(p => p.x > 0.45).length, left);
        assert.equal(start.filter(p => p.x < -0.45).length, 208 - left);
      }
      for (let i = 1; i <= 40; i++) {
        onProgress(i / 40);
        for (const p of positions(mesh)) {
          assert.ok(Number.isFinite(p.x + p.y + p.z));
          assert.ok(p.y > L.feltY, 'no card below the felt in ' + name);
        }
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
      if (name === 'cutShoe') {
        assert.equal(pass, 4);
        assert.deepEqual(end.map((p, i) => i).sort((a, b) => end[b].y - end[a].y), Array.from(draw));
      }
      if (name === 'reloadShoe') {
        const pose = new THREE.Object3D();
        draw.forEach((id, i) => {
          C.cards.inShoe(pose, i);
          assert.ok(end[id].distanceTo(pose.position.applyMatrix4(shoe.matrix)) < 1e-6);
        });
      }
    } };
    await C.tableMotion.shuffle(app, table, L);
    assert.deepEqual(names, ['unloadShoe', 'washShoe', ...Array(4).fill('rifflePacket'), 'cutShoe', 'reloadShoe']);
    assert.equal(shoe.userData.remaining, 208);
    assert.equal(shoe.getObjectByName('shoe-stock').visible, true);
    assert.equal(discard.userData.count, 0);
    assert.equal(table.getObjectByName('shuffle-packet'), undefined);
  });
}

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
