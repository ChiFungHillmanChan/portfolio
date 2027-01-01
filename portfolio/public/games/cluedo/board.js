import { effects } from './score.js';
import './vendor/three-0.149.0.min.js';
import { mapFor, pawnOffset, TURN_FOCUS_MS, walkDuration, WALK_IN, WALK_OUT } from './map.js';
import { projected } from './studio-layout.js';
import { station } from './studio-motion.js';
import { playableHere } from './availability.js';

// The public board needs the dice and manor pawns only. Keep the studio's
// sets, props and articulated actors out of the public game's loading path.
const createStudio = playableHere('studio') ? (await import('./studio-stage.js')).createStudio : null;

const T = window.THREE;
const TAU = Math.PI * 2;
const colors = [0xe23541, 0xffb624, 0xfff7e8, 0x18ac61, 0x3380e3, 0xb660de];
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = f => Math.max(0, Math.min(1, f));
const smooth = t => t * t * (3 - 2 * t);
const material = (color, metalness = .1) => new T.MeshStandardMaterial({
  color: new T.Color(color).convertSRGBToLinear(), roughness: .42, metalness
});

function add(parent, geometry, mat, x = 0, y = 0, z = 0) {
  const mesh = new T.Mesh(geometry, mat);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

// Round a subdivided cube by projecting each corner onto a smaller sphere.
function makeDie(scene) {
  const die = new T.Group();
  die.name = 'die';
  const geometry = new T.BoxGeometry(1.22, 1.22, 1.22, 12, 12, 12);
  const { position, normal } = geometry.attributes;
  const p = new T.Vector3();
  const center = p.clone();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    center.copy(p).clampScalar(-.45, .45);
    p.sub(center).normalize();
    normal.setXYZ(i, p.x, p.y, p.z);
    p.multiplyScalar(.16).add(center);
    position.setXYZ(i, p.x, p.y, p.z);
  }
  add(die, geometry, material(0xfff3d7, .04)).castShadow = true;
  const dark = material(0x091b32);
  const red = material(0xb51e22);
  const pip = new T.CircleGeometry(.103, 22);
  // Opposite faces sum to seven. 'up' is the exact rotation to land that face upwards.
  const faces = [[0,1,0], [0,0,1], [1,0,0], [-1,0,0], [0,0,-1], [0,-1,0]];
  const up = faces.map((xyz, index) => {
    const n = new T.Vector3(...xyz);
    const plane = new T.Group();
    plane.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), n);
    die.add(plane);
    const value = index + 1;
    const coords = [];
    if (value % 2) coords.push([0, 0]);
    if (value >= 2) coords.push([-1, 1], [1, -1]);
    if (value >= 4) coords.push([-1, -1], [1, 1]);
    if (value === 6) coords.push([-1, 0], [1, 0]);
    for (const [x, y] of coords) add(plane, pip, value === 1 ? red : dark, .314 * x, .314 * y, .612);
    return new T.Quaternion().setFromUnitVectors(n, new T.Vector3(0, 1, 0));
  });
  scene.add(die);
  return { die, up };
}

function pawn(scene, id, camera, brass, portraits, enamel) {
  const part = new T.Group();
  const profile = [[0,0],[.244,0],[.244,.055],[.21,.09],[.18,.14],[.16,.18],
    [.12,.24],[.096,.36],[.117,.415],[.125,.46],[0,.48]];
  const base = new T.LatheGeometry(profile.map(xy => new T.Vector2(...xy)), 24);
  add(part, base, enamel);
  add(part, new T.CylinderGeometry(.232, .242, .043, 24), brass, 0, .064);
  // An enamel portrait pin reads at tablet size without a skeletal animation.
  const pin = new T.Group();
  pin.quaternion.copy(camera.quaternion);
  pin.position.y = .626;
  part.add(pin);
  add(pin, new T.CylinderGeometry(.343, .343, .115, 36), enamel).rotation.x = Math.PI / 2;
  add(pin, new T.TorusGeometry(.339, .026, 6, 40), brass, 0, 0, .042);
  const face = new T.CircleGeometry(.282, 36);
  const uv = face.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (id % 3 + .06 + .88 * uv.getX(i)) / 3,
      (1 - Math.floor(id / 3) + .06 + .88 * uv.getY(i)) / 2);
  }
  add(pin, face, portraits, 0, 0, .061);
  part.traverse(child => { if (child.isMesh) child.castShadow = true; });
  scene.add(part);
  return part;
}

