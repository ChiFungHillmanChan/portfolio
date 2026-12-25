import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { betSpots, settlementSpots } from '../roulette-map.js';

function setup(withDealer = false) {
  const hooks = new Set();
  let now = 0;
  const ctx = vm.createContext({ performance: { now: () => now }, setTimeout, clearTimeout, crypto });
  const run = (path) => vm.runInContext(readFileSync(new URL('../' + path, import.meta.url), 'utf8'), ctx);
  run('vendor/three-0.149.0.min.js');
  const T = ctx.THREE;
  const C = ctx.CASINO = {
    assets: {
      canvasTexture: () => new T.Texture(),
      woodMaterial: () => new T.MeshStandardMaterial(), goldMaterial: () => new T.MeshStandardMaterial(),
      makeGlowPad: () => { const g = new T.Group(); g.userData.setBright = () => {}; return g; },
    },
    character: { ready: 'unavailable' },
    app: { roomGen: 1, REDUCED: true, onFrame: (fn) => hooks.add(fn), offFrame: (fn) => hooks.delete(fn) },
    tween: { to: (obj, values, ms, ease, done) => { Object.assign(obj, values); done?.(); } },
  };
  if (withDealer) {
    C.app.REDUCED = false;
    run('src/engine/tween.js');
    run('src/logic/ik.js');
    run('src/logic/hand-paths.js');
    run('src/engine/rig.js');
    C.assets.makeDealer = opts => {
      const rig = C.rig.makeHumanRig(opts);
      const root = new T.Group();
      root.add(rig.group); root.userData.rig = rig;
      root.userData.idle = app => rig.setIdle(app);
      return root;
    };
  }
  run('src/engine/chips3d.js');
  run('src/logic/layouts.js');
  run('src/logic/roulette-physics.js');
  run('src/logic/roulette-cover.js');
  run('src/floor/tables/roulette-table.js');
  const table = C.floor.tables.roulette({ withDealer, dealerSeed: 'roulette' });
  return { C, T, table, hooks, tick(time) {
    const dt = (time - now) / 1000;
    now = time;
    [...hooks].forEach(hook => hook(dt, time / 1000));
  } };
}

test('roulette marker and live chip mapping agree on all 37 printed cells', async () => {
  const { C, table } = setup();
  const felt = C.floor.ROULETTE_FELT;
  for (let n = 0; n <= 36; n++) {
    const spot = betSpots({ straight: { [n]: 100 } }, felt)[0];
    const [x, z] = felt.numberCenter(n);
    assert.ok(Math.abs(x - spot.x) < 1e-10);
    assert.ok(Math.abs(z - spot.z) < 1e-10);
    await table.userData.placeDolly(n);
    const marker = table.getObjectByName('roulette-dolly');
    assert.equal(marker.position.x, x);
    assert.equal(marker.position.z, z);
  }
});

test('roulette dealer grips the ball, drives the rotor and releases at the guide rail on a rotated table', async () => {
  const { C, table, hooks, tick } = setup(true);
  table.rotation.y = -Math.PI / 2;
  table.position.set(4.3, 0, -6.2);
  const rig = table.userData.dealerRig;
  const ball = table.getObjectByName('roulette-ball');
  const rotor = table.getObjectByName('roulette-rotor');
  const startY = rotor.rotation.y;
  const start = ball.position.clone();
  const W = C.roulettePhysics.GEOMETRY;
  const restingHooks = hooks.size;
  let launches = 0;
  const spin = table.userData.spinTo(11, { onLaunch() { launches++; } });
  await Promise.resolve();
  const duration = C.handPaths.PATHS.rouletteLaunch.dur;
  let previousX, previousSpeed = 0, loadedX;
  for (const t of [0.15, 0.29, 0.4, 0.48, 0.56, 0.61, 0.66, 0.70, 0.72, 0.74, 0.76, 0.77]) {
    tick(t * duration);
    const hand = ball.parent.worldToLocal(rig.handContactWorld('R'));
    if (t < 0.29) assert.ok(ball.position.distanceTo(start) < 1e-8);
    else assert.ok(hand.distanceTo(ball.position) < 0.012, 'palm miss at ' + t + ': ' + hand.distanceTo(ball.position));
    if (t <= 0.48) assert.equal(rotor.rotation.y, startY);
    else assert.ok(rotor.rotation.y > startY);
    if (t >= 0.48 && t <= 0.61) {
      const push = ball.parent.worldToLocal(rig.handContactWorld('L'));
      assert.ok(Math.abs(Math.hypot(push.x, push.z) - 0.501) < 0.003, 'driving fingers track the rotating band');
    }
    if (t === 0.70) loadedX = ball.position.x;
    if (t > 0.70) {
      assert.ok(Math.abs(Math.hypot(ball.position.x, ball.position.z) - W.trackRadius) < 0.003, 'follow the rail');
      const speed = (ball.position.x - previousX) * 1000 / ((t === 0.77 ? 0.01 : 0.02) * duration);
      assert.ok(speed > previousSpeed, 'ball gains speed while still in the pinch');
      previousSpeed = speed;
    }
    previousX = ball.position.x;
    if (t < 0.77) assert.equal(launches, 0);
  }
  assert.ok(previousSpeed > 0.8, 'accelerate through the flick');
  assert.ok(ball.position.x - loadedX < 0.115, 'short stroke, without swinging across the bowl');
  assert.equal(launches, 1);
  assert.ok(Math.abs(Math.hypot(ball.position.x, ball.position.z) - W.trackRadius) < 1e-8);
  tick(duration); await Promise.resolve();
  tick(2800); tick(9600);
  await spin;
  tick(32000);
  assert.ok(ball.position.distanceTo(start) < 1e-8, 'ball stops at dealer pickup position');
  assert.equal(hooks.size, restingHooks);
});

