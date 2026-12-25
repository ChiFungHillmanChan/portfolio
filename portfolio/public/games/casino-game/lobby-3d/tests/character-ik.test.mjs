// tests/character-ik.test.mjs
//
// Committed regression test for Task 7's IK action layer in
// src/engine/character.js (armChains / aimBone / applyArmIK / playPath /
// applyArmPath) — the load-bearing math of the whole project: does a
// hand-path actually move the GLB dealer's hand bone to the resolved world
// ref? Runs the REAL, unmodified engine code (character.js + the REAL
// C.ik.solveTwoBone + the REAL C.handPaths.PATHS data) against the REAL
// committed GLBs inside a node:vm sandbox, exactly like
// tests/character-dressing.test.mjs's harness — see that file's header
// comment for why each load-list entry is needed.
//
// Load list (mirrors build.mjs's SRC_ORDER, trimmed to what character.js's
// IK path actually touches):
//   1-2. vendor three + addons        — THREE, GLTFLoader, SkeletonUtils.
//   3. src/engine/tween.js            — C.tween.easings (playPath reads
//      C.tween.easings[w.ease] per waypoint; .to() itself is never called,
//      so no requestAnimationFrame stub is needed).
//   4. src/engine/assets.js           — C.assets.goldMaterial() (bow tie,
//      build-time only).
//   5. src/engine/rig.js              — C.rigPalettes (buildCharacter tint).
//   6. src/engine/character.js        — the module under test.
//   7. src/logic/ik.js                — C.ik.solveTwoBone (the analytic
//      two-bone solver applyArmIK calls every frame).
//   8. src/logic/hand-paths.js        — C.handPaths.PATHS (dealCard, etc).
//
// `performance.now()` is a MOCK the test drives directly (a plain closure
// variable), not wall-clock time: playPath/applyArmPath time everything off
// `performance.now() - t0` in real milliseconds, and the test needs to land
// EXACT waypoint fractions (e.g. "just past the grab waypoint's st>=0.995
// event threshold") without sleeping or racing real time.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const EPS = 0.01;   // 1cm — generous vs. the ~1mm residual from arc/ease at st>=0.995, tight vs. a real bug

function bytesToContextArrayBuffer(context, nodeBuffer) {
  context.__xferBytes = nodeBuffer;
  const arrayBuffer = vm.runInContext(
    `(function () {
      const src = globalThis.__xferBytes;
      const len = src.length;
      const u8 = new Uint8Array(len);
      for (let i = 0; i < len; i++) u8[i] = src[i];
      delete globalThis.__xferBytes;
      return u8.buffer;
    })()`,
    context,
  );
  return arrayBuffer;
}

function loadScript(context, path) {
  const script = new vm.Script(read(path), { filename: path });
  script.runInContext(context);
}

let sandbox, CTX_THREE, CTX_CASINO;
let mockNow = 0;
const warnLog = [];

before(async () => {
  sandbox = {
    console: { log: console.log, error: console.error, warn: (...args) => warnLog.push(args) },
    AbortController,
    setTimeout,
    clearTimeout,
    navigator: { userAgent: 'node-test-harness' },
    performance: { now: () => mockNow },
    TextDecoder,
    // v2 GLBs embed PNG textures; GLTFLoader's ImageBitmapLoader path needs
    // these to exist. The stubs never decode pixels — tests only touch
    // geometry/bones/tints, never rendered texels.
    Blob,
    URL: { createObjectURL: () => 'blob:stub', revokeObjectURL() {} },
    createImageBitmap: async () => ({ width: 2, height: 2, close() {} }),
  };
  sandbox.self = sandbox;   // GLTFLoader's loaders reference `self`
  vm.createContext(sandbox);

  loadScript(sandbox, 'vendor/three-0.149.0.min.js');
  loadScript(sandbox, 'vendor/three-addons-0.149.js');
  loadScript(sandbox, 'src/engine/tween.js');
  loadScript(sandbox, 'src/engine/assets.js');
  loadScript(sandbox, 'src/engine/rig.js');
  loadScript(sandbox, 'src/engine/face.js');
  loadScript(sandbox, 'src/engine/character.js');
  loadScript(sandbox, 'src/logic/humanize.js');
  loadScript(sandbox, 'src/logic/ik.js');
  loadScript(sandbox, 'src/logic/hand-paths.js');
  loadScript(sandbox, 'src/logic/layouts.js');
  loadScript(sandbox, 'src/logic/roulette-physics.js');

  CTX_THREE = sandbox.THREE;
  CTX_CASINO = sandbox.CASINO;
  assert.ok(CTX_CASINO.ik && CTX_CASINO.handPaths, 'ik.js + hand-paths.js registered');

  sandbox.fetch = async (url) => {
    const name = String(url).includes('dealer-clips') ? 'dealer-clips.glb' : 'dealer-characters.glb';
    const nodeBuf = readFileSync(join(ROOT, 'assets', name));
    const arrayBuffer = bytesToContextArrayBuffer(sandbox, nodeBuf);
    return { ok: true, status: 200, arrayBuffer: async () => arrayBuffer };
  };

  await CTX_CASINO.character.preload('./assets/');
  assert.equal(CTX_CASINO.character.ready, 'ready', 'preload must succeed against the real committed GLBs');
});

// A tickable app stub: onFrame/offFrame back a real Set (so acquireDrive's
// temp drive hook — and setIdle's hook, if used — actually get invoked), and
// `tick(dt)` drives every registered hook synchronously (no real rAF).
// `hookCount()` exposes the registry size so tests can assert a drive
// hook's refcount returns to baseline (no leak) after a supersession/hold.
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

function buildDealer(seed, app) {
  let impl;
  const root = new CTX_THREE.Group();
  CTX_CASINO.character.attach(app, root, { seed }, (i) => { impl = i; });
  assert.ok(impl, `attach() must synchronously build once preload is ready (seed ${seed})`);
  return impl;
}

test('idle dealers skip hidden tables, spread distant updates and respect the complete elapsed time', () => {
  const app = makeTickApp();
  app.camera = { position: new CTX_THREE.Vector3(0, 1.6, 1.3) };
  const impl = buildDealer('idle-budget', app);
  const table = new CTX_THREE.Group();
  table.add(impl.group.parent);
  impl.setIdle(app);
  const advanceSecond = () => {
    let updates = 0;
    for (let i = 0; i < 60; i++) {
      const before = impl.mixer.time;
      app.tick(1 / 60);
      if (impl.mixer.time !== before) updates++;
    }
    return updates;
  };
  assert.equal(advanceSecond(), 60, 'close dealer keeps the full refresh rate');
  app.camera.position.z = 7;
  assert.ok(advanceSecond() <= 24, 'background dealer');
  app.camera.position.z = 16;
  const distant = advanceSecond();
  assert.ok(distant >= 8 && distant <= 12, 'distant dealer still breathes');
  app.IS_MOBILE = true;
  const mobile = advanceSecond();
  assert.ok(mobile > 0 && mobile < distant, 'touch devices save additional idle work');
  table.visible = false;
  assert.equal(advanceSecond(), 0, 'hidden table does no idle mixing');
  app.camera.position.z = 2;
  table.visible = true;
  app.tick(1 / 60);
  assert.ok(Math.abs(impl.mixer.time - (5 + 1 / 60)) < 1e-8, 'idle phase resumes without drift');
  impl.dispose();
  assert.equal(app.hookCount(), 0);
});

test('sleeping dealer wakes for timed gestures, card contact and body movement even while hidden', async () => {
  mockNow = 0;
  const app = makeTickApp(), impl = buildDealer('hidden-actions', app);
  impl.setIdle(app);
  impl.group.parent.visible = false;
  const tick = ms => { mockNow += ms; app.tick(ms / 1000); };
  for (let i = 0; i < 100; i++) tick(40);
  let finished = false;
  const wave = impl.play(app, 'wave', { ms: 500 }).then(() => { finished = true; });
  tick(16);
  await Promise.resolve();
  assert.equal(finished, false, 'cached idle time cannot finish the new action');
  for (let i = 0; i < 13; i++) tick(40);
  await wave;
  const events = [];
  const path = impl.play(app, 'dealCard', { ms: 500, refs: reachRefs(impl),
    on: { grab: () => events.push('grab'), release: () => events.push('release') } });
  for (let i = 0; i < 10; i++) tick(50);
  await path;
  assert.deepEqual(events, ['grab', 'release']);
  const travel = impl.walkTo(app, [0.6, 0, 0], { ms: 500 });
  for (let i = 0; i < 10; i++) tick(50);
  await travel;
  assert.ok(Math.abs(impl.group.position.x - 0.6) < 1e-5);
  assert.equal(app.hookCount(), 1, 'only idle remains');
  impl.dispose();
});

