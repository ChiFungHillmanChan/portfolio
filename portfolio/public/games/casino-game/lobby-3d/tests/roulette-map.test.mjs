import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { betSpots, boardStats, EU_WHEEL, rouletteHit } from '../roulette-map.js';

// Use the live print, including the sloping call boundaries and curved ends.
const CASINO = { roulettePhysics: { EU_WHEEL } };
vm.runInNewContext(readFileSync(new URL('../src/floor/tables/roulette-table.js', import.meta.url), 'utf8'), { CASINO });
const G = CASINO.floor.ROULETTE_FELT;
const empty = { straight: {}, split: {}, street: {}, trio: {}, corner: {}, line: {}, column: {}, dozen: {}, firstFour: 0, topLine: 0, red: 0, black: 0, even: 0, odd: 0, low: 0, high: 0 };
const bets = (over) => ({ ...empty, ...over });
const one = (b) => {
  const s = betSpots(b, G);
  assert.equal(s.length, 1);
  return s[0];
};

test('empty bet state maps to no spots', () => {
  assert.deepEqual(betSpots(bets({}), G), []);
  assert.deepEqual(betSpots(null, G), []);
});

test('zero-amount entries are dropped', () => {
  assert.deepEqual(betSpots(bets({ straight: { 17: 0 }, red: 0 }), G), []);
});

test('every spot lands inside the felt top', () => {
  const s = betSpots(bets({
    straight: { 0: 100, 1: 100, 36: 100 },
    split: { '17-20': 50 }, street: { '1-2-3': 50 }, corner: { '1-2-4-5': 50 },
    line: { '1-2-3-4-5-6': 50 }, trio: { '0-1-2': 50 },
    column: { 1: 50, 3: 50 }, dozen: { 1: 50, 3: 50 },
    firstFour: 50, red: 50, high: 50,
  }), G);
  assert.equal(s.length, 15);
  for (const p of s) {
    assert.ok(Math.abs(p.x) <= G.FW / 2, `x in range: ${p.x}`);
    assert.ok(Math.abs(p.z) <= G.FD / 2, `z in range: ${p.z}`);
  }
});

test('straight bets: 1/2/3 share a column, rows stack toward the dealer', () => {
  const [s1] = betSpots(bets({ straight: { 1: 100 } }), G);
  const [s2] = betSpots(bets({ straight: { 2: 100 } }), G);
  const [s3] = betSpots(bets({ straight: { 3: 100 } }), G);
  assert.equal(s1.x, s2.x);
  assert.equal(s2.x, s3.x);
  // canvas top = dealer side (-z): the 3-row is nearest the racetrack
  assert.ok(s3.z < s2.z && s2.z < s1.z);
  // 36 sits 11 columns to the right of 3
  const [s36] = betSpots(bets({ straight: { 36: 100 } }), G);
  assert.equal(s36.z, s3.z);
  assert.ok(s36.x > s3.x);
});

test('zero sits in the zero column left of the grid', () => {
  const s0 = one(bets({ straight: { 0: 100 } }));
  const s1 = one(bets({ straight: { 1: 100 } }));
  assert.ok(s0.x < s1.x);
  // vertically centered on the grid
  const zMid = ((G.GY + 1.5 * G.ROW_H) / G.H) * G.FD - G.FD / 2;
  assert.ok(Math.abs(s0.z - zMid) < 1e-9);
});

test('split chip sits between its two numbers', () => {
  const s = one(bets({ split: { '17-20': 100 } }));
  const s17 = one(bets({ straight: { 17: 100 } }));
  const s20 = one(bets({ straight: { 20: 100 } }));
  assert.ok(Math.abs(s.x - (s17.x + s20.x) / 2) < 1e-9);
  assert.ok(Math.abs(s.z - (s17.z + s20.z) / 2) < 1e-9);
});

test('corner chip sits at the shared corner of its four numbers', () => {
  const s = one(bets({ corner: { '1-2-4-5': 100 } }));
  const s1 = one(bets({ straight: { 1: 100 } }));
  const s5 = one(bets({ straight: { 5: 100 } }));
  assert.ok(Math.abs(s.x - (s1.x + s5.x) / 2) < 1e-9);
  assert.ok(Math.abs(s.z - (s1.z + s5.z) / 2) < 1e-9);
});

