(() => {
  const C = (globalThis.CASINO ??= {});
  // An ambient dealer can hand a table to a seated player and reclaim
  // it before the previous animation promise resolves. Only the current
  // owner can restore counts or finish a reload.
  const exchanges = new WeakMap();
  const cancel = table => exchanges.get(table)?.(false);
  const GAP = 0.00056, SIDE = 0.274, PILE = 0.212;
  const mix = (a, b, t) => a + (b - a) * t;
  const progress = (t, a, b) => Math.max(0, Math.min(1, (t - a) / (b - a)));
  const ease = (t, a, b) => C.tween.easings.inOutCubic(progress(t, a, b));
  const glide = (t, a, b) => C.ik.smooth(progress(t, a, b));
  const arc = (t, a, b) => {
    const u = progress(t, a, b);
    return 4 * u * (1 - u);
  };

  const cutSpot = L => [-0.5, L.feltY + 0.002, L.rackPos[2] + 0.18];
  // A marker is handled once, separately from the playing-card count.
  // Park it beside the discard tray until the next shoe is assembled.
  async function removeCutCard(app, table, durationScale = 1) {
    const stock = table.userData.shoe.userData;
    if (!stock.cutAtFront) return;
    const { cutRemaining } = stock;
    const gen = app.roomGen, marker = C.cards.makeCutCard();
    const spot = cutSpot(C.layouts.blackjack);
    marker.name = 'cut-card-aside';
    function finish(completed) {
      if (exchanges.get(table) !== finish) return;
      exchanges.delete(table);
      if (completed) {
        table.add(marker);
        marker.position.set(...spot);
        marker.rotation.set(-Math.PI / 2, 0, 0);
      } else {
        C.cards.disposeProp(marker);
        stock.setCutRemaining(cutRemaining);
      }
    }
    exchanges.set(table, finish);
    let completed = false;
    try {
      if (app.REDUCED || !table.userData.dealerRig) stock.setCutRemaining(null);
      else await C.tableMotion.pitch(app, table, marker, spot, { durationScale, cutCard: true });
      completed = gen === app.roomGen && exchanges.get(table) === finish;
      return completed;
    } finally { finish(completed); }
  }

  // Positions stay in table space. One instanced mesh replaces the two
  // stationary stocks for exactly the duration of the exchange.
  async function shuffle(app, table, L, { alive = () => true, status = () => {}, sound = false,
    cutRemaining = L === C.layouts.blackjack ? Math.ceil(L.decks * 52 / 5) : null } = {}) {
    const { dealerRig: rig, shoe, discard } = table.userData;
    if (!alive()) return;
    cancel(table);
    // If the last card of a round exposed the marker, no subsequent
    // pitch has had a chance to put it aside yet.
    if (shoe.userData.cutAtFront && (!await removeCutCard(app, table) || !alive())) return;
    const parked = table.getObjectByName('cut-card-aside');
    const { remaining, capacity } = shoe.userData;
    const priorDiscards = discard.userData.count;
    const gen = app.roomGen;
    const current = () => exchanges.get(table) === finish && gen === app.roomGen && alive();
    const reset = () => {
      shoe.userData.setCutRemaining(cutRemaining);
      shoe.userData.setCount(capacity);
      discard.userData.setCount(0);
      shoe.userData.openForShuffle(false);
    };
    if (app.REDUCED || !rig) {
      if (parked) C.cards.disposeProp(parked);
      reset();
      return;
    }
    const half = capacity / 2, used = capacity - remaining;
    const baccarat = L === C.layouts.baccarat;
    // The dealer reaches the near corners of the receiving stack.
    const pileGrip = PILE - (baccarat ? 0 : 0.055);
    const plan = C.baccaratRoads.shufflePlan(L.decks);
    const y = L.feltY + 0.001, z = L.rackPos[2] + 0.232;
    const xyz = (x, dy, dz = 0) => [x, y + dy, z + dz];
    const top = xyz(0, capacity * GAP), middle = xyz(0, half * GAP);
    const world = v => table.localToWorld(new THREE.Vector3(...v)).toArray();
    const pose = new THREE.Object3D(), pack = C.cards.makePack(capacity);
    pack.name = 'shuffle-packet';
    const marker = cutRemaining == null ? null : parked || C.cards.makeCutCard();
    const spot = cutSpot(L);
    if (marker) {
      marker.name = 'cut-card-aside';
      marker.position.set(...spot);
      marker.rotation.set(-Math.PI / 2, 0, 0);
      table.add(marker);
    }
    function put(i, x, height, depth, yaw = 0, pitch = 0, roll = 0) {
      pose.position.set(x, height, depth);
      pose.rotation.set(pitch, yaw, roll, 'YXZ');
      if (i === null) return C.cards.placeCutCard(marker, pose);
      pose.updateMatrix();
      pack.setMatrixAt(i, pose.matrix);
    }
    // What stands on the table at `t`, for the hands to stay out of.
    const stack = (x, from, to, depth, rise = 0, roll = 0) => ({
      at: [x, y + ((from + to - 1) / 2) * GAP + rise, depth], rotation: [0, 0, roll],
      half: [C.layouts.CARD_W / 2, Math.max(0, to - from) * GAP / 2, C.layouts.CARD_H / 2],
    });
    async function play(name, refs, label, render, stacks, hold, pace = 1) {
      if (!current()) return;
      status(label);
      const onProgress = t => {
        if (!current()) return;
        render(t);
        pack.instanceMatrix.needsUpdate = true;
      };
      const ms = C.handPaths.PATHS[name].dur * pace * (baccarat || /Pack$/.test(name) ? 1 : 0.9);
      await rig.play(app, name, {
        refs: Object.fromEntries(Object.entries(refs).map(([k, v]) => [k, world(v)])), ms, onProgress, stacks, hold,
      });
      onProgress(1);
    }

    const { claspTo: blend, inward } = C.handPaths;
    const clasp = (side, stack) => C.handPaths.clasp(side, { ...stack, felt: y });
    const cover = (side, stack) => C.handPaths.cover(side, { ...stack, felt: y });
    const { grip, ABOVE } = C.handPaths;
    const aside = side => [side === 'L' ? 1 : -1, 0];

    const panels = C.cards.frontPanels(shoe);
    const [sx, , sz] = L.shoePos, [dx, , dz] = L.discardPos;
    const yaw = L.shoeYaw, spec = C.layouts.shoe;
    // From the slope of the shoe the pack stands up, comes out over the
    // walls, turns square to the dealer between the two palms and is laid
    // down. Loading runs the same way back.
    const OUT = { stand: [0.30, 0.42], lift: [0.40, 0.55], carry: [0.52, 0.86], turn: [0.52, 0.74], lay: [0.68, 0.88], grab: 0.30, free: 0.88, come: ABOVE };
    const IN = { lay: [0.34, 0.15], carry: [0.46, 0.17], turn: [0.46, 0.26], lift: [0.62, 0.46], stand: [0.70, 0.61], grab: 0.14, free: 0.62, go: ABOVE, home: true };
    const phase = (t, [a, b]) => (a < b ? ease(t, a, b) : 1 - ease(t, b, a));
    function flight(t, times, count, base) {
      const [stand, lift, carry, turn, lay] = ['stand', 'lift', 'carry', 'turn', 'lay'].map(k => phase(t, times[k]));
      const thick = count * GAP, spin = yaw * (1 - turn), angle = mix(Math.PI / 2, 0, lay);
      const back = 0.048 - (count - 1) / 2 * GAP;
      // The pack is never lower than its own corners allow.
      const under = Math.sin(angle) * C.layouts.CARD_H / 2 + Math.cos(angle) * thick / 2;
      const over = 0.001 + base + under + (0.203 - base) * (1 - lay);
      return { stand, lift, carry, turn, lay, thick, spin, angle, center: [
        (sx + Math.sin(yaw) * back) * (1 - carry),
        L.feltY + (carry || lay ? over : 0.123 + 0.178 * lift),
        // Swung round in front of the dealer, as far out as the arms go.
        mix(sz + Math.cos(yaw) * back, z, carry) + 0.13 * 4 * carry * (1 - carry),
      ] };
    }
    function carryStock(t, times, count, base, idOf) {
      const f = flight(t, times, count, base);
      const nx = Math.sin(f.spin) * Math.sin(f.angle), ny = Math.cos(f.angle), nz = Math.cos(f.spin) * Math.sin(f.angle);
      const place = (i, id) => {
        const offset = ((count - 1) / 2 - i) * GAP;
        // Still in the shoe the cards lie in steps along the slope.
        const slope = (1 - f.stand) * (spec.center[2] - i * spec.step - (0.048 - i * GAP));
        const rise = (1 - f.stand) * (spec.center[1] + i * spec.rise - 0.123);
        put(id, f.center[0] + offset * nx + Math.sin(yaw) * slope, f.center[1] + offset * ny + rise,
          f.center[2] + offset * nz + Math.cos(yaw) * slope, f.spin,
          mix(spec.pitch, f.angle, f.stand));
      };
      for (let i = 0; i < count; i++) place(i, idOf(i));
      return place;
    }
    // The same flight as a box, and in the shoe as a flight of steps.
    function stockBoxes(t, times, count, base) {
      const f = flight(t, times, count, base), W = C.layouts.CARD_W / 2, H = C.layouts.CARD_H / 2;
      if (f.stand === 1) return [{ at: f.center, rotation: [f.angle, f.spin, 0], half: [W, f.thick / 2, H] }];
      return Array.from({ length: 6 }, (_, k) => {
        const i = (k + 0.5) / 6 * count - 0.5, tilt = mix(spec.pitch, Math.PI / 2, f.stand);
        const along = mix(spec.center[2] - i * spec.step, 0.048 - i * GAP, f.stand);
        return { at: [sx + Math.sin(yaw) * along, L.feltY + mix(spec.center[1] + i * spec.rise, 0.123, f.stand) + 0.178 * f.lift, sz + Math.cos(yaw) * along],
          rotation: [tilt, yaw, 0], half: [W, f.thick / 12, H] };
      });
    }
    // One palm at either end of the pack, however it is turned.
    function stockHold(side, t, times, count, base) {
      const f = flight(t, times, count, base), sign = side === 'L' ? 1 : -1;
      const face = (yaw + Math.PI / 2) * (1 - f.turn), d = [Math.cos(face), -Math.sin(face)];
      const ax = [Math.cos(f.spin), -Math.sin(f.spin)], sin = Math.sin(f.angle), cos = Math.cos(f.angle);
      const dot = (x, y) => Math.abs(x * d[0] + y * d[1]);
      const reach = C.layouts.CARD_W / 2 * dot(...ax) + f.thick / 2 * dot(Math.sin(f.spin) * sin, Math.cos(f.spin) * sin)
        + C.layouts.CARD_H / 2 * dot(Math.sin(f.spin) * cos, Math.cos(f.spin) * cos);
      const lean = (1 - f.stand) * (side === 'L' ? 0.00023 * count - 0.019 : 0.019) + (side === 'R' ? 0.010 * (1 - f.turn) : 0);
      // Loosen the fingers for as long as the pack turns between them.
      const out = sign * (reach + 0.009 + lean + 0.02 * 4 * f.turn * (1 - f.turn));
      const carried = {
        at: [f.center[0] + out * d[0], f.center[1] + C.layouts.CARD_H / 2 * (1 - f.turn), f.center[2] + out * d[1] - 0.03 * f.turn],
        roll: inward(side, 1.4), pitch: mix(0.55, 0.2, f.turn), yaw: face,
      };
      const laid = clasp(side, { x: f.center[0], depth: f.center[2], from: base, to: base + f.thick });
      laid.at[1] += f.center[1] - (y + base + f.thick / 2);
      return grip(blend(carried, laid, f.lay), t, times, d.map(v => v * sign));
    }

    function wash(t) {
      const spread = ease(t, 0.10, 0.34), settle = ease(t, 0.70, 0.94);
      const loose = spread * (1 - settle);
      for (let i = 0; i < capacity; i++) {
        const side = i < half ? -1 : 1, level = i % half;
        const angle = level * 2.4 + t * 7, radius = 0.117 * Math.sqrt((level + 1) / half);
        const sweep = Math.sin(progress(t, 0.34, 0.73) * Math.PI);
        const x = side * (0.214 - 0.106 * sweep + radius * Math.cos(angle));
        put(i, x * loose + side * SIDE * settle,
          y + GAP * mix(i * (1 - spread) + (level % 28) * spread, level, settle),
          z + loose * (0.022 + 0.064 * sweep + 0.066 * Math.sin(angle)),
          loose * 1.8 * Math.sin(i + t * 6));
      }
    }

    function washStacks(t) {
      const spread = ease(t, 0.10, 0.34), settle = ease(t, 0.70, 0.94), loose = spread * (1 - settle);
      const sweep = Math.sin(progress(t, 0.34, 0.73) * Math.PI);
      const height = mix(mix(capacity, 28, spread), half, settle) * GAP;
      // The corners of cards lying askew stick out.
      const askew = Math.min(0.95, 1.8 * loose), W = C.layouts.CARD_W / 2, H = C.layouts.CARD_H / 2;
      const across = W * Math.cos(askew) + H * Math.sin(askew), along = H * Math.cos(askew) + W * Math.sin(askew);
      return [-1, 1].map(side => ({
        at: [side * ((0.214 - 0.106 * sweep) * loose + SIDE * settle), y + height / 2, z + loose * (0.022 + 0.064 * sweep)],
        half: [across + 0.117 * loose, height / 2, along + 0.066 * loose],
      }));
    }

    // The palms spread the cards and stir them, then push each heap square
    // from the outside.
    function washHold(side, t) {
      const [right, left] = washStacks(t), { at, half: size } = side === 'L' ? left : right;
      const settle = ease(t, 0.64, 0.80), low = at[1] - y - size[1];
      const heap = { x: at[0], from: low, to: low + 2 * size[1], depth: at[2] };
      const out = 0.045 + 0.027 * (1 - ease(t, 0.10, 0.34));
      return grip(blend(cover(side, { ...heap, out }), clasp(side, { ...heap, half: size[0] }), settle), t, { grab: 0.10, free: 0.95 }, aside(side));
    }

    // Leave both unprocessed stocks and every finished packet in place.
    // The inside corners spring off the thumbs from bottom to top.
    async function riffle(ids, pass, total) {
      const size = ids.length, perSide = size / 2, done = pass * size;
      const stock = half - pass * perSide;
      const topY = (done + size) * GAP;
      let lastBeat = -1;
      await play('rifflePacket', {
        rack: xyz(0, stock * GAP), shoe: xyz(0, perSide * GAP),
        rim: xyz(0, topY + 0.026), target: xyz(0, topY, pileGrip),
      }, 'Riffle ' + (pass + 1) + ' of ' + total + ' · ' + perSide + ' + ' + perSide + ' cards', t => {
        const lift = ease(t, 0.16, 0.34), curl = ease(t, 0.34, 0.44);
        // Clear the accumulated pile before moving over it. On the last
        // blackjack pass it is already five decks high.
        const press = ease(t, 0.66, 0.74);
        const raise = glide(t, 0.72, 0.85), move = glide(t, 0.77, 0.955);
        const carry = done * GAP * raise + 0.026 * (raise - move);
        const beat = Math.floor((t - 0.44) / 0.052);
        if (sound && beat > lastBeat && beat < 5) { C.sound?.play('card'); lastBeat = beat; }
        ids.forEach((id, n) => {
          const sign = n % 2 ? 1 : -1, level = Math.floor(n / 2);
          const start = 0.44 + 0.205 * n / size;
          const fall = ease(t, start, start + 0.045);
          const angle = curl * (1 - fall) * 0.365;
          const x = mix(SIDE, 0.091, lift) - 0.033 * curl - 0.008 * fall;
          const height = GAP * mix(mix(id % half, level, lift), n, fall);
          put(id, sign * x * (1 - press),
            y + height + Math.sin(angle) * 0.07 + 0.065 * arc(t, 0.16, 0.34) + carry,
            z + sign * 0.006 * curl * (1 - press) + PILE * move, 0, 0, -sign * angle);
        });
      }, t => {
        const { from, to, x, depth, rise, angle } = packet(t);
        return [
          stack(0, 0, done, z + PILE),
          ...[-1, 1].flatMap(sign => [
            stack(sign * SIDE, 0, stock - perSide, z),
            stack(sign * x, from, to, depth, rise, -sign * angle),
          ]),
        ];
      }, (side, t) => {
        // A palm over each half while they spring together, then both
        // hands at the sides to press them home and carry them over.
        const { from, to, x, depth, rise, angle } = packet(t), low = rise - Math.sin(angle) * 0.07;
        const at = { x: -inward(side, x), depth };
        return grip(blend(cover(side, { ...at, from: from * GAP + rise, to: to * GAP + rise, tilt: angle }),
          clasp(side, { ...at, from: from * GAP + low, to: to * GAP + low }), ease(t, 0.62, 0.74)),
        t, { grab: 0.16, free: 0.95, come: [0.02, 0.085, 0], go: [0.045, 0.03, 0] }, aside(side));
      });
      // Either half of the packet as it is taken, sprung and pressed home.
      function packet(t) {
        const lift = ease(t, 0.16, 0.34), curl = ease(t, 0.34, 0.44), press = ease(t, 0.66, 0.74);
        const raise = glide(t, 0.72, 0.85), move = glide(t, 0.77, 0.955), fallen = progress(t, 0.44, 0.69);
        const angle = curl * (1 - fallen) * 0.365, from = (stock - perSide) * (1 - lift);
        return {
          from, to: from + mix(perSide, size, fallen), depth: z + PILE * move, angle,
          x: (mix(SIDE, 0.091, lift) - 0.033 * curl - 0.008 * fallen) * (1 - press),
          rise: Math.sin(angle) * 0.07 + 0.065 * arc(t, 0.16, 0.34) + done * GAP * raise + 0.026 * (raise - move),
        };
      }
    }

    // The upper half comes forward, then the lower half goes on top of it.
    const CUT = [{ grab: 0.15, from: 0.16, to: 0.37, free: 0.38 }, { grab: 0.55, from: 0.56, to: 0.86, free: 0.87 }];
    function cutHalves(t) {
      return CUT.map(({ from, to }, k) => {
        const move = ease(t, from, to), start = k ? 0 : half, end = k ? half : 0;
        // Up first, across, and down again.
        const level = k ? mix(start, end, C.ik.smooth(progress(t, from, mix(from, to, 0.5))))
          : mix(start, end, C.ik.smooth(progress(t, mix(from, to, 0.45), to)));
        return { from: level, depth: z + PILE * (1 - move), rise: (k ? 0.030 : 0.012) * arc(t, from, to) };
      });
    }
    function cut(t) {
      const [upper, lower] = cutHalves(t);
      plan.square.forEach((id, i) => {
        const part = i >= half ? upper : lower;
        put(id, 0, y + (part.from + i % half) * GAP + part.rise, part.depth);
      });
    }
    const cutStacks = t => cutHalves(t).map(({ from, depth, rise }) => stack(0, from, from + half, depth, rise));
    function cutHold(side, t) {
      const [upper, lower] = cutHalves(t).map(({ from, depth, rise }) => clasp(side, {
        x: 0, from: from * GAP + rise, to: (from + half) * GAP + rise, depth }));
      const over = C.ik.smooth((t - CUT[0].free) / (CUT[1].grab - CUT[0].free));
      const pose = blend(upper, lower, over);
      // Open the hands on the way from one half to the other.
      const open = 4 * over * (1 - over);
      pose.at[0] += (side === 'L' ? 1 : -1) * 0.035 * open;
      pose.at[1] += 0.03 * open;
      return grip(pose, t, { grab: CUT[0].grab, free: CUT[1].free }, aside(side));
    }

    async function insertMarker() {
      // Start between two cards, leaving the yellow top edge visible.
      put(null, 0, y + (cutRemaining - 0.5) * GAP, z);
      const slot = marker.position.toArray();
      marker.position.set(...spot);
      await play('insertCutCard', { shoe: spot, target: top, rack: slot }, 'Inserting the cut card', t => {
        const carry = ease(t, 0.28, 0.51), slide = ease(t, 0.51, 0.70);
        // The marker stays in the fingers from the felt to the gap. They
        // push it on for the last centimetres from outside the pack.
        const palm = t > 0.28 && t < 0.70 && rig.handContactWorld?.('R');
        if (palm) {
          const [x, height, depth] = table.worldToLocal(new THREE.Vector3().copy(palm)).toArray();
          marker.position.set(x + mix(0.064, 0.100, slide), Math.max(spot[1], height), depth + 0.025);
          return;
        }
        marker.position.set(
          mix(spot[0], -0.184, carry) + 0.184 * slide,
          mix(spot[1], slot[1], carry) + 0.042 * (arc(t, 0.28, 0.51) + carry - slide),
          mix(spot[2], slot[2], carry));
      }, () => [stack(0, 0, capacity, z)], (side, t) => {
        if (side === 'R' && t < 0.80) return null;
        const pose = clasp(side, { x: 0, from: 0, to: capacity * GAP, depth: z });
        if (side === 'L') return grip(pose, t, { grab: 0.15, free: 0.92 }, aside(side));
        return grip(pose, (t - 0.80) / 0.20, { grab: 0.55, free: 0.70 }, aside(side));
      });
    }

    // One 26 + 26 riffle per deck, with both stocks still on the felt.
    const batches = plan.packets;
    function finish(completed) {
      if (exchanges.get(table) !== finish) return;
      exchanges.delete(table);
      C.cards.disposeProp(pack);
      if (marker) C.cards.disposeProp(marker);
      if (completed) reset();
      else {
        shoe.userData.setCount(remaining);
        discard.userData.setCount(priorDiscards);
        shoe.userData.openForShuffle(false);
      }
    }
    exchanges.set(table, finish);
    let completed = false;
    try {
      for (let i = 0; i < used; i++) put(i, dx, y + 0.018 + i * GAP, dz);
      if (remaining) carryStock(0, OUT, remaining, used * GAP, i => capacity - 1 - i);
      table.add(pack);
      shoe.userData.openForShuffle(true);
      shoe.userData.setCount(0);
      discard.userData.setCount(0);
      // The used cards come over first, then the stock goes on top of them.
      const muck = t => {
        const lift = ease(t, 0.34, 0.50), carry = ease(t, 0.46, 0.86), down = ease(t, 0.70, 0.88);
        const from = 0.018 * (1 - down) + 0.11 * (lift - down);
        return { x: dx * (1 - carry), depth: mix(dz, z, carry), from, to: from + used * GAP };
      };
      const muckHold = (side, t) => grip(clasp(side, muck(t)), t, { grab: 0.32, free: 0.88 }, aside(side));
      const showMuck = t => {
        const { x, from, depth } = muck(t);
        for (let i = 0; i < used; i++) put(i, x, y + from + i * GAP, depth);
      };
      if (used) {
        await play('carryPack', { shoe: [dx, y + 0.018 + used * GAP / 2, dz], target: middle },
          'Collecting the discards · ' + used + ' cards', showMuck,
          t => { const { x, from, to, depth } = muck(t);
            return [{ at: [x, y + (from + to) / 2, depth], half: [C.layouts.CARD_W / 2, (to - from) / 2, C.layouts.CARD_H / 2] }]; }, muckHold, 1.35);
      }
      if (remaining) {
        await play('carryPack', { shoe: [sx, L.feltY + 0.216, sz], target: top },
          'Emptying the shoe · ' + remaining + ' cards', t => carryStock(t, OUT, remaining, used * GAP, i => capacity - 1 - i),
          t => [stack(0, 0, used, z), ...stockBoxes(t, OUT, remaining, used * GAP), ...(t < OUT.lift[0] + 0.025 ? panels : [])],
          (side, t) => stockHold(side, t, OUT, remaining, used * GAP));
      }
      await play('washShoe', { shoe: top, target: xyz(0, 0), rack: middle },
        'Washing ' + L.decks + ' decks · ' + capacity + ' cards', wash, washStacks, washHold);
      for (let pass = 0; pass < batches.length && current(); pass++) {
        await riffle(batches[pass], pass, batches.length);
      }
      await play('squarePack', { shoe: xyz(0, half * GAP, PILE), target: top }, 'Cutting the pack', cut, cutStacks, cutHold);
      if (marker && current()) await insertMarker();
      await play('loadPack', { shoe: [sx, L.feltY + 0.216, sz], target: middle }, 'Loading ' + capacity + ' cards',
        t => {
          const place = carryStock(t, IN, capacity, 0, i => plan.draw[i]);
          if (marker) place(capacity - cutRemaining - 0.5, null);
        }, t => [...stockBoxes(t, IN, capacity, 0), ...(t > IN.lift[0] - 0.025 ? panels : [])], (side, t) => stockHold(side, t, IN, capacity, 0));
      completed = current();
    } finally { finish(completed); }
  }
  C.shoeMotion = { shuffle, cancel, removeCutCard };
})();
