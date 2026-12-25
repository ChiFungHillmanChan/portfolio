// tests/batch.test.mjs
//
// batch.js bakes whatever stands still into a few meshes. Three promises:
// nothing that ever moves is baked, the baked room is the same room, and a
// dealer's garment bends exactly as the pieces it was made from.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createStage } from '../tools/motion-audit.mjs';
import { GAMES, mount, perform } from '../tools/motion-scenarios.js';

let C, THREE, clock;
before(async () => { ({ C, THREE, clock } = await createStage()); });

const STATIONS = [['blackjack', 'blackjack:std'], ['baccarat', 'baccarat:std'], ['uth', 'uth:main'],
  ['roulette', 'roulette:std'], ['cashier', 'cashier'], ['bar', 'bartender']];

function setUp(game, seed) {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(42, 1.6, 0.05, 40);
  camera.position.set(0, 1.6, 2.4);
  const { app, hooks } = C.motionAudit.makeApp(scene, { camera });
  C.app = app;
  return { scene, app, hooks, set: mount(C, app, game, seed) };
}
const place = (node, top) => {
  const path = [];
  for (let up = node; up && up !== top; up = up.parent) path.unshift(up.name || up.type);
  return path.join(' > ');
};
const live = (node) => {
  for (let up = node; up; up = up.parent) if (up.userData.live || up.userData.rig) return true;
  return false;
};

for (const [game, seed] of STATIONS) {
  test(`${game}: every part that moves is marked live`, { concurrency: false }, async () => {
    const { scene, app, hooks, set } = setUp(game, seed);
    const parts = [];
    scene.traverse((node) => {
      if (node === scene || live(node)) return;
      node.updateMatrix();
      parts.push({ node, matrix: node.matrix.clone(), visible: node.visible, parent: node.parent, geometry: node.geometry,
        material: node.material, colour: node.material?.color?.getHex(), rows: node.instanceMatrix?.version, count: node.count });
    });
    assert.ok(parts.length > 20);
    const moved = new Set();
    const look = () => {
      for (const part of parts) {
        const { node } = part;
        // Hidden and see-through parts are never baked.
        if (!part.visible || moved.has(node)) continue;
        node.updateMatrix();
        if (node.parent !== part.parent || !node.matrix.equals(part.matrix) || node.visible !== part.visible
          || node.geometry !== part.geometry || node.material !== part.material || node.material?.color?.getHex() !== part.colour
          || node.instanceMatrix?.version !== part.rows || node.count !== part.count) moved.add(node);
      }
    };
    for (const part of GAMES[game]) {
      let done = false, failure = null;
      perform(C, app, game, part, set).then(() => { done = true; }, (error) => { failure = error; done = true; });
      for (let frame = 0; !done && frame < 60 * 90; frame++) { await clock.step(1000 / 30, hooks); look(); }
      assert.ok(done, `${part} did not finish`);
      assert.equal(failure, null);
    }
    assert.deepEqual([...moved].map(node => place(node, scene)), []);
  });
}