test('repeated launches reverse both strokes and the ball trail even for identical results', async () => {
  const { C, table, hooks, tick } = setup(true);
  const rotor = table.getObjectByName('roulette-rotor');
  const ball = table.getObjectByName('roulette-ball');
  const streak = table.getObjectByName('roulette-ball-streak');
  const angle = () => Math.atan2(ball.position.z, ball.position.x);
  const pickup = ball.position.clone();
  const resting = hooks.size;
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  let now = 0;
  // An aborted reach does not consume the next launch direction.
  const cancelled = table.userData.spinTo(32);
  await flush();
  now += 300; tick(now);
  table.userData.cancelSpin();
  await cancelled;
  for (const direction of [1, -1, 1]) {
    const start = now, initial = rotor.rotation.y;
    let launched = 0;
    const spin = table.userData.spinTo(17, { onLaunch: sign => {
      assert.equal(sign, direction);
      launched++;
    } });
    await flush();
    while (!launched && now - start < 5000) {
      now += 10; tick(now); await flush();
    }
    assert.equal(launched, 1);
    const release = angle(), driven = rotor.rotation.y;
    assert.ok((driven - initial) * direction > 0.5, 'rotor was pushed by the left hand');
    assert.ok(Math.abs(release + Math.PI / 2 - direction * 0.35) < 1e-8);
    now += 20; tick(now);
    assert.ok((angle() - release) * direction > 0.25);
    assert.ok((rotor.rotation.y - driven) * direction > 0);
    assert.ok(streak.visible && streak.scale.y === direction);
    for (let frame = 0; frame < 130; frame++) {
      now += 100; tick(now); await flush();
    }
    await spin;
    assert.equal(launched, 1);
    assert.equal(streak.visible, false);
    assert.ok(ball.position.distanceTo(pickup) < 1e-8);
    const error = rotor.rotation.y + angle() - C.roulettePhysics.EU_WHEEL.indexOf(17) * C.roulettePhysics.STEP;
    assert.ok(Math.abs(Math.atan2(Math.sin(error), Math.cos(error))) < 1e-9);
    assert.equal(hooks.size, resting);
  }
});

test('the dealer calls no more bets once the ball is away, passing one hand over the layout', async () => {
  const { table, hooks, tick } = setup(true);
  const rig = table.userData.dealerRig;
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  const hand = side => rig.group.worldToLocal(rig.handContactWorld(side).clone());
  const resting = hooks.size;
  const events = [];
  let now = 0, done = false, min = Infinity, max = -Infinity, other = 0, rest;
  const spin = table.userData.spinTo(23, {
    onLaunch: () => events.push(['launch', now]),
    onClose: () => { events.push(['close', now]); rest = hand('L'); },
  }).then(() => { done = true; });
  while (!done && now < 40000) {
    now += 20; tick(now); await flush();
    if (events.length === 2 && now - events[1][1] < 1700) {
      const x = hand('R').x;
      min = Math.min(min, x); max = Math.max(max, x);
      other = Math.max(other, hand('L').distanceTo(rest));
      assert.ok(!done, 'the ball is still running through the call');
    }
  }
  await spin;
  assert.deepEqual(events.map(e => e[0]), ['launch', 'close'], 'spin first, then one call');
  assert.ok(events[1][1] - events[0][1] > 200, 'the hands leave the wheel before the call');
  assert.ok(max - min > 0.3, 'the right hand crosses the layout: ' + (max - min));
  assert.ok(other < 0.04, 'the left hand stays down: ' + other);
  const coasting = hooks.size;
  now += 32000; tick(now);   // the rotor coasts on after the result, as in the launch test
  assert.equal(hooks.size, resting, 'the signal leaves nothing running: ' + coasting + ' hooks at the result');
});

test('with no dealer hands to show it the call comes at the launch, and never for a cancelled spin', async () => {
  const { table } = setup();
  const events = [];
  await table.userData.spinTo(5, { onLaunch: () => events.push('launch'), onClose: () => events.push('close') });
  assert.deepEqual(events, ['launch', 'close']);

  const live = setup(true);
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  let calls = 0;
  const cancelled = live.table.userData.spinTo(14, { onClose: () => calls++ });
  await flush();
  live.tick(300);
  live.table.userData.cancelSpin();
  await cancelled;
  live.tick(5000);
  assert.equal(calls, 0);
});

test('reduced motion seats the requested result directly and leaves no animation or sound', async () => {
  const { C, table, hooks } = setup();
  let sounds = 0;
  C.sound = { ballSpin: () => sounds++ };
  for (const n of [0, 1, 27, 36]) {
    await table.userData.spinTo(n);
    const rotor = table.getObjectByName('roulette-rotor');
    const ball = table.getObjectByName('roulette-ball');
    const angle = rotor.rotation.y + Math.atan2(ball.position.z, ball.position.x);
    const gap = angle - C.roulettePhysics.EU_WHEEL.indexOf(n) * C.roulettePhysics.STEP;
    assert.ok(Math.abs(Math.atan2(Math.sin(gap), Math.cos(gap))) < 1e-9);
  }
  assert.equal(hooks.size, 0);
  assert.equal(sounds, 0);
});

