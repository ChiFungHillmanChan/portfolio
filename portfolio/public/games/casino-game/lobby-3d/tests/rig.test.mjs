import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function fixture() {
  let time = 0;
  const hooks = new Set();
  const app = { roomGen: 1, REDUCED: false, onFrame: fn => hooks.add(fn), offFrame: fn => hooks.delete(fn) };
  const context = vm.createContext({ console: { warn() {} }, performance: { now: () => time }, AbortController, setTimeout, clearTimeout,
    fetch: async () => ({ ok: false, status: 503 }) });
  for (const file of ['vendor/three-0.149.0.min.js', 'src/logic/gestures.js', 'src/logic/ik.js', 'src/logic/hand-paths.js',
    'src/engine/tween.js', 'src/engine/assets.js', 'src/engine/rig.js', 'src/engine/character.js']) {
    vm.runInContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), context);
  }
  context.CASINO.app = app;
  return { app, context, hooks, tick(ms) { time = ms; for (const fn of [...hooks]) fn(1 / 60, ms / 1000); } };
}

test('fallback dealers suspend breathing under hidden groups and resume on the room clock', () => {
  const { app, context, tick, hooks } = fixture();
  const dealer = context.CASINO.assets.makeDealer({ seed: 'idle-fallback' });
  const table = new context.THREE.Group();
  table.add(dealer);
  const spine = dealer.userData.rig.joints.spine;
  dealer.userData.idle(app);
  tick(100);
  const before = spine.quaternion.clone();
  table.visible = false;
  tick(700);
  assert.ok(before.equals(spine.quaternion));
  table.visible = true;
  tick(900);
  assert.ok(!before.equals(spine.quaternion));
  table.visible = false;
  app.roomGen++;
  tick(1000);
  assert.equal(hooks.size, 0);
});

test('a late character swap frees just the temporary body and a warm load skips it', () => {
  const { app, context, hooks } = fixture();
  const { assets, character, rig } = context.CASINO;
  let finish;
  character.attach = (_, root, opts, ready) => {
    finish = () => {
      const group = new context.THREE.Group();
      root.add(group);
      ready({ group, setIdle() {} });
    };
    if (opts.warm) finish();
  };
  const dealer = assets.makeDealer();
  dealer.userData.idle(app);
  const body = dealer.children[0];
  const resources = new Set();
  body.traverse(o => { if (o.isMesh) { resources.add(o.geometry); resources.add(o.material); } });
  const prop = new context.THREE.Mesh();
  dealer.userData.rig.handBone('R').add(prop);
  const freed = [];
  for (const r of [...resources, prop.geometry, prop.material]) r.addEventListener('dispose', () => freed.push(r));
  finish();
  assert.equal(hooks.size, 0);
  assert.equal(body.parent, null);
  assert.equal(freed.length, resources.size);
  assert.deepEqual(new Set(freed), resources);
  rig.makeHumanRig = () => assert.fail('warm load built an unused fallback');
  assert.equal(assets.makeDealer({ warm: true }).children.length, 1);
});

test('asset failure keeps a complete clothed dealer with five digits on each hand', async () => {
  const { context } = fixture();
  await context.CASINO.character.preload();
  assert.equal(context.CASINO.character.ready, 'failed');
  const dealer = context.CASINO.assets.makeDealer({ seed: 'fallback' });
  assert.ok(dealer.getObjectByName('TailoredJacket'));
  assert.ok(dealer.getObjectByName('Nose'));
  for (const side of ['L', 'R']) {
    const wrist = dealer.userData.rig.joints['wrist' + side];
    const digits = wrist.children.filter(child => /^(Finger[0-3]|Thumb)/.test(child.name));
    assert.equal(digits.length, 5);
    const hand = dealer.userData.rig.handContactWorld(side);
    assert.ok(hand.y > 1.0 && hand.z > 0.15, 'fallback hands should rest in front above table height');
  }
});

