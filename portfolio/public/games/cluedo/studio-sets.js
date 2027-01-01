import {
  at,
  sets,
  SIDE,
  TILT,
  GATE,
  links,
  thresholds,
  starts,
  tiles,
  doors,
  place,
  risers,
  landingRadius,
  tread,
  distance,
  laneAt,
} from './studio-layout.js';
import { group, random, surface, tau, workshop, ease } from './studio-craft.js';
import { dressRoom } from './studio-props.js';
import { slate, harbour } from './studio-harbour.js';

const gold = '#e6b152',
  inlay = '#ffda84',
  teak = '#672b23',
  walnut = '#39202a';
const pearl = '+#fff2b5';
const rooms = [
  ['#07554d', '#e3ca98', '#0a8263', '#e4ad50'], // jade, ivory
  ['#14635c', '#fcf0ce', '#377e76', '#81e9d7'], // tea shop tiles
  ['#6e195f', '#1a163b', '#552567', '#fd67ce'], // karaoke
  ['#ac3317', '#683020', '#b96237', '#ffad39'], // inn
  ['#961521', '#e8c187', '#61393a', '#ffd23d'], // cinema
  ['#862330', '#a64429', '#d89750', '#fa6051'], // cabaret
  ['#287583', '#4c9199', '#80b2a9', '#7df1e3'], // fish market
  ['#88472b', '#b76530', '#e1a45b', '#f6bd55'], // training hall
  ['#457388', '#887478', '#ad8d79', '#55c9ed'], // rooftop
];