// Project the cutaway, hit targets and pawns together. This transform is
// temporary and leaves the player's own magnification and scroll untouched.
function closeUp(table, x, y, amount) {
  const pan = table.parentElement;
  const side = table.clientWidth;
  const base = side / pan.clientWidth;
  const zoom = Math.max(base * 1.12, Math.min(2.35, 1.45 + 305 / pan.clientWidth));
  const scale = zoom / base;
  const axis = (at, span, scroll) => {
    const offset = Math.min(0, Math.max(span - side * scale, span / 2 - side * scale * at));
    return (scroll + offset) * amount;
  };
  const left = axis(x, pan.clientWidth, pan.scrollLeft);
  const top = axis(y, pan.clientHeight, pan.scrollTop);
  table.style.transform = `translate3d(${left}px,${top}px,0) scale(${1 + amount * (scale - 1)})`;
}

function pawnSpot(player, state) {
  if (state.scene === 'studio') {
    const p = station(player.id, state.players);
    return projected({ ...p, h: p.h + 41 });
  }
  const group = state.players.filter(p => p.pos === player.pos);
  const [x, y] = mapFor(state.scene).coordinates(player.pos);
  return [x + pawnOffset(group.indexOf(player), group.length), y];
}

let seenTurn, focus, focusFrame;

function stopFocus() {
  if (!focus) return;
  if (focusFrame != null) cancelAnimationFrame(focusFrame);
  const { table, halo } = focus;
  table.style.transform = table.style.transformOrigin = '';
  table.classList.remove('turn-focus');
  delete table.dataset.player;
  halo.remove();
  focusFrame = focus = null;
}

// The camera needs only a CSS transform. No extra WebGL draws are needed on
// a still board and the same animation works with the flat portrait pins.
function trackFocus() {
  if (!focus) return;
  if (focusFrame != null) cancelAnimationFrame(focusFrame);
  const { table, halo, start, x, y, enlarged, left, top } = focus;
  const pan = table.parentElement;
  const elapsed = performance.now() - start;
  if (elapsed >= TURN_FOCUS_MS || reduced.matches || !table.isConnected ||
      !table.clientWidth || !pan?.clientWidth || pan.classList.contains('enlarged') !== enlarged ||
      pan.scrollLeft !== left || pan.scrollTop !== top) return stopFocus();
  const amount = smooth(clamp(Math.min(elapsed / 320, (TURN_FOCUS_MS - elapsed) / 760)));
  closeUp(table, x, y, amount);
  halo.style.opacity = String(amount);
  focusFrame = requestAnimationFrame(trackFocus);
}

// A presence update, a reconnect or a language change can replace the table
// during the close-up. Transfer the original clock. Only a fresh turn before
// rolling can start one, including the first board mounted after the wheel.
export function focusTurn(table, state) {
  const key = `${state.scene}/${state.gameId}/${state.turnNumber}/${state.turn}`;
  const fresh = key !== seenTurn;
  seenTurn = key;
  const start = fresh ? performance.now() : focus?.start;
  stopFocus();
  const pan = table.parentElement;
  if (start == null || state.phase !== 'roll' || reduced.matches || !pan?.clientWidth) return;
  const actor = state.players.find(p => p.id === state.turn);
  if (!actor) return;
  const [x, y] = pawnSpot(actor, state);
  const crowded = state.players.some(p => p !== actor && p.pos === actor.pos);
  const halo = document.createElement('span');
  halo.setAttribute('aria-hidden', 'true');
  halo.style.cssText = `position:absolute;left:${x * 100}%;top:${y * 100}%;z-index:2;
    pointer-events:none;transform:translate(-50%,-56%);width:${crowded ? 4.9 : 6.5}%;aspect-ratio:1;
    border-radius:50%;border:.28cqw solid #ffe698;box-shadow:0 0 1.1cqw .33cqw #ffbc4099`;
  table.append(halo);
  table.classList.add('turn-focus');
  table.dataset.player = String(actor.id);
  table.style.transformOrigin = '0 0';
  focus = { table, halo, start, x, y, enlarged: pan.classList.contains('enlarged'),
    left: pan.scrollLeft, top: pan.scrollTop };
  trackFocus();
}

