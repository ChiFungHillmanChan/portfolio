import { test } from 'node:test';
import assert from 'node:assert/strict';
await import('../src/logic/roulette-physics.js');
const P = globalThis.CASINO.roulettePhysics;
const angleError = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

test('European wheel contains exactly the 37 unique pockets in physical order', () => {
  assert.equal(P.EU_WHEEL.length, 37);
  assert.equal(new Set(P.EU_WHEEL).size, 37);
  assert.deepEqual(P.EU_WHEEL.slice(0, 7), [0, 32, 15, 19, 4, 21, 2]);
  assert.deepEqual(P.EU_WHEEL.slice(-5), [28, 12, 35, 3, 26]);
});

test('ball and rotor counter-rotate with independent monotonically slowing track speeds', () => {
  const spin = P.createSpin({ pocket: 17, wheelAngle: 1.24, seed: 42 });
  let previousBallSpeed = Infinity;
  let previousWheelSpeed = Infinity;
  for (let t = 0; t < spin.dropAt; t += 0.1) {
    const s = spin.sample(t);
    assert.ok(s.ballVelocity > 0);
    assert.ok(s.wheelVelocity > 0); // positive THREE rotation moves pockets toward negative world angle
    assert.ok(s.ballVelocity <= previousBallSpeed);
    assert.ok(s.wheelVelocity <= previousWheelSpeed);
    assert.equal(s.phase, 'track');
    assert.ok(Math.abs(s.radius - P.GEOMETRY.trackRadius) < 0.003);
    previousBallSpeed = s.ballVelocity;
    previousWheelSpeed = s.wheelVelocity;
  }
});

test('every authoritative result is captured continuously and carried by the coasting rotor', () => {
  for (let pocket = 0; pocket <= 36; pocket++) {
    const spin = P.createSpin({ pocket, wheelAngle: 0.73, seed: pocket + 1 });
    const end = spin.sample(spin.duration);
    const later = spin.sample(spin.duration + 0.6);
    const expected = P.EU_WHEEL.indexOf(pocket) * P.STEP;
    assert.ok(Math.abs(angleError(end.ballAngle + end.wheelAngle, expected)) < 1e-9);
    assert.ok(Math.abs(angleError(later.ballAngle + later.wheelAngle, expected)) < 1e-9);
    assert.equal(end.radius, P.GEOMETRY.pocketRadius);
    assert.equal(end.y, P.GEOMETRY.pocketFloor + P.GEOMETRY.ballRadius);
    assert.ok(later.wheelAngle > end.wheelAngle, 'rotor keeps coasting after capture');
    assert.ok(later.ballAngle < end.ballAngle, 'captured ball travels with rotor');
    for (const time of [spin.dropAt, spin.captureAt, spin.duration]) {
      const a = spin.sample(time - 0.00001);
      const b = spin.sample(time + 0.00001);
      const distance = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
      assert.ok(distance < 0.001, `${pocket}: continuous at ${time}: ${distance}`);
    }
  }
});

test('trajectory is deterministic, independent of render frame cadence, and remains inside its bowl', () => {
  const args = { pocket: 32, wheelAngle: -7.8, seed: 1234 };
  const slow = P.createSpin(args);
  const fast = P.createSpin(args);
  for (let frame = 0; frame <= 600; frame++) fast.sample(frame / 120);
  for (let t = 0; t <= slow.duration + 1; t += 1 / 30) {
    const s = slow.sample(t);
    assert.deepEqual(s, fast.sample(t));
    for (const key of ['x', 'y', 'z', 'radius', 'ballAngle', 'wheelAngle']) assert.ok(Number.isFinite(s[key]));
    assert.ok(s.radius >= P.GEOMETRY.pocketInner + P.GEOMETRY.ballRadius);
    assert.ok(s.radius <= P.GEOMETRY.trackRadius + 0.003);
    assert.ok(s.y >= P.surfaceHeight(s.radius) + P.GEOMETRY.ballRadius - 0.0001);
  }
});

test('bad outcomes are rejected and presentation seeds cannot alter the requested pocket', () => {
  for (const pocket of [-1, 37, null, '17', NaN]) assert.throws(() => P.createSpin({ pocket }), /pocket/);
  for (const direction of [-2, 0, 2, '1']) assert.throws(() => P.createSpin({ pocket: 0, direction }), /direction/);
  for (const seed of [0, 1, 127, 0xffffffff]) {
    const spin = P.createSpin({ pocket: 0, seed });
    const s = spin.sample(spin.duration);
    assert.ok(Math.abs(angleError(s.ballAngle + s.wheelAngle, 0)) < 1e-9);
  }
});

test('palm pressure accelerates the rotor from rest and bearing drag carries it through the release', () => {
  const push = 0.2925, coast = 0.36;
  const drive = P.wheelDrive(push, coast);
  const speed = t => (drive.travel(t + 1e-6) - drive.travel(t - 1e-6)) / 2e-6;
  assert.equal(drive.travel(-0.1), 0);
  assert.ok(Math.abs(speed(0)) < 1e-8);
  for (let i = 1; i <= 10; i++) {
    assert.ok(speed(i * push / 10) > speed((i - 1) * push / 10));
    assert.ok(speed(push + i * coast / 10) < speed(push + (i - 1) * coast / 10));
  }
  assert.ok(Math.abs(speed(push - 1e-6) - speed(push + 1e-6)) < 1e-6);
  assert.ok(Math.abs(speed(push + coast) - 1) < 1e-6);
  assert.equal(drive.travel(push + coast), drive.lead);
});