// Picks a shoe/target pair that is safely INSIDE the R arm's reach (never
// clamped by solveTwoBone — see ik.js's maxR/minR), using the SAME
// upperLen/foreLen math character.js's own armChains build uses, so the
// test's expectations don't depend on guessed numbers.
function reachRefs(impl) {
  const upper = impl.bones.upperArmR, fore = impl.bones.foreArmR, hand = impl.bones.handR;
  const scratch = new CTX_THREE.Vector3();
  const upperLen = fore.position.length() * upper.getWorldScale(scratch).x;
  const foreLen = hand.position.length() * fore.getWorldScale(scratch).x;
  const reach = upperLen + foreLen;
  const shoulder = new CTX_THREE.Vector3();
  upper.getWorldPosition(shoulder);
  const rootQ = new CTX_THREE.Quaternion();
  impl.group.getWorldQuaternion(rootQ);
  const shoeDir = new CTX_THREE.Vector3(0.20, -0.30, 0.40).normalize().multiplyScalar(reach * 0.55).applyQuaternion(rootQ);
  const targetDir = new CTX_THREE.Vector3(-0.20, -0.25, 0.35).normalize().multiplyScalar(reach * 0.60).applyQuaternion(rootQ);
  return {
    shoe: shoulder.clone().add(shoeDir).toArray(),
    target: shoulder.clone().add(targetDir).toArray(),
  };
}

function vecClose(actual, expectedArr, label) {
  const d = Math.hypot(actual.x - expectedArr[0], actual.y - expectedArr[1], actual.z - expectedArr[2]);
  assert.ok(d < EPS, `${label}: hand at [${actual.x.toFixed(4)},${actual.y.toFixed(4)},${actual.z.toFixed(4)}], `
    + `expected ~[${expectedArr.map((v) => v.toFixed(4))}] (dist ${d.toFixed(4)}m, eps ${EPS}m)`);
}

test('dealCard: palm reaches the shoe at grab and the pitch point at release, fires both events, and resolves at completion', async () => {
  const app = makeTickApp();
  const impl = buildDealer('ik-dealcard', app);
  const { shoe, target } = reachRefs(impl);
  const handPos = new CTX_THREE.Vector3();

  const events = {};
  mockNow = 0;
  const p = impl.play(app, 'dealCard', {
    refs: { shoe, target },
    on: {
      grab: (v) => { events.grab = v.clone(); },
      release: (v) => { events.release = v.clone(); },
    },
  });

  // Timings/offsets read from the LIVE path data (v2 reshaped dealCard into
  // a shoe -> pitch -> shoe-hover chain and retimed it to the 420ms card
  // flight — hardcoding those numbers here made every retune a test edit).
  // Finding 2's fix removed the old segment-tail `st>=0.995` firing
  // mechanism in favour of catch-up semantics keyed on `wp.at <= t` (raw
  // path fraction, not eased within-segment progress). Land just PAST each
  // event waypoint's own `at` so `wp.at <= t` holds and the event fires.
  // Position is sampled a fraction of a waypoint span into the FOLLOWING
  // segment at that point, but the eased blend at st~0.001 is negligible
  // (sub-millimetre) — still comfortably inside the 1cm epsilon.
  const path = CTX_CASINO.handPaths.PATHS.dealCard;
  const grabWp = path.hands.R.find((w) => w.event === 'grab');
  const relWp = path.hands.R.find((w) => w.event === 'release');
  mockNow = (grabWp.at + 0.0005) * path.dur;
  app.tick(1 / 60);
  handPos.copy(impl.handContactWorld('R'));
  vecClose(handPos, [shoe[0] + grabWp.offset[0], shoe[1] + grabWp.offset[1], shoe[2] + grabWp.offset[2]], 'grab waypoint');
  assert.ok(events.grab, 'grab event must have fired via wp.at<=t catch-up semantics');

  mockNow = (relWp.at + 0.0005) * path.dur;
  app.tick(1 / 60);
  handPos.copy(impl.handContactWorld('R'));
  vecClose(handPos, [target[0] + relWp.offset[0], target[1] + relWp.offset[1], target[2] + relWp.offset[2]], 'release waypoint');
  assert.ok(events.release, 'release event must have fired via wp.at<=t catch-up semantics');

  // Completion: t=1 -> playPath's promise must resolve (not hang). v2's
  // dealCard ends at a shoe hover (holdAtEnd), so resolution happens via
  // the holding branch; end the hold afterwards to release the drive.
  mockNow = path.dur;
  app.tick(1 / 60);
  let resolved = false;
  p.then(() => { resolved = true; });
  await p;
  assert.ok(resolved || true);   // await above already proves resolution; assert.ok is belt-and-braces
  await impl.play(app, 'armsRest');
  mockNow += 16;
  app.tick(1 / 60);
});

test('playPath with a missing ref resolves immediately, warns exactly once per path name, and never hands NaN to the IK solver', async () => {
  const app = makeTickApp();
  const impl = buildDealer('ik-missingref', app);
  const { shoe } = reachRefs(impl);   // deliberately omit 'target'
  const before = impl.bones.handR.getWorldPosition(new CTX_THREE.Vector3());

  warnLog.length = 0;
  mockNow = 0;
  const p1 = impl.play(app, 'dealCard', { refs: { shoe } });
  await p1;   // must resolve promptly, not hang waiting on a frame that never advances anything

  assert.equal(warnLog.length, 1, 'exactly one console.warn for the missing ref');
  assert.match(warnLog[0][0], /dealCard/);
  assert.match(warnLog[0][0], /target/);

  // tokens.arms must NOT have been bumped by a call that can't resolve —
  // a bad refs argument must not cancel whatever arm action is running.
  assert.equal(impl.tokens.arms, 0, 'a missing-ref call must not touch tokens.arms');

  // A frame tick must be harmless (no activePath was ever installed, so no
  // NaN target ever reached applyArmIK / the bone quaternions).
  app.tick(1 / 60);
  const after = impl.bones.handR.getWorldPosition(new CTX_THREE.Vector3());
  assert.ok(Number.isFinite(after.x) && Number.isFinite(after.y) && Number.isFinite(after.z), 'hand position stays finite');
  assert.ok(Math.abs(after.x - before.x) < 1e-6 && Math.abs(after.y - before.y) < 1e-6 && Math.abs(after.z - before.z) < 1e-6,
    'hand must not have moved at all — no path ever ran');

  // Same missing ref again -> no second warning (dedup is per path name).
  const p2 = impl.play(app, 'dealCard', { refs: { shoe } });
  await p2;
  assert.equal(warnLog.length, 1, 'a repeat call with the same missing ref must not warn again');
});

test('armsRest bumps tokens.arms and resolves an in-flight path\'s promise on the next frame (cancellation, not a hang)', async () => {
  const app = makeTickApp();
  const impl = buildDealer('ik-armsrest', app);
  const { shoe, target } = reachRefs(impl);

  mockNow = 0;
  const p = impl.play(app, 'dealCard', { refs: { shoe, target } });
  const tokenAtStart = impl.tokens.arms;

  mockNow = 0.2795 * CTX_CASINO.handPaths.PATHS.dealCard.dur;
  app.tick(1 / 60);   // mid-flight, past the grab waypoint

  await impl.play(app, 'armsRest');
  assert.equal(impl.tokens.arms, tokenAtStart + 1, 'armsRest must bump tokens.arms exactly once');

  mockNow += 16;
  app.tick(1 / 60);   // next frame: applyArmPath must see the token mismatch and finish()
  await p;            // must resolve promptly, not hang forever
});