test('wheel meshes provide 37 correctly oriented recessed pockets and matching solid walls', () => {
  const { C, T, table } = setup();
  const rotor = table.getObjectByName('roulette-rotor');
  const { GEOMETRY: W, EU_WHEEL, STEP } = C.roulettePhysics;
  const floors = rotor.children.filter(m => m.userData.roulettePockets);
  const dividers = rotor.getObjectByName('roulette-dividers');
  const pockets = new Set();
  const matrix = new T.Matrix4();
  const checkAngle = (point, angle) => {
    const delta = Math.atan2(point.z, point.x) - angle;
    assert.ok(Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))) < 1e-6);
  };
  assert.equal(floors.length, 3, 'one draw per pocket finish');
  for (const mesh of floors) {
    assert.ok(mesh.isInstancedMesh);
    assert.equal(mesh.geometry.parameters.innerRadius, W.pocketInner);
    assert.equal(mesh.geometry.parameters.outerRadius, W.pocketOuter);
    assert.ok(Math.abs(mesh.position.y - W.pocketFloor) < 0.001);
    const positions = mesh.geometry.attributes.position;
    for (let i = 0; i < mesh.count; i++) {
      const n = mesh.userData.roulettePockets[i];
      assert.ok(EU_WHEEL.includes(n));
      pockets.add(n);
      mesh.getMatrixAt(i, matrix);
      const center = new T.Vector3();
      for (let vertex = 0; vertex < positions.count; vertex++) {
        center.add(new T.Vector3().fromBufferAttribute(positions, vertex).applyMatrix4(matrix));
      }
      checkAngle(center, EU_WHEEL.indexOf(n) * STEP);
    }
  }
  assert.equal(pockets.size, 37);
  assert.ok(dividers.isInstancedMesh);
  assert.equal(dividers.count, 37);
  assert.equal(dividers.geometry.parameters.height, W.separatorHeight);
  assert.ok(Math.abs(dividers.position.y - W.pocketFloor - W.separatorHeight / 2) < 1e-12);
  for (let i = 0; i < dividers.count; i++) {
    dividers.getMatrixAt(i, matrix);
    const position = new T.Vector3().setFromMatrixPosition(matrix);
    checkAngle(position, (i + 0.5) * STEP);
    assert.ok(Math.abs(position.length() - (W.pocketInner + W.pocketOuter) / 2) < 1e-6);
  }
  const ball = table.getObjectByName('roulette-ball');
  assert.equal(ball.geometry.parameters.radius, W.ballRadius);
  assert.equal(ball.position.y - W.ballRadius, W.pocketFloor);
  assert.equal(ball.parent.name, '', 'ball belongs to stationary mount, never reparented at capture');
});

test('the wheel, colour stacks and recessed chipper share the cloth without moving printed bets', () => {
  const { C, T, table } = setup();
  table.updateMatrixWorld(true);
  const cloth = table.getObjectByName('roulette-felt');
  const feeder = table.getObjectByName('roulette-feeder');
  const bars = table.getObjectByName('roulette-sorter-bars');
  const wheel = table.getObjectByName('roulette-rotor').parent;
  const ray = (x, z) => new T.Raycaster(new T.Vector3(x, 1.5, z), new T.Vector3(0, -1, 0));
  const felt = C.floor.ROULETTE_FELT;
  for (let n = 0; n <= 36; n++) {
    const [x, z] = felt.numberCenter(n);
    const hit = ray(x, z).intersectObject(cloth)[0];
    assert.ok(Math.abs(hit.uv.x - (0.5 + x / felt.FW)) < 1e-6);
    assert.ok(Math.abs(hit.uv.y - (0.5 - z / felt.FD)) < 1e-6);
  }
  const stock = table.children.filter(m => m.name === 'roulette-colour-bank' || m.name === 'roulette-reserve');
  const piles = stock.filter(m => m.userData.bankTop);
  assert.deepEqual(new Set(piles.map(m => m.userData.value)), new Set(Object.keys(C.chips.CHIP_COLORS).map(Number)));
  assert.equal(table.getObjectByName('roulette-working-bank'), undefined, 'no temporary chip tray');
  const matrix = new T.Matrix4();
  for (const mesh of stock) {
    const top = mesh.userData.bankTop;
    let highest = -Infinity;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      const point = new T.Vector3().setFromMatrixPosition(matrix).add(mesh.position);
      if (top && Math.hypot(point.x - top[0], point.z - top[2]) < 1e-6) highest = Math.max(highest, point.y);
      if (point.y > cloth.position.y + C.chips.CHIP_H) continue;
      const r = C.chips.CHIP_RADIUS;
      assert.ok(Math.hypot(point.x - wheel.position.x, point.z) > 0.745 + r);
      assert.ok(point.x + r < (felt.LX / felt.W - 0.5) * felt.FW, 'no stock on printed bets');
      assert.ok(ray(point.x, point.z).intersectObject(cloth).length, 'all stacks stand on cloth');
    }
    if (top) assert.ok(Math.abs(highest + C.chips.CHIP_H - top[1]) < 1e-6, 'return lands on top of the printed pile');
  }
  assert.ok(bars.isInstancedMesh && bars.count >= 7 && bars.parent.rotation.x > 0);
  for (const dx of [-C.chips.CHIP_RADIUS, 0, C.chips.CHIP_RADIUS]) {
    const hits = ray(feeder.position.x + dx, feeder.position.z).intersectObject(table, true);
    assert.ok(hits[0].point.y < cloth.position.y - 0.075, 'a chip-width opening through every deck layer');
    assert.ok(hits.some(hit => hit.object === feeder));
  }
});

