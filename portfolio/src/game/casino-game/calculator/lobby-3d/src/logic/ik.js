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
  function gripWeight(points, t, duration, grip) {
    const close = points.find(p => p.event === 'grab' || p.event === 'contact');
    const release = points.find(p => p.event === 'release');
    // The marker is held across two hand paths and the walk between
    // them. Only the actual grab and release change the grip.
    if (grip === 'marker') return close ? smooth(1 + (t - close.at) * duration / 140)
      : smooth(1 + (release.at - t) * duration / 130);
    const start = close ? close.at : Math.min(0.2, 110 / duration);
    const finish = release ? release.at : points[points.length - 1].rest ? 0.84 : 1;
    return smooth(1 + (t - start) * duration / 140) * smooth(1 + (finish - t) * duration / 130);
  }

  C.ik = { solveTwoBone, clampTableReach, smooth, strideProgress, grips, gripWeight,
    fingerYaw, bankGrips, fingerPressure, chipCut };
})();
