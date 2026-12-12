import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { blackjackHit, planPlayerCard, planDealerCard } from '../blackjack-live.js';

const root = new URL('../', import.meta.url);
const context = vm.createContext({ console });
const load = (path) => vm.runInContext(readFileSync(new URL(path, root), 'utf8'), context, { filename: path });
load('vendor/three-0.149.0.min.js');
load('src/logic/layouts.js');
load('src/engine/assets.js');
// The real Three meshes are under test. Canvas rendering and room dressing
// are unrelated to their bounds, so only those external services are stubbed.
vm.runInContext(`
  CASINO.assets = {
    ...CASINO.assets,
    canvasTexture: () => new THREE.Texture(),
    goldMaterial: () => new THREE.MeshStandardMaterial({ color: '#b78b35' }),
  };
`, context);
load('src/engine/cards.js');
load('src/engine/chips3d.js');
load('src/floor/tables/blackjack-table.js');

test('blackjack skirt and felt occupy the same player-facing half-disc', () => {
  const bounds = vm.runInContext(`(() => {
    const table = CASINO.floor.tables.blackjack();
    const skirt = table.children.find((part) => part.geometry?.type === 'CylinderGeometry');
    const felt = table.children.find((part) => part.geometry?.type === 'CircleGeometry');
    return [skirt, felt].map((part) => {
      const box = new THREE.Box3().setFromObject(part);
      return { min: box.min.toArray(), max: box.max.toArray() };
    });
  })()`, context);
  for (const [i, box] of bounds.entries()) {
    assert.ok(box.min[2] >= -1e-6, `${i ? 'felt' : 'skirt'} does not extend behind the dealer edge`);
    assert.ok(box.max[2] > 1.59, 'extends toward the player arc');
    assert.ok(box.min[0] < -1.59 && box.max[0] > 1.59, 'full left/right table width');
  }
});

test('blackjack ink is the sole playing surface and the rail clears the six chip paths', () => {
  const check = vm.runInContext(`(() => {
    const table = CASINO.floor.tables.blackjack();
    const bj = table.userData.bj, radius = 1.6;
    table.updateMatrixWorld(true);
    const down = new THREE.Vector3(0, -1, 0);
    const apron = table.children.find((part) => part.geometry?.type === 'CylinderGeometry');
    const felt = table.getObjectByName('blackjack-felt');
    const rail = table.getObjectByName('blackjack-arm-rail');
    const uv = felt.geometry.attributes.uv, p = felt.geometry.attributes.position;
    for (let i = 0; i < uv.count; i++) {
      if (Math.abs(uv.getX(i) - (0.5 + p.getX(i) / (2 * radius))) > 1e-6 ||
          Math.abs(uv.getY(i) - (1 + p.getY(i) / radius)) > 1e-6) return 'incorrect print scale';
    }
    for (const seat of bj.freeSeats) {
      const [x, , z] = bj.spotLocal(seat, 'main');
      const ray = new THREE.Raycaster(new THREE.Vector3(x, 1, z), down);
      if (ray.intersectObject(apron).length || !ray.intersectObject(felt).length) return 'overlapping felt';
      const [rx, rz] = bj.seatPoint(bj.seatAngle(seat), radius);
      ray.set(new THREE.Vector3(rx, 1, rz), down);
      const crown = ray.intersectObject(rail)[0].point.y - bj.feltY;
      if (!(crown > 0.02 && crown < 0.035)) return 'rail height';
    }
    return 'ok';
  })()`, context);
  assert.equal(check, 'ok');
});

