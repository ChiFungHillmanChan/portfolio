import { sets, place, mark, hatch, along, distance, risers, tread, floorHeight, landingRadius } from './studio-layout.js';

// Poses stay in floor space. A foot belongs to a contact until the other
// foot lands. Neither the camera nor the render frame rate moves the shoes.
const clamp = t => Math.max(0, Math.min(1, t));
const ease = t => {
  const f = clamp(t);
  return f * f * (3 - 2 * f);
};
const turn = a => Math.atan2(Math.sin(a), Math.cos(a));
const heading = (a, b) => Math.atan2(b.x - a.x, b.z - a.z);
const stance = 5.3;
const stride = 24;
const LANDING = 1.64;
const SILL = 2.35;
const contact = (p, lift = 0) => ({ ...p, h: p.h + lift });
const stepPoint = id => (id < 9 ? place(id) : { ...contact(place(id), LANDING), radius: landingRadius(place(id)) });

export function station(id, players = []) {
  const actor = players.find(p => p.id === id);
  if (!actor) return null;
  const row = players.filter(p => p.pos === actor.pos);
  const point = row.length > 1 ? mark(actor.pos, row.indexOf(actor), row.length) : stepPoint(actor.pos);
  return { ...point, crowded: row.length > 1 };
}

function through(room, stop, dest) {
  const r = sets[room];
  const gate = r.gates.find(g => g.stop === stop);
  if (!gate) throw new Error('No door on this side of the film set');
  const { front, side, insidePath, approach } = gate;
  const [sill] = insidePath;
  const path = [...approach, contact(sill, SILL)];
  if (dest.crowded) {
    // Approach from the open strip in front of a group. Do not walk
    // down the line of other detectives, even in a six person room.
    const z = dest.z + 35;
    const x = front ? sill.x : sill.x + (side === 'left' ? 22 : -22);
    if (!front) path.push({ ...sill, x });
    path.push({ ...sill, x, z }, { ...dest, z });
  } else {
    path.push(...insidePath.slice(1));
    if (front && Math.abs(sill.x - dest.x) > 22) path.push({ ...sill, z: dest.z });
  }
  return path;
}

// Only the two passage routes use a cut. A normal route includes every
// stone landing, a physical threshold and the turns inside the room.
function walkLines(move, start, end) {
  const ids = [move.from, ...move.path];
  const goal = ids.at(-1);
  if (move.passage) {
    const a = hatch(move.from),
      b = hatch(goal);
    return [
      [start, { ...start, z: a.z }, a],
      [b, { ...end, z: b.z }, { ...end, step: 1 }],
    ];
  }
  const line = [start];
  for (let i = 1; i < ids.length; i++) {
    const from = ids[i - 1],
      to = ids[i];
    if (from < 9) line.push(...through(from, to, start).reverse());
    if (to < 9) line.push(...through(to, from, end));
    line.push({ ...(i === ids.length - 1 ? end : stepPoint(to)), step: i });
  }
  return [line];
}

// Elevation changes above the landing trim are stairs. Split each flight
// at exactly the centres used to construct the physical treads.
function footfalls(line) {
  const points = [line[0]];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1],
      b = line[i];
    const length = distance(a, b);
    if (length < 0.01) continue;
    const stairs = Math.abs(a.h - b.h) >= 7;
    if (stairs) {
      const ground = p => ({ ...p, h: Math.round(p.h / 8) * 8 });
      const low = ground(a),
        high = ground(b);
      const n = risers(low, high);
      for (let j = 0; j <= n; j++) {
        const t = tread(low, high, j);
        const pad = j === 0 ? a : j === n ? b : null;
        const h = pad?.radius ? pad.h : floorHeight(low, high, t) + 0.38;
        points.push({ ...along(low, high, t), h, stair: true });
      }
    } else {
      const n = Math.ceil(length / stride);
      for (let j = 1; j < n; j++) {
        const p = along(a, b, j / n);
        // Don't perpetuate the height of the brass landing along a road.
        p.h = Math.floor(Math.min(a.h, b.h) / 8) * 8;
        if (a.radius || b.radius) p.h += 0.42;
        if (a.radius && distance(p, a) < a.radius * 0.92) p.h = a.h;
        if (b.radius && distance(p, b) < b.radius * 0.92) p.h = b.h;
        points.push(p);
      }
    }
    points.push(b);
  }

  // Unwrap headings before blending them. Space large direction changes
  // over two or three small planted pivots, including the turn to camera.
  const contacts = [];
  let yaw = 0,
    step = 0;
  function plant(p, angle) {
    contacts.push({ ...p, yaw: angle, step });
    yaw = angle;
  }
  for (let i = 0; i < points.length; i++) {
    const p = points[i],
      next = points[i + 1];
    const target = next ? heading(p, next) : 0;
    if (p.step != null) step = p.step;
    if (i === 0 || !next) plant(p, yaw);
    const delta = turn(target - yaw);
    const n = Math.ceil(Math.abs(delta) / 1.05);
    const original = yaw;
    if (next && !n && i > 0) plant(p, yaw);
    const lead = i && next ? 0.5 : 0;
    for (let j = 1; j <= n; j++) plant(p, original + (delta * (j - lead)) / n);
  }
  return contacts;
}

function foot(p, side) {
  return { x: p.x + side * stance * Math.cos(p.yaw), z: p.z - side * stance * Math.sin(p.yaw), h: p.h, yaw: p.yaw };
}

export function standingPose(p) {
  const body = { ...p, yaw: 0 };
  return { ...body, feet: [foot(body, -1), foot(body, 1)], swing: 0, sway: 0, rise: 0, drive: 0, look: 0 };
}

