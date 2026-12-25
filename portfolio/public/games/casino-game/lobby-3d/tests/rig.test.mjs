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
  for (const file of ['vendor/three-0.149.0.min.js', 'src/logic/layouts.js', 'src/logic/gestures.js', 'src/logic/ik.js', 'src/logic/hand-paths.js',
    'src/engine/tween.js', 'src/engine/assets.js', 'src/engine/rig.js', 'src/engine/face.js', 'src/engine/character.js', 'src/logic/humanize.js']) {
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

// The stand-in body runs on the same life maths as the GLB character
// (logic/humanize.js), on simpler parts.
function lifeFixture(seed) {
  const f = fixture();
  const T = f.context.THREE;
  f.app.camera = { position: new T.Vector3(0.5, 1.6, 1.5) };
  const dealer = f.context.CASINO.assets.makeDealer({ seed });
  const scene = new T.Group();
  scene.add(dealer);
  scene.updateMatrixWorld(true);
  dealer.userData.idle(f.app);
  let now = 0;
  const part = name => { let found; dealer.traverse(o => { if (!found && o.name === name) found = o; }); return found; };
  return { ...f, T, dealer, rig: dealer.userData.rig, part,
    run(seconds, each) {
      for (let i = 0, n = Math.round(seconds * 60); i < n; i++) { now += 1000 / 60; f.tick(now); each?.(); }
    } };
}

test('the fallback dealer blinks, breathes and turns its eyes to the player', () => {
  const { rig, part, run } = lifeFixture('life-fallback');
  assert.ok(rig.life, 'the life state is shared through the same facade as the GLB character');
  const iris = part('Iris'), eye = iris.parent, home = iris.position.x;
  let blinks = 0, shut = false, closed = 0, frames = 0, turned = 0, seen = 0;
  run(24, () => {
    const now = eye.scale.y < 0.3;
    if (now && !shut) blinks++;
    if (now) closed++;
    shut = now; frames++;
    turned = Math.max(turned, Math.abs(iris.position.x - home));
    if (rig.life.gazeMode === 'subject') seen++;
    assert.ok(Math.abs(iris.position.x - home) < 0.0115, 'the iris stays on the white of the eye');
  });
  assert.ok(blinks >= 3 && blinks <= 16, 'a blink every few seconds: ' + blinks);
  assert.ok(closed / frames < 0.08, 'eyes open nearly all the time');
  assert.ok(turned > 0.002, 'the eyes move in the head: ' + turned);
  assert.ok(seen / frames > 0.2 && seen / frames < 0.95, 'the player is looked at, not stared at: ' + seen / frames);
});

test('the fallback dealer shapes its mouth to a spoken line and shuts it after', async () => {
  const { app, rig, part, run } = lifeFixture('speak-fallback');
  const mouth = part('Mouth');
  const rest = mouth.scale.clone();
  assert.ok(rest.y < 0.01 && rest.x < 0.03, 'the mouth is a few millimetres of lip');
  run(0.3);
  assert.ok(mouth.scale.equals(rest));
  let done = false, widest = 1, narrowest = 1;
  rig.speak(app, 'No more bets').then(() => { done = true; });
  run(1.0, () => {
    widest = Math.max(widest, mouth.scale.y / rest.y); narrowest = Math.min(narrowest, mouth.scale.x / rest.x);
    assert.ok(mouth.scale.y < 0.02 && mouth.scale.x <= rest.x + 1e-9, 'an open mouth is still the size of a mouth');
  });
  assert.ok(widest > 1.9, 'the mouth opens on the vowels: ' + widest);
  assert.ok(narrowest < 0.95, 'and narrows on the rounded ones: ' + narrowest);
  run(2.5);
  await Promise.resolve();
  assert.ok(done, 'the line ends by itself');
  assert.ok(mouth.scale.equals(rest), 'and the mouth closes to the size it was');
  assert.equal(rig.life.speech, null);
});

test('the fallback dealer makes the same hand signals from the same path data', async () => {
  const { app, rig, dealer, run } = lifeFixture('signal-fallback');
  run(0.3);
  const at = side => dealer.worldToLocal(rig.handContactWorld(side).clone());
  const rest = { L: at('L'), R: at('R') };
  let closest = Infinity, widest = 0;
  const cleared = rig.play(app, 'clearHands');
  run(2.4, () => { const d = at('L').distanceTo(at('R')); closest = Math.min(closest, d); widest = Math.max(widest, d); });
  await cleared;
  assert.ok(closest < 0.13, 'hands meet in front: ' + closest);
  assert.ok(widest > 0.24, 'then part, palms shown: ' + widest);
  run(0.5);
  for (const side of ['L', 'R']) assert.ok(at(side).distanceTo(rest[side]) < 0.03, side + ' hand back at rest');

  let min = Infinity, max = -Infinity, other = 0;
  const waved = rig.play(app, 'noMoreBets');
  run(1.7, () => { const x = at('R').x; min = Math.min(min, x); max = Math.max(max, x); other = Math.max(other, at('L').distanceTo(rest.L)); });
  await waved;
  assert.ok(max - min > 0.35, 'one hand crosses the layout: ' + (max - min));
  assert.ok(other < 0.03, 'the other stays down: ' + other);
});

test('a fallback dealer reaching for a lost wager steps up to the table, not into it', async () => {
  for (const [name, z, spot] of [['uth', -0.97, [0.30, 0.83, 0.12]], ['blackjack', -0.18, [0.62, 0.83, 0.62]]]) {
    const { app, context, tick } = fixture();
    const C = context.CASINO, station = C.layouts[name];
    const dealer = C.assets.makeDealer({ seed: 'wager', station });
    const table = new context.THREE.Group();
    dealer.position.z = z;
    table.add(dealer);
    table.updateMatrixWorld(true);
    const body = dealer.children[0], at = new context.THREE.Vector3();
    const gone = dealer.userData.rig.play(app, 'collectWager', { refs: { shoe: spot, target: [-0.5, 0.83, z + 0.4] } });
    let nearest = -Infinity;
    for (let ms = 0; ms <= 1700; ms += 25) {
      tick(ms);
      body.getWorldPosition(at);
      nearest = Math.max(nearest, at.z - C.layouts.edgeAt(station.dealerEdge, at.x, 0.8));
    }
    await gone;
    assert.ok(nearest < -0.10, `${name}: the body came within ${(-nearest * 1000).toFixed(0)} mm of the table edge`);
  }
});
