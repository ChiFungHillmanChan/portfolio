import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function setup(mobile = false) {
  const ctx = vm.createContext({ console });
  const load = file => vm.runInContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), ctx);
  load('vendor/three-0.149.0.min.js');
  const { THREE } = ctx;
  const textures = new Set();
  const C = ctx.CASINO = { app: { IS_MOBILE: mobile }, assets: {
    canvasTexture() {
      const texture = new THREE.Texture();
      textures.add(texture);
      texture.addEventListener('dispose', () => textures.delete(texture));
      return texture;
    },
  } };
  load('src/logic/layouts.js');
  load('src/engine/cards.js');
  load('src/engine/chips3d.js');
  return { C, THREE, textures };
}

for (const mobile of [false, true]) {
  test('bounded face cache protects duplicate cards and isolates bends on ' + (mobile ? 'touch' : 'desktop'), () => {
    const { C, textures } = setup(mobile);
    const draw = () => C.cards.makeCard({ r: 14, s: 3 }, 'red');
    const first = draw(), second = draw();
    const print = first.children[0].material.map;
    assert.equal(textures.size, 2, 'one shared face and back');
    assert.equal(second.children[0].material.map, print);
    assert.notEqual(first.children[0].geometry, second.children[0].geometry);
    first.children[0].geometry.attributes.position.setZ(0, 0.03);
    assert.equal(second.children[0].geometry.attributes.position.getZ(0), 0);
    C.cards.disposeProp(first);
    const cycle = () => {
      for (let i = 0; i < 51; i++) {
        C.cards.disposeProp(C.cards.makeCard({ r: 2 + i % 13, s: Math.floor(i / 13) }, 'red'));
      }
    };
    cycle();
    assert.ok(textures.has(print), 'the other copy is still on the felt');
    assert.equal(textures.size, 1 + (mobile ? 6 : 12));
    C.cards.disposeProp(second);
    cycle();
    assert.ok(!textures.has(print), 'an idle face can be evicted after its last release');
    assert.equal(textures.size, 1 + (mobile ? 6 : 12));
  });
}

test('retiring an animated table frees its dealer bone textures once, preserving the next table', () => {
  const { C, THREE } = setup();
  const dealer = () => {
    const group = new THREE.Group(), skeleton = new THREE.Skeleton();
    skeleton.boneTexture = new THREE.Texture();
    for (let i = 0; i < 2; i++) {
      const mesh = new THREE.SkinnedMesh();
      mesh.skeleton = skeleton;
      group.add(mesh);
    }
    return { group, skeleton };
  };
  const old = dealer(), next = dealer();
  let releases = 0;
  old.skeleton.boneTexture.addEventListener('dispose', () => releases++);
  C.cards.disposeProp(old.group);
  assert.equal(releases, 1);
  assert.equal(old.skeleton.boneTexture, null);
  assert.ok(next.skeleton.boneTexture);
});

test('all stock shares the red back and two draw groups while retaining independent counts', () => {
  const { C, THREE, textures } = setup();
  const shoe = C.cards.makeShoe(6), tray = C.cards.makeDiscardTray(6);
  const stock = shoe.getObjectByName('shoe-stock'), used = tray.getObjectByName('discard-stock');
  const packet = C.cards.makePack(312);
  const card = C.cards.makeCard({ r: 9, s: 0 }, 'red');
  assert.equal(stock.geometry, used.geometry);
  assert.equal(stock.geometry, packet.geometry);
  assert.equal(card.children[1].material.map, stock.material[1].map);
  assert.equal(stock.geometry.groups.length, 2);
  assert.equal(stock.frustumCulled && used.frustumCulled, true);
  assert.equal(packet.frustumCulled, false);
  assert.equal(used.visible, false);
  tray.userData.setCount(312);
  assert.equal(used.visible, true);
  const { geometry } = stock;
  const matrix = new THREE.Matrix4(), point = new THREE.Vector3();
  for (const pack of [stock, used]) {
    for (const i of [0, 311]) {
      pack.getMatrixAt(i, matrix);
      for (let j = 0; j < geometry.attributes.position.count; j++) {
        point.fromBufferAttribute(geometry.attributes.position, j).applyMatrix4(matrix);
        assert.ok(geometry.boundingSphere.containsPoint(point), 'the outermost card stays in the batch bound');
      }
    }
  }
  for (const group of geometry.groups) {
    for (let i = group.start; i < group.start + group.count; i++) {
      const y = geometry.attributes.normal.getY(geometry.index.getX(i));
      assert.equal(Math.abs(y), group.materialIndex, 'only the broad faces use the red print');
    }
  }
  shoe.userData.takeCard();
  assert.equal(stock.count, 311);
  assert.equal(used.count, 312);
  let buffers = 0, shared = 0;
  packet.addEventListener('dispose', () => buffers++);
  packet.geometry.addEventListener('dispose', () => shared++);
  C.cards.disposeProp(packet);
  C.cards.disposeProp(tray);
  C.cards.disposeProp(card);
  assert.equal(buffers, 1);
  assert.equal(shared, 0);
  assert.ok(textures.has(stock.material[1].map));
});

test('chip prints are bounded by denomination and counted plaques are released individually', () => {
  const { C, THREE, textures } = setup();
  const stack = C.chips.makeChipStack(500, 12);
  const chip = C.chips.makeChip(500);
  assert.equal(textures.size, 2);
  assert.equal(chip.geometry.groups.length, 2);
  assert.equal(chip.geometry, stack.children[0].geometry);
  assert.notEqual(chip.material, stack.children[0].material);
  assert.equal(chip.material[1], stack.children[0].material[1]);
  let shared = 0;
  chip.geometry.addEventListener('dispose', () => shared++);
  chip.material[0].addEventListener('dispose', () => shared++);
  C.chips.disposeChip(chip);
  const table = new THREE.Group();
  table.add(stack, C.chips.makeChip(500), C.chips.makeChip(511.14));
  assert.equal(textures.size, 4);
  C.cards.disposeProp(table);
  assert.equal(shared, 0);
  assert.equal(textures.size, 2);
  for (let i = 1; i <= 100; i++) {
    const plaque = C.chips.makeChip(501 + i);
    C.chips.disposeChip(plaque);
  }
  assert.equal(textures.size, 2);
});