test('long hands and pairs at every seat clear the tray, shoe and adjacent split hands', () => {
  const { CASINO: C, THREE: T } = context;
  const table = C.floor.tables.blackjack();
  const { bj, shoe, discard } = table.userData;
  table.updateMatrixWorld(true);
  const down = new T.Vector3(0, -1, 0);
  const { CARD_W, CARD_H } = C.layouts;
  function checkCorners({ pos: [x, , z], spin }, seat, side) {
    for (const w of [-CARD_W / 2, CARD_W / 2]) for (const h of [-CARD_H / 2, CARD_H / 2]) {
      const point = new T.Vector3(x + w * Math.cos(spin) + h * Math.sin(spin), bj.feltY + 1,
        z - w * Math.sin(spin) + h * Math.cos(spin));
      const hit = new T.Raycaster(point, down).intersectObjects([shoe, discard], true)[0];
      assert.ok(!hit, `card corner under ${hit?.object.name} at ${point.x}, ${point.z}`);
      if (!seat) continue;
      const delta = Math.atan2(point.z, point.x) - seat.angle;
      assert.ok(Math.abs(delta) < seat.angleStep * Math.PI / 360, 'card crosses a seat boundary');
      if (side) assert.equal(Math.sign(delta), side, 'split hands overlap');
    }
  }
  for (const i of bj.freeSeats) {
    const seat = { ...bj.seat, angle: bj.seatAngle(i), feltY: bj.feltY };
    for (let card = 0; card < 10; card++) {
      checkCorners(planPlayerCard(seat, { card, count: 10 }), seat);
      for (const hand of [0, 1]) {
        checkCorners(planPlayerCard(seat, { card, count: 10, hands: 2, hand }), seat, hand ? -1 : 1);
      }
    }
    checkCorners(planPlayerCard(seat, { card: 2, sideways: true }), seat);
  }
  for (let i = 0; i < 13; i++) checkCorners(planDealerCard(bj, i));
});

test('blackjack clicks register inside the three circles at the selected seat only', () => {
  const bj = vm.runInContext('CASINO.floor.tables.blackjack().userData.bj', context);
  for (const seat of bj.freeSeats) {
    for (const id of ['main', 'perfectPair', 'twentyOnePlus3']) {
      const [x, , z] = bj.spotLocal(seat, id);
      const radius = id === 'main' ? bj.seat.mainRadius : bj.seat.sideRadius;
      assert.equal(blackjackHit(bj, seat, x, z), id);
      assert.equal(blackjackHit(bj, seat, x + radius - 0.001, z), id);
      assert.equal(blackjackHit(bj, seat, x + radius + 0.001, z), null);
      assert.equal(blackjackHit(bj, (seat + 1) % bj.seat.count, x, z), null);
    }
  }
});

test('upholstered seats clear the apron and neighbouring blackjack table', () => {
  const { count, height, gap } = vm.runInContext(`(() => {
    const table = CASINO.floor.tables.blackjack();
    const seats = table.getObjectByName('blackjack-stools');
    const cushions = seats.children[0];
    const bounds = index => {
      const matrix = new THREE.Matrix4();
      cushions.getMatrixAt(index, matrix);
      return new THREE.Box3().setFromBufferAttribute(cushions.geometry.attributes.position).applyMatrix4(matrix);
    };
    const left = bounds(0), right = bounds(cushions.count - 1);
    return { count: cushions.count, height: left.max.y, gap: 3.9 + left.min.x - right.max.x };
  })()`, context);
  assert.equal(count, 6);
  assert.ok(Math.abs(height - 0.52) < 1e-6);
  assert.ok(gap > 0.03, 'adjacent end seats have separate cushions');
});

test('a rotated table can be picked through all six instanced cushions', () => {
  const table = context.CASINO.floor.tables.blackjack();
  const T = context.THREE;
  const seats = table.getObjectByName('blackjack-stools');
  assert.deepEqual(Array.from(seats.children, part => part.count), [6, 24, 6, 6]);
  table.rotation.y = 0.72;
  table.position.set(13, 0, -7);
  table.updateMatrixWorld(true);
  const cushions = seats.children[0], matrix = new T.Matrix4();
  for (let i = 0; i < cushions.count; i++) {
    cushions.getMatrixAt(i, matrix);
    const center = new T.Vector3().setFromMatrixPosition(matrix).applyMatrix4(cushions.matrixWorld);
    center.y = 1;
    const ray = new T.Raycaster(center, new T.Vector3(0, -1, 0));
    const hit = ray.intersectObject(table, true).find(item => item.object === cushions);
    assert.equal(hit.instanceId, i);
    assert.ok(Math.abs(hit.point.y - 0.52) < 1e-6);
  }
});