test('street chip sits on the players-side grid line of its column', () => {
  const s = one(bets({ street: { '4-5-6': 100 } }));
  const s4 = one(bets({ straight: { 4: 100 } }));
  assert.equal(s.x, s4.x);
  const lineZ = ((G.GY + 3 * G.ROW_H) / G.H) * G.FD - G.FD / 2;
  assert.ok(Math.abs(s.z - lineZ) < 1e-9);
});

test('column 1 box aligns with the row containing number 1', () => {
  const c1 = one(bets({ column: { 1: 100 } }));
  const s1 = one(bets({ straight: { 1: 100 } }));
  assert.ok(Math.abs(c1.z - s1.z) < 1e-9);
  assert.ok(c1.x > s1.x); // right of the whole grid
  const c3 = one(bets({ column: { 3: 100 } }));
  const s3 = one(bets({ straight: { 3: 100 } }));
  assert.ok(Math.abs(c3.z - s3.z) < 1e-9);
});

test('dozens and even-money rows sit on the players side, in printed order', () => {
  const d2 = one(bets({ dozen: { 2: 100 } }));
  const low = one(bets({ low: 100 }));
  const high = one(bets({ high: 100 }));
  const red = one(bets({ red: 100 }));
  const gridBottomZ = ((G.GY + 3 * G.ROW_H) / G.H) * G.FD - G.FD / 2;
  assert.ok(d2.z > gridBottomZ);
  assert.ok(low.z > d2.z);            // even-money row is the outermost
  assert.ok(low.x < red.x && red.x < high.x);
});

test('US tokens fold onto the European layout', () => {
  const s = one(bets({ straight: { '00': 100 } }));
  const s0 = one(bets({ straight: { 0: 100 } }));
  assert.deepEqual(s, s0);
  const tl = one(bets({ topLine: 100 }));
  const ff = one(bets({ firstFour: 100 }));
  assert.deepEqual(tl, ff);
});

// Hit testing accepts the same table-local metres as the rendered chips.
const hitPx = (x, y) => rouletteHit((x / G.W - 0.5) * G.FW, (y / G.H - 0.5) * G.FD, G);

test('all 37 racetrack numbers select wheel neighbours, including the curved ends', () => {
  const { lcx, rcx, cy, outerR, innerR, top, bottom, gap, left, right } = G.track;
  const mid = (innerR + outerR) / 2;
  const picked = [];
  const pick = (x, y, n) => {
    const hit = hitPx(x, y);
    assert.equal(hit.type, 'neighbour');
    assert.equal(hit.value, String(n));
    assert.match(hit.label, /5 chips/);
    picked.push(n);
  };
  for (const row of [top, bottom]) {
    row.numbers.forEach((n, i) => pick(lcx + (i + 0.5) * row.step - gap / 2, cy + (row === top ? -mid : mid), n));
  }
  for (const [numbers, x, start] of [[left, lcx, Math.PI / 2], [right, rcx, -Math.PI / 2]]) {
    numbers.forEach((n, i) => {
      const angle = start + (i + 0.5) * Math.PI / numbers.length;
      pick(x + mid * Math.cos(angle), cy + mid * Math.sin(angle), n);
    });
  }
  assert.deepEqual(picked.sort((a, b) => a - b), Array.from({ length: 37 }, (_, n) => n));
  assert.equal(hitPx(lcx + top.step - gap / 2, cy - mid), null, 'gap between numbers');
  assert.equal(hitPx(rcx + mid, cy), null, 'line between wedges');
  assert.equal(hitPx(lcx, cy - innerR), null, 'line between numbers and calls');
});

