(() => {
  const C = (globalThis.CASINO ??= {});
  // Baccarat has a compact two-hand service area in front of the chip bank.
  // Only cards travel to the outboard slots; the dealer never reaches across
  // their chest or drives a palm through the bank to reach those slots.
  const TRANSFER = [0, 0.985, -0.29];
  const RELEASE = [-0.12, 0.865, -0.246];

  async function deal(app, table, mesh, step, { durationScale = 1, sound = false } = {}) {
    const L = C.layouts.baccarat;
    const toWorld = (p) => table.localToWorld(new THREE.Vector3(...p)).toArray();
    const rig = table.userData.dealerRig;
    mesh.rotation.set(-Math.PI / 2, Math.PI, 0);
    await C.cards.dealCardWithDealer(app, rig, mesh, toWorld(L.shoeMouth), toWorld(step.pos), {
      action: 'baccaratDeal', sound, refs: { rack: toWorld(TRANSFER) },
      deal: { table, layout: L }, onGrab: () => table.userData.shoe?.userData.takeCard?.(),
      gestureMs: C.handPaths.PATHS.baccaratDeal.dur * durationScale,
      rigTarget: toWorld(RELEASE),
      rotationZ: step.sideways ? Math.PI / 2 : 0, fromRotationZ: 0, ms: 480 * durationScale,
    });
  }

  function rest(app, rig) { return rig?.play(app, 'baccaratRest') || Promise.resolve(); }

  async function collect(app, table, cards) {
    const gen = app.roomGen;
    await C.tableMotion.collect(app, table, cards, C.layouts.baccarat);
    if (gen === app.roomGen) await rest(app, table.userData.dealerRig);
  }

  async function settle(app, table, stack, won, amount) {
    const gen = app.roomGen, L = C.layouts.baccarat;
    const destination = stack.position.toArray();
    const moving = won ? new THREE.Group() : stack;
    if (won) {
      destination[0] += 0.065;
      C.layouts.chipBreakdown(amount).forEach((value, index) => {
        const chip = C.chips.makeChip(value); chip.position.y = index * C.chips.CHIP_H; moving.add(chip);
      });
      table.add(moving);
    }
    await C.tableMotion.transferStack(app, table, moving, L, won, destination);
    if (app.roomGen !== gen) {
      if (won) {
        moving.children.forEach(C.chips.disposeChip);
        moving.removeFromParent();
      }
      return null;
    }
    if (!won) moving.visible = false;
    return won ? moving : null;
  }
  C.baccaratMotion = { deal, rest, collect, settle, TRANSFER, RELEASE };
})();