test('fallback dealing reaches its shoe with a palm-down hand and delivers grab/release metadata', async () => {
  const { app, context, tick, hooks } = fixture();
  await context.CASINO.character.preload();
  const dealer = context.CASINO.assets.makeDealer({ seed: 'fallback-path' });
  const rig = dealer.userData.rig;
  const shoe = [0.23, 1.03, 0.26];
  const events = [];
  const p = rig.play(app, 'dealCard', { refs: { shoe, target: [-0.02, 1.03, 0.4] },
    on: { grab: (_w, meta) => events.push(['grab', meta]), release: (_w, meta) => events.push(['release', meta]) } });
  const path = context.CASINO.handPaths.PATHS.dealCard;
  tick(path.dur * 0.30);
  assert.equal(events.length, 1, 'fallback must deliver shoe pickup, not silently skip events');
  assert.equal(events[0][1].side, 'L');
  const contact = events[0][1].contactWorld;
  assert.ok(contact.distanceTo(new context.THREE.Vector3(...shoe)) < 0.012, 'palm physically touches the shoe');
  const palm = new context.THREE.Vector3(0, -1, 0).applyQuaternion(rig.joints.wristL.getWorldQuaternion(new context.THREE.Quaternion()));
  assert.ok(palm.y < -0.97);
  tick(path.dur * 0.74);
  assert.deepEqual(events.map(e => e[0]), ['grab', 'release']);
  tick(path.dur); await p;
  rig.stop('arms'); tick(path.dur + 16);
  assert.equal(hooks.size, 0, 'finished/cancelled fallback hand actions release hooks');
});

test('fallback sleeves have outward-facing surfaces and the dealer can walk to a world-space station', async () => {
  const { app, context, tick, hooks } = fixture();
  await context.CASINO.character.preload();
  const dealer = context.CASINO.assets.makeDealer({ seed: 'fallback-walk' });
  dealer.position.set(3, 0, -2); dealer.rotation.y = Math.PI / 2;
  const sleeve = dealer.getObjectByName('JacketSleeveL').geometry;
  const normals = sleeve.attributes.normal;
  assert.ok(normals.getX(0) > 0.8, 'sleeve winding must expose its outer surface');
  const rig = dealer.userData.rig;
  const destination = [3.6, 0, -2.2];
  const p = rig.walkTo(app, destination, { ms: 800 });
  tick(300);
  assert.ok(Math.abs(rig.joints.hipL.rotation.x) > 0.05, 'fallback walks with articulated legs');
  tick(800); await p;
  const origin = rig.joints.spine.parent.getWorldPosition(new context.THREE.Vector3());
  assert.ok(origin.distanceTo(new context.THREE.Vector3(...destination)) < 1e-6);
  assert.equal(hooks.size, 0);
});

test('procedural hands meet both shuffle edges before notifying the pack and keep a held marker raised', async () => {
  const { app, context, tick, hooks } = fixture();
  const dealer = context.CASINO.assets.makeDealer({ seed: 'fallback-packet' });
  dealer.position.z = -0.18;
  const rig = dealer.userData.rig;
  const path = context.CASINO.handPaths.PATHS.shuffleRiffle;
  const target = [0, 0.833, 0.385];
  const frames = [];
  const shuffle = rig.play(app, 'shuffleRiffle', {
    refs: { target },
    onProgress(t) {
      frames.push(t);
      for (const side of ['L', 'R']) {
        const key = path.hands[side].find(w => Math.abs(w.at - t) < 1e-6);
        const goal = new context.THREE.Vector3(...target.map((p, i) => p + key.offset[i]));
        assert.ok(rig.handContactWorld(side).distanceTo(goal) < 0.01);
      }
    },
  });
  for (const key of path.hands.R) tick(path.dur * key.at);
  await shuffle;
  assert.equal(frames.length, path.hands.R.length);
  assert.equal(hooks.size, 0);
  const travel = rig.walkTo(app, [2, 0, -0.18], { ms: 1600, carry: 'L' });
  for (let frame = 1; frame <= 100; frame++) {
    tick(path.dur + frame * 16);
    assert.ok(rig.handContactWorld('L').y > 0.985);
  }
  await travel;
  assert.equal(hooks.size, 0);
});

test('fallback roulette walks keep both hands clear of the rail through turns and marker carries', async () => {
  const { app, context, tick, hooks } = fixture();
  const railHeight = 0.905;
  const dealer = context.CASINO.assets.makeDealer({ seed: 'rail-walk', railHeight });
  dealer.position.set(-1.53, 0, -1);
  const rig = dealer.userData.rig;
  const tips = [];
  dealer.traverse(o => { if (o.name === 'FingerTip' || o.name === 'ThumbTip') tips.push(o); });
  assert.equal(tips.length, 10);
  let time = 0;
  for (const [x, z, carry] of [[1.45, -0.88, 'L'], [-1.53, -1]]) {
    const walk = rig.walkTo(app, [x, 0, z], { ms: 2400, carry });
    for (let i = 1; i <= 100; i++) {
      tick(time += 24);
      for (const tip of tips) {
        assert.ok(tip.getWorldPosition(new context.THREE.Vector3()).y > 1.036 + 0.015, 'finger clears the sorter');
      }
      if (carry) assert.ok(rig.handContactWorld(carry).y > railHeight + 0.096);
    }
    await walk;
    assert.equal(hooks.size, 0);
  }
});