function floorTexture(T, id, w, d, rng, contacts) {
  const [, light, dark, lamp] = rooms[id];
  return surface(T, 768, 768, ctx => {
    ctx.scale(768 / w, 768 / d);
    const rectangle = (x, y, dx, dy, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, dx, dy);
    };
    function trim(x, y, dx, dy, width, color) {
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.strokeRect(x, y, dx, dy);
    }
    function glow(x, y, rx, ry, color, blend = 'source-over') {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(rx, ry);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      g.addColorStop(0, color);
      g.addColorStop(1, color.slice(0, 7) + '00');
      ctx.globalCompositeOperation = blend;
      rectangle(-1, -1, 2, 2, g);
      ctx.restore();
    }
    rectangle(0, 0, w, d, '#362633');
    if ([3, 5, 7].includes(id)) {
      // Stagger real board lengths and vary the direction of the grain.
      for (let y = 0; y < d; y += 14) {
        for (let x = -rng() * 68; x < w; ) {
          const dx = 59 + rng() * 55;
          rectangle(x, y, dx - 0.55, 13.45, dark);
          ctx.globalAlpha = 0.25 + 0.55 * rng();
          rectangle(x, y, dx - 0.55, 13.45, light);
          ctx.globalAlpha = 1;
          rectangle(x + 0.8, y + 0.3, dx - 2, 0.7, '#ffe5b03b');
          for (let i = 0; i < 22; i++) {
            rectangle(x + dx * rng() * 0.7, y + rng() * 13, dx * rng() * 0.29, 0.35, i % 2 ? '#45160f46' : '#ffc9773a');
          }
          x += dx;
        }
      }
    } else {
      const count = [11, 12, 10, 0, 10, 0, 16, 0, 8][id];
      const tile = w / count;
      const checker = [0, 1, 4].includes(id);
      for (let i = 0; i < count; i++) {
        for (let j = 0; j < d / tile; j++) {
          const x = i * tile,
            y = j * tile;
          rectangle(x, y, tile - 0.8, tile - 0.8, checker && (i + j) % 2 === 0 ? light : dark);
          if (!checker) {
            ctx.globalAlpha = rng() * 0.44;
            rectangle(x, y, tile - 0.8, tile - 0.8, light);
            ctx.globalAlpha = 1;
          }
          trim(x + 0.6, y + 0.6, tile - 2, tile - 2, 0.5, '#fff4c343');
          if (id === 4) {
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(Math.PI / 4);
            rectangle(-3, -3, 6, 6, '#e4b04e');
            ctx.restore();
          }
        }
      }
    }
    // Rugs and floor emblems sit on the floor, not on the camera.
    function carpet(x, y, rw, rh, color) {
      rectangle(x - 2, y - 2, rw + 4, rh + 4, '#38101870');
      rectangle(x, y, rw, rh, color);
      for (const i of [3, 6, 11]) trim(x + i, y + i, rw - i * 2, rh - i * 2, i === 6 ? 2 : 0.65, '#f7cc78');
      for (const u of [x + 11, x + rw - 11])
        for (const v of [y + 11, y + rh - 11]) {
          ctx.save();
          ctx.translate(u, v);
          ctx.rotate(Math.PI / 4);
          rectangle(-5, -5, 10, 10, '#eeb44c');
          ctx.restore();
        }
    }
    if (id === 0) carpet(17, 19, w - 86, d - 38, '#086754');
    if (id === 2) carpet(15, 18, w - 30, d - 39, '#40143e');
    if (id === 3) carpet(24, 25, w - 94, d - 58, '#9e2d18');
    if (id === 4) {
      carpet(88, -22, 115, d + 40, '#aa1525');
      ctx.fillStyle = '#ffce71';
      ctx.beginPath();
      for (let n = 0; n < 10; n++) {
        const a = (Math.PI * n) / 5,
          r = n % 2 ? 13 : 31;
        ctx.lineTo(145 + r * Math.sin(a), 106 - r * Math.cos(a));
      }
      ctx.closePath();
      ctx.fill();
    }
    if (id === 5) carpet(19, 98, w - 38, d - 120, '#79122f');
    if (id === 7) {
      ctx.save();
      ctx.translate(w / 2, d * 0.54);
      const half = (x, z, r, a, color) => {
        ctx.beginPath();
        ctx.arc(x, z, r, a, a + Math.PI);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
      };
      const black = '#3b2120',
        cream = '#ffe6af';
      for (let i = 0; i < 2; i++) {
        half(0, 0, 46, i * Math.PI, i ? cream : black);
        ctx.beginPath();
        ctx.arc(0, 0, 49 + i * 3, 0, tau);
        ctx.strokeStyle = black;
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
      half(23, 0, 23, Math.PI, black);
      half(-23, 0, 23, 0, cream);
      for (const sign of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(23 * sign, 0, 6, 0, tau);
        ctx.fillStyle = sign < 0 ? black : cream;
        ctx.fill();
      }
      ctx.restore();
    }
    for (let i = 0; i < 4200; i++) {
      rectangle(rng() * w, rng() * d, 0.6, 0.6, i % 2 ? '#3d18092b' : '#ffebbb28');
    }
    // Pools of reflected lantern/neon light and contact darkening under props.
    glow(w * 0.48, d * 0.26, w * 0.68, d * 0.8, lamp + '58', 'screen');
    for (const side of [0.16, 0.84]) glow(w * side, 24, 68, 100, lamp + 'a6', 'screen');
    for (const [x, y, rx, ry] of contacts) {
      glow(x + 4, y + 1, rx * 1.35, ry * 1.24, '#180b15d1', 'multiply');
      glow(x, y, rx, ry, '#1e0b1baa', 'multiply');
    }
    for (let i = 0; i < 28; i++) trim(i, i, w - 2 * i, d - 2 * i, 1.25, `rgba(22,5,18,${0.63 * (1 - i / 28) ** 3})`);
  });
}

