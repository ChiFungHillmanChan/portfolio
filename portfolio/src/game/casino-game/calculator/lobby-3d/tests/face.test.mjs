// tests/face.test.mjs
//
// The dealer's face rig (src/engine/face.js) and the life layer that drives
// it (src/engine/character.js), run against the real committed GLBs in a
// node:vm sandbox. Same harness as tests/character-ik.test.mjs.
//
// What is pinned here is what a viewer would notice going wrong: a lid that
// passes through the eyeball, a jaw that drags the upper lip, lashes left
// behind by a closing eye, a second dealer whose face was never bound to
// its head, a mouth that stays shut through a line, a gesture that leaves
// the hands somewhere else.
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
  return vm.runInContext(
    `(function () {
      const src = globalThis.__xferBytes;
      const u8 = new Uint8Array(src.length);
      for (let i = 0; i < src.length; i++) u8[i] = src[i];
      delete globalThis.__xferBytes;
      return u8.buffer;
    })()`,
    context,
  );
}

let THREE, C;
let mockNow = 0;

before(async () => {
  const sandbox = {
    console: { log: console.log, error: console.error, warn() {} },
    AbortController, setTimeout, clearTimeout, TextDecoder, Blob,
    navigator: { userAgent: 'node-test-harness' },
    performance: { now: () => mockNow },
    URL: { createObjectURL: () => 'blob:stub', revokeObjectURL() {} },
    createImageBitmap: async () => ({ width: 2, height: 2, close() {} }),
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  for (const path of ['vendor/three-0.149.0.min.js', 'vendor/three-addons-0.149.js', 'src/engine/tween.js',
    'src/engine/assets.js', 'src/engine/rig.js', 'src/engine/face.js', 'src/engine/character.js',
    'src/logic/humanize.js', 'src/logic/ik.js', 'src/logic/hand-paths.js', 'src/logic/layouts.js']) {
    new vm.Script(read(path), { filename: path }).runInContext(sandbox);
  }
  THREE = sandbox.THREE;
  C = sandbox.CASINO;
  sandbox.fetch = async (url) => {
    const name = String(url).includes('dealer-clips') ? 'dealer-clips.glb' : 'dealer-characters.glb';
    const arrayBuffer = bytesToContextArrayBuffer(sandbox, readFileSync(join(ROOT, 'assets', name)));
    return { ok: true, status: 200, arrayBuffer: async () => arrayBuffer };
  };
  await C.character.preload('./assets/');
  assert.equal(C.character.ready, 'ready');
});

function makeApp() {
  const hooks = new Set();
  const app = {
    REDUCED: false, roomGen: 1,
    camera: { position: new THREE.Vector3(0, 1.62, 1.4) },
    onFrame(fn) { hooks.add(fn); },
    offFrame(fn) { hooks.delete(fn); },
  };
  // Advances the mock clock with the frames, as the browser does.
  app.run = (seconds, each, fps = 60) => {
    for (let i = 0, n = Math.round(seconds * fps); i < n; i++) {
      mockNow += 1000 / fps;
      for (const fn of [...hooks]) fn(1 / fps, mockNow / 1000);
      each?.(i / fps);
    }
  };
  return app;
}

function buildDealer(seed, app = makeApp()) {
  let impl;
  const root = new THREE.Group();
  C.character.attach(app, root, { seed }, (i) => { impl = i; });
  assert.ok(impl, 'attach() builds synchronously once the GLBs are in');
  root.updateMatrixWorld(true);
  return { impl, app, root, face: impl.face };
}

// A morph target's stored offsets for vertex i, in metres.
function delta(mesh, name, i) {
  const a = mesh.geometry.morphAttributes.position[mesh.morphTargetDictionary[name]].array;
  return [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]];
}
const moved = (d) => Math.hypot(d[0], d[1], d[2]);
// Rest position of vertex i in the dealer's own frame (the rig is built
// there: every face part is measured through the mesh's world matrix).
function restPoint(mesh, i) {
  const p = mesh.geometry.attributes.position;
  return new THREE.Vector3(p.getX(i), p.getY(i), p.getZ(i)).applyMatrix4(mesh.matrixWorld);
}

