import { SIDE, sets, place, projected, streets, tiles, doors, starts, laneAt } from './studio-layout.js';
import { planWalk } from './studio-motion.js';

// The model, touch targets and pieces share the original 1072 × 1080 map space.
// Bounds run from the upper left corner of each room to its lower right.
export const BOUNDS = [
  [40, 46, 296, 310.6], [373.25, 118.6, 681.25, 349], [758.25, 46, 1017, 233.8],
  [40, 425.8, 373.25, 656.2], [758.25, 387.4, 1017, 579.4], [758.25, 617.8, 1017, 771.4],
  [40, 771.4, 334.75, 1024], [411.75, 733, 642.75, 1024], [719.75, 848.2, 1017, 1024]
];
// Keep the lower half of each room free for its name and current distance.
// Flat portraits, 3D pieces and zoom all use the same point.
const roomCentres = bounds => bounds.map(([x, y, right, bottom]) => [(x + right) / 2, y + (bottom - y) * .30]);
export const ROOMS = roomCentres(BOUNDS);
export const pawnOffset = (index, count) => (index - (count - 1) / 2) * (count === 6 ? .032 : .034);
export const PASSAGE = [8, null, 6, null, null, null, 2, null, 0];
// Keep the camera's lead-in and return in sync with the next turn or clue.
export const TURN_FOCUS_MS = 1850;
export const WALK_IN = 250, WALK_OUT = 440;
export function walkDuration(move, state) {
  const steps = move?.path?.length;
  if (!steps) return 0;
  if (state?.scene === 'studio') {
    const previous = state.players.map(p => p.id === move.player ? { ...p, pos: move.from } : p);
    return planWalk(move, state.players, previous)?.duration ?? 0;
  }
  return WALK_IN + (move.passage ? 600 : Math.min(1700, steps * 190)) + WALK_OUT;
}
const tile = (x, y) => 9 + x + 24 * y;
// A start belongs to a character, regardless of the seat that drew it.
export const STARTS = [tile(7, 24), tile(0, 17), tile(9, 0), tile(14, 0), tile(23, 6), tile(23, 19)];
const grid = new Map();
function aisle(x0, y0, x1, y1) {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) grid.set(tile(x, y), []);
  }
}
aisle(9, 0, 9, 0);
aisle(14, 0, 14, 0);
aisle(7, 1, 9, 1);
aisle(14, 1, 16, 1);
aisle(6, 2, 7, 7);
aisle(16, 2, 17, 7);
aisle(18, 5, 18, 5);
aisle(16, 6, 23, 6);
aisle(16, 7, 22, 7);
aisle(0, 7, 7, 7);
aisle(1, 8, 22, 8);
aisle(5, 9, 17, 9);
aisle(8, 10, 9, 16);
aisle(15, 10, 17, 15);
aisle(15, 14, 22, 14);
aisle(15, 16, 16, 16);
aisle(1, 16, 9, 16);
aisle(0, 17, 16, 17);
aisle(1, 18, 17, 18);
aisle(7, 19, 8, 23);
aisle(15, 19, 23, 19);
aisle(15, 20, 22, 20);
aisle(15, 21, 16, 23);
aisle(7, 24, 7, 24);
aisle(16, 24, 16, 24);

export const DOORS = [
  [[4, 7]], [[7, 5], [9, 8], [14, 8], [16, 5]], [[18, 5]],
  [[8, 12], [6, 16]], [[17, 9], [22, 14]], [[20, 14], [16, 16]],
  [[6, 18]], [[11, 17], [12, 17], [15, 20]], [[17, 20]]
];

// Breadth-first paths use orthogonal steps. Entering a room ends movement.
// Multiple people can share rooms but cannot walk through an occupied tile.
function findRoutes(grid, from, steps, blocked = []) {
  const paths = new Map();
  const seen = new Set([from, ...blocked.filter(p => p >= 9)]);
  const queue = [from];
  for (let i = 0; i < queue.length; i++) {
    const pos = queue[i];
    const path = paths.get(pos) || [];
    if (path.length >= steps) continue;
    for (const next of grid.get(pos) || []) {
      if (seen.has(next)) continue;
      seen.add(next);
      paths.set(next, [...path, next]);
      if (next >= 9) queue.push(next);
    }
  }
  return paths;
}

// Each room on the server can run a different board. Keep the movement graph
// and its projection together, without a global "current" map.
function makeMap(grid, bounds, rooms, starts, doors, originX, originY) {
  const tiles = [...grid.keys()];
  for (const point of tiles) {
    const steps = [point - 24, point + 24];
    if ((point - 9) % 24 > 0) steps.push(point - 1);
    if ((point - 9) % 24 < 23) steps.push(point + 1);
    grid.set(point, steps.filter(p => grid.has(p)));
  }
  const entrances = new Set();
  doors.forEach((points, room) => {
    const links = points.map(([x, y]) => tile(x, y));
    for (const p of links) {
      entrances.add(p);
      grid.get(p).push(room);
    }
    if (PASSAGE[room] != null) links.push(PASSAGE[room]);
    grid.set(room, links);
  });

  function coordinates(pos) {
    if (pos < 9) return [rooms[pos][0] / 1072, rooms[pos][1] / 1080];
    const x = (pos - 9) % 24;
    const y = Math.floor((pos - 9) / 24);
    return [(originX + 38.5 * x) / 1072, (originY + 38.4 * y) / 1080];
  }

  const routes = (from, steps, blocked) => findRoutes(grid, from, steps, blocked);
  const routeTo = (from, room, blocked) => routes(from, Infinity, blocked).get(room) || [];
  return {
    BOUNDS: bounds, ROOMS: rooms, STARTS: starts, DOORS: doors, TILES: tiles,
    ENTRANCES: entrances, coordinates, routes, routeTo
  };
}

const manor = makeMap(grid, BOUNDS, ROOMS, STARTS, DOORS, 84.5, 61);
export const { TILES, ENTRANCES, coordinates, routes, routeTo } = manor;

// Build the routes from the same floor plan that cuts the doorways and
// constructs the steps. Coordinates are projected only for the HTML layer.
function studioMap() {
  const graph = new Map(tiles.map(id => [id, []]));
  for (const { ids } of streets) {
    for (let i = 1; i < ids.length; i++) {
      graph.get(ids[i - 1]).push(ids[i]);
      graph.get(ids[i]).push(ids[i - 1]);
    }
  }
  doors.forEach((links, room) => {
    for (const pos of links) graph.get(pos).push(room);
    graph.set(room, PASSAGE[room] == null ? links : [...links, PASSAGE[room]]);
  });
  const coordinates = id => projected(place(id));
  const bounds = sets.map(({ bounds }) => bounds.map((n, i) => n * (i % 2 ? 1080 : 1072) / SIDE));
  const rooms = sets.map((_, i) => coordinates(i).map((n, axis) => n * (axis ? 1080 : 1072)));
  const routes = (from, steps, blocked) => findRoutes(graph, from, steps, blocked);
  const routeTo = (from, room, blocked) => routes(from, Infinity, blocked).get(room) || [];
  return {
    BOUNDS: bounds, ROOMS: rooms, STARTS: starts, DOORS: doors, TILES: tiles,
    ENTRANCES: new Set(doors.flat()), coordinates, routes, routeTo,
    side: SIDE, lane: laneAt,
    walks: streets.map(({ ids }) => ids.map(id => coordinates(id).map(n => Math.round(n * SIDE)).join(',')).join(' '))
  };
}

const studio = studioMap();
export const mapFor = scene => scene === 'studio' ? studio : manor;