// Leave a real gap in every wall; the route to the centre passes through it.
// Side and front walls are lower so that actors remain visible in close-up.
function walls(T, kit, parent, room, id) {
  const { width: w, depth: d } = room;
  const [wall, , , accent] = rooms[id];
  const b = kit.batch(parent, 'panelling');
  const { box, drum, rod } = b;
  const backH = id === 8 ? 24 : id === 6 ? 58 : id === 3 ? 90 : 80;
  box(w / 2, 0, backH / 2, w + 10, 10, backH, wall, 1.5);
  for (const [h, dy, color] of [
    [5, 10, walnut],
    [13, 2, gold],
    [backH - 9, 2, accent],
    [backH, 7, teak],
    [backH + 4, 2, gold],
  ]) {
    box(w / 2, 1, h, w + 15, 14, dy, color);
  }
  if (id !== 8) for (let x = 10; x < w; x += 18) box(x, 5.5, 12, 3, 2, 20, teak);
  for (const side of ['left', 'right', 'front']) {
    const front = side === 'front';
    const length = front ? w : d;
    const cuts = room.gates
      .filter(g => g.side === side)
      .map(g => (front ? g.x - room.left : g.z - room.rear))
      .sort((a, b) => a - b);
    function bar(lo, hi, h, wide, thick, color, round) {
      if (hi <= lo) return;
      const p = (lo + hi) / 2;
      if (front) box(p, d, h, hi - lo, wide, thick, color, round);
      else box(side === 'left' ? 0 : w, p, h, wide, hi - lo, thick, color, round);
    }
    let start = 0;
    for (const edge of [...cuts.map(c => c - GATE / 2), length]) {
      const height = front ? 10 : 26;
      bar(start, edge, height / 2, 10, height, wall);
      bar(start, edge, height, 12, 4, teak, 1);
      bar(start, edge, height + 2, 11, 1.6, gold);
      bar(start, edge, 4, 12, 2, walnut);
      if (!front && id !== 8) {
        const end = Math.min(edge, d * 0.37);
        bar(start, end, 27, 10, 49, wall);
        bar(start, end, 52, 13, 4, teak, 1);
        bar(start, end, 55, 10, 1.4, gold);
      }
      if (edge !== length) {
        bar(edge, edge + GATE, 1, 14, 2, teak);
        bar(edge, edge + GATE, 2.1, 9, 0.5, inlay);
        for (const delta of [-3, GATE + 3]) {
          const p = edge + delta;
          const x = front ? p : side === 'left' ? 0 : w,
            z = front ? d : p;
          const high = front ? 23 : 39;
          box(x, z, high / 2, 12, 12, high, teak, 1.3);
          box(x, z, high, 14, 14, 4, gold, 1);
          box(x, z, high + 6, 8, 8, 9, pearl, 1.5);
          b.glow(x, z + 4, high + 9, 22, '#c9742a');
          box(x, z, high + 11, 11, 11, 2, walnut);
          drum(x, z, high + 13, 2.8, 4, gold, 0.4, 6);
        }
      }
      start = edge + GATE;
    }
  }
  for (const x of [0, w])
    for (const z of [0, d]) {
      const h = z === 0 ? backH + 5 : 22;
      box(x, z, h / 2, 14, 14, h, walnut, 1.5);
      for (const dh of [4, h - 8, h]) box(x, z, dh, 16, 16, 3.4, gold, 1);
      if (z === 0 && id !== 8) rod(x, 7, 13, x, 7, h - 13, 1.7, '+' + accent);
    }
  b.finish();
}

function buildSet(T, kit, world, spec, id, rng) {
  const { width: w, depth: d } = spec;
  const parent = group(T, world, 'set-' + id, spec.left, spec.rear, spec.h);
  const wood = kit.batch(parent, 'foundation');
  wood.box(w / 2, d / 2, -57, w + 12, d + 12, 111, walnut, 4);
  for (const [h, m, c] of [
    [-22, 17, teak],
    [-15, 17, gold],
    [-9, 14, walnut],
    [-3, 13, gold],
  ]) {
    wood.box(w / 2, d / 2, h, w + m, d + m, 3, c);
  }
  wood.finish();
  const contacts = [];
  dressRoom(T, kit, parent, spec, id, (x, z, rx, rz) => contacts.push([x, z, rx, rz]), rng);
  const floor = new T.Mesh(
    new T.PlaneGeometry(w, d),
    new T.MeshLambertMaterial({
      map: floorTexture(T, id, w, d, rng, contacts),
    })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(w / 2, 0, d / 2);
  floor.receiveShadow = true;
  floor.name = 'floor-' + id;
  parent.add(floor);
  walls(T, kit, parent, spec, id);
  return parent;
}

const paving = ['#71625c', '#827262', '#8b7b68', '#7d7667', '#87725c'];
const stone = ['#3f545e', '#455761', '#4a636d', '#586875', '#3e5e65'];

function weatherStone(T, mesh) {
  const rng = random(92);
  const map = surface(T, 384, 384, (c, w, h) => {
    c.fillStyle = '#e6e6df';
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 17200; i++) {
      c.fillStyle = i % 3 ? '#ffffff3e' : '#190c181f';
      c.fillRect(rng() * w, rng() * h, 1 + rng() * 6, 0.4 + rng() * 2);
    }
    for (let i = 0; i < 183; i++) {
      c.fillStyle = rng() > 0.5 ? '#ffffff43' : '#180b1024';
      c.fillRect(rng() * w, rng() * h, 16 + rng() * 36, 0.94);
    }
  });
  map.wrapS = map.wrapT = T.RepeatWrapping;
  const verts = mesh.geometry.attributes.position,
    uv = [];
  for (let i = 0; i < verts.count; i++) {
    uv.push(verts.getX(i) / 115, (verts.getZ(i) + verts.getY(i) * 0.38) / 115);
  }
  mesh.geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  mesh.material = mesh.material.clone();
  mesh.material.map = map;
}

