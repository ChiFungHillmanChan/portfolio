(() => {
  const C = (globalThis.CASINO ??= {});

  // Pure "life" maths shared by the GLB character (engine/character.js), the
  // procedural fallback rig (engine/rig.js) and the first-person camera
  // (engine/app.js). No THREE, no clock, no DOM. Every function is driven by
  // the dt or the time its caller passes in, and every random choice comes
  // from a seeded generator, so a dealer blinks, shifts its weight and
  // glances about on its own repeatable schedule and node can test all of it.

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

  function hash(text) {
    let h = 2166136261;
    for (const ch of String(text)) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
    return h >>> 0;
  }

  // mulberry32: small, fast and good enough to schedule a blink.
  function rng(seed) {
    let s = (seed >>> 0) || 1;
    return () => {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Smooth value noise in [-1, 1]. Its slope is zero at every whole t, so
  // slow sway built from it never shows a corner.
  function noise(t, seed = 0) {
    const i = Math.floor(t), f = t - i;
    const at = (n) => {
      let x = Math.imul((n ^ seed) + 0x9e3779b9, 0x85ebca6b);
      x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16;
      return (x >>> 0) / 2147483648 - 1;
    };
    const u = f * f * f * (f * (f * 6 - 15) + 10);
    return at(i) + (at(i + 1) - at(i)) * u;
  }

  // Exact step of a damped spring, stable at any dt. Distant dealers tick
  // at 8 Hz; an Euler step would overshoot there.
  function spring(state, target, dt, omega, zeta = 1) {
    if (!(dt > 0)) return state.x;
    const x0 = state.x - target, v0 = state.v;
    if (zeta >= 1) {
      const e = Math.exp(-omega * dt), c = v0 + omega * x0;
      state.x = target + (x0 + c * dt) * e;
      state.v = (v0 - c * omega * dt) * e;
    } else {
      const a = zeta * omega, wd = omega * Math.sqrt(1 - zeta * zeta);
      const e = Math.exp(-a * dt), cos = Math.cos(wd * dt), sin = Math.sin(wd * dt);
      const b = (v0 + a * x0) / wd;
      state.x = target + e * (x0 * cos + b * sin);
      state.v = e * (v0 * cos - (a * b + wd * x0) * sin);
    }
    return state.x;
  }

  // Eyelid closure, 0 open to 1 shut. A lid closes in about 75 ms and opens
  // more slowly. People blink every few seconds at rest, less while they
  // concentrate on their hands and more while they talk.
  const BLINK = { close: 0.075, hold: 0.035, open: 0.17 };
  function blinker(rand) {
    let wait = 0.6 + rand() * 2.4, t = -1, again = false, since = 9;
    const interval = () => clamp(1.5 - Math.log(1 - rand() * 0.98) * 2.3, 1.5, 9);
    return {
      trigger() { if (t < 0 && since > 0.45) t = 0; },
      step(dt, rate = 1) {
        since += dt;
        if (t < 0) {
          wait -= dt * rate;
          if (wait > 0) return 0;
          t = 0;
        } else t += dt;
        const total = BLINK.close + BLINK.hold + BLINK.open;
        if (t >= total) {
          t = -1; since = 0;
          wait = again ? interval() : rand() < 0.12 ? 0.11 : interval();
          again = wait < 0.2;
          return 0;
        }
        if (t < BLINK.close) return Math.pow(t / BLINK.close, 1.4);
        if (t < BLINK.close + BLINK.hold) return 1;
        return 1 - smooth((t - BLINK.close - BLINK.hold) / BLINK.open);
      },
    };
  }

  // Chest expansion over one breath, 0 to 1. Breathing in is quicker than
  // breathing out, with a short rest before the next breath.
  function breath(phase) {
    const p = phase - Math.floor(phase);
    if (p < 0.38) return 0.5 - 0.5 * Math.cos(Math.PI * p / 0.38);
    if (p < 0.88) return 0.5 + 0.5 * Math.cos(Math.PI * (p - 0.38) / 0.50);
    return 0;
  }

  // Standing weight. Nobody stands evenly on both feet for long: the weight
  // settles on one leg, stays there a while, then moves across.
  function shifter(rand) {
    let from = 0, to = (rand() < 0.5 ? -1 : 1) * (0.45 + rand() * 0.4), t = 1, wait = 3 + rand() * 9, span = 1.4;
    return {
      step(dt, active = true) {
        if (t < 1) t = Math.min(1, t + dt / span);
        else if (active) {
          wait -= dt;
          if (wait <= 0) {
            from = to;
            // Usually cross to the other leg. Sometimes only ease off.
            to = rand() < 0.78 ? -Math.sign(from || 1) * (0.55 + rand() * 0.45) : from * (0.3 + rand() * 0.4);
            span = 1.2 + rand() * 0.8;
            wait = 7 + rand() * 13;
            t = 0;
          }
        }
        const u = t * t * t * (t * (t * 6 - 15) + 10);
        return from + (to - from) * u;
      },
    };
  }

  // Where an idle person looks. With someone in front of them they hold eye
  // contact for a few seconds, glance away, and come back. Alone, they look
  // around the room. `subject` and `rest` are {yaw, pitch} in the body's own
  // frame; the returned target is in the same frame.
  function attention(rand) {
    let mode = 'rest', left = 0.4 + rand() * 1.2;
    const aim = { yaw: 0, pitch: 0 };
    return {
      get mode() { return mode; },
      // `engaged` is true while speaking: the eyes then stay on the
      // subject, apart from short breaks, or look straight ahead when
      // there is nobody in view to speak to.
      step(dt, { subject = null, rest = null, down = 0.32, engaged = false } = {}) {
        left -= dt;
        const seen = subject && Math.abs(subject.yaw) < 1.25 && subject.dist < 8;
        if (mode === 'subject' && !seen) left = 0;
        if (engaged && mode !== (seen ? 'subject' : 'rest')) left = Math.min(left, seen ? 0.5 : 0.2);
        if (left <= 0) {
          const near = seen && subject.dist < 3.6;
          const pick = rand();
          if (engaged && !seen) {
            mode = 'rest';
            left = 1.4 + rand() * 2;
          } else if (seen && mode !== 'subject' && (engaged || pick < (near ? 0.86 : 0.42))) {
            mode = 'subject';
            left = (near || engaged ? 2.2 : 1.4) + rand() * (near || engaged ? 3.4 : 1.8);
          } else if (mode === 'subject') {
            // Break eye contact downwards or a little to one side.
            mode = 'away';
            const side = rand() < 0.5 ? -1 : 1;
            if (rand() < 0.55) { aim.yaw = subject.yaw * 0.35 + side * rand() * 0.18; aim.pitch = down * (0.6 + rand() * 0.4); }
            else { aim.yaw = clamp(subject.yaw + side * (0.28 + rand() * 0.3), -0.75, 0.75); aim.pitch = rand() * 0.10; }
            left = 0.6 + rand() * 1.3;
          } else if (pick > 0.72 || mode === 'scan') {
            mode = 'rest';
            left = 1.4 + rand() * 3.2;
          } else {
            mode = 'scan';
            aim.yaw = (rand() * 2 - 1) * 0.62;
            aim.pitch = rand() < 0.3 ? down * (0.5 + rand() * 0.5) : -0.04 + rand() * 0.14;
            left = 1.2 + rand() * 2.6;
          }
        }
        if (mode === 'subject') return { yaw: subject.yaw, pitch: subject.pitch, mode };
        if (mode === 'rest') return { yaw: rest?.yaw || 0, pitch: rest?.pitch ?? 0.03, mode };
        return { yaw: aim.yaw, pitch: aim.pitch, mode };
      },
    };
  }

  // The eyes cover a small glance on their own. Past that the head turns,
  // but never all the way: the eyes keep the last part.
  function headShare(angle, dead = 0.09, share = 0.82) {
    const over = Math.abs(angle) - dead;
    return over <= 0 ? 0 : Math.sign(angle) * over * share;
  }

  // ---- speech -----------------------------------------------------------
  // Turns a line of text into mouth movement. Latin words are split into
  // syllables around their vowels, and each Chinese, Japanese or Korean
  // character is one syllable. Punctuation becomes a pause with the mouth
  // shut. The result is sampled by time, so the same line always moves the
  // same way.
  const VOWELS = { a: [1.0, 0.1], e: [0.58, 0], i: [0.36, 0], o: [0.78, 0.75], u: [0.42, 1], y: [0.40, 0] };
  const WORD = /[A-Za-z0-9'’]/;
  const isCJK = (c) => (c >= 0x3400 && c <= 0x9fff) || (c >= 0xf900 && c <= 0xfaff)
    || (c >= 0x3040 && c <= 0x30ff) || (c >= 0xac00 && c <= 0xd7af) || (c >= 0x20000 && c <= 0x2fa1f);
  const PAUSE = { ',': 1.3, ';': 1.3, ':': 1.3, '—': 1.3, '–': 1.3, '-': 0.5, '，': 1.3, '、': 1.0, '；': 1.3, '：': 1.3,
    '.': 2.0, '!': 2.0, '?': 2.0, '。': 2.0, '！': 2.0, '？': 2.0, '…': 2.2 };

  function syllables(text) {
    const out = [];
    const str = String(text ?? '');
    let gap = 0, fresh = true;
    const push = (unit) => { unit.gap = out.length ? gap : 0; gap = 0; out.push(unit); };
    for (let i = 0; i < str.length;) {
      const code = str.codePointAt(i), ch = String.fromCodePoint(code);
      if (isCJK(code)) {
        const h = Math.imul(code, 0x9e3779b1) >>> 0;
        push({ len: 1.12, open: 0.45 + ((h >>> 8) % 100) / 100 * 0.55, round: (h >>> 3) % 5 < 2 ? 0.6 : 0,
          onset: h % 7 === 0 ? 0 : 0.3, stress: fresh ? 1 : 0.35 });
        fresh = false;
        i += ch.length;
        continue;
      }
      if (WORD.test(ch)) {
        let j = i;
        while (j < str.length && WORD.test(str[j])) j++;
        const word = str.slice(i, j).toLowerCase().replace(/['’]/g, '');
        let groups = word.match(/[^aeiouy]*[aeiouy]+(?:[^aeiouy]+$)?/g) || [word];
        // A final silent e ("welcome", "please") is not a syllable.
        const last = groups[groups.length - 1];
        if (groups.length > 1 && /^[^aeiouy]+e$/.test(last) && !/le$/.test(word)) {
          groups = groups.slice(0, -2).concat(groups[groups.length - 2] + last);
        }
        groups.forEach((g, k) => {
          const v = g.match(/[aeiouy]/)?.[0];
          const [open, round] = VOWELS[v] || [0.6, 0];
          const first = g[0];
          push({
            len: /\d/.test(g) ? 1.5 * g.length : 1,
            open,
            round: /oo|ou|ow|w/.test(g) ? Math.max(round, 0.7) : round,
            onset: 'bmp'.includes(first) ? 0 : 'fvw'.includes(first) ? 0.15 : 0.3,
            stress: k === 0 && (fresh || word.length > 3) ? 1 : 0.35,
          });
          fresh = false;
        });
        i = j;
        gap += 0.3;
        continue;
      }
      if (PAUSE[ch]) { gap = Math.max(gap, PAUSE[ch]); fresh = PAUSE[ch] > 1; }
      else if (/\s/.test(ch)) gap = Math.max(gap, 0.3);
      i += ch.length;
    }
    return out;
  }

  const LEAD = 110, TAIL = 280;
  function speech(text, ms = 2600) {
    const units = syllables(text);
    const total = units.reduce((n, u) => n + u.len + u.gap, 0);
    // About 5.4 syllables a second, quicker if the line has to fit.
    const room = Math.max(400, ms - LEAD - TAIL);
    const per = total ? clamp(room / total, 105, 185) : 185;
    const keys = [{ t: 0, open: 0, round: 0 }];
    const beats = [];
    let t = LEAD;
    for (const u of units) {
      if (u.gap > 0.6) {
        keys.push({ t: t + Math.min(70, u.gap * per * 0.3), open: 0, round: 0 });
        keys.push({ t: t + u.gap * per - 40, open: 0, round: 0 });
      }
      t += u.gap * per;
      const d = u.len * per;
      const peak = u.open * (0.56 + 0.44 * u.stress);
      keys.push({ t, open: peak * u.onset, round: u.round });
      keys.push({ t: t + d * 0.45, open: peak, round: u.round });
      keys.push({ t: t + d, open: peak * 0.32, round: u.round * 0.6 });
      if (u.stress >= 1) beats.push(t + d * 0.45);
      t += d;
    }
    keys.push({ t: t + 90, open: 0, round: 0 });
    const end = t + 90;
    let cursor = 0;
    const said = String(text ?? '').trim();
    return {
      dur: end, beats, count: units.length,
      question: /[?？]$/.test(said), exclaim: /[!！]$/.test(said),
      at(time) {
        if (!(time > 0) || time >= end) return { open: 0, round: 0, talking: 0 };
        if (keys[cursor].t > time) cursor = 0;
        while (cursor < keys.length - 2 && keys[cursor + 1].t <= time) cursor++;
        const a = keys[cursor], b = keys[cursor + 1];
        const u = smooth((time - a.t) / Math.max(1, b.t - a.t));
        return {
          open: a.open + (b.open - a.open) * u,
          round: a.round + (b.round - a.round) * u,
          talking: smooth(time / 160) * smooth((end - time) / 220),
        };
      },
      // Emphasis around each stressed syllable, 0 to 1. Drives the small
      // head dip and brow lift that go with a spoken beat.
      stress(time) {
        let v = 0;
        for (const beat of beats) {
          const d = (time - beat) / 150;
          if (d > -2.2 && d < 2.2) v = Math.max(v, Math.exp(-d * d));
        }
        return v;
      },
    };
  }

  // ---- walking ----------------------------------------------------------
  // Distance covered along a walk as a fraction of the whole, for t in 0..1.
  // A person takes a step or two to reach walking pace and shortens the
  // last ones. `ramp` is the fraction of the time spent on each.
  function paceProgress(t, ramp = 0.22) {
    t = clamp(t, 0, 1);
    const r = clamp(ramp, 0.001, 0.5), peak = 1 / (1 - r);
    if (t < r) return peak * t * t / (2 * r);
    if (t > 1 - r) { const k = 1 - t; return 1 - peak * k * k / (2 * r); }
    return peak * (t - r / 2);
  }
  // The same walk's speed, as a fraction of its cruising speed.
  function paceSpeed(t, ramp = 0.22) {
    t = clamp(t, 0, 1);
    const r = clamp(ramp, 0.001, 0.5);
    return t < r ? t / r : t > 1 - r ? (1 - t) / r : 1;
  }

  // First-person stride. `speed` is metres a second. The view dips once per
  // footfall and sways once per stride, both scaled by how fast the player
  // is really moving, so starting and stopping ease in and out. The eye is
  // lowest as a foot lands and highest over the standing leg; `step` is
  // true on the frame a foot lands, which is when the footstep sounds.
  function stride(state, dt, speed, cruise = 3.2) {
    const pace = clamp(speed / cruise, 0, 2);
    state.amp += (Math.min(1, pace) - state.amp) * (1 - Math.exp(-dt * (pace > state.amp ? 9 : 6)));
    const rate = 1.85 + 0.62 * Math.min(1.6, pace);          // footfalls a second
    const before = state.phase;
    if (pace > 0.04) state.phase += dt * rate;
    else {
      // Come to rest on the nearest footfall, never mid-air.
      const target = Math.round(state.phase);
      state.phase += (target - state.phase) * (1 - Math.exp(-dt * 10));
    }
    const p = state.phase * Math.PI;
    const a = state.amp;
    return {
      y: (Math.abs(Math.sin(p)) - 0.5) * 0.021 * a,
      x: Math.sin(p) * 0.011 * a,
      roll: Math.sin(p) * 0.0042 * a,
      pitch: Math.sin(p * 2) * 0.0026 * a,
      step: pace > 0.04 && Math.floor(state.phase) !== Math.floor(before),
    };
  }
  const strideState = () => ({ phase: 0, amp: 0 });

  // Arrival: a short forward sway that dies away after the feet stop.
  function settle(t, span = 0.9) {
    if (!(t > 0) || t >= span) return 0;
    const u = t / span;
    return Math.sin(u * Math.PI * 2.2) * Math.exp(-u * 3.4) * (1 - u);
  }

  C.humanize = { clamp, smooth, hash, rng, noise, spring, blinker, breath, shifter, attention, headShare,
    syllables, speech, paceProgress, paceSpeed, stride, strideState, settle, BLINK };
})();
