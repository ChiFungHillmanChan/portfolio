import { SIDE, TILT, sets, along } from './studio-layout.js';
import { TURN_FOCUS_MS } from './map.js';
import { group, ease, surface, workshop } from './studio-craft.js';
import { lightSets, makeSets } from './studio-sets.js';
import { makeCast, seatColors } from './studio-actors.js';
import { makeSpace, planWalk, standingPose, station } from './studio-motion.js';

const home = { x: SIDE / 2, z: SIDE / (2 * TILT), h: 0 };
const mix = (a, b, t) => a + (b - a) * t;

function makeMarkers(T, scene) {
  const kit = workshop(T);
  const contact = surface(T, 96, 96, c => {
    const gradient = c.createRadialGradient(48, 48, 0, 48, 48, 48);
    gradient.addColorStop(0, '#120b0bdf');
    gradient.addColorStop(0.42, '#190e116b');
    gradient.addColorStop(1, '#1c101100');
    c.fillStyle = gradient;
    c.fillRect(0, 0, 96, 96);
  });
  return seatColors.map((color, i) => {
    const base = group(T, scene, 'seat-' + i);
    const rim = kit.batch(base, 'player ring', false);
    rim.hoop(0, 0, 0, 17.8, 3.6, '#1f1721', Math.PI / 2, 0, 24);
    rim.hoop(0, 0, 0.8, 17.8, 3.38, '+' + color, Math.PI / 2, 0, 24);
    rim.finish();
    const inner = group(T, base, 'active seat');
    const halo = kit.batch(inner, 'gold trim', false);
    halo.hoop(0, 0, 0.3, 23.2, 2.2, '+#fff3af', Math.PI / 2, 0, 32);
    halo.finish();
    const shadow = kit.batch(scene, 'footprint', false).panel(0, 0, 0, 45, 25, contact, -Math.PI / 2, 0, true);
    return { base, inner, shadow };
  });
}

function clearTable(table) {
  if (!table) return;
  table.classList.remove('walking', 'inside-set', 'turn-focus');
  delete table.dataset.player;
  delete table.dataset.step;
  delete table.dataset.steps;
  table.style.removeProperty('--passage-fade');
}