// Intersect mitred curb edges at each junction. This lets the brass border
// follow the outside of the paving without diagonals across a route.
function trimLength(spans, a, b, side, edge) {
  const l = distance(a, b),
    dx = (b.x - a.x) / l,
    dz = (b.z - a.z) / l;
  let trim = 10;
  for (const span of spans) {
    const p = span.a === a ? span.b : span.b === a ? span.a : null;
    if (!p || p === b) continue;
    const d = distance(a, p),
      u = (p.x - a.x) / d,
      v = (p.z - a.z) / d;
    const cross = (dx * v - dz * u) * side;
    if (cross <= 0.02) continue;
    const radius = span.lane === 'carpet' ? 25.5 : 23;
    trim = Math.max(trim, (radius + edge * (u * dx + v * dz)) / cross);
  }
  return trim;
}

function buildStreets(T, kit, world, rng) {
  const parent = group(T, world, 'hillside');
  const b = kit.batch(parent, 'walkways');
  const { box, drum, rod } = b;
  // The spans join landing to landing. Both the stair tread heights and
  // the centres of each rise use the same measurement as the foot solver.
  const spans = [...links, ...thresholds];
  const rails = new Map();
  for (const [i, { a, b: end, lane, gate }] of spans.entries()) {
    const dx = end.x - a.x,
      dz = end.z - a.z,
      theta = Math.atan2(-dz, dx);
    const length = Math.hypot(dx, dz);
    const width = gate ? 46 : lane === 'carpet' ? 51 : 46;
    const steps = risers(a, end),
      pier = lane === 'pier';
    const finish = lane === 'carpet' || gate?.index === 4 ? '#a02332' : null;
    const count = steps || (pier ? 6 : Math.max(2, Math.round(length / 19)));
    const edge = width / 2;
    const off = (i % 7) * 0.053;
    b.local(a.x, a.z, 0, theta, () => {
      for (let k = 0; k <= count; k++) {
        const lo = !k ? 0 : (steps ? tread(a, end, k - 0.5) : (k - 0.5) / count) * length;
        const hi = k === count ? length : (steps ? tread(a, end, k + 0.5) : (k + 0.5) / count) * length;
        const x = (hi + lo) / 2,
          span = hi - lo;
        const y = a.h + ((end.h - a.h) * k) / count + off;
        const palette = pier ? ['#944f32', '#ad6a39', '#b57c49'] : steps ? paving : stone;
        const paver = palette[Math.floor(rng() * palette.length)];
        const shade = k % 2 ? '#223946' : '#263546';
        box(x, 0, y - 20, span + 0.1, width, 39.5, shade);
        box(x, 0, y - 2, Math.max(span - 0.35, 1), width - 0.7, 4, paver, 0.83);
        if (finish) {
          box(x, 0, y + 0.2, span, 32, 0.6, finish);
          if (k > 0 && k < count) for (const s of [-1, 1]) box(x, 13.8 * s, y + 0.62, span, 1.2, 0.5, inlay);
        }
        if (steps) box(x + span * 0.34, 0, y + 0.25, 1.1, width - 6, 0.65, '#e2c992');
        if (steps || pier)
          for (const s of [-1, 1]) {
            box(x, (edge - 1) * s, y, span - 0.15, steps ? 3.4 : 2, steps ? 3 : 1, steps ? gold : '#cb9053');
            if (pier) drum(x, (edge - 5) * s, y + 0.21, 0.99, 0.48, '#653523', 0.99, 6);
          }
      }
      if (!steps && !pier)
        for (const s of [-1, 1]) {
          const lo = trimLength(spans, a, end, s, edge);
          const hi = length - trimLength(spans, end, a, -s, edge);
          if (hi <= lo + 1) continue;
          const x = (lo + hi) / 2;
          box(x, (edge - 1.9) * s, a.h + 0.03, hi - lo, 3.4, 1.75, '#987550');
          box(x, (edge - 2.7) * s, a.h + 0.94, hi - lo, 1, 0.41, '#e4ba7d');
          if (hi - lo > 23 && !finish) {
            for (const u of [lo + 4, hi - 4]) drum(u, (edge - 5.8) * s, a.h + 0.49, 1.02, 0.82, '#c39762', 1.02, 6);
          }
        }
      if (steps || pier) {
        for (const s of [-1, 1]) {
          const z = edge * s;
          const inset = steps ? 20 / length : 0.18;
          for (const f of [inset, 1 - inset]) {
            const y = a.h + (end.h - a.h) * f;
            box(length * f, z, y + 7, 3.6, 4, 20, teak);
            box(length * f, z, y + 18, 5, 5, 3, inlay);
          }
          for (const dy of [9, 18]) {
            const delta = (end.h - a.h) * inset;
            rod(
              length * inset,
              z,
              a.h + dy + delta,
              length * (1 - inset),
              z,
              end.h + dy - delta,
              1.65,
              dy === 18 ? gold : walnut
            );
          }
        }
      }
    });
    if (steps || pier) {
      for (const [p, q] of [
        [a, end],
        [end, a],
      ]) {
        const inset = steps ? 20 : length * 0.18;
        const dx = (q.x - p.x) / length,
          dz = (q.z - p.z) / length;
        const ends = [-1, 1].map(s => ({
          x: p.x + dx * inset - s * dz * edge,
          z: p.z + dz * inset + s * dx * edge,
          h: p.h + ((q.h - p.h) * inset) / length,
        }));
        if (!rails.has(p)) rails.set(p, []);
        rails.get(p).push(ends);
      }
    }
    if (steps) {
      for (const p of [a, end]) {
        drum(p.x, p.z, p.h - 40, 19, 69, '#152e41', 22, 8);
      }
    }
  }

  for (const [p, adjacent] of rails) {
    if (adjacent.length !== 2 || spans.filter(s => s.a === p || s.b === p).length !== 2) continue;
    const [first, second] = adjacent;
    for (const i of [0, 1]) {
      const a = first[i],
        end = second[1 - i];
      for (const dy of [9, 18]) rod(a.x, a.z, a.h + dy, end.x, end.z, end.h + dy, 1.65, dy === 18 ? gold : walnut);
    }
  }

  const entrance = new Set(doors.flat());
  // Cover both outside corners at dog-leg entrances. Even the trailing
  // shoe stays on the paving as the actor plants and turns to face the sill.
  for (const [id, room] of sets.entries()) {
    for (const { approach } of room.gates)
      for (const p of approach) {
        drum(p.x, p.z, p.h - 20, 22.9, 39.92, '#233948', 22.9, 12);
        drum(p.x, p.z, p.h - 0.83, 22.6, 2.24, stone[2], 22.6, 12);
        if (id === 4) drum(p.x, p.z, p.h + 0.32, 16, 0.83, '#a02332', 16, 12);
      }
  }
  const seats = ['#d63236', '#009573', '#a355c2', '#2e65d3', '#ffb730', '#eb642e'];
  for (const id of tiles) {
    const { x, z, h } = place(id),
      launch = starts.indexOf(id);
    const tint =
      launch >= 0 ? seats[launch] : laneAt(id) === 'carpet' ? '#961f30' : laneAt(id) === 'pier' ? '#814a30' : '#3e5966';
    // An eight-sided paved landing, edged in brass. The little diamond is
    // the threshold marker, not another overlay floating above the feet.
    const r = landingRadius(place(id));
    drum(x, z, h - 7, r, 14, '#233948', r, 8);
    drum(x, z, h + 0.3, r, 1.4, '#d1a96c', r, 8);
    drum(x, z, h + 1, r - 1.8, 1.1, tint, r - 1.8, 8);
    if (launch >= 0) {
      b.hoop(x, z, h + 1.9, 18, 1.7, '+#ffdd87', Math.PI / 2, 0, 16);
    } else if (entrance.has(id)) {
      box(x, z, h + 1.7, 18, 18, 0.7, '#3d2316', 0, Math.PI / 4);
      box(x, z, h + 2.1, 14, 14, 0.65, '+#ffd671', 0, Math.PI / 4);
      box(x, z, h + 2.5, 6, 6, 0.4, '#b2471a', 0, Math.PI / 4);
    } else {
      drum(x, z, h + 1.7, 6, 0.7, '#3a2724', 6, 10);
      drum(x, z, h + 2, 4.3, 0.7, inlay, 4.3, 10);
    }
  }
  b.finish();
  weatherStone(T, parent.getObjectByName('walkways'));
  return parent;
}

