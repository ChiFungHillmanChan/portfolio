(() => {
  const C = (globalThis.CASINO ??= {});

  // Keep the phone rotation prompt independent of the graphics budget.
  // An iPad with a trackpad can report a fine primary pointer.
  function profile(shortSide, coarse, touches) {
    const touch = coarse || (touches > 1 && shortSide <= 1100);
    if (touch && shortSide <= 600) return { mobile: true, phone: true, pixels: 640000, ratio: 1.5 };
    if (touch) return { mobile: true, phone: false, pixels: 1680000, ratio: 1.35 };
    return { mobile: false, phone: false, pixels: 2800000, ratio: 1.75 };
  }

  function device() {
    return profile(Math.min(screen.width, screen.height), matchMedia('(pointer: coarse)').matches,
      navigator.maxTouchPoints);
  }

  function pixelRatio(budget, w, h, dpr) {
    return Math.min(dpr, budget.ratio, Math.sqrt(budget.pixels / Math.max(1, w * h)));
  }

  // Every light is worked out for every pixel, though most of them do not
  // reach it. three has already found a colour of zero for those, so leave
  // out the reflection: it would add nothing. The same goes for a surface
  // that faces away from the light.
  const lit = 'RE_Direct( directLight, geometry, material, reflectedLight );';
  THREE.ShaderChunk.lights_fragment_begin = THREE.ShaderChunk.lights_fragment_begin.replaceAll(lit,
    'if ( directLight.visible && dot( geometry.normal, directLight.direction ) > 0.0 ) { ' + lit + ' }');

  // The budget suits the kind of device. This suits the device itself: when
  // the picture keeps coming late, draw it with fewer pixels. Only as long
  // as that helps, for a busy processor or a phone that saves its battery
  // is not made faster by a softer picture.
  const LOWEST = 0.6, STEP = 0.85, WINDOW = 45;
  function governor() {
    let scale = 1, late = 0, work = 0, count = 0;
    let from = null;         // where the descent began, and how late it was there
    let hopeless = false, raised = false, calm = 0, failures = 0;
    const restart = () => { late = work = count = 0; };
    const down = () => { scale = Math.max(LOWEST, scale * STEP); calm = 0; return true; };
    function judge(lateness, busy, brisk) {
      const slow = lateness > 1.3;
      if (raised) {
        raised = false;
        if (slow) { failures++; return down(); }
      }
      if (!slow) {
        from = null;
        // Try a sharper picture now and then, but only while it moves at
        // the full rate, and less and less often when it did not last.
        if (!brisk || scale === 1 || failures > 2 || lateness > 1.08 || busy > 0.6) return false;
        if (++calm < 14 * (failures + 1)) return false;
        scale = Math.min(1, scale / STEP); raised = true; calm = 0;
        return true;
      }
      if (hopeless) return false;
      if (busy < 0.7) {
        // A screen shows whole refreshes only, so one step may change
        // nothing yet. Go on to the end before calling it useless.
        if (!from || lateness < from.lateness * 0.92) from = { lateness, scale };
        if (scale > LOWEST) return down();
      }
      if (!from || from.scale === scale) return false;
      scale = from.scale; from = null; hopeless = true;
      return true;
    }
    return {
      get scale() { return scale; },
      restart,
      // Interval, period and processor time in ms; true for a new scale.
      sample(interval, period, cpu) {
        // A stall is loading, or a hidden tab. It says nothing about pixels.
        if (interval > 250) { restart(); return false; }
        late += Math.min(4, interval / period); work += Math.min(4, cpu / period);
        if (++count < WINDOW) return false;
        const lateness = late / count, busy = work / count;
        restart();
        return judge(lateness, busy, period < 20);
      },
    };
  }

  // One submission per display refresh at most. Carry fractional time so
  // a 120 Hz display or a slightly early frame doesn't halve the cadence.
  function clock() {
    let due = 0, previous = null, lastRate = 0;
    return (now, active, reduced) => {
      const hz = active ? 60 : reduced ? 12 : 30;
      const period = 1000 / hz;
      if (hz === lastRate && now + 0.6 < due) return null;
      if (hz !== lastRate || now - due >= period) due = now;
      lastRate = hz;
      due += period;
      const dt = previous === null ? 0 : Math.min(0.05, Math.max(0, now - previous) / 1000);
      previous = now;
      return dt;
    };
  }

  // Fixed world bounds include stools, plaques, attendants and the full
  // wheel. One frustum test discards the entire station, including r149
  // instanced meshes which otherwise submit even when behind the camera.
  function visibility() {
    const groups = [];
    const clip = new THREE.Matrix4(), frustum = new THREE.Frustum();
    function register(group, halfWidth, halfDepth, height = 3.5) {
      group.updateMatrixWorld(true);
      const box = new THREE.Box3(new THREE.Vector3(-halfWidth, -0.05, -halfDepth),
        new THREE.Vector3(halfWidth, height, halfDepth)).applyMatrix4(group.matrixWorld);
      // Station roots do not move. Dealers, chips and hands beneath them
      // keep their own automatic transforms while the group is on screen.
      group.matrixAutoUpdate = false;
      // Only permanent detail meshes opt in. Dynamic visibility (cards,
      // markers, held chips, bubbles) stays with its animation owner.
      const details = [];
      group.traverse(node => { if (node.userData.closeDetail) details.push(node); });
      groups.push({ group, box, details, close: true });
    }
    function update(camera) {
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      for (const entry of groups) {
        const { group, box } = entry;
        const shown = !!group.userData.seated || frustum.intersectsBox(box);
        if (shown !== group.visible) {
          group.visible = shown;
          group.matrixWorldAutoUpdate = shown;
          if (shown) group.matrixWorldNeedsUpdate = true;
        }
        if (!shown || !entry.details.length) continue;
        // A one-metre band prevents repeated toggling at the boundary.
        const near = group.userData.seated || group.userData.service?.busy
          || camera.position.distanceToSquared(group.position) < (entry.close ? 144 : 121);
        if (near !== entry.close) {
          entry.close = near;
          for (const detail of entry.details) detail.visible = near;
        }
      }
    }
    return { register, update };
  }

  C.renderBudget = { profile, device, pixelRatio, governor, clock, visibility };
})();
