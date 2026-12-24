import { test } from 'node:test';
import assert from 'node:assert/strict';
await import('../src/logic/humanize.js');
const H = globalThis.CASINO.humanize;

const run = (seconds, dt, fn) => { for (let t = 0; t < seconds; t += dt) fn(t); };

test('seeded generators repeat exactly and differ between seeds', () => {
  const a = H.rng(H.hash('dealer-a')), b = H.rng(H.hash('dealer-a')), c = H.rng(H.hash('dealer-b'));
  const first = Array.from({ length: 8 }, () => a());
  assert.deepEqual(first, Array.from({ length: 8 }, () => b()));
  assert.notDeepEqual(first, Array.from({ length: 8 }, () => c()));
  assert.ok(first.every((v) => v >= 0 && v < 1));
});

test('sway noise stays in range, is continuous and has no corner at whole numbers', () => {
  let previous = H.noise(0, 7);
  for (let t = 0.001; t < 40; t += 0.001) {
    const v = H.noise(t, 7);
    assert.ok(v >= -1 && v <= 1);
    assert.ok(Math.abs(v - previous) < 0.006, `jump at ${t}`);
    previous = v;
  }
  for (let k = 1; k < 12; k++) {
    const slope = (H.noise(k + 1e-4, 7) - H.noise(k - 1e-4, 7)) / 2e-4;
    assert.ok(Math.abs(slope) < 1e-3, `slope ${slope} at ${k}`);
  }
});

test('the spring reaches its target at 120 Hz and at a throttled 8 Hz without blowing up', () => {
  for (const dt of [1 / 120, 1 / 60, 1 / 8, 0.4]) {
    for (const zeta of [1, 0.7]) {
      const s = { x: 0, v: 0 };
      let peak = 0;
      run(3, dt, () => { peak = Math.max(peak, H.spring(s, 1, dt, 8, zeta)); });
      assert.ok(Math.abs(s.x - 1) < 1e-3, `dt ${dt} zeta ${zeta} ended at ${s.x}`);
      assert.ok(peak < 1.06, `dt ${dt} zeta ${zeta} overshot to ${peak}`);
    }
  }
  const still = { x: 0.3, v: 0 };
  assert.equal(H.spring(still, 1, 0, 8), 0.3, 'a zero step changes nothing');
});

test('an underdamped head overshoots slightly, a critically damped one never does', () => {
  const loose = { x: 0, v: 0 }, firm = { x: 0, v: 0 };
  let a = 0, b = 0;
  run(2, 1 / 240, () => { a = Math.max(a, H.spring(loose, 1, 1 / 240, 9, 0.7)); b = Math.max(b, H.spring(firm, 1, 1 / 240, 9, 1)); });
  assert.ok(a > 1.02 && a < 1.06);
  assert.ok(b <= 1 + 1e-9);
});

test('blinks come every few seconds, close faster than they open, and fully shut', () => {
  const blink = H.blinker(H.rng(42));
  const dt = 1 / 240;
  const starts = [];
  let open = true, peak = 0, closing = 0, opening = 0, last = 0;
  run(120, dt, (t) => {
    const v = blink.step(dt);
    assert.ok(v >= 0 && v <= 1);
    if (open && v > 0) { open = false; starts.push(t); peak = 0; closing = opening = 0; }
    if (!open) {
      if (v > last) closing += dt;
      else if (v < last) opening += dt;
      peak = Math.max(peak, v);
      if (v === 0) {
        open = true;
        assert.ok(peak > 0.99, 'the lid closes completely');
        assert.ok(closing < opening, 'closing is the quick half');
        assert.ok(closing + opening < 0.32, 'a blink is over within a third of a second');
      }
    }
    last = v;
  });
  const perMinute = starts.length / 2;
  assert.ok(perMinute >= 10 && perMinute <= 26, `${perMinute} blinks a minute`);
  const gaps = starts.slice(1).map((t, i) => t - starts[i]);
  assert.ok(Math.max(...gaps) > 2 * Math.min(...gaps.filter((g) => g > 1)), 'intervals vary');
  assert.ok(gaps.some((g) => g < 0.6), 'an occasional double blink');
});