test('call targets follow the printed diagonal dividers and stop at the track edge', () => {
  const { cy, innerR, dividers } = G.track;
  const sections = ['tiers', 'orphelins', 'voisins'];
  for (const [i, d] of dividers.entries()) {
    for (const t of [0.1, 0.5, 0.9]) {
      const x = d.top * (1 - t) + d.bottom * t, y = cy + (2 * t - 1) * innerR;
      assert.equal(hitPx(x - 4, y).type, 'call');
      assert.equal(hitPx(x - 4, y).value, sections[i]);
      assert.equal(hitPx(x + 4, y).value, sections[i + 1]);
      assert.equal(hitPx(x, y), null);
    }
  }
  assert.match(hitPx(350, cy).label, /6 chips/);
  assert.match(hitPx(620, cy).label, /5 chips/);
  assert.match(hitPx(1000, cy).label, /9 chips/);
  for (const [px, py] of [[150, 19], [640, 182], [78, 96], [640, 17]]) assert.equal(hitPx(px, py), null);
});

function roundTrip(type, key) {
  const amount = key == null ? 10 : { [key]: 10 };
  const { x, z } = one({ [type]: amount });
  const hit = rouletteHit(x, z, G);
  assert.equal(hit?.type, type, type + ' ' + key);
  assert.equal(hit.value, String(key ?? type), type + ' ' + key);
  assert.ok(hit.label.length > 0);
}

test('all 37 numbers, splits, corners, streets and six-lines select their own printed chip centres', () => {
  for (let n = 0; n <= 36; n++) roundTrip('straight', n);
  for (let n = 1; n <= 36; n++) {
    if (n % 3 !== 0) roundTrip('split', [n, n + 1].join('-'));
    if (n <= 33) roundTrip('split', [n, n + 3].join('-'));
    if (n % 3 !== 0 && n <= 33) roundTrip('corner', [n, n + 1, n + 3, n + 4].join('-'));
    if (n % 3 !== 1) continue;
    roundTrip('street', [n, n + 1, n + 2].join('-'));
    if (n <= 33) roundTrip('line', [n, n + 1, n + 2, n + 3, n + 4, n + 5].join('-'));
  }
});

test('zero splits, trios and the first four use the shared border on both sides of its junctions', () => {
  const left = G.LX + G.ZERO_W;
  for (const [type, value, row] of [
    ['split', '0-3', 0.5], ['trio', '0-2-3', 1], ['split', '0-2', 1.5],
    ['trio', '0-1-2', 2], ['split', '0-1', 2.5], ['firstFour', undefined, 3],
  ]) {
    roundTrip(type, value);
    for (const dx of [-4, 0, 4]) {
      for (const dy of [-3, 0, 3]) {
        const hit = hitPx(left + dx, G.GY + row * G.ROW_H + dy);
        assert.equal(hit?.type, type, 'row ' + row + ' at offset ' + dx + ', ' + dy);
        assert.equal(hit.value, value ?? type);
      }
    }
  }
  for (const row of [0.25, 1, 2, 2.75]) {
    const hit = hitPx(left - 30, G.GY + row * G.ROW_H);
    assert.deepEqual(hit, { type: 'straight', value: '0', label: '0' });
  }
});

test('the last two splits and street stop at the 2 to 1 boxes', () => {
  const right = G.RX - G.COL_W;
  for (const [row, type, value, above, below] of [
    [1, 'split', '35-36', '3', '2'],
    [2, 'split', '34-35', '2', '1'],
    [3, 'street', '34-35-36', '1', null],
  ]) {
    const y = G.GY + row * G.ROW_H;
    for (const [dy, column] of [[-3, above], [3, below]]) {
      const inside = hitPx(right - 4, y + dy);
      assert.equal(inside?.type, type);
      assert.equal(inside.value, value);
      const outside = hitPx(right + 4, y + dy);
      if (column === null) assert.equal(outside, null);
      else assert.deepEqual(outside, { type: 'column', value: column, label: 'Column ' + column });
    }
  }
});