function surround(T, kit, world, rng, tabletop) {
  const parent = group(T, world, 'harbour');
  const b = kit.batch(parent, 'harbour walls');
  const { box, drum, oval } = b;
  // Dark water and glints around the board, a tier of brick retaining walls
  // below each street. Gaps between sets stay open over the canal.
  const half = SIDE / 2,
    centre = half / TILT;
  const water = surface(T, 1024, 1024, ctx => {
    ctx.fillStyle = '#06293a';
    ctx.fillRect(0, 0, 1024, 1024);
    for (let n = 0; n < 29000; n++) {
      ctx.fillStyle = ['#53c0d733', '#70899e35', '#040f2880', '#5d8ea358'][n % 4];
      ctx.fillRect(rng() * 1024, rng() * 1024, 1 + rng() * 14, 0.4 + rng() * 1.4);
    }
    for (let n = 0; n < 70; n++) {
      const x = rng() * 1024,
        z = rng() * 1024;
      for (let j = 0; j < 37; j++) {
        ctx.fillStyle = n % 2 ? '#ff975551' : '#f5d37855';
        ctx.fillRect(x + rng() * 8 - 5, z + rng() * 58, 2 + rng() * 10, rng() * 2);
      }
    }
  });
  b.panel(half, centre, -82, tabletop ? SIDE : 1780, tabletop ? SIDE / TILT : 2020, water, -Math.PI / 2);
  if (!tabletop) box(half, centre, -100, 2530, 2760, 20, '#072131');
  const pave = slate(T, rng);
  function terrace(x, v, h, w, d) {
    const p = at(x, v, h);
    const depth = d / TILT;
    box(x, p.z, h - 92, w, depth, 172, '#17303d', 9);
    box(x, p.z, h - 8, w + 5, depth + 6, 6, '#364852', 2);
    box(x, p.z, h - 4, w - 2, depth - 2, 4, '#263f49', 1.5);
    pave(parent, x, p.z, h - 1.9, w - 3, depth - 3);
    for (let j = 0; j < 5; j++) {
      const z = p.z + depth / 2;
      const span = w / Math.ceil(w / 54);
      for (let i = 0; i < w / span; i++) {
        const color = ['#4e423d', '#593f36', '#704839', '#4b3736'][Math.floor(rng() * 4)];
        box(x - w / 2 + (i + 0.5) * span, z, h - 16 - j * 13, span - 1, 4, 12, color);
      }
    }
  }
  terrace(628, 168, 96, 1215, 252);
  terrace(640, 320, 96, 397, 55);
  terrace(1035, 327, 96, 396, 68);
  terrace(630, 568, 48, 1214, 303);
  terrace(625, 982, 0, 1217, 284);
  for (const [x, v, w] of [
    [182, 324, 330],
    [1076, 357, 317],
  ])
    terrace(x, v, 96, w, 162);
  for (const [x, v, w] of [
    [166, 637, 305],
    [1080, 674, 307],
  ])
    terrace(x, v, 48, w, 226);
  // Small trees, blossom clusters and potted cycads between the wings.
  function planter(x, v, h, r, flower = false) {
    const { z } = at(x, v, h);
    drum(x, z, h + 5, r * 0.57, 19, '#66372b', r * 0.8, 9);
    drum(x, z, h + 15, r * 0.81, 4, gold, r * 0.81, 9);
    drum(x, z, h + 17, r * 0.75, 2, '#302622', r * 0.75, 9);
    for (let i = 0; i < 10; i++) {
      const a = (tau * i) / 10 + rng() * 0.32;
      const u = r * 0.54 * Math.sin(a),
        k = r * 0.54 * Math.cos(a);
      const color = ['#06605a', '#288857', '#88ad50', '#16816a', '#2b6433'][i % 5];
      oval(x + u, z + k, h + 23 + r * rng() * 0.58, r * 0.28, r * 0.68, r * 0.31, color, a, -0.63, 0, 7);
      if (flower && i % 2)
        oval(x + u, z + k, h + 29 + r * 0.5, r * 0.34, r * 0.33, r * 0.29, i % 3 ? '#e43a6f' : '#ff85a7', 0, 0, 0, 7);
    }
  }
  for (const args of [
    [57, 382, 96, 21],
    [129, 379, 96, 16, true],
    [296, 379, 96, 20, true],
    [1093, 470, 48, 24, true],
    [1158, 468, 48, 29],
    [1202, 470, 48, 16],
    [472, 97, 96, 21, true],
    [801, 105, 96, 17],
    [49, 708, 48, 17],
    [129, 713, 48, 21, true],
    [322, 573, 48, 16],
    [773, 691, 48, 15, true],
    [608, 835, 0, 21, true],
    [657, 834, 0, 20],
    [699, 834, 0, 18, true],
    [1063, 1137, -20, 16],
    [1160, 1141, -20, 22, true],
    [1208, 1143, -20, 16],
    [1182, 779, 48, 14, true],
  ])
    planter(...args);
  b.finish();
}

