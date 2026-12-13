/* Local model review uses the same builders and actions as the casino. */
(async () => {
  const C = globalThis.CASINO;
  const { betSpots, settlementSpots } = await import('../roulette-map.js');
  const { planPlayerCard, planDealerCard, planInitialDeal } = await import('../blackjack-live.js');
  const { cutRemaining } = await import('../blackjack-rules.js');
  const canvas = document.querySelector('#stage');
  const status = document.querySelector('#status');
  const run = document.querySelector('#run');
  const result = document.querySelector('#result');
  const collect = document.querySelector('#collect');
  const shuffle = document.querySelector('#shuffle');
  const pay = document.querySelector('#pay');
  const speed = document.querySelector('#speed');
  const error = document.querySelector('#error');
  const views = [...document.querySelectorAll('.views button')];
  const controls = document.querySelectorAll('[data-game], .controls button, .controls select');
  for (let n = 0; n <= 36; n++) result.add(new Option(String(n), String(n)));
  result.value = '17';
  THREE.ColorManagement.legacyMode = false;
  const budget = C.renderBudget.device(), tick = C.renderBudget.clock();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !budget.mobile });
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.shadowMap.enabled = !budget.mobile;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#101619');
  scene.fog = new THREE.Fog('#101619', 12, 26);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 40);
  const hooks = new Set();
  C.app = {
    scene, renderer, camera, roomGen: 1, REDUCED: matchMedia('(prefers-reduced-motion: reduce)').matches,
    IS_MOBILE: budget.mobile, IS_PHONE: budget.phone, player: { x: 100, z: 100 },
    onFrame: (fn) => hooks.add(fn), offFrame: (fn) => hooks.delete(fn), addPickable() {},
  };
  scene.add(new THREE.HemisphereLight(0xdbe9ef, 0x554334, 0.55));
  const key = new THREE.DirectionalLight(0xffedcf, 1.05); key.position.set(-3, 6, 5); key.castShadow = !budget.mobile;
  key.shadow.mapSize.set(1024, 1024); key.shadow.camera.left = key.shadow.camera.bottom = -6;
  key.shadow.camera.right = key.shadow.camera.top = 6; key.shadow.bias = -0.00015;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xd7e6ff, 0.44); rim.position.set(3, 3, -4); scene.add(rim);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ color: '#192923', roughness: .9 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -0.015; floor.receiveShadow = true; scene.add(floor);
  let table, game = 'blackjack', busy = false;
  const cards = [];
  const seatIndex = 2;
  const target = new THREE.Vector3();
  let yaw = 0, elevation = 0, distance = 5, view = 'overview', transition;
  function setView(kind, animate = false) {
    const roulette = game === 'roulette', blackjack = game === 'blackjack';
    // Each preset sets a minimum distance and a width to keep in frame
    // on portrait screens. Focus on the active end of the roulette rail.
    const presets = {
      bank: blackjack ? [0, 0.91, 0.32, 0.08, 0.86, 1.05, 0.87]
        : [-1.52, 0.93, -0.47, 0.38, 0.76, 1.02, 0.84],
      wheel: [-2.35, 0.95, 0, 0.09, 1.18, 2.45, 1.65],
      shoe: [0.62, 0.91, blackjack ? 0.24 : -0.40, -0.58, 0.59, 0.67, 0.63],
      hands: roulette ? [-2.23, 1.08, -0.30, 0.15, 0.54, 2.77, 1.83]
        : blackjack ? [0, 0.93, 0.61, 0.02, 0.89, 1.95, 2.27]
        : [0.105, 0.96, -0.26, 0.04, 0.78, 1.68, 1.84],
      dealer: [roulette ? -2.01 : 0, 1.21, roulette ? -0.77 : blackjack ? -0.08 : -0.65,
        0.12, 0.13, 2.03, 1.1],
      overhead: [roulette ? -0.92 : 0, 0.82, blackjack ? 0.65 : 0, 0, 1.49,
        roulette ? 4.7 : 3.85, roulette ? 5.62 : 4.12],
      overview: [roulette ? -0.81 : 0, 0.89, blackjack ? 0.59 : 0, 0.13, 0.49,
        roulette ? 4.95 : 4.1, roulette ? 5.7 : 4.36],
    };
    view = kind;
    views.forEach(button => button.setAttribute('aria-pressed', String(button.id === view)));
    const [x, y, z, azimuth, pitch, minimum, width] = presets[kind];
    const range = Math.max(minimum, width / (2 * camera.aspect * Math.tan(camera.fov * Math.PI / 360)));
    const from = target.clone(), to = new THREE.Vector3(x, y, z);
    const start = performance.now(), a = yaw, b = elevation, d = distance;
    const delta = Math.atan2(Math.sin(azimuth - a), Math.cos(azimuth - a));
    transition = t => {
      const u = C.ik.smooth(t);
      target.lerpVectors(from, to, u);
      yaw = a + delta * u;
      elevation = b + (pitch - b) * u;
      distance = d + (range - d) * u;
      if (t === 1) transition = null;
    };
    if (animate && !C.app.REDUCED) transition.start = start;
    else transition(1);
  }
  function resize() {
    const width = Math.max(1, canvas.clientWidth), height = Math.max(1, canvas.clientHeight);
    renderer.setDrawingBufferSize(width, height, C.renderBudget.pixelRatio(budget, width, height, devicePixelRatio));
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    if (view) setView(view);
  }
  addEventListener('resize', resize);
  renderer.setAnimationLoop(now => {
    if (document.hidden) return;
    const dt = tick(now, busy || transition || touches.size, C.app.REDUCED);
    if (dt === null) return;
    for (const fn of [...hooks]) fn(dt, now / 1000);
    if (transition) transition(Math.min(1, (performance.now() - transition.start) / 540));
    camera.position.set(target.x + Math.sin(yaw) * Math.cos(elevation) * distance,
      target.y + Math.sin(elevation) * distance, target.z + Math.cos(yaw) * Math.cos(elevation) * distance);
    camera.lookAt(target);
    renderer.render(scene, camera);
  });
  function manualView() {
    transition = null;
    view = null;
    views.forEach(button => button.setAttribute('aria-pressed', 'false'));
  }
  const touches = new Map();
  const span = () => {
    const [a, b] = touches.values();
    return Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
  };
  canvas.addEventListener('pointerdown', event => {
    touches.set(event.pointerId, event);
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    const previous = touches.get(event.pointerId);
    if (!previous) return;
    manualView();
    if (touches.size === 1) {
      yaw -= (event.clientX - previous.clientX) * 0.006;
      elevation = THREE.MathUtils.clamp(elevation + (event.clientY - previous.clientY) * 0.004, 0.05, 1.53);
      touches.set(event.pointerId, event);
    } else {
      const before = span();
      touches.set(event.pointerId, event);
      distance = THREE.MathUtils.clamp(distance * before / span(), 0.7, 20);
    }
  });
  canvas.addEventListener('lostpointercapture', event => touches.delete(event.pointerId));
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    manualView();
    distance = THREE.MathUtils.clamp(distance + event.deltaY * 0.003, 0.7, 20);
  }, { passive: false });
  views.forEach(button => { button.onclick = () => setView(button.id, true); });

  function clearCards() { cards.splice(0).forEach(C.cards.disposeProp); }
  function updateControls() {
    controls.forEach(button => { button.disabled = busy || !table; });
    collect.disabled = busy || !cards.length;
    shuffle.disabled = busy || C.app.REDUCED;
    speed.disabled = busy || C.app.REDUCED;
  }

  function selectGame(next) {
    if (busy) return;
    C.app.roomGen++;
    [...hooks].forEach(hook => hook.cancel?.());
    hooks.clear();
    clearCards();
    if (table) C.cards.disposeProp(table);
    game = next;
    table = C.floor.tables[game]({ withDealer: true, dealerSeed: 'review-' + game, accent: '#cfb781' });
    scene.add(table);
    document.querySelector('#title').textContent = game[0].toUpperCase() + game.slice(1);
    document.querySelectorAll('[data-game]').forEach(button =>
      button.setAttribute('aria-pressed', String(button.dataset.game === game)));
    for (const control of [speed, shuffle, collect, pay]) control.hidden = game === 'roulette';
    result.hidden = document.querySelector('#wheel').hidden = game !== 'roulette';
    document.querySelector('#bank').hidden = game === 'baccarat';
    document.querySelector('#shoe').hidden = game === 'roulette';
    run.textContent = game === 'roulette' ? 'Spin & settle' : 'Deal';
    status.textContent = C.app.REDUCED ? 'Ready · Reduced motion' : 'Ready · Drag to orbit, scroll or pinch to zoom';
    error.textContent = '';
    view = 'overview';
    resize();
    updateControls();
  }

  // Keep camera controls live throughout playback. Game changes and
  // further dealer actions wait until the current action has settled.
  async function perform(action) {
    if (!table || busy) return;
    busy = true;
    updateControls();
    error.textContent = '';
    try {
      await action();
    } catch (err) {
      status.textContent = 'Playback interrupted';
      error.textContent = err.message;
      console.error(err);
    } finally {
      busy = false;
      updateControls();
    }
  }

  async function gatherCards() {
    if (!cards.length) return;
    status.textContent = 'Gathering cards for the discard tray…';
    await C.tableMotion.collect(C.app, table, cards, C.layouts[game], undefined, Number(speed.value));
    clearCards();
    status.textContent = 'Cards collected';
  }

  async function shuffleCards() {
    await gatherCards();
    if (view === 'overview') setView('hands', true);
    const board = table.userData.bac;
    board?.setShuffling(true);
    try {
      await C.tableMotion.shuffle(C.app, table, C.layouts[game], {
        cutRemaining: game === 'blackjack' ? cutRemaining(table.userData.shoe.userData.capacity) : null,
        status: text => { status.textContent = text; },
      });
      board?.resetBoard();
      status.textContent = 'Shuffle complete · Shoe loaded';
    } finally { board?.setShuffling(false); }
  }

  async function dealCards() {
    await gatherCards();
    if (table.userData.shoe.userData.remaining < 6) await shuffleCards();
    const layout = C.layouts[game], rig = table.userData.dealerRig;
    const options = { durationScale: Number(speed.value) };
    let round, steps;
    if (game === 'baccarat') {
      const shoe = [{ r: 4, s: 0 }, { r: 3, s: 1 }, { r: 14, s: 2 }, { r: 14, s: 3 }, { r: 2, s: 1 }, { r: 4, s: 2 }];
      round = C.baccaratRoads.playRound(() => shoe.shift());
      steps = layout.dealSequence(round);
    } else {
      const shoe = [{ r: 7, s: 2 }, { r: 9, s: 0 }, { r: 8, s: 1 }, { r: 6, s: 2 },
        { r: 11, s: 0 }, { r: 12, s: 1 }, { r: 13, s: 3 }];
      steps = planInitialDeal([0, seatIndex, 5]).map(({ seat, card }, i) => {
        const plan = seat === null ? planDealerCard(layout, card) : planPlayerCard({
          ...layout.seat, angle: table.userData.bj.seatAngle(seat), feltY: layout.feltY,
        }, { card });
        return { seat, card: shoe[i], ...plan };
      });
    }
    for (const [i, step] of steps.entries()) {
      status.textContent = 'Dealing card ' + (i + 1) + ' of ' + steps.length;
      const mesh = C.cards.makeCard(step.card, 'red');
      if (!round) mesh.userData.seat = step.seat;
      cards.push(mesh);
      if (round) await C.baccaratMotion.deal(C.app, table, mesh, step, options);
      else await C.tableMotion.pitch(C.app, table, mesh, step.pos, { ...options, spin: step.spin });
    }
    if (round) {
      await C.baccaratMotion.rest(C.app, rig);
      table.userData.bac.pushRound(round);
      status.textContent = 'Player ' + round.playerTotal + ' · Banker ' + round.bankerTotal;
    } else {
      await rig.play(C.app, 'blackjackRest', { ms: C.handPaths.PATHS.blackjackRest.dur * options.durationScale });
      status.textContent = 'Seat 6 · 17    /    Seat 3 · 19    /    Seat 1 · 18    /    Dealer shows 6';
    }
  }

  async function payAndCollect() {
    await gatherCards();
    const layout = C.layouts[game], bj = table.userData.bj;
    const world = point => table.localToWorld(new THREE.Vector3(...point)).toArray();
    const spot = id => {
      if (bj) return world(bj.spotLocal(seatIndex, id));
      const [x, z] = layout.seatSpot(seatIndex, id);
      return world([x, layout.feltY + 0.004, z]);
    };
    const stacks = C.chips.createBetStacks(C.app, {
      table, layout, getSpotPos: spot, dealerPos: world(layout.rackPos),
      durationScale: Number(speed.value),
      source: world(bj ? [-0.4, 0.92, 1.69] : [0, 0.92, 0.94]),
    });
    const losing = bj ? 'perfectPair' : 'player', winning = bj ? 'main' : 'banker';
    const profit = bj ? 175 : 190;
    try {
      if (view !== 'bank') setView(bj ? 'hands' : 'overhead', true);
      status.textContent = 'Placing demonstration chips…';
      for (const chip of bj ? [50, 100, 50] : [25, 25]) stacks.add(losing, chip);
      for (const chip of bj ? [100, 50, 25] : [100, 50, 25, 25]) stacks.add(winning, chip);
      // Let the 340 ms player-side slides settle before the dealer reaches.
      if (!C.app.REDUCED) await new Promise(resolve => setTimeout(resolve, 650));
      status.textContent = 'Collecting the losing stack…';
      await stacks.settle(losing, 'lose');
      status.textContent = 'Paying ' + profit + ' beside the winning stake…';
      await stacks.settle(winning, 'win', profit);
      status.textContent = bj ? 'Collected 200 · Returned the 175 stake plus 175'
        : 'Collected 50 · Returned the 200 stake plus ' + profit;
    } finally { stacks.disposeAll(); }
  }

  async function spinWheel() {
    const n = Number(result.value), wheel = table.userData;
    const felt = C.floor.ROULETTE_FELT;
    const near = n === 0 ? 1 : n % 3 === 0 ? n - 1 : n + 1;
    const far = n < 19 ? 36 : 1;
    const wagers = { straight: { [n]: 100, [near]: 25, [far]: 60 } };
    if (n === 17) {
      Object.assign(wagers.straight, { 1: 25, 7: 10, 16: 10, 22: 25, 27: 10, 32: 50 });
      wagers.split = { '17-20': 10 };
      wagers.corner = { '13-14-16-17': 25 };
    }
    wheel.setBets(betSpots(wagers, felt));
    setView('hands', true);
    status.textContent = 'Retrieving the ball and turning the rotor…';
    await wheel.spinTo(n, { onLaunch(direction) {
      setView('wheel', true);
      status.textContent = direction > 0 ? 'Ball clockwise · Rotor counterclockwise' : 'Ball counterclockwise · Rotor clockwise';
    } });
    setView('overview', true);
    status.textContent = 'Pocket ' + n + ' · Marking the number and settling bets…';
    await wheel.placeDolly(n);
    await wheel.settleBets({
      ...settlementSpots(C.rouletteCover.splitByOutcome(wagers, n), felt),
      onSort() {
        status.textContent = 'Sorting chips and returning each one to its colour stack…';
        if (view === 'overview') setView('bank', true);
      },
      onBank() {
        status.textContent = 'Counting the payout…';
        if (view === 'overview') setView('bank', true);
      },
      onPush() {
        status.textContent = 'Paying the winning number…';
        if (view === 'bank') setView('overhead', true);
      },
    });
    status.textContent = 'Returning the marker to the chip station…';
    await wheel.liftDolly();
    status.textContent = 'Pocket ' + n + ' · Winners paid. Chips stacked by colour.';
  }

  document.querySelectorAll('[data-game]').forEach(button => {
    button.onclick = () => selectGame(button.dataset.game);
  });
  run.onclick = () => perform(game === 'roulette' ? spinWheel : dealCards);
  collect.onclick = () => perform(gatherCards);
  shuffle.onclick = () => perform(shuffleCards);
  pay.onclick = () => perform(payAndCollect);
  const params = new URLSearchParams(location.search);
  const initial = ['blackjack', 'baccarat', 'roulette'].includes(params.get('game')) ? params.get('game') : 'blackjack';
  if (params.has('fallback')) selectGame(initial);
  else C.character.preload('../assets/').then(() => selectGame(initial));
})();