test('both directions capture every number and coast to pickup without reversing or unseating the ball', () => {
  const pickup = -1.31;
  const { lead } = P.wheelDrive(0.2925, 0.36);
  for (const direction of [-1, 1]) for (const pocket of P.EU_WHEEL) {
    const launchAngle = -Math.PI / 2 + direction * 0.35;
    const spin = P.planTableSpin({ direction, pocket, seed: pocket * 49, wheelAngle: 1.31 + pocket * 0.49,
      launchAngle, lead }, pickup);
    const expected = P.EU_WHEEL.indexOf(pocket) * P.STEP;
    const start = spin.sample(0), track = spin.sample(0.2);
    assert.ok(direction * track.wheelVelocity > 0 && direction * track.ballVelocity > 0);
    assert.ok(Math.abs(track.wheelVelocity) < Math.abs(start.wheelVelocity));
    assert.ok(Math.abs(track.ballVelocity) < Math.abs(start.ballVelocity));
    const end = spin.sample(spin.duration);
    assert.equal(spin.coast(0).wheelAngle, end.wheelAngle);
    assert.equal(spin.coast(0).ballAngle, end.ballAngle);
    let previous = end, speed = Math.abs(end.wheelVelocity);
    for (let i = 1; i <= 50; i++) {
      const state = spin.coast(i / 10);
      const v = direction * (state.wheelAngle - previous.wheelAngle) / 0.1;
      assert.ok(v >= 0 && v <= speed + 1e-9);
      assert.ok(Math.abs(angleError(state.ballAngle + state.wheelAngle, expected)) < 1e-9);
      previous = state;
      speed = v;
    }
    assert.ok(!spin.coast(2.8).stopped && previous.stopped);
    assert.ok(Math.abs(angleError(previous.ballAngle, pickup)) < 1e-9);
  }
});

test('hand-driven rotor lead joins smoothly and the last divider redirects the ball within the chosen pocket', () => {
  const G = P.GEOMETRY;
  let struckDiamond = false;
  for (const direction of [-1, 1]) for (let seed = 0; seed < 997; seed += 11) {
    const lead = 0.4945, wheelAngle = seed / 57;
    const spin = P.createSpin({ pocket: seed % 37, seed, launchAngle: -1.22, lead, wheelAngle, direction });
    const start = spin.sample(0);
    assert.ok(Math.abs(start.wheelAngle - wheelAngle - start.wheelVelocity * lead) < 1e-10);
    assert.ok(spin.duration < 7);
    struckDiamond ||= spin.impacts.some(hit => hit.type === 'deflector');
    const hit = spin.impacts.find(hit => hit.type === 'divider');
    assert.ok(hit && hit.time > spin.captureAt);
    const before = spin.sample(hit.time - 0.00001), after = spin.sample(hit.time + 0.00001);
    assert.ok(direction * (before.ballVelocity + before.wheelVelocity) > 0);
    assert.ok(direction * (after.ballVelocity + after.wheelVelocity) < 0);
    assert.ok(Math.hypot(before.x - after.x, before.y - after.y, before.z - after.z) < 0.0001);
    const s = spin.sample(hit.time);
    const angle = P.EU_WHEEL.indexOf(spin.pocket) * P.STEP;
    const contact = angleError(s.ballAngle + s.wheelAngle, angle);
    const gap = Math.sin(P.STEP / 2 - direction * contact) * s.radius - G.separatorWidth / 2;
    assert.ok(Math.abs(gap - G.ballRadius) < 1e-6, 'touch the side wall at the bounce');
    const end = spin.sample(spin.duration);
    assert.ok(Math.abs(angleError(end.ballAngle + end.wheelAngle, angle)) < 1e-9);
  }
  assert.ok(struckDiamond, 'test includes deflected trajectories');
});

test('the ball clears solid pocket dividers before settling between them', () => {
  const G = P.GEOMETRY;
  for (const direction of [-1, 1]) for (let seed = 0; seed < 997; seed += 17) {
    const spin = P.createSpin({ pocket: seed % 37, seed, launchAngle: -Math.PI / 3, direction });
    for (let t = spin.dropAt; t < spin.duration; t += 1 / 240) {
      const state = spin.sample(t);
      if (state.radius > G.pocketOuter) continue;
      const relative = state.ballAngle + state.wheelAngle;
      const offset = Math.abs(((relative + P.STEP / 2) % P.STEP + P.STEP) % P.STEP - P.STEP / 2);
      const gap = Math.max(0, Math.sin(P.STEP / 2 - offset) * state.radius - G.separatorWidth / 2);
      if (gap >= G.ballRadius) continue;
      const clearance = G.pocketFloor + G.separatorHeight + Math.sqrt(G.ballRadius ** 2 - gap ** 2);
      assert.ok(state.y >= clearance - 0.0001, `seed ${seed}: sphere intersects a divider`);
    }
  }
});
