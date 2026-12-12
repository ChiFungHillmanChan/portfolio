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

  function solveTwoBone({ shoulder, target, upperLen, foreLen, pole }) {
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
    open: [[.03,.03,.02], [.04,.04,.02], [.06,.08,.03], [.08,.09,.04], [-.52,.07,.05]],
    card: [[.025,.055,.02], [.03,.06,.025], [.065,.085,.04], [.085,.10,.05], [-.56,.09,.06]],
    press: [[.18,.19,.13], [.05,.25,.10], [.08,.38,.20], [.13,.50,.35], [-.62,.09,.04]],
    pinch: [[-.08,1.36,.95], [-.09,1.39,.93], [.08,.74,.86], [.20,.70,.72], [-.18,.12,.02]],
    chip: [[.32,.44,.21], [.14,.76,.35], [.26,.40,.19], [.30,.37,.18], [-.37,.235,.17]],
    // Curl the two working fingers around the exposed face of a rack roll.
    chipEdge: [[.31,.65,.28], [.21,.86,.39], [.26,.40,.19], [.30,.37,.18], [-.38,.22,.16]],
    marker: [[.35,.87,.53], [.34,.90,.51], [.41,.72,.39], [.48,.61,.35], [-.18,.39,.35]],
    ball: [[.27,.65,.32], [.43,.90,.46], [.39,.79,.38], [.42,.70,.35], [-.14,.24,.22]],
    snap: [[.20,.36,.16], [.70,1.44,.85], [.48,.96,.48], [.50,.89,.42], [-.51,.10,.08]],
    rake: [[.73,1.35,.92], [.84,1.41,.98], [.83,1.42,.92], [.80,1.31,.88], [-.17,.47,.60]],
    service: [[.24,.45,.25], [.30,.50,.28], [.34,.58,.30], [.38,.62,.32], [-.18,.28,.17]],
  };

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

  C.ik = { solveTwoBone, clampTableReach, smooth, strideProgress, grips, gripWeight };
})();
