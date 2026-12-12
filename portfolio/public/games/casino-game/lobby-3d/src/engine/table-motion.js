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
    const rake = length > 0.38 ? makeRake(length + radius + 0.17) : null;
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

  // Use table-local coordinates throughout, even when the stake is a
  // world-space group. No simultaneous slide can compete with this grip.
  async function transferStack(app, table, stack, layout, paying, to, alive = () => true) {
    const gen = app.roomGen, rig = table.userData.dealerRig;
    const current = () => app.roomGen === gen && alive() && !!stack.parent;
    const sign = to[0] > 0.05 ? 1 : -1;
    const y = to[1], grip = Math.min(0.055, 0.003 + stack.children.length * C.chips.CHIP_H);
    const bank = [sign * 0.137, layout.feltY + 0.078, layout.rackPos[2]];
    const service = [sign * 0.164, y, layout.rackPos[2] + 0.26];
    const at = p => stack.position.copy(stack.parent.worldToLocal(table.localToWorld(new THREE.Vector3(...p))));
    const target = paying ? service : bank;
    const start = paying ? bank : service;
    if (paying) at(bank);
    else {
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
    if (rig && !app.REDUCED) await rig.play(app, 'stackTransfer', {
      refs: { shoe: hold(start), target: hold(target) },
      on: { release },
      onProgress(t) {
        if (!current() || released || t < 0.30) return;
        const palm = rig.handContactWorld?.(sign > 0 ? 'L' : 'R');
        if (!palm) return;
        const p = table.worldToLocal(palm.clone());
        at([p.x, Math.max(y, p.y - grip), p.z]);
      },
    });
    release();
    if (sliding) await sliding;
  }

  async function pitch(app, table, mesh, to, { spin = 0, durationScale = 1 } = {}) {
    const L = C.layouts.blackjack;
    const rig = table.userData.dealerRig;
    const target = [Math.max(-0.32, Math.min(0.025, to[0] * 0.42)), L.feltY + 0.046, 0.36];
    mesh.rotation.set(-Math.PI / 2, Math.PI, 0);
    await C.cards.dealCardWithDealer(app, rig, mesh, world(table, L.shoeMouth), world(table, to), {
      action: 'blackjackDeal', refs: { rack: world(table, [0, L.feltY + 0.157, 0.296]) },
      deal: { table, layout: L }, onGrab: () => table.userData.shoe?.userData.takeCard?.(),
      rigTarget: world(table, target), gestureMs: C.handPaths.PATHS.blackjackDeal.dur * durationScale, sound: true,
      rotationZ: spin, fromRotationZ: 0, ms: (to[2] < 0.45 ? 230 : 345) * durationScale,
    });
  }

  async function collect(app, table, cards, layout, alive = () => true) {
    if (!cards.length) return;
    const rig = table.userData.dealerRig, gen = app.roomGen;
    const current = () => app.roomGen === gen && alive();
    const twoRows = layout === C.layouts.baccarat && cards.length > 1;
    const center = [twoRows ? 0 : -0.14, layout.feltY + 0.004, layout.rackPos[2] + 0.255];
    const packet = new THREE.Group();
    const poses = cards.map(mesh => ({
      p: local(table, mesh.position.toArray()), spin: mesh.rotation.z, mesh,
    }));
    const farthest = poses.reduce((a, b) =>
      Math.hypot(a.p[0] - center[0], a.p[2] - center[2]) > Math.hypot(b.p[0] - center[0], b.p[2] - center[2]) ? a : b);
    const span = Math.hypot(farthest.p[0] - center[0], farthest.p[2] - center[2]);
    function square(t) {
      poses.forEach(({ p, mesh, spin }, i) => {
        const distance = Math.hypot(p[0] - center[0], p[2] - center[2]);
        const u = clamp(1 - (1 - t) * span / Math.max(0.001, distance));
        mesh.position.set(...world(table, [mix(p[0], center[0], u),
          mix(p[1], center[1] + i * 0.00155, u), mix(p[2], center[2], u)]));
        mesh.rotation.z = spin * (1 - u);
      });
    }
    if (twoRows && rig && !app.REDUCED) {
      await rig.play(app, 'squareRows', {
        refs: { target: world(table, center) },
        onProgress(t) { if (current() && t >= 0.32) square(phase(t, 0.32, 0.76)); },
      });
      if (current()) square(1);
    } else await gather(app, table, farthest.p, center, square, { radius: 0.105, alive });
    if (!current()) return;
    packet.position.set(...world(table, center));
    packet.rotation.order = 'YXZ';
    table.getWorldQuaternion(packet.quaternion);
    app.scene.add(packet);
    cards.forEach(card => packet.attach(card));
    try {
      const tray = layout.discardPos, discard = table.userData.discard?.userData;
      const height = discard?.surface ?? 0.029;
      await C.cards.dealCardWithDealer(app, rig, packet, packet.position.toArray(),
        world(table, [tray[0], tray[1] + height + cards.length * 0.00155, tray[2]]), {
          action: 'loadPacket', rigTarget: world(table, [-0.56, layout.feltY + height + 0.105, tray[2] + 0.06]),
          onProgress(t) { if (current()) packet.rotation.z = Math.PI * phase(t, 0.43, 0.71); },
          rotationZ: Math.PI, spin: false, overTray: true, ms: 270,
        });
      if (current() && discard) {
        // A yellow cut marker is removed separately from the playing cards.
        discard.setCount(discard.count + cards.filter(card => card.userData.card).length);
      }
    } finally {
      packet.userData.cancelCardDeal?.(); packet.userData.cancelCardSlide?.();
      if (current()) for (const card of [...packet.children]) app.scene.attach(card);
      packet.removeFromParent();
    }
  }
  C.tableMotion = { shuffle, riffleLeaf, gather, transferStack, pitch, collect };
})();