test('the eyes are two rigid balls on the head bone, and the face has its morph targets and teeth', () => {
  const { impl, face } = buildDealer('face-parts');
  assert.ok(face, 'the face rig installs on the committed character');
  assert.deepEqual(Object.keys(face.body.morphTargetDictionary).sort(), [...C.face.BODY_TARGETS].sort());
  assert.deepEqual(Object.keys(face.brows.morphTargetDictionary).sort(), [...C.face.BROW_TARGETS].sort());
  assert.ok(face.canBlink && face.canSpeak);

  let head = face.eyeRoot.parent;
  assert.ok(head.isBone && /head/i.test(head.name), 'the eye rig rides the head bone');
  for (const side of ['L', 'R']) {
    const ball = face.eyes[side].children[0];
    assert.ok(ball.isMesh && !ball.isSkinnedMesh, 'an eyeball turns as one piece');
    ball.geometry.computeBoundingSphere();
    assert.ok(ball.geometry.boundingSphere.center.length() < 0.002, 'and turns about its own centre');
    assert.ok(Math.abs(ball.geometry.boundingSphere.radius - 0.015) < 0.003, 'at the size of an eye');
  }
  assert.ok(face.eyeCentre.L.x > 0 && face.eyeCentre.R.x < 0, "L is the dealer's own left");
  assert.ok(Math.abs(face.eyeCentre.L.x + face.eyeCentre.R.x) < 0.002, 'the eyes sit level and symmetric');

  let skinnedEyes = 0, teeth = null;
  impl.group.traverse((o) => {
    if (o.isSkinnedMesh && /eye/i.test(o.material.name || '')) skinnedEyes++;
    if (o.name === 'Teeth') teeth = o;
  });
  assert.equal(skinnedEyes, 0, 'the one-piece source eye mesh is gone');
  assert.ok(teeth && teeth.parent === face.eyeRoot, 'teeth sit in the head with the eyes');
  teeth.geometry.computeBoundingBox();
  const size = teeth.geometry.boundingBox.getSize(new THREE.Vector3());
  assert.ok(size.x > 0.03 && size.x < 0.045, `a row of teeth as wide as the mouth (${(size.x * 1000).toFixed(0)} mm)`);
  assert.ok(size.y > 0.004 && size.y < 0.012, `and no taller than the lips part (${(size.y * 1000).toFixed(1)} mm)`);
  assert.ok(teeth.geometry.attributes.position.count >= 48, 'each tooth has its own rounded outline');
});

test('a blink brings the upper lid down over the eye without passing through it', () => {
  const { face } = buildDealer('face-blink');
  const body = face.body, n = body.geometry.attributes.position.count;
  const ball = face.eyes.L.children[0].geometry;
  ball.computeBoundingSphere();
  const radius = ball.boundingSphere.radius;
  const inverse = new THREE.Matrix4().copy(body.matrixWorld).invert();
  // Eye centres are stored relative to the head; put them in the frame the
  // rest points above are in.
  face.eyeRoot.updateWorldMatrix(true, false);
  const centre = { L: face.eyeCentre.L.clone().applyMatrix4(face.eyeRoot.matrixWorld),
    R: face.eyeCentre.R.clone().applyMatrix4(face.eyeRoot.matrixWorld) };

  let lids = 0, furthest = 0, deepest = Infinity;
  for (let i = 0; i < n; i++) {
    const d = delta(body, 'blink', i);
    if (moved(d) < 1e-6) continue;
    lids++;
    const rest = restPoint(body, i);
    const side = rest.x > 0 ? 'L' : 'R';
    // The offset is stored in the mesh's own units.
    const shut = rest.clone().applyMatrix4(inverse).add(new THREE.Vector3(...d)).applyMatrix4(body.matrixWorld);
    furthest = Math.max(furthest, rest.distanceTo(shut));
    assert.ok(rest.distanceTo(centre[side]) < 0.04, 'only the skin round an eye takes part in a blink');
    deepest = Math.min(deepest, shut.distanceTo(centre[side]) - radius);
  }
  assert.ok(lids > 40, `the lids are real geometry (${lids} vertices move)`);
  assert.ok(furthest > 0.004, `the lid travels the height of the eye opening (${(furthest * 1000).toFixed(1)} mm)`);
  assert.ok(deepest > -0.0003, `no lid vertex ends inside the eyeball (closest ${(deepest * 1000).toFixed(2)} mm)`);
});

