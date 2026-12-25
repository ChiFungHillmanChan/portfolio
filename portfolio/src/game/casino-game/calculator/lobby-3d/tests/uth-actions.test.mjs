import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function setup(reduced = false) {
  let now = 0;
  const ctx = vm.createContext({ console, performance: { now: () => now }, clearTimeout });
  const load = file => vm.runInContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), ctx, { filename: file });
  for (const file of ['vendor/three-0.149.0.min', 'src/logic/layouts', 'src/logic/ik', 'src/logic/hand-paths',
    'src/engine/tween', 'src/engine/assets', 'src/engine/cards', 'src/engine/chips3d', 'src/engine/table-motion',
    'src/floor/uth-actions']) load(file + '.js');
  const { THREE: T, CASINO: C } = ctx;
  C.assets.canvasTexture = () => new T.Texture();
  const hooks = new Set(), motions = [];
  const app = { scene: new T.Scene(), REDUCED: reduced, roomGen: 1,
    onFrame: fn => hooks.add(fn), offFrame: fn => hooks.delete(fn) };
  const L = C.layouts.uth, table = new T.Group();
  table.position.set(5.2, 0.04, 6.5);
  table.rotation.y = Math.PI;
  app.scene.add(table);
  const deck = C.cards.makePack(52), discard = C.cards.makeDiscardTray(1);
  deck.userData.setCount = n => { deck.count = n; deck.userData.surface = n * 0.00056; };
  deck.userData.setCount(52);
  deck.position.set(...L.deckPos);
  discard.position.set(...L.discardPos);
  table.add(deck, discard);
  table.updateMatrixWorld(true);
  const rig = { stop() {}, async play(_, name, { refs, onProgress, ms } = {}) {
    assert.equal(reduced, false);
    const path = C.handPaths.PATHS[name];
    assert.deepEqual(Array.from(C.handPaths.validatePath(path)), []);
    for (const hand of Object.values(path.hands)) for (const key of hand) {
      if (key.ref) assert.ok(refs[key.ref]?.every(Number.isFinite), key.ref);
    }
    motions.push(name);
    for (let step = 0; step <= 40; step++) {
      const t = step / 40;
      onProgress?.(t);
      rig.check?.(name, t, refs);
      now += (ms || path.dur) / 40;
    }
  } };
  Object.assign(table.userData, { deck, discard, dealerRig: rig });
  const actions = C.uthActions.create(app, table);
  async function run(action, owner = actions) {
    let done = false;
    const pending = owner.perform(action).finally(() => { done = true; });
    for (let i = 0; i < 300 && !done; i++) {
      now += 20;
      for (const hook of hooks) hook(0.02, now / 1000);
      await Promise.resolve();
    }
    assert.ok(done, 'action must settle without a wall clock timer');
    await pending;
  }
  return { T, C, app, table, L, deck, discard, actions, hooks, motions, rig, run, ctx, load };
}

const deal = (zone, index, r = 10) => ({ type: 'deal', zone, index, card: { r, s: 1 } });
const reveal = (zone, index) => ({ type: 'reveal', zone, index });

test('single-deck rehearsal restores 52 cards, splits 26/26 and cuts after the riffle', async () => {
  const { T, deck, discard, rig, table, motions, L, run } = setup();
  deck.userData.setCount(43);
  discard.userData.setCount(9);
  const pose = new T.Matrix4(), point = new T.Vector3();
  const split = new Set();
  rig.check = (name, t) => {
    const stock = table.getObjectByName('uth-shuffle');
    assert.equal(stock.count + deck.count + discard.userData.count, 52);
    let left = 0, right = 0;
    for (let i = 0; i < 52; i++) {
      stock.getMatrixAt(i, pose);
      point.setFromMatrixPosition(pose);
      assert.ok(point.y > L.feltY);
      if (point.x < -0.08) left++;
      if (point.x > 0.08) right++;
    }
    if (left === 26 && right === 26) split.add(name);
  };
  await run({ type: 'shuffle' });
  assert.ok(split.has('squarePack') && split.has('cutShoe'));
  assert.ok(motions.indexOf('cutShoe') > motions.indexOf('squarePack'));
  assert.equal(deck.count, 52);
  assert.equal(discard.userData.count, 0);
  assert.equal(table.children.length, 2);
});