test('only the display inventory is instanced and removing the demo bets releases their buffers', () => {
  const { table } = setup();
  const reserve = table.children.filter(mesh => mesh.name === 'roulette-reserve');
  assert.deepEqual(Array.from(reserve, mesh => mesh.count), [13, 15, 13, 15]);
  const bets = table.getObjectByName('roulette-bets');
  let disposed = 0;
  for (const stock of bets.children) {
    assert.ok(stock.isInstancedMesh);
    stock.addEventListener('dispose', () => { disposed++; });
  }
  table.userData.setBets([{ x: 0.12, z: 0.18, amount: 125 }]);
  assert.equal(disposed, 2);
  assert.equal(bets.children.length, 1);
  assert.equal(bets.children[0].children.length, 2, 'a 100 and a 25 remain separate');
  assert.ok(reserve.every(mesh => mesh.parent === table));
});

test('settlement clears losers, preserves winning stakes, pays net winnings, and cleans rake hooks', async () => {
  const { C, table, hooks } = setup();
  const losing = { x: -0.2, z: 0.1, amount: 100 };
  const winning = { x: 0.4, z: 0.2, amount: 100, factor: 2 };
  table.userData.setBets([losing, winning]);
  const bets = table.getObjectByName('roulette-bets');
  const winner = bets.children.find((stack) => stack.position.x === winning.x);
  await table.userData.settleBets({ losingSpots: [losing], winningSpots: [winning] });
  assert.equal(bets.children.length, 2);
  assert.ok(bets.children.includes(winner), 'original winning wager remains');
  const payout = bets.children.find((stack) => stack !== winner);
  assert.equal(payout.children.reduce((total, chip) => total + chip.userData.value, 0), 200);
  assert.equal(payout.position.y, 0.86 + C.chips.CHIP_H / 2);
  assert.deepEqual([...payout.scale.toArray()], [1, 1, 1]);
  assert.equal(table.getObjectByName('roulette-rake').visible, false);
  assert.equal(hooks.size, 0);
});

test('reduced motion restocks every denomination and keeps each pile across spins', async () => {
  const { C, table, hooks } = setup();
  const values = [...Object.keys(C.chips.CHIP_COLORS).map(Number), 0.01];
  const straight = Object.fromEntries(values.map((value, i) => [i + 1, value]));
  const losses = betSpots({ straight }, C.floor.ROULETTE_FELT);
  const receipts = table.getObjectByName('roulette-bank-receipts');
  const piles = table.children.filter(mesh => mesh.userData.bankTop);
  for (const round of [0, 1]) {
    table.userData.setBets(losses);
    await table.userData.spinTo(17);
    await table.userData.settleBets({ losingSpots: losses });
    assert.equal(receipts.children.length, values.length * (round + 1));
    for (const value of values) {
      const [x, y, z] = piles.find(mesh => mesh.userData.value === value).userData.bankTop;
      const returned = receipts.children.filter(cut => cut.children[0].userData.value === value);
      assert.equal(returned.length, round + 1);
      const point = returned.at(-1).position;
      assert.ok(Math.hypot(point.x - x, point.y - y - C.chips.CHIP_H * round, point.z - z) < 1e-6);
    }
  }
  assert.equal(hooks.size, 0);
});

test('small wagers and their winnings keep their exact printed chip values', async () => {
  const { table } = setup();
  const winning = { x: 0.4, z: 0.2, amount: 5, factor: 35 };
  table.userData.setBets([winning]);
  const bets = table.getObjectByName('roulette-bets');
  const value = (bundle) => bundle.children.reduce((total, chip) => total + chip.userData.value, 0);
  assert.equal(value(bets.children[0]), 5);
  await table.userData.settleBets({ winningSpots: [winning] });
  assert.equal(value(bets.children[0]), 5);
  assert.equal(value(bets.children[1]), 175);
});

test('dealer places the marker above a wager, rakes a column, pays on release and retrieves the marker', async () => {
  const { C, table, hooks, tick } = setup(true);
  const originalHooks = hooks.size;
  const spots = betSpots({ straight: { 2: 50, 3: 10, 17: 25 } }, C.floor.ROULETTE_FELT);
  const [middle, back, winning] = spots;
  const bets = table.getObjectByName('roulette-bets');
  const dolly = table.getObjectByName('roulette-dolly');
  const rake = table.getObjectByName('roulette-rake');
  table.userData.setBets(spots);
  const winner = bets.children[2];
  let elapsed = 0;
  async function play(promise, inspect = () => {}) {
    let done = false;
    promise.then(() => { done = true; });
    const start = elapsed;
    while (!done && elapsed - start < 18000) {
      elapsed += 40; tick(elapsed); inspect();
      await Promise.resolve();
    }
    assert.ok(done, 'sequence completed without a lost event');
    await promise;
  }
  await play(table.userData.placeDolly(17));
  assert.ok(dolly.visible);
  assert.ok(Math.abs(dolly.position.y - (0.86 + C.chips.CHIP_H)) < 1e-9);
  let engaged = false;
  await play(table.userData.settleBets({
    losingSpots: [middle, back], winningSpots: [{ ...winning, factor: 35 }],
  }), () => {
    if (rake.visible) engaged = true;
    assert.deepEqual([...winner.position.toArray()], [winning.x, 0.86 + C.chips.CHIP_H / 2, winning.z]);
  });
  assert.ok(engaged && !rake.visible);
  assert.equal(bets.children.length, 2);
  assert.equal(bets.children[1].userData.amount, 875);
  await play(table.userData.liftDolly());
  assert.equal(dolly.visible, false);
  assert.equal(hooks.size, originalHooks);
});