test('concentration slows blinking and a forced blink starts at once', () => {
  const count = (rate) => {
    const blink = H.blinker(H.rng(5));
    let n = 0, was = 0;
    run(90, 1 / 120, () => { const v = blink.step(1 / 120, rate); if (v > 0 && was === 0) n++; was = v; });
    return n;
  };
  assert.ok(count(0.4) < count(1) * 0.6);
  assert.ok(count(1.5) > count(1));
  const blink = H.blinker(H.rng(9));
  blink.step(0.5);
  blink.trigger();
  blink.step(0.02);
  assert.ok(blink.step(0.02) > 0.1);
});

test('a breath rises faster than it falls and rests before the next', () => {
  assert.equal(H.breath(0), 0);
  assert.ok(Math.abs(H.breath(0.38) - 1) < 1e-9);
  assert.equal(H.breath(0.95), 0);
  assert.ok(Math.abs(H.breath(2.19) - H.breath(0.19)) < 1e-9, 'periodic');
  let previous = 0;
  for (let p = 0; p <= 1.0001; p += 0.001) {
    const v = H.breath(p);
    assert.ok(v >= 0 && v <= 1 && Math.abs(v - previous) < 0.005);
    previous = v;
  }
});

test('standing weight crosses from one leg to the other, slowly, then holds', () => {
  const shift = H.shifter(H.rng(11));
  const dt = 1 / 60;
  let previous = shift.step(0), crossings = 0, fastest = 0, held = 0;
  run(240, dt, () => {
    const v = shift.step(dt);
    assert.ok(Math.abs(v) <= 1);
    if (Math.sign(v) !== Math.sign(previous) && previous !== 0) crossings++;
    fastest = Math.max(fastest, Math.abs(v - previous) / dt);
    if (v === previous) held += dt;
    previous = v;
  });
  assert.ok(crossings >= 6 && crossings <= 30, `${crossings} crossings in four minutes`);
  assert.ok(fastest < 3, `a shift takes over a second (peak ${fastest}/s)`);
  assert.ok(held > 120, 'most of the time is spent standing still');
  const frozen = H.shifter(H.rng(11));
  const start = frozen.step(0);
  run(60, dt, () => frozen.step(dt, false));
  assert.equal(frozen.step(dt, false), start, 'no new shift starts while the dealer is working');
});

test('idle attention holds eye contact with a nearby player, breaks it, and returns', () => {
  const watch = H.attention(H.rng(3));
  const subject = { yaw: 0.3, pitch: -0.05, dist: 2 };
  const dt = 1 / 30;
  const time = { subject: 0, away: 0, rest: 0, scan: 0 };
  let switches = 0, mode = '';
  run(180, dt, () => {
    const g = watch.step(dt, { subject });
    time[g.mode] += dt;
    if (g.mode !== mode) { switches++; mode = g.mode; }
    if (g.mode === 'subject') assert.deepEqual([g.yaw, g.pitch], [0.3, -0.05]);
    assert.ok(Math.abs(g.yaw) <= 0.9 && Math.abs(g.pitch) <= 0.4);
  });
  assert.ok(time.subject > 90, `eye contact for ${time.subject.toFixed(0)}s of 180`);
  assert.ok(time.away > 8, 'but never an unbroken stare');
  assert.ok(switches > 30);
});

test('with nobody in view the dealer looks about and never locks onto a player behind them', () => {
  const watch = H.attention(H.rng(8));
  const seen = new Set();
  const yaws = [];
  run(120, 1 / 30, () => {
    const g = watch.step(1 / 30, { subject: { yaw: 2.6, pitch: 0, dist: 2 }, rest: { yaw: 0.1, pitch: 0.2 } });
    seen.add(g.mode);
    yaws.push(g.yaw);
  });
  assert.ok(!seen.has('subject') && !seen.has('away'));
  assert.ok(seen.has('scan') && seen.has('rest'));
  assert.ok(Math.max(...yaws) > 0.25 && Math.min(...yaws) < -0.2, 'scans both ways');
  assert.ok(yaws.filter((y) => y === 0.1).length > 300, 'and returns to its resting view');
});

