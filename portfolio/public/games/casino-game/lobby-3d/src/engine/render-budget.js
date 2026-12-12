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

  C.renderBudget = { profile, device, pixelRatio, clock, visibility };
})();