test('the jaw opens downward and leaves the upper lip and nose where they are', () => {
  const { face } = buildDealer('face-jaw');
  const body = face.body, n = body.geometry.attributes.position.count;
  face.eyeRoot.updateWorldMatrix(true, false);
  const eye = face.eyeCentre.L.clone().applyMatrix4(face.eyeRoot.matrixWorld);
  const scale = new THREE.Vector3().setFromMatrixScale(body.matrixWorld).y;
  // Heights are read off the eyes: the lips meet 77 mm below them.
  let region = 0, chin = 0, chinDrop = 0, above = 0, aboveTravel = 0;
  for (let i = 0; i < n; i++) {
    const d = delta(body, 'jaw', i);
    const travel = moved(d) * scale;
    if (travel > 1e-6) {
      region++;
      // Everything the jaw moves goes down or back, never up.
      assert.ok(d[1] <= 1e-6, 'no part of the jaw rises as the mouth opens');
    }
    const rest = restPoint(body, i);
    const below = eye.y - rest.y;
    if (Math.abs(rest.x) > 0.02 || rest.z < eye.z) continue;      // the front of the face, at the midline
    if (below > 0.088 && below < 0.115) { chin++; chinDrop = Math.max(chinDrop, travel); }
    // From just above the lips to the bridge of the nose, on the outside
    // of the face (the roof of the mouth sits behind this, further in).
    if (below > 0.035 && below < 0.071 && rest.z > eye.z + 0.022) { above++; aboveTravel = Math.max(aboveTravel, travel); }
  }
  assert.ok(region > 150, `the jaw is a region of the face, not a few vertices (${region})`);
  assert.ok(chin > 10 && above > 10, `both zones were found (${chin} chin, ${above} upper lip and nose)`);
  assert.ok(chinDrop > 0.008, `the chin drops enough to read as an open mouth (${(chinDrop * 1000).toFixed(1)} mm)`);
  assert.ok(aboveTravel < 0.0006, `the upper lip and nose hold still (${(aboveTravel * 1000).toFixed(2)} mm)`);
});

test('the lashes close with the lid, and the brows move without them', () => {
  const { face } = buildDealer('face-brows');
  const brows = face.brows, n = brows.geometry.attributes.position.count;
  face.eyeRoot.updateWorldMatrix(true, false);
  const eyeY = face.eyeCentre.L.clone().applyMatrix4(face.eyeRoot.matrixWorld).y;
  let lash = 0, lashTravel = 0, browOnly = 0;
  for (let i = 0; i < n; i++) {
    const rest = restPoint(brows, i);
    const blink = moved(delta(brows, 'blink', i)), raise = moved(delta(brows, 'raise', i)), knit = moved(delta(brows, 'knit', i));
    if (blink > 1e-6) {
      lash++; lashTravel = Math.max(lashTravel, blink);
      assert.ok(rest.y - eyeY < 0.012, 'only a lash, down by the eye, follows the lid');
      assert.ok(raise < 1e-6 && knit < 1e-6, 'a lash is not lifted with the brow');
    } else if (raise > 1e-6) {
      browOnly++;
      assert.ok(rest.y - eyeY > 0.004, 'what the brow target lifts is the brow');
    }
  }
  assert.ok(lash > 60, `both lash strips follow (${lash} vertices)`);
  assert.ok(browOnly > 200, `both brows lift (${browOnly} vertices)`);
  const scale = new THREE.Vector3().setFromMatrixScale(brows.matrixWorld).y;
  assert.ok(lashTravel * scale > 0.004, 'a lash travels as far as the lid it sits on');

  face.lids(1);
  assert.equal(face.brows.morphTargetInfluences[face.brows.morphTargetDictionary.blink], 1, 'closing the lids closes the lashes');
  assert.equal(face.values.blink, 1);
  face.lids(0);
});