test('while speaking the eyes stay on the listener, or straight ahead when nobody is in view', () => {
  const dt = 1 / 30;
  const subject = { yaw: -0.4, pitch: 0.02, dist: 5 };   // too far for much eye contact when idle
  const idle = H.attention(H.rng(21)), talking = H.attention(H.rng(21));
  let idleTime = 0, talkTime = 0, longestBreak = 0, broken = 0;
  run(60, dt, () => {
    if (idle.step(dt, { subject }).mode === 'subject') idleTime += dt;
    if (talking.step(dt, { subject, engaged: true }).mode === 'subject') { talkTime += dt; broken = 0; }
    else longestBreak = Math.max(longestBreak, broken += dt);
  });
  assert.ok(talkTime > 42 && talkTime > idleTime * 1.3, `${talkTime.toFixed(0)}s on the listener against ${idleTime.toFixed(0)}s idle`);
  assert.ok(longestBreak < 2.1, 'breaks in eye contact stay short');
  const alone = H.attention(H.rng(4));
  run(3, dt, () => alone.step(dt, {}));
  const modes = new Set();
  run(20, dt, () => modes.add(alone.step(dt, { engaged: true, rest: { yaw: 0, pitch: 0.03 } }).mode));
  modes.delete('scan');   // may finish the glance it was in
  assert.deepEqual([...modes], ['rest']);
});

test('the eyes take a small glance alone and the head never covers all of a large one', () => {
  assert.equal(H.headShare(0.05), 0);
  assert.equal(H.headShare(-0.08), 0);
  const head = H.headShare(0.7);
  assert.ok(head > 0.4 && head < 0.7 - 0.12);
  assert.equal(H.headShare(-0.7), -head);
});

test('words split into spoken syllables, with silent endings dropped', () => {
  const count = (s) => H.syllables(s).length;
  assert.equal(count('Welcome'), 2);
  assert.equal(count('please'), 1);
  assert.equal(count('table'), 2);
  assert.equal(count('verified'), 3);
  assert.equal(count('No more bets'), 3);
  assert.equal(count('新靴開始'), 4);
  assert.equal(count('黃牌到 Cut card — 洗牌 shuffle'), 9);
  assert.equal(count(''), 0);
  assert.equal(count('...'), 0);
});

test('lips close for b, m and p and stay shut through punctuation', () => {
  const line = H.speech('Members only, please sign in.', 2600);
  const first = line.at(115);
  assert.ok(first.open < 0.05, 'm starts with closed lips');
  let pauseFound = false, peak = 0, closedRun = 0;
  for (let t = 0; t < line.dur; t += 5) {
    const m = line.at(t);
    assert.ok(m.open >= 0 && m.open <= 1 && m.round >= 0 && m.round <= 1);
    peak = Math.max(peak, m.open);
    closedRun = m.open < 0.02 && t > 300 && t < line.dur - 200 ? closedRun + 5 : 0;
    if (closedRun >= 90) pauseFound = true;
  }
  assert.ok(pauseFound, 'the comma is a real pause');
  assert.ok(peak > 0.5);
  assert.deepEqual(line.at(0), { open: 0, round: 0, talking: 0 });
  assert.deepEqual(line.at(line.dur + 1), { open: 0, round: 0, talking: 0 });
  assert.deepEqual(line.at(NaN), { open: 0, round: 0, talking: 0 });
});

test('a line is spoken at a natural rate and hurries only as far as it must', () => {
  const short = H.speech('This way, please!', 2000);
  assert.ok(short.dur < 2000 && short.dur > 500);
  assert.ok(short.exclaim && !short.question);
  const long = H.speech('Welcome to Grand Casino, members only, please sign in at the desk before entering.', 2400);
  const rate = long.count / (long.dur / 1000);
  assert.ok(rate < 10, `${rate.toFixed(1)} syllables a second`);
  assert.ok(H.speech('May I see your member card?').question);
  const mute = H.speech('', 2000);
  assert.equal(mute.count, 0);
  assert.equal(mute.at(500).open, 0);
});

