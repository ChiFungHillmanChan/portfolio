(() => {
  const C = (globalThis.CASINO ??= {});
  C.floor = C.floor || {};

  // Ambient baccarat show: when the player stands near a baccarat table, its
  // dealer runs real rounds — deal, flip, third-card rules, announce, settle
  // ghost bets, update the roads board. Pure round logic = C.baccaratRoads.
  // Visual only; pauses (after finishing the round) when the player leaves.
  // When the draw index crosses the yellow cut card the dealer performs the
  // full shuffle ritual (runShuffle) and the roads board wipes for a new shoe.
  const NEAR = 9, CHECK_EVERY = 0.8;
  C.floor.attachBaccaratShow = (group) => {
    const bac = group.userData.bac;
    if (!bac || !bac.dealerRig || C.app.REDUCED) return;
    const app = C.app, L = bac.L;
    const toW = (p) => group.localToWorld(new THREE.Vector3(p[0], p[1], p[2])).toArray();
    const rig = bac.dealerRig;
    const roomGen = app.roomGen;
    let running = false, wantRun = false, t = 0;
    let seated = false, action = Promise.resolve();
    // Hand off the dealer only at an animation boundary. Cleaning the
    // ambient meshes is part of that promise, including interrupted deals.
    bac.claim = async () => {
      seated = true;
      await action;
      if (seated) { rig.stop('mouth'); bac.resetBoard(); }
    };
    bac.release = () => {
      seated = false; bac.resetBoard();
      C.shoeMotion.cancel(group);
      group.userData.shoe.userData.setCount(L.decks * 52);
      group.userData.discard.userData.setCount(0);
      shoe = C.baccaratRoads.buildShoe(Math.random, L.decks); si = 0;
      cutIndex = C.baccaratRoads.pickCutIndex(Math.random);
    };
    let shoe = C.baccaratRoads.buildShoe(Math.random, L.decks), si = 0;
    let cutIndex = C.baccaratRoads.pickCutIndex(Math.random);
    const draw = () => {
      // safety net only — the cut card fires before this
      if (si > shoe.length - 8) { shoe = C.baccaratRoads.buildShoe(Math.random, L.decks); si = 0; }
      return shoe[si++];
    };
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const dealVia = (mesh, fromLocal, toLocal, opts = {}, rigToLocal = toLocal) =>
      C.cards.dealCardWithDealer(app, rig, mesh,
        toW(fromLocal === L.shoePos ? L.shoeMouth : fromLocal), toW(toLocal),
        { ...opts, rigTarget: toW(rigToLocal) });

    async function runRound() {
      const gen = app.roomGen;
      const alive = () => app.roomGen === gen && !seated;
      const round = C.baccaratRoads.playRound(draw);
      const dealt = [];
      // ghost bets: 2 random seats, biased to the round for a lively board
      const kinds = ['player', 'banker', round.outcome === 'T' ? 'tie' : 'banker'];
      const betStacks = [];
      const payStacks = [];
      try {
        for (let k = 0; k < 2; k++) {
          const seat = Math.floor(Math.random() * 6);
          const kind = kinds[Math.floor(Math.random() * kinds.length)];
          const [bx, bz] = L.seatSpot(seat, kind);
          const stk = C.chips.makeChipStack([100, 500][k % 2], 3 + (seat % 3));
          stk.position.set(bx, bac.feltY + 0.005, bz);
          group.add(stk);
          betStacks.push({ stk, kind });
        }
        // The sequence is shared with the layout: P1 B1 P2 B2, followed by
        // player/banker third cards only when the rules require them.
        const plan = L.dealSequence(round);
        for (const step of plan) {
          const mesh = C.cards.makeCard(step.card, 'red');
          dealt.push(mesh);
          await C.baccaratMotion.deal(app, group, mesh, step);
          if (!alive()) return;
        }
        await C.baccaratMotion.rest(app, rig);
        if (!alive()) return;
        // announce + settle ghost bets
        const line = round.outcome === 'T'
          ? `和 TIE  ${round.playerTotal} : ${round.bankerTotal}`
          : round.outcome === 'P'
            ? `閒 PLAYER wins ${round.playerTotal} over ${round.bankerTotal}`
            : `庄 BANKER wins ${round.bankerTotal} over ${round.playerTotal}`;
        rig.say(app, line, { ms: 2400 });
        const wins = { P: 'player', B: 'banker', T: 'tie' }[round.outcome];
        for (const { stk, kind } of betStacks) {
          if (!alive()) return;
          // Banker/player wagers push on a tie; they are not losing wagers.
          if (round.outcome === 'T' && kind !== 'tie') continue;
          const won = kind === wins;
          const stake = stk.userData.value * stk.userData.count;
          const factor = kind === 'banker' ? 0.95 : kind === 'tie' ? 8 : 1;
          const pay = await C.baccaratMotion.settle(app, group, stk, won, stake * factor);
          if (pay) payStacks.push(pay);
          if (!alive()) return;
          await wait(180);
        }
        if (!alive()) return;
        bac.pushRound(round);
        await wait(2000);
        // clear: cards to the discard tray, chips away
        if (!alive()) return;
        await C.baccaratMotion.collect(app, group, dealt);
      } finally {
        dealt.forEach(C.cards.disposeProp);
        betStacks.forEach(({ stk }) => C.cards.disposeProp(stk));
        payStacks.forEach(C.cards.disposeProp);
      }
      if (alive()) await wait(1200);
    }

    // Set the marker aside while the dealer combines the stock and discards.
    async function runShuffle() {
      const alive = () => app.roomGen === roomGen && !seated;
      const cut = C.cards.makeCutCard();
      const burnSpot = [0, L.feltY + 0.005, -0.14];
      let burn;
      try {
        rig.say(app, '黃牌到 Cut card — 洗牌 shuffle', { ms: 2600 });
        cut.rotation.set(-Math.PI / 2, 0, 0.18);
        await dealVia(cut, L.shoePos, [0.54, L.feltY + 0.004, -0.105], { ms: 450 });
        if (!alive()) return;
        bac.setShuffling(true);
        await C.tableMotion.shuffle(app, group, L, { alive });
        if (!alive()) return;
        await C.tableMotion.collect(app, group, [cut], L);
        if (!alive()) return;
        cut.visible = false;
        shoe = C.baccaratRoads.buildShoe(Math.random, L.decks);
        si = 0;
        cutIndex = C.baccaratRoads.pickCutIndex(Math.random);
        burn = C.cards.makeCard(draw(), 'red');
        burn.rotation.set(-Math.PI / 2, 0, 0);
        await C.baccaratMotion.deal(app, group, burn, { pos: burnSpot });
        if (!alive()) return;
        await C.tableMotion.collect(app, group, [burn], L);
        if (!alive()) return;
        bac.resetBoard();
        rig.say(app, '新靴開始 New shoe — good luck', { ms: 2600 });
        rig.play(app, 'nod');
        await wait(900);
      } finally {
        if (alive()) bac.setShuffling(false);
        C.cards.disposeProp(cut);
        if (burn) C.cards.disposeProp(burn);
      }
    }

    async function loop() {
      running = true;
      while (!seated && wantRun && app.roomGen === roomGen) {
        const act = si >= cutIndex ? runShuffle : runRound;
        // eslint-disable-next-line no-await-in-loop
        action = act().catch((err) => {
          console.error('[bac-show]', err);
          // backoff so a rejection before the first await can never
          // hot-spin the loop and starve the frame budget
          return wait(1500);
        });
        await action;
      }
      running = false;
    }

    const hook = (dt) => {
      if (app.roomGen !== roomGen) { wantRun = false; app.offFrame(hook); return; }
      t += dt;
      if (t < CHECK_EVERY) return;
      t = 0;
      const p = app.player;
      wantRun = !app.inputLocked && group.visible && Math.hypot(p.x - group.position.x, p.z - group.position.z) < NEAR;
      if (!seated && wantRun && !running) loop();
    };
    app.onFrame(hook);
  };
})();