test("every dealer's face is bound to its own head, once", () => {
  const first = buildDealer('face-bind-a'), second = buildDealer('face-bind-b');
  assert.notEqual(first.face.body.geometry, second.face.body.geometry, 'each dealer owns its body geometry');
  for (const { face } of [first, second]) {
    const body = face.body, geometry = body.geometry;
    const head = body.skeleton.bones.findIndex((b) => /^head$/i.test(b.name));
    assert.ok(head >= 0);
    face.eyeRoot.updateWorldMatrix(true, false);
    const eye = face.eyeCentre.L.clone().applyMatrix4(face.eyeRoot.matrixWorld);
    const index = geometry.attributes.skinIndex, weight = geometry.attributes.skinWeight;
    let checked = 0;
    for (let i = 0; i < geometry.attributes.position.count; i++) {
      if (restPoint(body, i).distanceTo(eye) > 0.028) continue;
      let onHead = 0, sum = 0;
      for (let k = 0; k < 4; k++) {
        const w = weight.array[i * 4 + k];
        sum += w;
        if (index.array[i * 4 + k] === head) onHead += w;
      }
      checked++;
      assert.ok(Math.abs(sum - 1) < 1e-3, 'weights still sum to one');
      // Skin that slides against a rigid eyeball shows the white through the lid.
      assert.ok(onHead > 0.999, `skin round the eye moves only with the head (${onHead.toFixed(3)})`);
    }
    assert.ok(checked > 50, 'the eye socket was found');
  }
  // Binding twice would multiply the mouth shading in again.
  const colour = (d) => Array.from(d.face.body.geometry.attributes.color.array);
  const again = buildDealer('face-bind-a');
  assert.deepEqual(colour(again), colour(first), 'the same dealer built again shades the same');
});

test('a dealer at rest blinks, breathes and looks at the player without being told to', () => {
  const { impl, app, face } = buildDealer('face-idle');
  impl.setIdle(app);
  let shut = 0, blinks = 0, wasShut = false, subject = 0, frames = 0, low = Infinity, high = -Infinity;
  app.run(24, () => {
    const closed = face.values.blink > 0.85;
    if (closed && !wasShut) blinks++;
    if (closed) shut++;
    wasShut = closed;
    frames++;
    if (impl.life.gazeMode === 'subject') subject++;
    low = Math.min(low, impl.life.air); high = Math.max(high, impl.life.air);
  });
  assert.ok(blinks >= 3 && blinks <= 16, `a person blinks every few seconds (${blinks} in 24 s)`);
  assert.ok(shut / frames < 0.08, 'and the eyes are open nearly all the time');
  assert.ok(subject / frames > 0.25, `the player in front gets a fair share of the looks (${(subject / frames * 100).toFixed(0)}%)`);
  assert.ok(subject / frames < 0.95, 'but is not stared at');
  assert.ok(high - low > 0.6, 'the chest fills and empties');
  assert.ok(Math.abs(face.eyes.L.rotation.y) < 0.5 && Math.abs(face.eyes.L.rotation.x) < 0.45, 'the eyes stay inside their sockets');
});

test('a spoken line moves the mouth for as long as it lasts, with or without a bubble', async () => {
  const { impl, app, face } = buildDealer('face-speak');
  impl.setIdle(app);
  app.run(0.5);
  assert.ok(face.values.jaw < 0.05, 'the mouth is shut before the line');
  let done = false;
  const said = impl.speak(app, 'No more bets').then(() => { done = true; });
  let widest = 0, opened = 0;
  app.run(1.0, () => { widest = Math.max(widest, face.values.jaw); if (face.values.jaw > 0.2) opened++; });
  assert.ok(widest > 0.35, `the jaw opens on the vowels (${widest.toFixed(2)})`);
  assert.ok(opened > 8, 'for more than a flicker');
  assert.equal(impl.life.gazeMode === 'subject' || impl.life.gazeMode === 'rest', true, 'eyes stay with the listener while talking');
  app.run(2.5);
  await said;
  assert.ok(done, 'the line ends by itself');
  app.run(0.6);
  assert.ok(face.values.jaw < 0.05, 'and the mouth closes after it');
  assert.equal(impl.life.speech, null);
});