test('on a rotated table the dealer feeds all losses, waits, returns each chip to its colour, then pays', async () => {
  const { C, table, hooks, tick } = setup(true);
  table.rotation.y = -Math.PI / 2;
  table.position.set(3.85, 0, -5.1);
  const originalHooks = hooks.size;
  const losses = betSpots({ straight: { 2: 60, 3: 10 } }, C.floor.ROULETTE_FELT);
  const winner = { x: 1.4, z: 0.2, amount: 100, factor: 35 };
  table.userData.setBets([...losses, winner]);
  const bets = table.getObjectByName('roulette-bets');
  const [far, near, winning] = bets.children;
  const chips = new Set([...far.children, ...near.children]);
  const contents = table.getObjectByName('roulette-separator-contents');
  const feeder = table.getObjectByName('roulette-feeder');
  const rake = table.getObjectByName('roulette-rake');
  const shaft = table.getObjectByName('roulette-rake-shaft');
  const receipts = table.getObjectByName('roulette-bank-receipts');
  const stock = table.children.filter(mesh => mesh.userData.bankTop);
  const rig = table.userData.dealerRig;
  const held = new Set(), lifted = new Set(), counts = new Map();
  let time = 0, fedAt, onRamp = false, paying = false, done = false, contacts = 0, landed = 0;
  const sequence = table.userData.settleBets({
    losingSpots: losses, winningSpots: [winner],
    onSort() {
      assert.equal(fedAt, undefined, 'all chips enter before the machine starts');
      fedAt = time;
      assert.equal(rake.visible, false);
      assert.equal(contents.children.length, 2);
      for (const stack of [far, near]) {
        assert.ok(!held.has(stack) && stack.parent === contents && !stack.visible);
        assert.equal(stack.position.y, 0.86 + C.chips.CHIP_H / 2);
        assert.ok(Math.abs(stack.position.x - feeder.position.x) < 0.001);
        assert.ok(Math.abs(stack.position.z - feeder.position.z) < 0.001);
      }
    },
    onBank() {
      paying = true;
      assert.equal(chips.size, 0, 'payout starts only after the last chip has been put away');
      assert.equal(contents.children.length, 0);
    },
  });
  sequence.then(() => { done = true; });
  while (!done && time < 21000) {
    tick(time += 10);
    if (rake.visible) {
      const grip = shaft.worldToLocal(rig.handContactWorld('R'));
      assert.ok(Math.hypot(grip.x, grip.z) < 0.001 && Math.abs(grip.y) < 0.725);
      assert.equal(rake.rotation.x, 0);
      assert.equal(rake.rotation.z, 0);
      if (rake.rotation.y === 0 && rake.position.y === 0.86) {
        contacts++;
        const gap = rake.position.z - far.position.z - C.chips.CHIP_RADIUS - 0.0125;
        assert.ok(Math.abs(gap) < 0.001, 'blade touches the first row');
        assert.ok(far.position.distanceTo(near.position) >= C.chips.CHIP_RADIUS * 2);
        if (far.position.z > losses[1].z + 0.06) assert.equal(near.position.z, losses[1].z);
      }
    }
    if (fedAt !== undefined && !paying) {
      const visible = contents.children.filter(cut => cut.visible);
      if (time - fedAt < 400) assert.equal(visible.length, 0, 'the dealer waits for the sorter');
      if (visible.some(cut => cut.rotation.x > 0 && cut.position.z > -0.743 && cut.position.z < -0.680)) onRamp = true;
      const inHand = visible.filter(cut => cut.rotation.x === 0 && cut.position.y > 0.97);
      assert.ok(inHand.length <= 1, 'only one pickup in progress');
      for (const cut of inHand) {
        assert.equal(cut.children.length, 1);
        assert.ok(table.worldToLocal(rig.handContactWorld('L')).distanceTo(cut.position) < 0.001);
        lifted.add(cut.children[0]);
      }
      if (receipts.children.length !== landed) {
        assert.equal(receipts.children.length, ++landed, 'chips land one at a time');
        const cut = receipts.children.at(-1);
        assert.equal(cut.children.length, 1);
        const [chip] = cut.children;
        assert.ok(lifted.has(chip) && chips.delete(chip), 'the original chip was lifted and returned once');
        const value = chip.userData.value;
        const pile = stock.find(mesh => mesh.userData.value === value);
        assert.ok(pile, 'matching permanent stack for ' + value);
        const [x, y, z] = pile.userData.bankTop;
        const count = counts.get(value) || 0;
        const position = table.worldToLocal(chip.getWorldPosition(cut.position.clone()));
        assert.ok(Math.hypot(position.x - x, position.z - z, position.y - y - count * C.chips.CHIP_H) < 1e-6);
        counts.set(value, count + 1);
      }
    }
    for (const stack of bets.children) {
      if (stack.position.y < 0.91) continue;
      assert.ok(paying, 'no losses are picked up off the cloth');
      const center = stack.position.clone();
      center.y += (stack.children.length - 1) * C.chips.CHIP_H / 2;
      assert.ok(table.worldToLocal(rig.handContactWorld('L')).distanceTo(center) < 0.001);
      held.add(stack);
    }
    await Promise.resolve();
  }
  assert.ok(done && contacts > 20 && onRamp && paying);
  await sequence;
  assert.equal(held.size, 1);
  assert.equal(counts.get(10), 2);
  assert.equal(counts.get(50), 1);
  const payout = bets.children.find(stack => stack !== winning);
  assert.ok(held.has(payout));
  assert.equal(payout.position.y, 0.86 + C.chips.CHIP_H / 2);
  assert.equal(payout.userData.amount, 3500);
  assert.equal(hooks.size, originalHooks);
});

