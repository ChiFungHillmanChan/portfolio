import { test } from 'node:test';
import assert from 'node:assert/strict';
await import('../src/logic/layouts.js');
await import('../src/logic/ik.js');
await import('../src/logic/hand-paths.js');
await import('../src/logic/roulette-physics.js');
const HP = globalThis.CASINO.handPaths;

const IK_ACTIONS = ['dealCard', 'sweepChips', 'payChips', 'spinReach', 'spinFollow',
  'placeDolly', 'tapRack', 'washCards', 'shuffleRiffle',
  'sortStack', 'takeFromRack', 'returnToRack', 'pushPayout', 'blackjackDeal', 'blackjackRest',
  'baccaratDeal', 'baccaratRest', 'baccaratCollect', 'rouletteLaunch', 'rouletteLaunchReverse'];

test('every IK action has a valid path', () => {
  for (const name of IK_ACTIONS) {
    const p = HP.PATHS[name];
    assert.ok(p, `missing path: ${name}`);
    assert.deepEqual(HP.validatePath(p), [], `${name}: ${HP.validatePath(p)}`);
  }
});

test('validatePath catches structural errors', () => {
  assert.ok(HP.validatePath(null).length);
  assert.ok(HP.validatePath({ dur: 0, hands: {} }).length, 'dur must be > 0, hands non-empty');
  assert.ok(HP.validatePath({ dur: 500, hands: { R: [{ at: 0.5, ref: 'nope' }] } }).length,
    'unknown ref');
  assert.ok(HP.validatePath({ dur: 500, hands: { R: [
    { at: 0.6, ref: 'target' }, { at: 0.4, rest: true }] } }).length, 'at must increase');
  assert.ok(HP.validatePath({ dur: 500, hands: { R: [{ at: 0.5, ref: 'target' }] } }).length,
    'last waypoint must be at 1');
  assert.ok(HP.validatePath({ dur: 500, hands: { R: [{ at: 1, ref: 'target', event: 'yeet' }] } }).length,
    'unknown event');
});

test('dealCard fires grab at the shoe then release at the target', () => {
  const wp = HP.PATHS.dealCard.hands.R;
  const grab = wp.find((w) => w.event === 'grab');
  const rel = wp.find((w) => w.event === 'release');
  assert.ok(grab && grab.ref === 'shoe');
  assert.ok(rel && rel.ref === 'target');
  assert.ok(grab.at < rel.at);
});

test('wash and riffle are two-hand cycles', () => {
  for (const name of ['washCards', 'shuffleRiffle']) {
    const p = HP.PATHS[name];
    assert.equal(p.cycle, true, name);
    assert.ok(p.hands.L && p.hands.R, `${name} needs both hands`);
  }
});

test('baccarat hands draw, transfer, reveal, and release in a deliberate sequence', () => {
  const p = HP.PATHS.baccaratDeal;
  const grab = p.hands.L.find(w => w.event === 'grab');
  const transfer = p.hands.R.find(w => w.event === 'contact');
  const release = p.hands.R.find(w => w.event === 'release');
  const transferHold = p.hands.R.find(w => w.at > transfer.at);
  assert.equal(p.continuous, true);
  assert.ok(grab.at < transfer.at && transfer.at < release.at);
  assert.ok((transferHold.at - transfer.at) * p.dur >= 250,
    'a card needs time to turn over while held by the receiving hand');
  assert.ok((1 - release.at) * p.dur >= 300, 'return must not whip back to neutral');
  assert.ok(p.hands.L.find(w => w.ref === 'rack').offset[0] > 0);
  assert.ok(transfer.offset[0] < 0, 'hands meet opposite edges of the card');
});

test('two hands clasp a pack from both sides, above whatever it lies on', () => {
  for (const count of [6, 52, 208, 312]) {
    const pack = { x: 0.1, from: 0.018, to: 0.018 + count * 0.00056, depth: -0.2, felt: 0.82 };
    const [L, R] = ['L', 'R'].map(side => HP.clasp(side, pack));
    assert.ok(L.at[0] - pack.x > 0.07 && pack.x - R.at[0] > 0.07);
    assert.equal(L.at[1], R.at[1]);
    assert.ok(L.at[1] > 0.82 + pack.from + 0.029);
    assert.ok(Math.abs(L.roll + R.roll) < 1e-9 && Math.abs(L.yaw + R.yaw) < 1e-9);
    // The palms turn in further round a thicker pack.
    assert.ok(Math.abs(L.roll) >= 0.5);
    const lid = HP.cover('L', pack);
    assert.ok(lid.over && lid.at[0] > pack.x && lid.at[1] > 0.82 + pack.to);
    assert.deepEqual(HP.claspTo(lid, L, 0).at, lid.at);
    assert.equal(HP.claspTo(lid, L, 1).over, undefined);
  }
});

test('a grip closes from outside, holds still on the pack and opens to the outside again', () => {
  const pose = HP.clasp('L', { x: 0, from: 0, to: 0.03, depth: 0 });
  const at = t => HP.grip(pose, t, { grab: 0.2, free: 0.8 }, [1, 0]);
  assert.equal(at(0).weight, 0);
  assert.ok(at(0.02).at[0] > pose.at[0] + 0.04);
  for (const t of [0.2, 0.5, 0.8]) assert.deepEqual(at(t).at.map(v => +v.toFixed(9)), pose.at.map(v => +v.toFixed(9)));
  assert.equal(at(0.5).weight, 1);
  assert.ok(at(1).at[0] > pose.at[0] + 0.04 && at(1).at[1] > pose.at[1]);
  assert.equal(HP.grip(pose, 1, { grab: 0.2, free: 0.8, home: true }, [1, 0]).weight, 0);
});

test('the dealing clock never runs back, and a hand far from the work gets more time', () => {
  let last = -1;
  for (let u = 0; u <= 1.6; u += 0.01) {
    const t = HP.dealClock(u);
    assert.ok(t >= last && t <= 1);
    if (u <= HP.deal.release) assert.equal(t, u);
    last = t;
  }
  assert.equal(last, 1);
  assert.equal(HP.reachLead({}, 1, 900), 0);
  assert.equal(HP.reachLead({ lead: 0.2 }, 0.05, 900), 0);
  assert.ok(HP.reachLead({ lead: 0.2 }, 0.5, 900) > HP.reachLead({ lead: 0.2 }, 0.4, 900));
  assert.equal(HP.reachLead({ lead: 0.2 }, 3, 900), 420);
});
