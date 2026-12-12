import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { BLIND_PAYS, TRIPS_PAYS, CAT_NAMES } from '../../ultimate-texas-holdem/js/core/engine.js';

function fixture(paytable = true) {
  const labels = [];
  const brush = new Proxy({
    fillText: text => labels.push(String(text)),
    measureText: () => ({ width: 24 }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createLinearGradient: () => ({ addColorStop() {} }),
  }, { get: (o, k) => o[k] || (() => {}) });
  const document = { createElement: () => ({ getContext: () => brush }) };
  const context = vm.createContext({ document, console });
  for (const file of ['vendor/three-0.149.0.min.js', 'src/logic/layouts.js', 'src/engine/assets.js',
    'src/engine/cards.js', 'src/engine/chips3d.js', 'src/floor/tables/uth-table.js']) {
    vm.runInContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), context);
  }
  const { THREE, CASINO: C } = context;
  if (paytable) C.uthPaytable = { BLIND_PAYS, TRIPS_PAYS, CAT_NAMES };
  const table = C.floor.tables.uth({ closed: true });
  table.updateMatrixWorld(true);
  return { THREE, table, layout: C.layouts.uth, labels };
}

test('single-deck stock and discard tray reflect cards in play without extra card meshes', () => {
  const { THREE, table, layout } = fixture(false);
  const { deck, discard } = table.userData;
  assert.ok(deck.isInstancedMesh);
  assert.equal(deck.count, 52);
  assert.deepEqual([...deck.position.toArray()], [...layout.deckPos]);
  assert.deepEqual([...discard.position.toArray()], [...layout.discardPos]);
  const pose = new THREE.Matrix4();
  for (const n of [51, 43, 0, 52]) {
    deck.userData.setCount(n);
    discard.userData.setCount(52 - n);
    assert.equal(deck.count + discard.userData.count, 52);
    assert.equal(deck.visible, !!n);
    if (!n) continue;
    deck.getMatrixAt(n - 1, pose);
    assert.ok(Math.abs(pose.elements[13] - deck.userData.surface) < 1e-6);
  }
});

test('printed training paytables follow the engine, with distinct Play and optional Trips bets', () => {
  const { labels, layout } = fixture();
  assert.deepEqual(Object.keys(layout.spots).sort(), ['ante', 'blind', 'play', 'trips']);
  for (const { label } of Object.values(layout.spots)) assert.ok(labels.includes(label));
  assert.ok(!labels.some(s => /jackpot/i.test(s)));
  for (const pays of [BLIND_PAYS, TRIPS_PAYS]) {
    for (const [id, multiplier] of Object.entries(pays)) {
      const odds = multiplier === 1.5 ? '3 to 2' : multiplier + ' to 1';
      assert.ok(labels.some((s, i) => s === CAT_NAMES[id] && labels[i + 1] === odds), CAT_NAMES[id] + ' ' + odds);
    }
  }
});

test('every hole card, community card and wager rests on printed cloth clear of the dealer equipment', () => {
  const { table, layout: L, THREE } = fixture();
  const felt = table.getObjectByName('uth-felt');
  const { uv, position } = felt.geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    assert.ok(Math.abs(uv.getX(i) - (0.5 + position.getX(i) / 3.2)) < 1e-6);
    assert.ok(Math.abs(uv.getY(i) - (0.5 + position.getY(i) / 1.8)) < 1e-6);
  }
  const { deck, discard } = table.userData;
  const rack = table.getObjectByName('uth-chip-rack');
  const slots = [...L.playerSlots, ...L.dealerSlots, ...L.boardSlots];
  const down = new THREE.Vector3(0, -1, 0);
  const boxes = [];
  function check(x, z, w, h) {
    for (const dx of [-w, w]) {
      for (const dz of [-h, h]) {
        const ray = new THREE.Raycaster(new THREE.Vector3(x + dx, 1.2, z + dz), down);
        assert.ok(ray.intersectObject(felt).length, 'on felt');
        assert.equal(ray.intersectObjects([rack, deck, discard], true).length, 0);
      }
    }
    const box = new THREE.Box2(new THREE.Vector2(x - w, z - h), new THREE.Vector2(x + w, z + h));
    assert.ok(boxes.every(other => !box.intersectsBox(other)));
    boxes.push(box);
  }
  assert.equal(slots.length, 9);
  for (const [x, y, z] of slots) {
    assert.ok(y > L.feltY && y - L.feltY < 0.005);
    check(x, z, 0.07, 0.098);
  }
  for (const { pos: [x, , z], r } of Object.values(L.spots)) check(x, z, r, r);
});
