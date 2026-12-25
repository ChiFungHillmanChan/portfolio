/* Contact sheets of any piece of casino work, for reviewing motion frame by
   frame. The virtual clock makes every sheet repeatable and independent of
   the frame rate, so a hidden tab renders exactly what a visible one does.

     await review.open('blackjack')
     await review.run('deal', { from: 40, every: 1, count: 16, view: 'handR' })

   `from`, `every` and `count` pick frames at 60 fps, numbered from the start
   of the part. `parts` listed in `before` are played first, off camera. */
import { GAMES, mount, perform } from './motion-scenarios.js';

const source = await (await fetch('../build.mjs')).text();
const order = [...source.slice(source.indexOf('SRC_ORDER')).matchAll(/'(src\/[^']+\.js)'/g)].map(m => m[1])
  .filter(file => !/engine\/app\.js|boot\.js/.test(file));
for (const file of [...new Set(order), 'tools/motion-audit.js']) {
  await new Promise((resolve, reject) => {
    const script = Object.assign(document.createElement('script'), { src: `../${file}?at=${Date.now()}`, onload: resolve, onerror: reject });
    document.head.append(script);
  });
}
const C = globalThis.CASINO, log = document.querySelector('#log'), sheet = document.querySelector('#sheet');
THREE.ColorManagement.legacyMode = false;
await C.character.preload('../assets/');
const clock = C.motionAudit.installClock(globalThis);

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.outputEncoding = THREE.sRGBEncoding;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const camera = new THREE.PerspectiveCamera(36, 1, 0.02, 40);
let scene, app, hooks, set, game, frame = 0, label = '';

function light() {
  scene.background = new THREE.Color('#1a2226');
  scene.add(new THREE.HemisphereLight(0xe7eef6, 0x66523e, 0.95));
  const key = new THREE.DirectionalLight(0xffeddb, 1.15);
  key.position.set(-2, 4.5, 3.5); key.castShadow = true; key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -2.5, right: 2.5, top: 2.5, bottom: -2.5 });
  key.shadow.bias = -0.0002;
  scene.add(key);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.MeshStandardMaterial({ color: '#2b3833', roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
}
async function step() { frame++; await clock.step(1000 / 60, hooks); }

async function open(name, seed = 'review-' + name) {
  if (set) { app.roomGen++; for (const hook of [...hooks]) hook.cancel?.(); }
  game = name; frame = 0;
  scene = new THREE.Scene();
  light();
  ({ app, hooks } = C.motionAudit.makeApp(scene, { renderer, camera }));
  C.app = app;
  camera.position.set(0, 1.6, 2.4);
  set = mount(C, app, name, seed);
  for (let i = 0; i < 90; i++) await clock.step(1000 / 60, hooks);
  frame = 0;
  return GAMES[name];
}

const at = v => set.root.localToWorld(new THREE.Vector3(...v));
const bone = name => {
  let found;
  set.dealer.traverse(o => { if (o.isBone && o.name === name) found = o; });
  return found.getWorldPosition(new THREE.Vector3());
};
// Fixed cameras in table coordinates, and close-ups that follow a part.
const VIEWS = {
  player: () => [at([0, 1.62, 2.1]), at([0, 0.98, 0.1]), 40],
  front: () => [at([0, 1.35, 1.45]), at([0, 1.05, 0]), 48],
  top: () => [at([0, 2.35, 0.36]), at([0, 0.82, 0.35]), 50],
  left: () => [at([1.7, 1.25, 0.5]), at([0, 0.98, 0.05]), 42],
  right: () => [at([-1.7, 1.25, 0.5]), at([0, 0.98, 0.05]), 42],
  face: () => { const h = bone('Head'); return [h.clone().add(new THREE.Vector3(0.12, 0.08, 0.85)), h.add(new THREE.Vector3(0, 0.07, 0)), 26]; },
  body: () => { const h = bone('pelvis'); return [new THREE.Vector3(h.x + 1.2, 1.3, h.z + 3.3), new THREE.Vector3(h.x, 0.95, h.z), 36]; },
};
for (const side of ['l', 'r']) {
  const S = side.toUpperCase(), x = side === 'l' ? 1 : -1;
  const follow = (offset, fov) => () => { const h = bone('middle_01_' + side); return [h.clone().add(new THREE.Vector3(offset[0] * x, offset[1], offset[2])), h, fov]; };
  VIEWS['hand' + S] = follow([0.18, 0.3, 0.55], 34);
  VIEWS['under' + S] = follow([0.35, 0.06, 0.42], 34);
  VIEWS['above' + S] = follow([0, 0.6, 0.12], 34);
  VIEWS['side' + S] = follow([0.6, 0.12, 0], 34);
}

// Renders the wanted frames of one part into a grid on the page.
async function run(part, { from = 1, every = 4, count = 16, view = 'player', columns = 4, width = 1600, aspect = 1.5, before = [], camera: custom } = {}) {
  const views = [].concat(view), wanted = new Set(Array.from({ length: count }, (_, i) => from + i * every));
  const w = Math.floor(width / columns), h = Math.round(w / aspect), rows = Math.ceil(count * views.length / columns);
  sheet.width = w * columns; sheet.height = h * rows;
  const ctx = sheet.getContext('2d');
  renderer.setPixelRatio(1); renderer.setSize(w, h, false);
  let done, failure;
  const play = name => { done = false; perform(C, app, game, name, set, m => { label = m; }).then(() => { done = true; }, e => { failure = e; done = true; }); };
  for (const name of before) { play(name); while (!done) await step(); if (failure) throw failure; }
  frame = 0;
  play(part);
  let drawn = 0;
  while (!done && drawn < count) {
    await step();
    if (!wanted.has(frame)) continue;
    for (const [j, name] of views.entries()) {
      const [eye, target, fov] = custom ? [at(custom[0]), at(custom[1]), custom[2] ?? 34] : VIEWS[name]();
      camera.fov = fov; camera.aspect = w / h; camera.updateProjectionMatrix();
      camera.position.copy(eye); camera.lookAt(target);
      renderer.render(scene, camera);
      const cell = drawn * views.length + j, x = (cell % columns) * w, y = Math.floor(cell / columns) * h;
      ctx.drawImage(renderer.domElement, x, y);
      ctx.fillStyle = '#000a'; ctx.fillRect(x, y, w, 17);
      ctx.fillStyle = '#ffe6b0'; ctx.font = '12px system-ui'; ctx.fillText(frame + ' · ' + label + (views.length > 1 ? ' · ' + name : ''), x + 4, y + 13);
    }
    drawn++;
  }
  if (failure) throw failure;
  log.textContent = `${game} ${part}: ${drawn} frames, stopped at ${frame}`;
  return log.textContent;
}
globalThis.review = { open, run, GAMES, VIEWS, get set() { return set; }, get scene() { return scene; }, get frame() { return frame; }, step, clock, camera, renderer };
log.textContent = 'Ready';