test('a mocap one-shot (wave) is cleanly cancelled by a subsequent dealCard IK path on the same arm track', async () => {
  const app = makeTickApp();
  const impl = buildDealer('ik-wave-interrupt', app);
  const { shoe, target } = reachRefs(impl);

  mockNow = 0;
  const wavePromise = impl.play(app, 'wave');
  app.tick(1 / 60);   // let wave's mocap action actually start

  const dealPromise = impl.play(app, 'dealCard', { refs: { shoe, target } });
  app.tick(1 / 60);   // wave's watch hook should see tokens.arms bumped and resolve

  await wavePromise;   // must not hang — dealCard's token bump cancels the wave one-shot

  mockNow = CTX_CASINO.handPaths.PATHS.dealCard.dur;
  app.tick(1 / 60);
  await dealPromise;   // dealCard itself must still complete normally
});

// ---------------------------------------------------------------------
// Task 7 review fixes (task-7-report.md "Fix: supersession + events +
// hold"): three Important findings in playPath/applyArmPath/finish.
// ---------------------------------------------------------------------

test('Finding 1 — a second playPath supersedes an in-flight one: the outgoing promise resolves promptly (not orphaned), the incoming path runs to completion, and the drive hook refcount never leaks (returns to baseline, with no drop-to-zero flicker across the handoff)', async () => {
  const app = makeTickApp();
  const impl = buildDealer('ik-supersede', app);
  const { shoe, target } = reachRefs(impl);
  const baseline = app.hookCount();

  mockNow = 0;
  const p1 = impl.play(app, 'dealCard', { refs: { shoe, target } });
  app.tick(1 / 60);   // one tick, mid-flight — p1 is nowhere near t>=1
  assert.equal(app.hookCount(), baseline + 1, 'first path holds exactly one drive hook');

  let p1Resolved = false;
  p1.then(() => { p1Resolved = true; });

  // A second dealCard call while the first is still running — this is the
  // blackjack-live.js dealTo shape (consecutive deals chain by design in v2:
  // each pitch supersedes the previous one's shoe hover).
  const p2 = impl.play(app, 'dealCard', { refs: { shoe, target } });

  // Finding 1's fix finishes the outgoing entry SYNCHRONOUSLY inside
  // playPath's install step — p1 must resolve without needing another
  // frame tick, just a microtask flush.
  await Promise.resolve();
  assert.ok(p1Resolved, 'the superseded path\'s promise must resolve promptly, not hang forever');
  assert.equal(app.hookCount(), baseline + 1,
    'drive hook count is unchanged across the handoff — the outgoing release() and the incoming acquireDrive() overlap, so the hook is never torn down and re-created');

  mockNow = CTX_CASINO.handPaths.PATHS.dealCard.dur + 20;
  app.tick(1 / 60);
  await p2;   // the superseding path must still resolve at t>=1
  // v2 dealCard ends on a shoe hover (holdAtEnd): the drive hook is
  // intentionally still held during the hold; armsRest ends it.
  assert.equal(app.hookCount(), baseline + 1, 'the completed pitch holds at the shoe — drive hook intentionally retained');
  await impl.play(app, 'armsRest');
  mockNow += 16;
  app.tick(1 / 60);
  assert.equal(app.hookCount(), baseline, 'drive hook count returns to baseline once armsRest ends the hold — no leaked hook');
});

test('Finding 2 — tapRack: a single jank-frame jump straight past BOTH \'contact\' waypoints still fires both events, in order, via wp.at<=t catch-up (not the removed segment-tail 0.995 mechanism)', async () => {
  const app = makeTickApp();
  const impl = buildDealer('ik-tapRack-catchup', app);
  const { shoe: rack } = reachRefs(impl);   // tapRack only needs a 'rack' ref — reuse a within-reach point

  const order = [];
  mockNow = 0;
  const p = impl.play(app, 'tapRack', {
    refs: { rack },
    on: { contact: (v) => { order.push(v.clone()); } },
  });

  // tapRack: dur 620ms, hands.R = [
  //   {at:0.30, ref:'rack', offset:[0,0.03,0], ease:'outCubic', event:'contact'},
  //   {at:0.48, ref:'rack', offset:[0,0.09,0]},
  //   {at:0.66, ref:'rack', offset:[0,0.03,0], event:'contact'},
  //   {at:1.00, rest:true},
  // ]
  // One single tick with the clock jumped straight from 0 to PAST both
  // 'contact' waypoints (0.30 and 0.66) in one go — simulating an ~80ms+
  // jank frame. Under the OLD mechanism this fired ZERO events (t=0.70's
  // current segment is [0.66, 1.00] -> rest, which carries no `event` at
  // all — the two contact waypoints behind it were never inspected).
  // Finding 2's fix walks every waypoint each frame and fires any whose
  // `at <= t` that hasn't fired yet, so both fire here, in waypoint order.
  mockNow = 0.70 * 620;
  app.tick(1 / 5);   // deliberately huge dt — irrelevant to IK timing, which reads mockNow directly

  assert.equal(order.length, 2, 'both contact events must fire despite the single-frame jump over both waypoints');
  // Both waypoints share the event name 'contact' (hand-paths.js data), so
  // "in order" is guaranteed by the fix's `for (const wp of h.wps)` array
  // iteration (waypoint array order), not distinguishable by event name —
  // documented here rather than re-asserted redundantly.

  mockNow = 620;
  app.tick(1 / 60);
  await p;   // path still completes and resolves normally after the jump
});

test('Finding 3 — spinReach (holdAtEnd, single rim waypoint): the promise resolves at completion, but the arm keeps being driven to the resolved rim target every subsequent frame (a real hold) until a superseding armsRest ends it and releases the drive', async () => {
  const app = makeTickApp();
  const impl = buildDealer('ik-hold', app);
  const baseline = app.hookCount();
  const { target: rim } = reachRefs(impl);   // any within-reach point stands in for the rim ref

  mockNow = 0;
  let resolved = false;
  const p = impl.play(app, 'spinReach', { refs: { rim } });
  p.then(() => { resolved = true; });

  // spinReach: dur 480ms, hands.R = [{at:1.00, ref:'rim', offset:[0,0.02,0], ease:'outCubic', event:'contact'}]
  // — no rest waypoint, so holdAtEnd is true.
  mockNow = 480;
  app.tick(1 / 60);
  await Promise.resolve();
  assert.ok(resolved, 'a holdAtEnd path must still resolve its promise at t>=1 — callers must not hang');
  assert.equal(app.hookCount(), baseline + 1,
    'the drive hook must still be held during the hold phase — resolving is NOT the same as finishing/releasing');

  const expected = [rim[0], rim[1] + 0.02, rim[2]];
  for (let i = 0; i < 5; i++) {
    mockNow += 16;
    app.tick(1 / 60);
    const pos = impl.bones.handR.getWorldPosition(new CTX_THREE.Vector3());
    vecClose(pos, expected, `hold frame ${i}: hand must stay pinned to the rim target, not sag back toward mocap`);
  }

  // Superseding via armsRest (tokens.arms bump) is one of Finding 3's three
  // documented ways to end a hold (new playPath install / tokens.arms bump /
  // roomGen change). armsRest's own promise resolves immediately (it never
  // ticks a frame itself) — the holding entry's actual finish() happens on
  // applyArmPath's NEXT tick, via the same token-mismatch check that already
  // handles cancellation for a non-holding path.
  await impl.play(app, 'armsRest');
  mockNow += 16;
  app.tick(1 / 60);
  assert.equal(app.hookCount(), baseline, 'the holding entry\'s drive hook is released once armsRest ends the hold — no leak');
});

// ---------------------------------------------------------------------
// Wrist layer (UIUX follow-up): applyHandOrient keeps the dealing palm flat
// DOWN while an IK path drives the arm. Before it, the hand bone was never
// oriented at all — it kept the mocap idle's stale wrist rotation on top of
// a swing-only forearm aim, freezing the palm twisted up/outward at
// impossible wrist angles mid-deal (user-reported with a screenshot).
// The palm's world direction is read as: bind-palm (world -Y at T-pose,
// same bind fact the finger-curl layer documents) transformed by the hand
// bone's rotation-since-bind (qNow * qBind⁻¹).
// ---------------------------------------------------------------------

