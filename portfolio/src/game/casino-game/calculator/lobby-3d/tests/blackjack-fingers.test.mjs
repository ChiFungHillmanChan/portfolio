import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

async function setup() {
  let ms = 0;
  const hooks = new Set();
  const app = { roomGen: 1, onFrame: fn => hooks.add(fn), offFrame: fn => hooks.delete(fn) };
  const read = name => readFileSync(new URL('../' + name, import.meta.url));
  const context = vm.createContext({
    console, AbortController, TextDecoder, Blob, setTimeout, clearTimeout,
    navigator: { userAgent: 'test' }, performance: { now: () => ms },
    URL: { createObjectURL: () => 'blob:stub', revokeObjectURL() {} },
    createImageBitmap: async () => ({ width: 2, height: 2, close() {} }),
    fetch: async url => {
      const bytes = read('assets/' + (url.includes('dealer-clips') ? 'dealer-clips.glb' : 'dealer-characters.glb'));
      const buffer = vm.runInContext('Uint8Array', context).from(bytes).buffer;
      return { ok: true, arrayBuffer: async () => buffer };
    },
  });
  context.self = context;
  for (const file of ['vendor/three-0.149.0.min', 'vendor/three-addons-0.149', 'src/engine/tween',
    'src/engine/assets', 'src/engine/rig', 'src/engine/face', 'src/engine/character', 'src/logic/ik', 'src/logic/humanize', 'src/logic/hand-paths']) {
    vm.runInContext(read(file + '.js').toString(), context);
  }
  const { THREE, CASINO: C } = context;
  await C.character.preload('./assets/');
  assert.equal(C.character.ready, 'ready');
  function tick() { ms += 10; for (const hook of hooks) hook(0.01, ms / 1000); }
  return { THREE, C, tick, app };
}

// Measure the deformed skin. A bare fingertip bone can be nearly 1 cm
// higher than the actual pad, a large difference for a single 5 mm chip.
function fingerSkin(dealer, side, THREE) {
  const { group, joints } = dealer;
  if (joints) {
    // Project the transformed ellipsoids onto the vertical axis.
    const pads = [];
    joints['wrist' + side].traverse(o => {
      if (o.name === 'FingerTip' || o.name === 'ThumbTip') pads.push(o);
    });
    assert.equal(pads.length, 5);
    return () => {
      group.updateMatrixWorld(true);
      return Math.min(...pads.map(pad => {
        const m = pad.matrixWorld.elements;
        return m[13] - Math.hypot(m[1], m[5], m[9]);
      }));
    };
  }
  let body;
  group.traverse(o => {
    if (o.isSkinnedMesh && (!body || o.geometry.attributes.position.count > body.geometry.attributes.position.count)) body = o;
  });
  const { skinIndex, position } = body.geometry.attributes;
  const vertices = [];
  for (let i = 0; i < position.count; ++i) {
    const name = body.skeleton.bones[skinIndex.getX(i)].name;
    if (/^(index|middle|ring|pinky|thumb)_/.test(name) && name.endsWith('_' + side.toLowerCase())) vertices.push(i);
  }
  assert.ok(vertices.length > 20);
  const point = new THREE.Vector3();
  return () => {
    group.updateMatrixWorld(true);
    let lowest = Infinity;
    for (const i of vertices) {
      point.fromBufferAttribute(position, i);
      body.boneTransform(i, point).applyMatrix4(body.matrixWorld);
      lowest = Math.min(lowest, point.y);
    }
    return lowest;
  };
}

test('blackjack uses opposed pads for pickup, frees the thumb to sort, and pushes from behind', async () => {
  const { THREE, C, tick, app } = await setup();
  for (const seed of ['audit-size-0', 'audit-size-5', 'fallback']) {
    const root = new THREE.Group();
    root.position.z = -0.18;
    let dealer;
    if (seed === 'fallback') {
      dealer = C.rig.makeHumanRig({ seed, blackjack: true });
      root.add(dealer.group);
    } else C.character.attach(app, root, { seed, blackjack: true }, d => { dealer = d; });
    dealer.setIdle(app);
    tick();
    const bend = (digit, name) => {
      const knuckle = dealer.group.getObjectByName(dealer.bones ? name + '_01_l' : 'Finger' + digit + 'L');
      const next = node => node.children.find(child => child.isBone || child.isGroup);
      const middle = next(knuckle);
      const position = node => node.getWorldPosition(new THREE.Vector3());
      return position(middle).sub(position(knuckle)).angleTo(position(next(middle)).sub(position(middle)));
    };
    assert.ok(bend(0, 'index') > 0.18, 'resting index remains curved');
    assert.ok(bend(3, 'pinky') > bend(0, 'index') + 0.15, 'little finger tucks farther in at rest');
    for (const side of ['L', 'R']) {
      const sign = side === 'L' ? 1 : -1;
      const find = name => dealer.group.getObjectByName(name);
      const tip = name => dealer.bones ? find(name + '_04_leaf_' + side.toLowerCase())
        : name === 'thumb' ? find('Thumb' + side).getObjectByName('ThumbTip')
          : find('Finger0' + side).getObjectByName('FingerTip');
      const index = tip('index'), thumb = tip('thumb');
      const lowest = fingerSkin(dealer, side, THREE);
      const felt = [sign * 0.17, 0.8395, 0.57], tray = [sign * 0.27, 0.89, 0.13];
      for (const [path, shoe, target] of [
        ['collectWager', [sign * 0.27, 0.8395, 1.37], felt],
        ['sortStack', [sign * 0.17, 0.8445, 0.57], [sign * 0.016, 0.8395, 0.57]],
        ['returnToRack', felt, tray], ['takeFromRack', tray, felt],
        ['pushPayout', [sign * 0.17, 0.8395, 0.544], [sign * 0.17, 0.8395, 0.654]],
      ]) {
        const motion = dealer.play(app, path, { refs: { shoe, target, sortCount: 3 }, ms: 1000 });
        let previous, pulses = 0, opening = false;
        for (let frame = 1; frame <= 100; frame++) {
          tick();
          assert.ok(lowest() >= 0.83, seed + ' ' + side + ' penetrated felt on ' + path + ' frame ' + frame);
          const distance = joint => joint.getWorldPosition(new THREE.Vector3()).distanceTo(dealer.handContactWorld(side));
          if (path === 'collectWager' && frame === 39) {
            assert.ok(Math.abs(distance(index) - 0.026) < 0.007);
            assert.ok(Math.abs(distance(thumb) - 0.026) < 0.009);
          }
          if (path === 'sortStack' && frame >= 46 && frame <= 83) {
            previous ??= thumb.parent.quaternion.clone();
            const open = previous.angleTo(thumb.parent.quaternion) > 0.035;
            if (open && !opening) pulses++;
            opening = open;
          }
          if (path === 'pushPayout' && frame === 31) {
            assert.ok(distance(index) < 0.014, 'index presses behind the payout');
            assert.ok(distance(thumb) > 0.033, 'thumb stays clear on a push');
          }
        }
        await motion;
        if (path === 'sortStack') assert.equal(pulses, 2, 'release two piles, then set down the third');
      }
    }
    dealer.dispose();
  }
});
