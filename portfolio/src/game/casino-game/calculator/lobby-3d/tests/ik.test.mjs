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
