import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { mapFor, PASSAGE, walkDuration } from '../../../portfolio/public/games/cluedo/map.js';
import {
  GATE,
  sets,
  tiles,
  place,
  hatch,
  distance,
  links,
  thresholds,
  risers,
  tread,
  floorHeight,
} from '../../../portfolio/public/games/cluedo/studio-layout.js';
import { planWalk, stridePose, station } from '../../../portfolio/public/games/cluedo/studio-motion.js';
import { makeCast } from '../../../portfolio/public/games/cluedo/studio-actors.js';
import { makeSets } from '../../../portfolio/public/games/cluedo/studio-sets.js';

const T = createRequire(import.meta.url)('../../../portfolio/public/games/cluedo/vendor/three-0.149.0.min.js');
const map = mapFor('studio');
const move = (from, to) => ({
  player: 0,
  from,
  to,
  path: map.routeTo(from, to),
  passage: PASSAGE[from] === to,
});

test('walks use the actual door in both directions and end fully inside the room', () => {
  let count = 0;
  for (const [id, room] of sets.entries()) {
    for (const gate of room.gates) {
      count++;
      for (const [from, to] of [
        [id, gate.stop],
        [gate.stop, id],
      ]) {
        const plan = planWalk(move(from, to));
        const path = plan.legs[0];
        const inSet = p => p.x > room.left && p.x < room.right && p.z > room.rear && p.z < room.front;
        assert.equal(inSet(path[0]), from === id);
        assert.equal(inSet(path.at(-1)), to === id);
        assert.ok(path.some(p => distance(p, gate) < 0.00001));
        const progress = new Set();
        for (let frame = 0; frame <= plan.duration; frame += 1000 / 60) {
          const { pose } = plan.sample(frame);
          progress.add(pose.step);
          for (const p of [pose, ...pose.feet]) {
            const wall = gate.front ? p.z - gate.z : p.x - gate.x;
            const across = gate.front ? p.x - gate.x : p.z - gate.z;
            if (Math.abs(wall) < 9) assert.ok(Math.abs(across) < GATE / 2 - 6, 'missed the doorway of set ' + id);
          }
        }
        assert.deepEqual([...progress], [0, 1]);
        assert.ok(distance(plan.sample(plan.duration).pose, place(to)) < 1e-8);
      }
    }
  }
  assert.equal(count, 21);
});

test('both flights and the cabaret stair have the same height underfoot in reverse', () => {
  const stairs = [...links, ...thresholds].filter(({ a, b }) => risers(a, b));
  assert.ok(stairs.length > 8);
  for (const { a, b } of stairs) {
    const n = risers(a, b);
    for (let i = 0; i <= n; i++) {
      const f = tread(a, b, i);
      assert.equal(floorHeight(a, b, f), floorHeight(b, a, 1 - f));
      assert.equal(floorHeight(a, b, f), a.h + (i * (b.h - a.h)) / n);
    }
  }
});

test('the detective takes the open front aisle and joins five other players without stacking', () => {
  for (const [pos, room] of sets.entries()) {
    const players = Array.from({ length: 6 }, (_, id) => ({ pos, id, bot: id === 0 }));
    const row = players.map(p => station(p.id, players));
    assert.equal(new Set(row.map(p => p.x)).size, 6);
    for (const gate of room.gates) {
      for (const player of players) {
        const action = { ...move(gate.stop, pos), player: player.id };
        const before = players.map(p => (p === player ? { ...p, pos: gate.stop } : p));
        const plan = planWalk(action, players, before);
        assert.equal(walkDuration(action, { scene: 'studio', players }), plan.duration);
        const final = plan.sample(plan.duration).pose;
        assert.ok(distance(final, row[player.id]) < 1e-8);
        for (const p of plan.legs[0]) {
          for (const [i, q] of row.entries()) {
            if (i !== player.id) assert.ok(distance(p, q) > 27, `set ${pos}, gate ${gate.stop} passes through seat ${i}`);
          }
        }
      }
    }
  }
});