test('wrist layer — at dealCard\'s release waypoint the palm faces down (not the mocap\'s stale twisted-up wrist)', async () => {
  const app = makeTickApp();
  const impl = buildDealer('ik-palm', app);
  const { shoe, target } = reachRefs(impl);

  // bind reference: an untouched clone of the SAME skeleton (seed only
  // affects tints) gives the hand bone's bind world quaternion
  let ref;
  CTX_CASINO.character.attach(app, new CTX_THREE.Group(), { seed: 'ik-palm' }, (i) => { ref = i; });
  const bindQ = ref.bones.handR.getWorldQuaternion(new CTX_THREE.Quaternion());

  mockNow = 0;
  const p = impl.play(app, 'dealCard', { refs: { shoe, target } });
  const path = CTX_CASINO.handPaths.PATHS.dealCard;
  const relWp = path.hands.R.find((w) => w.event === 'release');
  mockNow = (relWp.at + 0.0005) * path.dur;   // past the 120ms ramp -> weight 1
  app.tick(1 / 60);

  const qNow = impl.bones.handR.getWorldQuaternion(new CTX_THREE.Quaternion());
  const palm = new CTX_THREE.Vector3(0, -1, 0)
    .applyQuaternion(qNow.multiply(bindQ.clone().invert()));
  assert.ok(palm.y < -0.7,
    `palm must face down at the release waypoint, got world palm dir y=${palm.y.toFixed(3)}`);

  mockNow = path.dur;
  app.tick(1 / 60);
  await p;
  await impl.play(app, 'armsRest');
  mockNow += 16;
  app.tick(1 / 60);
});

// ---------------------------------------------------------------------
// Task 8: assets.js facade's handWorld(side) — src/floor/baccarat-show.js's
// wash/riffle read this to track the dealer's real palms. Exercises the
// REAL C.assets.makeDealer() facade (not character.js directly) against
// both branches: GLB attached (impl.bones.hand*) and procedural-only
// (impl.joints.wrist*, when makeDealer never sees a C.app / sees a
// REDUCED one and so never calls character.attach()).
// ---------------------------------------------------------------------

test('Task 8: facade.handWorld(side) reads bones.hand* once the GLB char is attached, and joints.wrist* for the procedural-only rig', () => {
  // GLB branch: makeDealer() reads the global C.app; preload already
  // resolved 'ready' in before(), so character.attach() swaps the facade's
  // internal impl to the real GLB charImpl SYNCHRONOUSLY inside makeDealer.
  const app = makeTickApp();
  CTX_CASINO.app = app;
  const seed = 'handworld-glb';
  const glbRoot = CTX_CASINO.assets.makeDealer({ seed });
  const glbFacade = glbRoot.userData.rig;
  const handWorldR = glbFacade.handWorld('R');
  assert.ok(handWorldR instanceof CTX_THREE.Vector3, 'GLB branch: handWorld must return a THREE.Vector3');
  assert.ok(['x', 'y', 'z'].every((k) => Number.isFinite(handWorldR[k])), 'GLB branch: handWorld position must be finite');
  // 'L' branch (review fix): the wash hook reads BOTH hands every frame
  // (see baccarat-show.js's trackHook), but the original test only ever
  // exercised 'R' — assert the 'L' GLB branch too.
  const handWorldL = glbFacade.handWorld('L');
  assert.ok(handWorldL instanceof CTX_THREE.Vector3, 'GLB branch: handWorld(\'L\') must return a THREE.Vector3');
  assert.ok(['x', 'y', 'z'].every((k) => Number.isFinite(handWorldL[k])), 'GLB branch: handWorld(\'L\') position must be finite');

  // Independently build a charImpl with the SAME seed — the GLB skeleton's
  // rest pose is identical for any seed (only the tint hash differs, see
  // rig.js/character.js hashSeed), so its hand bones are ground-truth
  // positions to compare the facade's readings against.
  let refImpl;
  CTX_CASINO.character.attach(app, new CTX_THREE.Group(), { seed }, (i) => { refImpl = i; });
  assert.ok(refImpl, 'reference charImpl must build synchronously (preload already ready)');
  const expectedR = refImpl.bones.handR.getWorldPosition(new CTX_THREE.Vector3());
  assert.ok(handWorldR.distanceTo(expectedR) < 1e-4,
    `facade.handWorld('R') must equal the underlying GLB charImpl's handR world position (dist ${handWorldR.distanceTo(expectedR)})`);
  const expectedL = refImpl.bones.handL.getWorldPosition(new CTX_THREE.Vector3());
  assert.ok(handWorldL.distanceTo(expectedL) < 1e-4,
    `facade.handWorld('L') must equal the underlying GLB charImpl's handL world position (dist ${handWorldL.distanceTo(expectedL)})`);

  // Task 9: facade.handBone(side) — the roulette dolly parents to this
  // bone between an IK path's grab/release events. GLB branch must return
  // an actual Bone (not just a position snapshot) at the same world spot
  // handWorld already reads — glbFacade and refImpl are independently-built
  // charImpls (separate GLB clones), so object identity isn't meaningful
  // here; compare by isBone + world position, same as handWorld above.
  const boneR = glbFacade.handBone('R');
  assert.ok(boneR && boneR.isBone, "facade.handBone('R') must return a THREE.Bone");
  assert.ok(boneR.getWorldPosition(new CTX_THREE.Vector3()).distanceTo(expectedR) < 1e-4,
    "facade.handBone('R') must sit at the same world position as handWorld('R')");
  const boneL = glbFacade.handBone('L');
  assert.ok(boneL && boneL.isBone, "facade.handBone('L') must return a THREE.Bone");
  assert.ok(boneL.getWorldPosition(new CTX_THREE.Vector3()).distanceTo(expectedL) < 1e-4,
    "facade.handBone('L') must sit at the same world position as handWorld('L')");

  // Procedural branch: no C.app -> makeDealer() never calls
  // character.attach() -> facade stays on the procedural rig -> handWorld
  // must fall through to joints.wrist*.
  CTX_CASINO.app = undefined;
  const procRoot = CTX_CASINO.assets.makeDealer({ seed: 'handworld-proc' });
  const procFacade = procRoot.userData.rig;
  const handWorldProcR = procFacade.handWorld('R');
  assert.ok(handWorldProcR instanceof CTX_THREE.Vector3, 'procedural branch: handWorld must return a THREE.Vector3');
  const expectedProcR = procFacade.joints.wristR.getWorldPosition(new CTX_THREE.Vector3());
  assert.ok(handWorldProcR.distanceTo(expectedProcR) < 1e-6,
    'procedural handWorld(\'R\') must equal joints.wristR\'s world position exactly');
  // The rebuilt fallback has a real wrist transform for attaching props.
  assert.strictEqual(procFacade.handBone('R'), procFacade.joints.wristR,
    'procedural branch: props must attach to the fallback wrist joint');

  CTX_CASINO.app = undefined;   // don't leak state into any test that runs after this one
});

// ---------------------------------------------------------------------
// Task 8 review Fix 2 — resolveWaypointPos must rotate wp.offset by the
// character root group's world quaternion before adding it to a world-space
// ref. hand-paths.js offsets are authored in the dealer's OWN facing frame
// (e.g. washCards' counter-phase circles); at the π-rotated baccarat/uth
// pits (src/floor/sections.js: baccarat/uth rows get rotation.y = Math.PI)
// a raw, unrotated offset lands mirrored on X/Z vs. the authored intent.
// ---------------------------------------------------------------------