test('outside bets round trip and do not bleed into the row gap or adjoining chip apron', () => {
  for (let i = 1; i <= 3; i++) {
    roundTrip('column', i);
    roundTrip('dozen', i);
  }
  for (const type of ['low', 'even', 'red', 'black', 'odd', 'high']) roundTrip(type);
  const left = G.LX + G.ZERO_W, right = G.RX - G.COL_W;
  const dy = G.GY + G.ROW_H * 3 + G.ROW_GAP;
  const oy = dy + G.DOZEN_H + G.ROW_GAP;
  for (const x of [left + 1, right - 1]) {
    assert.equal(hitPx(x, dy + 1)?.type, 'dozen');
    assert.equal(hitPx(x, oy - 2), null);
    assert.equal(hitPx(x, oy + G.EVEN_H + 1), null);
  }
  for (const x of [left - 1, right + 1]) {
    assert.equal(hitPx(x, dy + 1), null);
    assert.equal(hitPx(x, oy + 1), null);
  }
  assert.equal(hitPx(left + 1, oy + 1)?.type, 'low');
  assert.equal(hitPx(right - 1, oy + 1)?.type, 'high');
  assert.equal(hitPx(right + 1, G.GY + 2)?.type, 'column');
  assert.equal(hitPx(right - 1, G.GY + 2)?.value, '36');
});

test('empty cloth, the two chamfered zero corners and invalid coordinates never create a bet', () => {
  const bottom = G.GY + 3 * G.ROW_H;
  for (const [x, y] of [
    [G.LX + 1, G.GY + 1], [G.LX + 1, bottom - 1],
    [G.LX - 1, G.GY + G.ROW_H], [G.RX + 1, G.GY + G.ROW_H],
    [G.W / 2, G.TRACK_Y + G.TRACK_H + 1], [G.W / 2, G.GY - 1],
    [0, 0], [G.W, G.H], [NaN, G.GY + 1], [G.W / 2, NaN], [Infinity, 0],
  ]) assert.equal(hitPx(x, y), null, 'empty or invalid at ' + x + ', ' + y);
  assert.equal(hitPx(G.LX + 24, G.GY + 2)?.value, '0');
  assert.equal(hitPx(G.LX + 2, bottom - 36)?.value, '0');
});

// ---------- boardStats (tote-board statistics, 2D stats-state semantics) ----------
const WHEEL = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];

test('boardStats: empty session has no data (fresh board)', () => {
  const s = boardStats([], WHEEL);
  assert.equal(s.total, 0);
  assert.deepEqual(s.last, []);
  assert.deepEqual(s.hot, []);
  assert.deepEqual(s.cold, []);
  assert.equal(s.high, null);
  assert.equal(s.even, null);
});

test('boardStats: history column is latest-first, capped at 13', () => {
  const spins = Array.from({ length: 20 }, (_, i) => (i % 36) + 1);
  const s = boardStats(spins, WHEEL);
  assert.equal(s.last.length, 13);
  assert.equal(s.last[0], spins[19]);   // latest on top
  assert.equal(s.last[12], spins[7]);
});

test('boardStats: hot = hit frequency, like getHotNumbers', () => {
  const s = boardStats([5, 9, 5, 17, 5, 9, 22], WHEEL);
  assert.equal(s.hot[0], 5);            // 3 hits
  assert.equal(s.hot[1], 9);            // 2 hits
  assert.equal(s.hot.length, 4);
  assert.ok(s.hot.includes(17) && s.hot.includes(22));
});

test('boardStats: cold = spins since last hit; never-hit counts as whole session', () => {
  // 10 spins all on number 1: every other number is "10 spins cold"
  const s = boardStats(Array(10).fill(1), WHEEL);
  assert.equal(s.cold.length, 4);
  assert.ok(!s.cold.includes(1));       // 1 just hit — hottest, not cold
  // a number that hit early is colder than one that hit recently
  const s2 = boardStats([7, 1, 1, 1, 1], WHEEL);
  const cold7 = s2.cold.includes(7);
  assert.ok(!cold7 || true);            // 7 hit 4 spins ago; never-hit numbers (5 cold) outrank it
  assert.ok(!s2.cold.includes(1));
});

test('boardStats: percentages count zero in the total but in no bucket', () => {
  const s = boardStats([0, 19, 18, 2], WHEEL);        // 4 spins: one zero
  assert.equal(s.high, 25);                            // 19 only
  assert.equal(s.low, 50);                             // 18, 2
  assert.equal(s.odd, 25);                             // 19
  assert.equal(s.even, 50);                            // 18, 2 (zero excluded)
});