test('a new wager during a pickup does not interrupt or inherit the previous sorted chips', async () => {
  const { table, hooks, tick } = setup(true);
  const originalHooks = hooks.size;
  const losses = [{ x: -0.9, z: 0.18, amount: 135 }];
  const receipts = table.getObjectByName('roulette-bank-receipts');
  const contents = table.getObjectByName('roulette-separator-contents');
  const bets = table.getObjectByName('roulette-bets');
  table.userData.setBets(losses);
  let nextBet, done = false;
  const sequence = table.userData.settleBets({ losingSpots: losses }).then(() => { done = true; });
  for (let ms = 20; !done && ms < 15000; ms += 20) {
    tick(ms);
    if (!nextBet && contents.children.some(cut => cut.visible && cut.rotation.x === 0 && cut.position.y > 0.97)) {
      table.userData.setBets([{ x: 0.2, z: 0.1, amount: 25 }]);
      nextBet = bets.children[0];
    }
    await Promise.resolve();
  }
  assert.ok(done && nextBet, 'the player bet during the dealer pickup');
  await sequence;
  assert.equal(bets.children[0], nextBet);
  assert.equal(contents.children.length, 0);
  assert.deepEqual(Array.from(receipts.children, cut => cut.children[0].userData.value).sort((a, b) => a - b), [10, 25, 100]);
  assert.equal(hooks.size, originalHooks);
});

test('clear around 17 first, protect the split and corner, then sweep once along the rail', async () => {
  const { C, table, hooks, tick } = setup(true);
  const rest = hooks.size;
  const felt = C.floor.ROULETTE_FELT;
  const bets = { straight: { 1: 50, 16: 25, 17: 100, 18: 10, 36: 10 },
    split: { '16-17': 10, '17-20': 10 }, corner: { '13-14-16-17': 10 } };
  const { losingSpots, winningSpots } = settlementSpots(C.rouletteCover.splitByOutcome(bets, 17), felt);
  const layer = table.getObjectByName('roulette-bets');
  const dolly = table.getObjectByName('roulette-dolly');
  const rake = table.getObjectByName('roulette-rake');
  table.userData.setBets([...losingSpots, ...winningSpots]);
  const [left, below, above, right, ...stakes] = layer.children;
  const fixed = stakes.map(s => s.position.clone());
  let done = false, passes = 0, moving = false, paid = false;
  const show = async () => {
    await table.userData.placeDolly(17);
    await table.userData.settleBets({ losingSpots, winningSpots, onBank: () => { paid = true; } });
    done = true;
  };
  const sequence = show();
  for (let ms = 20; !done && ms <= 40000; ms += 20) {
    tick(ms);
    if (rake.visible) {
      assert.ok(dolly.visible);
      assert.ok(Math.hypot(dolly.position.x - fixed[0].x, dolly.position.z - fixed[0].z) < 1e-8);
      for (const stack of [left, below, above, right]) {
        for (const position of fixed) {
          assert.ok(stack.position.distanceTo(position) >= 2 * C.chips.CHIP_RADIUS, 'loss skirts the protected bets');
        }
      }
    }
    if (!paid && (left.position.z !== losingSpots[0].z || right.position.z !== losingSpots[3].z)) {
      assert.ok(below.position.z < -0.4 && above.position.z < -0.4, 'both nearby losses came off first');
      if (left.visible || right.visible) {
        assert.ok(rake.visible && rake.rotation.y === Math.PI / 2,
          'outer wagers leave the print on the broad pass, without individual pulls');
      }
    }
    const guiding = rake.visible && rake.rotation.y === Math.PI / 2;
    if (guiding && !moving) passes++;
    moving = guiding;
    stakes.forEach((s, i) => assert.ok(s.position.equals(fixed[i]) && s.parent === layer));
    await Promise.resolve();
  }
  assert.ok(done && paid);
  await sequence;
  assert.equal(passes, 1);
  assert.equal(layer.children.length, 2 * stakes.length);
  for (const a of layer.children) {
    for (const b of layer.children) {
      if (a !== b) assert.ok(a.position.distanceTo(b.position) >= 2 * C.chips.CHIP_RADIUS);
    }
  }
  assert.equal(hooks.size, rest);
});