test('clearing the hands shows both, then puts them back where they were', async () => {
  const { impl, app } = buildDealer('face-clear');
  impl.setIdle(app);
  app.run(0.5);
  const at = (side) => impl.handContactWorld(side).clone();
  const rest = { L: at('L'), R: at('R') };
  let finished = false, closest = Infinity, widest = 0, raised = 0;
  const played = impl.play(app, 'clearHands').then(() => { finished = true; });
  app.run(2.2, () => {
    const l = at('L'), r = at('R');
    closest = Math.min(closest, l.distanceTo(r));
    widest = Math.max(widest, l.distanceTo(r));
    raised = Math.max(raised, Math.min(l.y - rest.L.y, r.y - rest.R.y));
    assert.ok(Math.abs(l.y - r.y) < 0.05, 'the two hands keep level with each other');
  });
  assert.ok(closest < 0.11, `the hands meet in front of the body (${(closest * 100).toFixed(1)} cm apart)`);
  assert.ok(widest > 0.24, `then open apart, palms shown (${(widest * 100).toFixed(1)} cm apart)`);
  assert.ok(raised > 0.08, 'above where they rest');
  app.run(0.6);
  await played;
  assert.ok(finished);
  app.run(0.8);
  for (const side of ['L', 'R']) {
    assert.ok(at(side).distanceTo(rest[side]) < 0.03, `the ${side} hand is back at rest`);
  }
});

test('"no more bets" is one hand passed across the layout while the other stays down', async () => {
  const { impl, app, root } = buildDealer('face-close');
  impl.setIdle(app);
  app.run(0.5);
  const local = (side) => root.worldToLocal(impl.handContactWorld(side).clone());
  const rest = { L: local('L'), R: local('R') };
  let min = Infinity, max = -Infinity, strayed = 0, looked = 0;
  const played = impl.play(app, 'noMoreBets');
  app.run(1.5, () => {
    const r = local('R');
    min = Math.min(min, r.x); max = Math.max(max, r.x);
    strayed = Math.max(strayed, local('L').distanceTo(rest.L));
    if (impl.life.gazeMode !== 'work') looked++;
  });
  assert.ok(max - min > 0.38, `the hand crosses the table (${((max - min) * 100).toFixed(0)} cm)`);
  assert.ok(max > 0.12 && min < -0.2, 'from one side of the dealer to the other');
  assert.ok(strayed < 0.03, 'the other hand does not join in');
  assert.ok(looked > 60, 'and the dealer looks at the players, not at the hand');
  app.run(0.8);
  await played;
  app.run(0.8);
  assert.ok(local('R').distanceTo(rest.R) < 0.03, 'the hand comes back to rest');
  // A gesture is placed against its own point, so it never replaces the
  // table point a later deal still relies on.
  assert.ok(C.handPaths.REFS.includes('front'));
  assert.ok(C.handPaths.PATHS.noMoreBets.hands.R.every((w) => w.rest || w.ref === 'front'));
});

test('a beard goes with the jaw and leaves the moustache on the lip', () => {
  const bearded = ['receptionist', 'roulette:high'].map((seed) => buildDealer(seed).face);
  for (const face of bearded) {
    assert.equal(face.beard.length > 0, true, 'this dealer has a beard');
    face.mouth(1, 0, 0.5);
    for (const mesh of face.beard) {
      assert.deepEqual([...mesh.morphTargetInfluences], [1, 0.5, 0], 'it opens and smiles with the mouth');
    }
    face.mouth(0);
  }
  const { face } = buildDealer('receptionist');
  const mesh = face.beard[0], pos = mesh.geometry.attributes.position, p = new THREE.Vector3();
  face.eyeRoot.updateWorldMatrix(true, false);
  const eye = face.eyeCentre.L.clone().applyMatrix4(face.eyeRoot.matrixWorld);
  let chin = 0, lip = 0;
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    const below = eye.y - p.y;
    if (Math.abs(p.x) > 0.02 || p.z < eye.z) continue;
    if (below > 0.088) chin = Math.max(chin, moved(delta(mesh, 'jaw', i)));
    if (below < 0.071) lip = Math.max(lip, moved(delta(mesh, 'jaw', i)));
  }
  assert.ok(chin > 0.008, `the beard on the chin drops with it (${(chin * 1000).toFixed(1)} mm)`);
  assert.ok(lip < 0.0006, `the moustache holds still (${(lip * 1000).toFixed(2)} mm)`);
});