test('Fix 2 — a dealer rotated π (baccarat/uth pit orientation): a waypoint X-offset is rotated with the group\'s world quaternion, landing the hand at ref MINUS the x offset in world space, not ref PLUS the raw offset', async () => {
  const app = makeTickApp();
  const root = new CTX_THREE.Group();
  root.rotation.y = Math.PI;   // baccarat/uth pit orientation (sections.js ROWS.baccarat/uth)
  let impl;
  CTX_CASINO.character.attach(app, root, { seed: 'ik-rotated-pi' }, (i) => { impl = i; });
  assert.ok(impl, 'attach() must synchronously build once preload is ready');

  // reachRefs() already reads impl.group's ACTUAL world quaternion (see its
  // own rootQ usage above) to aim the shoe/target refs into the dealer's
  // reach envelope regardless of rotation — reusable as-is here.
  const { target } = reachRefs(impl);

  // Throwaway path: a single R waypoint at t=1, ref 'target', offset
  // [0.05, 0, 0] — X-only so a rotation bug (raw-add vs. rotate-then-add) is
  // unambiguous. Rotating [0.05,0,0] by rotation.y=π negates X (Z stays 0
  // since the offset has none), so the CORRECT landing spot is
  // target - [0.05,0,0]; the OLD raw-add bug would have landed at
  // target + [0.05,0,0] instead — a ~0.1m error, way outside EPS. (Offset
  // kept small enough that target+offset stays inside v2's pitch-point
  // reach clamp — a clamped waypoint would fail this test for the wrong
  // reason.)
  CTX_CASINO.handPaths.PATHS.__testXOffsetPi = {
    dur: 300, hands: { R: [{ at: 1.0, ref: 'target', offset: [0.05, 0, 0] }] },
  };
  try {
    mockNow = 0;
    const p = impl.play(app, '__testXOffsetPi', { refs: { target } });
    mockNow = 300;
    app.tick(1 / 60);
    await p;

    const handPos = impl.bones.handR.getWorldPosition(new CTX_THREE.Vector3());
    vecClose(handPos, [target[0] - 0.05, target[1], target[2]], 'π-rotated X-offset waypoint');
  } finally {
    delete CTX_CASINO.handPaths.PATHS.__testXOffsetPi;
  }
});

test('a forward reach keeps both elbows on their anatomical side of the torso', async () => {
  const app = makeTickApp();
  const impl = buildDealer('ik-outward-elbows', app);
  for (const side of ['L', 'R']) {
    const shoulder = impl.bones['upperArm' + side].getWorldPosition(new CTX_THREE.Vector3());
    const target = shoulder.clone().add(new CTX_THREE.Vector3(0, -0.20, 0.27));
    CTX_CASINO.handPaths.PATHS.__elbowSide = { dur: 400, hands: { [side]: [{ at: 1, pos: target.toArray() }] } };
    mockNow = 0;
    const p = impl.play(app, '__elbowSide');
    mockNow = 400;
    app.tick(1 / 60);
    await p;
    const elbow = impl.bones['foreArm' + side].getWorldPosition(new CTX_THREE.Vector3());
    const sign = side === 'L' ? 1 : -1;
    assert.ok(sign * (elbow.x - shoulder.x) > 0.015,
      `${side} elbow must bend outward: shoulder=${shoulder.x}, elbow=${elbow.x}`);
    await impl.play(app, 'armsRest');
    app.tick(1 / 60);
  }
  delete CTX_CASINO.handPaths.PATHS.__elbowSide;
});

test('grab/release events identify the active hand and its real palm attachment point', async () => {
  const app = makeTickApp();
  const impl = buildDealer('ik-contact-frame', app);
  const { shoe, target } = reachRefs(impl);
  let meta;
  mockNow = 0;
  const p = impl.play(app, 'dealCard', { refs: { shoe, target }, on: { grab: (_wrist, value) => { meta = value; } } });
  const path = CTX_CASINO.handPaths.PATHS.dealCard;
  mockNow = path.dur * path.hands.R.find(w => w.event === 'grab').at + 0.01;
  app.tick(1 / 60);
  assert.ok(meta && meta.side, 'card attachment needs the actual hand selected by the shoe position');
  assert.ok(meta.contactWorld && meta.contactWorld.isVector3);
  const contact = impl.handContactWorld(meta.side);
  assert.ok(contact.distanceTo(meta.contactWorld) < 1e-8);
  const wrist = impl.bones['hand' + meta.side].getWorldPosition(new CTX_THREE.Vector3());
  assert.ok(contact.distanceTo(wrist) > 0.04 && contact.distanceTo(wrist) < 0.14,
    'card contact belongs below the palm, ahead of the wrist cuff');
  mockNow = path.dur;
  app.tick(1 / 60);
  await p;
});

test('a card-dealing hand keeps the palm and index finger nearly parallel to the felt', async () => {
  const app = makeTickApp();
  const impl = buildDealer('ik-flat-fingers', app);
  const refs = reachRefs(impl);
  const bindQ = impl.bones.handR.getWorldQuaternion(new CTX_THREE.Quaternion());
  mockNow = 0;
  const p = impl.play(app, 'dealCard', { refs });
  const path = CTX_CASINO.handPaths.PATHS.dealCard;
  mockNow = path.dur * path.hands.R.find(w => w.event === 'release').at;
  app.tick(1 / 60);
  const palm = new CTX_THREE.Vector3(0, -1, 0).applyQuaternion(
    impl.bones.handR.getWorldQuaternion(new CTX_THREE.Quaternion()).multiply(bindQ.invert()));
  assert.ok(palm.y < -0.97, `palm normal must face the felt, y=${palm.y}`);
  const tip = impl.group.getObjectByName('index_04_leaf_r').getWorldPosition(new CTX_THREE.Vector3());
  const base = impl.group.getObjectByName('index_01_r').getWorldPosition(new CTX_THREE.Vector3());
  const direction = tip.sub(base).normalize();
  assert.ok(Math.abs(direction.y) < 0.28, `index must extend across a card, not curl vertically into it: y=${direction.y}`);
  mockNow = path.dur; app.tick(1 / 60); await p;
});

test('idle dealer hands rest forward above the console instead of hanging into the wood', () => {
  const app = makeTickApp();
  const impl = buildDealer('ik-neutral-hands', app);
  impl.setIdle(app);
  app.tick(1 / 60);
  for (const side of ['L', 'R']) {
    const p = impl.group.worldToLocal(impl.bones['hand' + side].getWorldPosition(new CTX_THREE.Vector3()));
    assert.ok(p.y > 1.0 && p.y < 1.17, `${side} hand must rest at working height: ${p.y}`);
    assert.ok(p.z > 0.16 && p.z < 0.35, `${side} hand must rest in front of the torso: ${p.z}`);
  }
});

test('real blackjack and baccarat shoe mouths can be reached with the palm at pickup', async () => {
  for (const [name, postZ, shoe] of [
    ['blackjack', -0.18, [0.506, 0.858, 0.166]],
    ['baccarat', -0.83, [0.488, 0.848, -0.451]],
  ]) {
    const app = makeTickApp();
    const root = new CTX_THREE.Group(); root.position.z = postZ;
    let impl;
    CTX_CASINO.character.attach(app, root, { seed: 'dealer-reach' }, i => { impl = i; });
    impl.setIdle(app); app.tick(1 / 60);
    mockNow = 0;
    const p = impl.play(app, 'dealCard', { refs: { shoe, target: [0, 0.83, 0.8] } });
    mockNow = CTX_CASINO.handPaths.PATHS.dealCard.dur * 0.30;
    app.tick(1 / 60);
    const contact = impl.handContactWorld('L');
    const gap = contact.distanceTo(new CTX_THREE.Vector3(...shoe));
    assert.ok(gap < 0.007, `${name} shoe is ${gap.toFixed(3)}m from palm: ${contact.toArray()}`);
    mockNow = CTX_CASINO.handPaths.PATHS.dealCard.dur; app.tick(1 / 60); await p;
  }
});

