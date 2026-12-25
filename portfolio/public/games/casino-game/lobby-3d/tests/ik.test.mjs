import { test } from 'node:test';
import assert from 'node:assert/strict';
await import('../src/logic/ik.js');
const { solveTwoBone } = globalThis.CASINO.ik;

const near = (a, b, eps = 1e-6) =>
  a.every((v, i) => Math.abs(v - b[i]) < eps) || assert.fail(`${a} !~ ${b}`);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test('reachable target: segments keep their lengths, hand hits target', () => {
  const r = solveTwoBone({ shoulder: [0, 0, 0], target: [0.3, 0, 0.1],
    upperLen: 0.25, foreLen: 0.22, pole: [0, -1, 0] });
  assert.equal(r.clamped, false);
  near(r.hand, [0.3, 0, 0.1]);
  assert.ok(Math.abs(dist([0, 0, 0], r.elbow) - 0.25) < 1e-6);
  assert.ok(Math.abs(dist(r.elbow, r.hand) - 0.22) < 1e-6);
});

test('rail clearance rotates the elbow without lengthening the arm or losing contact', () => {
  for (const sign of [-1, 1]) {
    const pose = { shoulder: [0, 1.18, 0], target: [0, 0.90, 0.38],
      upperLen: 0.30, foreLen: 0.28, pole: [sign * 0.26, -1, -0.20] };
    const hanging = solveTwoBone(pose);
    const minElbowY = 0.99;
    assert.ok(hanging.elbow[1] < minElbowY);
    const { elbow, hand } = solveTwoBone({ ...pose, minElbowY });
    near(hand, pose.target);
    near([elbow[1], dist(pose.shoulder, elbow), dist(elbow, hand)], [minElbowY, pose.upperLen, pose.foreLen]);
    assert.ok(sign * elbow[0] > 0);
    near(solveTwoBone({ ...pose, minElbowY: 0.7 }).elbow, hanging.elbow);
  }
});

test('elbow bends toward the pole side', () => {
  const down = solveTwoBone({ shoulder: [0, 1, 0], target: [0.3, 1, 0],
    upperLen: 0.25, foreLen: 0.22, pole: [0, -1, 0] });
  assert.ok(down.elbow[1] < 1, 'pole -Y → elbow below shoulder line');
  const up = solveTwoBone({ shoulder: [0, 1, 0], target: [0.3, 1, 0],
    upperLen: 0.25, foreLen: 0.22, pole: [0, 1, 0] });
  assert.ok(up.elbow[1] > 1, 'pole +Y → elbow above');
});

test('out-of-reach target clamps along the direction, never inverts', () => {
  const r = solveTwoBone({ shoulder: [0, 0, 0], target: [9, 0, 0],
    upperLen: 0.25, foreLen: 0.22, pole: [0, -1, 0] });
  assert.equal(r.clamped, true);
  assert.ok(dist([0, 0, 0], r.hand) <= 0.47 + 1e-9);
  assert.ok(r.hand[0] > 0.46, 'hand reaches straight toward target');
});

test('degenerate pole (parallel to reach dir) still returns finite elbow', () => {
  const r = solveTwoBone({ shoulder: [0, 0, 0], target: [0.3, 0, 0],
    upperLen: 0.25, foreLen: 0.22, pole: [1, 0, 0] });
  assert.ok(r.elbow.every(Number.isFinite));
  assert.ok(Math.abs(dist([0, 0, 0], r.elbow) - 0.25) < 1e-6);
});

test('target inside min reach clamps outward', () => {
  const r = solveTwoBone({ shoulder: [0, 0, 0], target: [0.001, 0, 0],
    upperLen: 0.25, foreLen: 0.1, pole: [0, -1, 0] });
  assert.equal(r.clamped, true);
  assert.ok(r.hand.every(Number.isFinite));
});

test('table reach clamp preserves a reachable table height for a distant pitch', () => {
  assert.equal(typeof globalThis.CASINO.ik.clampTableReach, 'function');
  const p = globalThis.CASINO.ik.clampTableReach([0, 1.4, 0], [0.7, 1.06, 1.2], 0.50);
  assert.ok(Math.abs(p[1] - 1.06) < 1e-8, 'a distant seat must not lift the dealing hand above the felt');
  assert.ok(dist([0, 1.4, 0], p) <= 0.50 + 1e-8, 'wrist remains in reach');
  assert.ok(p[2] > 0.2, 'wrist still extends toward the seat');
});

test('table reach clamp handles targets below arm reach without NaNs or locked vertical arms', () => {
  assert.equal(typeof globalThis.CASINO.ik.clampTableReach, 'function');
  const p = globalThis.CASINO.ik.clampTableReach([0, 1.4, 0], [0, 0.1, 0.8], 0.50);
  assert.ok(p.every(Number.isFinite));
  assert.ok(dist([0, 1.4, 0], p) <= 0.50 + 1e-8);
  assert.ok(p[2] > 0.15, 'leaves forward room for a bent working arm');
});

const { flow, sleeveDepth, clearElbow, fitDigit, gripWeight, boxFace, openFace, insideFace, boxSurface } = globalThis.CASINO.ik;