// Every triangle as it is drawn: where it is, which way it faces and what
// it is painted with. Sorted, because baking changes the order.
function triangles(root, withLook) {
  const list = [], v = new THREE.Vector3(), n = new THREE.Vector3(), instance = new THREE.Matrix4();
  root.updateMatrixWorld(true);
  const visit = (node) => {
    if (!node.visible || (node !== root && (node.userData.rig || (node.userData.live && node.userData.live !== 'rigid')))) return;
    node.children.forEach(visit);
    if (!node.isMesh || !node.geometry.attributes.normal) return;
    const { geometry } = node, { position, color, finish } = geometry.attributes;
    const groups = Array.isArray(node.material) ? geometry.groups : [{ start: 0, count: geometry.index?.count ?? position.count, materialIndex: 0 }];
    for (let i = 0; i < (node.isInstancedMesh ? node.count : 1); i++) {
      const matrix = node.matrixWorld.clone();
      if (node.isInstancedMesh) { node.getMatrixAt(i, instance); matrix.multiply(instance); }
      const turn = new THREE.Matrix3().getNormalMatrix(matrix);
      for (const { start, count, materialIndex } of groups) {
        const material = [].concat(node.material)[materialIndex];
        if (!C.batch.lookOf(material) && material.name !== 'paint' && !material.vertexColors) continue;
        for (let k = start; k < start + count; k += 3) {
          const corners = [0, 1, 2].map((o) => {
            const at = geometry.index ? geometry.index.getX(k + o) : k + o;
            v.fromBufferAttribute(position, at).applyMatrix4(matrix);
            n.fromBufferAttribute(geometry.attributes.normal, at).applyNormalMatrix(turn);
            const paint = color ? [color.getX(at), color.getY(at), color.getZ(at)] : material.color.toArray();
            const gloss = finish ? [finish.getX(at), finish.getY(at)] : [material.roughness ?? 0, material.metalness ?? 0];
            return [...v.toArray(), ...n.toArray(), ...(withLook ? [...paint, ...gloss] : [])];
          });
          // Start from the same corner whatever order the row was in.
          list.push(corners);
        }
      }
    }
  };
  visit(root);
  return list;
}
const sum = (list) => list.reduce((all, corners) => {
  // Order-free: volume swept from the origin, area, and each quantity
  // weighted by a corner's place.
  const [a, b, c] = corners;
  const cross = [b[1] * c[2] - b[2] * c[1], b[2] * c[0] - b[0] * c[2], b[0] * c[1] - b[1] * c[0]];
  all[0] += a[0] * cross[0] + a[1] * cross[1] + a[2] * cross[2];
  for (const corner of corners) {
    for (let i = 0; i < corner.length; i++) {
      all[1 + i] += corner[i];
      all[20 + i] += corner[i] * (corner[0] * 3.1 + corner[1] * 1.7 + corner[2] * 2.3);
    }
  }
  return all;
}, new Array(40).fill(0));

for (const [game, seed] of STATIONS) {
  test(`${game}: the baked station is the same station`, { concurrency: false }, () => {
    const { set: { root } } = setUp(game, seed);
    const before = triangles(root, true), meshes = [];
    root.traverse((node) => { if (node.isMesh && !live(node)) meshes.push(node); });
    const { taken, baked } = C.batch.still(root);
    assert.ok(taken > 8 && baked.length < taken, `${taken} parts became ${baked.length}`);
    const after = triangles(root, true);
    assert.equal(after.length, before.length);
    const a = sum(before), b = sum(after);
    for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-3 * Math.max(1, Math.abs(a[i])), `measure ${i}: ${a[i]} became ${b[i]}`);
    // What is live still answers, and is where it was.
    root.traverse((node) => {
      if (node.userData.live && node.parent === root) assert.equal(node.matrixAutoUpdate, true, place(node, root));
    });
  });
}

test('live parts hold their place when the part that carried them is baked', () => {
  const root = new THREE.Group(), material = new THREE.MeshStandardMaterial();
  const base = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material), lid = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
  root.position.set(4, 0, 1); base.position.set(1, 2, 3); base.rotation.y = 0.7; lid.position.y = 1; lid.userData.live = true;
  base.add(lid); root.add(base);
  root.updateMatrixWorld(true);
  const was = lid.matrixWorld.clone();
  assert.equal(C.batch.still(root).taken, 1);
  assert.equal(base.parent, null);
  root.updateMatrixWorld(true);
  lid.matrixWorld.elements.forEach((value, i) => assert.ok(Math.abs(value - was.elements[i]) < 1e-9));
  lid.position.y = 2;
  root.updateMatrixWorld(true);
  assert.ok(Math.abs(new THREE.Vector3().setFromMatrixPosition(lid.matrixWorld).y - 4) < 1e-9);
});

test('leaves alone what cannot be baked', () => {
  const root = new THREE.Group(), box = new THREE.BoxGeometry(1, 1, 1);
  const add = (material, change = () => {}) => { const mesh = new THREE.Mesh(box, material); change(mesh); root.add(mesh); return mesh; };
  const kept = [
    add(new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.4 })),
    add(new THREE.MeshStandardMaterial(), mesh => { mesh.visible = false; }),
    add(new THREE.MeshStandardMaterial(), mesh => { mesh.renderOrder = 3; }),
    add(new THREE.MeshPhysicalMaterial()),
    add(new THREE.MeshStandardMaterial({ polygonOffset: true })),
  ];
  const gone = add(new THREE.MeshStandardMaterial());
  C.batch.still(root);
  kept.forEach((mesh, i) => assert.equal(mesh.parent, root, `part ${i}`));
  assert.equal(gone.parent, null);
});

