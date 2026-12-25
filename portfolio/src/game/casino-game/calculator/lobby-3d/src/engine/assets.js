(() => {
  const C = (globalThis.CASINO ??= {});

  // ---------- canvas texture ----------
  function canvasTexture(w, h, draw) {
    const cv = document.createElement('canvas');
    // Preserve logical print coordinates and ray targets while keeping
    // the large felt and number-ring maps close to their display size.
    const scale = w >= 2048 && C.app?.IS_MOBILE ? (C.app.IS_PHONE ? 0.625 : 0.75) : 1;
    cv.width = Math.round(w * scale); cv.height = Math.round(h * scale);
    const ctx = cv.getContext('2d');
    if (scale !== 1) ctx.scale(cv.width / w, cv.height / h);
    draw(ctx);
    const tx = new THREE.CanvasTexture(cv);
    tx.encoding = THREE.sRGBEncoding;
    tx.anisotropy = 4;
    return tx;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // ---------- dealer speech bubble ----------
  // Shared dealer speech bubble: sprite on `group`, auto-removed after ms.
  // mouthPulse(t) is optional — procedural rig scales its mouth mesh each
  // tick, GLB characters do a subtle head bob instead. Calling it with t=0
  // at cleanup doubles as the "reset to neutral" step (sin(0)=0), so no
  // separate reset hook is needed. Bubble/token bookkeeping is per-group
  // (group.userData._bubble, a module-local Map keyed by group.uuid) since
  // this single function now serves every dealer group, procedural or GLB.
  const mouthTokens = new Map();
  function speechBubbleOn(app, group, text, { ms = 2600, mouthPulse = null } = {}) {
    const prevBubble = group.userData._bubble;
    if (prevBubble) { group.remove(prevBubble.sprite); prevBubble.dispose(); group.userData._bubble = null; }
    const lines = C.gestures.wrapLines(text, 18);
    const PW = 512, LH = 88, PH = lines.length * LH + 72;
    const tx = canvasTexture(PW, PH, (ctx) => {
      ctx.clearRect(0, 0, PW, PH);
      ctx.fillStyle = 'rgba(16,13,9,0.88)';
      roundRect(ctx, 6, 6, PW - 12, PH - 30, 26);
      ctx.fill();
      ctx.strokeStyle = '#c9a227'; ctx.lineWidth = 5;
      roundRect(ctx, 6, 6, PW - 12, PH - 30, 26);
      ctx.stroke();
      ctx.beginPath();                       // tail
      ctx.moveTo(PW / 2 - 22, PH - 26); ctx.lineTo(PW / 2, PH - 2); ctx.lineTo(PW / 2 + 22, PH - 26);
      ctx.closePath();
      ctx.fillStyle = 'rgba(16,13,9,0.88)'; ctx.fill();
      ctx.fillStyle = '#f0d878';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `600 56px 'Segoe UI', system-ui, sans-serif`;
      lines.forEach((ln, i) => ctx.fillText(ln, PW / 2, 44 + LH / 2 + i * LH));
    });
    const mat = new THREE.SpriteMaterial({ map: tx, transparent: true, depthTest: false, fog: false });
    const sprite = new THREE.Sprite(mat);
    const W = 0.95, SH = W * PH / PW;
    const baseY = 1.62 + 0.35 + SH / 2;
    sprite.scale.set(W, SH, 1);
    sprite.position.set(0, baseY, 0);
    sprite.renderOrder = 5;
    // pop-in + idle bob (driven from the frame hook below; REDUCED keeps
    // the bubble static at full size) — a bubble that just appears reads
    // as a label, one that pops and floats reads as someone talking
    if (!app.REDUCED) sprite.scale.set(W * 0.01, SH * 0.01, 1);
    group.add(sprite);
    const bubble = { sprite, dispose: () => { mat.map.dispose(); mat.dispose(); } };
    group.userData._bubble = bubble;
    group.matrixWorldAutoUpdate = true;   // even above somebody who is resting

    const key = group.uuid;
    const token = (mouthTokens.get(key) || 0) + 1;
    mouthTokens.set(key, token);
    const gen = app.roomGen;
    return new Promise((resolve) => {
      const t0 = performance.now();
      const cleanup = () => {
        mouthPulse && mouthPulse(0);
        if (group.userData._bubble === bubble) { group.remove(sprite); bubble.dispose(); group.userData._bubble = null; }
        resolve();
      };
      if (app.REDUCED) { setTimeout(cleanup, ms); return; }
      const hook = () => {
        if (mouthTokens.get(key) !== token || app.roomGen !== gen) { app.offFrame(hook); return cleanup(); }
        const t = (performance.now() - t0);
        // pop-in over the first 220ms (outBack overshoot), then a gentle
        // float so the bubble keeps living while its dealer talks
        const k = C.tween.easings.outBack(Math.min(1, t / 220));
        sprite.scale.set(W * Math.max(0.01, k), SH * Math.max(0.01, k), 1);
        sprite.position.y = baseY + Math.sin(t / 420) * 0.018;
        mouthPulse && mouthPulse(t);
        if (t >= ms) { app.offFrame(hook); cleanup(); }
      };
      hook.cancel = () => { app.offFrame(hook); cleanup(); };
      app.onFrame(hook);
    });
  }

  // Cancel any in-flight bubble on `group`: bumps its mouthTokens entry so
  // the active bubble's frame hook (running in speechBubbleOn's Promise
  // above) sees a stale token on its next tick and runs its own cleanup path
  // (sprite removed, mouthPulse(0), promise resolved). This is the same
  // idiom stop() already uses for arms/head/body tokens — mouth just lives
  // in a different (module-local, group-keyed) map since the bubble helper
  // is shared across the procedural rig and GLB character impls.
  function stopBubble(group) {
    const key = group.uuid;
    mouthTokens.set(key, (mouthTokens.get(key) || 0) + 1);
  }

  // ---------- materials ----------
  function feltMaterial(color = '#0b5d3b') {
    const tx = canvasTexture(512, 512, (ctx) => {
      ctx.fillStyle = color; ctx.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 4000; i++) {
        ctx.fillStyle = `rgba(255,255,255,${Math.random() * 0.03})`;
        ctx.fillRect(Math.random() * 512, Math.random() * 512, 1, 1);
      }
      const g = ctx.createRadialGradient(256, 256, 60, 256, 256, 360);
      g.addColorStop(0, 'rgba(255,255,255,0.05)');
      g.addColorStop(1, 'rgba(0,0,0,0.18)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 512, 512);
    });
    return new THREE.MeshStandardMaterial({ map: tx, roughness: 0.95, metalness: 0 });
  }

  // The same finish recurs on table bases, plaques and trim. Keep one
  // grain canvas per finish, but let each prop tune its own gloss.
  const woodPrints = new Map();
  function woodGrain(color) {
    if (woodPrints.has(color)) return woodPrints.get(color);
    const tx = C.assets.canvasTexture(256, 256, (ctx) => {
      ctx.fillStyle = color; ctx.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 60; i++) {
        const x = Math.random() * 256;
        ctx.strokeStyle = `rgba(0,0,0,${0.05 + Math.random() * 0.12})`;
        ctx.lineWidth = 1 + Math.random() * 2;
        ctx.beginPath();
        ctx.moveTo(x + (Math.random() * 6 - 3), 0);
        ctx.bezierCurveTo(x + (Math.random() * 10 - 5), 85, x + (Math.random() * 10 - 5), 170, x + (Math.random() * 6 - 3), 256);
        ctx.stroke();
      }
      const g = ctx.createLinearGradient(0, 0, 256, 0);
      g.addColorStop(0, 'rgba(255,220,180,0.06)');
      g.addColorStop(0.5, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(255,220,180,0.06)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
    });
    tx.wrapS = tx.wrapT = THREE.RepeatWrapping;
    if (woodPrints.size < 16) woodPrints.set(color, tx);
    return tx;
  }

  function woodMaterial(color = '#4a2c17') {
    return new THREE.MeshStandardMaterial({ map: woodGrain(color), roughness: 0.55, metalness: 0.05 });
  }

  function goldMaterial() {
    return new THREE.MeshStandardMaterial({ color: '#c9a227', metalness: 0.85, roughness: 0.25 });
  }

  // Print the cloth grain into the cached layout, so it softens the ink as
  // well as the ground. The tile keeps the cost independent of table count.
  function clothGrain(ctx, w, h) {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 128;
    const brush = tile.getContext('2d');
    for (let y = 0; y < 128; y += 2) {
      for (let x = y % 4; x < 128; x += 4) {
        brush.fillStyle = Math.random() > 0.52 ? '#fff4d7' : '#00110e';
        brush.globalAlpha = Math.random() * 0.11;
        brush.fillRect(x, y, 3, 1);
      }
    }
    ctx.fillStyle = ctx.createPattern(tile, 'repeat');
    ctx.fillRect(0, 0, w, h);
  }

  // Waxed oxblood armrest. UVs run along the rail, with one repeat every
  // ~20 cm. Keep the small pebble texture shared between identical tables.
  let armrest = null;
  function armrestMaterial() {
    if (armrest) return armrest;
    const map = C.assets.canvasTexture(256, 128, (ctx) => {
      ctx.fillStyle = '#392022'; ctx.fillRect(0, 0, 256, 128);
      for (let i = 0; i < 6400; i++) {
        const x = Math.random() * 256, y = Math.random() * 128;
        ctx.fillStyle = 'rgba(13,7,3,.23)'; ctx.fillRect(x, y, 2, 1.4);
        ctx.fillStyle = 'rgba(244,195,151,.06)'; ctx.fillRect(x, y + 1, 2, 1);
      }
    });
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    armrest = new THREE.MeshStandardMaterial({ map, roughness: 0.54 });
    return armrest;
  }

  // Stock in a slotted tray. Composite the edge prints at varying
  // rotations along each roll, using one mesh per denomination.
  // Wager and payout chips are still individual, independently movable chips.
  const rackTemplates = new Map();
  function makeDealerRack(values, depth) {
    // These two layouts are fixed for the lifetime of the floor. Clone
    // the object transforms while sharing each roll's composited print.
    const key = depth + '/' + values.join(',');
    if (rackTemplates.has(key)) return rackTemplates.get(key).clone();
    const bank = new THREE.Group();
    const capacity = Math.floor((depth - 0.023) / C.chips.CHIP_H);
    bank.userData.capacity = capacity;
    const base = new THREE.MeshStandardMaterial({ color: '#181519', metalness: 0.23, roughness: 0.42 });
    const trim = new THREE.MeshStandardMaterial({ color: '#be965d', roughness: 0.38, metalness: 0.57 });
    const width = values.length * 0.09;
    const part = (size, at, material) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
      mesh.position.set(...at);
      mesh.castShadow = mesh.receiveShadow = true;
      bank.add(mesh);
    };
    part([width + 0.02, 0.02, depth], [0, 0.01, 0], base);
    for (const end of [-1, 1]) {
      part([width + 0.02, 0.022, 0.008], [0, 0.031, end * (depth / 2 - 0.004)], base);
      part([width + 0.02, 0.003, 0.008], [0, 0.0435, end * (depth / 2 - 0.004)], trim);
    }
    const dividers = new THREE.InstancedMesh(new THREE.BoxGeometry(0.01, 0.031, depth - 0.016), trim, values.length + 1);
    const pose = new THREE.Matrix4();
    for (let i = 0; i < dividers.count; i++) {
      dividers.setMatrixAt(i, pose.makeTranslation(i * 0.09 - width / 2, 0.0355, 0));
    }
    dividers.userData.closeDetail = true;
    dividers.castShadow = dividers.receiveShadow = true;
    bank.add(dividers);
    values.forEach((value, i) => {
      const roll = C.chips.makeChip(value);
      const edge = roll.material[0].map;
      // The neutral counted plaque has four sides sharing one private
      // material. Round chips instead borrow a cached edge print.
      if (value != null) roll.material[0] = roll.material[0].clone();
      roll.material[0].map = C.assets.canvasTexture(128, 256, (ctx) => {
        for (let j = 0; j < capacity; j++) {
          const dx = (i * 7 + j * 13 + j * j * 2) % 16;
          const y = Math.round(256 * j / capacity), h = Math.round(256 * (j + 1) / capacity) - y;
          ctx.drawImage(edge.image, dx, y, 128, h);
          ctx.drawImage(edge.image, dx - 128, y, 128, h);
        }
      });
      if (value == null) edge.dispose();
      roll.scale.y = capacity - i % 3;
      roll.rotation.x = Math.PI / 2;
      const radius = value == null ? roll.geometry.parameters.depth / 2 : C.chips.CHIP_RADIUS;
      roll.position.set((i + 0.5) * 0.09 - width / 2, 0.02 + radius, 0);
      roll.userData.closeDetail = true;
      bank.add(roll);
    });
    if (rackTemplates.size < 2) rackTemplates.set(key, bank.clone());
    return bank;
  }

  // Each lane fills from the dealer toward the players. Only the exposed
  // end changes, so a carried bundle exactly replaces its part of the roll.
  function rackStock(bank) {
    const { CHIP_H } = C.chips, { capacity } = bank.userData;
    const back = -capacity * CHIP_H / 2;
    const slots = new Map();
    function show(roll, count) {
      roll.userData.count = count;
      roll.visible = count > 0;
      roll.position.z = back + count * CHIP_H / 2;
      const thickness = roll.geometry.parameters.height;
      roll.scale.y = Math.max(0, 1 + (count - 1) * CHIP_H / thickness);
      roll.material[0].map.repeat.y = count / capacity;
    }
    // Distance culling owns the group. Occupancy owns each roll's
    // visibility, including a slot that the dealer has just emptied.
    const stock = new THREE.Group();
    stock.userData.closeDetail = stock.userData.live = true;
    for (const roll of [...bank.children]) {
      if (!Object.hasOwn(roll.userData, 'value')) continue;
      delete roll.userData.closeDetail;
      stock.add(roll);
      // Share the printed canvas, but crop its texture independently
      // on each table. Keep the physical stripe pitch constant.
      const edge = roll.material[0], local = edge.clone();
      local.map = edge.map.clone();
      roll.material = roll.material.map(mat => mat === edge ? local : mat);
      show(roll, Math.floor(capacity * 2 / 3) - slots.size % 3);
      slots.set(roll.userData.value, roll);
    }
    bank.add(stock);
    function prepare(value, count, paying) {
      const roll = slots.get(value) || slots.get(null);
      // The rack depicts a working supply, not a limit on the bank.
      // Exchange with the reserve only when this bundle would not fit.
      const spare = Math.floor((capacity - count) / 2);
      if (paying && roll.userData.count < count) show(roll, count + spare);
      if (!paying && roll.userData.count + count > capacity) show(roll, spare);
      return roll;
    }
    return {
      capacity,
      locate(value, count, paying) {
        const roll = prepare(value, count, paying);
        const start = roll.userData.count - (paying ? count : 0);
        const p = roll.position;
        return { point: [bank.position.x + p.x, bank.position.y + p.y,
          bank.position.z + back + (start + 0.5) * CHIP_H] };
      },
      move(value, count, paying) {
        const roll = prepare(value, count, paying);
        show(roll, roll.userData.count + (paying ? -count : count));
      },
    };
  }

  function carpetMaterial(color = '#7a1f1f') {
    const tx = canvasTexture(256, 256, (ctx) => {
      ctx.fillStyle = color; ctx.fillRect(0, 0, 256, 256);
      ctx.strokeStyle = 'rgba(0,0,0,0.25)';
      ctx.lineWidth = 2;
      for (let y = -32; y < 288; y += 32) {
        ctx.beginPath();
        for (let x = -32; x <= 288; x += 32) {
          ctx.moveTo(x, y + 16); ctx.lineTo(x + 16, y); ctx.lineTo(x + 32, y + 16); ctx.lineTo(x + 16, y + 32); ctx.closePath();
        }
        ctx.stroke();
      }
      for (let i = 0; i < 3000; i++) {
        ctx.fillStyle = `rgba(0,0,0,${Math.random() * 0.06})`;
        ctx.fillRect(Math.random() * 256, Math.random() * 256, 1, 1);
      }
    });
    tx.wrapS = tx.wrapT = THREE.RepeatWrapping;
    tx.repeat.set(6, 6);
    return new THREE.MeshStandardMaterial({ map: tx, roughness: 0.9, metalness: 0 });
  }

  // ---------- stool ----------
  const SEAT_H = 0.075;
  let cushion = null;
  function makeCushion() {
    if (cushion) return cushion.clone();
    const map = C.assets.canvasTexture(256, 256, ctx => {
      const tone = ctx.createRadialGradient(128, 128, 20, 128, 128, 128);
      tone.addColorStop(0, '#5e3330'); tone.addColorStop(0.77, '#622f2e');
      tone.addColorStop(0.96, '#4d2426'); tone.addColorStop(1, '#34191a');
      ctx.fillStyle = tone; ctx.fillRect(0, 0, 256, 256);
      for (const x of [83, 173]) {
        for (const y of [83, 173]) {
          const tuft = ctx.createRadialGradient(x, y, 0, x, y, 32);
          tuft.addColorStop(0, '#93574b'); tuft.addColorStop(0.13, '#6d3732');
          tuft.addColorStop(0.15, '#271313'); tuft.addColorStop(1, '#32141800');
          ctx.fillStyle = tuft; ctx.fillRect(x - 32, y - 32, 64, 64);
        }
      }
      ctx.strokeStyle = '#b88a6a'; ctx.lineWidth = 0.9; ctx.setLineDash([3, 2]);
      ctx.beginPath(); ctx.arc(128, 128, 111, 0, Math.PI * 2); ctx.stroke();
      clothGrain(ctx, 256, 256);
    });
    // Shape the cover from its centre out over the rolled edge, indenting
    // the leather below each button. The top stays at the seat's eye datum.
    const radii = [0.04, 0.085, 0.114, 0.146, 0.185, 0.212, 0.225, 0.23, 0.23, 0.22];
    const drop = [0, 0.001, 0.002, 0.002, 0.004, 0.01, 0.019, 0.03, 0.059, SEAT_H];
    const geometry = new THREE.CylinderGeometry(1, 1, SEAT_H, 32, radii.length - 1);
    const { position, uv } = geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      const row = Math.round((0.5 - position.getY(i) / SEAT_H) * (radii.length - 1));
      const x = position.getX(i) * radii[row], z = position.getZ(i) * radii[row];
      const d = Math.hypot(Math.abs(x) - 0.081, Math.abs(z) - 0.081);
      const indent = row === radii.length - 1 ? 0 : Math.max(0, 0.012 - d * 0.24);
      position.setXYZ(i, x, SEAT_H / 2 - drop[row] - indent, z);
      uv.setXY(i, 0.5 + x / 0.46, 0.5 + z / 0.46);
    }
    geometry.computeVertexNormals();
    cushion = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map, roughness: 0.56 }));
    return cushion.clone();
  }

  function makeStool({ seatHeight = 0.52 } = {}) {
    const group = new THREE.Group();
    const seat = makeCushion();
    seat.position.y = seatHeight - SEAT_H / 2;
    seat.castShadow = true; seat.receiveShadow = true;
    group.add(seat);

    // Each leg is built to its own exact top/foot points (rather than a fixed
    // geometry rotated by a guessed angle), so it always spans exactly from
    // the seat underside down to the floor with no gap or overshoot.
    const legMat = steelMaterial();
    const topY = seatHeight - SEAT_H, topR = 0.15, footR = 0.19;
    const legs = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.02, 0.016, 1, 10), legMat, 4);
    const leg = new THREE.Object3D();
    for (let i = 0; i < 4; i++) {
      const angle = Math.PI / 4 + i * Math.PI / 2;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      const top = new THREE.Vector3(topR * cos, topY, topR * sin);
      const foot = new THREE.Vector3(footR * cos, 0, footR * sin);
      const dir = new THREE.Vector3().subVectors(foot, top);
      const len = dir.length();
      const mid = new THREE.Vector3().addVectors(top, foot).multiplyScalar(0.5);

      leg.scale.y = len;
      leg.position.copy(mid);
      leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      leg.updateMatrix(); legs.setMatrixAt(i, leg.matrix);
    }
    legs.castShadow = true; legs.receiveShadow = true; group.add(legs);
    const seam = new THREE.Mesh(new THREE.TorusGeometry(0.23, 0.003, 6, 32),
      new THREE.MeshStandardMaterial({ color: '#ba885c', roughness: 0.58, metalness: 0.38 }));
    seam.userData.closeDetail = true;
    seam.rotation.x = Math.PI / 2; seam.position.y = seatHeight - 0.055; group.add(seam);
    const rest = new THREE.Mesh(new THREE.TorusGeometry(0.175, 0.009, 6, 24), legMat);
    rest.rotation.x = Math.PI / 2; rest.position.y = seatHeight * 0.31; group.add(rest);
    return group;
  }

  // A row of seats has four distinct surfaces, regardless of seat count.
  // Use the same transforms as a standalone stool, including the four splayed
  // leg matrices. A ray through any seat still hits its owning table.
  let stoolParts;
  function makeStools(centres) {
    if (!stoolParts) stoolParts = makeStool().children;
    return makeRow(stoolParts, centres.map(([x, z]) => [x, 0, z]));
  }

  // Each centre supplies an [x, y, z] position and optional uniform scale.
  // Group at table scale so each row shares its parent's visibility.
  function makeRow(parts, centres) {
    const row = new THREE.Group();
    const matrix = new THREE.Matrix4(), origin = new THREE.Matrix4(), size = new THREE.Vector3();
    for (const part of parts) {
      const count = part.isInstancedMesh ? part.count : 1;
      const batch = new THREE.InstancedMesh(part.geometry, part.material, centres.length * count);
      batch.castShadow = part.castShadow;
      batch.receiveShadow = part.receiveShadow;
      batch.renderOrder = part.renderOrder;
      batch.name = part.name;
      if (part.userData.closeDetail) batch.userData.closeDetail = true;
      part.updateMatrix();
      centres.forEach(([x, y, z, scale = 1], i) => {
        origin.makeTranslation(x, y, z).scale(size.setScalar(scale)).multiply(part.matrix);
        for (let j = 0; j < count; j++) {
          if (part.isInstancedMesh) {
            part.getMatrixAt(j, matrix);
            matrix.premultiply(origin);
          } else matrix.copy(origin);
          batch.setMatrixAt(i * count + j, matrix);
        }
      });
      row.add(batch);
    }
    return row;
  }

  // ---------- dealer / staff figure ----------
  // Returns a root Group whose userData.rig is a STABLE facade: procedural
  // rig first, GLB character swapped in when C.character assets arrive.
  // Call sites hold the facade reference — it never changes identity.
  function makeDealer(opts = {}) {
    const app = C.app;
    const root = new THREE.Group();
    let impl, procedural;
    let idleWanted = false;
    let procIdle = null;
    const facade = {
      play: (a, name, o) => impl.play(a, name, o),
      stop: (t) => impl.stop(t),
      say: (a, text, o) => impl.say(a, text, o),
      // Moves the lips to a line that is heard rather than shown in a bubble.
      speak: (a, text, o) => impl.speak?.(a, text, o) ?? Promise.resolve(),
      lookAt: (a, tgt) => impl.lookAt(a, tgt),
      setIdle: (a) => {
        idleWanted = true;
        const hook = impl.setIdle(a);
        if (impl === procedural) procIdle = hook;
        return hook;
      },
      get joints() { return impl.joints; },
      // World-space palm position for the current impl (GLB char exposes
      // `bones.handL/handR`; procedural rig exposes `joints.wristL/wristR`).
      // Used by baccarat-show.js (Task 8) + Task 9's prop-release sync.
      // Returns null when neither impl has the joint (shouldn't happen for
      // either rig, but keeps callers' existing-authored-fallback branch
      // reachable without a throw).
      handWorld: (side) => {
        const v = new THREE.Vector3();
        if (impl.bones?.['hand' + side]) return impl.bones['hand' + side].getWorldPosition(v);
        if (impl.joints?.['wrist' + side]) return impl.joints['wrist' + side].getWorldPosition(v);
        return null;
      },
      handContactWorld: (side) => impl.handContactWorld?.(side) ?? facade.handWorld(side),
      gripRake: (...args) => impl.gripRake(...args),
      walkTo: (a, target, options) => impl.walkTo?.(a, target, options) ?? Promise.resolve(),
      // The actual hand bone object (not just its world position) — Task 9
      // parents props (e.g. the roulette dolly) to it between an IK path's
      // grab/release events so they physically ride in the dealer's hand.
      // Procedural rig has no bone hierarchy for this, so it returns null;
      // callers gate on C.character.ready === 'ready' before using it, same
      // as every other GLB-only capability in this facade.
      handBone: (side) => impl.bones?.['hand' + side] ?? impl.joints?.['wrist' + side] ?? null,
      // Read-only view of the life layer (breathing, gaze, blink, speech)
      // and the face controls, for tools/motion-lab and tests.
      get life() { return impl.life ?? null; },
      get face() { return impl.face ?? null; },
    };
    if (app && !app.REDUCED) {
      C.character?.attach(app, root, opts, (charImpl) => {
        if (procedural) {
          procIdle?.cancel?.();
          procedural.dispose();
          procIdle = procedural = null;
        }
        impl = charImpl;
        if (idleWanted) impl.setIdle(app);
        // Shift-change walk (v2 spec): table dealers (opts.walkIn) walk in
        // along the pit lane the FIRST time the player gets near their
        // table this roomGen. GLB impl only — the procedural rig has no
        // walk cycle, and this whole branch never runs for it anyway.
        if (opts.walkIn && impl.walkIn) {
          const gen = app.roomGen;
          const wp = new THREE.Vector3();
          const watch = () => {
            if (app.roomGen !== gen) return app.offFrame(watch);
            const p = app.player;
            if (!p) return;
            root.getWorldPosition(wp);
            const dx = p.x - wp.x, dz = p.z - wp.z;
            // opts.walkIn is the world-space [dx, dz] entry offset picked by
            // the table builder (walkIn() falls back to a west pit-lane
            // entry when the legacy `true` comes through).
            if (dx * dx + dz * dz < 36) { app.offFrame(watch); impl.walkIn(opts.walkIn); }
          };
          watch.cancel = () => app.offFrame(watch);
          app.onFrame(watch);
        }
      });
    }
    // A preloaded character attaches synchronously. Only build the fallback
    // if loading is pending, disabled or failed.
    if (!impl) {
      impl = procedural = C.rig.makeHumanRig(opts);
      root.add(procedural.group);
    }
    root.userData.rig = facade;
    root.userData.idle = (a) => facade.setIdle(a);
    root.userData.lookToward = (a, worldTarget) => facade.lookAt(a, worldTarget);
    root.userData.headShake = (a) => facade.play(a, 'headShake');
    root.userData.dealGesture = (a, worldTarget, ms) =>
      facade.play(a, 'welcomeSweep', { refs: { target: worldTarget }, ms });
    return root;
  }

  // ---------- plaque ----------
  function makePlaque(lines) {
    const w = 0.5, h = 0.32, d = 0.03;
    const faceTx = canvasTexture(512, 328, (ctx) => {
      ctx.fillStyle = '#1a1208'; ctx.fillRect(0, 0, 512, 328);
      ctx.strokeStyle = '#c9a227'; ctx.lineWidth = 6;
      ctx.strokeRect(10, 10, 492, 308);
      ctx.lineWidth = 2;
      ctx.strokeRect(20, 20, 472, 288);
      ctx.fillStyle = '#f0d878';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const startY = 164 - (lines.length - 1) * 26;
      lines.forEach((line, i) => {
        ctx.font = i === 0 ? 'bold 42px Georgia, serif' : '26px Georgia, serif';
        ctx.fillText(line, 256, startY + i * 52);
      });
    });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#c9a227', metalness: 0.7, roughness: 0.3 });
    const faceMat = new THREE.MeshStandardMaterial({ map: faceTx, roughness: 0.4, metalness: 0.1 });
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d),
      [brassMat, brassMat, brassMat, brassMat, faceMat, brassMat]);
    box.position.y = 0.55 + h / 2;
    box.castShadow = true; box.receiveShadow = true;

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.55, 10), woodMaterial());
    pole.position.y = 0.275;
    pole.castShadow = true; pole.receiveShadow = true;

    const group = new THREE.Group();
    group.add(pole, box);
    return group;
  }

  // ---------- sign ----------
  function makeSign(text) {
    const upper = text.toUpperCase();
    const tx = canvasTexture(560, 144, (ctx) => {
      ctx.fillStyle = '#1a1208'; ctx.fillRect(0, 0, 560, 144);
      ctx.strokeStyle = '#c9a227'; ctx.lineWidth = 5;
      ctx.strokeRect(8, 8, 544, 128);
      ctx.fillStyle = '#f0d878';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      let fontSize = 60;
      ctx.font = `bold ${fontSize}px Georgia, serif`;
      // shrink until it fits the plate, with a floor so a pathological string can't spin forever.
      // ctx.font must be re-applied inside the loop -- measureText reads the CURRENT font,
      // so re-measuring without updating it first would just re-check the original size forever.
      while (ctx.measureText(upper).width > 560 - 40 && fontSize > 16) {
        fontSize -= 4;
        ctx.font = `bold ${fontSize}px Georgia, serif`;
      }
      ctx.shadowColor = '#f0d878'; ctx.shadowBlur = 18;
      ctx.fillText(upper, 280, 76);
    });
    const mat = new THREE.MeshStandardMaterial({
      map: tx, emissive: '#c9a227', emissiveMap: tx, emissiveIntensity: 0.9,
      roughness: 0.35, metalness: 0.4,
    });
    return new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.36), mat);
  }

  // ---------- v2 modern-casino materials ----------
  function carpetModern(base = '#15171e', accent = '#242838') {
    const tx = canvasTexture(256, 256, (ctx) => {
      ctx.fillStyle = base; ctx.fillRect(0, 0, 256, 256);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5;
      for (let y = 0; y <= 256; y += 32) {
        for (let x = 0; x <= 256; x += 32) {
          ctx.beginPath();
          ctx.moveTo(x + 16, y); ctx.lineTo(x + 32, y + 16);
          ctx.lineTo(x + 16, y + 32); ctx.lineTo(x, y + 16);
          ctx.closePath(); ctx.stroke();
          ctx.fillStyle = accent;
          ctx.beginPath(); ctx.arc(x + 16, y + 16, 1.6, 0, Math.PI * 2); ctx.fill();
        }
      }
      for (let i = 0; i < 2600; i++) {
        ctx.fillStyle = `rgba(0,0,0,${Math.random() * 0.08})`;
        ctx.fillRect(Math.random() * 256, Math.random() * 256, 1, 1);
      }
    });
    tx.wrapS = tx.wrapT = THREE.RepeatWrapping;
    tx.repeat.set(9, 6);
    return new THREE.MeshStandardMaterial({ map: tx, roughness: 0.95, metalness: 0 });
  }

  function marbleMaterial(base = '#c9ccd2') {
    const tx = canvasTexture(256, 256, (ctx) => {
      ctx.fillStyle = base; ctx.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 9; i++) {
        const x = Math.random() * 256;
        ctx.strokeStyle = `rgba(90,96,110,${0.10 + Math.random() * 0.14})`;
        ctx.lineWidth = 0.8 + Math.random() * 1.6;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.bezierCurveTo(x + 50 - Math.random() * 100, 85, x + 50 - Math.random() * 100, 170, x + 40 - Math.random() * 80, 256);
        ctx.stroke();
      }
      const g = ctx.createLinearGradient(0, 0, 256, 256);
      g.addColorStop(0, 'rgba(255,255,255,0.07)');
      g.addColorStop(1, 'rgba(0,0,0,0.06)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
    });
    tx.wrapS = tx.wrapT = THREE.RepeatWrapping;
    tx.repeat.set(5, 3);
    return new THREE.MeshStandardMaterial({ map: tx, roughness: 0.3, metalness: 0.08 });
  }

  const steelMaterial = () =>
    new THREE.MeshStandardMaterial({ color: '#9aa0a8', metalness: 0.85, roughness: 0.35 });

  const glassMaterial = (opacity = 0.16) =>
    new THREE.MeshStandardMaterial({
      color: '#aec7d4', transparent: true, opacity, roughness: 0.12, metalness: 0.3,
      side: THREE.DoubleSide, depthWrite: false,
    });

  // Unlit emissive strip — reads as an LED light source regardless of scene light.
  function ledStrip(color, w, h, d) {
    return new THREE.Mesh(new THREE.BoxGeometry(w, h, d),
      new THREE.MeshBasicMaterial({ color, fog: false }));
  }

  // Neon sign: glow-text canvas on a transparent plane + slim dark backing.
  // Double-sided so it reads from both aisle directions.
  function makeNeonSign(text, color = '#ffd27f', { w = 2.4, h = 0.6 } = {}) {
    const upper = text.toUpperCase();
    const PW = 1024, PH = Math.max(128, Math.round(1024 * h / w));
    const tx = canvasTexture(PW, PH, (ctx) => {
      ctx.clearRect(0, 0, PW, PH);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      let fs = Math.round(PH * 0.62);
      ctx.font = `600 ${fs}px 'Segoe UI', system-ui, sans-serif`;
      while (ctx.measureText(upper).width > PW - 90 && fs > 20) {
        fs -= 4;
        ctx.font = `600 ${fs}px 'Segoe UI', system-ui, sans-serif`;
      }
      ctx.shadowColor = color; ctx.shadowBlur = PH * 0.32;
      ctx.fillStyle = color;
      ctx.fillText(upper, PW / 2, PH / 2 + PH * 0.03);
      ctx.shadowBlur = PH * 0.10;
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = 0.85;
      ctx.fillText(upper, PW / 2, PH / 2 + PH * 0.03);
      ctx.globalAlpha = 1;
    });
    const group = new THREE.Group();
    const back = new THREE.Mesh(new THREE.BoxGeometry(w + 0.14, h + 0.1, 0.05),
      new THREE.MeshStandardMaterial({ color: '#0b0d12', roughness: 0.8, metalness: 0.3 }));
    group.add(back);
    const mat = new THREE.MeshBasicMaterial({ map: tx, transparent: true, fog: false, side: THREE.DoubleSide });
    const front = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    front.position.z = 0.032;
    const rear = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    rear.rotation.y = Math.PI;
    rear.position.z = -0.032;
    group.add(front, rear);
    return group;
  }

  // Tier-colored LED glow pad under a table: soft radial wash on the floor
  // that doubles as the proximity-highlight rig (setBright flips intensity).
  let glowTexture;
  function makeGlowPad(w, d, color) {
    glowTexture ??= C.assets.canvasTexture(128, 128, (ctx) => {
      const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 64);
      g.addColorStop(0, 'rgba(255,255,255,0.9)');
      g.addColorStop(0.55, 'rgba(255,255,255,0.5)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
    });
    const mat = new THREE.MeshBasicMaterial({
      map: glowTexture, color, transparent: true, opacity: 0.4, depthWrite: false, fog: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.015;
    mesh.renderOrder = 1;
    mesh.userData.setBright = (on) => { mat.opacity = on ? 0.95 : 0.4; };
    return mesh;
  }

  C.assets = {
    canvasTexture, roundRect, speechBubbleOn, stopBubble, feltMaterial, woodMaterial, goldMaterial, carpetMaterial,
    carpetModern, marbleMaterial, steelMaterial, glassMaterial, ledStrip, makeNeonSign,
    makeGlowPad, makeStool, makeStools, makeRow, makeDealer, makePlaque, makeSign,
    clothGrain, armrestMaterial, makeDealerRack, rackStock,
  };
})();