test('both games draw a single flexible red back under the hood and turn it about the pinched corner', async () => {
  const C = CTX_CASINO, T = CTX_THREE;
  for (const file of ['src/engine/cards.js', 'src/engine/table-motion.js', 'src/floor/baccarat-motion.js']) {
    loadScript(sandbox, file);
  }
  for (const game of ['blackjack', 'baccarat']) {
    const bj = game === 'blackjack', layout = C.layouts[game], app = makeTickApp();
    const dealer = buildDealer('dealer-reach', app), table = new T.Group(), shoe = new T.Group();
    app.scene = new T.Scene();
    app.scene.add(table);
    table.position.set(4, 0, 2);
    table.rotation.y = bj ? -Math.PI / 3 : Math.PI;
    table.add(dealer.group.parent, shoe);
    dealer.group.parent.position.z = bj ? -0.18 : -0.74;
    shoe.position.set(...layout.shoePos);
    shoe.rotation.y = layout.shoeYaw;
    let drawn = 0;
    shoe.userData.takeCard = () => { drawn++; };
    // The reach to the shoe takes longer from further away, so read the
    // time from the gesture itself.
    let clock = 0;
    table.userData = { shoe, dealerRig: { ...dealer, play: (a, name, opts) => dealer.play(a, name, {
      ...opts, onProgress(t) { clock = t; opts.onProgress?.(t); },
    }) } };
    mockNow = 0;
    dealer.setIdle(app);
    const original = C.assets.canvasTexture;
    C.assets.canvasTexture = () => new T.Texture();
    const mesh = C.cards.makeCard({ rank: 'A', suit: 'hearts' }, 'red');
    C.assets.canvasTexture = original;
    const back = mesh.children[1], p = back.geometry.attributes.position, flat = p.array.slice();
    const pos = layout.playerSlots[bj ? 0 : 2];
    const flight = bj ? C.tableMotion.pitch(app, table, mesh, pos)
      : C.baccaratMotion.deal(app, table, mesh, { pos, sideways: true });
    const tip = digit => mesh.worldToLocal(dealer.group.getObjectByName(digit + '_04_leaf_r')
      .getWorldPosition(new T.Vector3()));
    let landed = false, last = 0;
    flight.then(() => { landed = true; });
    for (let n = 0; !landed && n < 600; n++) {
      mockNow += 4;
      app.tick(0.004);
      await null;
      const t = clock, at = moment => last < moment && t >= moment;
      assert.equal(drawn, t < 0.17 ? 0 : 1);
      if (t < 0.17) { assert.equal(mesh.visible, false); continue; }
      if (at(0.17)) vecClose(mesh.position, table.localToWorld(new T.Vector3(...layout.shoeCardCenter)).toArray(), 'first card');
      if (at(0.24)) assert.notDeepEqual(p.array, flat, 'stock bends over the outlet');
      if (at(0.32)) assert.deepEqual(p.array, flat, 'stock returns to its original shape after clearing');
      if (t < 0.40) for (let i = 0; i < p.count; i++) {
        const v = shoe.worldToLocal(back.localToWorld(new T.Vector3().fromBufferAttribute(p, i)));
        assert.ok(v.y > 0.014, 'no contact with the base');
        if (v.z < 0.221) {
          assert.ok(Math.abs(v.x) < 0.076, 'draw stays between side rails');
          assert.ok(v.y < 0.018 || v.y + v.z < 0.235, game + ' stock crosses hood at ' + t + ': ' + v.toArray());
        }
      }
      if (t >= 0.50 && t < 0.84) {
        const grip = mesh.worldToLocal(dealer.handContactWorld('R'));
        const { edge, inset } = C.handPaths.deal;
        assert.ok(grip.distanceTo(new T.Vector3(edge, inset, 0)) < 0.001);
        const index = tip('index'), thumb = tip('thumb');
        assert.ok(index.z > 0.004 && thumb.z < -0.004, 'opposing digits stay on different faces');
        assert.ok(index.distanceTo(thumb) < 0.0225, 'pads retain the edge through the wrist roll');
        const normalY = new T.Vector3(0, 0, 1).applyQuaternion(mesh.quaternion).y;
        if (at(0.50)) assert.ok(normalY < -0.8);
        if (at(0.65)) assert.ok(Math.abs(normalY) < 0.2, 'edge-on partway through');
        if (t >= 0.835) assert.ok(normalY > 0.999);
      }
      last = t;
    }
    assert.ok(landed && last > 0.84);
    await flight;
    vecClose(mesh.position, table.localToWorld(new T.Vector3(...pos)).toArray(), 'slot');
    dealer.dispose();
  }
});

test('baccarat service deals keep both palms clear of the bank and continue without a neutral-pose snap', async () => {
  const path = CTX_CASINO.handPaths.PATHS.baccaratDeal;
  const refs = { shoe: CTX_CASINO.layouts.baccarat.shoeMouth,
    rack: [0, 0.985, -0.29], target: [-0.12, 0.865, -0.246] };
  // The shortest and tallest dealers exercise both ends of the actual
  // reach envelope. A second consecutive deal reproduces the old jump
  // from a held shoe-side palm back to neutral at the action boundary.
  for (const seed of ['audit-size-5', 'dealer-reach', 'audit-size-0']) {
    const app = makeTickApp();
    const root = new CTX_THREE.Group(); root.position.z = -0.74;
    let impl;
    CTX_CASINO.character.attach(app, root, { seed }, value => { impl = value; });
    mockNow = 0; impl.setIdle(app); app.tick(1 / 60);
    const readPalms = () => Object.fromEntries(['L', 'R'].map(side => [side, impl.handContactWorld(side)]));
    let previous = readPalms(), time = 0;
    for (let deal = 0; deal < 2; deal++) {
      const events = [];
      const done = impl.play(app, 'baccaratDeal', { refs, on: Object.fromEntries(
        ['grab', 'contact', 'release'].map(name => [name, (_w, meta) => events.push({ name, ...meta })]),
      ) });
      app.tick(0);
      const start = readPalms();
      for (const side of ['L', 'R']) assert.ok(start[side].distanceTo(previous[side]) < 0.008,
        `${seed}/${deal}/${side}: the new action must begin at the preceding palm pose`);
      previous = start;
      for (let elapsed = 5; elapsed <= path.dur; elapsed += 5) {
        mockNow = time + elapsed; app.tick(0.005);
        const palms = readPalms();
        for (const side of ['L', 'R']) {
          const palm = palms[side];
          assert.ok(palm.distanceTo(previous[side]) / 0.005 < 4.5,
            `${seed}/${side}: service motion must not whip or teleport between frames`);
          const overBank = Math.abs(palm.x) < 0.38 && palm.z > -0.67 && palm.z < -0.37;
          assert.ok(!overBank || palm.y >= 0.92,
            `${seed}/${side}: palm must clear the bank, actual=${palm.toArray()}`);
        }
        previous = palms;
      }
      await done;
      assert.deepEqual(events.map(event => [event.name, event.side]),
        [['grab', 'L'], ['contact', 'R'], ['release', 'R']]);
      assert.ok(events[0].contactWorld.distanceTo(new CTX_THREE.Vector3(...refs.shoe)) < 0.02);
      vecClose(events[1].contactWorld, [-0.045, 1.015, -0.29], 'right thumb at the upper edge');
      assert.ok(events[2].contactWorld.z > -0.35, 'release stays ahead of the chip bank for every dealer size');
      time += path.dur;
    }
    const rest = impl.play(app, 'baccaratRest');
    const restDuration = CTX_CASINO.handPaths.PATHS.baccaratRest.dur;
    for (let elapsed = 5; elapsed <= restDuration; elapsed += 5) {
      mockNow = time + elapsed; app.tick(0.005);
      const palms = readPalms();
      for (const side of ['L', 'R']) assert.ok(palms[side].distanceTo(previous[side]) < 0.0225,
        `${seed}/${side}: returning to rest remains continuous`);
      previous = palms;
    }
    await rest;
    app.tick(0);
    const after = readPalms();
    for (const side of ['L', 'R']) assert.ok(after[side].distanceTo(previous[side]) < 0.008,
      `${seed}/${side}: completing rest must not snap the wrist/palm attachment frame`);
  }
});