test('scattered bets leave the layout in one continuous sweep, even with every row covered', async () => {
  const { C, table, hooks, tick } = setup(true);
  const rest = hooks.size;
  const felt = C.floor.ROULETTE_FELT;
  const losses = betSpots({ straight: Object.fromEntries(
    Array.from({ length: 36 }, (_, i) => [i + 1, 10])) }, felt);
  table.userData.setBets(losses);
  const bets = table.getObjectByName('roulette-bets');
  const rake = table.getObjectByName('roulette-rake');
  const separator = table.getObjectByName('roulette-separator-contents');
  const shaft = table.getObjectByName('roulette-rake-shaft');
  const stacks = [...bets.children];
  const originals = new Set(stacks.map(stack => stack.children[0]));
  const receipts = table.getObjectByName('roulette-bank-receipts');
  let done = false, passes = 0, sounds = 0, engaged = false, simultaneous = 0;
  C.sound = { play: name => { if (name === 'chipSweep') sounds++; } };
  let fed = false;
  const sequence = table.userData.settleBets({
    losingSpots: losses,
    onSort() {
      assert.equal(separator.children.length, stacks.length);
      assert.ok(stacks.every(s => s.parent === separator && !s.visible));
      fed = true;
    },
  }).then(() => { done = true; });
  let ms = 0;
  while (!fed && ms < 12500) {
    const before = stacks.map(stack => stack.position.clone());
    tick(ms += 20);
    if (rake.visible && !engaged) passes++;
    engaged = rake.visible;
    if (engaged) {
      const grip = shaft.worldToLocal(table.userData.dealerRig.handContactWorld('L'));
      assert.ok(Math.hypot(grip.x, grip.z) < 0.001 && Math.abs(grip.y) < shaft.geometry.parameters.height / 2,
        'the table-side hand stays on the handle for the entire pass');
    }
    const moving = stacks.filter((s, i) => s.visible && before[i].distanceTo(s.position) > 1e-5);
    if (moving.length) assert.ok(engaged, 'the rake stays down during collection');
    simultaneous = Math.max(simultaneous, moving.filter(s => s.position.z > -0.45).length);
    await Promise.resolve();
  }
  assert.ok(fed, 'collection time depends on table length, not the number of betting spots');
  assert.equal(passes, 1);
  assert.equal(sounds, 1);
  assert.ok(simultaneous >= 4, 'multiple columns move together before reaching the apron');
  assert.equal(rake.visible, false);
  const deadline = ms + 60000;
  let previous;
  while (!done && ms < deadline) {
    tick(ms += 40);
    const top = receipts.children.at(-1);
    if (top && top !== previous) {
      assert.equal(top.children.length, 1);
      assert.ok(originals.delete(top.children[0]), 'every visible return is a new chip from the original 36');
      previous = top;
    }
    await Promise.resolve();
  }
  assert.ok(done);
  await sequence;
  assert.equal(originals.size, 0, 'the dealer handles every chip, even after the pile is full');
  assert.equal(receipts.children.length, 12, 'the full pile absorbs the bottom chip on each return');
  const pile = table.children.find(mesh => mesh.userData.value === 10 && mesh.userData.bankTop);
  const [x, y, z] = pile.userData.bankTop;
  receipts.children.forEach((cut, i) => {
    assert.ok(Math.hypot(cut.position.x - x, cut.position.y - y - i * C.chips.CHIP_H, cut.position.z - z) < 1e-6);
  });
  assert.equal(separator.children.length, 0);
  assert.equal(hooks.size, rest);
});

test('ending a session interrupts the separator without retaining a chip or frame hook', async () => {
  const { table, hooks, tick } = setup(true);
  const rest = hooks.size;
  const contents = table.getObjectByName('roulette-separator-contents');
  const losses = [{ x: -0.9, z: 0.18, amount: 135 }];
  table.userData.setBets(losses);
  const sequence = table.userData.settleBets({ losingSpots: losses });
  for (let t = 20; !contents.children.some(cut => cut.visible) && t < 12000; t += 20) {
    tick(t);
    await Promise.resolve();
  }
  assert.ok(contents.children.some(cut => cut.visible), 'machine has started ejecting chips');
  assert.ok(hooks.size > rest);
  table.userData.cancelSpin();
  await sequence;
  tick(14000);
  assert.equal(contents.children.length, 0);
  assert.equal(table.getObjectByName('roulette-bank-receipts').children.length, 0);
  assert.equal(hooks.size, rest);
});

test('arrival at the wheel never creates a temporary chip or replaces the first wager', async () => {
  const { table, tick, hooks } = setup(true);
  const originalHooks = hooks.size;
  const bets = table.getObjectByName('roulette-bets');
  const receipts = table.getObjectByName('roulette-bank-receipts');
  table.userData.setBets([]);
  const arrival = table.userData.buyIn();
  for (let ms = 20; ms <= 3000; ms += 20) {
    tick(ms);
    assert.equal(receipts.children.length, 0);
    if (ms === 200) {
      assert.equal(bets.children.length, 0);
      table.userData.setBets([{ x: 0.4, z: 0.2, amount: 10 }]);
    }
    await Promise.resolve();
  }
  await arrival;
  assert.equal(receipts.children.length, 0);
  assert.equal(bets.children.length, 1);
  assert.equal(bets.children[0].userData.amount, 10);
  assert.equal(hooks.size, originalHooks);
});

test('large payouts move one cut per grip and recombine without losing value', async () => {
  const { table, tick } = setup(true);
  const winner = { x: 0.12, z: 0.18, amount: 5000, factor: 35 };
  table.userData.setBets([winner]);
  const bets = table.getObjectByName('roulette-bets');
  const lifted = new Set();
  let done = false;
  const views = [];
  const sequence = table.userData.settleBets({
    winningSpots: [winner],
    onBank: () => views.push('bank'),
    onPush: () => views.push('felt'),
  });
  sequence.then(() => { done = true; });
  for (let ms = 20; !done && ms <= 10000; ms += 20) {
    tick(ms);
    for (const cut of bets.children) {
      if (cut.position.y < 0.91) continue;
      assert.ok(cut.children.length <= 12);
      lifted.add(cut);
    }
    await Promise.resolve();
  }
  assert.ok(done);
  await sequence;
  assert.equal(lifted.size, 2);
  assert.deepEqual(views, ['bank', 'felt'], 'a second cut does not replay camera transitions');
  assert.equal(bets.children.length, 2);
  const payout = bets.children[1];
  assert.equal(payout.children.reduce((sum, chip) => sum + chip.userData.value, 0), 175000);
  assert.ok(payout.children[12].position.x > 0.052);
});

test('cancelling while the dealer retrieves the ball cannot restart a spin afterward', async () => {
  const { C, table, hooks, tick } = setup();
  C.app.REDUCED = false;
  const spin = table.userData.spinTo(17);
  tick(180);
  table.userData.cancelSpin();
  await spin;
  assert.equal(hooks.size, 0);
  const ball = table.getObjectByName('roulette-ball');
  const stopped = ball.position.toArray();
  tick(8000);
  assert.deepEqual(ball.position.toArray(), stopped);
});

