(() => {
  const C = (globalThis.CASINO ??= {});

  // Pure IK hand-path data for engine/character.js. No THREE/DOM — node-
  // tested. See tests/hand-paths.test.mjs and the plan doc for the data
  // model. Positions are WORLD-space refs resolved at play() time, exactly
  // like gestures.js aim refs; offsets/arcs are meters.
  // 'front' is a point on the felt directly in front of the dealer, for
  // gestures made to the room. The rig supplies it when the caller does not.
  const REFS = ['shoe', 'target', 'rack', 'rim', 'front', 'over', 'up'];
  const EVENTS = ['grab', 'contact', 'release'];
  const EASINGS = ['inOutCubic', 'outCubic', 'outQuart', 'outBack', 'accelerate'];

  const twoHands = waypoints => ({ L: waypoints(1), R: waypoints(-1) });
  // Approach the knob from above, pause on contact and come straight
  // back up. Both trips use the same path, including at the rack.
  const markerReach = z => Math.max(0, Math.min(1, (z - 0.40) / 0.72)) ** 1.45;
  // A marker has to reach the exact cell. Hinge at the waist and turn side
  // on, so the left shoulder leads, as the target gets farther.
  const markerLean = ({ z }) => {
    const reach = markerReach(z);
    // The far row takes a dealer up onto the toes.
    return { yaw: -0.80 * reach, fwd: 0.24 + 0.66 * reach, side: -0.09 * reach, rise: 0.06 * C.ik.smooth((reach - 0.45) / 0.5) };
  };
  const markerPath = (ref, event) => ({
    dur: 840, continuous: true, grip: 'marker', anchor: 'palm', markerReach, posture: markerLean, hands: { L: [
      { at: 0.32, ref, offset: [0, 0.08, 0], arc: 0.045 },
      { at: 0.46, ref, event },
      { at: 0.54, ref },
      { at: 0.68, ref, offset: [0, 0.08, 0] },
      { at: 1, rest: true, arc: 0.045 },
    ] },
  });
  // The pickup is always in the dealer's right hand. Carry the ball
  // straight out to the race, settle against it, then roll the last
  // 9 cm tangentially while the middle finger loads against the thumb.
  const launchAngle = 0.35, bandRadius = 0.501;
  const raceOffset = (direction, radians, height) => {
    const r = C.roulettePhysics.GEOMETRY.trackRadius;
    return [direction * r * (Math.sin(launchAngle + radians) - Math.sin(launchAngle)), height,
      r * (Math.cos(launchAngle) - Math.cos(launchAngle + radians))];
  };
  // Both hands move on circles, in opposite directions. Evaluate the
  // short arc between the two resolved contacts in the table's XZ plane.
  // Its angular easing matches the integrated torque in wheelDrive.
  function wheelArc(pos, a, b, u, radius) {
    const dx = b.x - a.x, dz = b.z - a.z;
    const half = Math.asin(Math.min(1, Math.hypot(dx, dz) / (2 * Math.abs(radius)))) * Math.sign(radius);
    if (Math.abs(half) < 1e-6) return;
    const angle = (2 * u - 1) * half;
    const along = 0.5 + Math.sin(angle) / (2 * Math.sin(half));
    const out = (Math.cos(angle) - Math.cos(half)) / (2 * Math.sin(half));
    pos.x = a.x + along * dx + out * dz;
    pos.z = a.z + along * dz - out * dx;
  }
  // Let the digits pass one another once the ball is free. Keep the
  // shoulder steady through that short impulse and look back at the bets.
  function wheelPose(t) {
    const ramp = (a, b) => C.ik.smooth((t - a) / (b - a));
    return {
      snap: ramp(0.777, 0.799) * (1 - ramp(0.807, 0.866)),
      drive: ramp(0.22, 0.46) * (1 - ramp(0.63, 0.81)),
      layout: ramp(0.52, 0.72),
    };
  }
  const wheelLaunch = direction => ({
    dur: 2250, continuous: true, grip: 'ball', anchor: 'palm', wheel: direction, hands: {
      R: [
        { at: 0.16, ref: 'shoe', offset: [-0.012, 0.128, -0.050], arc: 0.033 },
        { at: 0.29, ref: 'shoe', event: 'grab' },
        { at: 0.32, ref: 'shoe' },
        { at: 0.45, ref: 'shoe', offset: [-0.033, 0.150, -0.044] },
        { at: 0.70, ref: 'rim', get offset() { return raceOffset(direction, -0.14, 0); }, arc: 0.061 },
        { at: 0.77, ref: 'rim', ease: 'accelerate', event: 'release',
          get radius() { return direction * C.roulettePhysics.GEOMETRY.trackRadius; } },
        { at: 0.83, ref: 'rim', get offset() { return raceOffset(direction, 0.040, 0.046); }, ease: 'outCubic' },
        { at: 1, rest: true, arc: 0.058 },
      ],
      L: [
        { at: 0.30, ref: 'target', offset: [0.091, 0.155, -0.030] },
        { at: 0.48, ref: 'target', event: 'contact', ready: 420 },
        { at: 0.61, ref: 'rack', ease: 'accelerate', radius: -direction * bandRadius },
        { at: 0.67, ref: 'rack', offset: [-direction * 0.050, 0.055, -direction * 0.024], ease: 'outCubic' },
        { at: 0.83, ref: 'target', offset: [0.115, 0.160, -0.032], arc: 0.035 },
        { at: 1, rest: true },
      ],
    },
  });
  // One clock drives the skin, the card and the grip anchors. The left
  // index draws the back through the port. Only once clear can the thumb
  // hook underneath. The right hand starts palm-up and rolls face-up stock
  // onto the cloth. Both hands touch the same plane during the hand-off.
  const deal = { grab: 0.17, clear: 0.31, meet: 0.50, release: 0.84, tilt: 0.60,
    edge: 0.054, inset: 0.089, outlet: 0.016, drop: 0.031 };
  // The index descends to the lip in the first few centimetres of
  // travel. The remainder of the draw tracks the stock horizontally.
  function drawDrop(t) {
    const u = C.ik.smooth((t - deal.grab) / (deal.clear - deal.grab));
    return deal.drop * (Math.min(1, 6.7 * u) - u);
  }
  // Wind up and follow through. Unit slope at release matches the
  // initial velocity of the card slide, falling to zero at either end.
  function flick(t, blackjack) {
    const d = t - deal.release;
    if (blackjack) {
      // A light lead-in and a longer follow-through keep the pitching
      // hand from jerking back before the card leaves the fingers.
      const span = d < 0 ? 0.036 : 0.086;
      return 0.58 * d * Math.max(0, 1 - Math.abs(d) / span) ** 2;
    }
    return d * Math.max(0, 1 - Math.abs(d) / 0.068) ** 2;
  }
  // The hand leaves the card at `share` of the card's own speed, runs on
  // for `run` of the gesture while it brakes, then comes back.
  const followThrough = { blackjack: { share: 0.42, run: 0.055 }, baccarat: { share: 0.55, run: 0.032 } };
  function throwAt(route, velocity, { at: release, share, run }) {
    const i = route.findIndex(p => p.at === release), from = route[i].pos;
    const speed = velocity.clone().multiplyScalar(share);
    route[i] = { at: release, pos: from, velocity: speed };
    route.splice(i + 1, 0, { at: release + run, pos: from.clone().addScaledVector(speed, run / 2), stop: true });
    return route;
  }
  // A hand that starts from its rest rather than beside the work needs
  // longer to get there. Extra milliseconds before the first touch, which
  // comes `lead` of the way through the path.
  function reachLead({ lead }, distance, dur) {
    return lead ? Math.max(0, Math.min(420, distance / 1.15 * 1000 - lead * dur)) : 0;
  }
  // Coming back is slower than throwing. From the release on, the clock of
  // a quick deal runs down gently: `LAST` of its length for the last 0.16.
  const LAST = 0.30;
  function dealClock(u) {
    const s = u - deal.release;
    if (s <= 0) return u;
    if (s >= LAST) return 1;
    return Math.min(1, deal.release + s - (LAST - 1 + deal.release) * (s / LAST) ** 2);
  }
  function cardPose(side, t, blackjack) {
    const ramp = (a, b) => C.ik.smooth((t - a) / (b - a));
    if (side === 'L') {
      const lift = ramp(deal.clear, 0.395);
      const press = ramp(0.025, deal.grab);
      return {
        press: press * (1 - ramp(0.46, 0.52)), pinch: lift * (1 - ramp(0.545, 0.62)),
        weight: press * (1 - ramp(0.57, 0.84)),
        pitch: 0.56 * press * (1 - lift),
        roll: 0.45 * press * (1 - ramp(deal.grab, 0.25))
          - deal.tilt * ramp(0.395, 0.49) * (1 - ramp(0.54, 0.75)),
      };
    }
    return {
      press: 0, pinch: ramp(0.405, deal.meet) * (1 - ramp(deal.release + 0.03, 0.925)),
      // The fingers open at once, but the hand stays where it threw from
      // and settles to its open shape on the way back.
      reach: ramp(0.405, deal.meet) * (1 - ramp(deal.release + 0.05, 1)),
      weight: ramp(0.12, 0.40) * (1 - ramp(deal.release, 1)), pitch: 0,
      roll: (Math.PI - deal.tilt) * ramp(0.14, 0.44) * (1 - (blackjack ? ramp(0.53, 0.81) : ramp(0.555, 0.775))),
    };
  }
  // The right thumb slips under the rear corner of the squared cards, the
  // index lies on top. The forearm turns out on the way to the tray and the
  // packet tips in over its far edge, so its faces end up underneath.
  const discard = { squeeze: 0.105, tip: 0.136, grab: 0.177, release: 0.637, clear: 0.672, landed: 0.73, edge: 0.054, inset: 0.089, turn: 2.2 };
  const discardTurn = t => discard.turn * C.ik.smooth((t - 0.25) / (discard.release - 0.25));
  function discardPose(side, t) {
    const ramp = (a, b) => C.ik.smooth((t - a) / (b - a));
    const ready = ramp(0, 0.135);
    return {
      press: 0, pinch: ramp(0.072, 0.158) * (1 - ramp(discard.clear - 0.01, 0.76)),
      reach: ramp(0.015, 0.143) * (1 - ramp(discard.clear, 0.92)),
      // Reach down to the packet with the fingers. The wrist stays
      // above the rack as the thumb slides underneath the lifted edge.
      weight: ready * (1 - ramp(0.70, 0.95)), pitch: 0.40 * ready * (1 - ramp(0.21, 0.33)),
      // The hand stays in line with the forearm all the way across.
      yaw: 0.55 * ready * (1 - ramp(0.24, 0.42)) - 0.55 * ramp(0.32, 0.56),
      roll: discardTurn(t) * (1 - ramp(discard.clear, 0.92)),
    };
  }
  // Both arms out along the row, with the shoulders square to it.
  function rowLean(point, side) {
    const pose = sweepLean(point, side);
    return { ...pose, yaw: 0.12, fwd: pose.fwd + 0.04 * C.ik.smooth((point.z - 0.36) / 0.3) };
  }
  function discardLean(point, side) {
    // The tray is beside the dealer, so the chest turns to face it.
    const pose = sweepLean(point, side), sign = side === 'L' ? -1 : 1;
    pose.yaw -= sign * 0.30 * Math.max(0, -sign * point.x / 0.78) * (1 - C.ik.smooth((point.z - 0.15) / 0.25));
    pose.fwd -= 0.06 * C.ik.smooth((point.z - 0.36) / 0.74);
    pose.fwd += 0.052 * C.ik.smooth((1.030 - point.y) / 0.16);
    return pose;
  }
  const cardSweep = { continuous: true, feltLean: sweepLean, grip: 'press', anchor: 'palm', sweep: true };
  // The two halves of a pair, each slid between two moments.
  const parted = { first: 0.234, lift: 0.378, second: 0.523, done: 0.676 };
  // Loose cards move with the hand between these two moments.
  const gathered = { contact: 0.46, release: 0.86 };
  const finishSweep = [
    { at: 0.01, ref: 'shoe', event: 'grab' },
    { at: 0.50, ref: 'target', event: 'contact' },
    { at: 0.85, ref: 'rack', offset: [-0.047, 0, 0], event: 'release' },
    { at: 1, ref: 'rack', offset: [-0.081, 0.086, -0.032] },
  ];
  // The thumb opposes curled fingers around the outside of a packet.
  // As the inside corners lift, both wrists bank inward, then relax one
  // after the other through the staggered release.
  function packetPose(side, t, pressure, riffle) {
    const sign = side === 'L' ? 1 : -1;
    const flex = riffle ? C.ik.smooth((t - 0.32) / 0.12)
      * (1 - C.ik.smooth((t - 0.44 - sign * 0.012) / 0.25)) : 0;
    return {
      press: 0, pinch: pressure * (0.48 + 0.16 * flex), weight: pressure * 0.85,
      // The packets land with the wrists still high, clear of the rack.
      pitch: 0.22 + 0.07 * flex + (riffle ? 0.17 * C.ik.smooth((t - 0.14) / 0.12) * (1 - C.ik.smooth((t - 0.35) / 0.12)) : 0),
      roll: -sign * pressure * (0.39 + 0.32 * flex),
    };
  }
  // Out to the shoe and the tray, each hand turns outward with its forearm.
  // The right wrist stays high, over the side of the tray.
  function unloadPose(side, t, pressure) {
    const pose = packetPose(side, t, pressure);
    const turn = C.ik.smooth(t / 0.16) * (1 - C.ik.smooth((t - 0.52) / 0.30));
    return { ...pose, pitch: pose.pitch + (side === 'R' ? 0.2 * turn : 0), yaw: (side === 'R' ? -0.45 : 0.6) * turn };
  }
  // Two hands on a pack lying down: the fingers along its long sides, the
  // thumbs above. The thicker it is, the further the palms turn in. Heights
  // are above the felt. The hands stay clear of whatever the pack lies on.
  const inward = (side, angle) => (side === 'L' ? -angle : angle);
  function clasp(side, { x, from, to, depth, felt = 0, half = C.layouts.CARD_W / 2 }) {
    const thick = to - from, full = C.ik.smooth((thick - 0.02) / 0.06);
    const middle = thick > 0.09 ? to - 0.045 : (from + to) / 2;
    // The heels of the hands stand off, as the forearms come in from outside.
    // Further out the arms have opened and the hands lie flat along it.
    const turn = (0.18 + 0.12 * full) * Math.max(0, 1 - Math.abs(x) / 0.25);
    return {
      at: [x - inward(side, half + 0.009 + 0.087 * turn), felt + Math.max(from + 0.030 + 0.024 * full, middle), depth - 0.03],
      roll: inward(side, 0.5 + 0.9 * full), pitch: 0.34 - 0.14 * full, yaw: inward(side, turn),
    };
  }
  // A palm laid over the outer half of a packet, which may be tilted.
  function cover(side, { x, from, to, depth, tilt = 0, felt = 0, out = 0.045 }) {
    const up = (to - from) / 2 + 0.014;
    return {
      at: [x - inward(side, out * Math.cos(tilt) + up * Math.sin(tilt)),
        felt + (from + to) / 2 - out * Math.sin(tilt) + up * Math.cos(tilt), depth - 0.03],
      roll: inward(side, 0.14 + tilt), pitch: 0.34, yaw: 0, over: true,
    };
  }
  const claspTo = (a, b, k) => ({ over: (k < 0.5 ? a : b).over, at: a.at.map((v, i) => v + (b.at[i] - v) * k),
    ...Object.fromEntries(['roll', 'pitch', 'yaw'].map(key => [key, a[key] + (b[key] - a[key]) * k])) });
  // The hands close on a pack from outside and leave it to the outside.
  // `come` and `go` are that way out, up and towards the players, `aside`
  // the way out along the table. Into a shoe there is only the way from above.
  const OUTSIDE = [0.045, 0.01, 0], ABOVE = [0, 0.07, 0.20];
  function grip(pose, t, { grab, free, come = OUTSIDE, go = OUTSIDE, home }, aside) {
    const wide = 1 - C.ik.smooth((t / grab - 0.45) / 0.55), away = C.ik.smooth((t - free) / (1 - free));
    const [out, up, on] = come.map((v, i) => v * wide + go[i] * away);
    return {
      ...pose, at: [pose.at[0] + out * aside[0], pose.at[1] + up, pose.at[2] + out * aside[1] + on],
      // Fingers of a palm laid over a pack have only its top to rest on.
      aside: pose.over ? [0, 0, 0] : [aside[0], 0, aside[1]],
      weight: C.ik.smooth(t / (0.85 * grab)) * (home ? 1 - away : 1),
    };
  }
  const unloadLean = () => ({ yaw: 0.10, fwd: 0.10, side: 0, shift: 0 });
  function cardDeal(dur, blackjack = false) {
    const x = deal.edge * Math.cos(deal.tilt), y = deal.edge * Math.sin(deal.tilt);
    return { dur, deal: true, blackjack, lead: blackjack && deal.grab,
      toss: { side: 'R', at: deal.release, ...followThrough[blackjack ? 'blackjack' : 'baccarat'] }, continuous: true, grip: 'card', anchor: 'palm', hands: {
      L: [
        ...(blackjack ? [] : [{ at: 0.095, ref: 'shoe', offset: [-0.012, 0.095, -0.015] }]),
        { at: deal.grab, ref: 'shoe', event: 'grab', arc: blackjack ? 0.034 : 0 },
        { at: deal.clear, ref: 'shoe', offset: [-0.209, -deal.drop, 0.074] },
        { at: 0.395, ref: 'shoe', offset: [-0.335, 0.112, 0.062] },
        { at: 0.49, ref: 'rack', offset: [x, -y, 0] },
        { at: 0.51, ref: 'rack', offset: [x, -y, 0] },
        { at: 0.565, ref: 'rack', offset: [0.111, -0.042, 0.012] },
        { at: 0.91, ref: 'shoe', offset: [-0.012, 0.095, -0.015], arc: 0.062 },
        { at: 1, ref: 'shoe', offset: [-0.012, 0.095, -0.015] },
      ],
      R: [
        { at: 0.36, ref: 'rack', offset: [-0.159, 0.03, -0.075] },
        { at: deal.meet, ref: 'rack', offset: [-x, y, 0], event: 'contact' },
        // Raise the outer corner for the turn, then lead the pitch with
        // the wrist. Blackjack has a deeper row of cards to clear.
        { at: 0.64, ref: 'rack', offset: blackjack ? [-0.114, 0.082, 0.052] : [-0.08, 0.092, 0.030] },
        { at: deal.release, ref: 'target', event: 'release' },
        // Keep the pitching hand near the next transfer. A separate
        // rest stroke returns both hands after the last card.
        blackjack ? { at: 1, ref: 'rack', offset: [-0.124, 0.042, 0.048], arc: 0.02 } : { at: 1, rest: true },
      ],
    } };
  }
  // Reach from the waist toward the occupied position. Bring the working
  // shoulder forward instead of twisting both wrists across the body.
  function feltLean({ x, z }, side) {
    const depth = Math.hypot(x, z);
    const extend = C.ik.smooth((depth - 0.36) / 0.68);
    const angle = Math.atan2(x, Math.max(0.20, z));
    return {
      yaw: 0.20 + (side === 'L' ? -1 : 1) * 0.47 * extend,
      // Only as far as anybody would bend for it. A shorter dealer goes
      // on from here by the rest of the way (see reachOut).
      fwd: (0.20 + 0.22 * extend) * Math.cos(angle * 0.7),
      // A back bends only a little to the side. The rest of the way comes
      // from putting the weight on the leg nearest the seat.
      side: (0.055 + 0.11 * extend) * Math.sin(angle),
      shift: (0.03 + 0.15 * extend) * Math.sin(angle),
    };
  }
  // The closer service strip needs less waist flexion than the card arc.
  function bankLean(point, side) {
    const reach = C.ik.smooth((point.z - 0.30) / 0.44), sign = side === 'L' ? -1 : 1;
    // Working past the middle of the body, the shoulder comes round too.
    const across = reach * C.ik.smooth((sign * point.x + 0.08) / 0.24);
    return {
      yaw: 0.18 + sign * (0.15 * reach + 0.35 * across),
      fwd: 0.30 + 0.19 * reach + 0.04 * across, side: point.x * 0.14,
      shift: point.x * 0.16, forward: 0.070 + 0.07 * reach,
    };
  }
  // Shift weight first, then extend the arm. A sideways reach comes
  // from the hips, with only a small drop of the working shoulder.
  function sweepLean(point, side) {
    const reach = C.ik.smooth((point.z - 0.36) / 0.74), sign = side === 'L' ? -1 : 1;
    const lateral = Math.max(-1.2, Math.min(1.2, point.x / 0.78));
    // Out to its own side, the working shoulder opens.
    const open = Math.max(0, -sign * lateral);
    return {
      yaw: 0.18 + sign * (0.10 + 0.28 * reach + 0.20 * open),
      fwd: 0.27 + 0.54 * reach - 0.075 * lateral * lateral,
      side: lateral * 0.095,
      shift: lateral * 0.175,
      forward: 0.067 + 0.085 * reach,
    };
  }
  // Both hands bring the pack round, so the chest turns to face it, the
  // weight goes over to that foot and the dealer takes a small step back.
  function packLean({ x, z }) {
    const across = Math.max(-1, Math.min(1, x / 0.45)), out = C.ik.smooth((z - 0.20) / 0.30);
    return { yaw: 0.19 * out + 0.60 * across, fwd: 0.30 * out, side: 0.09 * across,
      shift: 0.17 * across + 0.5 * Math.sign(x) * Math.max(0, Math.abs(x) - 0.62), forward: 0.05 * out - 0.08 * Math.abs(across) };
  }
  // Step across to the outer spots. The two central spots call for
  // a deeper forward bend and a turn of the working shoulder instead.
  function wagerLean({ x, z }, side) {
    if (z < 0.85 && Math.abs(x) < 0.35) return bankLean({ x, z }, side);
    const reach = C.ik.smooth((z - 0.77) / 0.62);
    return {
      yaw: 0.18 + (side === 'L' ? -1 : 1) * (0.17 + 0.29 * reach),
      fwd: 0.43 + 0.43 * reach,
      side: Math.max(-0.10, Math.min(0.10, x * 0.18)),
    };
  }
  // Rest the thumb on the rim and curl the index over the face. Level the palm
  // over the counting area only after the chips have cleared the rails.
  const rackPose = (start, held, lift, end) => (side, t) => {
    const weight = C.ik.smooth((t - start) / (held - start)) * C.ik.smooth((end - t) / (end - lift));
    return { weight, yaw: side === 'R' ? 0.55 : -0.55, pitch: 0.52, roll: 0 };
  };
  // Lift over adjacent piles. Between pickups the hand stays near
  // the bank, and comes back to rest only at the end of the batch.
  function returnChip(last) {
    const at = last ? 0.73 : 0.86;
    return { dur: last ? 1040 : 850, continuous: true, grip: 'chip', anchor: 'palm', hands: { L: [
      { at: at * 0.23, ref: 'rack', offset: [0, 0.075, 0] },
      { at: at * 0.36, ref: 'rack', event: 'grab' },
      { at: at * 0.42, ref: 'rack' },
      { at: at * 0.57, ref: 'rack', offset: [0, 0.123, 0] },
      { at: at * 0.85, ref: 'target', offset: [0, 0.093, 0], arc: 0.025 },
      { at, ref: 'target', event: 'release' },
      { at: last ? 0.84 : 1, ref: 'target', offset: [0, 0.095, 0] },
      ...(last ? [{ at: 1, rest: true }] : []),
    ] } };
  }
  // ---- procedure gestures ---------------------------------------------
  // What a dealer signals with empty hands, for the players and for the
  // cameras above the table. Each returns the turn of the hand at time t:
  // `roll` turns the palm about the fingers (0 is palm down), `yaw` and
  // `pitch` aim the fingers, and `weight` says how far that aim replaces
  // the line of the forearm. A dealer's hands turn thumbs outward, so the
  // roll is mirrored between the two.
  const ramp = (t, from, span) => { const u = Math.max(0, Math.min(1, (t - from) / span)); return u * u * (3 - 2 * u); };
  // Clearing the hands: brush the flat palms along each other, turn both
  // palms up and apart, hold, turn them down again.
  function clearHandsPose(side, t) {
    const sign = side === 'L' ? 1 : -1;
    const meet = ramp(t, 0.03, 0.15), show = ramp(t, 0.32, 0.18), away = ramp(t, 0.70, 0.14);
    return {
      weight: ramp(t, 0, 0.14) * (1 - ramp(t, 0.86, 0.14)),
      roll: -sign * (1.72 * meet + 0.98 * show) * (1 - away),
      yaw: sign * (0.14 * show * (1 - away) - 0.08 * meet * (1 - show)),
      pitch: -0.10 * show * (1 - away),
      press: 0, pinch: 0, twistShare: 0.55,
    };
  }
  // A signal is made standing up. The shoulders turn a little after the
  // hand and the back stays straight: bending over the layout is how a
  // dealer reaches for something, and it would hide the face.
  const signalPosture = ({ x, z }) => ({
    yaw: Math.max(-0.13, Math.min(0.13, Math.atan2(x, Math.abs(z) + 0.10) * 0.24)),
    fwd: 0.045,
    side: Math.max(-0.04, Math.min(0.04, x * 0.10)),
  });

  // "No more bets": one flat hand passed across the layout, palm down,
  // the fingers leading the sweep.
  function noMoreBetsPose(side, t) {
    const sign = side === 'L' ? 1 : -1;
    return {
      weight: 0.75 * ramp(t, 0.02, 0.2) * (1 - ramp(t, 0.80, 0.2)),
      roll: 0,
      yaw: sign * (0.34 * ramp(t, 0.26, 0.38) - 0.17),
      pitch: -0.06,
      press: 0, pinch: 0, twistShare: 1,
    };
  }

  const PATHS = {
    clearHands: { dur: 2300, continuous: true, grip: 'card', anchor: 'palm', gesture: clearHandsPose, posture: signalPosture, hands: twoHands(sign => [
      { at: 0.19, ref: 'front', offset: [sign * 0.018, 0.150, 0.07 + sign * 0.016], arc: 0.03 },
      { at: 0.31, ref: 'front', offset: [sign * 0.018, 0.150, 0.07 - sign * 0.036] },
      { at: 0.52, ref: 'front', offset: [sign * 0.150, 0.170, 0.06], arc: 0.015 },
      { at: 0.70, ref: 'front', offset: [sign * 0.150, 0.170, 0.06] },
      { at: 0.85, ref: 'front', offset: [sign * 0.140, 0.140, 0.05] },
      { at: 1, rest: true, arc: 0.03 },
    ]) },
    noMoreBets: { dur: 1600, continuous: true, anchor: 'palm', gesture: noMoreBetsPose, posture: signalPosture, hands: { R: [
      { at: 0.26, ref: 'front', offset: [0.13, 0.170, 0.03], arc: 0.04 },
      { at: 0.64, ref: 'front', offset: [-0.27, 0.150, 0.06], arc: 0.012 },
      { at: 0.74, ref: 'front', offset: [-0.30, 0.165, 0.04] },
      { at: 1, rest: true, arc: 0.04 },
    ] } },
    baccaratDeal: cardDeal(2000),
    baccaratRest: { dur: 650, continuous: true, anchor: 'palm', hands: {
      L: [{ at: 1, rest: true }], R: [{ at: 1, rest: true }],
    } },
    baccaratCollect: { dur: 1400, continuous: true, grip: 'card', anchor: 'palm', hands: { R: [
      { at: 0.16, ref: 'shoe', offset: [0, 0.055, -0.02] },
      { at: 0.30, ref: 'shoe', event: 'grab' },
      { at: 0.68, ref: 'target', event: 'release' },
      { at: 1, rest: true },
    ] } },
    // draw from the shoe, PITCH toward the seat, hover back over the shoe —
    // deliberately NO rest key: consecutive deals chain into one continuous
    // pitching rhythm (washCards' chaining idiom), and between rounds the
    // hand waits by the shoe. dur matches the 420ms card flight so a full
    // multi-card deal reads as one motion. The hand target itself never
    // reaches a distant seat — character.js clamps every waypoint to a
    // comfortable fraction of the arm's reach and the card flies the rest
    // of the way from the release event. sweep/pay/armsRest end the chain.
    // mirrorBySide: engine swaps this to the LEFT arm when the shoe ref
    // sits on the dealer's left (group-local +x) — a right-handed draw from
    // a left-side shoe crosses the chest and reads broken.
    dealCard: { dur: 660, continuous: true, grip: 'card', anchor: 'palm', mirrorBySide: 'shoe', hands: { R: [
      { at: 0.30, ref: 'shoe', offset: [0, 0, 0], ease: 'outCubic', event: 'grab' },
      { at: 0.74, ref: 'target', offset: [0, 0.035, 0], arc: 0.025, event: 'release' },
      { at: 1.00, ref: 'shoe', offset: [0, 0.07, 0.03] },
    ] } },
    // rake losing chips: touch the stack, drag to the rack
    sweepChips: { dur: 700, hands: { R: [
      { at: 0.32, ref: 'target', offset: [0, 0.03, 0], ease: 'outCubic', event: 'contact' },
      { at: 0.78, ref: 'rack', offset: [0, 0.05, 0], arc: 0.05 },
      { at: 1.00, rest: true },
    ] } },
    // pay from the rack out to the winning spot
    payChips: { dur: 700, hands: { R: [
      { at: 0.30, ref: 'rack', offset: [0, 0.04, 0], ease: 'outCubic', event: 'grab' },
      { at: 0.74, ref: 'target', offset: [0, 0.04, 0], arc: 0.07, event: 'release' },
      { at: 1.00, rest: true },
    ] } },
    rouletteLaunch: wheelLaunch(1),
    rouletteLaunchReverse: wheelLaunch(-1),
    rouletteReturn: returnChip(true),
    rouletteReturnNext: returnChip(false),
    // Cut a stack between the opposed thumb and fingers. Lift vertically
    // before moving over the brass rim, then set the stack down squarely.
    // Set a cut down in front of the bank and stay with it for the push.
    rouletteBank: { dur: 820, lead: 0.29, continuous: true, grip: 'chip', anchor: 'palm', hands: { L: [
      { at: 0.17, ref: 'rack', offset: [0, 0.07, 0] },
      { at: 0.29, ref: 'rack', event: 'grab' },
      { at: 0.35, ref: 'rack' },
      { at: 0.52, ref: 'rack', offset: [0, 0.087, 0] },
      { at: 0.74, ref: 'target', offset: [0, 0.065, 0], arc: 0.021 },
      { at: 0.90, ref: 'target', event: 'release' },
      { at: 1, ref: 'target', offset: [0, 0.012, -0.004] },
    ] } },
    roulettePush: { dur: 960, continuous: true, grip: 'chip', anchor: 'palm', hands: { L: [
      { at: 0.09, ref: 'rack', event: 'contact' },
      { at: 0.35, ref: 'target', ease: 'accelerate', event: 'release' },
      { at: 0.45, ref: 'rim', offset: [0, 0.019, 0], ease: 'outCubic' },
      { at: 0.60, ref: 'target', offset: [0, 0.060, 0] },
      { at: 1, rest: true },
    ] } },
    rouletteMarker: markerPath('rack', 'grab'),
    rouletteSetMarker: markerPath('target', 'release'),
    // reach and rest fingers on the wheel rim (spinFollow completes it)
    spinReach: { dur: 480, hands: { R: [
      { at: 1.00, ref: 'rim', offset: [0, 0.02, 0], ease: 'outCubic', event: 'contact' },
    ] } },
    // the flick: drag along the rim tangent, then return to rest
    spinFollow: { dur: 650, hands: { R: [
      { at: 0.30, ref: 'rim', offset: [0.16, 0.02, 0.10], ease: 'outBack', event: 'release' },
      { at: 1.00, rest: true },
    ] } },
    // carry the dolly from the rack to the winning number
    placeDolly: { dur: 800, hands: { R: [
      { at: 0.28, ref: 'rack', offset: [0, 0.04, 0], ease: 'outCubic', event: 'grab' },
      { at: 0.76, ref: 'target', offset: [0, 0.05, 0], arc: 0.12, event: 'release' },
      { at: 1.00, rest: true },
    ] } },
    // double-tap the chip rack (buy-in beat)
    tapRack: { dur: 620, hands: { R: [
      { at: 0.30, ref: 'rack', offset: [0, 0.03, 0], ease: 'outCubic', event: 'contact' },
      { at: 0.48, ref: 'rack', offset: [0, 0.09, 0] },
      { at: 0.66, ref: 'rack', offset: [0, 0.03, 0], event: 'contact' },
      { at: 1.00, rest: true },
    ] } },
    // Scale the two hands, turn and friction slide together. The left
    // hand is already poised over the shoe as the right follows through.
    blackjackDeal: cardDeal(870, true),
    blackjackRest: { dur: 310, continuous: true, anchor: 'palm', hands: twoHands(() => [
      { at: 1, rest: true, arc: 0.038 },
    ]) },
    // Separate the exposed card first, lift the fingers over its edge,
    // and slide the lower card out to the other side of the seat.
    splitPair: { dur: 2000, lead: parted.first, continuous: true, feltLean: sweepLean, grip: 'press', anchor: 'palm', mirrorBySide: 'target', hands: { R: [
      { at: 0.17, ref: 'over', arc: 0.062 },
      { at: parted.first, ref: 'target', event: 'contact' },
      { at: parted.lift, ref: 'shoe' },
      { at: parted.second, ref: 'rack', arc: 0.068 },
      { at: parted.done, ref: 'rim', event: 'release' },
      { at: 0.75, ref: 'up' },
      { at: 1, rest: true, arc: 0.06 },
    ] } },
    // Keep pressure on the same packet between seats. Each linked
    // motion starts on the last contact, with no return to idle.
    sweepStart: { dur: 795, lead: 0.70, ...cardSweep, mirrorBySide: 'target', hands: { R: [
      { at: 0.52, ref: 'target', offset: [0, 0.165, -0.01], arc: 0.055 },
      { at: 0.70, ref: 'target', event: 'contact' },
      { at: 1, ref: 'rack' },
    ] } },
    sweepNext: { dur: 510, ...cardSweep, mirrorBySide: 'target', hands: { R: [
      { at: 0.01, ref: 'shoe', event: 'grab' },
      { at: 0.66, ref: 'target', event: 'contact' },
      { at: 1, ref: 'rack' },
    ] } },
    // Left hand slides the packet in. Right fingertips pin its opposite
    // corner before the left hand peels away.
    sweepPass: { dur: 620, ...cardSweep, hands: {
      L: [
        { at: 0.01, ref: 'shoe', event: 'grab' },
        { at: 0.64, ref: 'target' },
        { at: 0.73, ref: 'target', event: 'release' },
        { at: 1, ref: 'target', offset: [0.17, 0.12, -0.124], arc: 0.045 },
      ],
      R: [
        { at: 0.45, ref: 'rack', offset: [-0.074, 0.088, -0.06], arc: 0.052 },
        { at: 0.64, ref: 'rack', event: 'contact' },
        { at: 1, ref: 'rack' },
      ],
    } },
    // Slide the packet onto the first dealer card as the free hand
    // closes over the far end of the row. Square both halves together.
    sweepFinish: { dur: 910, ...cardSweep, mirrorBySide: 'target', hands: { R: finishSweep } },
    sweepDealer: { dur: 910, ...cardSweep, hands: {
      R: finishSweep,
      L: [
        { at: 0.35, ref: 'rim', offset: [0.061, 0.094, -0.042], arc: 0.059 },
        { at: 0.50, ref: 'rim', event: 'contact' },
        { at: 0.85, ref: 'rack', offset: [0.047, 0, 0], event: 'release' },
        { at: 1, ref: 'rack', offset: [0.115, 0.099, -0.06] },
      ],
    } },
    // Draw a single busted hand or a loose card straight to the packet.
    // The right hand goes on to pick up the packet. The left makes room.
    collectHand: { dur: 880, lead: gathered.contact, ...cardSweep, mirrorBySide: 'target', hands: { R: [
      { at: 0.34, ref: 'target', offset: [0, 0.158, -0.015], arc: 0.06 },
      { at: gathered.contact, ref: 'target', event: 'contact' },
      { at: gathered.release, ref: 'rack', event: 'release' },
      { at: 1, ref: 'rack', offset: [-0.075, 0.094, -0.045] },
    ] } },
    // Hands start on the actual outermost cards, including sideways
    // thirds. Leave a palm-width gap until the packet is squared.
    collectRow: { dur: 980, lead: gathered.contact, ...cardSweep, feltLean: rowLean,
      hands: twoHands(sign => {
        const ref = sign > 0 ? 'rim' : 'target';
        return [
          { at: 0.34, ref, offset: [0, 0.097, -0.04], arc: 0.06 },
          { at: gathered.contact, ref, event: 'contact' },
          { at: gathered.release, ref: 'rack', offset: [sign * 0.050, 0, 0], event: 'release' },
          { at: 1, ref: 'rack', offset: sign > 0 ? [0.165, 0.103, -0.060] : [-0.080, 0.103, -0.021] },
        ];
      }),
    },
    discardPacket: { dur: 2150, continuous: true, feltLean: discardLean, discard: true, grip: 'card', anchor: 'palm', hands: { R: [
      { at: 0.09, ref: 'shoe', offset: [-0.012, 0.066, -0.030] },
      { at: 0.137, ref: 'shoe', offset: [-0.018, 0.014, -0.036] },
      { at: discard.grab, ref: 'shoe', event: 'grab' },
      { at: 0.32, ref: 'rack' },
      { at: 0.54, ref: 'rim' },
      { at: discard.release, ref: 'target', event: 'release' },
      { at: discard.clear, ref: 'target', offset: [0.004, 0.018, -0.052] },
      { at: 1, rest: true, arc: 0.05 },
    ] } },
    // Receive the stake between the fingertips, clear the cards and
    // deposit in the bank in one stroke, without resetting at mid-table.
    receiveStack: { dur: 1290, continuous: true, feltLean, grip: 'chip', anchor: 'palm', mirrorBySide: 'shoe', hands: { R: [
      { at: 0.31, ref: 'shoe', offset: [0, 0.083, -0.031], arc: 0.065 },
      { at: 0.41, ref: 'shoe', event: 'grab' },
      { at: 0.45, ref: 'shoe' },
      { at: 0.54, ref: 'shoe', offset: [0, 0.079, -0.022] },
      { at: 0.75, ref: 'target', offset: [0, 0.060, 0.042], arc: 0.046 },
      { at: 0.83, ref: 'target', event: 'release' },
      { at: 0.85, ref: 'target' },
      { at: 1, rest: true, arc: 0.06 },
    ] } },
    payStack: { dur: 1060, continuous: true, feltLean, grip: 'chip', anchor: 'palm', mirrorBySide: 'shoe', hands: { R: [
      { at: 0.19, ref: 'shoe', event: 'grab' },
      { at: 0.31, ref: 'shoe', offset: [0, 0.077, 0.025] },
      { at: 0.58, ref: 'rack', arc: 0.026 },
      { at: 0.71, ref: 'target', event: 'release' },
      { at: 0.73, ref: 'target' },
      { at: 1, rest: true, arc: 0.084 },
    ] } },
    // Close on the actual wager. Lift over the player's cards and any
    // side bets, then set the chips down at the counting position.
    collectWager: { dur: 1550, continuous: true, wager: true, feltLean: wagerLean,
      grip: 'chip', anchor: 'palm', mirrorBySide: 'shoe', hands: { R: [
        { at: 0.31, ref: 'shoe', offset: [0, 0.100, -0.048], arc: 0.16 },
        { at: 0.39, ref: 'shoe', event: 'grab' },
        { at: 0.43, ref: 'shoe' },
        { at: 0.53, ref: 'shoe', offset: [0, 0.120, -0.027] },
        { at: 0.79, ref: 'target', offset: [0, 0.115, 0], arc: 0.046 },
        { at: 0.88, ref: 'target', event: 'release' },
        { at: 0.91, ref: 'target' },
        { at: 1, ref: 'target', offset: [0, 0.113, -0.025] },
      ] },
    },
    // A single receiving stroke cuts a mixed stack into separate piles.
    // The hand stays low until the last pile has been left on the felt.
    sortStack: { dur: 990, continuous: true, feltLean: bankLean, grip: 'chip', anchor: 'palm', mirrorBySide: 'shoe', hands: { R: [
      { at: 0.30, ref: 'shoe', offset: [0, 0.080, -0.036], arc: 0.047 },
      { at: 0.41, ref: 'shoe', event: 'grab' },
      { at: 0.46, ref: 'shoe' },
      { at: 0.83, ref: 'target', event: 'release' },
      { at: 1, ref: 'target', offset: [0, 0.113, -0.026] },
    ] } },
    // Lift straight clear of the dividers before rolling the chips flat.
    // Approach the rack with the wrist already turned on the reverse trip.
    takeFromRack: { dur: 1000, continuous: true, feltLean: bankLean, rackPose: rackPose(0, 0.22, 0.44, 0.71),
      grip: 'chip', anchor: 'palm', mirrorBySide: 'shoe', hands: { R: [
      { at: 0.18, ref: 'shoe', offset: [0, 0.078, 0], arc: 0.042 },
      { at: 0.28, ref: 'shoe', event: 'grab' },
      { at: 0.32, ref: 'shoe' },
      { at: 0.44, ref: 'shoe', offset: [0, 0.097, 0] },
      { at: 0.71, ref: 'target', offset: [0, 0.086, 0], arc: 0.042 },
      { at: 0.83, ref: 'target', event: 'release' },
      { at: 0.86, ref: 'target' },
      { at: 1, ref: 'target', offset: [-0.080, 0.090, -0.100] },
    ] } },
    returnToRack: { dur: 1090, continuous: true, feltLean: bankLean, rackPose: rackPose(0.55, 0.76, 0.87, 1),
      grip: 'chip', anchor: 'palm', mirrorBySide: 'target', hands: { R: [
      { at: 0.30, ref: 'shoe', offset: [0, 0.091, -0.010], arc: 0.054 },
      { at: 0.41, ref: 'shoe', event: 'grab' },
      { at: 0.44, ref: 'shoe' },
      { at: 0.55, ref: 'shoe', offset: [0, 0.089, 0] },
      { at: 0.76, ref: 'target', offset: [0, 0.088, 0], arc: 0.042 },
      { at: 0.845, ref: 'target', event: 'release' },
      { at: 0.87, ref: 'target' },
      { at: 1, rest: true, arc: 0.085 },
    ] } },
    pushPayout: { dur: 710, lead: 0.31, continuous: true, feltLean: bankLean, grip: 'chip', anchor: 'palm', mirrorBySide: 'target', hands: { R: [
      { at: 0.19, ref: 'shoe', offset: [0, 0.044, -0.023] },
      { at: 0.31, ref: 'shoe', event: 'contact' },
      { at: 0.48, ref: 'target', event: 'release' },
      { at: 1, rest: true, arc: 0.058 },
    ] } },
    // These two paths carry a vertical stack between the service strip
    // and a row of the bank. Refs include the stack's actual grip height.
    stackTransfer: { dur: 940, continuous: true, grip: 'chip', anchor: 'palm', mirrorBySide: 'shoe', hands: { R: [
      { at: 0.19, ref: 'shoe', offset: [0, 0.055, 0] },
      { at: 0.30, ref: 'shoe', event: 'grab' },
      { at: 0.46, ref: 'shoe', offset: [0, 0.055, 0.018] },
      { at: 0.72, ref: 'target', arc: 0.022, event: 'release' },
      { at: 1, rest: true },
    ] } },
    // The left hand is on local +X when the dealer faces the players.
    // Keep the hands on opposite sides of the pack, even at the join.
    // The left hand takes the remaining stock while the right retrieves
    // used cards. The same clearances are used in reverse after the cut.
    unloadShoe: { packet: true, pose: unloadPose, posture: unloadLean, dur: 1470, lead: 0.18, continuous: true, anchor: 'palm', grip: 'card',
      hands: twoHands(sign => {
        const ref = sign > 0 ? 'shoe' : 'rack';
        return [
          // The used cards lie in a tray. Come in over its side.
          ...(sign < 0 ? [{ at: 0.11, ref, offset: [0.012, 0.100, -0.012] }] : []),
          { at: 0.18, ref, event: 'grab' },
          { at: 0.33, ref, offset: [0.015 * sign, 0.045, 0] },
          { at: 0.48, ref, offset: [0.015 * sign, 0.185, 0] },
          { at: 0.85, ref: sign > 0 ? 'target' : 'rim', arc: 0.09, event: 'release' },
          { at: 1, ref: 'target', offset: [sign * 0.086 - 0.055, 0.026, 0] },
        ];
      }),
    },
    // Both hands take a whole pack between them, one at either end. The
    // hold itself follows the pack (engine/shoe-motion.js). These points
    // tell the body where the work is.
    carryPack: { packet: true, posture: packLean, dur: 1600, continuous: true, anchor: 'palm', grip: 'card',
      hands: twoHands(sign => [
        { at: 0.34, ref: 'shoe', offset: [sign * 0.08, 0, 0], event: 'grab' },
        { at: 0.52, ref: 'shoe', offset: [sign * 0.08, 0.15, 0] },
        { at: 0.88, ref: 'target', offset: [sign * 0.08, 0, 0], event: 'release' },
        { at: 1, ref: 'target', offset: [sign * 0.11, 0.05, 0] },
      ]),
    },
    loadPack: { packet: true, posture: packLean, dur: 2000, continuous: true, anchor: 'palm', grip: 'card',
      hands: twoHands(sign => [
        { at: 0.14, ref: 'target', offset: [sign * 0.08, 0, 0], event: 'grab' },
        { at: 0.46, ref: 'shoe', offset: [sign * 0.08, 0.15, 0] },
        { at: 0.62, ref: 'shoe', offset: [sign * 0.08, 0, 0], event: 'release' },
        { at: 0.72, ref: 'shoe', offset: [sign * 0.10, 0.06, 0] },
        { at: 1, rest: true },
      ]),
    },
    // Both hands at a pack in front of the dealer, to riffle or to cut it.
    squarePack: { packet: true, dur: 2150, continuous: true, anchor: 'palm', grip: 'card',
      hands: twoHands(sign => [
        { at: 0.16, ref: 'shoe', offset: [sign * 0.08, 0, 0], event: 'grab' },
        { at: 0.88, ref: 'target', offset: [sign * 0.08, 0, 0], event: 'release' },
        { at: 1, ref: 'target', offset: [sign * 0.11, 0.03, 0] },
      ]),
    },
    washShoe: { packet: true, dur: 1760, continuous: true, grip: 'card', anchor: 'palm',
      hands: twoHands(sign => [
        { at: 0.10, ref: 'shoe', offset: [sign * 0.046, 0.002, 0], event: 'grab' },
        { at: 0.34, ref: 'target', offset: [sign * 0.215, 0.032, 0.025] },
        { at: 0.53, ref: 'target', offset: [sign * 0.091, 0.026, 0.085] },
        { at: 0.73, ref: 'target', offset: [sign * 0.246, 0.031, 0.005] },
        { at: 0.94, ref: 'rack', offset: [sign * 0.272, 0, 0], event: 'release' },
        { at: 1, ref: 'rack', offset: [sign * 0.282, 0.024, 0] },
      ]),
    },
    rifflePacket: { packet: true, dur: 2000, continuous: true, grip: 'card', anchor: 'palm',
      hands: twoHands(sign => [
        { at: 0.16, ref: 'rack', offset: [sign * 0.353, 0.02, -0.03], event: 'grab' },
        { at: 0.32, ref: 'shoe', offset: [sign * 0.138, 0, 0], arc: 0.065 },
        { at: 0.44, ref: 'shoe', offset: [sign * 0.108, 0.033, 0.004] },
        { at: 0.69, ref: 'shoe', offset: [sign * 0.109, 0.015, 0.005] },
        { at: 0.79, ref: 'shoe', offset: [sign * 0.080, 0.015, 0] },
        { at: 0.86, ref: 'rim', offset: [sign * 0.080, 0, 0] },
        { at: 0.96, ref: 'target', offset: [sign * 0.080, 0, -0.025], event: 'release' },
        { at: 1, ref: 'target', offset: [sign * 0.086, 0.024, -0.035] },
      ]),
    },
    cutShoe: { packet: true, dur: 1270, continuous: true, grip: 'card', anchor: 'palm',
      hands: twoHands(sign => [
        { at: 0.14, ref: sign > 0 ? 'shoe' : 'rim', offset: [sign * 0.080, 0, -0.027], event: 'grab' },
        { at: 0.39, ref: 'rack', offset: [sign * 0.184, 0, 0], arc: sign > 0 ? 0.055 : 0 },
        { at: 0.55, ref: 'rack', offset: [sign * 0.184, sign < 0 ? 0.095 : 0, 0] },
        { at: 0.84, ref: sign < 0 ? 'target' : 'rack', offset: [sign * 0.080, 0, 0], arc: sign < 0 ? 0.024 : 0, event: 'release' },
        { at: 1, ref: 'target', offset: [sign * 0.086, 0.026, 0] },
      ]),
    },
    // The left hand steadies the pack while the right slides the yellow
    // cut card in from the side. Then both square it.
    insertCutCard: { packet: true, dur: 2040, continuous: true, grip: 'card', anchor: 'palm',
      hands: {
        L: [
          { at: 0.15, ref: 'target', offset: [0.105, -0.045, -0.03], event: 'grab' },
          { at: 0.91, ref: 'target', offset: [0.105, -0.045, -0.03], event: 'release' },
          { at: 1, ref: 'target', offset: [0.125, 0, -0.03] },
        ],
        R: [
          { at: 0.28, ref: 'shoe', offset: [-0.064, 0.015, -0.025], arc: 0.06, event: 'grab' },
          { at: 0.51, ref: 'rack', offset: [-0.248, 0.042, -0.025], arc: 0.042 },
          { at: 0.70, ref: 'rack', offset: [-0.100, 0, -0.025], event: 'release' },
          { at: 0.78, ref: 'rack', offset: [-0.165, 0.015, -0.035] },
          { at: 0.90, ref: 'target', offset: [-0.105, -0.045, -0.03] },
          { at: 1, ref: 'target', offset: [-0.125, 0, -0.03] },
        ],
      },
    },
    washCards: { dur: 1550, cycle: true, continuous: true, grip: 'card', anchor: 'palm',
      hands: twoHands(sign => [
        { at: 0.18, ref: 'target', offset: [sign * 0.075, 0.022, 0], event: 'grab' },
        { at: 0.39, ref: 'target', offset: [sign * 0.21, 0.018, -0.025] },
        { at: 0.58, ref: 'target', offset: [sign * 0.16, 0.015, 0.072] },
        { at: 0.76, ref: 'target', offset: [sign * 0.07, 0.018, 0.04] },
        { at: 1, ref: 'target', offset: [sign * 0.067, 0.032, 0], event: 'release' },
      ]),
    },
    shuffleRiffle: { dur: 1750, cycle: true, continuous: true, grip: 'card', anchor: 'palm',
      hands: twoHands(sign => [
        { at: 0.14, ref: 'target', offset: [sign * 0.080, 0.032, 0], event: 'grab' },
        { at: 0.33, ref: 'target', offset: [sign * 0.176, 0.024, 0] },
        { at: 0.44, ref: 'target', offset: [sign * 0.140, 0.054, 0.009] },
        { at: 0.73, ref: 'target', offset: [sign * 0.126, 0.024, 0] },
        { at: 0.90, ref: 'target', offset: [sign * 0.080, 0.036, 0], event: 'release' },
        { at: 1, ref: 'target', offset: [sign * 0.086, 0.055, 0] },
      ]),
    },
    loadPacket: { packet: true, dur: 890, continuous: true, anchor: 'palm', grip: 'card', mirrorBySide: 'target', hands: { R: [
      { at: 0.23, ref: 'shoe', event: 'grab' },
      { at: 0.43, ref: 'shoe', offset: [0, 0.095, 0] },
      { at: 0.75, ref: 'target', arc: 0.038, event: 'release' },
      { at: 1, rest: true },
    ] } },
  };

  function validatePath(p) {
    const errs = [];
    if (!p || typeof p !== 'object') return ['path is not an object'];
    if (!(p.dur > 0)) errs.push('dur must be > 0');
    const hands = p.hands || {};
    const sides = Object.keys(hands);
    if (!sides.length) errs.push('hands empty');
    for (const side of sides) {
      if (side !== 'L' && side !== 'R') { errs.push(`unknown hand ${side}`); continue; }
      const wps = hands[side];
      if (!Array.isArray(wps) || !wps.length) { errs.push(`${side}: no waypoints`); continue; }
      let prev = 0;
      wps.forEach((w, i) => {
        if (!(w.at > prev && w.at <= 1)) errs.push(`${side}[${i}]: at must increase within (0,1]`);
        prev = w.at;
        const kinds = ['ref', 'pos', 'rest'].filter((k) => w[k] !== undefined);
        if (kinds.length !== 1) errs.push(`${side}[${i}]: exactly one of ref/pos/rest`);
        if (w.ref !== undefined && !REFS.includes(w.ref)) errs.push(`${side}[${i}]: unknown ref ${w.ref}`);
        if (w.pos !== undefined && !(Array.isArray(w.pos) && w.pos.length === 3))
          errs.push(`${side}[${i}]: pos must be [x,y,z]`);
        if (w.offset !== undefined && !(Array.isArray(w.offset) && w.offset.length === 3))
          errs.push(`${side}[${i}]: offset must be [x,y,z]`);
        if (w.event !== undefined && !EVENTS.includes(w.event)) errs.push(`${side}[${i}]: unknown event ${w.event}`);
        if (w.ease !== undefined && !EASINGS.includes(w.ease)) errs.push(`${side}[${i}]: unknown ease ${w.ease}`);
        if (w.arc !== undefined && !(w.arc >= 0)) errs.push(`${side}[${i}]: arc must be >= 0`);
      });
      if (wps[wps.length - 1].at !== 1) errs.push(`${side}: last waypoint must be at 1`);
    }
    return errs;
  }

  const tableReach = path => path.wager || path.feltLean === bankLean || path.feltLean === sweepLean || path.discard;
  C.handPaths = { PATHS, clasp, cover, claspTo, inward, grip, ABOVE, REFS, EVENTS, validatePath, sweepLean, deal, cardPose, gathered, parted, discard, discardTurn, discardPose, packetPose, drawDrop, flick, throwAt, reachLead, dealClock, tableReach,
    clearHandsPose, noMoreBetsPose,
    wheelArc, wheelPose, launchAngle, bandRadius };
})();