// A single physical miniature from overview through to the inquiry. Change
// the sightline and framing of the orthographic camera, never the map plane.
export function createStudio(T, onStep) {
  const scene = new T.Scene();
  const { model, updateGates } = makeSets(T);
  scene.add(model);
  scene.background = new T.Color('#071c27').convertSRGBToLinear();
  const key = lightSets(T, scene);
  const cast = makeCast(T, scene);
  const markers = makeMarkers(T, scene);
  const camera = new T.OrthographicCamera(-SIDE / 2, SIDE / 2, SIDE / 2, -SIDE / 2, 10, 5500);
  const target = new T.Vector3(),
    axis = new T.Vector3();
  let table, state, walk, spots, preview, dirty;
  function reset() {
    clearTable(table);
    table = state = walk = spots = preview = null;
  }
  function show(parent, s, now, reduced) {
    if (parent !== table) clearTable(table);
    table = parent;
    const same = state && state.gameId === s.gameId && state.turnNumber === s.turnNumber;
    const pan = parent.parentElement;
    if (s.phase !== 'roll' || s.turn == null || reduced) preview = null;
    else if (!same || s.turn !== state.turn) {
      preview = {
        start: now,
        left: pan?.scrollLeft,
        top: pan?.scrollTop,
        wide: pan?.clientWidth,
        side: parent.clientWidth,
      };
    }
    dirty = true;
    const move = s.move;
    const actor = s.players.find(p => p.id === move?.player);
    const old = state?.players.find(p => p.id === actor?.id);
    if (
      !same ||
      reduced ||
      !actor ||
      actor.pos !== move.path?.at(-1) ||
      s.phase === 'finished' ||
      s.pending ||
      s.log?.at(-1)?.type === 'ask'
    ) {
      walk = null;
    } else if (old && old.pos !== actor.pos && move.from === old.pos && move.path.length) {
      const plan = planWalk(move, s.players, state.players);
      walk = { plan, sounded: 0, start: now, player: actor.id, steps: move.path.length, previous: state.players };
    }
    state = s;
    spots = s.players.map(p => ({
      player: p,
      point: station(p.id, s.players),
      before: walk && station(p.id, walk.previous),
    }));
  }

  function frame(point, zoom, tilt, yaw, amount, offset) {
    const pan = table.parentElement;
    const side = table.clientWidth;
    const tall = table.clientHeight || side;
    const width = pan?.clientWidth || side;
    const height = pan?.clientHeight || tall;
    // The overview is square. Open the lens to fill the entire inquiry,
    // including the extra headroom on a portrait screen, without stretching.
    const units = SIDE / Math.min(side, tall);
    camera.right = units * side / 2;
    camera.left = -camera.right;
    camera.top = units * tall / 2;
    camera.bottom = -camera.top;
    camera.zoom = mix(1, (zoom * width) / side, amount);
    // Keep a figure near a corner in shot while changing magnification.
    // Linear interpolation of the camera target would first lose the
    // subject off the edge, then catch up to it at the end of the zoom.
    const p = along(home, point, 1 - (1 - amount) / camera.zoom);
    const angle = mix(Math.asin(TILT), tilt, amount);
    const bearing = yaw * amount;
    target.set(p.x, p.h, p.z);
    camera.position
      .set(Math.cos(angle) * Math.sin(bearing), Math.sin(angle), Math.cos(angle) * Math.cos(bearing))
      .multiplyScalar(2350)
      .add(target);
    camera.lookAt(target);
    // Pan and magnification belong to the player. Offset the frustum to
    // keep the travelling actor in frame without moving their scrollbars.
    if (amount) {
      const visibleX = ((pan?.scrollLeft || 0) + width / 2) / side;
      const visibleY = ((pan?.scrollTop || 0) + height * offset) / tall;
      const scale = (amount * units) / camera.zoom;
      camera.position.addScaledVector(axis.set(1, 0, 0).applyQuaternion(camera.quaternion), (0.5 - visibleX) * scale * side);
      camera.position.addScaledVector(axis.set(0, 1, 0).applyQuaternion(camera.quaternion), (visibleY - 0.5) * scale * tall);
    }
    camera.updateProjectionMatrix();
  }

  function draw(renderer, now, reduced) {
    const inside = table.hasAttribute('data-interior');
    const pan = table.parentElement;
    if (
      preview &&
      (reduced ||
        now - preview.start >= TURN_FOCUS_MS ||
        pan?.scrollLeft !== preview.left ||
        pan?.scrollTop !== preview.top ||
        pan?.clientWidth !== preview.wide ||
        table.clientWidth !== preview.side)
    )
      preview = null;
    const elapsed = preview ? now - preview.start : 0;
    const spotlight = preview ? ease(Math.min(elapsed / 390, (TURN_FOCUS_MS - elapsed) / 710)) : 0;
    table.classList.toggle('turn-focus', !!preview);
    if (preview) table.dataset.player = String(state.turn);
    else delete table.dataset.player;
    let sample = walk && !reduced ? walk.plan.sample(now - walk.start) : null;
    if (!sample || sample.done) {
      walk = null;
      sample = null;
    }
    table.classList.toggle('inside-set', inside);
    table.classList.toggle('walking', !!walk);
    if (walk) {
      table.dataset.steps = String(walk.steps);
      table.dataset.step = String(sample.pose.step);
      if (sample.pose.step > walk.sounded) {
        walk.sounded = sample.pose.step;
        onStep?.(walk.sounded);
      }
      table.style.setProperty('--passage-fade', String(sample.fade));
    } else {
      delete table.dataset.steps;
      delete table.dataset.step;
      table.style.removeProperty('--passage-fade');
    }

    for (const { root } of cast) root.visible = false;
    for (const { base, shadow } of markers) base.visible = shadow.visible = false;
    const location = state.players.find(p => p.id === state.turn)?.pos;
    const inRoom = inside && (!walk || sample.returnToBoard > 0);
    let subject;
    for (const { player: p, point, before } of spots) {
      // In the inquiry, the shot belongs to the people in this set.
      // Street bystanders otherwise obscure the detective through the cutaway.
      if (inRoom && p.pos !== location) continue;
      const actor = cast[p.character];
      const moving = p.id === walk?.player;
      const shifting = walk && !moving && before && before.x !== point.x;
      let f = 1;
      if (moving) {
        const elapsed = now - walk.start;
        f = point.crowded ? sample.approach : ease((elapsed - walk.plan.clearOfDoor + 260) / 540);
      } else if (shifting) {
        const delay = p.pos === walk.plan.goal ? 0 : walk.plan.clearOfDoor;
        f = Math.max(0, Math.min(1, (now - walk.start - delay) / 490));
      }
      const pose = moving ? sample.pose : shifting ? makeSpace(before, point, f) : standingPose(point);
      if (p.id === state.turn) pose.action = moving ? sample.landed * (1 - sample.returnToBoard) : spotlight;
      const size = mix(before?.crowded ? 0.81 : 1, point.crowded ? 0.81 : 1, f) * (p.out ? 0.82 : 1);
      actor.root.visible = true;
      actor.pose(pose, size);
      if (moving || (!walk && p.id === state.turn)) subject = pose;
      const { base, inner, shadow } = markers[p.character];
      base.visible = !moving && !inside;
      inner.visible = p.id === state.turn;
      base.position.set(pose.x, pose.h + 0.05, pose.z);
      base.scale.setScalar(size);
      shadow.visible = true;
      shadow.position.set(pose.x, pose.h + 0.76, pose.z);
      shadow.scale.setScalar(size);
    }

    if (walk) updateGates(walk.plan.gates, subject, sample.approach * (1 - sample.landed));
    else updateGates();

    if (subject && spotlight > 0) {
      frame({ ...subject, h: subject.h + 36 }, 3.32, 0.64, -0.13, spotlight, 0.5);
    } else if (subject && (inside || walk)) {
      const amount = walk ? sample.approach * (inside ? 1 : 1 - sample.returnToBoard) : 1;
      const settle = walk ? sample.landed : 1;
      const reveal = inside ? (walk ? sample.returnToBoard : 1) : 0;
      // Look slightly ahead on the street, then open the shot to show the
      // furniture, gate and actor together before dealing the clue cards.
      const focus = { ...subject, h: subject.h + 36 };
      const room = sets[walk?.plan.goal ?? location];
      const aim = room ? { ...room.stand, z: room.stand.z - 45, h: room.h + 31 } : focus;
      const centre = along(focus, aim, settle * (1 - reveal));
      const stairs = sample?.stairs ?? 0;
      const yaw = mix(-0.29 - 0.24 * stairs, 0.16, settle);
      const tilt = mix(0.726 - 0.037 * stairs, 0.536, settle) - 0.095 * reveal;
      const zoom = mix(4.42 + 0.42 * stairs, room ? 3.57 : 4, settle) + 0.38 * reveal;
      frame(centre, zoom, tilt, yaw, amount, 0.5 - 0.255 * reveal);
    } else frame(home, 1, 0, 0, 0, 0.5);

    // Camera-only or dice-only frames can reuse the static shadow pass.
    key.shadow.autoUpdate = false;
    key.shadow.needsUpdate = !!(dirty || walk || preview);
    dirty = !!(walk || preview);
    renderer.render(scene, camera);
    return !!(walk || preview);
  }
  function skip() {
    walk = null;
    dirty = true;
  }
  return { show, draw, reset, skip };
}