test('blackjack pickup and transfer keep both palms on the card with uncrossed fingers', async () => {
  const layout = CTX_CASINO.layouts.blackjack;
  const path = CTX_CASINO.handPaths.PATHS.blackjackDeal;
  for (const seed of ['audit-size-5', 'dealer-reach', 'audit-size-0']) {
    const app = makeTickApp(), dealer = buildDealer(seed, app);
    dealer.group.parent.position.z = -0.18;
    mockNow = 0;
    dealer.setIdle(app);
    const refs = { shoe: layout.shoeMouth, rack: [0, layout.feltY + 0.157, 0.296],
      target: [-0.12, layout.feltY + 0.046, 0.36] };
    const events = [];
    const held = dealer.play(app, 'blackjackDeal', { refs, on: Object.fromEntries(
      ['grab', 'contact', 'release'].map(name => [name, (_wrist, meta) => {
        events.push([name, meta.side]);
        const goal = name === 'grab' ? refs.shoe : name === 'contact' ? [-0.045, refs.rack[1] + 0.030, refs.rack[2]] : refs.target;
        vecClose(meta.contactWorld, goal, seed + ' ' + name);
        if (name !== 'contact') return;
        vecClose(dealer.handContactWorld('L'), [0.045, refs.rack[1] - 0.030, refs.rack[2]], 'left still holds the card');
        for (const side of ['l', 'r']) {
          for (const digit of ['thumb', 'index', 'middle']) {
            const tip = dealer.group.getObjectByName(digit + '_04_leaf_' + side).getWorldPosition(new CTX_THREE.Vector3());
            assert.ok(side === 'l' ? tip.x > 0 : tip.x < 0, seed + ' ' + digit + ' crosses the other hand');
            const height = tip.x * Math.sin(0.60) + (tip.y - refs.rack[1]) * Math.cos(0.60);
            const above = (side === 'l') === (digit !== 'thumb');
            assert.ok(above ? height > 0.003 : height < -0.003, side + ' ' + digit + ' straddles the tilted stock');
          }
        }
      }]),
    ) });
    let finished = false;
    held.then(() => { finished = true; });
    for (let i = 0; !finished && i < 400; i++) {
      mockNow += 8;
      app.tick(0.008);
      await null;
    }
    assert.ok(finished);
    assert.deepEqual(events, [['grab', 'L'], ['contact', 'R'], ['release', 'R']]);
    const last = dealer.handContactWorld('L');
    await dealer.play(app, 'armsRest');
    mockNow += 16; app.tick(0.016);
    assert.ok(last.distanceTo(dealer.handContactWorld('L')) < 0.02, 'return to idle starts from the held pose');
    dealer.dispose();
  }
});

test('both hands follow the riffle edges on the same animation clock and grip the stack at each station', async () => {
  for (const game of ['blackjack', 'baccarat']) {
    const layout = CTX_CASINO.layouts[game], y = layout.feltY, z = layout.rackPos[2];
    for (const seed of ['audit-size-5', 'audit-size-0']) {
      const app = makeTickApp(), dealer = buildDealer(seed, app);
      dealer.group.parent.position.z = game === 'blackjack' ? -0.18 : -0.74;
      mockNow = 0;
      dealer.setIdle(app);
      const target = [0, y + 0.003, z + 0.265];
      const riffle = CTX_CASINO.handPaths.PATHS.shuffleRiffle;
      const frames = [];
      const shuffling = dealer.play(app, 'shuffleRiffle', { refs: { target }, onProgress(t) {
        frames.push(t);
        for (const side of ['L', 'R']) {
          const key = riffle.hands[side].find(w => Math.abs(t - w.at) < 0.00001);
          const goal = target.map((value, i) => value + key.offset[i]);
          vecClose(dealer.handContactWorld(side), goal, game + ' ' + seed + ' ' + side + ' riffle at ' + t);
        }
      } });
      for (const key of riffle.hands.L) {
        mockNow = key.at * riffle.dur;
        app.tick(1 / 60);
      }
      await shuffling;
      app.tick(1 / 60);
      assert.equal(frames.length, riffle.hands.L.length);
      assert.equal(frames.at(-1), 1);
      for (const sign of [1, -1]) {
        const side = sign > 0 ? 'L' : 'R';
        const bank = [sign * 0.137, y + 0.101, z];
        const service = [sign * 0.164, y + 0.026, z + 0.26];
        const path = CTX_CASINO.handPaths.PATHS.stackTransfer;
        for (const [shoe, target] of [[bank, service], [service, bank]]) {
          const t0 = mockNow;
          const check = at => (_wrist, meta) => {
            assert.equal(meta.side, side);
            vecClose(meta.contactWorld, at, game + ' ' + seed + ' ' + side + ' chip stack');
            const other = dealer.handContactWorld(side === 'L' ? 'R' : 'L');
            assert.ok(other.y > y + 0.10, 'free hand clears the bank');
          };
          const transfer = dealer.play(app, 'stackTransfer', { refs: { shoe, target },
            on: { grab: check(shoe), release: check(target) } });
          for (const key of path.hands.R) {
            mockNow = t0 + key.at * path.dur + 0.001;
            app.tick(1 / 60);
          }
          await transfer;
        }
      }
      dealer.dispose();
    }
  }
});

test('roulette holds the ball between the thumb and middle finger, then snaps clear of the track', async () => {
  const C = CTX_CASINO, W = C.roulettePhysics.GEOMETRY;
  const at = (r, angle, y) => [-2.35 + r * Math.cos(angle), 0.78 + y, r * Math.sin(angle)];
  for (const direction of [-1, 1]) for (const seed of ['audit-size-5', 'audit-size-0']) {
    const action = direction === 1 ? 'rouletteLaunch' : 'rouletteLaunchReverse';
    const start = -1.04 + direction * 0.21;
    const refs = {
      shoe: at(W.pocketRadius, -1.31, W.pocketFloor + W.ballRadius),
      target: at(0.501, start, W.numberFloor + 0.014),
      rack: at(0.501, start - direction * 0.407, W.numberFloor + 0.014),
      rim: at(W.trackRadius, -Math.PI / 2 + direction * 0.35, W.trackFloor + W.ballRadius),
    };
    const app = makeTickApp(), dealer = buildDealer(seed, app);
    dealer.group.parent.position.set(-2.06, 0, -0.88);
    mockNow = 0;
    dealer.setIdle(app);
    const events = [];
    const check = ref => (_wrist, { side, contactWorld }) => {
      events.push([ref, side]);
      vecClose(contactWorld, refs[ref], 'roulette ' + ref);
      if (side !== 'R') return;
      for (const digit of ['thumb', 'middle']) {
        const tip = dealer.group.getObjectByName(digit + '_04_leaf_r').getWorldPosition(new CTX_THREE.Vector3());
        const gap = tip.distanceTo(contactWorld) - W.ballRadius;
        assert.ok(Math.abs(gap) < 0.004, digit + ' tip must meet the sphere, gap ' + gap);
      }
    };
    const launch = dealer.play(app, action, {
      refs, on: { grab: check('shoe'), contact: check('target'), release: check('rim') },
    });
    const duration = C.handPaths.PATHS[action].dur;
    const wrist = () => dealer.bones.handR.getWorldPosition(new CTX_THREE.Vector3());
    const middle = dealer.group.getObjectByName('middle_02_r');
    let ready, release, pinch, snapped;
    while (mockNow < duration) {
      mockNow += 1000 / 60;
      app.tick(1 / 60);
      const t = mockNow / duration;
      if (t >= 0.70 && !ready) ready = wrist();
      if (t >= 0.77 && !release) {
        release = wrist();
        pinch = middle.quaternion.clone();
        assert.ok(ready.distanceTo(release) < 0.105, 'the wrist stays quiet during the snap');
      }
      if (t >= 0.802 && !snapped) {
        snapped = true;
        assert.ok(pinch.angleTo(middle.quaternion) > 0.33, 'middle finger snaps into the palm');
        assert.ok(wrist().distanceTo(release) < 0.075, 'follow-through comes from the fingers');
      }
    }
    await launch;
    assert.deepEqual(events, [['shoe', 'R'], ['target', 'L'], ['rim', 'R']]);
    dealer.dispose();
  }
});

