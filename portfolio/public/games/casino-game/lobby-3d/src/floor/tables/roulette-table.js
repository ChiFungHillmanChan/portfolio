(() => {
  const C = (globalThis.CASINO ??= {});
  C.floor = C.floor || {};
  C.floor.tables = C.floor.tables || {};

  // European roulette table. Group origin is the rail centre at floor
  // level; +Z faces the players. The embedded game owns all outcomes.
  const RAIL_H = 0.82, FELT_Y = 0.84, STEP = (Math.PI * 2) / 37;
  const EU_WHEEL = C.roulettePhysics.EU_WHEEL;
  const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
  const GOLD_SOFT = 'rgba(239,205,149,.8)';

  const numFill = (n) => (n === 0 ? '#0a905d' : RED.has(n) ? '#bf1932' : '#11171d');

  // ---------- felt layout (racetrack + grid + dozens + columns) ----------
  // Racetrack number arrangement ported from the 2D game's render-racetrack.js:
  // EU wheel sequence rotated 3 positions so the ORPHELINS dividers center.
  const TRACK_TOP = [10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12];
  const TRACK_BOTTOM = [36, 13, 27, 6, 34, 17, 25, 2, 21, 4, 19, 15, 32];
  const TRACK_LEFT = [11, 30, 8, 23];   // bottom → top
  const TRACK_RIGHT = [35, 3, 26, 0];   // top → bottom

  function trackWedge(ctx, cx, cy, r0, r1, a0, a1, fill) {
    ctx.beginPath();
    ctx.arc(cx, cy, r0, a0, a1);
    ctx.arc(cx, cy, r1, a1, a0, true);
    ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
    ctx.strokeStyle = GOLD_SOFT; ctx.lineWidth = 1.5; ctx.stroke();
  }

  function stadiumPath(ctx, lcx, rcx, cy, r) {
    ctx.beginPath();
    ctx.moveTo(lcx, cy - r);
    ctx.lineTo(rcx, cy - r);
    ctx.arc(rcx, cy, r, -Math.PI / 2, Math.PI / 2);
    ctx.lineTo(lcx, cy + r);
    ctx.arc(lcx, cy, r, Math.PI / 2, Math.PI * 1.5);
    ctx.closePath();
  }

  // Printing and picking share the row widths, end wedges and sloping lines.
  function racetrackLayout(x0, x1, y0, h) {
    const r = h / 2, cy = y0 + r;
    const lcx = x0 + r, rcx = x1 - r;
    const outerR = r - 5, innerR = outerR - 40, gap = 2;
    const row = (numbers, y) => ({ numbers, y, step: (rcx - lcx + gap) / numbers.length });
    const top = row(TRACK_TOP, cy - outerR), bottom = row(TRACK_BOTTOM, cy + innerR);
    const divider = (above, below) => ({
      top: lcx + above * top.step - gap / 2,
      bottom: lcx + below * bottom.step - gap / 2,
    });
    return {
      r, cy, lcx, rcx, outerR, innerR, gap, top, bottom,
      left: TRACK_LEFT, right: TRACK_RIGHT,
      dividers: [divider(5, 3), divider(10, 6)],
      calls: [
        { value: 'tiers', name: 'Tiers', chips: 6 },
        { value: 'orphelins', name: 'Orphelins', chips: 5 },
        { value: 'voisins', name: 'Voisins du Zéro', chips: 9 },
      ],
    };
  }

  function drawRacetrack(ctx, track) {
    const { r, cy, lcx, rcx, outerR, innerR, gap, top, bottom, dividers, calls } = track;
    stadiumPath(ctx, lcx, rcx, cy, r);
    ctx.fillStyle = '#092d27'; ctx.fill();
    ctx.strokeStyle = '#d4b07a'; ctx.lineWidth = 3; ctx.stroke();

    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = 'bold 24px Georgia, serif';

    // curved end wedges
    const wedgeA = Math.PI / TRACK_LEFT.length;
    TRACK_LEFT.forEach((n, i) => {
      const a0 = Math.PI / 2 + i * wedgeA, a1 = a0 + wedgeA;
      trackWedge(ctx, lcx, cy, innerR, outerR, a0, a1, numFill(n));
      const mid = (a0 + a1) / 2, tr = (innerR + outerR) / 2;
      ctx.fillStyle = '#fff';
      ctx.fillText(String(n), lcx + tr * Math.cos(mid), cy + tr * Math.sin(mid));
    });
    TRACK_RIGHT.forEach((n, i) => {
      const a0 = -Math.PI / 2 + i * wedgeA, a1 = a0 + wedgeA;
      trackWedge(ctx, rcx, cy, innerR, outerR, a0, a1, numFill(n));
      const mid = (a0 + a1) / 2, tr = (innerR + outerR) / 2;
      ctx.fillStyle = '#fff';
      ctx.fillText(String(n), rcx + tr * Math.cos(mid), cy + tr * Math.sin(mid));
    });

    // straight rows
    const height = outerR - innerR;
    for (const { numbers, y, step } of [top, bottom]) {
      numbers.forEach((n, i) => {
        const x = lcx + i * step, w = step - gap;
        ctx.fillStyle = numFill(n); ctx.fillRect(x, y, w, height);
        ctx.strokeStyle = GOLD_SOFT; ctx.lineWidth = 1; ctx.strokeRect(x, y, w, height);
        ctx.fillStyle = '#fff'; ctx.fillText(String(n), x + w / 2, y + height / 2);
      });
    }

    // center call-bet sections (TIER | ORPHELINS | VOISINS DU ZERO)
    stadiumPath(ctx, lcx, rcx, cy, innerR);
    ctx.fillStyle = '#0c443b'; ctx.fill();
    ctx.strokeStyle = GOLD_SOFT; ctx.lineWidth = 1; ctx.stroke();

    ctx.strokeStyle = '#d4b07a'; ctx.lineWidth = 1.5;
    for (const d of dividers) {
      ctx.beginPath(); ctx.moveTo(d.top, cy - innerR); ctx.lineTo(d.bottom, cy + innerR); ctx.stroke();
    }
    const edges = [lcx, ...dividers.map(d => (d.top + d.bottom) / 2), rcx];
    calls.forEach(({ name, chips }, i) => {
      const cx = (edges[i] + edges[i + 1]) / 2;
      ctx.fillStyle = '#fff3d5'; ctx.font = 'bold 24px Georgia, serif';
      ctx.fillText(name.toUpperCase(), cx, cy - 11);
      ctx.fillStyle = '#edce93'; ctx.font = 'bold 19px Georgia, serif';
      ctx.fillText(chips + ' chips', cx, cy + 15);
    });
  }

  // Felt print geometry (canvas px + felt metres). Exposed as
  // C.floor.ROULETTE_FELT so the live-play bet mapping (roulette-map.js)
  // lands 3D chips on the exact printed cells.
  const FELT = {
    W: 1280, H: 640,            // canvas size
    FW: 3.28, FD: 1.48,         // felt top dimensions in metres
    LX: 150, RX: 1270,          // printed layout span (left strip = chip apron)
    ZERO_W: 80, COL_W: 120,     // zero column / "2 TO 1" boxes width
    GY: 194, ROW_H: 92,         // grid origin + row height (3 rows)
    ROW_GAP: 8, DOZEN_H: 52, EVEN_H: 52,
    TRACK_Y: 16, TRACK_H: 160,  // racetrack band
  };
  FELT.track = racetrackLayout(FELT.LX, FELT.RX, FELT.TRACK_Y, FELT.TRACK_H);
  FELT.numberCenter = (n) => {
    const cellW = (FELT.RX - FELT.COL_W - FELT.LX - FELT.ZERO_W) / 12;
    const px = n === 0 ? FELT.LX + FELT.ZERO_W / 2
      : FELT.LX + FELT.ZERO_W + (Math.floor((n - 1) / 3) + 0.5) * cellW;
    const py = FELT.GY + (n === 0 ? 1.5 : 2.5 - ((n - 1) % 3)) * FELT.ROW_H;
    return [(px / FELT.W - 0.5) * FELT.FW, (py / FELT.H - 0.5) * FELT.FD];
  };
  C.floor.ROULETTE_FELT = FELT;

  // Built once and shared — all four floor tables print the same layout.
  let feltTexture = null;
  function makeFeltLayoutTexture() {
    if (feltTexture) return feltTexture;
    // Print at twice the logical resolution. The meter mapping below and
    // the iframe bridge use the original logical grid, including the lines
    // on which corner, split, street and six-line wagers sit.
    feltTexture = C.assets.canvasTexture(FELT.W * 2, FELT.H * 2, (ctx) => {
      const { W, H, LX, RX, GY, ROW_H, ZERO_W, COL_W } = FELT;
      const gx = LX + ZERO_W, grx = RX - COL_W;
      const cellW = (grx - gx) / 12, bottom = GY + 3 * ROW_H;
      const DY = bottom + FELT.ROW_GAP, OY = DY + FELT.DOZEN_H + FELT.ROW_GAP;
      const cream = '#fff3d5', brass = '#e5c184';
      ctx.scale(2, 2);
      const dye = ctx.createRadialGradient(690, 310, 20, 700, 310, 720);
      dye.addColorStop(0, '#137059'); dye.addColorStop(0.72, '#0c5447'); dye.addColorStop(1, '#07342f');
      ctx.fillStyle = dye; ctx.fillRect(0, 0, W, H);
      const line = (x1, y1, x2, y2, color, width) => {
        ctx.strokeStyle = color; ctx.lineWidth = width;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      };
      const diamond = (cx, cy, w, h, fill) => {
        ctx.beginPath(); ctx.moveTo(cx, cy - h); ctx.lineTo(cx + w, cy);
        ctx.lineTo(cx, cy + h); ctx.lineTo(cx - w, cy); ctx.closePath();
        ctx.fillStyle = fill; ctx.fill();
        ctx.strokeStyle = brass; ctx.lineWidth = 1.25; ctx.stroke();
      };
      drawRacetrack(ctx, FELT.track);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';

      // Chamfered zero field, continuous split lines, type in individual
      // coloured lozenges. The cloth shows through between the pigments.
      ctx.beginPath(); ctx.moveTo(gx, GY); ctx.lineTo(LX + 22, GY);
      ctx.lineTo(LX, GY + 35); ctx.lineTo(LX, bottom - 35);
      ctx.lineTo(LX + 22, bottom); ctx.lineTo(gx, bottom); ctx.closePath();
      ctx.fillStyle = '#108862'; ctx.fill();
      ctx.strokeStyle = cream; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = cream; ctx.font = 'bold 48px Georgia, serif';
      ctx.fillText('0', LX + ZERO_W / 2, GY + ROW_H * 1.5);
      for (const y of [GY + 47, bottom - 47]) diamond(LX + ZERO_W / 2, y, 4, 8, brass);
      for (let i = 0; i < 3; i++) {
        const cy = GY + ROW_H * (i + 0.5);
        for (let j = 0; j < 12; j++) {
          const n = 3 * j + 3 - i;
          const cx = gx + cellW * (j + 0.5);
          ctx.beginPath(); ctx.ellipse(cx, cy, cellW * 0.406, ROW_H * 0.382, 0, 0, Math.PI * 2);
          ctx.fillStyle = numFill(n); ctx.fill();
          ctx.strokeStyle = 'rgba(240,211,159,.72)'; ctx.lineWidth = 1.2; ctx.stroke();
          ctx.fillStyle = '#fff9e8'; ctx.font = 'bold 36px Georgia, serif';
          ctx.fillText(String(n), cx, cy + 1);
        }
        ctx.fillStyle = 'rgba(0,24,22,.26)'; ctx.fillRect(grx, cy - ROW_H / 2, COL_W, ROW_H);
        ctx.fillStyle = cream; ctx.font = 'bold 23px Georgia, serif';
        ctx.fillText('2 to 1', grx + COL_W / 2, cy);
      }
      for (let i = 0; i <= 3; i++) line(gx, GY + i * ROW_H, RX, GY + i * ROW_H, cream, 1.9);
      for (let j = 0; j <= 12; j++) {
        const x = gx + cellW * j;
        line(x, GY, x, bottom, cream, 1.9);
        for (let i = 1; i <= 3; i++) diamond(x, GY + i * ROW_H, 3, 3, brass);
      }
      line(RX, GY, RX, bottom, cream, 1.9);

      for (const [labels, y, h] of [
        [['1st 12', '2nd 12', '3rd 12'], DY, FELT.DOZEN_H],
        [['1 – 18', 'EVEN', 'RED', 'BLACK', 'ODD', '19 – 36'], OY, FELT.EVEN_H],
      ]) {
        const width = (grx - gx) / labels.length;
        labels.forEach((label, i) => {
          const x = gx + width * i, cx = x + width / 2;
          ctx.fillStyle = 'rgba(0,24,22,.24)'; ctx.fillRect(x, y, width, h);
          ctx.strokeStyle = cream; ctx.lineWidth = 1.8;
          ctx.strokeRect(x, y, width, h);
          const colorBet = label === 'RED' || label === 'BLACK';
          if (colorBet) diamond(cx, y + h / 2, width * 0.47, h * 0.45, numFill(i === 2 ? 1 : 2));
          ctx.font = colorBet ? 'bold 15px Georgia, serif' : 'bold 25px Georgia, serif';
          ctx.fillStyle = cream; ctx.fillText(label, cx, y + h / 2 + 1);
        });
      }
      const cx = (gx + grx) / 2;
      for (const sign of [-1, 1]) {
        line(cx + sign * 125, 613, cx + sign * 452, 613, brass, 1);
        diamond(cx + sign * 115, 613, 6, 3, brass);
      }
      ctx.fillStyle = brass; ctx.font = 'bold 17px Georgia, serif';
      ctx.fillText('EUROPEAN ROULETTE', cx, 614);

      // Deterministic short yarn dashes give the inks the same woven nap
      // as the table, without the memory cost of a separate bump texture.
      let seed = 1898;
      const rand = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
      ctx.fillStyle = 'rgba(255,247,206,.09)';
      for (let i = 0; i < 67000; i++) ctx.fillRect(rand() * W, rand() * H, 1.2, 0.45);
      ctx.fillStyle = 'rgba(0,12,11,.12)';
      for (let i = 0; i < 67000; i++) ctx.fillRect(rand() * W, rand() * H, 0.45, 1.1);
    });
    feltTexture.anisotropy = 8;
    return feltTexture;
  }

  // Labels share the physical pocket angle; the narrow band sits outside
  // the recessed pockets, so the resting ball never covers the numeral.
  let numberTexture = null;
  function makeNumberRingTexture() {
    if (numberTexture) return numberTexture;
    numberTexture = C.assets.canvasTexture(2048, 2048, (ctx) => {
      ctx.scale(2, 2);
      ctx.fillStyle = '#111'; ctx.fillRect(0, 0, 1024, 1024);
      for (let i = 0; i < 37; i++) {
        ctx.beginPath();
        ctx.moveTo(512, 512);
        ctx.arc(512, 512, 512, i * STEP - STEP / 2, i * STEP + STEP / 2);
        ctx.closePath();
        ctx.fillStyle = numFill(EU_WHEEL[i]); ctx.fill();
        ctx.strokeStyle = 'rgba(240,216,120,.5)'; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.save();
        ctx.translate(512, 512); ctx.rotate(i * STEP); ctx.translate(472, 0);
        ctx.rotate(Math.PI / 2);
        ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = 'bold 43px Georgia, serif'; ctx.fillText(String(EU_WHEEL[i]), 0, 1);
        ctx.restore();
      }
    });
    numberTexture.anisotropy = 8;
    return numberTexture;
  }

  function brassMaterial() {
    return new THREE.MeshStandardMaterial({ color: '#e1b16a', roughness: 0.25, metalness: 0.49 });
  }

  // The bowl and the rotor have independent transforms. Batch only parts
  // fixed to the same parent, retaining a pickable mesh for each instance.
  function ringParts(parent, geometry, material, count, place) {
    const batch = new THREE.InstancedMesh(geometry, material, count);
    const pose = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      place(pose, i);
      pose.updateMatrix();
      batch.setMatrixAt(i, pose.matrix);
    }
    parent.add(batch);
    return batch;
  }

  function buildWheel(mount) {
    const P = C.roulettePhysics;
    const W = P.GEOMETRY;
    const gold = brassMaterial();
    const wood = C.assets.woodMaterial('#703d23');
    wood.roughness = 0.31;
    const ebony = C.assets.woodMaterial('#211512');
    ebony.roughness = 0.25;
    const dark = new THREE.MeshStandardMaterial({ color: '#171a16', roughness: 0.48, metalness: 0.2 });
    const rotor = new THREE.Group();
    rotor.name = 'roulette-rotor';
    mount.add(rotor);
    const lathe = (points, material, parent) => {
      const mesh = new THREE.Mesh(new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), 96), material);
      mesh.castShadow = true; mesh.receiveShadow = true; parent.add(mesh);
      return mesh;
    };
    const rimRing = (radius, tube, y, material, parent) => {
      const mesh = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 8, 96), material);
      mesh.userData.closeDetail = tube < 0.01;
      mesh.rotation.x = -Math.PI / 2; mesh.position.y = y;
      mesh.castShadow = true; parent.add(mesh);
      return mesh;
    };
    // A stationary bowl, inward-sloping apron and raised outer ball track.
    lathe([[0.735, -0.025], [0.745, 0.055], [0.743, 0.207], [0.729, 0.253],
      [0.708, 0.263], [0.691, 0.251], [0.680, W.trackFloor],
      [W.apronOuter, W.trackFloor], [W.apronInner, W.numberFloor]], wood, mount);
    rimRing(0.739, 0.007, 0.219, gold, mount);
    rimRing(0.742, 0.009, 0.120, ebony, mount);
    rimRing(0.721, 0.006, 0.260, gold, mount);
    rimRing(0.707, 0.004, 0.262, ebony, mount);
    rimRing(0.699, 0.002, 0.257, gold, mount);
    rimRing(0.682, 0.004, W.trackFloor + 0.004, gold, mount);
    rimRing(W.apronInner + 0.003, 0.003, W.numberFloor + 0.003, gold, mount);
    const track = new THREE.Mesh(new THREE.RingGeometry(W.apronOuter, 0.680, 96),
      new THREE.MeshStandardMaterial({ color: '#252720', roughness: 0.4, metalness: 0.12 }));
    track.rotation.x = -Math.PI / 2; track.position.y = W.trackFloor + 0.0003;
    track.receiveShadow = true; mount.add(track);
    const slope = Math.atan((W.trackFloor - W.numberFloor) / (W.apronOuter - W.apronInner));
    const diamonds = ringParts(mount, new THREE.OctahedronGeometry(0.025), gold, W.deflectorCount, (pose, i) => {
      const a = i * Math.PI * 2 / W.deflectorCount;
      pose.scale.set(i % 2 ? 0.66 : 1.15, 0.34, i % 2 ? 1.15 : 0.66);
      pose.rotation.set(0, -a, slope, 'YXZ');
      pose.position.set(W.deflectorRadius * Math.cos(a), P.surfaceHeight(W.deflectorRadius) + 0.002,
        W.deflectorRadius * Math.sin(a));
    });
    diamonds.castShadow = true;
    // The rotor has a raised central cone, 37 recessed pocket floors and
    // actual brass walls. The top of each wall meets the number band.
    lathe([[W.pocketOuter, W.numberFloor],
      [W.pocketOuter, W.pocketFloor], [W.pocketInner, W.pocketFloor],
      [W.pocketInner, 0.151], [0.313, 0.154], [0.31, 0.161], [0.28, 0.164],
      [0.10, 0.230], [0.02, 0.237]], wood, rotor);
    rimRing(0.312, 0.007, 0.159, ebony, rotor);
    rimRing(0.295, 0.0035, 0.164, gold, rotor);
    rimRing(0.280, 0.002, 0.165, gold, rotor);
    rimRing(0.137, 0.0025, 0.218, gold, rotor);
    rimRing(0.111, 0.009, 0.228, ebony, rotor);
    rimRing(0.094, 0.004, 0.236, gold, rotor);
    const ringMat = new THREE.MeshStandardMaterial({ map: makeNumberRingTexture(), roughness: 0.52, metalness: 0.08 });
    const numbers = new THREE.Mesh(new THREE.RingGeometry(W.numberInner, W.numberOuter, 148), ringMat);
    numbers.rotation.x = -Math.PI / 2; numbers.position.y = W.numberFloor + 0.0005;
    numbers.receiveShadow = true; rotor.add(numbers);
    const floorMats = {
      green: new THREE.MeshStandardMaterial({ color: '#0b6138', roughness: 0.58 }),
      red: new THREE.MeshStandardMaterial({ color: '#961b25', roughness: 0.58 }),
      black: dark,
    };
    // Use a sector centred at zero. The order, colour and boundaries all
    // come from the same EU sequence as the ball simulation.
    const sector = new THREE.RingGeometry(W.pocketInner, W.pocketOuter, 4, 1, -STEP / 2, STEP);
    for (const [color, material] of Object.entries(floorMats)) {
      const numbers = EU_WHEEL.filter(n => (n === 0 ? 'green' : RED.has(n) ? 'red' : 'black') === color);
      const floors = ringParts(rotor, sector, material, numbers.length, (pose, i) => {
        pose.rotation.set(-Math.PI / 2, -EU_WHEEL.indexOf(numbers[i]) * STEP, 0, 'YXZ');
      });
      floors.position.y = W.pocketFloor + 0.0003;
      floors.name = 'roulette-pockets-' + color;
      floors.userData.roulettePockets = numbers;
      floors.receiveShadow = true;
    }
    const sepGeo = new THREE.BoxGeometry(W.pocketOuter - W.pocketInner, W.separatorHeight, W.separatorWidth);
    const radius = (W.pocketInner + W.pocketOuter) / 2;
    const dividers = ringParts(rotor, sepGeo, gold, EU_WHEEL.length, (pose, i) => {
      const a = (i + 0.5) * STEP;
      pose.rotation.y = -a;
      pose.position.set(radius * Math.cos(a), 0, radius * Math.sin(a));
    });
    dividers.name = 'roulette-dividers';
    dividers.position.y = W.pocketFloor + W.separatorHeight / 2;
    dividers.castShadow = dividers.receiveShadow = true;
    rimRing(W.pocketInner, 0.003, W.pocketFloor + W.separatorHeight, gold, rotor);
    rimRing(W.pocketOuter, 0.002, W.numberFloor, gold, rotor);
    lathe([[0.084, 0.228], [0.084, 0.246], [0.073, 0.251], [0.065, 0.254],
      [0.042, 0.274], [0.033, 0.293], [0.033, 0.318], [0.045, 0.326],
      [0.045, 0.335], [0.019, 0.345]], gold, rotor);
    const spindle = new THREE.Mesh(new THREE.SphereGeometry(0.032, 24, 16), gold);
    spindle.position.y = 0.365; spindle.castShadow = true; rotor.add(spindle);
    const spoke = r => (pose, i) => {
      const a = i * Math.PI / 2;
      pose.rotation.set(0, -a, Math.PI / 2, 'YXZ');
      pose.position.set(r * Math.cos(a), 0.304, r * Math.sin(a));
    };
    ringParts(rotor, new THREE.CylinderGeometry(0.010, 0.014, 0.143, 14), gold, 4, spoke(0.102));
    const knobs = ringParts(rotor, new THREE.SphereGeometry(0.023, 16, 12), gold, 4, spoke(0.178));
    knobs.castShadow = true;
    const ball = new THREE.Mesh(new THREE.SphereGeometry(W.ballRadius, 20, 14),
      new THREE.MeshStandardMaterial({ color: '#fffbed', roughness: 0.21, metalness: 0.02 }));
    ball.name = 'roulette-ball'; ball.castShadow = true;
    mount.add(ball);
    const TAU = 2 * Math.PI;
    const PICKUP = -1.31;
    let nextDirection = 1;
    const at = (radius, angle, y) => new THREE.Vector3(radius * Math.cos(angle), y, radius * Math.sin(angle));
    const pickup = at(W.pocketRadius, PICKUP, W.pocketFloor + W.ballRadius);
    ball.position.copy(pickup);
    rotor.rotation.y = -PICKUP;

    // A short shutter exposure keeps the ivory ball legible at high speed.
    // Only render the translucent streak on the track, never instances of
    // the ball in neighbouring pockets.
    const streakTx = C.assets.canvasTexture(128, 32, ctx => {
      const grad = ctx.createLinearGradient(0, 0, 128, 0);
      grad.addColorStop(0, 'rgba(255,250,230,0)'); grad.addColorStop(1, 'rgba(255,250,230,.56)');
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.ellipse(64, 16, 64, 15, 0, 0, TAU); ctx.fill();
    });
    // Wrap the exposure around the circular track instead of drawing a
    // straight chord through the wood. The bright end touches the ball.
    const slices = 12;
    const streakArc = new THREE.RingGeometry(W.trackRadius - W.ballRadius * 0.9,
      W.trackRadius + W.ballRadius * 0.9, slices, 1, 0, 0.25);
    const points = streakArc.attributes.position;
    for (let i = 0; i < points.count; i++) {
      streakArc.attributes.uv.setXY(i, 1 - i % (slices + 1) / slices, i > slices ? 1 : 0);
    }
    const streak = new THREE.Mesh(streakArc,
      new THREE.MeshBasicMaterial({ map: streakTx, transparent: true, depthWrite: false }));
    streak.name = 'roulette-ball-streak';
    streak.visible = false; mount.add(streak);
    const axis = new THREE.Vector3();
    let activeHook = null, sound = null;
    const cancel = () => {
      activeHook?.cancel();
      activeHook = null; streak.visible = false;
      sound?.stop(); sound = null;
    };
    function roll(spin) {
      return new Promise((resolve) => {
        const start = performance.now();
        let resolved = false, previous = 0;
        const finish = () => {
          if (resolved) return;
          resolved = true; sound?.stop(); sound = null;
          resolve();
        };
        const hook = () => {
          const time = (performance.now() - start) / 1000;
          if (time >= spin.duration) {
            const coast = spin.coast(time - spin.duration);
            rotor.rotation.y = coast.wheelAngle;
            const angle = coast.ballAngle;
            ball.position.set(W.pocketRadius * Math.cos(angle), pickup.y, W.pocketRadius * Math.sin(angle));
            streak.visible = false;
            finish();
            if (coast.stopped) { C.app.offFrame(hook); activeHook = null; }
            return;
          }
          const s = spin.sample(time);
          rotor.rotation.y = s.wheelAngle;
          ball.position.set(s.x, s.y, s.z);
          // Rolling axis lies in the felt plane, perpendicular to travel.
          axis.set(Math.cos(s.ballAngle), 0, Math.sin(s.ballAngle));
          ball.rotateOnWorldAxis(axis, (time - previous) * s.ballVelocity * s.radius / W.ballRadius);
          previous = time;
          const speed = Math.abs(s.ballVelocity);
          streak.visible = s.phase === 'track' && speed > 4;
          if (streak.visible) {
            const span = Math.min(0.25, (speed - 4) / 55);
            for (let i = 0; i < points.count; i++) {
              const r = W.trackRadius + (i > slices ? 1 : -1) * W.ballRadius * 0.9;
              const a = span * (i % (slices + 1)) / slices;
              points.setXY(i, r * Math.cos(a), r * Math.sin(a));
            }
            points.needsUpdate = true;
            streak.scale.y = Math.sign(s.ballVelocity);
            streak.position.y = s.y;
            streak.rotation.set(-Math.PI / 2, 0, -s.ballAngle);
          }
        };
        hook.cancel = () => { C.app.offFrame(hook); finish(); };
        activeHook = hook; C.app.onFrame(hook);
      });
    }

    // Both hands and the rotor share the same clock. Before the grab the
    // ball remains in its physical pocket, then follows the palm until the
    // release event. There is no hand-independent flight across the bowl.
    async function spinTo(pocket, dealerRig, active, onLaunch, clearWheel) {
      cancel();
      const direction = nextDirection;
      const action = direction === 1 ? 'rouletteLaunch' : 'rouletteLaunchReverse';
      const path = C.handPaths?.PATHS[action];
      const launchAngle = -Math.PI / 2 + direction * (C.handPaths?.launchAngle ?? 0.35);
      const launch = at(W.trackRadius, launchAngle, W.trackFloor + W.ballRadius);
      const withHands = dealerRig && path && !C.app.REDUCED;
      const ms = withHands ? path.dur : 620;
      const grab = withHands ? path.hands.R.find(w => w.event === 'grab').at : 0;
      const release = withHands ? path.hands.R.find(w => w.event === 'release').at : 1;
      const contact = withHands ? path.hands.L.find(w => w.event === 'contact').at : 0.4;
      const pushEnd = withHands ? path.hands.L.find(w => w.ref === 'rack').at : 0.7;
      const seconds = ms / 1000;
      const drive = P.wheelDrive((pushEnd - contact) * seconds, (release - pushEnd) * seconds);
      const startAngle = Math.atan2(ball.position.z, ball.position.x);
      const turn = Math.atan2(Math.sin(startAngle - PICKUP), Math.cos(startAngle - PICKUP));
      const startY = rotor.rotation.y, baseY = startY + turn;
      const from = ball.position.clone();
      if (C.app.REDUCED) {
        rotor.rotation.y = baseY + (EU_WHEEL.indexOf(pocket) * STEP - PICKUP - baseY) % TAU;
        ball.position.copy(pickup);
        nextDirection = -direction;
        onLaunch?.(direction);
        return;
      }
      const spin = P.planTableSpin({ pocket, wheelAngle: baseY, lead: drive.lead, direction,
        launchAngle, seed: crypto.getRandomValues(new Uint32Array(1))[0] }, PICKUP);
      let rolling = null;
      const begin = () => {
        if (rolling || !active()) return;
        // Advance once per actual launch, never for a cancelled pickup.
        nextDirection = -direction;
        rotor.rotation.y = spin.sample(0).wheelAngle;
        ball.position.copy(launch);
        sound = C.sound?.ballSpin?.(spin.duration * 1000);
        rolling = roll(spin);
        onLaunch?.(direction);
      };
      const progress = t => {
        if (!active() || rolling) return;
        if (t < grab) {
          const f = Math.min(1, t / (grab * 0.88));
          const angle = turn * f * (2 - f);
          rotor.rotation.y = startY + angle;
          ball.position.copy(from).applyAxisAngle(axis.set(0, 1, 0), angle);
          return;
        }
        rotor.rotation.y = baseY + spin.initialWheelSpeed * drive.travel((t - contact) * seconds);
        const hand = withHands && dealerRig.handContactWorld?.('R');
        if (hand) {
          const contactPoint = mount.worldToLocal(hand.clone());
          // Keep the ball in the pinch throughout the fast stroke. Blending
          // toward the launch point would make it leave the fingers early.
          ball.position.copy(pickup).lerp(contactPoint, Math.min(1, (t - grab) / 0.055));
          ball.position.y = Math.max(ball.position.y, P.surfaceHeight(Math.hypot(ball.position.x, ball.position.z)) + W.ballRadius);
        } else {
          ball.position.lerpVectors(from, launch, t);
          ball.position.y += Math.sin(t * Math.PI) * 0.085;
        }
      };
      if (withHands) {
        const ref = v => mount.localToWorld(v.clone()).toArray();
        // Match the left palm's arc to the solved drive distance.
        const band = angle => ref(at(C.handPaths.bandRadius, angle, W.numberFloor + 0.008));
        const start = -1.04 + direction * 0.21;
        await dealerRig.play(C.app, action, {
          ms, refs: { shoe: ref(pickup), rim: ref(launch), target: band(start),
            rack: band(start - spin.initialWheelSpeed * drive.pushArc) },
          onProgress: progress, on: { release: begin },
        });
      } else {
        await new Promise(resolve => {
          const start = performance.now();
          const hook = () => {
            const t = Math.min(1, (performance.now() - start) / ms);
            progress(t);
            if (t === 1) hook.cancel();
          };
          hook.cancel = () => { C.app.offFrame(hook); activeHook = null; resolve(); };
          activeHook = hook; C.app.onFrame(hook);
        });
      }
      begin();
      // Clear the dealer's hands out of the sight line as the ball runs
      // around the rail, returning to the bank during the free spin.
      if (withHands && active()) await clearWheel();
      await rolling;
    }
    return { spinTo, cancel };
  }

  // ---------- tote board (history / statistics display) ----------
  // Portrait LED panel on a pole beside the wheel, modeled on real casino
  // roulette displays: recent numbers, limits, HIGH/LOW/ODD/EVEN split,
  // hot/cold numbers. All stats derive from one simulated spin history so
  // every figure on a board is self-consistent (and each table differs).
  function makeToteBoard(opts) {
    const limits = String(opts.limitsText || '').split(/[–-]/).map((s) => s.trim());
    const minTxt = limits[0] || opts.minChipLabel || '100';
    const maxTxt = limits[1] || '20,000';

    // REAL records only. The board starts empty (fresh session) and is fed
    // by roulette-live.js via userData.setStats — live spins at this table
    // plus the embedded game's Skip-100 simulations, computed with the 2D
    // game's own stats semantics (roulette-map.js#boardStats).
    let S = { total: 0, last: [], hot: [], cold: [], high: null, low: null, odd: null, even: null };

    const R = C.assets.roundRect;
    const drawBoard = (ctx) => {
      const stats = [
        { label: 'HIGH', v: S.high, hue0: '#8a5cf0', hue1: '#5b2fb8' },
        { label: 'LOW', v: S.low, hue0: '#ffc14d', hue1: '#d98a1a' },
        { label: 'ODD', v: S.odd, hue0: '#8a5cf0', hue1: '#5b2fb8' },
        { label: 'EVEN', v: S.even, hue0: '#ffc14d', hue1: '#d98a1a' },
      ];

      ctx.fillStyle = '#0b0e14'; ctx.fillRect(0, 0, 512, 896);
      ctx.strokeStyle = '#3a3f4a'; ctx.lineWidth = 4;
      ctx.strokeRect(6, 6, 500, 884);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';

      // left column: winning-number history, latest at top (larger cell);
      // 13 slots are always drawn — unfilled ones stay as dim empty frames
      const colX = 14, colW = 112;
      for (let i = 0; i < 13; i++) {
        const big = i === 0;
        const y = big ? 14 : 108 + (i - 1) * 59;
        const h = big ? 90 : 55;
        const n = S.last[i];
        const filled = n !== undefined;
        ctx.fillStyle = !filled ? '#12151c'
          : n === 0 ? '#12813f' : RED.has(n) ? '#b01218' : '#1c1f24';
        R(ctx, colX, y, colW, h, 6); ctx.fill();
        ctx.strokeStyle = filled ? '#454b57' : '#252a34'; ctx.lineWidth = 1.5;
        R(ctx, colX, y, colW, h, 6); ctx.stroke();
        ctx.fillStyle = filled ? '#fff' : '#3a4150';
        ctx.font = `bold ${big ? 56 : 32}px 'Segoe UI', system-ui, sans-serif`;
        ctx.fillText(filled ? String(n) : '–', colX + colW / 2, y + h / 2 + 2);
      }

      const rx = 140, rw = 358, rcx = rx + rw / 2;

      // header
      ctx.fillStyle = '#e8b54a';
      ctx.font = "bold 20px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText((opts.tierName || '').toUpperCase(), rcx, 28);
      ctx.fillStyle = '#d42026';
      ctx.font = "bold 42px Georgia, serif";
      ctx.fillText('ROULETTE', rcx, 66);

      // min bet panel + maximum bar
      ctx.fillStyle = '#e9e9e4';
      R(ctx, rx + 20, 92, rw - 40, 86, 8); ctx.fill();
      ctx.fillStyle = '#8a8a85';
      ctx.font = "bold 15px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText('MINIMUM BET', rcx, 112);
      ctx.fillStyle = '#c01218';
      ctx.font = "bold 52px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText(minTxt, rcx, 148);
      ctx.fillStyle = '#a01218';
      R(ctx, rx + 20, 188, rw - 40, 36, 6); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = "bold 21px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText(`MAXIMUM ${maxTxt}`, rcx, 207);

      // HIGH / LOW / ODD / EVEN pennants
      ctx.fillStyle = '#101725';
      R(ctx, rx + 8, 238, rw - 16, 216, 8); ctx.fill();
      ctx.strokeStyle = '#2c3242'; ctx.lineWidth = 1.5;
      R(ctx, rx + 8, 238, rw - 16, 216, 8); ctx.stroke();
      const segW = (rw - 16) / 4;
      stats.forEach((s, i) => {
        const cx = rx + 8 + segW * (i + 0.5);
        ctx.fillStyle = '#e6e9ef';
        ctx.font = "bold 17px 'Segoe UI', system-ui, sans-serif";
        ctx.fillText(s.label, cx, 258);
        const g = ctx.createLinearGradient(0, 274, 0, 398);
        g.addColorStop(0, s.hue0); g.addColorStop(1, s.hue1);
        ctx.fillStyle = g;
        ctx.globalAlpha = s.v === null ? 0.25 : 1;   // dim pennant until data exists
        ctx.beginPath();
        ctx.moveTo(cx - 16, 274); ctx.lineTo(cx + 16, 274);
        ctx.lineTo(cx + 16, 374); ctx.lineTo(cx, 398); ctx.lineTo(cx - 16, 374);
        ctx.closePath(); ctx.fill();
        ctx.globalAlpha = 1;
        ctx.fillStyle = s.v === null ? '#5a6274' : '#fff';
        ctx.font = "bold 19px 'Segoe UI', system-ui, sans-serif";
        ctx.fillText(s.v === null ? '–' : `${s.v}%`, cx, 432);
      });

      // hot / cold numbers — 4 slots each, dim frames until enough spins
      ctx.font = "bold 24px 'Segoe UI', system-ui, sans-serif";
      ctx.fillStyle = '#ff7a1a'; ctx.fillText('HOT', rx + segW, 484);
      ctx.fillStyle = '#5ec8f0'; ctx.fillText('COLD', rx + rw - segW, 484);
      const badge = (n, x, y, c0, c1) => {
        const filled = n !== undefined;
        if (filled) {
          const g = ctx.createLinearGradient(0, y, 0, y + 52);
          g.addColorStop(0, c0); g.addColorStop(1, c1);
          ctx.fillStyle = g;
        } else ctx.fillStyle = '#12151c';
        R(ctx, x, y, 64, 52, 8); ctx.fill();
        ctx.strokeStyle = filled ? 'rgba(255,255,255,.35)' : '#252a34'; ctx.lineWidth = 1.5;
        R(ctx, x, y, 64, 52, 8); ctx.stroke();
        ctx.fillStyle = filled ? '#fff' : '#3a4150';
        ctx.font = "bold 27px 'Segoe UI', system-ui, sans-serif";
        ctx.fillText(filled ? String(n) : '–', x + 32, y + 28);
      };
      for (let i = 0; i < 4; i++) {
        badge(S.hot[i], rx + 22 + (i % 2) * 76, 504 + Math.floor(i / 2) * 64, '#ff8c1a', '#c81616');
        badge(S.cold[i], rx + rw / 2 + 22 + (i % 2) * 76, 504 + Math.floor(i / 2) * 64, '#4fb6e8', '#1a5fa8');
      }

      // session spin counter (real records only — resets on every session)
      ctx.fillStyle = '#7c8496';
      ctx.font = "600 15px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText(S.total === 0 ? 'NEW SESSION' : `SESSION SPINS ${S.total}`, rcx, 646);

      // mini wheel graphic
      const wcx = rcx, wcy = 738, wr = 84;
      for (let i = 0; i < 37; i++) {
        const a0 = i * STEP, a1 = a0 + STEP;
        ctx.beginPath();
        ctx.moveTo(wcx, wcy);
        ctx.arc(wcx, wcy, wr, a0, a1);
        ctx.closePath();
        ctx.fillStyle = numFill(EU_WHEEL[i]);
        ctx.fill();
      }
      ctx.beginPath(); ctx.arc(wcx, wcy, wr * 0.62, 0, Math.PI * 2);
      ctx.fillStyle = '#23262c'; ctx.fill();
      ctx.beginPath(); ctx.arc(wcx, wcy, wr * 0.16, 0, Math.PI * 2);
      ctx.fillStyle = '#c9a227'; ctx.fill();

      // footer
      ctx.fillStyle = '#1c8a2e';
      R(ctx, 14, 842, 484, 42, 6); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = "bold 26px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText('PLACE YOUR BETS', 256, 864);
    };
    const tx = C.assets.canvasTexture(512, 896, drawBoard);

    const group = new THREE.Group();
    const dark = new THREE.MeshStandardMaterial({ color: '#0d0f13', roughness: 0.55, metalness: 0.35 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.19, 0.04, 20), dark);
    base.position.y = 0.02;
    base.castShadow = true; base.receiveShadow = true;
    group.add(base);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.034, 0.86, 12), dark);
    pole.position.y = 0.45;
    pole.castShadow = true;
    group.add(pole);
    const casing = new THREE.Mesh(new THREE.BoxGeometry(0.68, 1.14, 0.07), dark);
    casing.position.y = 1.42;
    casing.castShadow = true; casing.receiveShadow = true;
    group.add(casing);
    // unlit screen so it reads as an LED panel under any room light
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.60, 1.05),
      new THREE.MeshBasicMaterial({ map: tx, fog: false }));
    screen.position.set(0, 1.42, 0.037);
    group.add(screen);

    // Live update: replace the whole stats snapshot and redraw. Redraws are
    // coalesced so a Skip-100 burst (100 results in ~1s) paints a handful of
    // frames instead of a hundred.
    let redrawTimer = null;
    group.userData.setStats = (stats) => {
      S = stats || { total: 0, last: [], hot: [], cold: [], high: null, low: null, odd: null, even: null };
      if (redrawTimer) return;
      redrawTimer = setTimeout(() => {
        redrawTimer = null;
        drawBoard(tx.image.getContext('2d'));
        tx.needsUpdate = true;
      }, 100);
    };
    return group;
  }

  // opts: { tierName, limitsText, minChipLabel, accent, withDealer }
  C.floor.tables.roulette = (opts = {}) => {
    const A = C.assets;
    const g = new THREE.Group();

    // A low, open undercarriage leaves space for the dealer's legs.
    // The toe plates, brass foot rail and upholstered player rail
    // follow the footprint of the playing surface, never the betting grid.
    const wood = A.woodMaterial('#402218'), brass = brassMaterial();
    const hide = new THREE.MeshStandardMaterial({ color: '#391d20', roughness: 0.54 });
    const block = (size, pos, mat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(...size), mat);
      m.position.set(...pos); m.castShadow = true; m.receiveShadow = true; g.add(m);
      return m;
    };
    const rod = (r, length, pos, mat, axis = 'x') => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, length, 20), mat);
      m.userData.closeDetail = r <= 0.007;
      m.position.set(...pos);
      if (axis === 'x') m.rotation.z = Math.PI / 2;
      if (axis === 'z') m.rotation.x = Math.PI / 2;
      m.castShadow = true; g.add(m); return m;
    };
    block([3.4, 0.19, 1.6], [0, RAIL_H - 0.095, 0], wood);
    block([3.408, 0.012, 1.608], [0, 0.658, 0], brass);
    for (const x of [-1.12, 1.12]) {
      block([0.36, 0.59, 1.025], [x, 0.345, 0], wood);
      block([0.41, 0.054, 1.115], [x, 0.027, 0], hide);
      block([0.37, 0.024, 1.04], [x, 0.07, 0], brass);
      block([0.37, 0.027, 1.045], [x, 0.58, 0], brass);
      rod(0.016, 0.17, [x, 0.182, 0.593], brass, 'z');
    }
    rod(0.026, 2.79, [0, 0.182, 0.66], brass);
    const feltMat = new THREE.MeshStandardMaterial({ map: makeFeltLayoutTexture(), roughness: 0.96, metalness: 0 });
    const feltTop = block([FELT.FW, 0.04, FELT.FD], [0, FELT_Y, 0], [wood, wood, feltMat, wood, wood, wood]);
    feltTop.name = 'roulette-felt';
    // Rounded padded rail with an inset seam and a gilded inner fillet.
    for (const sign of [-1, 1]) {
      const roll = rod(0.064, 3.36, [0, 0.838, sign * 0.80], hide);
      roll.scale.z = 1.12;
      rod(0.005, 3.36, [0, 0.887, sign * 0.754], brass);
      rod(0.003, 3.36, [0, 0.897, sign * 0.828], brass);
      for (const x of [-1.68, 1.68]) {
        const corner = new THREE.Mesh(new THREE.SphereGeometry(0.065, 20, 14), hide);
        corner.position.set(x, 0.838, sign * 0.80); corner.castShadow = true; g.add(corner);
      }
    }
    rod(0.064, 1.60, [1.68, 0.838, 0], hide, 'z');
    rod(0.005, 1.51, [1.636, 0.887, 0], brass, 'z');

    // wheel bowl on a pedestal at the west end of the table
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.71, 0.76, 0.34, 48),
      A.woodMaterial('#241408'));
    bowl.position.set(-2.35, 0.61, 0);
    bowl.castShadow = true; bowl.receiveShadow = true;
    g.add(bowl);
    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.44, 0.46, 24),
      A.woodMaterial('#241408'));
    pedestal.position.set(-2.35, 0.22, 0);
    pedestal.castShadow = true; pedestal.receiveShadow = true;
    g.add(pedestal);
    const wheelMount = new THREE.Group();
    wheelMount.position.set(-2.35, 0.78, 0);
    const wheel = buildWheel(wheelMount);
    g.add(wheelMount);

    // Bet-chip layer: ghost bets live here so the first live setBets()
    // replaces them, and every live bet lands/clears through this group.
    const betLayer = new THREE.Group();
    betLayer.name = 'roulette-bets';
    let actionGeneration = 0;
    g.add(betLayer);
    // Decorative inventory never changes height. Batch all chips of a
    // denomination, leaving real wagers and the dealer's cuts independent.
    const inventory = (value, first, second = 0) => {
      const chip = C.chips.makeChip(value);
      const stock = new THREE.InstancedMesh(chip.geometry, chip.material, first + second);
      const pose = new THREE.Object3D();
      for (let i = 0; i < stock.count; i++) {
        pose.position.set(i < first ? 0 : 0.08, (i < first ? i : i - first) * C.chips.CHIP_H, 0);
        pose.rotation.y = Math.random() * 0.3 - 0.15;
        pose.updateMatrix();
        stock.setMatrixAt(i, pose.matrix);
      }
      stock.userData.value = value;
      stock.castShadow = stock.receiveShadow = true;
      return stock;
    };
    const c1 = inventory(500, 6);
    c1.position.set(0.35, FELT_Y + 0.02 + C.chips.CHIP_H / 2, 0.05);
    betLayer.add(c1);
    const c2 = inventory(100, 4);
    c2.position.set(0.05, FELT_Y + 0.02 + C.chips.CHIP_H / 2, 0.52);
    betLayer.add(c2);

    const PITCH = C.chips.CHIP_RADIUS * 2 + 0.006;
    const chipBundle = (amount) => {
      const bundle = new THREE.Group();
      C.layouts.chipBreakdown(amount).forEach((value, i) => {
        const chip = C.chips.makeChip(value);
        chip.position.set(Math.floor(i / 12) * PITCH, (i % 12) * C.chips.CHIP_H, 0);
        bundle.add(chip);
      });
      bundle.userData.amount = amount;
      return bundle;
    };

    // dealer chip bank on the plain apron between the wheel and the layout
    // (NOT on the printed betting grid) — rack turned to run across the table
    block([0.224, 0.036, 0.67], [-1.44, 0.878, 0], wood);
    for (const x of [-1.544, -1.336]) rod(0.007, 0.67, [x, 0.899, 0], brass, 'z');
    for (let i = 0; i < 5; i++) {
      rod(0.005, 0.204, [-1.44, 0.898, -0.325 + i * 0.1625], brass);
    }
    [100, 500, 1000, 5000].forEach((v, i) => {
      const stock = inventory(v, 7 + i % 2, 6 + i % 2);
      stock.userData.closeDetail = true;
      stock.name = 'roulette-reserve';
      stock.position.set(-1.48, 0.896 + C.chips.CHIP_H / 2, -0.244 + i * 0.1625);
      g.add(stock);
    });

    // Keep sorted receipts in the rear well, separate from payout cuts.
    const bankTop = FELT_Y + 0.036;
    const bank = block([0.224, 0.016, 0.218], [-1.44, bankTop - 0.008, -0.442], wood);
    bank.name = 'roulette-working-bank';
    for (const x of [-1.544, -1.336]) rod(0.005, 0.213, [x, bankTop, -0.442], brass, 'z');
    for (const z of [-0.545, -0.468, -0.353]) rod(0.004, 0.204, [-1.44, bankTop, z], brass);
    const receipts = new THREE.Group();
    receipts.name = 'roulette-bank-receipts';
    g.add(receipts);

    // Flush intake on the open side of the bank. Three output sleeves
    // sit between it and the dolly stand, entirely off the printed track.
    const inletX = -1.319, inletZ = -0.63;
    const sorter = new THREE.Group();
    sorter.name = 'roulette-chip-separator';
    sorter.userData.closeDetail = true;
    g.add(sorter);
    const steel = new THREE.MeshStandardMaterial({ color: '#273336', metalness: 0.46, roughness: 0.38 });
    const rubber = new THREE.MeshStandardMaterial({ color: '#101617', roughness: 0.91 });
    const part = (geometry, material, x, y, z) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      sorter.add(mesh);
      return mesh;
    };
    const rim = (radius, tube, x, y, z) => {
      const mesh = part(new THREE.TorusGeometry(radius, tube, 8, 32), brass, x, y, z);
      mesh.rotation.x = Math.PI / 2;
      return mesh;
    };
    part(new THREE.BoxGeometry(0.153, 0.031, 0.167), steel, -1.462, 0.8755, inletZ);
    part(new THREE.CylinderGeometry(0.067, 0.067, 0.002, 40), rubber, inletX, 0.861, inletZ);
    rim(0.066, 0.003, inletX, 0.862, inletZ);
    const feeder = part(new THREE.CylinderGeometry(0.047, 0.047, 0.002, 32), steel, inletX, 0.863, inletZ);
    feeder.name = 'roulette-feeder';
    for (let i = 0; i < 3; i++) {
      const vane = new THREE.Mesh(new THREE.BoxGeometry(0.041, 0.002, 0.005), brass);
      vane.rotation.y = i * Math.PI / 3;
      vane.position.y = 0.001;
      feeder.add(vane);
    }
    const sleeves = [[-1.498, -0.666], [-1.425, -0.666], [-1.461, -0.595]];
    for (const [x, z] of sleeves) {
      part(new THREE.CylinderGeometry(0.031, 0.031, 0.003, 24), rubber, x, 0.892, z);
      rim(0.031, 0.002, x, 0.894, z);
    }
    // The separator owns its contents across the iframe's repeated
    // setBets calls. A new spin or leaving the seat clears it.
    const contents = new THREE.Group();
    contents.name = 'roulette-separator-contents';
    sorter.add(contents);

    const DEALER_HOME = [-2.06, 0, -0.88], BANK = [-1.53, 0, -1.00];
    let dealerRig = null, dealer = null;
    if (opts.withDealer) {
      // walk-in enters from the aisle end of the dealer's own corridor
      // (world +Z = south): the table sits perpendicular to the aisle, so a
      // pit-lane (±X) entry would cross the neighbouring table, and the old
      // local -x path spawned him at the wheel end INSIDE the tote board.
      dealer = A.makeDealer({ seed: opts.dealerSeed, walkIn: [0, 2.2] });
      dealer.position.set(...DEALER_HOME);
      g.add(dealer);
      dealer.userData.idle(C.app);
      dealerRig = dealer.userData.rig;
    }
    g.userData.dealerRig = dealerRig;

    // History/stats tote board beside the wheel on the dealer side, screen
    // angled toward the aisle + players — in frame behind the felt while
    // betting, and beside the bowl (not blocking it) during the spin shot.
    const board = makeToteBoard(opts);
    board.position.set(-2.72, 0, -1.13);
    board.rotation.y = Math.PI / 2 - 0.15;
    g.add(board);

    // tier sign at the aisle-side corner (plaqueYaw lets a rotated table
    // keep its sign facing the aisle)
    if (opts.tierName) {
      const plaque = A.makePlaque([opts.tierName.toUpperCase(), opts.limitsText, 'MIN CHIP ' + opts.minChipLabel]);
      plaque.position.set(2.45, 0, 1.0);
      plaque.rotation.y = opts.plaqueYaw ?? 0.25;
      g.add(plaque);
    }

    // LED base glow — doubles as the proximity-highlight rig
    const pad = A.makeGlowPad(5.6, 3.0, opts.accent || '#ffb040');
    pad.position.x = -0.35;
    g.add(pad);
    g.userData.highlight = (on) => pad.userData.setBright(on);
    g.userData.radius = 2.5;

    // Live-play rig for the lobby's in-place roulette session (roulette-live.js):
    // spin the real wheel, append results to the tote board, mirror the 2D
    // game's bets as chip stacks on the printed felt.
    g.userData.setBoardStats = (stats) => board.userData.setStats(stats);
    g.userData.setBets = (spots) => {
      actionGeneration++;
      activeRakeStop?.();
      betLayer.children.slice().forEach(disposeStack);
      receipts.children.filter(stack => stack.userData.buyIn).forEach(disposeStack);
      (spots || []).forEach(({ x, z, amount }) => {
        const stk = chipBundle(amount);
        stk.position.set(x, FELT_Y + 0.02 + C.chips.CHIP_H / 2, z);
        betLayer.add(stk);
      });
    };

    // ---- dealer choreography rig (visual only; roulette-live.js drives it) ----
    const CHIP_Y = FELT_Y + 0.02 + C.chips.CHIP_H / 2;
    const RACK_LOCAL = [-1.225, CHIP_Y, -0.485];
    const CUT_LOCAL = [-1.471, bankTop + C.chips.CHIP_H / 2, -0.409];
    const toW = (p) => g.localToWorld(new THREE.Vector3(p[0], p[1], p[2])).toArray();
    const rigPlay = (name, refs, opts = {}) =>
      dealerRig ? dealerRig.play(C.app, name, { refs, ...opts }) : Promise.resolve();
    // Read the rendered rig root. A cached destination is not the actual
    // position after a cancelled walk or during the dealer's entrance.
    const dealerFoot = () => {
      const actor = dealer?.children[0] || dealer;
      return actor ? g.worldToLocal(actor.getWorldPosition(new THREE.Vector3())) : new THREE.Vector3(...DEALER_HOME);
    };
    const walkDealer = async (destination, ms, carry, grip) => {
      if (!dealerRig?.walkTo || C.app.REDUCED) return false;
      const foot = dealerFoot();
      const distance = Math.hypot(destination[0] - foot.x, destination[2] - foot.z);
      if (distance < 0.025) return true;
      await dealerRig.walkTo(C.app, toW(destination), { ms: ms || Math.max(340, distance / 1.22 * 1000), carry, grip });
      return true;
    };

    // dolly: gold cylinder marker, parked (hidden) at the rack
    const markerSlot = [-1.585, FELT_Y + 0.02, -0.619];
    const dolly = new THREE.Group();
    dolly.name = 'roulette-dolly';
    const dBase = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.034, 0.05, 24), brass);
    dBase.position.y = 0.025;
    const dStem = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.05, 16), brass);
    dStem.position.y = 0.075;
    const dTop = new THREE.Mesh(new THREE.SphereGeometry(0.019, 16, 12), brass);
    dTop.position.y = 0.105;
    const dRing = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.035, 0.008, 24), hide);
    dRing.position.y = 0.009;
    dolly.add(dBase, dStem, dTop, dRing);
    dolly.visible = false;
    dolly.position.set(...markerSlot);
    g.add(dolly);

    const palm = (side) => {
      const hand = dealerRig?.handContactWorld?.(side);
      return hand ? g.worldToLocal(hand.clone()) : null;
    };
    let markerGeneration = 0;
    async function carryMarker(cell, placing) {
      const id = ++markerGeneration, room = C.app.roomGen;
      const active = () => markerGeneration === id && room === C.app.roomGen;
      const stance = [cell[0] - 0.11, 0, -0.88];
      const from = placing ? markerSlot : cell;
      const to = placing ? cell : markerSlot;
      const knob = ([x, y, z]) => toW([x, y + 0.096, z]);
      dolly.position.set(...from);
      dolly.visible = true;

      // Keep the base level while the fingers hold the knob. The same
      // gesture in reverse lifts the marker clear of the original stake.
      let held = false;
      const carry = () => {
        if (!held || !active()) return;
        const grip = palm('L');
        if (!grip) return;
        dolly.position.copy(grip); dolly.position.y -= 0.096;
      };
      const release = () => {
        if (!active()) return;
        held = false;
        dolly.position.set(...to);
      };
      if (dealerRig && !C.app.REDUCED) {
        await walkDealer(placing ? BANK : stance);
        if (!active()) return;
        await rigPlay('rouletteMarker', { rack: knob(from) }, {
          ms: placing ? 560 : 840,
          on: { grab: () => { held = true; } }, onProgress: carry,
        });
        if (!active()) return;
        const walk = walkDealer(placing ? stance : BANK, undefined, 'L');
        C.app.onFrame(carry);
        try { await walk; } finally { C.app.offFrame(carry); }
        if (!active()) return;
        await rigPlay('rouletteSetMarker', { target: knob(to) }, {
          ms: placing ? 840 : 560, on: { release }, onProgress: carry,
        });
      }
      if (!active()) return;
      release();
      dolly.visible = placing;
    }
    g.userData.placeDolly = (n) => {
      const [x, z] = FELT.numberCenter(n);
      const wager = stackNear(x, z);
      const height = Math.min(wager?.children.length || 0, 12) * C.chips.CHIP_H;
      return carryMarker([x, markerSlot[1] + height, z], true);
    };
    g.userData.liftDolly = async () => {
      if (dolly.visible) await carryMarker(dolly.position.toArray(), false);
    };

    const disposeStack = (stack) => {
      stack.userData.chipSlide?.cancel();
      if (stack.isInstancedMesh) stack.dispose();
      else stack.traverse((o) => { if (o.isMesh) C.chips.disposeChip(o); });
      stack.parent?.remove(stack);
    };
    const stackNear = (x, z) => betLayer.children.find(
      (s) => Math.hypot(s.position.x - x, s.position.z - z) < 0.02);
    const moveStack = (stack, to, ms) => C.chips.slideStack(C.app, stack, to, { ms });
    const gripHeight = stack => (stack.children.length - 1) * C.chips.CHIP_H / 2;
    // Each hand carries a single column. Keep the actual chips under the
    // thumb and fingertips from the grip event until they touch down.
    async function transfer(stack, destination, active, ms) {
      if (!active() || !stack.parent) return;
      const height = gripHeight(stack);
      const contact = ([x, y, z]) => toW([x, y + height, z]);
      let held = false;
      const release = () => {
        if (!active() || !stack.parent) return;
        held = false;
        stack.position.set(...destination);
      };
      await rigPlay('rouletteBank', {
        rack: contact(stack.position.toArray()), target: contact(destination),
      }, {
        ms,
        on: { grab: () => { held = true; }, release },
        onProgress: () => {
          if (!held || !active() || !stack.parent) return;
          const grip = palm('L');
          if (grip) stack.position.set(grip.x, Math.max(CHIP_Y, grip.y - height), grip.z);
        },
      });
      release();
    }

    // Separate tall bets into the same twelve-chip cuts shown on the cloth.
    // Reuse the meshes so the values survive the transfer exactly.
    function splitCut(stack) {
      const cut = new THREE.Group();
      cut.position.copy(stack.position);
      cut.position.x += PITCH;
      for (const chip of stack.children.slice(12)) {
        chip.position.x = 0;
        cut.add(chip);
      }
      betLayer.add(cut);
      return cut;
    }

    // From the working bank to the felt, then a short push before friction
    // takes over. On a skipped frame, finish the push at the release point.
    async function pay(stack, destination, active, ms, onPush) {
      if (!dealerRig || C.app.REDUCED) return moveStack(stack, destination, ms);
      const extra = stack.children.length > 12 ? splitCut(stack) : null;
      for (const cut of extra ? [stack, extra] : [stack]) {
        if (!active()) return;
        await transfer(cut, RACK_LOCAL, active, ms);
        if (!active()) return;
        if (cut === stack) onPush?.();
        const from = cut.position.clone();
        const to = new THREE.Vector3(...destination);
        if (cut === extra) to.x += PITCH;
        const direction = to.clone().sub(from);
        // The hand ends its accelerating stroke at 2 * step / strokeMs.
        // Match that speed to the first instant of the decelerating slide.
        const keys = C.handPaths.PATHS.roulettePush.hands.L;
        const contactAt = keys.find(key => key.event === 'contact').at;
        const releaseAt = keys.find(key => key.event === 'release').at;
        const pushMs = Math.max(410, ms * 0.62);
        const strokeMs = (releaseAt - contactAt) * pushMs;
        const distance = direction.length();
        const slideMs = Math.max(280, 610 * Math.sqrt(distance));
        const step = distance * strokeMs / (strokeMs + slideMs);
        direction.normalize();
        const contact = offset => toW(from.clone().addScaledVector(direction, offset)
          .add(new THREE.Vector3(0, gripHeight(cut), 0)).toArray());
        let slide;
        const release = () => {
          if (!active() || !cut.parent || slide) return;
          cut.position.copy(from).addScaledVector(direction, step);
          C.sound?.play?.('chip');
          slide = moveStack(cut, to.toArray(), slideMs);
        };
        await rigPlay('roulettePush', { rack: contact(0), target: contact(step), rim: contact(step * 1.35) }, {
          ms: pushMs, on: { release },
          onProgress: t => {
            if (t < contactAt || slide || !active()) return;
            const grip = palm('L');
            if (!grip) return;
            const along = Math.min(step, Math.max(0, grip.sub(from).dot(direction)));
            cut.position.copy(from).addScaledVector(direction, along);
          },
        });
        release();
        await slide;
      }
      if (extra && active()) {
        for (const chip of extra.children.slice()) {
          chip.position.x = PITCH;
          stack.add(chip);
        }
        betLayer.remove(extra);
      }
    }

    // The head stays square to the cloth. Only the shaft pivots, about
    // the brass joint, so it always passes through the dealer's hand.
    const rake = new THREE.Group();
    rake.name = 'roulette-rake';
    // A fixed long handle also reaches the outside bets on a diagonal.
    const shaftLength = 1.76;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.009, shaftLength, 10), A.woodMaterial('#51331e'));
    shaft.name = 'roulette-rake-shaft';
    const crossbar = new THREE.Mesh(new THREE.BoxGeometry(0.228, 0.024, 0.025), brass);
    crossbar.position.y = 0.012;
    const joint = new THREE.Mesh(new THREE.SphereGeometry(0.013, 12, 8), brass);
    joint.position.y = 0.017;
    rake.add(shaft, crossbar, joint);
    for (const x of [-0.107, 0.107]) {
      const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.013, 0.021, 0.055), brass);
      tooth.position.set(x, 0.012, -0.017); rake.add(tooth);
    }
    rake.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    rake.visible = false; g.add(rake);
    let activeRakeStop = null;
    const up = new THREE.Vector3(0, 1, 0);
    const edge = C.chips.CHIP_RADIUS + 0.0125;
    const cloth = FELT_Y + 0.02;
    function poseRake(grip, x, y, z, yaw = 0) {
      rake.visible = true;
      rake.position.set(x, y, z);
      rake.rotation.y = yaw;
      const axis = grip.clone().sub(rake.position).applyAxisAngle(up, -yaw).sub(joint.position).normalize();
      shaft.position.copy(joint.position).addScaledVector(axis, shaftLength / 2);
      shaft.quaternion.setFromUnitVectors(up, axis);
    }

    // Splits and corners on the same line can differ by rounding.
    const byFile = (a, b) => {
      const dx = b.position.x - a.position.x;
      return Math.abs(dx) < 0.001 ? a.position.z - b.position.z : dx;
    };

    // Use the tip for precision work only. Clear the ring around the
    // dolly and any losses trapped behind a paid bet. Leave the open
    // layout untouched for one broad pass back to the machine.
    function precisionPulls(stacks, protectedSpots) {
      const cellW = FELT.numberCenter(4)[0] - FELT.numberCenter(1)[0];
      const gridBottom = FELT.numberCenter(1)[1] + FELT.ROW_H * FELT.FD / (2 * FELT.H);
      const strokes = [];
      const ordered = stacks.slice().sort(byFile).reverse();
      const singleFile = ordered.length > 1 && ordered.at(-1).position.x - ordered[0].position.x < 0.001;
      for (const stack of ordered) {
        const { x, z } = stack.position;
        // Include the full depth of both flanks. The tip needs a clear
        // path beside the dolly even when it sits on the back row.
        const careful = dolly.visible && Math.abs(x - dolly.position.x) <= cellW + 0.01 && z <= gridBottom;
        const ahead = protectedSpots.filter(p => p.z <= z + 0.075);
        // When all losses fit behind a single blade, draw that whole
        // file straight back. Otherwise don't pre-rake open columns.
        if (!singleFile && !careful && !ahead.some(p => Math.abs(p.x - x) < 0.08)) continue;
        // The rake's inside edges are 20 cm apart. Use just one end
        // beside the dolly so the other end faces away from the winners.
        const lanes = [x, ...ahead.flatMap(p => [p.x - 0.084, p.x + 0.084])]
          .sort((a, b) => Math.abs(a - x) - Math.abs(b - x));
        let lane = x, left = x, right = x;
        for (const candidate of lanes) {
          if (candidate < -1.246 || candidate > 1.55) continue;
          if (ahead.some(p => Math.abs(p.z - z) < 0.07
              && p.x > Math.min(candidate, x) - 0.065 && p.x < Math.max(candidate, x) + 0.065)) continue;
          let lo = candidate - 0.071, hi = candidate + 0.071;
          for (const p of ahead) {
            if (p.x < candidate) lo = Math.max(lo, p.x + 0.152);
            else hi = Math.min(hi, p.x - 0.152);
          }
          if (lo > hi) continue;
          lane = candidate; left = lo; right = hi;
          break;
        }
        const shift = lane - x;
        const prev = strokes.at(-1);
        // Adjacent rows can share a pull only if the whole rake still fits.
        if (prev && Math.abs(shift - prev.shift) < 0.001
            && (prev.careful === careful || Math.abs(prev.stacks.at(-1).position.x - x) < 0.001)
            && prev.right >= left && prev.left <= right) {
          prev.careful ||= careful;
          prev.left = Math.max(prev.left, left);
          prev.right = Math.min(prev.right, right);
          prev.stacks.push(stack);
        } else strokes.push({ left, right, shift, careful, stacks: [stack] });
      }
      // Open the flanks before edging trapped chips into those lanes.
      return strokes.sort((a, b) => Number(b.careful) - Number(a.careful)
        || Math.abs(a.shift) - Math.abs(b.shift));
    }

    // Only start moving each row when the blade, or a stack already
    // touching it, reaches the next stack. Preserve a separate footprint.
    async function sweep({ stacks, shift }, x, active, ms) {
      activeRakeStop?.();
      const rows = stacks.map(stack => ({ stack, start: stack.position.clone(), gap: 0 }))
        .sort((a, b) => b.start.z - a.start.z);
      rows.forEach((row, i) => {
        for (let j = 0; j < i; j++) {
          if (Math.abs(row.start.x - rows[j].start.x) < PITCH)
            row.gap = Math.max(row.gap, rows[j].gap + PITCH);
        }
      });
      const farZ = rows[0].start.z;
      // Leave room behind previously cleared chips in the same lane.
      let finishZ = -0.67 + Math.max(...rows.map(row => row.gap));
      for (const { position } of betLayer.children) {
        if (position.z > -0.4) continue;
        for (const row of rows) {
          if (Math.abs(position.x - row.start.x - shift) < PITCH)
            finishZ = Math.max(finishZ, position.z + PITCH + row.gap);
        }
      }
      const stop = () => { rake.visible = false; if (activeRakeStop === stop) activeRakeStop = null; };
      activeRakeStop = stop;
      const stroke = t => {
        if (!active() || activeRakeStop !== stop) return;
        const sideways = shift ? C.ik.smooth((t - 0.33) / 0.12) : 0;
        const travel = shift ? C.ik.smooth((t - 0.45) / 0.31) : C.ik.smooth((t - 0.33) / 0.43);
        // Reach over the dolly before dropping the blade behind a loss.
        const reach = Math.min(C.ik.smooth((t - 0.12) / 0.14), C.ik.smooth((0.90 - t) / 0.14));
        const lower = Math.min(C.ik.smooth((t - 0.26) / 0.07), C.ik.smooth((0.90 - t) / 0.14));
        const z = farZ + (finishZ - farZ) * travel;
        const grip = palm('R');
        if (grip && t >= 0.12 && t < 0.90) {
          poseRake(grip, x - shift * (1 - sideways), cloth + (1 - lower) * 0.21,
            finishZ + (z - finishZ) * reach + edge);
        } else rake.visible = false;
        if (t < 0.33) return;
        for (const { stack, start, gap } of rows) {
          stack.position.x = start.x + shift * sideways;
          stack.position.z = Math.min(start.z, z - gap);
        }
      };
      try {
        await rigPlay('rouletteRake', {
          target: toW([x - 0.04, 1.015, -0.38]), rack: toW([x - 0.16, 1.04, -0.66]),
        }, { ms, on: { contact: () => C.sound?.play?.('chipSweep') }, onProgress: stroke });
        stroke(1);
      } finally { stop(); }
    }

    // Turn the rake sideways and sweep the open layout on the walk
    // back. The toe reaches out to the next group as the preceding one
    // slides into the apron. Shorten the draw before a protected bet.
    async function feedSeparator(stacks, protectedSpots, active) {
      const files = [];
      for (const stack of stacks.slice().sort(byFile)) {
        const { x, z } = stack.position;
        let file = files.at(-1);
        if (!file || file.rows.length === 3 || x < file.x - 0.001) {
          const gap = Math.min(files.length * PITCH, 1.54 - x);
          file = { x, z, gap, rows: [], draw: Math.min(0.37, x - inletX) };
          files.push(file);
        }
        // Keep the nearest, middle and outside stakes in that order.
        // Pull the column at the same speed so its chips never cross.
        file.rows.push({ stack, z, lane: inletZ + (file.rows.length - 1) * PITCH });
        file.z = z;
        for (const p of protectedSpots) {
          if (p.x < x && p.z <= z + 0.07) file.draw = Math.min(file.draw, Math.max(0.01, x - p.x - 0.07));
        }
      }
      const right = Math.max(...files.map(file => file.x + file.gap));
      // During a long side-step toward the wheel, the left arm faces
      // the table. Keep the short apron pass in the precision hand.
      const side = files.some(file => file.z > -0.40) ? 'L' : 'R';
      await walkDealer([Math.min(1.49, right + 0.15), 0, BANK[2]]);
      if (!active()) return;
      const from = dealerFoot().x;
      // Pace the stroke by distance along the curve. This slows its
      // sideways travel when drawing the rake around winning bets.
      const path = [{ x: right, z: inletZ, distance: 0 }];
      const steps = Math.max(1, Math.ceil((right - inletX) / 0.018));
      for (let i = 0; i <= steps; i++) {
        const blade = right + (inletX - right) * i / steps;
        let toe = inletZ;
        for (const file of files) {
          const travel = file.x - blade + file.gap;
          const gather = C.ik.smooth(travel / file.draw);
          const reach = C.ik.smooth((travel + 0.42) / 0.31) * (1 - gather);
          toe = Math.max(toe, inletZ + (file.z - inletZ - 0.045) * reach);
        }
        for (const p of protectedSpots) {
          const clearance = C.ik.smooth((Math.abs(blade + edge - p.x) - 0.09) / 0.19);
          toe = Math.min(toe, p.z - 0.16 + clearance * 1.3);
        }
        const last = path.at(-1);
        path.push({ x: blade, z: toe, distance: last.distance + Math.hypot(last.x - blade, last.z - toe) });
      }
      const length = path.at(-1).distance;
      let segment = 1, contacted = false;
      const guide = () => {
        if (!active()) return;
        const progress = Math.min(1, Math.max(0, (from - dealerFoot().x) / (from - BANK[0])));
        const distance = progress * length;
        while (segment < path.length - 1 && distance >= path[segment].distance) segment++;
        const a = path[segment - 1], b = path[segment];
        const t = a.distance === b.distance ? 1 : (distance - a.distance) / (b.distance - a.distance);
        const blade = a.x + (b.x - a.x) * t;
        const toe = a.z + (b.z - a.z) * t;
        const grip = palm(side);
        const lift = segment === 1 ? 0.16 * (1 - C.ik.smooth(t)) : 0;
        if (grip) poseRake(grip, blade + edge, cloth + lift, toe, Math.PI / 2);
        if (segment === 1) return;
        if (!contacted) { contacted = true; C.sound?.play?.('chipSweep'); }
        for (const file of files) {
          const travel = file.x - blade + file.gap;
          if (travel < 0) continue;
          const gather = C.ik.smooth(travel / file.draw);
          const x = Math.max(inletX, blade - file.gap);
          const funnel = C.ik.smooth((x - inletX) / 0.10);
          for (const { stack, z, lane } of file.rows) {
            stack.position.x = x;
            stack.position.z = inletZ + (z - inletZ + (lane - z) * gather) * funnel;
            if (x <= inletX + 0.001) stack.visible = false;
          }
        }
        feeder.rotation.y = progress * Math.PI * 4;
      };
      const stop = () => {
        C.app.offFrame(guide); rake.visible = false;
        if (activeRakeStop === stop) activeRakeStop = null;
      };
      activeRakeStop = stop;
      try {
        const walk = walkDealer(BANK, Math.max(740, (from - BANK[0]) * 950, length * 480), side, 'rake');
        C.app.onFrame(guide);
        await walk;
        if (!active()) return;
        guide();
        for (const stack of stacks) {
          stack.visible = false;
          contents.add(stack);
        }
      } finally { stop(); }
    }

    // Separate the actual chips by colour and physical size. Keep the
    // printed value too, as counted plaques can share the same finish.
    function sortedCuts() {
      const bins = new Map();
      for (const stack of contents.children.slice()) {
        for (const chip of stack.children.slice()) {
          const value = chip.userData.value;
          const { radiusTop, width } = chip.geometry.parameters;
          const colour = C.chips.CHIP_COLORS[value] || 'plaque';
          const size = (width || 2 * radiusTop) * chip.scale.x;
          const key = [colour, size, value].join('/');
          let cut = bins.get(key);
          if (!cut || cut.children.length === 12) {
            cut = new THREE.Group();
            cut.userData = { value, colour, size };
            cut.visible = false;
            contents.add(cut);
            bins.set(key, cut);
          }
          chip.position.set(0, cut.children.length * C.chips.CHIP_H, 0);
          cut.add(chip);
        }
        contents.remove(stack);
      }
      return contents.children.slice();
    }

    let sorting = false;
    const emptySeparator = () => {
      sorting = false;
      contents.children.slice().forEach(disposeStack);
      receipts.children.slice().forEach(disposeStack);
    };

    // Independent of actionGeneration: placing, undoing or clearing a
    // player bet must never take chips out of the machine or the hand.
    g.userData.sortChips = async () => {
      if (sorting || !contents.children.length) return;
      const spin = spinGeneration, room = C.app.roomGen;
      const active = () => spinGeneration === spin && room === C.app.roomGen;
      sorting = true;
      try {
        const cuts = sortedCuts();
        await walkDealer(BANK);
        for (let i = 0; i < cuts.length && active(); i += sleeves.length) {
          const batch = cuts.slice(i, i + sleeves.length);
          await Promise.all(batch.map((cut, j) => {
            const [x, z] = sleeves[j];
            const y = 0.895 + C.chips.CHIP_H / 2;
            cut.position.set(x, y - cut.children.length * C.chips.CHIP_H, z);
            cut.visible = true;
            return moveStack(cut, [x, y, z], 380 + cut.children.length * 45);
          }));
          for (const [j, cut] of batch.entries()) {
            if (!active()) return;
            const to = [-1.498 + j * PITCH, CUT_LOCAL[1], -0.505];
            await transfer(cut, to, active, 950);
            if (!active()) return;
            // The working bank only displays the latest three cuts.
            const previous = receipts.children.find(s => s.position.x === to[0]);
            if (previous) disposeStack(previous);
            receipts.add(cut);
          }
        }
      } finally {
        if (active()) sorting = false;
      }
    };

    // A fixed offset can cover an adjacent winning split or corner.
    // Prefer the space beside the bet, then the nearest free spot around it.
    function payoutPosition(x, z, bundle) {
      const occupied = dolly.visible ? [dolly.position] : [];
      for (const stack of betLayer.children) {
        occupied.push(stack.position);
        if (stack.children.length > 12) occupied.push({ x: stack.position.x + PITCH, z: stack.position.z });
      }
      const fits = (px, pz) => px >= -1.26 && px <= 1.56 && Math.abs(pz) <= 0.69
        && occupied.every(p => Math.hypot(p.x - px, p.z - pz) >= 2 * C.chips.CHIP_RADIUS + 0.002);
      for (let ring = 1; ring <= 6; ring++) {
        for (const step of [0, 4, 2, -2, 1, -1, 3, -3]) {
          const angle = step * Math.PI / 4;
          const px = x + 0.069 * ring * Math.cos(angle);
          const pz = z + 0.069 * ring * Math.sin(angle);
          if (fits(px, pz) && (bundle.children.length <= 12 || fits(px + PITCH, pz))) return [px, CHIP_Y, pz];
        }
      }
      return [x, CHIP_Y, z - 0.069];
    }

    g.userData.settleBets = async ({ losingSpots = [], winningSpots = [], onBank, onPush }) => {
      const roomGen = C.app.roomGen, generation = actionGeneration;
      const active = () => C.app.roomGen === roomGen && actionGeneration === generation;
      const paced = dealerRig && !C.app.REDUCED;
      const losses = losingSpots.map(({ x, z }) => stackNear(x, z)).filter(Boolean);
      if (paced) {
        for (const stack of losses.slice()) {
          if (stack.children.length > 12) losses.push(splitCut(stack));
        }
        const protectedSpots = dolly.visible ? [...winningSpots, dolly.position] : [...winningSpots];
        for (const { x, z } of winningSpots) {
          if (stackNear(x, z)?.children.length > 12) protectedSpots.push({ x: x + PITCH, z });
        }
        const strokes = precisionPulls(losses, protectedSpots);
        for (const stroke of strokes) {
          const x = (stroke.left + stroke.right) / 2;
          // Use the arm's reach for neighbouring pulls instead of making
          // the dealer turn and walk again for every narrow row.
          const stance = Math.min(1.49, x + 0.15);
          if (Math.abs(stance - dealerFoot().x) > 0.23) await walkDealer([stance, 0, BANK[2]]);
          if (!active()) return;
          const ms = stroke.careful || stroke.shift ? 910 : Math.max(520, Math.min(810, 2950 / strokes.length));
          await sweep(stroke, x, active, ms);
          if (!active()) return;
        }
        if (losses.length) await feedSeparator(losses, protectedSpots, active);
        else if (winningSpots.length) await walkDealer(BANK);
        if (!active()) return;
        if (winningSpots.length) onBank?.();
      } else {
        await Promise.all(losses.map(s => moveStack(s, [inletX, CHIP_Y, inletZ], 560)));
        if (!active()) return;
        losses.forEach(disposeStack);
      }

      // Pay net profit beside the original wager and the marker. Leave
      // space for a second stack on large wagers and keep payouts on felt.
      for (const { x, z, amount, factor } of winningSpots) {
        if (!active()) return;
        const bundle = chipBundle(amount * factor);
        const destination = payoutPosition(x, z, bundle);
        bundle.position.set(...(paced ? CUT_LOCAL : RACK_LOCAL)); betLayer.add(bundle);
        await pay(bundle, destination, active, Math.max(460, 850 - 60 * (winningSpots.length - 1)), onPush);
        onPush = null;
      }
    };

    g.userData.buyIn = async () => {
      const generation = actionGeneration, room = C.app.roomGen, spin = spinGeneration;
      const active = () => actionGeneration === generation && room === C.app.roomGen && spinGeneration === spin;
      await walkDealer(BANK);
      if (!active() || !dealerRig || C.app.REDUCED || betLayer.children.length) return;
      const stack = C.chips.makeChipStack(100, 6);
      // Count a cut inside the tray on arrival. No player wager exists yet.
      stack.userData.buyIn = true;
      stack.position.set(...CUT_LOCAL); receipts.add(stack);
      await transfer(stack, [-1.44, CUT_LOCAL[1], -0.505], active, 820);
      if (!active() && stack.parent) disposeStack(stack);
    };

    let spinGeneration = 0;
    g.userData.cancelSpin = () => {
      spinGeneration++; actionGeneration++; markerGeneration++; wheel.cancel(); activeRakeStop?.();
      emptySeparator();
      betLayer.children.forEach(stack => stack.userData.chipSlide?.cancel());
      dealerRig?.stop?.('body'); dealerRig?.stop?.('arms');
      dolly.visible = false;
    };
    g.userData.spinTo = async (pocket, { onLaunch } = {}) => {
      const generation = ++spinGeneration, roomGen = C.app.roomGen;
      emptySeparator();
      const active = () => generation === spinGeneration && roomGen === C.app.roomGen;
      markerGeneration++; dolly.visible = false;
      await walkDealer(DEALER_HOME);
      if (!active()) return;
      await wheel.spinTo(pocket, dealerRig, active, onLaunch, () => walkDealer(BANK));
    };

    return g;
  };
})();
