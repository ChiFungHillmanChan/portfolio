// The plan is shared by the room engine, the scenery, the actors and HTML.
// x,z measure the floor, h measures height. Only the orthographic overview
// uses paper coordinates. A tracking shot is free to change its angle.
export const SIDE = 1254;
export const TILT = 15 / Math.hypot(15, 10);
export const LIFT = Math.sqrt(1 - TILT * TILT);
export const GATE = 66;
export const at = (x, v, h = 0) => ({ x, z: (v + h * LIFT) / TILT, h });
export const projected = p => [p.x / SIDE, (p.z * TILT - p.h * LIFT) / SIDE];
export const distance = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);
export const along = (a, b, t) => ({
  x: a.x + (b.x - a.x) * t,
  z: a.z + (b.z - a.z) * t,
  h: a.h + (b.h - a.h) * t,
});

// The lower part of every set is an open promenade. Fixtures belong behind
// this line, outside the side aisles or beyond the front of the set.
function set(left, top, right, bottom, row, h) {
  const rear = at(left, top, h),
    front = at(right, bottom, h);
  const stand = at((left + right) / 2, row, h);
  return {
    left,
    right,
    rear: rear.z,
    front: front.z,
    h,
    stand,
    width: right - left,
    depth: front.z - rear.z,
    bounds: [left, top - 33, right, bottom + 23],
    gates: [],
  };
}
export const sets = [
  set(31, 104, 343, 347, 282, 96), // Mahjong
  set(485, 73, 778, 245, 198, 96), // Café
  set(926, 129, 1223, 427, 353, 96), // Karaoke
  set(26, 437, 310, 674, 612, 48), // Inn
  set(466, 406, 778, 586, 533, 48), // Studio lobby
  set(934, 527, 1226, 769, 704, 48), // Cabaret
  set(27, 873, 314, 1100, 1038, 0), // Market
  set(468, 850, 785, 1083, 1018, 0), // Training hall
  set(938, 922, 1220, 1127, 1063, 0), // Rooftop
];

export const tiles = [];
export const streets = [];
const stops = new Map();
const lanes = new Map();
function walk(lane, ...points) {
  const ids = points.map(p => {
    if (typeof p === 'number') return p;
    // Keep the stop IDs and the ends of every street stable across saved games.
    const id = 1000 + tiles.length;
    tiles.push(id);
    stops.set(id, at(...p));
    lanes.set(id, lane);
    return id;
  });
  streets.push({ lane, ids });
  return ids;
}
export const laneAt = id => lanes.get(id);
export const place = id => (id < 9 ? sets[id].stand : stops.get(id));

const west = walk(
  'west',
  [395, 98, 96],
  [408, 166, 96],
  [426, 230, 96],
  [406, 298, 96],
  [382, 372, 72],
  [369, 448, 48],
  [376, 520, 48],
  [390, 590, 48],
  [370, 655, 48],
  [336, 726, 48],
  [352, 794, 24],
  [394, 852, 0],
  [403, 917, 0],
  [383, 982, 0],
  [379, 1050, 0],
  [404, 1118, 0],
  [336, 1157, 0],
  [256, 1187, 0]
);
const east = walk(
  'east',
  [859, 94, 96],
  [835, 159, 96],
  [841, 222, 96],
  [868, 284, 96],
  [868, 343, 96],
  [863, 399, 96],
  [841, 473, 72],
  [838, 547, 48],
  [858, 616, 48],
  [868, 683, 48],
  [849, 753, 48],
  [886, 808, 24],
  [941, 860, 0],
  [879, 918, 0],
  [856, 982, 0],
  [856, 1048, 0],
  [827, 1110, 0],
  [886, 1163, 0],
  [963, 1194, 0]
);
walk('terrace', west[2], [487, 295, 96], [557, 310, 96], [631, 317, 96], [704, 310, 96], [777, 293, 96], east[2]);
const carpet = walk(
  'carpet',
  west[7],
  [470, 643, 48],
  [538, 665, 48],
  [609, 663, 48],
  [677, 696, 48],
  [722, 747, 48],
  [784, 761, 48],
  east[10]
);
const steps = walk('carpet', carpet[4], [717, 639, 48], [791, 629, 48], east[8]);
const pier = walk(
  'pier',
  west[15],
  [483, 1148, 0],
  [554, 1178, 0],
  [625, 1188, 0],
  [698, 1176, 0],
  [764, 1142, 0],
  east[16]
);
const inn = walk('west', west[9], [267, 745, 48], [197, 756, 48]);
const stage = walk('east', east[12], [1016, 845, 24], [1095, 853, 24]);