test('rounded vowels round the lips and stressed syllables carry the beat', () => {
  const line = H.speech('No more', 2000);
  let round = 0;
  for (let t = 0; t < line.dur; t += 5) round = Math.max(round, line.at(t).round);
  assert.ok(round > 0.6);
  const spoken = H.speech('Welcome to Grand Casino!', 2400);
  assert.ok(spoken.beats.length >= 3);
  assert.ok(spoken.stress(spoken.beats[0]) > 0.99);
  assert.equal(spoken.stress(spoken.beats[0] - 800), 0);
});

test('the same line always moves the mouth the same way', () => {
  const a = H.speech('黃牌到 Cut card — 洗牌 shuffle', 2600), b = H.speech('黃牌到 Cut card — 洗牌 shuffle', 2600);
  for (let t = 0; t < a.dur; t += 37) assert.deepEqual(a.at(t), b.at(t));
  // sampling out of order gives the same answer as sampling in order
  assert.deepEqual(a.at(900), b.at(900));
  assert.deepEqual(a.at(200), b.at(200));
});

test('a walk builds up to pace, holds it, and slows into its last steps', () => {
  assert.equal(H.paceProgress(0), 0);
  assert.ok(Math.abs(H.paceProgress(1) - 1) < 1e-12);
  let previous = 0, top = 0;
  for (let t = 0.001; t <= 1; t += 0.001) {
    const d = H.paceProgress(t);
    assert.ok(d >= previous, 'never steps backwards');
    top = Math.max(top, (d - previous) / 0.001);
    previous = d;
  }
  assert.ok(Math.abs(top - 1 / (1 - 0.22)) < 0.01, 'cruising speed makes up the time lost at both ends');
  assert.equal(H.paceSpeed(0), 0);
  assert.equal(H.paceSpeed(0.5), 1);
  assert.equal(H.paceSpeed(1), 0);
  assert.ok(Math.abs(H.paceSpeed(0.11) - 0.5) < 1e-9);
});

test('the view dips once per footfall, eases in from rest and settles when the player stops', () => {
  const s = H.strideState();
  const dt = 1 / 60;
  let steps = 0, low = 0, high = 0, firstFrame = null;
  run(4, dt, () => {
    const g = H.stride(s, dt, 3.2);
    firstFrame ??= g;
    if (g.step) steps++;
    low = Math.min(low, g.y); high = Math.max(high, g.y);
    assert.ok(Math.abs(g.x) < 0.012 && Math.abs(g.roll) < 0.005);
  });
  assert.ok(Math.abs(firstFrame.y) < 0.002, 'no jolt on the first frame');
  assert.ok(steps >= 8 && steps <= 11, `${steps} footfalls in four seconds`);
  assert.ok(high - low > 0.015 && high - low < 0.03, 'about two centimetres of rise and fall');
  let runSteps = 0;
  const r = H.strideState();
  run(4, dt, () => { if (H.stride(r, dt, 3.2 * 1.8).step) runSteps++; });
  assert.ok(runSteps > steps, 'running quickens the cadence');
  let g;
  run(1.5, dt, () => { g = H.stride(s, dt, 0); assert.equal(g.step, false); });
  assert.ok(Math.abs(g.y) < 1e-3 && Math.abs(g.x) < 1e-3 && Math.abs(g.roll) < 1e-3);
});

test('arrival sway starts and ends at rest', () => {
  assert.equal(H.settle(0), 0);
  assert.equal(H.settle(0.9), 0);
  assert.equal(H.settle(-1), 0);
  let peak = 0;
  for (let t = 0; t < 0.9; t += 0.01) peak = Math.max(peak, Math.abs(H.settle(t)));
  assert.ok(peak > 0.3 && peak < 1);
  assert.ok(Math.abs(H.settle(0.89)) < 0.01);
});
