import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function setup(inspect = () => {}) {
  let now = 0;
  const context = vm.createContext({ console, performance: { now: () => now } });
  const load = path => vm.runInContext(readFileSync(new URL('../' + path, import.meta.url), 'utf8'), context);
  load('vendor/three-0.149.0.min.js');
  for (const file of ['logic/layouts', 'logic/hand-paths', 'engine/assets', 'engine/cards',
    'engine/chips3d', 'engine/table-motion', 'floor/tables/blackjack-table']) load('src/' + file + '.js');
  const { CASINO: C, THREE } = context;
  C.rig = { makePlayerHand() { assert.fail('dealer must pick up the wager directly'); } };
  C.assets.canvasTexture = () => new THREE.Texture();
  const table = C.floor.tables.blackjack(), layout = C.layouts.blackjack;
  table.position.set(4, 0, -3); table.rotation.y = 1.2;
  const stock = new Map(), original = new Set(table.children);
  table.getObjectByName('blackjack-chip-rack').traverse(mesh => {
    if (Object.hasOwn(mesh.userData, 'value')) stock.set(mesh.userData.value, mesh.userData);
  });
  const count = value => stock.get(value).count;
  const hooks = new Set(), calls = [], palm = new THREE.Vector3();
  const tick = () => { now += 1000; for (const hook of [...hooks]) hook(); };
  const app = {
    scene: new THREE.Scene(), roomGen: 1,
    onFrame: fn => hooks.add(fn), offFrame: fn => hooks.delete(fn),
  };
  app.scene.add(table);
  table.userData.dealerRig = {
    handContactWorld: () => palm,
    async play(_, name, { refs, on, onProgress }) {
      calls.push(name);
      const bundle = table.children.find(child => !original.has(child));
      for (const { at, ref, event } of C.handPaths.PATHS[name].hands.R) {
        if (ref) palm.set(...refs[ref]);
        on?.[event]?.(palm, { side: 'R' });
        // Simulate a dropped frame between lifting and releasing the chips.
        if (name !== 'takeFromRack' || at !== 0.71) onProgress(at);
        inspect(name, event, bundle);
      }
      tick();
    },
  };
  const world = point => table.localToWorld(new THREE.Vector3(...point)).toArray();
  const spot = table.userData.bj.spotLocal(5, 'main');
  const bets = C.chips.createBetStacks(app, {
    table, layout, getSpotPos: () => world(spot), dealerPos: world(layout.rackPos), source: world([0, 0.9, 1.72]),
  });
  async function settle(values, profit = 0, landed = () => {}) {
    for (const value of values) bets.add('5:main', value);
    tick();
    const done = bets.settle('5:main', profit ? 'win' : 'lose', profit);
    await new Promise(resolve => setImmediate(resolve));
    landed(app.scene.children.filter(o => o !== table));
    // Tall payouts can require more than one slide to the player.
    for (let i = 0; hooks.size && i < 10; i++) {
      tick(); await new Promise(resolve => setImmediate(resolve));
    }
    await done;
    assert.equal(hooks.size, 0);
    assert.equal(app.scene.children.length, 1);
    assert.equal(table.children.length, original.size, 'no transient bundle remains');
  }
  return { count, calls, table, app, bets, spot, settle, chips: C.chips };
}

test('a losing bet stays on its spot until the dealer takes it to the counting area', async () => {
  const h = setup((name, event, bundle) => {
    if (name !== 'collectWager') return;
    const chip = bundle.children[0];
    const [x, y, z] = h.spot;
    if (event === 'release') {
      assert.ok(Math.abs(chip.position.z - 0.57) < 1e-8);
    } else if (event === 'grab') {
      assert.ok(Math.hypot(chip.position.x - x, chip.position.z - z) < 1e-8);
      assert.ok(Math.abs(chip.position.y - y - h.chips.CHIP_H / 2) < 1e-8);
    }
    assert.equal(h.count(100), before);
  });
  const before = h.count(100);
  await h.settle([100, 100]);
  assert.deepEqual(h.calls, ['collectWager', 'returnToRack']);
  assert.equal(h.count(100), before + 2);
});

test('leaving during a loss pickup cancels sorting and leaves rack stock untouched', async () => {
  const h = setup((name, event) => {
    if (name === 'collectWager' && event === 'grab') h.bets.disposeAll();
  });
  const values = [50, 100], before = values.map(h.count);
  await h.settle(values);
  assert.deepEqual(h.calls, ['collectWager']);
  assert.deepEqual(values.map(h.count), before);
});

test('a mixed loss separates into one stack per colour before any chip reaches the rack', async () => {
  const h = setup((name, event, bundle) => {
    if (name !== 'sortStack' || event !== 'release') return;
    const [a, b, c, d] = bundle.children;
    assert.equal(a.position.x, c.position.x);
    assert.ok(Math.abs(c.position.y - a.position.y - h.chips.CHIP_H) < 1e-8);
    assert.equal(new Set([a.position.x, b.position.x, d.position.x]).size, 3);
    assert.deepEqual(values.map(h.count), before);
  });
  const values = [100, 50, 500], before = values.map(h.count);
  await h.settle([100, 50, 100, 500]);
  assert.deepEqual(h.calls, ['collectWager', 'sortStack', 'returnToRack', 'returnToRack', 'returnToRack']);
  assert.deepEqual(values.map(h.count), [before[0] + 2, before[1] + 1, before[2] + 1]);
});

