(() => {
  const C = (globalThis.CASINO ??= {});
  const GAP = 0.00056, SIZE = 52, HALF = SIZE / 2;
  const mix = (a, b, t) => a + (b - a) * t;
  const phase = (t, a, b) => Math.min(1, Math.max(0, (t - a) / (b - a)));
  const ease = (t, a, b) => C.tween.easings.inOutCubic(phase(t, a, b));
  const lift = t => 4 * t * (1 - t);

  // One hand takes the top card from a flat pack. A short stroke pitches
  // it face down. The hand recovers while the card travels to its box.
  C.handPaths.PATHS.uthPitch = {
    dur: 860, continuous: true, packet: true, grip: 'card', anchor: 'palm', hands: { L: [
      { at: 0.12, ref: 'shoe', offset: [0, 0.066, 0] },
      { at: 0.23, ref: 'shoe', event: 'grab' },
      { at: 0.42, ref: 'shoe', offset: [-0.105, 0.057, 0.063] },
      { at: 0.64, ref: 'target', ease: 'accelerate', event: 'release' },
      { at: 0.72, ref: 'target', offset: [-0.034, 0.020, 0.044], ease: 'outCubic' },
      { at: 1, ref: 'shoe', offset: [0, 0.074, -0.018], arc: 0.042 },
    ] },
  };
  // Roll the near corner over its long edge. The opposite corner remains
  // on the cloth. Mirror both the arc and the hand for the far two boxes.
  C.handPaths.PATHS.uthTurn = {
    dur: 555, continuous: true, packet: true, grip: 'card', anchor: 'palm', mirrorBySide: 'target', hands: { R: [
      { at: 0.17, ref: 'shoe', offset: [0, 0.06, -0.025] },
      { at: 0.28, ref: 'shoe', event: 'grab' },
      { at: 0.39, ref: 'target', offset: [-0.043, -0.038, 0] },
      { at: 0.50, ref: 'target' },
      { at: 0.61, ref: 'target', offset: [0.043, -0.038, 0] },
      { at: 0.72, ref: 'rim', event: 'release' },
      { at: 0.83, ref: 'rim', offset: [0, 0.07, -0.05] },
      { at: 1, rest: true },
    ] },
  };

  function create(app, table) {
    const L = C.layouts.uth;
    const { deck, discard, dealerRig: rig } = table.userData;
    const dealer = table.getObjectByName('uth-dealer');
    const gen = app.roomGen;
    const props = new Set(), cards = new Map(), stakes = new Map();
    let disposed = false, cancelMotion;
    const alive = () => !disposed && app.roomGen === gen;
    function sound(name) {
      if (alive() && table.userData.seated && !app.REDUCED) C.sound?.play(name);
    }
    const world = v => table.localToWorld(new THREE.Vector3(...v)).toArray();
    const localPalm = side => {
      const palm = rig.handContactWorld?.(side);
      return palm && table.worldToLocal(palm.clone());
    };
    const add = (prop, name) => {
      prop.name = name;
      props.add(prop);
      table.add(prop);
      return prop;
    };
    const release = prop => { if (props.delete(prop)) C.cards.disposeProp(prop); };
    const resetStock = () => { deck.userData.setCount(SIZE); discard.userData.setCount(0); };
    // Shift weight onto the balls of the feet for the whole flop or
    // turn/river sequence. The normal torso and arm solve handles the rest.
    function reach(t) {
      if (!dealer || app.REDUCED) return;
      dealer.rotation.x = t * 0.275;
      dealer.position.y = 0.12 * Math.sin(dealer.rotation.x);
    }
    function dispose() {
      if (disposed) return;
      disposed = true;
      cancelMotion?.();
      reach(0);
      rig?.stop('arms');
      props.forEach(release);
      cards.clear();
      stakes.clear();
      resetStock();
    }

    // All props live under the table, including cards in transit. Convert
    // only hand targets to world space for the south-facing dealer.
    async function play(name, refs, ms, update) {
      if (!alive()) return;
      const onProgress = t => { if (alive()) update(t); };
      if (rig && !app.REDUCED) await rig.play(app, name, {
        refs: Object.fromEntries(Object.entries(refs).map(([key, pos]) => [key, world(pos)])),
        onProgress, ms,
      });
      onProgress(1);
    }

    async function shuffle() {
      if (app.REDUCED || !rig) return resetStock();
      const used = discard.userData.count;
      const [sx, , sz] = L.deckPos, [dx, , dz] = L.discardPos;
      const y = L.feltY + GAP, z = -0.345;
      const middle = [0, y + HALF * GAP, z], top = [0, y + SIZE * GAP, z];
      const stock = add(C.cards.makePack(SIZE), 'uth-shuffle');
      const pose = new THREE.Object3D();
      function place(i, x, height, depth, roll = 0) {
        pose.position.set(x, height, depth);
        pose.rotation.z = roll;
        pose.updateMatrix();
        stock.setMatrixAt(i, pose.matrix);
      }
      function move(t, returning) {
        const start = returning ? 0.23 : 0.18, end = returning ? 0.75 : 0.85;
        const u = phase(t, start, end);
        const travel = ease(t, returning ? 0.43 : 0.48, end);
        for (let i = 0; i < SIZE; i++) {
          const muck = !returning && i < used;
          const base = muck ? 0.019 - GAP : returning ? 0 : -used * GAP;
          const k = returning ? travel : 1 - travel;
          place(i, (muck ? dx : sx) * k, y + i * GAP + base * k
            + lift(u) * (returning ? 0.104 : 0.19), mix(z, muck ? dz : sz, k));
        }
        stock.instanceMatrix.needsUpdate = true;
      }

      // The bottom card on the right lands just after its left neighbour.
      // Each leaf rotates about its outside edge until released by the thumb.
      function riffle(t) {
        const split = ease(t, 0.14, 0.33), flex = ease(t, 0.33, 0.44), join = ease(t, 0.73, 0.90);
        for (let i = 0; i < SIZE; i++) {
          const upper = i >= HALF, sign = upper ? 1 : -1, level = i % HALF;
          const order = 2 * level + Number(upper), start = 0.44 + 0.235 * order / SIZE;
          const fall = ease(t, start, start + 0.05), angle = flex * (1 - fall) * 0.36;
          const spacing = (0.096 * split - 0.037 * flex - 0.009 * fall) * (1 - join);
          const row = mix(mix(i, level, ease(split, 0.8, 1)), order, fall);
          place(i, sign * spacing, y + row * GAP + Math.sin(angle) * C.layouts.CARD_W / 2
            + (upper ? 0.017 * lift(split) : 0), z + sign * 0.006 * flex * (1 - join), sign * angle);
        }
        stock.instanceMatrix.needsUpdate = true;
      }
      function cut(t) {
        const split = ease(t, 0.14, 0.39), raise = ease(t, 0.39, 0.55), join = ease(t, 0.55, 0.84);
        for (let i = 0; i < SIZE; i++) {
          const upper = i >= HALF;
          const edge = upper ? 0.055 * lift(split) : 0.095 * raise * (1 - join);
          const row = i + HALF * (upper ? -split : raise);
          place(i, (upper ? 1 : -1) * 0.14 * (split - join), y + row * GAP + edge, z);
        }
        stock.instanceMatrix.needsUpdate = true;
      }

      move(0, false);
      deck.userData.setCount(0);
      discard.userData.setCount(0);
      try {
        await play('unloadShoe', {
          shoe: [sx - 0.052, top[1] - used * GAP, sz],
          rack: used ? [dx + 0.05, L.feltY + 0.019 + used * GAP, dz] : [-0.09, y + 0.01, z],
          target: [0.055, top[1], z], rim: [-0.055, y + used * GAP, z],
        }, 1000, t => move(t, false));
        for (let i = 0; i < 2 && alive(); i++) {
          let beat = 0;
          await play('shuffleRiffle', { target: [0, y, z] }, 1330, t => {
            riffle(t);
            if (beat < 4 && t >= 0.44 + beat * 0.064) { sound('card'); beat++; }
          });
        }
        await play('cutShoe', { shoe: top, rim: middle, rack: middle, target: top }, 1040, cut);
        await play('loadPacket', { shoe: [0.055, top[1], z], target: [sx - 0.055, top[1], sz] },
          810, t => move(t, true));
      } finally {
        release(stock);
        if (alive()) resetStock();
      }
    }

    async function deal({ zone, index, card }) {
      const key = zone + '-' + index, to = L[zone + 'Slots'][index];
      const mesh = add(C.cards.makeCard(card, 'red'), 'uth-' + key);
      cards.set(key, mesh);
      mesh.rotation.set(-Math.PI / 2, Math.PI, 0);
      mesh.visible = false;
      const from = [L.deckPos[0], L.feltY + deck.userData.surface, L.deckPos[2]];
      const contact = p => [p[0] - 0.043, p[1] + 0.001, p[2] - 0.057];
      const launch = [Math.max(0.075, to[0] * 0.72), L.cardY + (zone === 'player' ? 0.105 : 0.061),
        zone === 'dealer' ? to[2] : -0.204];
      let start;
      await play('uthPitch', { shoe: contact(from), target: contact(launch) }, 860, t => {
        if (t < 0.23) return;
        if (!mesh.visible) {
          mesh.visible = true;
          deck.userData.setCount(deck.count - 1);
        }
        if (t < 0.64) {
          const palm = localPalm('L');
          if (palm) mesh.position.set(palm.x + 0.043, Math.max(L.cardY, palm.y - 0.001), palm.z + 0.057);
          else mesh.position.set(...from);
          mesh.rotation.z = 0.105 * lift(phase(t, 0.23, 0.64));
          return;
        }
        if (!start) {
          sound('card');
          const palm = t < 0.70 && localPalm('L');
          start = palm ? [palm.x + 0.043, Math.max(L.cardY, palm.y - 0.001), palm.z + 0.057] : launch;
        }
        const u = phase(t, 0.64, 1);
        mesh.position.set(...C.cards.sampleCardSlide(start, to, u));
        // Clear the two core chip stacks before touching down at the seat.
        if (zone === 'player') mesh.position.y = mix(start[1], to[1], u * u);
        mesh.rotation.z = (to[0] < 0 ? 1 : -1) * 0.048 * lift(u);
      });
      // Return to neutral instead of holding an active IK pose during a quiz.
      if (zone === 'board' && index === 4) await play('baccaratRest', {}, 340, () => {});
    }

    function animate(ms, update) {
      if (!alive()) return;
      if (app.REDUCED) return update(1);
      const start = performance.now();
      return new Promise(resolve => {
        const hook = () => {
          const t = phase(performance.now() - start, 0, ms);
          if (alive()) update(C.ik.smooth(t));
          if (t === 1 || !alive()) hook.cancel();
        };
        cancelMotion = hook.cancel = () => { app.offFrame(hook); cancelMotion = null; resolve(); };
        app.onFrame(hook);
      });
    }
    async function reveal({ zone, index }) {
      const mesh = cards.get(zone + '-' + index);
      const [x, y, z] = L[zone + 'Slots'][index];
      const sign = x > 0.05 ? 1 : -1;
      const roll = u => {
        const angle = sign * Math.PI * (1 - u);
        if (u >= 0.5 && Math.abs(mesh.rotation.y) > Math.PI / 2) sound('card');
        mesh.rotation.y = angle;
        mesh.position.y = y + Math.abs(Math.sin(angle)) * C.layouts.CARD_W / 2;
      };
      // The player tables their own cards without a reach across the bets.
      if (zone === 'player') return animate(380, roll);
      if (zone === 'board' && dealer && !dealer.rotation.x) await animate(280, reach);
      const edge = 0.061;
      await play('uthTurn', {
        shoe: [x + sign * edge, y, z - 0.079], target: [x, y + 0.07 + edge, z - 0.079],
        rim: [x - sign * edge, y, z - 0.079],
      }, 555, t => roll(phase(t, 0.28, 0.72)));
      if (zone === 'board' && (index === 2 || index === 4)) await animate(280, t => reach(1 - t));
    }

    function stack(amount, name) {
      const group = add(new THREE.Group(), name);
      C.layouts.chipBreakdown(amount).forEach((value, i) => {
        const chip = C.chips.makeChip(value);
        chip.position.y = i * C.chips.CHIP_H;
        group.add(chip);
      });
      return group;
    }

    async function bet({ spot, amount }) {
      const chips = stack(amount, 'uth-stake-' + spot);
      stakes.set(spot, chips);
      chips.position.set(...L.chipSource);
      chips.position.x *= Math.sign(L.spots[spot].pos[0]);
      await C.chips.slideStack(app, chips, L.spots[spot].pos, { ms: 310 });
      sound('chip');
    }

    async function settle({ spot, net }) {
      const chips = stakes.get(spot);
      if (!chips) return;
      stakes.delete(spot);
      const pos = L.spots[spot].pos;
      if (net < 0) {
        await C.tableMotion.transferStack(app, table, chips, L, false, pos, alive);
        sound('chipSweep');
        release(chips);
        return;
      }
      const returning = [chips];
      if (net > 0) {
        const pay = stack(net, 'uth-profit-' + spot);
        const beside = [pos[0] + 0.064 * Math.sign(pos[0]), pos[1], pos[2]];
        await C.tableMotion.transferStack(app, table, pay, L, true, beside, alive);
        returning.push(pay);
      }
      if (!alive()) return;
      sound(net > 0 ? 'chip' : 'push');
      // Hold the settled stacks in place so the payout can be checked
      // separately from the original stake before both return to the seat.
      await animate(550, () => {});
      if (!alive()) return;
      await Promise.all(returning.map((prop, i) => C.chips.slideStack(app, prop,
        [Math.sign(pos[0]) * (L.chipSource[0] + i * 0.066), L.chipSource[1], L.chipSource[2]], { ms: 460 })));
      returning.forEach(release);
    }

    async function collect() {
      const all = [...cards.values()];
      if (all.length && rig && !app.REDUCED) {
        // The rake retrieves the two distant cards first. The hands can
        // then square the shorter rows directly, without overextension.
        const seat = [...cards].filter(([key]) => key.startsWith('player-')).map(([, mesh]) => mesh);
        const center = [0, L.cardY, -0.32];
        if (seat.length) {
          const starts = seat.map(mesh => mesh.position.clone());
          const target = new THREE.Vector3(...center);
          const edge = [0, L.cardY, L.playerSlots[0][2]];
          await C.tableMotion.gather(app, table, edge, center, t => {
            if (alive()) seat.forEach((mesh, i) => {
              mesh.position.copy(starts[i]).lerp(target, t);
              mesh.position.y += (i + 1) * 0.0016 * t;
            });
          }, { radius: 0.098, alive });
        }
        const starts = all.map(mesh => mesh.position.clone());
        const ends = all.map((_, i) => new THREE.Vector3(0, L.cardY + i * 0.0016, center[2]));
        await play('squareRows', { target: center }, 970, t => {
          const u = ease(t, 0.32, 0.76);
          all.forEach((mesh, i) => {
            mesh.position.copy(starts[i]).lerp(ends[i], u);
          });
        });
        const [dx, , dz] = L.discardPos;
        const height = discard.userData.surface;
        const hidden = all.map(mesh => Math.cos(mesh.rotation.y) < 0);
        let lastGrip;
        await play('loadPacket', { shoe: [0, L.cardY + all.length * 0.0016, center[2]],
          target: [dx, L.feltY + 0.118, dz] }, 950, t => {
          if (t < 0.23) return;
          if (t < 0.75) lastGrip = localPalm('R');
          const drop = ease(t, 0.75, 0.95);
          const angle = Math.PI * ease(t, 0.43, 0.74);
          const x = mix(lastGrip?.x ?? 0, dx, drop), z = mix(lastGrip?.z ?? center[2], dz, drop);
          const base = Math.max(L.cardY, (lastGrip?.y ?? L.cardY) - all.length * 0.0016);
          all.forEach((mesh, i) => {
            mesh.position.set(x, mix(base + i * 0.0016 + Math.sin(angle) * 0.07,
              L.feltY + height + i * GAP, drop), z);
            mesh.rotation.y = hidden[i] ? Math.PI : angle;
          });
        });
      }
      if (!alive()) return;
      discard.userData.setCount(discard.userData.count + all.length);
      all.forEach(release);
      cards.clear();
    }

    async function perform(action) {
      if (!alive()) return;
      switch (action.type) {
        case 'shuffle': return shuffle();
        case 'deal': return deal(action);
        case 'reveal': return reveal(action);
        case 'bet': return bet(action);
        case 'settle': return settle(action);
        case 'collect': return collect();
        default: throw new Error('Unknown UTH training action ' + action.type);
      }
    }
    return { perform, dispose };
  }

  C.uthActions = { create };
})();