export const starts = [west.at(-1), inn.at(-1), west[0], east[0], stage.at(-1), east.at(-1)];
// A gateway cuts the wall, supplies its own landing and gives the walker
// a path perpendicular to the threshold on both arrival and departure.
function gate(index, stop, side, coordinate) {
  const room = sets[index];
  const front = side === 'front';
  const x = front ? coordinate : room[side];
  const z = front ? room.front : at(x, coordinate, room.h).z;
  const across = front ? 0 : side === 'left' ? 1 : -1;
  const inward = d => ({ x: x + d * across, z: front ? z - d : z, h: room.h });
  const outside = place(stop);
  const approach = !front || Math.abs(outside.x - x) < 21 ? [] : [inward(-31)];
  const inside = inward(34);
  const insidePath = [inward(0), inside];
  if (!front && Math.abs(inside.z - room.stand.z) > 8) insidePath.push({ ...inside, z: room.stand.z });
  room.gates.push({ index, stop, side, front, x, z, h: room.h, approach, insidePath });
}
gate(0, west[1], 'right', 166);
gate(0, west[3], 'right', 298);
gate(1, west[2], 'left', 205);
gate(1, east[2], 'right', 205);
gate(2, east[3], 'left', 284);
gate(2, east[5], 'left', 390);
gate(3, west[6], 'right', 520);
gate(3, inn[1], 'front', 263);
gate(4, carpet[1], 'front', 514);
gate(4, carpet[3], 'front', 609);
gate(4, steps[1], 'front', 716);
gate(4, east[7], 'right', 527);
gate(5, east[8], 'left', 616);
gate(5, stage[1], 'front', 1016);
gate(6, west[13], 'right', 982);
gate(6, west[16], 'front', 257);
gate(7, west[12], 'left', 917);
gate(7, east[13], 'right', 918);
gate(7, pier[1], 'front', 525);
gate(8, east[15], 'left', 1048);
gate(8, east[17], 'front', 986);

export const doors = sets.map(room => room.gates.map(g => g.stop));
export const links = streets.flatMap(({ ids, lane }) =>
  ids.slice(1).map((id, i) => ({
    a: place(ids[i]),
    b: place(id),
    lane,
  }))
);
export const thresholds = sets.flatMap(room =>
  room.gates.flatMap(gate => {
    const path = [place(gate.stop), ...gate.approach, gate.insidePath[0]];
    return path.slice(1).map((b, i) => ({ a: path[i], b, gate }));
  })
);

// Centre each riser between two landings. Both shoe soles and stone treads
// sample this function. Reversing the edge also reverses the staircase.
export const risers = (a, b) => Math.round(Math.abs(a.h - b.h) / 8);
export const stairLandings = new Set(
  [...links, ...thresholds].filter(({ a, b }) => risers(a, b)).flatMap(({ a, b }) => [a, b])
);
export const landingRadius = p => (stairLandings.has(p) ? 18.5 : 24);
// Reserve a flat half landing before the first and after the final rise.
export function tread(a, b, j) {
  const pad = 12 / distance(a, b);
  return pad + (j * (1 - 2 * pad)) / risers(a, b);
}
export function floorHeight(a, b, f) {
  const n = risers(a, b);
  if (!n) return a.h;
  const pad = tread(a, b, 0);
  const step = Math.round(((f - pad) / (1 - 2 * pad)) * n);
  return a.h + (Math.max(0, Math.min(n, step)) * (b.h - a.h)) / n;
}

// Six actors fit on the same unobstructed strip. The camera and the
// accessibility overlay use the projected centre of that same strip.
export function mark(id, slot = 0, count = 1) {
  const p = place(id);
  return count === 1 || id >= 9 ? p : { ...p, x: p.x + (slot - (count - 1) / 2) * 34.5 };
}

// The hidden flights and goods lifts leave the built set underground.
export const passageEnds = [0, 2, 6, 8];
export function hatch(id) {
  const r = sets[id];
  return { x: id === 0 || id === 6 ? r.left + 43 : r.right - 43, z: r.stand.z + 35, h: r.h };
}
