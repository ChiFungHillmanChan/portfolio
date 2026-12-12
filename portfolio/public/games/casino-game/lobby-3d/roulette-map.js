// roulette-map.js — pure mapping from the 2D roulette game's bet state
// (getAllBets() shape, see roulette/js/state/bet-state.js) to chip positions
// on the 3D table's printed felt. Geometry comes in as an argument: at
// runtime roulette-live.js passes CASINO.floor.ROULETTE_FELT (the exact
// constants the felt texture was printed with), node tests pass a fixture.
//
// Returned positions are felt-local metres (table-group space): x along the
// table's long axis (wheel at -x), z across it (dealer at -z), matching the
// felt canvas mapping canvas(0,0) → local(-FW/2, -FD/2).

// European wheel order — shared by boardStats cold-number ranking and any
// caller that needs pocket order (matches EU_WHEEL in roulette-table.js).
export const EU_WHEEL = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];

// "17-20" → [17, 20]; the US "00" token maps onto the single zero cell
// (the lobby floor prints a European layout).
const parseNums = (key) => String(key).split('-').map((t) => (t === '00' ? 0 : Number(t)));

// Tote-board statistics from a chronological spin list (latest LAST).
// Mirrors the 2D game's stats-state.js semantics exactly:
//   hot  = numbers that have hit, by hit count (getHotNumbers)
//   cold = spins since last hit, never-hit numbers count as the full
//          session length (spinsSinceHit init), empty until the first spin
//   high/low/odd/even = share of ALL spins (zero lands in neither bucket)
export function boardStats(spins, wheel) {
  const total = spins.length;
  const freq = new Map(), lastSeen = new Map();
  spins.forEach((n, i) => { freq.set(n, (freq.get(n) || 0) + 1); lastSeen.set(n, i); });
  const spinsSince = (n) => (lastSeen.has(n) ? total - 1 - lastSeen.get(n) : total);
  const pct = (fn) => (total === 0 ? null : Math.round((spins.filter((n) => n > 0 && fn(n)).length / total) * 100));
  return {
    total,
    last: spins.slice(-13).reverse(),
    hot: [...freq.entries()]
      .sort((a, b) => b[1] - a[1] || spinsSince(a[0]) - spinsSince(b[0]))
      .slice(0, 4).map(([n]) => n),
    cold: total === 0 ? [] : wheel.slice().sort((a, b) => spinsSince(b) - spinsSince(a)).slice(0, 4),
    high: pct((n) => n >= 19),
    low: pct((n) => n <= 18 && n >= 1),
    odd: pct((n) => n % 2 === 1),
    even: pct((n) => n % 2 === 0),
  };
}

export function betSpots(bets, G) {
  if (!bets || !G) return [];
  const gx = G.LX + G.ZERO_W, grx = G.RX - G.COL_W;
  const cellW = (grx - gx) / 12;
  const gridBottom = G.GY + 3 * G.ROW_H;
  const DY = gridBottom + G.ROW_GAP;
  const OY = DY + G.DOZEN_H + G.ROW_GAP;

  const spots = [];
  const push = (cx, cy, amount) => {
    if (!(amount > 0)) return;
    spots.push({ x: (cx / G.W) * G.FW - G.FW / 2, z: (cy / G.H) * G.FD - G.FD / 2, amount });
  };
  const numCenter = (n) => {
    if (n === 0) return [G.LX + G.ZERO_W / 2, G.GY + 1.5 * G.ROW_H];
    const col = Math.floor((n - 1) / 3), row = 2 - ((n - 1) % 3);
    return [gx + (col + 0.5) * cellW, G.GY + (row + 0.5) * G.ROW_H];
  };
  const centroid = (nums) => nums
    .map(numCenter)
    .reduce(([ax, ay], [cx, cy]) => [ax + cx / nums.length, ay + cy / nums.length], [0, 0]);
  const each = (obj, fn) => Object.entries(obj || {}).forEach(([k, amt]) => fn(k, amt));

  // inside bets — chips sit where a dealer would place them
  each(bets.straight, (k, amt) => push(...numCenter(k === '00' ? 0 : Number(k)), amt));
  // Zero spans three rows. Its shared border, not its centre, determines
  // the correct split/trio intersection for 0–1, 0–3 and both trios.
  const inside = (k, amt) => {
    const nums = parseNums(k);
    if (nums.includes(0)) push(gx, centroid(nums.filter(n => n !== 0))[1], amt);
    else push(...centroid(nums), amt);
  };
  each(bets.split, inside);
  each(bets.trio, inside);
  each(bets.corner, (k, amt) => push(...centroid(parseNums(k)), amt));
  each(bets.street, (k, amt) => {
    const col = Math.floor((parseNums(k)[0] - 1) / 3);
    push(gx + (col + 0.5) * cellW, gridBottom, amt);           // on the dozens-side line
  });
  each(bets.line, (k, amt) => {
    const col = Math.floor((parseNums(k)[0] - 1) / 3);
    push(gx + (col + 1) * cellW, gridBottom, amt);             // column boundary on the line
  });
  if (bets.firstFour > 0) push(gx, gridBottom, bets.firstFour); // 0 corner on the line
  if (bets.topLine > 0) push(gx, gridBottom, bets.topLine);

  // outside bets
  each(bets.column, (k, amt) => {
    const row = 3 - Number(k);                                  // column 1 = bottom canvas row
    push(grx + G.COL_W / 2, G.GY + (row + 0.5) * G.ROW_H, amt);
  });
  each(bets.dozen, (k, amt) => {
    push(gx + (Number(k) - 0.5) * ((grx - gx) / 3), DY + G.DOZEN_H / 2, amt);
  });
  const EVEN_ORDER = ['low', 'even', 'red', 'black', 'odd', 'high'];
  EVEN_ORDER.forEach((key, i) => {
    push(gx + (i + 0.5) * ((grx - gx) / 6), OY + G.EVEN_H / 2, bets[key]);
  });

  return spots;
}

