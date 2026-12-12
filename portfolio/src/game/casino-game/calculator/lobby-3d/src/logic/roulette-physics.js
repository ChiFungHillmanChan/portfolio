(() => {
  const C = (globalThis.CASINO ??= {});
  const TAU = Math.PI * 2;
  const STEP = TAU / 37;
  const EU_WHEEL = Object.freeze([0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26]);
  // Metres above the wheel mount. Geometry and contact share these values.
  const GEOMETRY = Object.freeze({
    ballRadius: 0.015,
    trackRadius: 0.663,
    trackFloor: 0.231,
    apronInner: 0.535,
    apronOuter: 0.648,
    numberOuter: 0.535,
    numberInner: 0.445,
    numberFloor: 0.154,
    pocketInner: 0.337,
    pocketOuter: 0.445,
    pocketRadius: 0.399,
    pocketFloor: 0.126,
    separatorHeight: 0.026,
    separatorWidth: 0.004,
    deflectorRadius: 0.589,
    deflectorCount: 8,
  });
  const G = GEOMETRY;
  const DT = 1 / 240;
  const GRAVITY = 9.81;
  const WHEEL_DRAG = 0.16;
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const smooth = (n) => { const t = clamp(n, 0, 1); return t * t * (3 - 2 * t); };
  const angularDistance = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

  function surfaceHeight(radius) {
    if (radius >= G.apronOuter) return G.trackFloor;
    if (radius >= G.apronInner) {
      return G.numberFloor + (radius - G.apronInner)
        * (G.trackFloor - G.numberFloor) / (G.apronOuter - G.apronInner);
    }
    return radius >= G.pocketOuter ? G.numberFloor : G.pocketFloor;
  }

  // A sphere on an incline touches the surface outward of its centre.
  // Intersect the rolling sphere with the slope and its upper edge, then
  // the flat band. This keeps the bottom hemisphere out of the timber.
  function rollingHeight(r) {
    if (r >= G.apronOuter) return G.trackFloor + G.ballRadius;
    const m = (G.trackFloor - G.numberFloor) / (G.apronOuter - G.apronInner);
    const dx = Math.min(G.apronOuter - r, G.ballRadius * m / Math.hypot(1, m));
    return Math.max(surfaceHeight(r) + G.ballRadius, surfaceHeight(r + dx)
      + Math.sqrt(G.ballRadius ** 2 - dx ** 2));
  }

  function interpolate(samples, time) {
    const i = Math.min(samples.length - 2, Math.floor(Math.max(0, time) / DT));
    const a = samples[i], b = samples[i + 1];
    const mix = clamp((time - a.time) / (b.time - a.time), 0, 1);
    const out = {};
    for (const key of ['radius', 'angle', 'velocity', 'radialVelocity', 'y', 'verticalVelocity']) {
      out[key] = a[key] + (b[key] - a[key]) * mix;
    }
    return out;
  }

  // Integrate a finite torque pulse from the croupier's palm. Velocity
  // rises smoothly from rest to its maximum at lift-off. The rotor then
  // coasts freely under the same bearing drag as the main simulation.
  // Travel is in radians per rad/s of rotor speed at *ball* release.
  function wheelDrive(pushSeconds, coastSeconds) {
    const atLift = Math.exp(WHEEL_DRAG * coastSeconds);
    const pushArc = atLift * pushSeconds / 2;
    const travel = seconds => {
      const u = clamp(seconds / pushSeconds, 0, 1);
      if (u < 1) return pushArc * u ** 3 * (2 - u);
      return pushArc - atLift * Math.expm1(-WHEEL_DRAG * (seconds - pushSeconds)) / WHEEL_DRAG;
    };
    return { travel, pushArc, lead: travel(pushSeconds + coastSeconds) };
  }

  // This is an outcome-conditioned PRESENTATION model, never an RNG or
  // settlement engine. The authoritative game supplies `pocket`. We solve
  // the rotor's initial impulse before launch, then use independent drag,
  // gravity on the apron and a damped pocket capture. No last-frame retarget
  // or reparent is needed. Absolute-time sampling is frame-rate independent.
  function createSpin({ pocket, wheelAngle = 0, launchAngle = 0, seed = 1, lead = 0, direction = 1 } = {}) {
    const index = EU_WHEEL.indexOf(pocket);
    if (index < 0) throw new RangeError('Roulette pocket must be an integer from 0 to 36');
    const variation = ((seed >>> 0) % 997) / 997;
    // Positive Y rotation of the rotor moves pockets toward negative
    // world azimuth. Matching numeric signs therefore mean counter-rotation.
    if (direction !== 1 && direction !== -1) throw new RangeError('Roulette direction must be 1 or -1');
    const initialBallSpeed = direction * (14.6 + variation * 3.2);
    const ballDrag = 0.373 + variation * 0.013;
    const releaseSpeed = direction * 2.65;
    const dropAt = Math.log(initialBallSpeed / releaseSpeed) / ballDrag;
    const trackAngle = (time) => launchAngle + initialBallSpeed * -Math.expm1(-ballDrag * time) / ballDrag;
    const wheelIntegral = (time) => -Math.expm1(-WHEEL_DRAG * time) / WHEEL_DRAG;
    const incline = Math.atan((G.trackFloor - G.numberFloor) / (G.apronOuter - G.apronInner));

    let flight = {
      time: 0, radius: G.trackRadius, angle: trackAngle(dropAt), velocity: releaseSpeed,
      radialVelocity: -0.008, y: G.trackFloor + G.ballRadius, verticalVelocity: 0,
    };
    const descent = [{ ...flight }];
    const impacts = [];
    // Only the short free descent needs integration; the fast track motion
    // uses its exact drag solution. Fixed substeps prevent slow frames from
    // tunnelling through the apron or missing a deflector.
    for (let step = 1; step < 600 && flight.radius > G.pocketRadius; step++) {
      const previous = flight;
      flight = { ...previous, time: step * DT };
      flight.velocity *= Math.exp(-0.7 * DT);
      const acceleration = flight.radius > G.apronInner
        ? flight.radius * flight.velocity ** 2 - GRAVITY * Math.sin(incline)
        : -flight.radialVelocity * 1.5;
      flight.radialVelocity += acceleration * DT;
      flight.radius = Math.min(G.trackRadius, flight.radius + flight.radialVelocity * DT);
      flight.angle += flight.velocity * DT;
      if (previous.radius > G.deflectorRadius + 0.024 && flight.radius <= G.deflectorRadius + 0.024) {
        const spacing = TAU / G.deflectorCount;
        const projected = flight.angle + flight.velocity * 0.024 / Math.abs(flight.radialVelocity);
        const nearest = Math.round(projected / spacing) * spacing;
        const offset = angularDistance(projected, nearest);
        if (Math.abs(offset) < 0.086) {
          // Glancing hits retain more circumferential speed. The steeper
          // face redirects the incoming velocity up and into the bowl.
          const glance = Math.abs(offset) / 0.086;
          flight.velocity *= 0.48 + 0.35 * glance;
          flight.radialVelocity *= 0.78 + 0.18 * glance;
          flight.verticalVelocity = 0.48 - 0.18 * glance;
          impacts.push({ time: dropAt + flight.time, type: 'deflector', angle: nearest });
        }
      }
      // The outer pocket lip gives a visible small hop as the ball passes
      // from the number band into the recessed pocket assembly.
      if (previous.radius >= G.pocketOuter && flight.radius < G.pocketOuter) {
        flight.verticalVelocity = 0.91 + variation * 0.16;
        impacts.push({ time: dropAt + flight.time, type: 'pocket-rim' });
      }
      flight.verticalVelocity -= GRAVITY * DT;
      flight.y += flight.verticalVelocity * DT;
      const floor = rollingHeight(flight.radius);
      if (flight.y < floor) {
        flight.y = floor;
        flight.verticalVelocity = Math.abs(flight.verticalVelocity) > 0.22
          ? -flight.verticalVelocity * 0.24 : 0;
      }
      if (flight.radius < G.pocketRadius) {
        const f = (previous.radius - G.pocketRadius) / (previous.radius - flight.radius);
        for (const key of ['time', 'angle', 'y', 'velocity', 'verticalVelocity', 'radialVelocity']) {
          flight[key] = previous[key] + (flight[key] - previous[key]) * f;
        }
        flight.radius = G.pocketRadius;
      }
      descent.push({ ...flight });
    }
    const captureAt = dropAt + flight.time;
    const localEntry = -direction * (1.16 + 0.44 * variation) * STEP;
    const targetRotation = index * STEP + localEntry - flight.angle;
    const nominalSpeed = direction * (2.45 + variation * 0.15);
    // Include the dealer's pre-release push in the same impulse solve,
    // keeping rotor position and speed continuous across the actual flick.
    const interval = lead + wheelIntegral(captureAt);
    const turns = Math.round((wheelAngle + nominalSpeed * interval - targetRotation) / TAU);
    const initialWheelSpeed = (targetRotation + turns * TAU - wheelAngle) / interval;
    const wheelAt = (time) => wheelAngle + initialWheelSpeed * (lead + wheelIntegral(time));
    const wheelSpeedAt = (time) => initialWheelSpeed * Math.exp(-WHEEL_DRAG * time);
    const captureVelocity = flight.velocity + wheelSpeedAt(captureAt);
    const captureDuration = 1.32;
    const duration = captureAt + captureDuration;
    const bounces = [{ ...flight, time: 0 }];
    let height = flight.y, vertical = flight.verticalVelocity;
    for (let step = 1; step <= Math.ceil(captureDuration / DT) + 1; step++) {
      vertical -= GRAVITY * DT;
      height += vertical * DT;
      const floor = G.pocketFloor + G.ballRadius;
      if (height < floor) {
        height = floor;
        if (Math.abs(vertical) > 0.11) {
          impacts.push({ time: captureAt + step * DT, type: 'pocket' });
          vertical = -vertical * 0.38;
        } else vertical = 0;
      }
      bounces.push({ ...flight, time: step * DT, y: height, verticalVelocity: vertical });
    }

    const oscillate = (position, velocity, time, damping, frequency) => Math.exp(-damping * time)
      * (position * Math.cos(frequency * time) + (velocity + damping * position) / frequency * Math.sin(frequency * time));

    // The first floor impact fixes the time of the final fret strike.
    // Approach the brass in the rotor frame, rebound within the selected
    // pocket, then roll to the centre. Reversing the angular velocity on
    // contact avoids the former perfectly centred magnetic-looking stop.
    const strike = impacts.find(i => i.type === 'pocket').time - captureAt;
    const radiusAt = (t) => G.pocketRadius + oscillate(0, flight.radialVelocity, t, 7, 16);
    const clearance = r => STEP / 2 - Math.asin((G.ballRadius + G.separatorWidth / 2) / r);
    const edge = direction * clearance(radiusAt(strike));
    const strikeSpeed = direction * 0.67;
    impacts.push({ time: captureAt + strike, type: 'divider' });
    impacts.sort((a, b) => a.time - b.time);
    function pocketMotion(t) {
      if (t >= strike) {
        const age = t - strike;
        const rebound = oscillate(edge, -0.66 * strikeSpeed, age, 7.5, 16);
        const speed = oscillate(-0.66 * strikeSpeed, 15 * 0.66 * strikeSpeed - (7.5 ** 2 + 16 ** 2) * edge, age, 7.5, 16);
        return { offset: rebound, speed };
      }
      const f = t / strike;
      const a = (captureVelocity + strikeSpeed) * strike + 2 * (localEntry - edge);
      const b = 3 * (edge - localEntry) - (2 * captureVelocity + strikeSpeed) * strike;
      return { offset: localEntry + captureVelocity * t + (a * f + b) * f * f,
        speed: captureVelocity + (3 * a * f + 2 * b) * f / strike };
    }

    function sample(seconds) {
      const time = Math.max(0, seconds);
      const rotation = wheelAt(time);
      let radius, angle, y, velocity, phase;
      if (time < dropAt) {
        radius = G.trackRadius;
        angle = trackAngle(time);
        y = G.trackFloor + G.ballRadius;
        velocity = initialBallSpeed * Math.exp(-ballDrag * time);
        phase = 'track';
      } else if (time < captureAt) {
        const state = interpolate(descent, time - dropAt);
        ({ radius, angle, y, velocity } = state);
        y = Math.max(y, rollingHeight(radius));
        phase = 'descent';
      } else if (time < duration) {
        const elapsed = time - captureAt;
        const taperTime = clamp((elapsed - captureDuration + 0.4) / 0.4, 0, 1);
        const taper = 1 - smooth(taperTime);
        const { offset, speed } = pocketMotion(elapsed);
        const localOffset = offset * taper;
        // Preserve the unwrapped angle through capture, including on spins
        // whose chosen pocket crosses the zero/36 angle seam.
        angle = flight.angle - (rotation - wheelAt(captureAt)) + localOffset - localEntry;
        radius = G.pocketRadius + (radiusAt(elapsed) - G.pocketRadius) * taper;
        y = G.pocketFloor + G.ballRadius + (interpolate(bounces, elapsed).y - G.pocketFloor - G.ballRadius) * taper;
        const taperVelocity = -6 * taperTime * (1 - taperTime) / 0.4;
        velocity = speed * taper + offset * taperVelocity - wheelSpeedAt(time);
        phase = 'capture';
      } else {
        radius = G.pocketRadius;
        angle = flight.angle - (rotation - wheelAt(captureAt)) - localEntry;
        y = G.pocketFloor + G.ballRadius;
        velocity = -wheelSpeedAt(time);
        phase = 'settled';
      }
      return {
        phase, wheelAngle: rotation, wheelVelocity: wheelSpeedAt(time),
        ballAngle: angle, ballVelocity: velocity, radius, y,
        x: Math.cos(angle) * radius, z: Math.sin(angle) * radius,
      };
    }
    return { sample, duration, dropAt, captureAt, impacts, pocket, initialWheelSpeed };
  }

  // While the dealer walks back along the table, bearing friction slows
  // the winning pocket to a stop on the dealer side. Pick a *presentation*
  // speed before the push so the next pickup needs no rapid backward turn.
  // The bounded search varies the stroke only, never the selected number.
  function planTableSpin(options, pickupAngle) {
    let best;
    for (let attempt = 0; attempt < 24; attempt++) {
      const seed = ((options.seed >>> 0) + attempt * 43) % 997;
      const spin = createSpin({ ...options, seed });
      const end = spin.sample(spin.duration);
      const sign = Math.sign(end.wheelVelocity);
      const remaining = sign * (end.ballAngle - pickupAngle);
      const arc = sign * ((remaining % TAU + TAU) % TAU);
      const duration = 2 * arc / end.wheelVelocity;
      const error = Math.abs(duration - 3.7);
      if (!best || error < best.error) best = { spin, end, arc, duration, error };
      if (error <= 0.7) break;
    }
    const { spin, end, arc, duration } = best;
    const coast = elapsed => {
      const t = clamp(elapsed / duration, 0, 1);
      const travel = arc * t * (2 - t);
      return { wheelAngle: end.wheelAngle + travel, ballAngle: end.ballAngle - travel, stopped: t === 1 };
    };
    return { ...spin, coast };
  }

  C.roulettePhysics = { EU_WHEEL, STEP, GEOMETRY, surfaceHeight, wheelDrive, createSpin, planTableSpin };
})();