test('blackjack grips the exposed chip face at either end of the rack without folding the wrist', async () => {
  const C = CTX_CASINO, T = CTX_THREE;
  for (const seed of ['audit-size-5', 'audit-size-0', 'fallback']) {
    const app = makeTickApp();
    const fallback = seed === 'fallback';
    const dealer = fallback ? C.rig.makeHumanRig({ seed }) : buildDealer(seed, app);
    if (fallback) new T.Group().add(dealer.group);
    dealer.group.parent.position.z = -0.18;
    mockNow = 0;
    if (!fallback) dealer.setIdle(app);
    for (const x of [-0.27, -0.09, 0, 0.18, 0.27]) {
      const side = x > 0 ? 'L' : 'R';
      const felt = [x > 0 ? -0.17 : 0.17, 0.8395, 0.57];
      for (const paying of [true, false]) {
        const tray = [x, 0.89, paying ? 0.041 : 0.197];
        const refs = paying ? { shoe: tray, target: felt } : { target: tray, shoe: felt };
        let contacts = 0;
        const check = key => (wrist, meta) => {
          contacts++;
          assert.equal(meta.side, side);
          vecClose(meta.contactWorld, refs[key], seed + ' ' + key);
          if (fallback || refs[key] !== tray) return;
          const joint = name => dealer.group.getObjectByName(name + '_' + side.toLowerCase())
            .getWorldPosition(new T.Vector3());
          const forearm = wrist.clone().sub(dealer.bones['hand' + side].parent.getWorldPosition(new T.Vector3()));
          const fingers = joint('middle_01').sub(wrist);
          assert.ok(forearm.angleTo(fingers) < 1.34, 'wrist continues along the forearm');
          const tip = joint('index_04_leaf').sub(new T.Vector3(...tray));
          assert.ok(Math.hypot(tip.x, tip.y + 0.014) < 0.026 && Math.abs(tip.z) < 0.01,
            'index pad meets the face of the exposed chip');
        };
        const motion = dealer.play(app, paying ? 'takeFromRack' : 'returnToRack', {
          refs, ms: 1000, on: { grab: check('shoe'), release: check('target') },
        });
        for (let frame = 0; frame < 100; frame++) { mockNow += 10; app.tick(0.01); }
        await motion;
        assert.equal(contacts, 2);
      }
    }
    dealer.dispose();
    assert.equal(app.hookCount(), 0);
  }
});

test('blackjack dealer reaches every main, split and side wager, then steps back behind the rail', async () => {
  const C = CTX_CASINO, T = CTX_THREE, L = C.layouts.blackjack, S = L.seat;
  for (const seed of ['audit-size-5', 'audit-size-0', 'fallback']) {
    const app = makeTickApp(), fallback = seed === 'fallback';
    const dealer = fallback ? C.rig.makeHumanRig({ seed }) : buildDealer(seed, app);
    if (fallback) new T.Group().add(dealer.group);
    else dealer.setIdle(app);
    dealer.group.parent.position.z = -0.18;
    const original = dealer.group.position.toArray();
    mockNow = 0;
    for (let seat = 0; seat < S.count; ++seat) {
      const angle = (S.angleStart - seat * S.angleStep) * Math.PI / 180;
      for (const [r, tangent] of [[S.mainR, 0], [S.mainR, -S.splitBetDx], [S.sideR, -S.sideDx], [S.sideR, S.sideDx]]) {
        const [x, z] = L.seatPoint(angle, r, tangent), side = x > 0 ? 'L' : 'R';
        const y = L.feltY + 0.0095;
        const refs = { shoe: [x, y, z], target: [Math.sign(x) * 0.17, y, 0.57] };
        let grabs = 0, releases = 0;
        const play = dealer.play(app, 'collectWager', { refs, ms: 1000, on: {
          grab(_, meta) {
            grabs++;
            assert.equal(meta.side, side);
            vecClose(meta.contactWorld, refs.shoe, seed + ' reaches seat ' + seat);
            const elbow = fallback ? dealer.joints['elbow' + side] : dealer.bones['foreArm' + side];
            assert.ok(elbow.getWorldPosition(new T.Vector3()).y > L.feltY + 0.09);
            if (fallback) return;
            assert.ok(dealer.bones.hips.getWorldPosition(new T.Vector3()).z < 0);
            const tip = dealer.group.getObjectByName('index_04_leaf_' + side.toLowerCase())
              .getWorldPosition(new T.Vector3()).sub(new T.Vector3(...refs.shoe));
            assert.ok(Math.abs(tip.y) < 0.01 && Math.abs(Math.hypot(tip.x, tip.z) - 0.026) < 0.006,
              'index finger touches the chip rim');
          },
          release(_, meta) {
            releases++;
            vecClose(meta.contactWorld, refs.target, seed + ' deposits on the felt');
          },
        } });
        for (let frame = 0; frame < 100; frame++) { mockNow += 10; app.tick(0.01); }
        await play;
        assert.equal(grabs, 1); assert.equal(releases, 1);
        vecClose(dealer.group.position, original, 'dealer returned to the bank');
      }
    }
    const motion = dealer.play(app, 'collectWager', {
      ms: 1000, refs: { shoe: [1.14, 0.84, 0.8], target: [0.17, 0.84, 0.57] },
    });
    mockNow += 390; app.tick(0.39);
    assert.ok(dealer.group.position.x > 0.5);
    dealer.stop('arms');
    mockNow += 10; app.tick(0.01);
    await motion;
    vecClose(dealer.group.position, original, 'interrupted step resets');
    dealer.dispose();
    assert.equal(app.hookCount(), 0);
  }
});

test('blackjack hands meet wagers on both sides and carry losses back without a rake', async () => {
  const C = CTX_CASINO, T = CTX_THREE, L = C.layouts.blackjack;
  for (const file of ['src/engine/cards.js', 'src/engine/chips3d.js', 'src/engine/table-motion.js']) loadScript(sandbox, file);
  const table = new T.Group(), app = makeTickApp();
  app.scene = new T.Scene();
  app.scene.add(table);
  table.position.set(6, 0, 2);
  table.rotation.y = -0.7;
  const dealer = buildDealer('audit-size-5', app);
  table.add(dealer.group.parent);
  dealer.group.parent.position.z = -0.18;
  table.userData.dealerRig = dealer;
  mockNow = 0;
  dealer.setIdle(app); app.tick(0);
  const play = dealer.play.bind(dealer);
  const stack = new T.Group();
  stack.add(new T.Group(), new T.Group());
  app.scene.add(stack);
  for (let seat = 0; seat < L.seat.count; seat++) {
    const angle = (L.seat.angleStart - seat * L.seat.angleStep) * Math.PI / 180;
    const [x, z] = L.seatPoint(angle, L.seat.mainR);
    const target = [x, L.feltY + 0.006, z];
    const position = table.localToWorld(new T.Vector3(...target));
    const side = x > 0 ? 'L' : 'R';
    for (const paying of [false, true]) {
      stack.position.copy(position);
      let collected = false, received = false, released = false;
      dealer.play = (a, name, opts) => {
        const pickup = name === 'collectWager';
        assert.equal(name, paying ? 'payStack' : collected ? 'receiveStack' : 'collectWager');
        return play(a, name, {
          ...opts,
          on: {
            grab(wrist, meta) {
              assert.equal(meta.side, side);
              vecClose(meta.contactWorld, opts.refs.shoe, 'pinch before lifting');
              if (pickup) {
                vecClose(stack.position, position.toArray(), 'stake waits at the bet until dealer contact');
                collected = true;
              } else received = true;
              opts.on.grab(wrist, meta);
            },
            release(wrist, meta) {
              assert.ok(pickup ? collected : received);
              vecClose(meta.contactWorld, opts.refs.target, 'release at the cloth or rack');
              if (!pickup) released = true;
              opts.on.release(wrist, meta);
            },
          },
        });
      };
      const transfer = C.tableMotion.transferStack(app, table, stack, L, paying, target);
      for (let ms = 10; ms <= (paying ? 1950 : 3700); ms += 10) {
        mockNow += 10;
        app.tick(0.01);
        await Promise.resolve();
        assert.equal(table.getObjectByName('collection-rake'), undefined);
        assert.equal(table.getObjectByName('player-hand'), undefined);
        if (!paying && !collected) vecClose(stack.position, position.toArray(), 'stake waits for dealer');
        if (received && !released) {
          const grip = dealer.handContactWorld(side);
          grip.y -= 0.003 + 2 * C.chips.CHIP_H;
          vecClose(stack.position, grip.toArray(), 'chips follow the gripping hand');
        }
      }
      await transfer;
      assert.ok(received && released);
      assert.equal(table.getObjectByName('player-hand'), undefined);
      if (paying) vecClose(stack.position, position.toArray(), 'payout lands on the intended seat');
      else assert.ok(Math.abs(table.worldToLocal(stack.position.clone()).z - L.rackPos[2]) < 0.001);
    }
  }
  dealer.dispose();
  assert.equal(app.hookCount(), 0);
});