test('static rows apply each uniform scale to local offsets before translating the group', () => {
  const { THREE: T, CASINO: C } = context;
  const box = new T.Mesh(new T.BoxGeometry());
  box.position.set(0.5, 0.7, 0.1);
  const [batch] = C.assets.makeRow([box], [[2, 1, -1, 0.6], [-4, 3, 0]]).children;
  const matrix = new T.Matrix4();
  batch.getMatrixAt(0, matrix);
  assert.ok(new T.Vector3().setFromMatrixPosition(matrix).distanceTo(new T.Vector3(2.3, 1.42, -0.94)) < 1e-6);
  batch.getMatrixAt(1, matrix);
  assert.ok(new T.Vector3().setFromMatrixPosition(matrix).distanceTo(new T.Vector3(-3.5, 3.7, 0.1)) < 1e-6);
});

test('shared floor prints retain independent finishes, highlights and rack placements', () => {
  const { assets: A, chips } = context.CASINO;
  const dark = A.woodMaterial('#241408'), other = A.woodMaterial('#241408');
  dark.roughness = 0.25;
  assert.equal(other.map, dark.map);
  assert.notEqual(other.roughness, dark.roughness);
  assert.notEqual(other.map, A.woodMaterial('#4b281c').map);
  const pad = A.makeGlowPad(2, 1, '#00ff00'), neighbour = A.makeGlowPad(2, 1, '#00ff00');
  pad.userData.setBright(true);
  assert.equal(neighbour.material.map, pad.material.map);
  assert.notEqual(neighbour.material.opacity, pad.material.opacity);

  const bank = () => A.makeDealerRack([25, 100, 100, 500, 500, 1000, 1000, 5000], 0.19);
  const first = bank(), second = bank();
  const firstRoll = rack => rack.children.find(o => o.userData.value === 25);
  assert.equal(firstRoll(first).material[0].map, firstRoll(second).material[0].map);
  assert.notEqual(firstRoll(first).material[0].map, chips.makeChip(25).material[0].map);
  assert.equal(first.children.find(o => o.isInstancedMesh).count, 9);
  firstRoll(first).position.set(0, 0, 0);
  assert.notEqual(firstRoll(second).position.x, 0);
});

function blackjackRack() {
  const table = context.CASINO.floor.tables.blackjack();
  const bank = table.getObjectByName('blackjack-chip-rack');
  const rolls = new Map();
  bank.traverse(mesh => {
    if (Object.hasOwn(mesh.userData, 'value')) rolls.set(mesh.userData.value, mesh);
  });
  return { bank, rolls, api: table.userData.chipRack };
}

test('blackjack uses the exposed end of each matching roll for wagers, wins and counted plaques', () => {
  const { bank, rolls, api } = blackjackRack();
  const { CHIP_H } = context.CASINO.chips;
  assert.deepEqual([...rolls.keys()], [25, 50, 100, 500, 1000, 5000, null]);
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a + ' differs from ' + b);
  for (const [key, roll] of rolls) {
    const value = key ?? 73125;
    const box = () => new context.THREE.Box3().setFromObject(roll);
    const count = key ? 4 : 1;
    const original = roll.userData.count;
    const thickness = roll.geometry.parameters.height;
    const [x, y, z] = api.locate(value, count, true).point;
    close(roll.rotation.x, Math.PI / 2);
    close(x, bank.position.x + roll.position.x);
    close(y, bank.position.y + roll.position.y);
    bank.updateMatrixWorld(true);
    const before = box();
    close(before.min.y, bank.position.y + 0.02);
    close(before.max.z, z + (count - 1) * CHIP_H + thickness / 2);
    api.move(value, count, true);
    assert.equal(roll.userData.count, original - count);
    close(box().max.z, before.max.z - count * CHIP_H);
    close(box().min.z, before.min.z);
    const deposit = api.locate(value, count, false).point;
    assert.deepEqual([...deposit], [x, y, z]);
    api.move(value, count, false);
    close(box().max.z, before.max.z);
    assert.equal(roll.userData.count, original);
  }
});