// Folding shop grilles. Each bay has a fixed length and alternating hinge
// rotation. All the bays in all 21 entrances share one instanced mesh.
function shutters(T, kit, model) {
  const gates = sets.flatMap(room => room.gates);
  const length = 6.5,
    bays = 4,
    side = GATE / 2 - 2;
  const b = kit.batch(new T.Group(), 'lattice');
  b.box(0, 0, 12, 1.8, 2.4, 23, '#562c25');
  b.box(length / 2, 0, 22, length + 0.15, 2, 2.3, gold);
  b.box(length / 2, 0, 3, length + 0.15, 2, 2, teak);
  b.box(length / 2, 0, 11, length, 2, 1.4, gold);
  for (const x of [0, length]) b.rod(x, 0, 4, length - x, 0, 21, 0.84, '#b78546', 0.84, 4);
  const section = b.finish().children[0];
  const grille = new T.InstancedMesh(section.geometry, section.material, gates.length * 2 * bays);
  grille.name = 'folding gates';
  grille.frustumCulled = false;
  grille.castShadow = true;
  grille.receiveShadow = true;
  model.add(grille);
  const m = new T.Matrix4(),
    root = new T.Matrix4(),
    size = new T.Vector3();
  const angles = [];
  function fold(gate, i, amount) {
    const angle = 0.39 + amount * 1.104;
    if (angles[i] === angle) return;
    angles[i] = angle;
    let index = i * 2 * bays;
    for (const sign of [-1, 1]) {
      const yaw = (gate.front ? 0 : -Math.PI / 2) + (sign > 0 ? Math.PI : 0);
      root.makeRotationY(yaw).setPosition(gate.x, gate.h + 1.4, gate.z);
      const height = gate.front ? 0.73 : 1;
      for (let j = 0; j < bays; j++) {
        const hinge = (j % 2 ? -1 : 1) * angle;
        const x = -side + j * length * Math.cos(angle);
        const z = j % 2 ? -length * Math.sin(angle) : 0;
        m.makeRotationY(hinge)
          .scale(size.set(1, height, 1))
          .setPosition(x, 0, z)
          .premultiply(root);
        grille.setMatrixAt(index++, m);
      }
    }
    grille.instanceMatrix.needsUpdate = true;
  }
  function update(active, actor, amount) {
    gates.forEach((gate, i) => {
      const opening = active?.includes(gate) ? 1 - ease((distance(actor, gate) - 32) / 55) : 0;
      fold(gate, i, opening * (amount ?? 0));
    });
  }
  update();
  return update;
}

