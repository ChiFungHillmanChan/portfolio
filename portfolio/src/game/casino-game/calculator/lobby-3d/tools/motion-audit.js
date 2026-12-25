/* Frame-by-frame inspection of character motion. A classic script, so the
   same measurements run in the browser (tools/frame-review.html) and in
   node (tools/motion-audit.mjs, tests/motion-audit.test.mjs).

   Every frame is posed on a virtual clock, then measured on the real skinned
   mesh: hands and sleeves against the table and its props, fingers against
   cards and against the other hand, arms against the body, the angles of the
   joints, and jumps between one frame and the next. */
(() => {
  const C = (globalThis.CASINO ??= {});

  // ---- virtual clock ----------------------------------------------------
  // Replaces every time source the casino reads. Nothing moves until step().
  function installClock(target = globalThis) {
    let now = 1000, serial = 1;
    const timers = new Map(), frames = new Map();
    const real = { setTimeout: target.setTimeout?.bind(target) };
    target.performance.now = () => now;
    target.setTimeout = (fn, ms = 0) => { timers.set(serial, { at: now + ms, fn }); return serial++; };
    target.clearTimeout = id => { timers.delete(id); };
    target.requestAnimationFrame = fn => { frames.set(serial, fn); return serial++; };
    target.cancelAnimationFrame = id => { frames.delete(id); };
    // Let every promise chain that the frame released run to its next wait.
    const settle = async () => { for (let i = 0; i < 40; i++) await null; };
    return {
      real, settle,
      get now() { return now; },
      async step(ms, hooks) {
        now += ms;
        for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.fn(); }
        const due = [...frames.values()];
        frames.clear();
        for (const fn of due) fn(now);
        for (const fn of [...hooks]) fn(ms / 1000, now / 1000);
        await settle();
      },
    };
  }

  function makeApp(scene, extra = {}) {
    const hooks = new Set();
    return { hooks, app: Object.assign({
      scene, roomGen: 1, REDUCED: false, IS_MOBILE: false, IS_PHONE: false, player: { x: 100, z: 100 },
      onFrame: fn => hooks.add(fn), offFrame: fn => hooks.delete(fn), addPickable() {},
    }, extra) };
  }

  // ---- the figure -------------------------------------------------------
  // Flesh beyond the last joint marker, in metres, less what a pad gives.
  const NAIL = { index: 0.0095, middle: 0.006, ring: 0.0075, pinky: 0.002, thumb: 0.0015 };
  const DIGITS = ['thumb', 'index', 'middle', 'ring', 'pinky'];
  function readFigure(root) {
    let body = null;
    root.traverse(o => { if (o.isSkinnedMesh && (!body || o.geometry.attributes.position.count > body.geometry.attributes.position.count)) body = o; });
    if (!body) return null;
    const bones = body.skeleton.bones, byName = new Map(bones.map(b => [b.name, b]));
    const { position, skinIndex, skinWeight } = body.geometry.attributes;
    const partOf = name => {
      const side = name.endsWith('_l') ? 'L' : name.endsWith('_r') ? 'R' : '';
      if (/^(hand|index|middle|ring|pinky|thumb)/.test(name)) return 'hand' + side;
      if (name.startsWith('lowerarm')) return 'fore' + side;
      if (name.startsWith('upperarm')) return 'upper' + side;
      if (/^(spine|pelvis|clavicle)/.test(name)) return 'torso';
      if (/^(neck|Head)/.test(name)) return 'head';
      return 'leg';
    };
    const parts = { handL: [], handR: [], foreL: [], foreR: [], upperL: [], upperR: [], torso: [], head: [], leg: [] };
    const owner = new Uint16Array(position.count);
    for (let i = 0; i < position.count; i++) {
      let best = 0;
      for (let k = 1; k < 4; k++) if (skinWeight.array[i * 4 + k] > skinWeight.array[i * 4 + best]) best = k;
      owner[i] = skinIndex.array[i * 4 + best];
      parts[partOf(bones[owner[i]].name)].push(i);
    }
    const chains = {};
    for (const side of ['L', 'R']) {
      const s = side.toLowerCase();
      chains[side] = DIGITS.map(d => [1, 2, 3].map(n => byName.get(`${d}_0${n}_${s}`)).concat(byName.get(`${d}_04_leaf_${s}`)));
    }
    const figure = { root, body, bones, byName, parts, owner, chains, world: new Float32Array(position.count * 3), radii: {} };
    figure.skin = names => skin(figure, names);
    // The open end of each shirt cuff, which stands out of the sleeve.
    const cuffs = { L: root.getObjectByName('ShirtCuffL'), R: root.getObjectByName('ShirtCuffR') };
    figure.cuff = side => {
      const { radiusTop: r, height } = cuffs[side]?.geometry.parameters ?? {}, e = cuffs[side]?.matrixWorld.elements;
      return e ? Array.from({ length: 12 }, (_, k) => {
        const x = Math.cos(k * Math.PI / 6) * r, y = height / 2, z = Math.sin(k * Math.PI / 6) * r;
        return [0, 1, 2].map(n => e[n] * x + e[n + 4] * y + e[n + 8] * z + e[n + 12]);
      }) : [];
    };
    // Thickness of each finger segment, from the skin around it.
    figure.skin(['handL', 'handR']);
    for (const side of ['L', 'R']) {
      const list = segments(figure, side);
      const sums = list.map(() => []);
      for (const i of parts['hand' + side]) {
        const p = at(figure.world, i);
        const k = list.findIndex(seg => bones[owner[i]] === seg.from);
        if (k >= 0) sums[k].push(distanceToSegment(p, list[k].a, list[k].b).d);
      }
      figure.radii[side] = sums.map(v => { v.sort((a, b) => a - b); return v[Math.floor(v.length * 0.5)] || 0.007; });
    }
    return figure;
  }
  const at = (array, i) => [array[i * 3], array[i * 3 + 1], array[i * 3 + 2]];
  function skin(figure, names) {
    const { body, world } = figure;
    const { position, skinIndex, skinWeight } = body.geometry.attributes;
    body.skeleton.update();
    const m = body.skeleton.boneMatrices, bind = body.bindMatrix.elements;
    for (const name of names) for (const i of figure.parts[name]) {
      const x0 = position.array[i * 3], y0 = position.array[i * 3 + 1], z0 = position.array[i * 3 + 2];
      const x = bind[0] * x0 + bind[4] * y0 + bind[8] * z0 + bind[12];
      const y = bind[1] * x0 + bind[5] * y0 + bind[9] * z0 + bind[13];
      const z = bind[2] * x0 + bind[6] * y0 + bind[10] * z0 + bind[14];
      let X = 0, Y = 0, Z = 0;
      for (let k = 0; k < 4; k++) {
        const w = skinWeight.array[i * 4 + k];
        if (!w) continue;
        const o = skinIndex.array[i * 4 + k] * 16;
        X += w * (m[o] * x + m[o + 4] * y + m[o + 8] * z + m[o + 12]);
        Y += w * (m[o + 1] * x + m[o + 5] * y + m[o + 9] * z + m[o + 13]);
        Z += w * (m[o + 2] * x + m[o + 6] * y + m[o + 10] * z + m[o + 14]);
      }
      world[i * 3] = X; world[i * 3 + 1] = Y; world[i * 3 + 2] = Z;
    }
  }
  const place = bone => { const e = bone.matrixWorld.elements; return [e[12], e[13], e[14]]; };
  function segments(figure, side) {
    const out = [];
    figure.chains[side].forEach((chain, digit) => {
      for (let j = 0; j < 3; j++) out.push({ digit, joint: j, from: chain[j], a: place(chain[j]), b: place(chain[j + 1]) });
    });
    return out;
  }

  // ---- small vector maths on arrays -------------------------------------
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = a => Math.hypot(a[0], a[1], a[2]);
  const unit = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const along = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const DEG = 180 / Math.PI;
  function distanceToSegment(p, a, b) {
    const ab = sub(b, a), t = clamp(dot(sub(p, a), ab) / (dot(ab, ab) || 1e-9), 0, 1), q = along(a, b, t);
    return { d: len(sub(p, q)), q };
  }
  function segmentDistance(p1, q1, p2, q2) {
    const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
    const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r), c = dot(d1, r), b = dot(d1, d2), den = a * e - b * b;
    let s = den > 1e-12 ? clamp((b * f - c * e) / den, 0, 1) : 0, t = (b * s + f) / e;
    if (t < 0) { t = 0; s = clamp(-c / a, 0, 1); } else if (t > 1) { t = 1; s = clamp((b - c) / a, 0, 1); }
    return len(sub(along(p1, q1, s), along(p2, q2, t)));
  }

  // ---- the table as columns of solid ------------------------------------
  // Each prop fills a column from its underside to its top, so a hand may
  // pass below the overhanging hood of the shoe but never through it.
  const CELL = 0.004;
  function solidMap(table, skip) {
    table.updateMatrixWorld(true);
    const inverse = table.matrixWorld.clone().invert(), M = new THREE.Matrix4(), I = new THREE.Matrix4();
    const W = 960, D = 700, x0 = -W * CELL / 2, z0 = -D * CELL / 2 + 0.2;
    const columns = new Map();
    const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    function raster(geometry, matrix, name) {
      const p = geometry.attributes.position, index = geometry.index, n = index ? index.count : p.count;
      const spans = new Map();
      for (let i = 0; i < n; i += 3) {
        for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(p, index ? index.getX(i + k) : i + k).applyMatrix4(matrix);
        const [a, b, c] = v, det = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
        if (Math.abs(det) < 1e-10) continue;
        const loX = Math.max(0, Math.ceil((Math.min(a.x, b.x, c.x) - x0) / CELL)), hiX = Math.min(W - 1, Math.floor((Math.max(a.x, b.x, c.x) - x0) / CELL));
        const loZ = Math.max(0, Math.ceil((Math.min(a.z, b.z, c.z) - z0) / CELL)), hiZ = Math.min(D - 1, Math.floor((Math.max(a.z, b.z, c.z) - z0) / CELL));
        for (let iz = loZ; iz <= hiZ; iz++) for (let ix = loX; ix <= hiX; ix++) {
          const x = x0 + ix * CELL, z = z0 + iz * CELL;
          const l1 = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / det;
          const l2 = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / det, l3 = 1 - l1 - l2;
          if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
          const y = l1 * a.y + l2 * b.y + l3 * c.y, k = iz * W + ix, span = spans.get(k);
          if (!span) spans.set(k, { lo: y, hi: y, name });
          else { if (y < span.lo) span.lo = y; if (y > span.hi) span.hi = y; }
        }
      }
      for (const [k, span] of spans) {
        if (span.hi - span.lo < 1e-4) span.lo -= 0.17;     // cloth lies on the body of the table
        const column = columns.get(k);
        if (column) column.push(span); else columns.set(k, [span]);
      }
    }
    (function visit(o, inherited) {
      if (!o.visible || skip(o)) return;
      const name = o.name || inherited;
      if (o.isMesh && o.geometry?.attributes.position && !o.isSkinnedMesh) {
        M.multiplyMatrices(inverse, o.matrixWorld);
        if (o.isInstancedMesh) for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, I); raster(o.geometry, I.premultiply(M), name); }
        else raster(o.geometry, M, name);
      }
      for (const child of o.children) visit(child, name);
    })(table, 'table');
    // The hood is a thin shell. An arm through it would only ever be half a
    // panel deep, so for sleeves the whole shoe below the hood is solid.
    const filled = new Map();
    for (const [k, column] of columns) {
      const hood = column.find(s => s.name === 'shoe-hood'), base = column.find(s => s.name === 'shoe-base');
      if (hood && base) filled.set(k, [{ lo: base.lo, hi: hood.hi, name: 'shoe' }, ...column]);
    }
    let hollow = true;
    const within = (ix, iz, y) => ((!hollow && filled.get(iz * W + ix)) || columns.get(iz * W + ix))?.find(s => y > s.lo && y < s.hi);
    // How far inside a surface a point lies, by the shortest way out.
    function depth(x, y, z, reachIn = true) {
      hollow = reachIn;
      const ix = Math.round((x - x0) / CELL), iz = Math.round((z - z0) / CELL);
      const span = within(ix, iz, y);
      if (!span) return null;
      let top = span.hi, low = span.lo, next;
      while ((next = within(ix, iz, top + 1e-5))) top = next.hi;
      while ((next = within(ix, iz, low - 1e-5))) low = next.lo;
      let best = Math.min(top - y, y - low);
      const reach = Math.min(25, Math.ceil(best / CELL));
      for (let r = 1; r <= reach && r * CELL < best; r++) {
        for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          if (!within(ix + dx, iz + dz, y)) best = Math.min(best, Math.hypot(dx, dz) * CELL);
        }
      }
      return { depth: best, name: span.name };
    }
    return { inverse, depth };
  }

  // ---- cards ------------------------------------------------------------
  const isCard = o => typeof o.userData.flip === 'function' && 'card' in o.userData;
  function visibleCards(scene) {
    const list = [];
    (function visit(o) {
      if (!o.visible) return;
      if (isCard(o)) { list.push(o); return; }
      for (const c of o.children) visit(c);
    })(scene);
    return list;
  }
  // Packs of cards are drawn as instances: a stack of thin sheets, wherever
  // each one happens to be. Returns each sheet's centre and axes.
  function visibleSheets(scene) {
    const list = [], I = new THREE.Matrix4();
    (function visit(o) {
      if (!o.visible) return;
      if (o.isInstancedMesh && o.geometry.parameters?.height < 0.001) for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, I);
        list.push(Float32Array.from(I.premultiply(o.matrixWorld).elements));
      }
      for (const c of o.children) visit(c);
    })(scene);
    return list;
  }
  // How deep a point lies in a stack: out through the side, the top or below.
  function packDepth(sheets, p, W, H) {
    const cover = [];
    let side = 0;
    for (const e of sheets) {
      const x = p[0] - e[12], y = p[1] - e[13], z = p[2] - e[14];
      const u = Math.abs(x * e[0] + y * e[1] + z * e[2]);
      if (u >= W) continue;
      const v = Math.abs(x * e[8] + y * e[9] + z * e[10]);
      if (v >= H) continue;
      const n = x * e[4] + y * e[5] + z * e[6];
      cover.push(n);
      if (Math.abs(n) < 0.0006) side = Math.max(side, Math.min(W - u, H - v));
    }
    if (!side) return 0;
    cover.sort((a, b) => a - b);
    let k = cover.findIndex(n => Math.abs(n) < 0.0006), low = k, high = k;
    while (low > 0 && cover[low] - cover[low - 1] < 0.0012) low--;
    while (high < cover.length - 1 && cover[high + 1] - cover[high] < 0.0012) high++;
    return Math.min(side, Math.abs(cover[low]), Math.abs(cover[high]));
  }
  function triangleHit(p, q, a, b, c) {
    const d = sub(q, p), e1 = sub(b, a), e2 = sub(c, a), h = cross(d, e2), det = dot(e1, h);
    if (Math.abs(det) < 1e-14) return false;
    const s = sub(p, a), u = dot(s, h) / det;
    if (u < 0 || u > 1) return false;
    const k = cross(s, e1), v = dot(d, k) / det;
    if (v < 0 || u + v > 1) return false;
    const t = dot(e2, k) / det;
    return t > 0 && t < 1;
  }

  // ---- inspector --------------------------------------------------------
  // `limits` are what the eye accepts at table distance, in metres and degrees.
  const LIMITS = {
    solid: 0.006,      // hand or sleeve inside the table or a prop
    hands: 0.004,      // one hand inside the other
    pack: 0.004,       // fingers or sleeve inside a stack of cards
    body: 0.012,       // hand or forearm inside the jacket
    edge: 0.010,       // jacket inside the table edge
    miss: 0.006,       // between the fingers and what they reach for
    wristBend: 72, wristSide: 42, elbow: 28, twist: 100, neck: 62,
    snap: 0.016,       // change of hand travel between two frames at 60 fps
    speed: 3.2,        // a brisk reach peaks near 3 m/s
    turn: 20,          // rotation of the hand in one frame
    cardUnder: 0.0012, cardFlesh: 0.0015, cardGap: 0.00035, cardSnap: 0.045, floating: 0.05,
  };
  function inspector({ scene, table, dealer, limits = {}, skip = () => false, solids = true }) {
    const limit = { ...LIMITS, ...limits };
    const figure = readFigure(dealer);
    if (!figure) throw new Error('No skinned character to inspect');
    const inside = o => { for (let p = o; p; p = p.parent) if (p === dealer) return true; return false; };
    const map = solids && solidMap(table, o => inside(o) || isCard(o) || skip(o));
    const tableY = table.getWorldPosition(new THREE.Vector3()).y;
    const felt = table.userData.feltY ?? 0.82;
    const found = new Map(), history = { hands: {}, cards: new Map() }, tracks = [];
    let frame = 0, total = 0, part = '', label = '';
    const report = (kind, value, detail) => {
      inspect.listen?.({ kind, value, detail, frame, part, label });
      const key = part + '|' + kind + '|' + label + '|' + detail;
      const seen = found.get(key);
      if (!seen) found.set(key, { kind, part, action: label, detail, worst: value, frame, first: frame, last: frame, frames: 1 });
      else {
        seen.frames++; seen.last = frame;
        if (value > seen.worst) { seen.worst = value; seen.frame = frame; }
      }
    };
    // 0. Does the hand get to what it is meant to take, touch or put down?
    const rig = dealer.userData.rig, play = rig?.play;
    if (play) rig.play = (app, name, options = {}) => {
      const on = { ...options.on };
      if (C.handPaths.PATHS[name]?.anchor === 'palm') for (const event of C.handPaths.EVENTS) {
        const listener = on[event];
        on[event] = (at, info) => {
          const miss = info.aim ? info.contactWorld.distanceTo(info.aim) : 0;
          if (miss > limit.miss) report('out of reach', miss, info.side + ' ' + name + ' ' + event);
          listener?.(at, info);
        };
      }
      return play.call(rig, app, name, { ...options, on });
    };
    const local = p => {
      const e = map.inverse.elements;
      return [e[0] * p[0] + e[4] * p[1] + e[8] * p[2] + e[12], e[1] * p[0] + e[5] * p[1] + e[9] * p[2] + e[13],
        e[2] * p[0] + e[6] * p[1] + e[10] * p[2] + e[14]];
    };
    const bone = name => figure.byName.get(name);
    const q = new THREE.Quaternion();

    function inspect(dt) {
      frame++; total++;
      scene.updateMatrixWorld(true);
      figure.skin(['handL', 'handR', 'foreL', 'foreR', 'torso']);
      const { world, parts, owner, bones } = figure;
      const cards = visibleCards(scene);

      const sunk = {};
      // 1. hands, sleeves and jacket against the table
      if (map) for (const part of ['handL', 'handR', 'foreL', 'foreR', 'torso']) {
        let worst = 0, name = '';
        const allowed = part === 'torso' ? limit.edge : limit.solid;
        for (const i of parts[part]) {
          const p = local(at(world, i)), hit = map.depth(p[0], p[1], p[2], part.startsWith('hand'));
          if (hit && hit.depth > worst) { worst = hit.depth; name = hit.name + (part.startsWith('hand') ? ':' + bones[owner[i]].name.replace(/_[lr]$/, '') : ''); }
        }
        if (part.startsWith('fore')) for (const point of figure.cuff(part.at(-1))) {
          const hit = map.depth(...local(point), false);
          if (hit && hit.depth > worst) { worst = hit.depth; name = hit.name + ':cuff'; }
        }
        sunk[part] = worst;
        if (worst > allowed) report('solid', worst, part + ' in ' + name);
      }

      // 2. fingers against the other hand
      const segs = { L: segments(figure, 'L'), R: segments(figure, 'R') };
      let clash = 0, pair = '';
      segs.L.forEach((a, i) => segs.R.forEach((b, j) => {
        const gap = figure.radii.L[i] + figure.radii.R[j] - segmentDistance(a.a, a.b, b.a, b.b);
        if (gap > clash) { clash = gap; pair = DIGITS[a.digit] + '/' + DIGITS[b.digit]; }
      }));
      if (clash > limit.hands) report('hands', clash, pair);

      // 2b. hands and sleeves in a pack of cards
      const sheets = visibleSheets(scene);
      if (sheets.length) for (const part of ['handL', 'handR', 'foreL', 'foreR']) {
        const wrist = place(bone('hand_' + part.slice(-1).toLowerCase()));
        const near = sheets.filter(e => Math.hypot(e[12] - wrist[0], e[13] - wrist[1], e[14] - wrist[2]) < 0.34);
        let worst = 0, name = '';
        if (near.length) for (const i of parts[part]) {
          const deep = packDepth(near, at(world, i), C.layouts.CARD_W / 2, C.layouts.CARD_H / 2);
          if (deep > worst) { worst = deep; name = bones[owner[i]].name.replace(/_[lr]$/, ''); }
        }
        if (worst > limit.pack) report('in a pack', worst, part + ' ' + name);
      }

      // 3. hand and forearm against the jacket, as an ellipse about the spine
      const spine = place(bone('spine_01')), chest = place(bone('spine_03')), top = place(bone('neck_01'));
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(bone('spine_03').getWorldQuaternion(q).multiply(figure.chestInv ??= invBind(figure, 'spine_03'))).toArray();
      for (const part of ['handL', 'handR', 'foreL', 'foreR']) {
        let worst = 0;
        for (const i of parts[part]) {
          const p = at(world, i);
          for (const [a, b] of [[spine, chest], [chest, top]]) {
            const axis = sub(b, a), t = dot(sub(p, a), axis) / dot(axis, axis);
            if (t < 0 || t > 1) continue;
            const out = sub(p, along(a, b, t)), lateral = dot(out, right), rest = Math.sqrt(Math.max(0, dot(out, out) - lateral * lateral));
            const wide = 0.185, deep = b === top ? 0.075 : 0.105;
            const r = Math.hypot(lateral / wide, rest / deep);
            if (r < 1) worst = Math.max(worst, (1 - r) * deep);
          }
        }
        if (worst > limit.body) report('body', worst, part + ' in jacket');
      }

      // 4. joints
      for (const side of ['L', 'R']) {
        const s = side.toLowerCase(), sign = side === 'L' ? 1 : -1;
        const shoulder = place(bone('upperarm_' + s)), elbow = place(bone('lowerarm_' + s)), wrist = place(bone('hand_' + s));
        const knuckle = place(bone('middle_01_' + s)), index = place(bone('index_01_' + s)), pinky = place(bone('pinky_01_' + s));
        const upper = unit(sub(elbow, shoulder)), fore = unit(sub(wrist, elbow)), hand = unit(sub(knuckle, wrist));
        const palm = unit(cross(hand, sub(index, pinky)).map(v => v * sign));
        const across = cross(palm, hand);
        const f = [dot(fore, hand), dot(fore, palm), dot(fore, across)];
        const bend = Math.atan2(-f[1], f[0]) * DEG, side2 = Math.asin(clamp(f[2], -1, 1)) * DEG;
        const angle = 180 - Math.acos(clamp(dot(upper, fore), -1, 1)) * DEG;
        if (Math.abs(bend) > limit.wristBend) report('wrist bend', Math.abs(bend), side + (bend > 0 ? ' flexed' : ' extended'));
        if (Math.abs(side2) > limit.wristSide) report('wrist side', Math.abs(side2), side);
        if (angle < limit.elbow) report('elbow', 180 - angle, side + ' folded');
        let twist = 0;
        if (angle < 160 && angle > 20) {
          const medial = unit(cross(upper, fore)).map(v => v * sign), down = cross(fore, medial).map(v => v * sign);
          twist = Math.atan2(dot(palm, down), dot(palm, medial)) * DEG;
          if (Math.abs(twist) > limit.twist) report('forearm twist', Math.abs(twist), side + (twist > 0 ? ' over-pronated' : ' over-supinated'));
        }
        // 5. continuity
        const past = history.hands[side], turn = bone('hand_' + s).getWorldQuaternion(new THREE.Quaternion());
        const v = past && sub(wrist, past.wrist), e = past && sub(elbow, past.elbow);
        if (past) {
          const scale = 1 / 60 / dt;
          if (past.v) {
            const jump = len(sub(v, past.v)) * scale, elbowJump = len(sub(e, past.e)) * scale;
            if (jump > limit.snap) report('snap', jump, side + ' wrist');
            if (elbowJump > limit.snap) report('snap', elbowJump, side + ' elbow');
          }
          const fast = Math.max(len(v), len(e)) / dt;
          if (fast > limit.speed) report('speed', fast, side);
          const spun = 2 * Math.acos(clamp(Math.abs(turn.dot(past.turn)), 0, 1)) * DEG * scale;
          if (spun > limit.turn) report('hand turn', spun, side);
        }
        history.hands[side] = { wrist, elbow, turn, v, e };
        if (inspect.trace) tracks.push({ frame, label, side, wrist, elbow, bend, side2, angle, twist, solid: sunk });
      }

      // 6. cards: under the cloth, through a finger, inside each other
      const W = C.layouts.CARD_W / 2, H = C.layouts.CARD_H / 2;
      const flat = [];
      for (const card of cards) {
        const e = card.matrixWorld.elements, centre = [e[12], e[13], e[14]];
        const X = [e[0], e[1], e[2]], Y = [e[4], e[5], e[6]], Z = [e[8], e[9], e[10]];
        const name = card.name || 'card';
        const mesh = card.children[card.children.length - 1], pos = mesh.geometry.attributes.position, idx = mesh.geometry.index;
        if (map) {
          let worst = 0, what = '';
          for (let i = 0; i < pos.count; i++) {
            const p = local(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).toArray());
            const hit = map.depth(p[0], p[1], p[2]);
            if (hit && hit.depth > worst) { worst = hit.depth; what = hit.name; }
          }
          if (worst > limit.cardUnder) report('card solid', worst, name + ' in ' + what);
        }
        const tri = [];
        for (let i = 0; i < idx.count; i += 3) tri.push([0, 1, 2].map(k => new THREE.Vector3().fromBufferAttribute(pos, idx.getX(i + k)).applyMatrix4(mesh.matrixWorld).toArray()));
        let near = Infinity;
        for (const side of ['L', 'R']) for (const seg of segs[side]) {
          near = Math.min(near, len(sub(seg.b, centre)));
          // Ignore the last few millimetres at the rim: a finger curls round it.
          const p = sub(seg.a, centre), r = sub(seg.b, centre);
          const inRim = v => Math.abs(dot(v, X)) < W - 0.006 && Math.abs(dot(v, Y)) < H - 0.006;
          if (!inRim(p) && !inRim(r)) continue;
          const ahead = sub(seg.b, seg.a), tip = seg.joint < 2 ? seg.b : along(seg.a, seg.b, 1 + NAIL[DIGITS[seg.digit]] / len(ahead));
          if (tri.some(t => triangleHit(seg.a, tip, ...t))) report('finger through card', 1, side + ' ' + DIGITS[seg.digit]);
        }
        // The same question asked of the skin: flesh showing on both faces.
        // A card still in the shoe bends over the lip, so follow its profile.
        const rows = [];
        for (let i = 0; i < pos.count; i += 2) rows.push([pos.getY(i), pos.getZ(i)]);
        rows.sort((a, b) => a[0] - b[0]);
        const height = y => {
          let i = 1;
          while (i < rows.length - 1 && rows[i][0] < y) i++;
          const [y0, z0] = rows[i - 1], [y1, z1] = rows[i];
          return z0 + (z1 - z0) * (y1 - y0 ? clamp((y - y0) / (y1 - y0), 0, 1) : 0);
        };
        const ends = [rows[0][0] + 0.004, rows[rows.length - 1][0] - 0.004];
        const flip = mesh.rotation.y ? -1 : 1;
        for (const side of ['L', 'R']) {
          if (len(sub(segs[side][6].a, centre)) > 0.3) continue;
          const reach = DIGITS.map(() => [0, 0]);
          for (const i of figure.parts['hand' + side]) {
            const digit = DIGITS.findIndex(d => figure.bones[figure.owner[i]].name.startsWith(d));
            if (digit < 0) continue;
            const p = sub(at(figure.world, i), centre);
            const y = dot(p, Y);
            if (Math.abs(dot(p, X)) > W - 0.004 || y < ends[0] || y > ends[1]) continue;
            const h = dot(p, Z) - flip * height(y);
            if (h < reach[digit][0]) reach[digit][0] = h;
            if (h > reach[digit][1]) reach[digit][1] = h;
          }
          reach.forEach(([low, high], digit) => {
            const poke = Math.min(-low, high) - 0.0006;
            if (poke > limit.cardFlesh) report('flesh through card', poke, side + ' ' + DIGITS[digit]);
          });
        }
        // One that was out of sight in between has not moved in a single frame.
        const past = history.cards.get(card), seen = total;
        if (past?.seen === total - 1) {
          const v = sub(centre, past.centre), jump = past.v ? len(sub(v, past.v)) / 60 / dt : 0;
          if (jump > limit.cardSnap) report('card snap', jump, name);
          history.cards.set(card, { centre, v, seen });
        } else history.cards.set(card, { centre, seen });
        const above = map ? local(centre)[1] - felt : 0;
        if (above > limit.floating && near > 0.13 && name !== 'shoe-cut-card') report('floating card', above, name);
        if (Math.abs(Z[1]) > 0.999) flat.push({ centre, X, Y, name });
      }
      for (let i = 0; i < flat.length; i++) for (let j = i + 1; j < flat.length; j++) {
        const a = flat[i], b = flat[j], d = sub(b.centre, a.centre);
        if (Math.abs(d[1]) > limit.cardGap) continue;
        // Separating axes for two rectangles on the felt.
        const apart = [a.X, a.Y, b.X, b.Y].some(axis => {
          const n = Math.hypot(axis[0], axis[2]) || 1, u = [axis[0] / n, 0, axis[2] / n];
          const r = c => W * Math.abs(dot(c.X, u)) + H * Math.abs(dot(c.Y, u));
          return Math.abs(dot(d, u)) >= r(a) + r(b) - 0.001;
        });
        if (!apart) report('cards share a plane', 0.001 - Math.abs(d[1]), a.name + ' + ' + b.name);
      }
    }
    inspect.trace = false;
    return { figure, inspect, tracks, tableY, map,
      get frame() { return frame; }, get total() { return total; }, get part() { return part; },
      // Frames are numbered from the start of each part, as on a contact sheet.
      begin(name) { part = label = name; frame = 0; },
      label(name) { label = name; },
      findings: () => [...found.values()].sort((a, b) => a.kind.localeCompare(b.kind) || b.frames - a.frames) };
  }
  function invBind(figure, name) {
    const i = figure.bones.findIndex(b => b.name === name);
    const m = figure.body.skeleton.boneInverses[i];
    const p = new THREE.Vector3(), r = new THREE.Quaternion(), s = new THREE.Vector3();
    m.decompose(p, r, s);
    return r;
  }

  C.motionAudit = { installClock, makeApp, inspector, readFigure, segments, visibleCards, solidMap, LIMITS, DIGITS };
})();