test('blackjack pays 50 + 25 flat beside the original 50 on a rotated table', async () => {
  const pickups = [];
  const h = setup((name, event, bundle) => {
    if (name === 'takeFromRack' && event === 'grab') {
      pickups.push(Array.from(bundle.children.filter(chip => chip.visible), chip => chip.userData.value));
    }
  });
  const before = [50, 25].map(h.count);
  await h.settle([50], 75, chips => {
    assert.deepEqual(Array.from(chips, chip => chip.userData.value), [50, 50, 25]);
    const [stake, first, last] = chips.map(chip => h.table.worldToLocal(chip.position.clone()));
    assert.ok(Math.abs(stake.x - h.spot[0]) < 1e-8 && Math.abs(stake.z - h.spot[2]) < 1e-8);
    assert.ok(Math.abs(stake.distanceTo(first) - 2.5 * h.chips.CHIP_RADIUS) < 1e-8);
    assert.ok(Math.abs(last.y - first.y - h.chips.CHIP_H) < 1e-8);
    for (const chip of chips) {
      assert.ok(chip.visible, 'all chips have left the rack');
      assert.ok(chip.up.clone().applyQuaternion(chip.quaternion).y > 0.999, 'payout lands flat');
    }
  });
  assert.deepEqual(h.calls, ['takeFromRack', 'takeFromRack', 'pushPayout']);
  assert.deepEqual(pickups, [[50], [50, 25]], 'each denomination appears at its own pickup');
  assert.deepEqual([50, 25].map(h.count), before.map(n => n - 1));
});

test('a win mirrors the actual rack chips, including repeated and mixed denominations', async () => {
  for (const [wager, profit, expected] of [
    [[100, 100, 100, 100, 100], 500, [100, 100, 100, 100, 100]],
    [[50, 100, 50], 200, [50, 100, 50]],
    [[50, 100, 50], 300, [50, 100, 50, 50, 50]],
    [[500, 500], 1500, [500, 500, 500]],
    [[50, 50, 50], 225, [50, 50, 50, 50, 25]],
  ]) {
    const h = setup();
    await h.settle(wager, profit, chips => {
      const values = Array.from(chips, chip => chip.userData.value);
      assert.deepEqual(values.slice(0, wager.length), wager);
      assert.deepEqual(values.slice(wager.length), expected);
    });
  }
});

test('a tall 3:2 win pays every matching chip in separate cuts', async () => {
  const payouts = [];
  const h = setup((name, event, bundle) => {
    if (name === 'takeFromRack' && event === 'grab') {
      payouts.push(Array.from(bundle.children, chip => chip.userData.value));
    }
  });
  await h.settle(Array(20).fill(100), 3000);
  assert.deepEqual(payouts, [Array(20).fill(100), Array(10).fill(100)]);
  assert.deepEqual(h.calls, ['takeFromRack', 'pushPayout', 'takeFromRack', 'pushPayout']);
});

test('a capped 21+3 payout combines 19 chips and a counted plaque with its full remainder', async () => {
  const h = setup(), before = [5000, null].map(h.count);
  await h.settle([5000], 500000, chips => {
    assert.equal(chips.length, 21);
    assert.equal(chips.at(-1).userData.value, 405000);
    assert.equal(chips.reduce((sum, chip) => sum + chip.userData.value, 0), 505000);
  });
  assert.deepEqual([5000, null].map(h.count), [before[0] - 19, before[1] - 1]);
  assert.deepEqual(h.calls, ['takeFromRack', 'takeFromRack', 'pushPayout']);
});

test('a 21-chip loss uses two grips and exchanges stock before the roll overflows', async () => {
  const h = setup();
  await h.settle(Array(21).fill(100));
  assert.equal(h.calls.filter(call => call === 'returnToRack').length, 2);
  const capacity = h.table.userData.chipRack.capacity;
  assert.equal(h.count(100), Math.floor((capacity - 20) / 2) + 21);
});

test('departure during a payout slide removes the bundle and settles pending animation work', async () => {
  const h = setup((name, event, bundle) => {
    if (name !== 'pushPayout' || event !== 'release') return;
    assert.ok(bundle.userData.chipSlide);
    h.bets.disposeAll();
    assert.equal(bundle.parent, null);
  });
  await h.settle([50], 75);
  assert.equal(h.calls.at(-1), 'pushPayout');
});

test('reduced motion updates the same rack counts without invoking dealer paths', async () => {
  const h = setup();
  h.app.REDUCED = true;
  const before = [25, 50, 100].map(h.count);
  await h.settle([50], 75);
  await h.settle([100, 50, 100]);
  assert.deepEqual([25, 50, 100].map(h.count), [before[0] - 1, before[1], before[2] + 2]);
  assert.deepEqual(h.calls, []);
});