// Keep each winning position paired with its own net payout multiplier.
export function settlementSpots({ losing, wins }, G) {
  const winningSpots = wins.map(({ type, key, amount, factor }) => {
    const wager = { [type]: key === null ? amount : { [key]: amount } };
    const [spot] = betSpots(wager, G);
    return spot ? { ...spot, factor } : null;
  }).filter(Boolean);
  return { losingSpots: betSpots(losing, G), winningSpots };
}

function racetrackHit(px, py, track, range) {
  const { lcx, rcx, cy, innerR, outerR, top, bottom, gap, dividers, calls } = track;
  const cx = Math.max(lcx, Math.min(rcx, px));
  const distance = Math.hypot(px - cx, py - cy);
  // A tap on the gold line between single-number groups and calls is ambiguous.
  if (distance > outerR || Math.abs(distance - innerR) < 1) return null;
  if (distance < innerR) {
    const fraction = (py - cy + innerR) / (2 * innerR);
    let section = 0;
    for (const d of dividers) {
      const boundary = d.top + (d.bottom - d.top) * fraction;
      if (Math.abs(px - boundary) < 1) return null;
      if (px > boundary) section++;
    }
    const { value, name, chips } = calls[section];
    return { type: 'call', value, label: name + ' · ' + chips + ' chips' };
  }

  let n;
  if (px >= lcx && px < rcx) {
    const { numbers, step } = py < cy ? top : bottom;
    if ((px - lcx) % step >= step - gap) return null;
    n = numbers[Math.floor((px - lcx) / step)];
  } else {
    // Left wedges run bottom to top, right wedges top to bottom.
    const left = px < lcx;
    const numbers = left ? track.left : track.right;
    const angle = Math.atan2(Math.abs(px - cx), left ? py - cy : cy - py);
    const wedge = Math.PI / numbers.length;
    if (Math.abs(angle - Math.round(angle / wedge) * wedge) * distance < 1) return null;
    n = numbers[Math.floor(angle / wedge)];
  }
  const label = n + ' and ' + range + ' neighbours each side · ' + (2 * range + 1) + ' chips';
  return { type: 'neighbour', value: String(n), label };
}

// Inverse of the felt print. A narrow border accepts split, corner, street
// and six-line bets. Gaps outside the print must never place a wager.
export function rouletteHit(x, z, G, neighbourRange = 2) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  const px = (x / G.FW + 0.5) * G.W, py = (z / G.FD + 0.5) * G.H;
  if (px < G.LX || px >= G.RX) return null;
  if (py < G.GY) return G.track ? racetrackHit(px, py, G.track, neighbourRange) : null;
  const left = G.LX + G.ZERO_W, right = G.RX - G.COL_W;
  const col = (px - left) * 12 / (right - left), row = (py - G.GY) / G.ROW_H;
  const make = (type, value, label) => ({ type, value: String(value), label: label || String(value) });
  const cornerDistance = Math.min(py - G.GY, G.GY + 3 * G.ROW_H - py);
  if (px < G.LX + 22 && (px - G.LX) / 22 + cornerDistance / 35 < 1) return null;
  const edgeX = Math.round(col), edgeY = Math.round(row);
  const vertical = Math.abs(col - edgeX) < 0.135 && edgeX >= 0 && edgeX < 12;
  const horizontal = Math.abs(row - edgeY) < 0.125 && edgeY > 0 && edgeY <= 3;
  if (row >= 3 && !(horizontal && (col >= 0 || vertical) && col < 12 && py < G.GY + 3 * G.ROW_H + G.ROW_GAP)) {
    if (col < 0 || col >= 12) return null;
    const dy = py - G.GY - 3 * G.ROW_H - G.ROW_GAP;
    if (dy >= 0 && dy < G.DOZEN_H) {
      const n = Math.floor(col / 4) + 1;
      return make('dozen', n, 'Dozen ' + n);
    }
    const oy = dy - G.DOZEN_H - G.ROW_GAP;
    if (oy < 0 || oy >= G.EVEN_H) return null;
    const i = Math.floor(col / 2);
    const key = ['low', 'even', 'red', 'black', 'odd', 'high'][i];
    return make(key, key, ['1 – 18', 'Even', 'Red', 'Black', 'Odd', '19 – 36'][i]);
  }
  const r = Math.min(2, Math.floor(row)), c = Math.floor(col);
  if (col >= 12) return make('column', 3 - r, 'Column ' + (3 - r));
  if (col < 0 && !vertical) return make('straight', 0);
  if (horizontal && edgeY === 3) {
    if (vertical && edgeX === 0) return make('firstFour', 'firstFour', '0 – 3');
    const start = 3 * (vertical ? edgeX - 1 : c) + 1;
    const key = Array.from({ length: vertical ? 6 : 3 }, (_, i) => start + i).join('-');
    return make(vertical ? 'line' : 'street', key);
  }
  if (vertical && !edgeX) {
    if (horizontal) return make('trio', [0, 3 - edgeY, 4 - edgeY].join('-'));
    return make('split', '0-' + (3 - r));
  }
  if (vertical && horizontal) {
    const a = 3 * edgeX - edgeY;
    return make('corner', [a, a + 1, a + 3, a + 4].join('-'));
  }
  if (horizontal) {
    const a = c * 3 + 3 - edgeY;
    return make('split', a + '-' + (a + 1));
  }
  if (vertical) {
    const a = edgeX * 3 - r;
    return make('split', a + '-' + (a + 3));
  }
  return make('straight', 3 * c + 3 - r);
}