test('only the goods lift and fire stairs cut between two walked legs', () => {
  for (const [a, b] of PASSAGE.entries()) {
    if (b == null) continue;
    const plan = planWalk(move(a, b));
    assert.equal(plan.legs.length, 2);
    assert.equal(distance(plan.legs[0].at(-1), hatch(a)), 0);
    assert.equal(distance(plan.legs[1][0], hatch(b)), 0);
    const cut = plan.lead + plan.legs[0].length * plan.period + 265;
    assert.equal(plan.sample(cut).fade, 1);
    assert.equal(plan.sample(plan.duration).fade, 0);
    assert.equal(plan.sample(plan.duration).pose.step, 1);
  }
});

test('every footfall has actual support. Doorways and the interior aisle clear the fittings', () => {
  const context = new Proxy({}, { get: () => () => ({ addColorStop() {} }) });
  globalThis.document = { createElement: () => ({ getContext: () => context }) };
  const { model, rooms } = makeSets(T);
  model.updateMatrixWorld(true);
  const ground = [model.getObjectByName('hillside')];
  rooms.forEach((r, i) => ground.push(r.getObjectByName('floor-' + i), r.getObjectByName('panelling')));
  const ray = new T.Raycaster(undefined, new T.Vector3(0, -1, 0), 0, 100);
  let checks = 0;
  for (const from of [...tiles, ...sets.keys()]) {
    for (const to of map.routes(from, 1).keys()) {
      if ((to < 9 && from < 9) || (to >= 9 && from > to)) continue;
      const room = Math.min(from, to);
      const props = rooms[room]?.getObjectByName('props-' + room);
      for (const p of planWalk(move(from, to)).legs[0]) {
        ray.ray.origin.set(p.x, p.h + 19, p.z);
        const hit = ray.intersectObjects(ground, true)[0];
        assert.ok(hit && Math.abs(hit.point.y - p.h) < 1.7, `unsupported ${from} → ${to}`);
        checks++;
        if (!props) continue;
        for (const x of [-14, 0, 14])
          for (const z of [-10, 0, 10]) {
            ray.ray.origin.set(p.x + x, p.h + 89, p.z + z);
            const nearest = ray.intersectObject(props)[0];
            assert.ok(!nearest || nearest.distance >= 89, `blocked entrance ${from} → ${to}`);
          }
      }
    }
  }
  assert.ok(checks > 1000);
});

test('supporting shoes lock in world space and the actual rig holds both leg lengths', () => {
  const scene = new T.Scene();
  const cast = makeCast(T, scene);
  assert.equal(cast.length, 6);
  const plans = [move(1003, 3), move(1012, 4), move(1033, 8)];
  for (const [index, actor] of cast.entries()) {
    const path = planWalk(plans[index % plans.length]).legs[0];
    const nodes = name => actor.root.children.filter(n => n.name === name);
    const shoes = nodes('shoe'),
      thighs = nodes('thigh'),
      shins = nodes('shin');
    assert.equal(shoes.length, 2);
    for (let k = 0; k < path.length; k++) {
      const planted = [];
      for (let n = 0; n <= 12; n++) {
        actor.pose(stridePose(path, k + n / 12));
        actor.root.updateMatrixWorld(true);
        for (const [i, shoe] of shoes.entries()) {
          const hip = thighs[i].getWorldPosition(new T.Vector3());
          const knee = shins[i].getWorldPosition(new T.Vector3());
          const ankle = shoe.localToWorld(new T.Vector3(0, 4.2, 0));
          assert.ok(Math.abs(hip.distanceTo(knee) - 15.8) < 1e-6);
          assert.ok(Math.abs(ankle.distanceTo(knee) - 15.8) < 1e-6);
        }
        const heel = shoes[k % 2].localToWorld(new T.Vector3(0, 0, -5));
        const toe = shoes[k % 2].localToWorld(new T.Vector3(0, 0, 6.5));
        if (!n) planted.push(heel, toe);
        assert.ok(heel.distanceTo(planted[0]) < 1e-6 && toe.distanceTo(planted[1]) < 1e-6);
      }
    }
  }
});
