(() => {
  const C = (globalThis.CASINO ??= {});

  // Pure analytic two-bone IK (shoulder→elbow→hand). Plain [x,y,z] arrays,
  // no THREE — node-tested. The THREE side (engine/character.js) converts the
  // returned positions into bone quaternions.
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = len(a); return l < 1e-9 ? [0, 0, 0] : mul(a, 1 / l); };

  // A card is pitched across a horizontal table. A radial clamp raises a
  // distant target toward the shoulder, turning a deal into a chest-height
  // gesture. Keep its height and shorten only the horizontal reach instead.
  function clampTableReach(shoulder, target, reach) {
    const delta = sub(target, shoulder);
    if (len(delta) <= reach) return [...target];
    const dy = Math.max(-reach * 0.90, Math.min(reach * 0.90, delta[1]));
    const horizontal = Math.hypot(delta[0], delta[2]);
    const radius = Math.sqrt(Math.max(0, reach * reach - dy * dy));
    const scale = horizontal > 1e-9 ? Math.min(1, radius / horizontal) : 0;
    return [shoulder[0] + delta[0] * scale, shoulder[1] + dy, shoulder[2] + delta[2] * scale];
  }

  function solveTwoBone({ shoulder, target, upperLen, foreLen, pole, minElbowY }) {
    const toT = sub(target, shoulder);
    let d = len(toT);
    const maxR = (upperLen + foreLen) * 0.9999;      // never fully lock straight
    const minR = Math.abs(upperLen - foreLen) + 1e-6;
    const clamped = d > maxR || d < minR;
    const dir = d < 1e-9 ? [1, 0, 0] : mul(toT, 1 / d);
    d = Math.min(Math.max(d, minR), maxR);
    const hand = add(shoulder, mul(dir, d));
    // law of cosines: distance from shoulder to elbow's projection on dir
    const a = (d * d + upperLen * upperLen - foreLen * foreLen) / (2 * d);
    const h = Math.sqrt(Math.max(0, upperLen * upperLen - a * a));
    // bend direction = pole component perpendicular to dir (with fallbacks)
    let bend = sub(pole, mul(dir, dot(pole, dir)));
    if (len(bend) < 1e-6) bend = cross(dir, [0, 1, 0]);
    if (len(bend) < 1e-6) bend = cross(dir, [1, 0, 0]);
    bend = norm(bend);
    // A tucked elbow can meet the rail before the hand reaches the felt.
    // Rotate only as far round the elbow circle as clearance requires.
    // Its centre, radius and both bone lengths stay fixed.
    if (minElbowY !== undefined && shoulder[1] + a * dir[1] + h * bend[1] < minElbowY) {
      const up = norm(sub([0, 1, 0], mul(dir, dir[1])));
      const height = h * up[1];
      if (height > 1e-6) {
        const rise = Math.min(1, (minElbowY - shoulder[1] - a * dir[1]) / height);
        const lateral = norm(cross(dir, up));
        const outward = dot(lateral, bend) < 0 ? -1 : 1;
        bend = add(mul(up, rise), mul(lateral, outward * Math.sqrt(Math.max(0, 1 - rise * rise))));
      }
    }
    const elbow = add(add(shoulder, mul(dir, a)), mul(bend, h));
    return { elbow, hand, clamped };
  }

  // The wrist belongs to the work, so only the elbow is free: it can swing
  // round the line from shoulder to wrist. Of all those places take the one
  // nearest to where it already wants to be that keeps the sleeve clear.
  // `depth(point, radius)` says how far a point of the sleeve is inside a
  // table, a prop or the jacket. An elbow is never thrown above the shoulder,
  // nor tucked in front of the chest: `out` points to the arm's own side.
  const SLEEVE = [[0, 0.046], [0.25, 0.043], [0.5, 0.039], [0.75, 0.035], [0.92, 0.031]];
  function sleeveDepth(at, hand, depth) {
    let sum = 0;
    for (const [t, radius] of SLEEVE) {
      const d = depth([at[0] + (hand[0] - at[0]) * t, at[1] + (hand[1] - at[1]) * t, at[2] + (hand[2] - at[2]) * t], radius);
      if (d > 0) sum += d;
    }
    return sum;
  }
  function clearElbow({ shoulder, elbow, hand }, depth, out) {
    const buried = at => sleeveDepth(at, hand, depth);
    if (!buried(elbow)) return elbow;
    const axis = norm(sub(hand, shoulder)), arm = sub(elbow, shoulder), along = dot(arm, axis);
    const u = sub(arm, mul(axis, along)), w = cross(axis, u), centre = add(shoulder, mul(axis, along));
    const swing = angle => add(centre, add(mul(u, Math.cos(angle)), mul(w, Math.sin(angle))));
    const cost = angle => {
      const at = swing(angle);
      const tucked = out ? Math.max(0, -dot(sub(at, shoulder), out)) : 0;
      return 26 * buried(at) + 0.42 * angle * angle + 5 * Math.max(0, at[1] - shoulder[1] + 0.05) + 10 * tucked;
    };
    let best = 0, least = cost(0), step = 0.35;
    for (let k = 1; k <= 7; k++) for (const angle of [k * step, -k * step]) {
      const c = cost(angle);
      if (c < least) { least = c; best = angle; }
    }
    // Close in on the exact angle, so the elbow glides as the arm travels.
    while ((step /= 2) > 0.008) for (const angle of [best - step, best + step]) {
      const c = cost(angle);
      if (c < least) { least = c; best = angle; }
    }
    return swing(best);
  }

  function smooth(t) {
    const x = Math.min(1, Math.max(0, t));
    return x * x * (3 - 2 * x);
  }

  // Integrate a smooth velocity ramp at both ends. The integral at t=1
  // is exactly one, so the same distance can drive root travel and feet.
  function strideProgress(t, ramp = 0.18) {
    const end = Math.min(t, 1 - t);
    const x = end / ramp;
    const d = (end < ramp ? ramp * x ** 3 * (1 - x / 2) : end - ramp / 2) / (1 - ramp);
    return t <= 0.5 ? d : 1 - d;
  }

  // Travel along a chain of points, each { at, pos: { x, y, z }, stop }.
  // A hand passes through a point in the air without pausing on it. It
  // comes to rest where it touches something (`stop`), and an axis turns
  // round only at a point. The cubic is monotone between points, so it can
  // never dip below the cloth on the way to a card lying on it.
  // `value` reads one axis, and `speed` (per unit of t) is the velocity
  // carried in from whatever came before.
  function flow(points, t, axis, value = (p, k) => p.pos[k], speed = 0) {
    const last = points.length - 1;
    if (last < 1 || t <= points[0].at) return value(points[0], axis);
    if (t >= points[last].at) return value(points[last], axis);
    let i = 0;
    while (points[i + 1].at < t) i++;
    const secant = j => (value(points[j + 1], axis) - value(points[j], axis)) / (points[j + 1].at - points[j].at);
    const slope = j => {
      if (j === 0) return speed;
      if (points[j].velocity) return points[j].velocity[axis];
      if (j === last || points[j].stop) return 0;
      const before = secant(j - 1), after = secant(j);
      if (before * after <= 0) return 0;
      const h0 = points[j].at - points[j - 1].at, h1 = points[j + 1].at - points[j].at;
      const w0 = 2 * h1 + h0, w1 = h1 + 2 * h0;
      return (w0 + w1) / (w0 / before + w1 / after);
    };
    const span = points[i + 1].at - points[i].at, u = (t - points[i].at) / span;
    const a = value(points[i], axis), b = value(points[i + 1], axis), v = 1 - u;
    return a * v * v * (1 + 2 * u) + b * u * u * (3 - 2 * u) + span * u * v * (slope(i) * v - slope(i + 1) * u);
  }

  // MCP / PIP / DIP joint flexion in radians. The imported thumb is
  // already opposed at bind, so it needs extension to clear a flat card.
  // The procedural hand uses the same profiles relative to its own bind.
  const grips = {
    relaxed: [[.13,.17,.09], [.15,.21,.11], [.18,.24,.13], [.20,.28,.15], [-.36,.10,.09]],
    // A resting hand has a progressive curl from index to little finger.
    atRest: [[.18,.33,.15], [.23,.40,.20], [.26,.53,.26], [.34,.60,.30], [-.37,.16,.14]],
    open: [[.03,.03,.02], [.04,.04,.02], [.06,.08,.03], [.08,.09,.04], [-.52,.07,.05]],
    card: [[.025,.055,.02], [.03,.06,.025], [.065,.085,.04], [.085,.10,.05], [-.56,.09,.06]],
    press: [[.18,.19,.13], [.05,.25,.10], [.08,.38,.20], [.13,.50,.35], [-.62,.09,.04]],
    pinch: [[-.08,1.36,.95], [-.09,1.39,.93], [.08,.74,.86], [.20,.70,.72], [-.18,.12,.02]],
    chip: [[.32,.44,.21], [.14,.76,.35], [.26,.40,.19], [.30,.37,.18], [-.37,.235,.17]],
    // The thumb and first two pads form a tripod around a 52 mm chip.
    // Lift the other knuckles and curl their tips clear of adjacent bets.
    chipReady: [[.06,.18,.09], [.07,.19,.11], [.09,.28,.16], [.12,.36,.18], [-.52,.09,.09]],
    chipHold: [[.27,.47,.27], [.13,.75,.43], [.02,.81,.57], [.09,.90,.63], [-.39,.26,.20]],
    chipEdge: [[.29,.69,.32], [.20,.90,.43], [-.08,.91,.63], [.02,.91,.70], [-.41,.25,.19]],
    chipSort: [[.20,.62,.24], [.09,.84,.36], [-.04,.92,.64], [.07,.94,.64], [-.41,.28,.25]],
    chipPush: [[.26,.52,.26], [.14,.72,.42], [-.04,.78,.62], [.03,.88,.72], [-.52,.17,.14]],
    marker: [[.35,.87,.53], [.34,.90,.51], [.41,.72,.39], [.48,.61,.35], [-.18,.39,.35]],
    ball: [[.27,.65,.32], [.43,.90,.46], [.39,.79,.38], [.42,.70,.35], [-.14,.24,.22]],
    snap: [[.20,.36,.16], [.70,1.44,.85], [.48,.96,.48], [.50,.89,.42], [-.51,.10,.08]],
    rake: [[.73,1.35,.92], [.84,1.41,.98], [.83,1.42,.92], [.80,1.31,.88], [-.17,.47,.60]],
    service: [[.24,.45,.25], [.30,.50,.28], [.34,.58,.30], [.38,.62,.32], [-.18,.28,.17]],
  };

  // Yaw across the palm at the four knuckles, then at the three thumb
  // joints. Rolling the thumb in segments brings the pad round the rim.
  const fingerYaw = {
    atRest: [-.04, -.01, .015, .05, .12, .10, .09],
    chipReady: [-.06, -.02, .025, .07, .15, .09, .07],
    chipHold: [-.02, -.02, .025, .05, .22, .15, .11],
    chipEdge: [0, -.02, .035, .07, .21, .16, .13],
    chipSort: [-.02, -.04, .005, .04, .24, .17, .13],
    chipPush: [-.01, -.03, .025, .06, .09, .10, .10],
  };
  const bankGrips = {
    collectWager: 'chipHold', takeFromRack: 'chipHold', returnToRack: 'chipHold',
    sortStack: 'chipSort', pushPayout: 'chipPush',
  };
  // Lead with the knuckles and close the fingertips last. Both ends
  // stay exact even if a frame straddles chip contact or release.
  function fingerPressure(pressure, digit, joint, cut) {
    const lag = 0.10 + 0.08 * joint + 0.025 * digit;
    if (cut) pressure *= 1 - cut * (digit === 4 ? 0.32 : digit === 0 ? 0.19 : 0);
    return pressure * (1 - lag * (1 - pressure));
  }

  // While sorting, ease the thumb off each pile and close it again
  // before reaching the next one. The middle finger guides the stack.
  function chipCut(points, t, count) {
    if (!(count > 1)) return 0;
    const end = points.findIndex(p => p.event === 'release');
    const start = points[end - 1].at;
    const travel = smooth((t - start) / (points[end].at - start));
    return Math.sin(Math.PI * travel * (count - 1)) ** 2;
  }

  // Ease into a pinch just before contact and open after releasing.
  // A hand without an event (e.g. steadying a packet) keeps its grip.
  // A long reach may shape the fingers earlier (`ready`, in milliseconds).
  function gripWeight(points, t, duration, grip) {
    const close = points.find(p => p.event === 'grab' || p.event === 'contact');
    const release = points.find(p => p.event === 'release');
    // The marker is held across two hand paths and the walk between
    // them. Only the actual grab and release change the grip.
    if (grip === 'marker') return close ? smooth(1 + (t - close.at) * duration / 140)
      : smooth(1 + (release.at - t) * duration / 130);
    const start = close ? close.at : Math.min(0.2, 110 / duration);
    const finish = release ? release.at : points[points.length - 1].rest ? 0.84 : 1;
    return smooth(1 + (t - start) * duration / (close?.ready || 140)) * smooth(1 + (finish - t) * duration / 130);
  }

  // Fingers stop at what they touch. `points` are the knuckle, the two
  // joints beyond it and the tip, `axes` the hinges of the first three, and
  // `room` how far each hinge may still open (negative) and close. Every
  // surface is a plane through `at` with a `normal`, solid either below it
  // or, for a card (`sheet`), on whichever side the knuckle is not. `covers`
  // tells whether the surface extends to a point. Returns the extra turn of
  // each hinge that lays the finger on the surface instead of through it.
  const HINGE = [1, 0.75, 0.35];
  function fitDigit({ points, axes, room }, surfaces, radius) {
    const p = points.map(v => [...v]), a = axes.map(v => [...v]), turn = [0, 0, 0];
    const rotate = (v, k, angle) => {
      const c = Math.cos(angle), s = Math.sin(angle);
      return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
    };
    for (let pass = 0; pass < 7; pass++) {
      let depth = 0.0004, worst = -1, normal = null;
      for (const surface of surfaces) {
        const { at, normal: n, sheet } = surface, covers = v => surface.covers(v);
        const height = p.map(v => dot(sub(v, at), n));
        const side = sheet && height[0] < 0 ? -1 : 1;
        let through = !sheet;
        for (let i = 1; i < 4; i++) {
          const h = side * height[i], before = side * height[i - 1];
          if (sheet && !through && h < 0 && before >= 0) {
            through = covers(add(p[i - 1], mul(sub(p[i], p[i - 1]), before / (before - h))));
          }
          if (radius - h > depth && (sheet ? through || (h >= 0 && covers(p[i])) : covers(p[i]))) {
            depth = radius - h; worst = i; normal = mul(n, side);
          }
        }
      }
      if (worst < 0) break;
      // Share the correction by how much each hinge moves that point.
      const lift = [0, 1, 2].map(j => (j < worst ? dot(cross(a[j], sub(p[worst], p[j])), normal) : 0));
      const total = lift.reduce((sum, g, j) => sum + HINGE[j] * g * g, 0);
      if (total < 1e-7) break;
      let moved = 0;
      for (let j = 0; j < worst; j++) {
        const wanted = turn[j] + Math.max(-0.4, Math.min(0.4, depth * HINGE[j] * lift[j] / total));
        const next = Math.max(room[j][0], Math.min(room[j][1], wanted)), step = next - turn[j];
        turn[j] = next;
        if (!step) continue;
        moved += Math.abs(step);
        for (let i = j + 1; i < 4; i++) p[i] = add(p[j], rotate(sub(p[i], p[j]), a[j], step));
        for (let i = j + 1; i < 3; i++) a[i] = rotate(a[i], a[j], step);
      }
      if (moved < 1e-4) break;
    }
    return turn;
  }

  // A pack of cards is a box, { at, axes, half }. A hand lies against the
  // face its palm or knuckle is on, and comes out of the box by that face.
  const boxPoint = ({ at, axes }, p) => axes.map(axis => dot(sub(p, at), axis));
  // Never the underside, where there is no room for a hand. Two hands with
  // a pack between them have only its top and the side they hold, `aside`.
  function openFace({ axes }, { k, sign }, aside) {
    const up = sign * axes[k][1];
    return up > -0.6 && (!aside || up > 0.6 || sign * dot(axes[k], aside) > 0.5);
  }
  function boxFace(box, p, aside) {
    const q = boxPoint(box, p);
    let best = null, most = -Infinity;
    for (let k = 0; k < 3; k++) {
      const face = { k, sign: q[k] < 0 ? -1 : 1 };
      if (aside && !openFace(box, face, aside)) face.sign *= -1;
      const beyond = face.sign * q[k] - box.half[k];
      if (beyond > most && openFace(box, face, aside)) { best = face; most = beyond; }
    }
    return best;
  }
  function insideFace(box, { k, sign }, p) {
    const q = boxPoint(box, p);
    for (let j = 0; j < 3; j++) if (Math.abs(q[j]) >= box.half[j]) return 0;
    return box.half[k] - sign * q[k];
  }
  function boxSurface(box, { k, sign }, margin) {
    const normal = mul(box.axes[k], sign);
    return { at: add(box.at, mul(normal, box.half[k])), normal, covers(p) {
      const q = boxPoint(box, p);
      return q.every((v, j) => (j === k ? sign * v > -box.half[k] : Math.abs(v) < box.half[j] + margin * 0.5));
    } };
  }

  C.ik = { boxFace, openFace, insideFace, boxSurface, fitDigit, solveTwoBone, clearElbow, sleeveDepth, clampTableReach, smooth, strideProgress, flow, grips, gripWeight,
    fingerYaw, bankGrips, fingerPressure, chipCut };
})();