// When a detective joins or leaves a row, neighbours give way with two
// short lateral steps. The outside shoe moves first, then the inside one.
export function makeSpace(from, to, t) {
  const p = standingPose(along(from, to, ease(t)));
  const lead = to.x > from.x ? 1 : -1;
  for (const [j, side] of [-1, 1].entries()) {
    const f = clamp(t * 2 - (side === lead ? 0 : 1));
    const lift = Math.sin(f * Math.PI) ** 2;
    p.feet[j].x = from.x + (to.x - from.x) * ease(f) + side * stance;
    p.feet[j].h += lift * 3.8;
    p.sway -= lift * side;
    p.rise += lift * 0.68;
  }
  p.look = lead * 0.32 * Math.sin(t * Math.PI);
  return p;
}

export function stridePose(contacts, clock) {
  const last = contacts.length - 1;
  const i = Math.min(last, Math.max(0, Math.floor(clock)));
  const f = clamp(clock - i);
  const a = contacts[Math.max(0, i - 1)],
    b = contacts[i],
    c = contacts[Math.min(last, i + 1)];
  // A quadratic B-spline keeps the pelvis continuous at each change of
  // support, while the anchor foot is completely still in world space.
  const blend = k => b[k] + 0.5 * ((a[k] - b[k]) * (1 - f) ** 2 + (c[k] - b[k]) * f * f);
  const drive = Math.min(1, ((1 - f) * distance(a, b) + f * distance(b, c)) / 15);
  const swing = i % 2 ? 1 : -1;
  const up = Math.sin(f * Math.PI);
  const feet = [-1, 1].map(side => {
    if (side === swing) return foot(b, side);
    const from = foot(a, side),
      to = foot(c, side);
    const t = ease(f);
    const p = along(from, to, t);
    const lift = 4.5 + drive + 0.23 * Math.abs(a.h - c.h);
    p.h += lift * up * up;
    p.yaw = a.yaw + (c.yaw - a.yaw) * t;
    return p;
  });
  const yaw = blend('yaw');
  const sway = up * up * swing;
  // Shoulders counter-rotate with the stride. Head anticipates the next turn.
  const forward = p => p.x * Math.sin(yaw) + p.z * Math.cos(yaw);
  return {
    x: blend('x') + sway * 0.95 * Math.cos(yaw),
    z: blend('z') - sway * 0.95 * Math.sin(yaw),
    h: blend('h'),
    yaw,
    feet,
    step: b.step,
    swing: Math.max(-1, Math.min(1, (forward(feet[1]) - forward(feet[0])) / 23)),
    sway,
    rise: up * up * (0.53 + drive * 0.83),
    drive,
    look: Math.max(-0.45, Math.min(0.45, (c.yaw - yaw) * 0.6)),
  };
}

// Share timing with the solo host. The next bot never asks a question
// halfway up the stairs. Saved snapshots only need the logical path.
export function planWalk(move, players = [], previous = []) {
  if (!move?.path?.length || move.from == null) return null;
  const goal = move.path.at(-1);
  const from = station(move.player, previous) ?? stepPoint(move.from);
  const to = station(move.player, players) ?? stepPoint(goal);
  const legs = walkLines(move, from, to).map(footfalls);
  const gates = [];
  if (!move.passage) {
    if (move.from < 9) gates.push(sets[move.from].gates.find(g => g.stop === move.path[0]));
    if (goal < 9) gates.push(sets[goal].gates.find(g => g.stop === (move.path.at(-2) ?? move.from)));
  }
  const count = legs.reduce((n, line) => n + line.length, 0);
  const bot = players.find(p => p.id === move.player)?.bot;
  const speed = bot ? 0.83 : 1;
  // A long throw can contain two flights of stairs and two doors. Keep
  // enough time for the knee to bend even on the longest possible throw.
  const period = Math.max(146, 125 + 1218 / count) * speed;
  const walkTime = period * count;
  const lead = 360,
    cut = move.passage ? 530 : 0,
    hold = (goal < 9 ? 640 : 180) * speed,
    pull = 485;
  const arrival = lead + walkTime + cut;
  const firstOutside = legs[0].findIndex(p => p.step > 0);
  const clearOfDoor = lead + (firstOutside < 0 ? legs[0].length : firstOutside) * period;
  const duration = Math.round(arrival + hold + pull);
  function sample(ms) {
    let t = Math.max(0, ms - lead);
    let part = 0,
      fade = 0;
    const out = t - legs[0].length * period;
    if (cut && out > 0) {
      fade = ease(Math.min(out, cut - out) / (cut * 0.42));
      if (out >= cut * 0.5) {
        part = 1;
        t = Math.max(0, out - cut);
      }
    }
    const tick = t / period;
    const pose = stridePose(legs[part], tick);
    // Ease towards a side view on a flight so the leading knee and the
    // height of the next step are visible, then straighten for the doorway.
    let gap = 5;
    for (let j = Math.max(0, Math.floor(tick) - 5); j < Math.min(legs[part].length, tick + 6); j++) {
      if (legs[part][j].stair) gap = Math.min(gap, Math.abs(tick - j - 0.5));
    }
    const stairs = ease((5 - gap) / 3.5);
    return {
      pose,
      fade,
      part,
      stairs,
      approach: ease(ms / lead),
      returnToBoard: ease((ms - arrival - hold) / pull),
      landed: ease((ms - arrival + period * 2) / (period * 2 + hold * 0.72)),
      done: ms >= duration,
    };
  }
  return { legs, gates, duration, arrival, lead, period, sample, from, to, goal, clearOfDoor };
}
