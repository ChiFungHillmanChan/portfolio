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
    async function play(name, refs, label, render) {
      if (!current()) return;
      status(label);
      const onProgress = t => {
        if (!current()) return;
        render(t);
        pack.instanceMatrix.needsUpdate = true;
      };
      const ms = C.handPaths.PATHS[name].dur * (baccarat ? 1 : 0.64);
      await rig.play(app, name, {
        refs: Object.fromEntries(Object.entries(refs).map(([k, v]) => [k, world(v)])), ms, onProgress,
      });
      onProgress(1);
    }

    const [sx, , sz] = L.shoePos, [dx, , dz] = L.discardPos;
    const yaw = L.shoeYaw, spec = C.layouts.shoe;
    const stockGrip = [sx - 0.088, y + 0.158, sz + 0.02];
    // Stand the cards upright behind the sloping hood, then lift past the
    // side walls. On return, reverse that path with the new top card first.
    function exchange(t, loading) {
      const u = loading ? 0.99 - t : t;
      const stand = ease(u, 0.18, 0.33), lift = ease(u, 0.33, 0.48), carry = ease(u, 0.48, 0.85);
      const pitch = mix(spec.pitch, Math.PI / 2, stand);
      const count = loading ? capacity : remaining;
      const carryCard = (i, id) => {
        const level = capacity - 1 - i;
        const back = mix(spec.center[2] - i * spec.step, 0.048 - i * GAP, stand);
        const height = mix(spec.center[1] + i * spec.rise, 0.123, stand) + 0.178 * lift;
        // Keep the pack rigid as it turns onto its long edge.
        const angle = pitch * (1 - carry), spin = yaw * (1 - carry);
        const offset = ((count - 1) / 2 - i) * GAP;
        const along = back * (1 - carry) + offset * (Math.sin(angle) - (1 - carry)) * lift;
        put(id,
          sx * (1 - carry) + Math.sin(spin) * along,
          mix(L.feltY + height, y + level * GAP - offset, carry)
            + offset * Math.cos(angle) * lift + 0.09 * arc(u, 0.48, 0.85),
          mix(sz, z, carry) + Math.cos(spin) * along, spin, angle);
      };
      for (let i = 0; i < count; i++) carryCard(i, loading ? plan.draw[i] : capacity - 1 - i);
      if (loading && marker) carryCard(capacity - cutRemaining - 0.5, null);
      if (loading) return;
      for (let i = 0; i < used; i++) {
        put(i, dx * (1 - carry), mix(L.feltY + 0.019 + 0.17 * lift, y, carry)
          + i * GAP + 0.055 * arc(u, 0.48, 0.85), mix(dz, z, carry));
      }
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
        const lift = ease(t, 0.12, 0.32), curl = ease(t, 0.32, 0.44);
        // Clear the accumulated pile before moving over it. On the last
        // blackjack pass it is already five decks high.
        const press = ease(t, 0.69, 0.79);
        const raise = ease(t, 0.79, 0.86), move = ease(t, 0.86, 0.96);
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
          const turn = sign > 0 ? Math.PI * lift : 0;
          put(id, sign * x * (1 - press),
            y + height + Math.sin(angle) * 0.07 + 0.065 * arc(t, 0.12, 0.32) + carry,
            z + sign * 0.006 * curl * (1 - press) + PILE * move, turn, 0, angle);
        });
      });
    }

    function cut(t) {
      const split = ease(t, 0.14, 0.39), lift = ease(t, 0.39, 0.55), join = ease(t, 0.55, 0.84);
      plan.square.forEach((id, i) => {
        const upper = i >= half;
        const level = upper ? i - half * split : i + half * lift;
        const rise = upper ? 0.055 * arc(t, 0.14, 0.39) : 0.024 * arc(t, 0.55, 0.84);
        put(id, (upper ? 1 : -1) * 0.141 * (split - join), y + level * GAP + rise, z + PILE * (1 - split));
      });
    }

    async function insertMarker() {
      const ahead = capacity - cutRemaining;
      // Start between two cards, leaving the yellow top edge visible.
      put(null, 0, y + (cutRemaining - 0.5) * GAP, z);
      const slot = marker.position.toArray();
      marker.position.set(...spot);
      await play('insertCutCard', { shoe: spot, target: top, rack: slot }, 'Inserting the cut card', t => {
        const lift = ease(t, 0.15, 0.42) - ease(t, 0.73, 0.91);
        for (let i = 0; i < ahead; i++) {
          put(plan.draw[i], 0.102 * lift, y + (capacity - 1 - i) * GAP + 0.076 * lift, z);
        }
        const carry = ease(t, 0.28, 0.51), slide = ease(t, 0.51, 0.70);
        marker.position.set(
          mix(spot[0], -0.184, carry) + 0.184 * slide,
          mix(spot[1], slot[1], carry) + 0.042 * (arc(t, 0.28, 0.51) + carry - slide),
          mix(spot[2], slot[2], carry));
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
      exchange(0, false);
      table.add(pack);
      shoe.userData.openForShuffle(true);
      shoe.userData.setCount(0);
      discard.userData.setCount(0);
      await play('unloadShoe', {
        shoe: stockGrip, target: xyz(0.055, capacity * GAP),
        rack: used ? [dx + 0.08, y + 0.019 + used * GAP, dz] : xyz(-0.095, 0.025),
        rim: xyz(-0.056, used * GAP),
      }, 'Emptying the shoe · ' + capacity + ' cards', t => exchange(t, false));
      await play('washShoe', { shoe: top, target: xyz(0, 0), rack: middle },
        'Washing ' + L.decks + ' decks · ' + capacity + ' cards', wash);
      for (let pass = 0; pass < batches.length && current(); pass++) {
        await riffle(batches[pass], pass, batches.length);
      }
      await play('cutShoe', {
        shoe: xyz(0, capacity * GAP, pileGrip), rim: xyz(0, half * GAP, pileGrip), rack: middle, target: top,
      }, 'Cutting the pack', cut);
      if (marker && current()) await insertMarker();
      await play('reloadShoe', { shoe: stockGrip, rack: [sx - 0.175, y + 0.151, sz + 0.065], target: top },
        'Loading ' + capacity + ' cards', t => exchange(t, true));
      completed = current();
    } finally { finish(completed); }
  }
  C.shoeMotion = { shuffle, cancel, removeCutCard };
})();