test('a blackjack roll can empty, refill and accept more losses without affecting a neighbouring table', () => {
  const { bank, rolls, api } = blackjackRack();
  const { CHIP_H } = context.CASINO.chips;
  const other = blackjackRack().rolls.get(500);
  const roll = rolls.get(500), start = other.userData.count;
  const print = other.material[0].map.repeat.y;
  const move = (count, paying) => {
    const z = api.locate(500, count, paying).point[2];
    const before = roll.userData.count;
    assert.ok(z - CHIP_H / 2 >= bank.position.z - api.capacity * CHIP_H / 2 - 1e-8);
    assert.ok(z + (count - 0.5) * CHIP_H <= bank.position.z + api.capacity * CHIP_H / 2 + 1e-8);
    api.move(500, count, paying);
    assert.equal(roll.userData.count, before + (paying ? -count : count));
    assert.ok(roll.userData.count >= 0 && roll.userData.count <= api.capacity);
    assert.equal(roll.material[0].map.repeat.y, roll.userData.count / api.capacity);
    assert.equal(other.userData.count, start);
    assert.equal(other.material[0].map.repeat.y, print);
  };
  move(start, true);
  assert.equal(roll.visible, false);
  assert.ok(!roll.userData.closeDetail && roll.parent.userData.closeDetail);
  move(5, true);
  assert.ok(roll.visible);
  move(api.capacity - roll.userData.count, false);
  assert.equal(roll.userData.count, api.capacity);
  for (let i = 0; i < 8; i++) move(20, false);
  for (let i = 0; i < 8; i++) move(20, true);
});

test('shoe mouth mesh transform exactly matches each table card draw origin', () => {
  const measurements = vm.runInContext(`(() => [CASINO.layouts.blackjack, CASINO.layouts.baccarat].map((layout) => {
    const shoe = CASINO.cards.makeShoe();
    shoe.position.set(...layout.shoePos); shoe.rotation.y = layout.shoeYaw;
    const mouth = shoe.localToWorld(new THREE.Vector3(...shoe.userData.mouthLocal));
    const bounds = new THREE.Box3().setFromObject(shoe);
    return { distance: mouth.distanceTo(new THREE.Vector3(...layout.shoeMouth)),
      bottom: bounds.min.y, feltY: layout.feltY };
  }))()`, context);
  for (const measurement of measurements) {
    assert.ok(measurement.distance < 1e-9, 'card starts in the modeled dispensing mouth');
    assert.ok(measurement.bottom >= measurement.feltY - 1e-6, 'shoe sits on top of the felt');
  }
});

test('blackjack apron leaves leg space below the rail and supports stay inside the player arc', () => {
  const bounds = vm.runInContext(`(() => {
    const table = CASINO.floor.tables.blackjack();
    return table.children.filter((part) => part.geometry).slice(0, 2).map((part) => {
      const box = new THREE.Box3().setFromObject(part);
      return { bottom: box.min.y, top: box.max.y };
    });
  })()`, context);
  for (const part of bounds) {
    assert.ok(part.bottom >= 0.64, 'table apron cannot fill the player/dealer knee space');
    assert.ok(Math.abs(part.top - 0.83) < 1e-5, 'apron still supports the felt');
  }
  const supports = vm.runInContext(`(() => {
    const table = CASINO.floor.tables.blackjack();
    return table.children.filter((part) => part.name === 'blackjack-pedestal-foot').map((part) => {
      const box = new THREE.Box3().setFromObject(part);
      return { farX: Math.max(Math.abs(box.min.x), Math.abs(box.max.x)), farZ: box.max.z };
    });
  })()`, context);
  assert.equal(supports.length, 2, 'the apron rests on two floor supports');
  for (const support of supports) assert.ok(Math.hypot(support.farX, support.farZ) < 1.3,
    'pedestals remain away from seated players at the 1.6m rail');
});