function followWalk(move, path, tilt) {
  const duration = walkDuration(move);
  const last = path.length - 1;
  const points = path.map(p => [.5 + p.x / 14, .5 + (p.z * tilt - .21) / 14]);
  const route = points.map(([x, y]) => [Math.round(x * 1000), Math.round(y * 1000)]);
  const line = route.join(' ');
  const trail = document.createElement('div');
  trail.className = 'walk-trail';
  trail.setAttribute('aria-hidden', 'true');
  trail.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  trail.innerHTML = `<svg width="100%" height="100%" viewBox="0 0 1000 1000" fill="none" stroke-linejoin="round">
    <polyline points="${line}" stroke="#102338" stroke-width="10"/>
    <polyline points="${line}" stroke="#ffe598" stroke-width="5" ${move.passage ? 'stroke-dasharray="10 8"' : ''}/>
    ${route.slice(1).map(([x, y]) => `<circle cx="${x}" cy="${y}" r="8" fill="#102338" stroke="#ffe598" stroke-width="4"/>`).join('')}
  </svg>`;
  const dots = trail.querySelectorAll('circle');
  let table, sounded = 0;

  function reset() {
    if (!table) return;
    table.style.transform = table.style.transformOrigin = '';
    table.classList.remove('walking');
    delete table.dataset.step;
    delete table.dataset.steps;
    trail.remove();
    table = null;
  }
  function update(target, elapsed) {
    const pan = target.parentElement;
    if (!pan?.clientWidth || elapsed >= duration) {
      reset();
      return;
    }
    if (table !== target) {
      reset();
      table = target;
      table.style.transformOrigin = '0 0';
      table.classList.add('walking');
      table.dataset.steps = String(last);
      table.querySelector('.estate').after(trail);
    }
    const amount = smooth(clamp(Math.min(elapsed / WALK_IN, (duration - elapsed) / WALK_OUT)));
    const step = clamp((elapsed - WALK_IN) / (duration - WALK_IN - WALK_OUT)) * last;
    const reached = Math.floor(step);
    if (table.dataset.step !== String(reached)) {
      table.dataset.step = String(reached);
      if (reached > sounded) {
        sounded = reached;
        effects.step(reached);
      }
      dots.forEach((dot, i) => dot.setAttribute('fill', i < reached ? '#ffe598' : '#102338'));
    }
    // Follow the centre of travel, ignoring the pawn's vertical bounce.
    // Recompute against the live viewport so a rotation never crops the piece.
    const i = Math.min(reached, last - 1);
    const progress = move.passage ? smooth(step - i) : step - i;
    const axis = n => points[i][n] + progress * (points[i + 1][n] - points[i][n]);
    closeUp(table, axis(0), axis(1), amount);
    trail.style.opacity = String(amount);
  }
  return { duration, update, reset };
}

