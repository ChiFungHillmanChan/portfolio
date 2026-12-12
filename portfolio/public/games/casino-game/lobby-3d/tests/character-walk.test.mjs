// tests/character-walk.test.mjs
//
// Shift-change walk (v2 spec, 2026-07-17): charImpl.walkIn() teleports the
// dealer to the pit-lane entry point (local -x), walks it back to its post
// at stride speed facing the travel direction, then settles the yaw back
// toward the table and resolves. Exercises the REAL engine code against the
// REAL committed GLBs in a node:vm sandbox — same harness as
// character-ik.test.mjs.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

function bytesToContextArrayBuffer(context, nodeBuffer) {
  context.__xferBytes = nodeBuffer;
  const arrayBuffer = vm.runInContext(
    `(function () {
      const src = globalThis.__xferBytes;
      const u8 = new Uint8Array(src.length);
      for (let i = 0; i < src.length; i++) u8[i] = src[i];
      delete globalThis.__xferBytes;
      return u8.buffer;
    })()`,
    context,
  );
  return arrayBuffer;
}

let sandbox, CTX_THREE, CTX_CASINO;
let mockNow = 0;

before(async () => {
  sandbox = {
    console,
    AbortController, setTimeout, clearTimeout,
    navigator: { userAgent: 'node-test-harness' },
    performance: { now: () => mockNow },
    TextDecoder,
    Blob,
    URL: { createObjectURL: () => 'blob:stub', revokeObjectURL() {} },
    createImageBitmap: async () => ({ width: 2, height: 2, close() {} }),
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  const load = (p) => new vm.Script(read(p), { filename: p }).runInContext(sandbox);
  load('vendor/three-0.149.0.min.js');
  load('vendor/three-addons-0.149.js');
  load('src/engine/tween.js');
  load('src/engine/assets.js');
  load('src/engine/rig.js');
  load('src/engine/character.js');
  load('src/logic/ik.js');
  load('src/logic/hand-paths.js');

  CTX_THREE = sandbox.THREE;
  CTX_CASINO = sandbox.CASINO;

  sandbox.fetch = async (url) => {
    const name = String(url).includes('dealer-clips') ? 'dealer-clips.glb' : 'dealer-characters.glb';
    const nodeBuf = readFileSync(join(ROOT, 'assets', name));
    const arrayBuffer = bytesToContextArrayBuffer(sandbox, nodeBuf);
    return { ok: true, status: 200, arrayBuffer: async () => arrayBuffer };
  };

  await CTX_CASINO.character.preload('./assets/');
  assert.equal(CTX_CASINO.character.ready, 'ready', 'preload must succeed against the real committed GLBs');
});

function makeTickApp() {
  const hooks = new Set();
  const app = {
    REDUCED: false,
    roomGen: 1,
    onFrame(fn) { hooks.add(fn); },
    offFrame(fn) { hooks.delete(fn); },
  };
  app.tick = (dt) => { for (const fn of [...hooks]) fn(dt); };
  app.hookCount = () => hooks.size;
  return app;
}

test('walkIn: default entry 2.4m west, faces the travel direction, arrives at its post at stride speed, settles yaw, resolves, and releases its frame hook', async () => {
  const app = makeTickApp();
  let impl;
  const root = new CTX_THREE.Group();
  CTX_CASINO.character.attach(app, root, { seed: 'walk-test' }, (i) => { impl = i; });
  assert.ok(impl, 'attach() must synchronously build once preload is ready');

  mockNow = 0;
  impl.setIdle(app);
  const baseline = app.hookCount();
  const postX = impl.group.position.x;

  const p = impl.walkIn();
  assert.ok(Math.abs(impl.group.position.x - (postX - 2.4)) < 1e-6,
    'walkIn teleports to the default entry point 2.4m down the pit lane (world -x, identity parent)');
  assert.ok(Math.abs(impl.group.rotation.y - Math.PI / 2) < 1e-6,
    'the dealer faces +x (the travel direction) while walking');
  assert.equal(app.hookCount(), baseline + 1, 'the walk holds exactly one extra frame hook');

  // mid-walk probe: after ~1s at 1.25 m/s the dealer has covered ~1.25m
  for (let i = 0; i < 10; i++) { mockNow += 100; app.tick(0.1); }
  const covered = impl.group.position.x - (postX - 2.4);
  assert.ok(covered > 1.0 && covered < 1.5,
    `~1.25m covered after 1s of walking (got ${covered.toFixed(2)}m)`);

  // run to arrival + yaw settle (2.56s walk + ~30 settle frames)
  let resolved = false;
  p.then(() => { resolved = true; });
  for (let i = 0; i < 120 && !resolved; i++) {
    mockNow += 50;
    app.tick(0.05);
    await Promise.resolve();
  }
  assert.ok(resolved, 'walkIn resolves after arrival + yaw settle');
  assert.ok(Math.abs(impl.group.position.x - postX) < 1e-6, 'dealer ends exactly at its post');
  assert.ok(Math.abs(impl.group.rotation.y) < 1e-6, 'dealer ends facing the table again');
  assert.equal(app.hookCount(), baseline, 'the walk frame hook is released — no leak');
});

test('walkIn on a rotated table: a world-space [0, 2.2] entry starts 2.2m SOUTH of the post in world coords and walks back facing north — never the old through-the-tote local -x path', async () => {
  const app = makeTickApp();
  let impl;
  // roulette layout: table group rotated -π/2, dealer root inside it
  const tableG = new CTX_THREE.Group();
  tableG.rotation.y = -Math.PI / 2;
  const root = new CTX_THREE.Group();
  tableG.add(root);
  CTX_CASINO.character.attach(app, root, { seed: 'walk-rotated' }, (i) => { impl = i; });

  mockNow = 0;
  impl.setIdle(app);
  tableG.updateMatrixWorld(true);
  const postW = impl.group.getWorldPosition(new CTX_THREE.Vector3());

  const p = impl.walkIn([0, 2.2]);   // world-space: enter from the aisle (south)
  tableG.updateMatrixWorld(true);
  const enterW = impl.group.getWorldPosition(new CTX_THREE.Vector3());
  assert.ok(Math.abs(enterW.x - postW.x) < 1e-6 && Math.abs(enterW.z - (postW.z + 2.2)) < 1e-6,
    `entry point is exactly 2.2m south of the post in WORLD space (got dx=${(enterW.x - postW.x).toFixed(3)} dz=${(enterW.z - postW.z).toFixed(3)})`);
  // facing: the group's world forward (+z local) must point north (world -z)
  const fwd = new CTX_THREE.Vector3(0, 0, 1)
    .applyQuaternion(impl.group.getWorldQuaternion(new CTX_THREE.Quaternion()));
  assert.ok(fwd.z < -0.99, `dealer faces its travel direction, world -z (got fwd.z=${fwd.z.toFixed(3)})`);

  let resolved = false;
  p.then(() => { resolved = true; });
  for (let i = 0; i < 200 && !resolved; i++) {
    mockNow += 50;
    app.tick(0.05);
    await Promise.resolve();
  }
  assert.ok(resolved, 'rotated walkIn resolves');
  tableG.updateMatrixWorld(true);
  const endW = impl.group.getWorldPosition(new CTX_THREE.Vector3());
  assert.ok(Math.abs(endW.x - postW.x) < 1e-6 && Math.abs(endW.z - postW.z) < 1e-6,
    'dealer ends exactly at its post (world)');
});

test('walkIn: a roomGen change mid-walk cancels — snaps to post, resolves, releases the hook', async () => {
  const app = makeTickApp();
  let impl;
  const root = new CTX_THREE.Group();
  CTX_CASINO.character.attach(app, root, { seed: 'walk-cancel' }, (i) => { impl = i; });

  mockNow = 0;
  impl.setIdle(app);
  const baseline = app.hookCount();
  const postX = impl.group.position.x;

  const p = impl.walkIn();
  for (let i = 0; i < 5; i++) { mockNow += 100; app.tick(0.1); }

  app.roomGen = 2;   // room switch mid-walk
  mockNow += 16;
  app.tick(1 / 60);
  await p;
  assert.ok(Math.abs(impl.group.position.x - postX) < 1e-6, 'cancellation snaps the dealer to its post');
  // the roomGen change tears down BOTH the walk hook and setIdle's own hook
  // (idle's gen guard) — zero hooks left, not baseline
  assert.equal(app.hookCount(), 0, 'cancelled walk (and the stale idle) release their frame hooks');
});

test('walkTo crosses a rotated parent in world coordinates and returns to the original station', async () => {
  const app = makeTickApp();
  const table = new CTX_THREE.Group(); table.rotation.y = Math.PI / 2; table.position.set(3, 0, -2);
  const root = new CTX_THREE.Group(); root.position.set(-1.88, 0, -0.94); table.add(root);
  let impl;
  CTX_CASINO.character.attach(app, root, { seed: 'walk-to-rake' }, i => { impl = i; });
  impl.setIdle(app);
  const start = impl.group.getWorldPosition(new CTX_THREE.Vector3());
  const target = start.clone().add(new CTX_THREE.Vector3(0.8, 0, 0.2));
  const baseline = app.hookCount();
  assert.equal(typeof impl.walkTo, 'function');
  for (const destination of [target, start]) {
    mockNow = 0;
    const p = impl.walkTo(app, destination.toArray(), { ms: 800 });
    for (let i = 0; i < 25; i++) { mockNow += 50; app.tick(0.05); }
    await p;
    const actual = impl.group.getWorldPosition(new CTX_THREE.Vector3());
    assert.ok(actual.distanceTo(destination) < 1e-6, 'arrival must use world coordinates once');
    assert.ok(Math.abs(impl.group.rotation.y) < 1e-6, 'dealer returns to its table-facing orientation');
    assert.equal(app.hookCount(), baseline, 'walk releases its driver and watch hook');
  }
});

test('distance drives the formal walk so the planted foot holds while the other swings through', async () => {
  for (const ms of [2000, 3000]) {
    const app = makeTickApp();
    let dealer;
    CTX_CASINO.character.attach(app, new CTX_THREE.Group(), { seed: 'dealer-reach' }, value => { dealer = value; });
    mockNow = 0;
    dealer.setIdle(app);
    const travel = dealer.walkTo(app, [0, 0, 2.4], { ms });
    const toe = side => dealer.group.getObjectByName('ball_' + side).getWorldPosition(new CTX_THREE.Vector3());
    const plants = [];
    for (let frame = 1; frame <= 100; frame++) {
      mockNow = ms * frame / 100;
      app.tick(ms / 100000);
      if (frame >= 18 && frame <= 27) plants.push({ planted: toe('l'), swinging: toe('r') });
    }
    await travel;
    for (const { planted } of plants) {
      assert.ok(planted.distanceTo(plants[0].planted) < 0.006, 'planted ball of the foot slides during stance');
      assert.ok(planted.y > 0 && planted.y < 0.024);
    }
    assert.ok(plants.at(-1).swinging.z - plants[0].swinging.z > 0.5, 'opposite leg advances through the step');
    dealer.dispose();
  }
});

test('the broad sweep keeps the closed hand over the cloth while the dealer walks toward the bank', async () => {
  const app = makeTickApp();
  let dealer;
  CTX_CASINO.character.attach(app, new CTX_THREE.Group(), { seed: 'audit-size-5' }, value => { dealer = value; });
  mockNow = 0;
  dealer.setIdle(app);
  const middle = dealer.group.getObjectByName('middle_02_l');
  const rest = middle.quaternion.clone();
  const walk = dealer.walkTo(app, [-2.4, 0, 0], { ms: 2400, carry: 'L', grip: 'rake' });
  for (let frame = 1; frame <= 150; frame++) {
    mockNow = frame * 16;
    app.tick(0.016);
    if (frame < 36 || frame > 114) continue;
    const grip = dealer.handContactWorld('L');
    assert.ok(grip.z > 0.30 && grip.y > 0.98, 'handle stays on the table side of the hips');
    assert.ok(rest.angleTo(middle.quaternion) > 0.70, 'finger wraps around the rake');
  }
  await walk;
  assert.ok(rest.angleTo(middle.quaternion) < 0.05);
  dealer.dispose();
});

test('the carrying arm stays above rail height throughout the marker walk', async () => {
  const app = makeTickApp();
  let dealer;
  CTX_CASINO.character.attach(app, new CTX_THREE.Group(), { seed: 'audit-size-5' }, value => { dealer = value; });
  mockNow = 0;
  dealer.setIdle(app);
  const travel = dealer.walkTo(app, [1.8, 0, 0], { ms: 1600, carry: 'L' });
  for (let i = 1; i <= 100; i++) {
    mockNow = i * 16;
    app.tick(0.016);
    assert.ok(dealer.handContactWorld('L').y > 0.985, 'the marker must not sink through the padded rail');
  }
  await travel;
  dealer.dispose();
});