for (const reduced of [true, false]) test('all nine cards stay face down until their own reveal, then move to discard, reduced=' + reduced, async () => {
  const { table, app, L, deck, discard, run, actions, hooks, rig } = setup(reduced);
  const cards = [];
  for (const [zone, count] of [['player', 2], ['dealer', 2], ['board', 5]]) {
    for (let index = 0; index < count; index++) {
      await run(deal(zone, index, 2 + cards.length));
      const mesh = table.getObjectByName('uth-' + zone + '-' + index);
      assert.ok(mesh);
      cards.push({ zone, index, mesh });
      assert.equal(deck.count + cards.length, 52);
      assert.ok(mesh.position.distanceTo(mesh.position.clone().fromArray(L[zone + 'Slots'][index])) < 1e-5);
      assert.ok(Math.cos(mesh.rotation.y) < -0.999);
    }
  }
  const first = cards[0].mesh;
  await run(reveal('player', 0));
  assert.ok(Math.cos(first.rotation.y) > 0.999);
  assert.ok(cards.slice(1).every(({ mesh }) => Math.cos(mesh.rotation.y) < -0.999));
  for (const { mesh, zone, index } of cards.slice(1)) {
    rig.check = (name, t) => {
      if (name.startsWith('uthTurn')) assert.ok(mesh.position.y - Math.abs(Math.sin(mesh.rotation.y)) * 0.07 > L.feltY);
    };
    await run(reveal(zone, index));
    assert.ok(Math.cos(mesh.rotation.y) > 0.999);
  }
  await run({ type: 'collect' });
  assert.equal(deck.count, 43);
  assert.equal(discard.userData.count, 9);
  assert.equal(table.children.length, 2);
  assert.equal(app.scene.children.length, 1);
  actions.dispose();
  assert.equal(deck.count, 52);
  assert.equal(discard.userData.count, 0);
  assert.equal(hooks.size, 0);
});

test('folded hole cards stay hidden even as the board goes into the muck', async () => {
  const { C, table, run, rig } = setup();
  await run(deal('player', 0));
  await run(deal('dealer', 0));
  await run(deal('board', 0));
  await run(reveal('board', 0));
  const player = table.getObjectByName('uth-player-0');
  const dealer = table.getObjectByName('uth-dealer-0');
  const open = table.getObjectByName('uth-board-0');
  const Vector3 = player.position.constructor;
  const up = mesh => new Vector3(0, 0, 1).transformDirection(mesh.matrixWorld).y;
  const height = mesh => mesh.getWorldPosition(new Vector3()).y;
  let covered = 0;
  rig.check = (name, t) => {
    table.updateMatrixWorld(true);
    const packet = table.getObjectByName('discard-packet');
    if (!packet) {
      for (const mesh of [player, dealer]) assert.ok(up(mesh) < -0.999, 'nobody sees a folded card during ' + name);
    } else if (t < C.handPaths.discard.grab) {
      // The packet travels with the board card on top of both folded ones.
      for (const mesh of [player, dealer]) assert.ok(height(mesh) < height(open), 'the open card hides the folded ones');
      covered++;
    }
  };
  await run({ type: 'collect' });
  assert.ok(covered > 3);
});

test('the dealer banks losses, returns pushes and pays a fractional profit alongside the stake', async () => {
  const { table, motions, run, rig, hooks } = setup();
  const value = () => {
    let total = 0;
    table.traverse(part => { if (part.isMesh) total += part.userData.value || 0; });
    return total;
  };
  for (const spot of ['ante', 'blind', 'trips']) await run({ type: 'bet', spot, amount: 25 });
  assert.equal(value(), 75);
  await run({ type: 'settle', spot: 'ante', net: 0 });
  assert.equal(value(), 50);
  assert.equal(motions.length, 0);
  await run({ type: 'settle', spot: 'trips', net: -25 });
  assert.equal(value(), 25);
  assert.ok(motions.includes('stackTransfer'));
  let maximum = 0;
  rig.check = () => { maximum = Math.max(maximum, value()); };
  await run({ type: 'settle', spot: 'blind', net: 37.5 });
  assert.equal(maximum, 62.5);
  assert.equal(value(), 0);
  assert.equal(hooks.size, 0);
});