test('a hand glides through points in the air, rests where it touches and never dips below its lowest point', () => {
  const point = (at, y, stop) => ({ at, pos: { x: 0, y, z: 0 }, stop });
  const points = [point(0, 0.3), point(0.4, 0.1), point(0.7, 0, true), point(1, 0.2)];
  const y = t => flow(points, t, 'y'), speed = t => (y(t + 1e-4) - y(t - 1e-4)) / 2e-4;
  for (const { at, pos } of points) assert.ok(Math.abs(y(at) - pos.y) < 1e-9);
  assert.ok(speed(0.4) < -0.2, 'no pause in the air');
  assert.ok(Math.abs(speed(0.7)) < 1e-2, 'a rest on the cloth');
  for (let t = 0; t <= 1; t += 0.01) assert.ok(y(t) >= -1e-9);
  // The speed carried in from the previous action is kept.
  assert.ok(Math.abs((flow(points, 1e-4, 'y', undefined, 2) - 0.3) / 1e-4 - 2) < 0.01);
});

test('the sleeve swings clear of an obstacle without moving the wrist or stretching the arm', () => {
  const pose = { shoulder: [0, 1.3, 0], elbow: [0.05, 1.05, 0.12], hand: [0, 1.0, 0.4] };
  // Something tall stands on the arm's outer side.
  const wall = ([x], radius) => x + radius - 0.06;
  const before = sleeveDepth(pose.elbow, pose.hand, wall);
  const elbow = clearElbow(pose, wall);
  assert.ok(before > 0.02 && sleeveDepth(elbow, pose.hand, wall) < before / 4);
  near([dist(pose.shoulder, elbow), dist(elbow, pose.hand)], [dist(pose.shoulder, pose.elbow), dist(pose.elbow, pose.hand)]);
  assert.equal(clearElbow(pose, () => -1), pose.elbow, 'an arm in the clear is left alone');
  // It is not tucked in front of the chest to get there.
  const kept = clearElbow(pose, wall, [1, 0, 0]);
  assert.ok(kept[0] > -0.02);
});

test('a finger opens as far as the cloth and lies along the top of a pack', () => {
  const digit = { points: [[0, 0.03, 0], [0, 0.015, 0.04], [0, 0, 0.065], [0, -0.012, 0.085]],
    axes: Array(3).fill([1, 0, 0]), room: Array(3).fill([-1, 1]) };
  const cloth = { at: [0, 0, 0], normal: [0, 1, 0], covers: () => true };
  const bend = (p, from, k) => {
    const angle = k, y = p[1] - from[1], z = p[2] - from[2];
    return [p[0], from[1] + y * Math.cos(angle) - z * Math.sin(angle), from[2] + y * Math.sin(angle) + z * Math.cos(angle)];
  };
  const lowest = turn => {
    const p = digit.points.map(v => [...v]);
    turn.forEach((angle, j) => { for (let i = j + 1; i < 4; i++) p[i] = bend(p[i], p[j], angle); });
    return Math.min(...p.map(v => v[1]));
  };
  assert.ok(lowest(fitDigit(digit, [cloth], 0.006)) > 0.0050);
  near(fitDigit(digit, [{ ...cloth, at: [0, -0.1, 0] }], 0.006), [0, 0, 0]);
  const stiff = fitDigit({ ...digit, room: Array(3).fill([0, 0]) }, [cloth], 0.006);
  near(stiff, [0, 0, 0]);
});

test('a hand leaves a pack by its top or the side it holds, and never through the underside', () => {
  const box = { at: [0, 0.05, 0], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], half: [0.07, 0.05, 0.098] };
  assert.deepEqual(boxFace(box, [0.09, 0.05, 0]), { k: 0, sign: 1 });
  assert.deepEqual(boxFace(box, [0, 0.12, 0.02]), { k: 1, sign: 1 });
  assert.equal(openFace(box, { k: 1, sign: -1 }), false);
  // From below, or from the other hand's side, it still belongs outside.
  assert.deepEqual(boxFace(box, [0.04, 0.01, 0], [1, 0, 0]), { k: 0, sign: 1 });
  assert.notDeepEqual(boxFace(box, [-0.09, 0.05, 0], [1, 0, 0]), { k: 0, sign: -1 });
  // A palm laid on top has nothing beside it to hold.
  assert.deepEqual(boxFace(box, [0.09, 0.05, 0], [0, 0, 0]), { k: 1, sign: 1 });
  const side = { k: 0, sign: 1 }, surface = boxSurface(box, side, 0.006);
  assert.ok(Math.abs(insideFace(box, side, [0.06, 0.05, 0]) - 0.01) < 1e-9);
  assert.equal(insideFace(box, side, [0.06, 0.2, 0]), 0);
  near(surface.at, [0.07, 0.05, 0]);
  assert.ok(surface.covers([0.05, 0.05, 0]) && !surface.covers([0.05, 0.2, 0]));
});

test('a long reach shapes the fingers earlier, and both ends of the grip stay exact', () => {
  const at = ready => t => gripWeight([{ at: 0.5, event: 'grab', ready }, { at: 0.8, event: 'release' }, { at: 1 }], t, 1000, 'chip');
  assert.equal(at()(0.5), 1);
  assert.equal(at(400)(0.5), 1);
  assert.equal(at()(0.3), 0);
  assert.ok(at(400)(0.3) > 0.3);
  assert.equal(at(400)(0.99), 0);
});