test('replacing bets during a collection cancels later payouts', async () => {
  const { C, table, hooks, tick } = setup();
  C.app.REDUCED = false;
  const losing = { x: -0.2, z: 0.1, amount: 100 };
  const winning = { x: 0.4, z: 0.2, amount: 100, factor: 2 };
  table.userData.setBets([losing, winning]);
  const settlement = table.userData.settleBets({ losingSpots: [losing], winningSpots: [winning] });
  tick(200);
  table.userData.setBets([]);
  await settlement;
  assert.equal(table.getObjectByName('roulette-bets').children.length, 0);
  assert.equal(hooks.size, 0);
});

test('a superseding spin owns the final pocket and all older animation promises resolve', async () => {
  const { C, table, hooks, tick } = setup();
  C.app.REDUCED = false;
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  const first = table.userData.spinTo(17);
  await flush(); tick(200);
  const second = table.userData.spinTo(32);
  await flush();
  await first;
  tick(900); await flush();
  tick(9500); await second;
  const ball = table.getObjectByName('roulette-ball');
  const rotor = table.getObjectByName('roulette-rotor');
  const actual = Math.atan2(ball.position.z, ball.position.x) + rotor.rotation.y;
  const expected = C.roulettePhysics.EU_WHEEL.indexOf(32) * C.roulettePhysics.STEP;
  assert.ok(Math.abs(Math.atan2(Math.sin(actual - expected), Math.cos(actual - expected))) < 1e-9);
  assert.equal(hooks.size, 1, 'only the latest rotor coast remains');
  table.userData.cancelSpin();
  assert.equal(hooks.size, 0);
});

test('both marker trips grip the knob over the numbered cell, even on the far row', async () => {
  const { C, table, hooks, tick } = setup(true);
  table.rotation.y = -Math.PI / 2;
  table.position.set(4.3, 0, -6.2);
  const { dealerRig, setBets, placeDolly, liftDolly } = table.userData;
  const dolly = table.getObjectByName('roulette-dolly');
  const rake = table.getObjectByName('roulette-rake');
  const initialHooks = hooks.size;
  let time = 0;
  for (const n of [0, 3, 34]) {
    const [spot] = betSpots({ straight: { [n]: 300 } }, C.floor.ROULETTE_FELT);
    setBets([spot]);
    const height = 0.86 + 3 * C.chips.CHIP_H;
    for (const placing of [true, false]) {
      let done = false, touched = false, carried = false;
      const trip = placing ? placeDolly(n) : liftDolly();
      trip.then(() => { done = true; });
      const start = time;
      while (!done && time - start < 7500) {
        tick(time += 20);
        assert.equal(rake.visible, false);
        const palm = table.worldToLocal(dealerRig.handContactWorld('L'));
        const knob = dolly.position.clone();
        knob.y += 0.096;
        const distance = Math.hypot(spot.x - knob.x, spot.z - knob.z);
        if (distance < 0.001 && Math.abs(dolly.position.y - height) < 0.001 && palm.distanceTo(knob) < 0.01) touched = true;
        if (distance > 0.05 && dolly.position.z > -0.5) {
          assert.ok(palm.distanceTo(knob) < 0.01, 'the marker stays in the palm across the felt');
          assert.ok(dolly.position.y > height, 'lift above the winning chips before moving across the layout');
          carried = true;
        }
        await Promise.resolve();
      }
      assert.ok(done && touched && carried, 'dealer grasps the marker on ' + n + (placing ? ' to set it' : ' to lift it'));
      await trip;
      assert.equal(dolly.visible, placing);
      assert.equal(hooks.size, initialHooks);
    }
  }
});

test('cancelling a hand carry releases its frame hook and keeps the marker off the felt', async () => {
  const { table, hooks, tick } = setup(true);
  const dolly = table.getObjectByName('roulette-dolly');
  const initialHooks = hooks.size;
  const placing = table.userData.placeDolly(34);
  for (let ms = 20; ms <= 4000 && dolly.position.x < -0.5; ms += 20) {
    tick(ms);
    await Promise.resolve();
  }
  assert.ok(dolly.visible && dolly.position.x >= -0.5);
  table.userData.cancelSpin();
  await placing;
  tick(6000);
  assert.equal(dolly.visible, false);
  assert.equal(hooks.size, initialHooks);
});

test('a new wager during pickup or travel restores the stowed rake and cancels the old collection', async () => {
  for (const walking of [false, true]) {
    const { table, hooks, tick } = setup(true);
    const baseline = hooks.size;
    const rake = table.getObjectByName('roulette-rake');
    const stored = table.getObjectByName('roulette-rake-stowed');
    const losses = [{ x: 1.15, z: 0.18, amount: 100 }];
    table.userData.setBets(losses);
    const settlement = table.userData.settleBets({ losingSpots: losses });
    let time = 0;
    while (time < 4500 && (!rake.visible || (walking && rake.position.x < 0.25))) {
      tick(time += 20);
      await Promise.resolve();
    }
    assert.ok(rake.visible && !stored.visible);
    table.userData.setBets([{ x: 0.04, z: 0.05, amount: 10 }]);
    tick(time + 20);
    await settlement;
    assert.ok(stored.visible && !rake.visible);
    assert.equal(table.getObjectByName('roulette-bets').children[0].userData.amount, 10);
    assert.equal(table.getObjectByName('roulette-separator-contents').children.length, 0);
    assert.equal(hooks.size, baseline);
  }
});