export function makeSets(T, tabletop = false) {
  const model = new T.Group();
  model.name = 'Fortune Film Studios';
  const kit = workshop(T);
  const rng = random();
  surround(T, kit, model, rng, tabletop);
  buildStreets(T, kit, model, rng);
  harbour(T, kit, model, rng);
  const rooms = sets.map((spec, id) => buildSet(T, kit, model, spec, id, rng));
  return { model, rooms, updateGates: shutters(T, kit, model) };
}

export function lightSets(T, world) {
  const sky = new T.HemisphereLight(0xd5e5ff, 0xc090a2, 0.47);
  const key = new T.DirectionalLight(0xffdfb5, 0.84);
  const rim = new T.DirectionalLight(0x9edfff, 0.31);
  const centre = new T.Object3D();
  centre.position.set(SIDE / 2, 28, SIDE / 2 / TILT);
  key.position.copy(centre.position).add(new T.Vector3(-390, 1270, 490));
  rim.position.copy(centre.position).add(new T.Vector3(720, 480, -1090));
  rim.target = key.target = centre;
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -988, right: 988, top: 1001, bottom: -1001, near: 85, far: 2530 });
  key.shadow.normalBias = 1;
  key.shadow.bias = -0.0003;
  key.shadow.camera.updateProjectionMatrix();
  world.add(sky, key, rim, centre);
  return key;
}