function createBoard() {
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.outputEncoding = T.sRGBEncoding;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-7, 7, 7, -7, .1, 60);
  camera.position.set(0, 15, 10);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  // Preserve the ivory top and darker front face of each die on small screens.
  scene.add(new T.HemisphereLight(0xfff7eb, 0x8197b3, .38));
  const key = new T.DirectionalLight(0xffebc1, .62);
  key.position.set(-4, 9, 4);
  key.castShadow = true;
  key.shadow.mapSize.set(768, 768);
  Object.assign(key.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: .1, far: 26 });
  key.shadow.normalBias = .018;
  scene.add(key);
  const rim = new T.DirectionalLight(0xb1ebff, .37);
  rim.position.set(3, 2, -6);
  scene.add(rim);

  const brass = material(0xf3b956, .42);

  const floor = add(scene, new T.PlaneGeometry(22, 22), new T.ShadowMaterial({ opacity: .43 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  const dice = [makeDie(scene), makeDie(scene)];
  const portraits = new T.MeshBasicMaterial();
  const enamels = colors.map(color => material(color));
  const pawns = enamels.map((enamel, i) => pawn(scene, i, camera, brass, portraits, enamel));
  // Reuse the GL context across games, but never share scene-specific images
  // or positions. A late image load only repaints the current snapshot.
  let studio, stage;
  function setScene(key) {
    studio = key === 'studio';
    if (studio) stage ??= createStudio(T, effects.step);
    else stage?.reset();
    if (!studio && !portraits.map) {
      portraits.map = new T.TextureLoader().load('./people.webp', animate);
      portraits.map.encoding = T.sRGBEncoding;
    }
  }
  const ring = add(scene, new T.TorusGeometry(.345, .046, 8, 40), new T.MeshBasicMaterial({ color: 0xffea72 }));
  ring.rotation.x = -Math.PI / 2;
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  let parent, snapshot, frame, startRoll, startMove, walk;
  function resize() {
    if (!parent?.isConnected) return;
    const w = parent.clientWidth, h = studio && parent.clientHeight || w;
    if (!w) return;
    const ratio = Math.min(devicePixelRatio || 1, 2, 1600 / Math.max(w, h));
    const width = Math.round(w * ratio), height = Math.round(h * ratio);
    if (canvas.width === width && canvas.height === height) return;
    renderer.setSize(width, height, false);
    return true;
  }
  let suspended = false;
  const observer = new ResizeObserver(() => {
    if (resize() || suspended) animate();
  });
  canvas.addEventListener('webglcontextlost', () => {
    cancelAnimationFrame(frame);
    walk?.reset();
    walk = null;
    trips.clear();
    stage?.reset();
    parent?.classList.add('flat');
  });
  canvas.addEventListener('webglcontextrestored', () => {
    parent?.classList.remove('flat');
    if (studio && parent) stage.show(parent, snapshot, performance.now(), true);
    animate();
  });

  // Orthographic projection of the floor must coincide with the HTML hit targets.
  const tilt = 15 / Math.hypot(15, 10);
  function point([x, y]) {
    return new T.Vector3((x - .5) * 14, .01,
      ((y - .5) * 14 + .21) / tilt);
  }
  function perch(player, state) {
    return point(pawnSpot(player, state));
  }
  function arc(f) { return 4 * f * (1 - f); }
  const trips = new Map();
  function animate() {
    cancelAnimationFrame(frame);
    if (!parent?.isConnected || renderer.getContext().isContextLost()) return;
    // The phone notebook replaces the map. Resume even when returning at
    // exactly the same canvas size, without drawing frames under the sheet.
    suspended = !parent.clientWidth;
    if (suspended) return;
    const now = performance.now();
    const elapsed = start => reduced.matches || start == null ? Infinity : now - start;
    const rolling = clamp(elapsed(startRoll) / 1040);
    const s = snapshot;
    dice.forEach(({ die, up }, i) => {
      const t = rolling;
      const sign = i ? 1 : -1;
      // Separate bounce arcs, with server faces fixed at the final orientation.
      const air = t < .55 ? 1.5 * arc(t / .55) :
        t < .83 ? .43 * arc((t - .55) / .28) : .1 * arc((t - .83) / .17);
      const scale = .68 + 1.12 * arc(t);
      const spread = .57 + (1 - t) * 1.45 + .65 * arc(t);
      const spin = TAU * (1 - t) ** 1.4;
      die.scale.setScalar(scale);
      die.rotation.set(spin * (1.65 + .23 * i), sign * .27 + spin, sign * spin);
      die.quaternion.multiply(up[(s.dice?.[i] || 1) - 1]);
      // A rounded die consists of the .45 core and its .16 radius. Account
      // for tilted corners so the enlarged dice clear each other and the floor.
      die.updateMatrix();
      const m = die.matrix.elements;
      const extent = axis => .16 * scale + .45 * (Math.abs(m[axis]) + Math.abs(m[axis+4]) + Math.abs(m[axis+8]));
      die.position.set(sign * Math.max(spread, extent(0) + .04) + .14,
        extent(1) + air, 1.03 - (1 - t) * 1.7);
      // The studio lobby is playable. Clear the dice when they settle so
      // they don't obscure the location or the pieces standing inside it.
      die.visible = s.phase !== 'finished' && !(s.phase === 'roll' && s.me === s.turn) && (!studio || rolling < 1);
    });
    ring.visible = !studio && s.turn != null;
    pawns.forEach(piece => { piece.visible = false; });
    const travelTime = elapsed(startMove);
    const moving = studio ? stage.draw(renderer, now, reduced.matches) :
      travelTime < (walk?.duration ?? 215) && trips.size > 0;
    if (walk) {
      walk.update(parent, travelTime);
      if (!moving) walk = null;
    }
    if (!moving) trips.clear();
    if (!studio) for (const p of s.players) {
      const piece = pawns[p.character];
      const path = trips.get(p.id);
      piece.visible = true;
      const crowded = s.players.filter(q => q.pos === p.pos).length > 1;
      piece.scale.setScalar(p.out ? .66 : crowded ? .72 : 1);
      piece.position.copy(perch(p, s));
      piece.rotation.z = 0;
      if (path) {
        const last = path.length - 1;
        const steps = walk ? last * clamp((travelTime - WALK_IN) / (walk.duration - WALK_IN - WALK_OUT)) :
          travelTime / 215;
        if (steps < last) {
          const n = Math.floor(steps);
          const stride = steps - n;
          const height = arc(stride);
          piece.position.lerpVectors(path[n], path[n + 1], smooth(stride));
          piece.position.y += (walk && !s.move?.passage ? .21 : .85) * height;
          if (walk) piece.rotation.z = (n % 2 ? -1 : 1) * .095 * height;
        }
      }
      if (p.id === s.turn) ring.position.copy(piece.position).y = .045;
    }
    if (!studio) renderer.render(scene, camera);
    else if (dice.some(({ die }) => die.visible)) {
      // Composite the tumbling dice over the street with the same GL context.
      renderer.autoClear = false;
      renderer.clearDepth();
      renderer.render(scene, camera);
      renderer.autoClear = true;
    }
    if (rolling < 1 || moving) frame = requestAnimationFrame(animate);
  }

  function changeView(event) {
    if (event.detail?.skip) stage.skip();
    animate();
  }
  return (target, state) => {
    observer.disconnect();
    parent?.removeEventListener('studio-view', changeView);
    if (!target) {
      cancelAnimationFrame(frame);
      walk?.reset();
      walk = null;
      trips.clear();
      stage?.reset();
      parent = snapshot = null;
      canvas.remove();
      renderer.setSize(1, 1, false);
      return;
    }
    const now = performance.now();
    const changeScene = studio !== (state.scene === 'studio');
    if (changeScene) setScene(state.scene);
    if (changeScene || snapshot?.gameId !== state.gameId) {
      startRoll = startMove = null;
      walk?.reset();
      walk = null;
      trips.clear();
    } else {
      if (state.dice && (snapshot.turnNumber !== state.turnNumber || !snapshot.dice)) {
        startRoll = now;
      }
      const changed = state.players.filter((p, i) => p.pos !== snapshot.players[i].pos);
      if (!studio && (changed.length || state.turnNumber !== snapshot.turnNumber)) {
        walk?.reset();
        walk = null;
        startMove = now;
        trips.clear();
        for (const p of changed) {
          const old = snapshot.players.find(q => q.id === p.id);
          const move = state.move;
          const walking = !reduced.matches && move?.player === p.id && move.path?.length &&
            (move.from == null || move.from === old.pos) && move.path.at(-1) === p.pos;
          const trail = walking ? move.path.slice(0, -1) : [];
          const { coordinates } = mapFor(state.scene);
          const path = [perch(old, snapshot), ...trail.map(pos => point(coordinates(pos))), perch(p, state)];
          trips.set(p.id, path);
          if (walking && target.parentElement) walk = followWalk(move, path, tilt);
        }
      }
    }
    snapshot = state;
    parent = target;
    parent.classList.toggle('flat', renderer.getContext().isContextLost());
    if (studio) {
      if (parent !== canvas.parentElement) parent.prepend(canvas);
      parent.addEventListener('studio-view', changeView);
      stage.show(parent, state, now, reduced.matches);
    } else if (parent !== canvas.parentElement) parent.append(canvas);
    observer.observe(parent);
    resize();
    animate();
  };
}

let render;
export function mount(target, state) {
  if (state.scene === 'studio' && !createStudio) return;
  render ??= createBoard();
  if (state.phase !== 'roll' || state.scene === 'studio') stopFocus();
  render(target, state);
  if (state.scene !== 'studio' || target.classList.contains('flat')) focusTurn(target, state);
}

export function unmount() {
  stopFocus();
  seenTurn = null;
  render?.(null);
}
