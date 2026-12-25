/* Local review of character motion: one member of staff standing in the
   open, using the same builders and actions as the casino. Add ?fallback to
   see the procedural rig that shows while the character files load, and
   ?seed=name for a different dealer. window.lab drives it from the console. */
(async () => {
  const C = globalThis.CASINO;
  const params = new URLSearchParams(location.search);
  const fallback = params.has('fallback');
  const canvas = document.querySelector('#stage');
  const status = document.querySelector('#status');
  const readout = document.querySelector('#readout');
  const error = document.querySelector('#error');
  const views = [...document.querySelectorAll('.views button')];
  document.querySelector(fallback ? '#rig-fallback' : '#rig-character').setAttribute('aria-current', 'page');
  addEventListener('error', (event) => { error.textContent = event.message; });
  addEventListener('unhandledrejection', (event) => { error.textContent = String(event.reason?.message || event.reason); });

  THREE.ColorManagement.legacyMode = false;
  const budget = C.renderBudget.device();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !budget.mobile });
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.shadowMap.enabled = !budget.mobile;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#101619');
  scene.fog = new THREE.Fog('#101619', 12, 26);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 40);
  const hooks = new Set();
  C.app = {
    scene, renderer, camera, roomGen: 1, REDUCED: matchMedia('(prefers-reduced-motion: reduce)').matches,
    IS_MOBILE: budget.mobile, IS_PHONE: budget.phone, player: { x: 100, z: 100 },
    onFrame: (fn) => hooks.add(fn), offFrame: (fn) => hooks.delete(fn), addPickable() {},
  };
  scene.add(new THREE.HemisphereLight(0xdbe9ef, 0x554334, 0.55));
  const key = new THREE.DirectionalLight(0xffedcf, 1.05);
  key.position.set(-3, 6, 5); key.castShadow = !budget.mobile;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = key.shadow.camera.bottom = -4;
  key.shadow.camera.right = key.shadow.camera.top = 4;
  key.shadow.bias = -0.00015;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xd7e6ff, 0.44);
  rim.position.set(3, 3, -4);
  scene.add(rim);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40),
    new THREE.MeshStandardMaterial({ color: '#192923', roughness: 0.9 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
  scene.add(floor);

  if (!fallback) await C.character.preload('../assets/');
  const dealer = C.assets.makeDealer({ seed: params.get('seed') || 'motion-lab' });
  scene.add(dealer);
  dealer.userData.idle(C.app);
  const rig = dealer.userData.rig;

  // ---- camera ----
  const target = new THREE.Vector3();
  let yaw = 0, elevation = 0, distance = 3;
  const PRESETS = {
    face: [0, 1.66, 0.03, 0.0, 0.02, 0.62],
    bust: [0, 1.46, 0, 0.18, 0.05, 1.5],
    body: [0, 0.98, 0, 0.3, 0.1, 4.3],
    side: [0, 1.4, 0, 1.35, 0.06, 2.4],
    hands: [0, 1.06, 0.2, 0.25, 0.5, 1.2],
  };
  // Face and bust views follow the head, which sits lower in the idle
  // stance than in the bind pose and moves as the dealer walks.
  let follow = null;
  const anchor = new THREE.Vector3();
  function setView(name) {
    const [x, y, z, azimuth, pitch, range] = PRESETS[name];
    const figure = dealer.children[0];
    const head = figure?.getObjectByName('Head');
    follow = head && (name === 'face' || name === 'bust') ? { head, drop: name === 'face' ? 0.09 : -0.1 } : null;
    target.set(x, y * (figure?.scale.y || 1), z);
    if (figure) target.add(figure.position);
    yaw = azimuth; elevation = pitch; distance = range;
    views.forEach((b) => b.setAttribute('aria-pressed', String(b.id === name)));
  }
  views.forEach((b) => b.addEventListener('click', () => setView(b.id)));
  function resize() {
    const width = Math.max(1, canvas.clientWidth), height = Math.max(1, canvas.clientHeight);
    renderer.setDrawingBufferSize(width, height, C.renderBudget.pixelRatio(budget, width, height, devicePixelRatio));
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  addEventListener('resize', resize);
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = e; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    yaw -= (e.clientX - drag.clientX) * 0.006;
    elevation = THREE.MathUtils.clamp(elevation + (e.clientY - drag.clientY) * 0.004, -0.4, 1.5);
    drag = e;
    views.forEach((b) => b.setAttribute('aria-pressed', 'false'));
  });
  for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, () => { drag = null; });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    distance = THREE.MathUtils.clamp(distance * Math.exp(e.deltaY * 0.001), 0.25, 9);
  }, { passive: false });

  // ---- frame loop ----
  let hold = null, last = performance.now(), frames = 0, shown = 0;
  renderer.setAnimationLoop((now) => {
    if (document.hidden) { last = now; return; }
    const dt = Math.min(0.1, (now - last) / 1000) * lab.speed;
    last = now;
    for (const fn of [...hooks]) fn(dt, now / 1000);
    // lab.hold({ blink: 1 }) pins an expression so it can be inspected.
    const face = rig.face;
    if (hold && face) {
      const v = { ...face.values, ...hold };
      face.lids(v.blink);
      face.mouth(v.jaw, v.round, v.smile);
      if (hold.raise !== undefined || hold.knit !== undefined) face.brow(hold.raise || 0, hold.knit || 0);
      if (hold.eyeYaw !== undefined || hold.eyePitch !== undefined) {
        face.aim('L', hold.eyeYaw || 0, hold.eyePitch || 0);
        face.aim('R', hold.eyeYaw || 0, hold.eyePitch || 0);
      }
    }
    if (follow) {
      follow.head.getWorldPosition(anchor);
      anchor.y += follow.drop;
      target.lerp(anchor, 0.2);
    }
    camera.position.set(target.x + Math.sin(yaw) * Math.cos(elevation) * distance,
      target.y + Math.sin(elevation) * distance, target.z + Math.cos(yaw) * Math.cos(elevation) * distance);
    camera.lookAt(target);
    renderer.render(scene, camera);
    frames++;
    if (now - shown > 200) {
      shown = now;
      const life = rig.life;
      const deg = (v) => ((v ?? 0) * 57.3).toFixed(0).padStart(4) + '°';
      const num = (v) => (v ?? 0).toFixed(2);
      // The fallback rig has eyes and a mouth but no head springs or jaw.
      readout.textContent = life ? [
        `gaze ${(life.gazeMode || '').padEnd(8)} head ${deg(life.headYaw?.x)} ${deg(life.headPitch?.x)}`
          + `   eyes ${deg(life.eye?.yaw)} ${deg(life.eye?.pitch)}`,
        `breath ${num(life.air)}   weight ${num(life.weight).padStart(5)}   blink ${num(face?.values.blink)}`
          + `   jaw ${num(face?.values.jaw)}   smile ${num(face?.values.smile)}`,
      ].join('\n') : '';
    }
  });

  // ---- actions ----
  const on = (id, fn) => document.querySelector('#' + id).addEventListener('click', fn);
  const line = document.querySelector('#line');
  on('say', () => rig.say(C.app, line.value, { ms: 2600 }));
  on('nod', () => rig.play(C.app, 'nod'));
  on('shake', () => rig.play(C.app, 'headShake'));
  on('wave', () => rig.play(C.app, 'wave'));
  on('clear', () => rig.play(C.app, 'clearHands'));
  on('nomore', () => rig.play(C.app, 'noMoreBets'));
  let away = false;
  on('walk', async () => {
    away = !away;
    await rig.walkTo(C.app, away ? [1.9, 0, 0.9] : [0, 0, 0]);
    status.textContent = away ? 'Walked out. Press Walk to return.' : 'Back at the post.';
  });
  let aside = 1;
  on('look', () => { rig.lookAt(C.app, [aside * 2.5, 1.2, 2]); aside = -aside; });

  const lab = globalThis.lab = {
    C, dealer, rig, scene, camera, speed: 1,
    view: setView,
    orbit(a, e, d) { yaw = a; elevation = e; distance = d; },
    aim(x, y, z) { target.set(x, y, z); },
    hold(values) { hold = values || null; },
    // Height of the camera target above the base of the skull, for the
    // views that follow the head: 0.09 is the nose, 0.045 the mouth.
    focus(drop) { if (follow) follow.drop = drop; },
    get frames() { return frames; },
  };
  resize();
  setView('bust');
  status.textContent = fallback ? 'Procedural fallback rig · drag to orbit, scroll to zoom'
    : C.character.ready === 'ready' ? 'Character loaded · drag to orbit, scroll to zoom' : 'Character failed to load; showing the fallback rig';
})();