test('disposal during a shuffle cannot reset its replacement or leave temporary resources behind', async () => {
  const { C, app, deck, table, actions, rig } = setup();
  let finish;
  rig.play = () => new Promise(resolve => { finish = resolve; });
  const pending = actions.perform({ type: 'shuffle' });
  const pack = table.getObjectByName('uth-shuffle');
  let released = 0;
  pack.addEventListener('dispose', () => released++);
  actions.dispose();
  actions.dispose();
  assert.equal(table.children.length, 2);
  assert.equal(released, 1);
  app.REDUCED = true;
  const next = C.uthActions.create(app, table);
  await next.perform(deal('dealer', 0));
  finish();
  await pending;
  assert.equal(deck.count, 51);
  assert.equal(released, 1);
  next.dispose();
});

test('animated dealer reaches each community card and recovers between decisions', async () => {
  const { ctx, load, app, table, T, C, run } = setup();
  Object.assign(ctx, {
    self: ctx, AbortController, setTimeout, TextDecoder, Blob, navigator: { userAgent: 'node-test-harness' },
    URL: { createObjectURL: () => 'blob:stub', revokeObjectURL() {} },
    createImageBitmap: async () => ({ width: 2, height: 2, close() {} }),
    fetch: async url => {
      if (url === 'blob:stub') return { blob: async () => new Blob() };
      const file = url.includes('clips') ? 'dealer-clips' : 'dealer-characters';
      ctx.bytes = readFileSync(new URL('../assets/' + file + '.glb', import.meta.url));
      const buffer = vm.runInContext('new Uint8Array(bytes).buffer', ctx);
      return { ok: true, arrayBuffer: async () => buffer };
    },
  });
  load('vendor/three-addons-0.149.js');
  load('src/engine/rig.js');
  load('src/engine/face.js');
  load('src/engine/character.js');
  load('src/logic/humanize.js');
  C.app = app;
  await C.character.preload('./assets/');
  assert.equal(C.character.ready, 'ready');
  const dealer = C.assets.makeDealer({ seed: 'uth:main' });
  dealer.name = 'uth-dealer';
  dealer.position.z = -0.97;
  table.add(dealer);
  dealer.userData.idle(app);
  const rig = dealer.userData.rig;
  table.userData.dealerRig = rig;
  const actions = C.uthActions.create(app, table);
  const play = rig.play;
  let checks = 0;
  rig.play = (a, name, opts) => {
    if (!name.startsWith('uthTurn')) return play(a, name, opts);
    const { refs, onProgress } = opts;
    const side = table.worldToLocal(new T.Vector3(...refs.target)).x > 0.05 ? 'L' : 'R';
    return play(a, name, { ...opts, onProgress(t) {
      onProgress(t);
      if (t >= 0.28 && t < 0.28 + 20 / opts.ms) {
        checks++;
        // The rear corner on the dealer's side of the card, just lifted.
        const card = table.worldToLocal(new T.Vector3(...refs.shoe));
        card.add(new T.Vector3(side === 'R' ? 0.054 : -0.054, 0.016, -0.089));
        const miss = table.worldToLocal(rig.handContactWorld(side)).distanceTo(card);
        assert.ok(miss < 0.025, 'dealer finger should touch the corner, error ' + miss);
      }
    } });
  };
  for (let i = 0; i < 5; i++) await run(deal('board', i, 2 + i), actions);
  for (let i = 0; i < 5; i++) {
    await run(reveal('board', i), actions);
    if (i === 2 || i === 4) assert.equal(dealer.rotation.x, 0);
  }
  assert.equal(checks, 5);
  actions.dispose();
});
