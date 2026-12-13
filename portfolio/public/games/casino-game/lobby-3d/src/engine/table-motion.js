(() => {
  const C = (globalThis.CASINO ??= {});
  const clamp = t => Math.min(1, Math.max(0, t));
  const smooth = t => t * t * (3 - 2 * t);
  const phase = (t, start, end) => smooth(clamp((t - start) / (end - start)));
  const world = (table, xyz) => table.localToWorld(new THREE.Vector3(...xyz)).toArray();
  const local = (table, xyz) => table.worldToLocal(new THREE.Vector3(...xyz)).toArray();
  const mix = (a, b, t) => a + (b - a) * t;

  // The practice drill uses a short packet. The top half slides
  // right, opposing inside corners rise, then the leaves fall in alternating
  // order. A leaf pivots on its outside edge until released by the thumb.
  const LEAVES = 24, GAP = 0.00145;
  function riffleLeaf(index, t) {
    const half = LEAVES / 2, level = index % half;
    const sign = index < half ? -1 : 1, order = 2 * level + (sign > 0 ? 1 : 0);
    const split = phase(t, 0.14, 0.33), curl = phase(t, 0.33, 0.44);
    const drop = phase(t, 0.44 + 0.24 * order / LEAVES, 0.49 + 0.24 * order / LEAVES);
    const square = phase(t, 0.73, 0.90);
    const angle = curl * (1 - drop) * 0.33;
    const spacing = 0.095 * split - 0.036 * curl - 0.008 * drop;
    return {
      x: sign * spacing * (1 - square),
      y: GAP * (mix(mix(index, level, phase(split, 0.8, 1)), order, drop) + 1)
        + Math.sin(angle) * 0.070 + (sign > 0 ? 0.009 * Math.sin(Math.PI * split) : 0),
      z: sign * 0.006 * curl * (1 - square),
      tilt: sign * angle, yaw: sign * split * (1 - square) * 0.055,
    };
  }

  // Both hands and all card positions share the rig's normalised clock.
  // Shared faces keep the shuffle cost independent of the shoe size.
  async function shuffle(app, table, layout, options = {}) {
    if (table.userData.shoe) return C.shoeMotion.shuffle(app, table, layout, options);
    const { wash = false, passes = 1, alive = () => true, sound = false } = options;
    const rig = table.userData.dealerRig;
    if (app.REDUCED || !rig) return;
    const gen = app.roomGen;
    const current = () => app.roomGen === gen && alive();
    const center = [0, layout.feltY + 0.003, layout.rackPos[2] + 0.265];
    const pack = new THREE.Group();
    pack.name = 'shuffle-packet';
    pack.position.set(...center);
    table.add(pack);
    const prototype = C.cards.makeCard(null);
    const leaves = Array.from({ length: LEAVES }, (_, i) => {
      const card = i === 0 ? prototype : prototype.clone();
      card.rotation.x = -Math.PI / 2;
      card.position.y = (i + 1) * GAP;
      pack.add(card);
      return card;
    });
    const refs = { target: world(table, center) };
    try {
      if (wash) {
        await rig.play(app, 'washCards', { refs, onProgress(t) {
          if (!current()) return;
          const spread = phase(t, 0.18, 0.39) - phase(t, 0.68, 1);
          leaves.forEach((card, i) => {
            const side = i % 2 ? 'L' : 'R';
            const palm = rig.handContactWorld?.(side);
            if (!palm) return;
            const pos = pack.worldToLocal(palm.clone());
            card.position.x = (pos.x + 0.062 * Math.cos(i * 2.4)) * spread;
            card.position.z = (pos.z + 0.057 * Math.sin(i * 2.4)) * spread;
            card.rotation.z = spread * Math.sin(i + 5 * t);
          });
        } });
      }
      for (let pass = 0; pass < passes && current(); pass++) {
        let lastBeat = -1;
        await rig.play(app, 'shuffleRiffle', { refs, onProgress(t) {
          if (!current()) return;
          const beat = Math.floor((t - 0.44) / 0.062);
          if (sound && beat > lastBeat && beat < 5) { C.sound?.play('card'); lastBeat = beat; }
          leaves.forEach((card, i) => {
            const p = riffleLeaf(i, t);
            card.position.set(p.x, p.y, p.z);
            card.rotation.set(-Math.PI / 2, 0, p.yaw);
            card.rotateY(p.tilt);
          });
        } });
        // Preserve physical order when splitting the newly interleaved pack.
        leaves.sort((a, b) => a.position.y - b.position.y);
      }
      if (!current()) return;
      const from = [...center]; from[1] += GAP * LEAVES;
      const to = [...layout.shoeMouth]; to[1] += 0.115;
      await rig.play(app, 'loadPacket', {
        refs: { shoe: world(table, from), target: world(table, to) },
        onProgress(t) {
          if (!current() || t < 0.23) return;
          const u = phase(t, 0.43, 0.75);
          const palm = rig.handContactWorld?.('L');
          if (palm) {
            const p = table.worldToLocal(palm.clone());
            const settle = phase(t, 0.75, 0.91);
            pack.position.set(mix(p.x, layout.shoePos[0], settle),
              Math.max(center[1], mix(p.y - GAP * LEAVES, layout.feltY + 0.077, settle)),
              mix(p.z, layout.shoePos[2], settle));
          }
          pack.rotation.y = layout.shoeYaw * u;
        },
      });
    } finally { C.cards.disposeProp(pack); }
  }

  function makeRake(length) {
    const group = new THREE.Group();
    group.name = 'collection-rake';
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.009, 1, 12),
      new THREE.MeshStandardMaterial({ color: '#562d19', roughness: 0.43 }));
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.146, 0.027, 0.013),
      new THREE.MeshStandardMaterial({ color: '#bb9458', metalness: 0.52, roughness: 0.38 }));
    group.add(handle, blade);
    const axis = new THREE.Vector3(0, 1, 0);
    function position(hand, tip, direction) {
      const v = hand.clone().sub(tip);
      v.normalize();
      handle.position.copy(tip).addScaledVector(v, length / 2);
      handle.scale.y = length;
      handle.quaternion.setFromUnitVectors(axis, v);
      blade.position.copy(tip);
      blade.rotation.y = direction;
    }
    function dispose() {
      group.removeFromParent();
      for (const part of group.children) { part.geometry.dispose(); part.material.dispose(); }
    }
    return { group, position, dispose };
  }

  // Items remain on the cloth until the blade makes contact. Use a fixed
  // shaft length and let the dealer slide their grip along it on the return.
  async function gather(app, table, from, to, move, { radius = 0.03, alive = () => true } = {}) {
    const gen = app.roomGen, rig = table.userData.dealerRig;
    const current = () => app.roomGen === gen && alive();
    if (app.REDUCED || !rig) { if (current()) move(1); return; }
    const dx = from[0] - to[0], dz = from[2] - to[2], length = Math.hypot(dx, dz);
    const angle = Math.atan2(dx, dz), side = from[0] > 0.05 ? 'L' : 'R';
    // Only the single-deck UTH drill uses the long tool. A shoe table
    // always uses direct hand contact, even for an outlying bet.
    const rake = table.userData.deck && length > 0.38 ? makeRake(length + radius + 0.17) : null;
    const rack = rake ? [side === 'L' ? 0.33 : -0.33, to[1] + 0.15, to[2] - 0.11]
      : [to[0], to[1] + 0.012, to[2]];
    const aim = rake ? [Math.max(-0.38, Math.min(0.38, from[0])), to[1] + 0.119, to[2] + 0.065]
      : [from[0], from[1] + 0.012, from[2]];
    if (rake) { table.add(rake.group); rake.group.visible = false; }
    try {
      await rig.play(app, rake ? 'drawRake' : 'gatherPalm', {
        refs: { rack: world(table, rack), target: world(table, aim) },
        onProgress(t) {
          if (!current()) return;
          const pull = phase(t, 0.35, 0.79);
          if (t >= 0.35) move(pull);
          if (!rake) return;
          rake.group.visible = t >= 0.12 && t < 0.92;
          const reach = phase(t, 0.12, 0.35) - pull;
          const height = 1 - phase(t, 0.25, 0.35) + phase(t, 0.79, 0.92);
          const palm = rig.handContactWorld?.(side);
          if (!palm) return;
          const tip = new THREE.Vector3(to[0] + dx * reach + Math.sin(angle) * radius,
            to[1] + 0.014 + 0.105 * height, to[2] + dz * reach + Math.cos(angle) * radius);
          rake.position(table.worldToLocal(palm.clone()), tip, angle);
        },
      });
      if (current()) move(1);
    } finally { rake?.dispose(); }
  }

  // The baccarat player pushes distant bets across the felt.
  function offerStack(table, from, to, grip, at) {
    const dx = to[0] - from[0], dz = to[2] - from[2], distance = Math.hypot(dx, dz);
    const hand = C.rig?.makePlayerHand?.();
    const angle = Math.atan2(dx, dz);
    if (hand) {
      hand.visible = false;
      hand.rotation.set(0.08, angle, 0, 'YXZ');
      table.add(hand);
    }
    return {
      move(t) {
        const u = clamp((t - 0.14) / 0.26);
        // Accelerate under the fingertips, then coast at constant
        // deceleration for the remaining three quarters of the slide.
        const travel = u < 0.25 ? 4 * u * u : 1 - 4 / 3 * (1 - u) ** 2;
        if (t <= 0.41) at([from[0] + dx * travel, from[1], from[2] + dz * travel]);
        if (!hand) return;
        const enter = phase(t, 0, 0.14), retract = phase(t, 0.22, 0.45);
        const down = enter * (1 - phase(t, 0.205, 0.32));
        const follow = 0.25 + 0.065 * phase(t, 0.205, 0.27);
        const push = Math.min(travel, follow) * distance;
        const offset = (push - 0.154) * (1 - retract) - 0.46 * (1 - enter + retract);
        hand.visible = t > 0 && t < 0.45;
        hand.rotation.x = 0.08 + 0.128 * down;
        hand.position.set(from[0] + Math.sin(angle) * offset,
          from[1] + Math.min(grip, 0.027) + 0.036 + 0.118 * (1 - down),
          from[2] + Math.cos(angle) * offset);
        hand.userData.press(down, phase(t, 0, 0.083) * (1 - phase(t, 0.32, 0.45)));
      },
      dispose() { if (hand) C.cards.disposeProp(hand); },
    };
  }

  // Keep the wager on its spot until the dealer closes the fingers on
  // it, then follow that very hand back to the counting area.
  async function collectWager(app, table, from, station, grip, at, current, scale) {
    const rig = table.userData.dealerRig;
    const hold = p => world(table, [p[0], p[1] + grip, p[2]]);
    let hand;
    await rig.play(app, 'collectWager', {
      ms: C.handPaths.PATHS.collectWager.dur * scale,
      refs: { shoe: hold(from), target: hold(station) },
      on: {
        grab(_, meta) { hand = meta.side; },
        release() { hand = null; if (current()) at(station); },
      },
      onProgress() {
        if (!hand || !current()) return;
        const palm = table.worldToLocal(rig.handContactWorld(hand).clone());
        at([palm.x, Math.max(from[1], palm.y - grip), palm.z]);
      },
    });
    if (current()) at(station);
  }

  // The rack is a working supply. Only withdraw or replace its printed
  // stock when the dealer's fingers actually touch the end of that roll.
  async function bankChips(app, table, stack, paying, to, current, scale) {
    const { dealerRig: rig, chipRack: bank } = table.userData;
    const { CHIP_H: h, CHIP_RADIUS: radius } = C.chips;
    const animate = rig && !app.REDUCED;
    const batches = [], byValue = new Map();
    for (const chip of stack.children) {
      const value = chip.userData.value;
      let batch = byValue.get(value);
      if (!batch || batch.chips.length === 20) {
        batch = { value, chips: [] };
        byValue.set(value, batch);
        batches.push(batch);
      }
      batch.chips.push(chip);
    }
    // Keep the chip positions in table space until the completed payout
    // slides away as one stack. This also works on a rotated floor table.
    table.add(stack);
    stack.position.set(0, 0, 0);
    const chips = stack.children;
    const flat = (p, list = chips) => list.forEach((chip, i) => {
      chip.position.set(p[0], p[1] + h * i, p[2]);
      chip.rotation.x = 0; // The last turn frame may be skipped on a slow device.
    });
    if (paying) chips.forEach(chip => { chip.visible = false; });
    else flat(to);

    const y = to[1], side = to[0] > 0 ? 1 : -1;
    const station = [side * 0.17, y, 0.57];
    const pinch = count => Math.min(0.045, 0.003 + h * (count - 1) / 2);
    const touch = (p, count) => world(table, [p[0], p[1] + pinch(count), p[2]]);
    const play = (action, opts, speed = 1) => rig.play(app, action, {
      ...opts, ms: C.handPaths.PATHS[action].dur * scale * speed,
    });
    if (animate && !paying) {
      await collectWager(app, table, to, station, pinch(chips.length), flat, current, scale);
      if (!current()) return;
    }
    const sorting = !paying && batches.length > 1;
    if (sorting && animate) {
      // As the hand draws across the felt, leave one colour at a time.
      // Each remaining chip drops onto the stack below it, preserving
      // the original order until the palm has reached the next pile.
      const spacing = Math.min(0.077, 0.45 / (batches.length - 1));
      const end = station[0] - side * spacing * (batches.length - 1);
      const last = [end, y, station[2]];
      batches.forEach((batch, i) => { batch.x = station[0] - side * i * spacing; });
      const spread = u => {
        let level = 0;
        const cursor = mix(station[0], end, u);
        for (const batch of batches) {
          const ahead = (batch.x - cursor) * side;
          const drop = smooth(clamp(ahead / spacing));
          flat([ahead > 0 ? batch.x : cursor, y + h * level, station[2]], batch.chips);
          level += (1 - drop) * batch.chips.length;
        }
      };
      await play('sortStack', {
        refs: { shoe: touch(station, chips.length), target: touch(last, batches.at(-1).chips.length),
          sortCount: batches.length },
        onProgress(t) {
          if (!current()) return;
          if (t > 0.46) spread(phase(t, 0.46, 0.83));
        },
      });
      if (!current()) return;
      spread(1);
    }

    let paid = 0;
    for (const { value, chips: pile, x } of batches) {
      if (!current()) return;
      const n = pile.length;
      if (!animate) { bank.move(value, n, paying); continue; }
      const { point } = bank.locate(value, n, paying);
      const felt = [x ?? station[0], y + paid * h, station[2]];
      const bankGrip = [point[0], point[1] + 0.014, point[2] + (n - 1) * h / 2];
      const rack = world(table, bankGrip), target = touch(felt, n);
      const refs = paying ? { shoe: rack, target } : { shoe: target, target: rack };
      let hand, released = false;
      const grab = (_, meta) => {
        if (!current() || hand) return;
        hand = meta.side;
        if (paying) {
          bank.move(value, n, true);
          pile.forEach(chip => { chip.visible = true; });
        }
        C.sound?.play('chip');
      };
      const release = () => {
        if (!current() || released) return;
        released = true;
        if (paying) flat(felt, pile);
        else {
          bank.move(value, n, false);
          pile.forEach(chip => { chip.visible = false; });
        }
      };
      await play(paying ? 'takeFromRack' : 'returnToRack', {
        refs, on: { grab, release },
        onProgress(t) {
          if (!current() || released) return;
          if (!hand) return;
          const palm = table.worldToLocal(rig.handContactWorld(hand).clone());
          const upright = paying ? 1 - phase(t, 0.44, 0.71) : phase(t, 0.55, 0.74);
          const angle = upright * Math.PI / 2;
          // Pivot around the middle chip, not the bottom of the pile.
          // The fingers stay on the same part of the stack as it turns.
          const lift = mix(pinch(n) - (n - 1) * h / 2, 0.014, upright);
          pile.forEach((chip, i) => {
            const d = (i - (n - 1) / 2) * h;
            chip.position.set(palm.x, palm.y - lift + d * Math.cos(angle), palm.z + d * Math.sin(angle));
            chip.rotation.x = angle;
            if (upright) chip.rotation.y = 0;
          });
        },
      }, paying ? 1 : 0.94);
      if (!current()) return;
      release();
      if (paying) paid += n;
    }

    if (!paying || !current()) return;
    flat([0, 0, 0]);
    stack.position.set(...station);
    if (!animate) {
      chips.forEach(chip => { chip.visible = true; });
      stack.position.set(...to);
      return;
    }
    // A short fingertip push starts the counted stack on its way to
    // the wager. Release before the dealer would have to overreach.
    const from = stack.position.clone(), end = new THREE.Vector3(...to);
    const direction = end.clone().sub(from).normalize();
    const push = from.clone().addScaledVector(direction, 0.11);
    const behind = p => touch(p.clone().addScaledVector(direction, -radius).toArray(), chips.length);
    let slide;
    await play('pushPayout', {
      refs: { shoe: behind(from), target: behind(push) },
      onProgress(t) {
        if (!current() || slide || t < 0.31) return;
        stack.position.lerpVectors(from, push, phase(t, 0.31, 0.48));
        if (t >= 0.48) slide = C.chips.slideStack(app, stack, to, { ms: 480 * scale, holdMs: 320 });
      },
    });
    if (slide) await slide;
  }

  // Use table-local coordinates throughout, even when the stake is a
  // world-space group. No simultaneous slide can compete with this grip.
  async function transferStack(app, table, stack, layout, paying, to, alive = () => true, scale = 1) {
    const gen = app.roomGen, rig = table.userData.dealerRig;
    const current = () => app.roomGen === gen && alive() && !!stack.parent;
    if (table.userData.chipRack) return bankChips(app, table, stack, paying, to, current, scale);
    const sign = to[0] > 0.05 ? 1 : -1;
    const y = to[1], grip = Math.min(0.055, 0.003 + stack.children.length * C.chips.CHIP_H);
    const bank = [sign * 0.137, layout.feltY + 0.078, layout.rackPos[2]];
    const handOnly = layout === C.layouts.blackjack || layout === C.layouts.baccarat;
    const service = [sign * 0.164, y, layout.rackPos[2] + 0.26];
    if (handOnly) {
      // Keep the hand-off in front of the shoe and discard tray. Reach
      // directly for nearby chips, and meet longer slides out on the felt.
      const z = layout.rackPos[2] + 0.38;
      service[0] = Math.max(-0.57, Math.min(0.57, to[0]));
      service[2] = Math.max(z, Math.min(z + 0.22 - Math.abs(service[0]) * 0.28, to[2]));
      if (layout === C.layouts.blackjack && to[2] > service[2]) {
        service[0] = Math.max(-0.57, Math.min(0.57, to[0] * service[2] / to[2]));
      }
    }
    const at = p => stack.position.copy(stack.parent.worldToLocal(table.localToWorld(new THREE.Vector3(...p))));
    const target = paying ? service : bank;
    const start = paying ? bank : service;
    if (paying) at(bank);
    else if (!handOnly) {
      await gather(app, table, to, service, t => at(to.map((v, i) => mix(v, service[i], t))), { alive });
      if (!current()) return;
    }
    const hold = p => world(table, [p[0], p[1] + grip, p[2]]);
    let released = false, sliding = null;
    const release = () => {
      if (!current() || released) return;
      released = true;
      at(target);
      if (paying) {
        const end = stack.parent.worldToLocal(new THREE.Vector3(...world(table, to)));
        sliding = C.chips.slideStack(app, stack, end.toArray(), { ms: 470 });
      }
    };
    if (rig && !app.REDUCED) {
      const action = handOnly ? (paying ? 'payStack' : 'receiveStack') : 'stackTransfer';
      const distance = Math.hypot(to[0] - service[0], to[2] - service[2]);
      if (layout === C.layouts.blackjack && !paying) {
        await collectWager(app, table, to, service, grip, at, current, scale);
        if (!current()) return;
      }
      const offer = layout === C.layouts.baccarat && !paying && distance > 0.018 && offerStack(table, to, service, grip, at);
      const refs = { shoe: hold(start), target: hold(target) };
      if (handOnly && paying) {
        const lead = Math.min(0.136, distance) / Math.max(0.001, distance);
        refs.rack = hold([service[0] - (to[0] - service[0]) * lead, y + 0.018,
          service[2] - (to[2] - service[2]) * lead]);
      }
      let holdingSide = null;
      try {
        await rig.play(app, action, {
          refs, on: { grab: (_, meta) => { holdingSide = meta?.side || (sign > 0 ? 'L' : 'R'); }, release },
          onProgress(t) {
            if (!current() || released) return;
            if (offer) offer.move(t);
            if (!holdingSide) return;
            const palm = rig.handContactWorld?.(holdingSide);
            if (!palm) return;
            const p = table.worldToLocal(palm.clone());
            at([p.x, Math.max(y, p.y - grip), p.z]);
          },
        });
      } finally { if (offer) offer.dispose(); }
    }
    release();
    if (sliding) await sliding;
  }

  async function pitch(app, table, mesh, to, { spin = 0, durationScale = 1, cutCard = false } = {}) {
    const L = C.layouts.blackjack;
    const rig = table.userData.dealerRig, shoe = table.userData.shoe?.userData;
    if (!cutCard && shoe?.cutAtFront) {
      const gen = app.roomGen;
      if (!await C.shoeMotion.removeCutCard(app, table, durationScale) || app.roomGen !== gen) return;
    }
    // The right thumb holds the rear corner. Lead each seat by aiming
    // that corner along its bearing. A dealer card is placed close to
    // its slot, while an outboard card needs a longer friction slide.
    const { edge, inset } = C.handPaths.deal;
    const short = to[2] < 0.46 && Math.abs(to[0]) < 0.50;
    const target = [
      Math.max(-0.34, Math.min(0.066, (short ? to[0] : to[0] * 0.34) + edge)),
      L.feltY + (short ? 0.029 : 0.045),
      short ? Math.max(0.292, to[2] - inset) : 0.366 + 0.073 * clamp(to[2]),
    ];
    const distance = Math.hypot(to[0] - target[0] + edge, to[2] - target[2] - inset);
    mesh.rotation.set(-Math.PI / 2, Math.PI, 0);
    await C.cards.dealCardWithDealer(app, rig, mesh, world(table, L.shoeMouth), world(table, to), {
      action: 'blackjackDeal', refs: { rack: world(table, [0, L.feltY + 0.157, 0.296]) },
      deal: { table, layout: L }, onGrab: () => cutCard ? shoe?.setCutRemaining(null) : shoe?.takeCard?.(),
      rigTarget: world(table, target), gestureMs: C.handPaths.PATHS.blackjackDeal.dur * durationScale, sound: true,
      rotationZ: spin, fromRotationZ: 0, ms: (108 + 153 * Math.sqrt(distance)) * durationScale,
    });
  }

  async function split(app, table, pair, alive = () => true) {
    const rig = table.userData.dealerRig, gen = app.roomGen;
    const current = () => app.roomGen === gen && alive();
    const [bottom, top] = pair.map(({ mesh, pos }) => ({
      mesh, to: pos, from: local(table, mesh.position.toArray()),
    }));
    const move = ({ from, to, mesh }, t) => {
      mesh.position.set(...world(table, from.map((v, i) => mix(v, to[i], t))));
    };
    if (rig && !app.REDUCED) {
      const [x, , z] = bottom.from;
      const inset = 0.085 / Math.hypot(x, z);
      const touch = p => world(table, [p[0] - x * inset, p[1], p[2] - z * inset]);
      await rig.play(app, 'splitPair', {
        refs: { target: touch(top.from), shoe: touch(top.to), rack: touch(bottom.from), rim: touch(bottom.to) },
        onProgress(t) {
          if (!current()) return;
          if (t >= 0.26) move(top, phase(t, 0.26, 0.42));
          if (t >= 0.58) move(bottom, phase(t, 0.58, 0.75));
        },
      });
    }
    if (current()) { move(top, 1); move(bottom, 1); }
  }

  // Keep separate hands still until the dealer reaches that particular
  // fan. Split cards share a seat, but sit on opposite sides of its axis.
  function cardFans(poses, layout) {
    if (layout !== C.layouts.blackjack) return [{ cards: poses }];
    const { angleStart, angleStep, splitDx } = layout.seat;
    const fans = new Map(), dealer = [];
    for (const pose of poses) {
      const { mesh, p: [x, , z] } = pose;
      // Loose cards from the shoe have no live seat metadata.
      const seat = mesh.userData.seat === undefined
        ? Math.hypot(x, z) < 0.6 ? null : Math.round((angleStart - Math.atan2(z, x) * 180 / Math.PI) / angleStep)
        : mesh.userData.seat;
      if (seat === null) { dealer.push(pose); continue; }
      const angle = (angleStart - seat * angleStep) * Math.PI / 180;
      const tangent = z * Math.cos(angle) - x * Math.sin(angle);
      // Seat six is at the player's right. Within a split, the
      // negative tangent is the rightmost half of that seat.
      const key = seat * 3 - Math.round(tangent / splitDx);
      if (!fans.has(key)) fans.set(key, []);
      fans.get(key).push(pose);
    }
    const ordered = [...fans.keys()].sort((a, b) => b - a).map(key => ({ cards: fans.get(key) }));
    if (dealer.length) ordered.push({ cards: dealer, dealer: true });
    return ordered;
  }

  const CARD_GAP = 0.00155;
  // A single packet slides from seat six towards seat one. Every fan
  // joins underneath it, so the pressing fingers never lose their card.
  async function sweepFans(app, table, fans, center, yaw, current, durationScale) {
    const packet = [], rig = table.userData.dealerRig;
    let top, press;
    const between = (a, b, t) => a.map((v, i) => mix(v, b[i], t));
    const slide = point => {
      packet.forEach(({ mesh }, i) => {
        const y = point[1] - (packet.length - 1 - i) * CARD_GAP;
        mesh.position.set(...world(table, [point[0], y, point[2]]));
      });
    };
    async function play(action, points, move) {
      const refs = {};
      for (const [name, point] of Object.entries(points)) refs[name] = world(table, point);
      await rig.play(app, action, {
        ms: C.handPaths.PATHS[action].dur * durationScale, refs,
        onProgress(t) { if (current()) move(t); },
      });
      if (current()) move(1);
    }
    for (const [index, { cards, dealer }] of fans.entries()) {
      if (!current()) return;
      cards.sort((a, b) => dealer ? a.p[0] - b.p[0] : a.p[1] - b.p[1]);
      const [x, , z] = cards[0].p;
      const radius = Math.hypot(x, z), exposed = cards.at(-1).p;
      const level = center[1] + (packet.length + cards.length - 1) * CARD_GAP;
      // Long fans compress toward the dealer. Stay on the exposed
      // card even if it is sideways or the sixth card in the hand.
      const edge = dealer ? 1 : Math.min(1, 0.94 / radius, (Math.hypot(exposed[0], exposed[2]) + 0.052) / radius);
      const target = [x * edge, level, z * edge];
      const rack = [center[0], level, center[2]];
      const last = index === fans.length - 1;
      if (!last) {
        // Pull the fan in along its radius, clear of the chips and shoe.
        rack[0] = x * 0.84 / radius;
        rack[2] = Math.max(0.535, z * 0.84 / radius);
      }
      if (press?.[0] > 0.05 && target[0] <= 0.05) {
        // Keep the packet inside the deepest split fan at the two
        // middle seats until the receiving hand has it under control.
        const meet = [0, top[1], 0.674];
        const left = [0.047, top[1], meet[2]], right = [-0.047, top[1], meet[2]];
        const [start, handoff] = C.handPaths.PATHS.sweepPass.hands.L;
        await play('sweepPass', { shoe: press, target: left, rack: right },
          t => slide(between(top, meet, phase(t, start.at, handoff.at))));
        if (!current()) return;
        top = meet;
        press = right;
      }
      const row = dealer && cards.length > 1;
      let action = packet.length ? 'sweepNext' : 'sweepStart';
      if (last) action = row ? 'sweepDealer' : 'sweepFinish';
      const refs = { target, rack };
      if (press) refs.shoe = press;
      if (row) refs.rim = exposed;
      if (!packet.length) target[1] = exposed[1];
      const track = C.handPaths.PATHS[action].hands.R;
      const touch = track.find(w => w.event === 'contact').at;
      const release = track.find(w => w.event === 'release')?.at ?? 1;
      await play(action, refs, t => {
        const pull = phase(t, touch, release);
        if (packet.length) {
          slide(t < touch ? between(top, target, phase(t, track[0].at, touch)) : between(target, rack, pull));
        }
        if (t < touch) return;
        cards.forEach(({ mesh, p, spin }, i) => {
          // The inside dealer cards only move as the two ends close in.
          const delay = row ? Math.min(p[0] - x, exposed[0] - p[0]) / Math.max(0.001, exposed[0] - x) : 0;
          const u = clamp((pull - delay) / (1 - delay));
          const end = [rack[0], center[1] + i * CARD_GAP, rack[2]];
          mesh.position.set(...world(table, between(p, end, u)));
          mesh.rotation.z = yaw + spin * (1 - u);
        });
      });
      if (!current()) return;
      packet.unshift(...cards);
      top = press = rack;
    }
  }

  // Rotate the packet about the actual pinch, keeping the bottom above
  // the rack and tray lip. Only the short vertical drop is free motion.
  async function discardPacket(app, table, cards, layout, center, current, durationScale) {
    const { dealerRig: rig, discard } = table.userData;
    const tray = layout.discardPos, surface = discard?.userData.surface ?? 0.019;
    const { grab, release, landed, edge, inset } = C.handPaths.discard;
    const half = (cards.length - 1) * CARD_GAP / 2;
    // Face-up meshes have extra separation for legibility on the felt.
    // Squeeze that air out under the fingers to match the tray stock.
    const compressed = 0.00056 / CARD_GAP;
    const packed = half * compressed;
    const packet = new THREE.Group();
    packet.name = 'discard-packet';
    packet.position.set(center[0], center[1] + half, center[2]);
    table.add(packet);
    cards.forEach(card => packet.attach(card));
    const pin = new THREE.Vector3(-edge, 0, -inset);
    const level = tray[1] + surface + packed;
    // The walls top out 80 mm above the felt. With a full tray the
    // hand follows the rising surface, leaving only a finger's clearance.
    const above = Math.max(tray[1] + packed + 0.092, level + 0.022);
    const lower = t => {
      packet.scale.y = compressed;
      packet.rotation.set(0, 0, -Math.PI);
      packet.position.set(tray[0], mix(above, level, t * t), tray[2]);
    };
    try {
      if (rig && !app.REDUCED) {
        const tip = 0.083, front = C.layouts.CARD_H / 2;
        const shoe = packet.position.clone().add(pin).toArray();
        shoe[1] += (front + inset) * Math.sin(tip) + packed - half;
        const target = [tray[0] + edge, above, tray[2] - inset];
        const rack = [-0.155, layout.feltY + half + 0.216, shoe[2] - 0.018];
        const rim = [target[0], above + 0.081, target[2]];
        const grip = new THREE.Vector3();
        await rig.play(app, 'discardPacket', {
          ms: C.handPaths.PATHS.discardPacket.dur * durationScale,
          refs: { shoe: world(table, shoe), rack: world(table, rack),
            rim: world(table, rim), target: world(table, target) },
          onProgress(t) {
            if (!current()) return;
            // Lift the near edge just enough for the index to slide
            // underneath. The opposite edge remains on the cloth.
            packet.rotation.x = tip * (phase(t, 0.181, grab) - phase(t, 0.27, 0.381));
            packet.scale.y = mix(1, compressed, phase(t, 0.14, grab));
            if (t < grab) {
              packet.position.y = center[1] + half * packet.scale.y + front * Math.sin(packet.rotation.x);
              return;
            }
            if (t >= release) {
              lower(clamp((t - release) / (landed - release)));
              return;
            }
            const palm = rig.handContactWorld?.('R');
            if (!palm) return;
            packet.rotation.z = C.handPaths.discardPose('R', t).roll - Math.PI;
            packet.position.copy(table.worldToLocal(palm.clone())).sub(grip.copy(pin).applyQuaternion(packet.quaternion));
          },
        });
      }
      if (!current()) return;
      lower(1);
      if (discard) {
        const stock = discard.userData;
        stock.setCount(stock.count + cards.filter(card => card.userData.card).length);
      }
    } finally {
      if (current()) for (const card of [...packet.children]) app.scene.attach(card);
      packet.removeFromParent();
    }
  }

  async function collect(app, table, cards, layout, alive = () => true, durationScale = 1) {
    if (!cards.length) return;
    const rig = table.userData.dealerRig, gen = app.roomGen;
    const current = () => app.roomGen === gen && alive();
    // Stage blackjack cards just clear of the face-up dealer row.
    const center = [0, layout.feltY + 0.004, layout.rackPos[2] + (layout === C.layouts.blackjack ? 0.475 : 0.255)];
    const q = table.getWorldQuaternion(new THREE.Quaternion());
    const yaw = 2 * Math.atan2(q.y, q.w);
    const poses = cards.map(mesh => ({
      p: local(table, mesh.position.toArray()), spin: mesh.rotation.z - yaw, mesh,
    }));
    if (!current()) return;
    const fans = cardFans(poses, layout);
    if (fans.length > 1 && rig && !app.REDUCED) {
      await sweepFans(app, table, fans, center, yaw, current, durationScale);
      if (!current()) return;
    } else {
      const fan = poses;
      const distance = p => Math.hypot(p[0] - center[0], p[2] - center[2]);
      const left = fan.reduce((a, b) => a.p[0] < b.p[0] ? a : b).p;
      const right = fan.reduce((a, b) => a.p[0] > b.p[0] ? a : b).p;
      const both = left[0] < -0.05 && right[0] > 0.05;
      const outer = fan.reduce((a, b) => distance(a.p) > distance(b.p) ? a : b).p;
      function square(t) {
        fan.forEach(({ p, mesh, spin }, i) => {
          const span = distance(both ? (p[0] < 0 ? left : right) : outer);
          const u = clamp(1 - (1 - t) * span / Math.max(0.001, distance(p)));
          mesh.position.set(...world(table, [mix(p[0], center[0], u),
            mix(p[1], center[1] + i * CARD_GAP, u), mix(p[2], center[2], u)]));
          mesh.rotation.z = yaw + spin * (1 - u);
        });
      }
      if (rig && !app.REDUCED) {
        const touch = p => {
          const inset = Math.min(1 / 3, (both ? 0.045 : 0.076) / Math.max(distance(p), 0.001));
          return world(table, [mix(p[0], center[0], inset), p[1], mix(p[2], center[2], inset)]);
        };
        const rack = [center[0], center[1] + (fan.length - 1) * CARD_GAP, center[2]];
        const action = both ? 'collectRow' : 'collectHand';
        await rig.play(app, action, {
          ms: C.handPaths.PATHS[action].dur * durationScale,
          refs: { target: touch(both ? left : outer), rim: touch(right), rack: world(table, rack) },
          onProgress(t) { if (current() && t >= 0.39) square(phase(t, 0.39, 0.73)); },
        });
      }
      if (!current()) return;
      square(1);
    }
    await discardPacket(app, table, cards, layout, center, current, durationScale);
  }
  C.tableMotion = { shuffle, riffleLeaf, gather, transferStack, pitch, split, collect };
})();