test('a mirrored part keeps its outside outside', () => {
  const root = new THREE.Group(), mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
  mesh.scale.x = -1; root.add(mesh);
  const { baked: [box] } = C.batch.still(root), { index, attributes: { position, normal } } = box.geometry;
  const [a, b, c, n] = [0, 1, 2, 3].map(() => new THREE.Vector3());
  for (let i = 0; i < index.count; i += 3) {
    a.fromBufferAttribute(position, index.getX(i)); b.fromBufferAttribute(position, index.getX(i + 1)); c.fromBufferAttribute(position, index.getX(i + 2));
    n.fromBufferAttribute(normal, index.getX(i));
    assert.ok(b.sub(a).cross(c.sub(a)).dot(n) > 0);
  }
});

test('a garment bends as the clothes it was made from', async () => {
  const seeds = ['blackjack:std', 'baccarat:micro', 'roulette:high', 'uth:main', 'cashier', 'reception', 'bartender-professional-v3', 'blackjack:high'];
  const p = new THREE.Vector3(), q = new THREE.Vector3();
  // The world position and colour of every corner of the clothes.
  const cloth = (group) => {
    const list = [];
    group.updateMatrixWorld(true);
    group.traverse((node) => {
      if (!node.isMesh || !node.visible || node.morphTargetInfluences?.length || Array.isArray(node.material)) return;
      const garment = node.name === 'Garment';
      if (!garment && !C.batch.lookOf(node.material)?.startsWith('paint')) return;
      const { position, color, finish } = node.geometry.attributes;
      if (node.isSkinnedMesh) node.skeleton.update();
      for (let i = 0; i < position.count; i++) {
        p.fromBufferAttribute(position, i);
        if (node.isSkinnedMesh) node.boneTransform(i, p);
        p.applyMatrix4(node.matrixWorld);
        list.push([p.x, p.y, p.z, ...(garment ? [color.getX(i), color.getY(i), color.getZ(i), finish.getX(i), finish.getY(i)]
          : [...node.material.color.toArray(), node.material.roughness, node.material.metalness])]);
      }
    });
    return list;
  };
  let checked = 0;
  for (const seed of seeds) {
    const pair = [false, true].map((garments) => {
      C.batch.garments = garments;
      const scene = new THREE.Scene(), { app } = C.motionAudit.makeApp(scene);
      C.app = app;
      const dealer = C.assets.makeDealer(seed.startsWith('bartender') ? { suit: '#182529', shirt: '#efeadf', seed } : { seed });
      scene.add(dealer);
      return dealer;
    });
    C.batch.garments = false;
    let garment = null, loose = 0;
    pair[1].traverse((node) => { if (node.name === 'Garment') garment = node; });
    pair[1].traverse((node) => { if (/^(ShirtCuff|JacketTrim|ShirtTrim|BowTie)/.test(node.name) && node.isMesh) loose++; });
    assert.ok(garment, seed + ' has no garment');
    assert.equal(loose, 0, seed + ' still wears loose pieces');
    // The same odd pose for both: every bone turned a little.
    for (const turn of [0, 0.23, -0.31]) {
      for (const dealer of pair) {
        let i = 0;
        dealer.traverse((node) => { if (node.isBone) { node.rotation.x += turn * Math.sin(++i); node.rotation.z += turn * Math.cos(i * 1.7); } });
        dealer.traverse((node) => { if (node.isSkinnedMesh) node.skeleton.posed = true; });
      }
      const [was, is] = pair.map(cloth);
      assert.equal(is.length, was.length, seed);
      let worst = 0;
      was.forEach((corner, i) => {
        worst = Math.max(worst, p.set(...corner).distanceTo(q.set(...is[i])));
        for (let k = 3; k < 8; k++) assert.ok(Math.abs(corner[k] - is[i][k]) < 1e-6, `${seed} corner ${i} colour`);
      });
      assert.ok(worst < 2e-5, `${seed} is ${worst} m off`);
      checked++;
    }
  }
  assert.equal(checked, seeds.length * 3);
});
