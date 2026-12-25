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
    rotor.userData.live = 'rigid';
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
    ball.userData.live = true;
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
    streak.userData.live = true;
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
    const hide = new THREE.MeshStandardMaterial({ color: '#171821', roughness: 0.43 });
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
    // One D-ended deck under the wheel and betting layout. Cut the drop
    // through both layers so chips can actually disappear below the cloth.
    const wheelX = -2.35, inletX = -1.319, inletZ = -0.63;
    const surface = FELT_Y + 0.02;
    function deckShape(end, halfDepth) {
      const shape = new THREE.Shape();
      shape.moveTo(end, -halfDepth);
      shape.lineTo(wheelX, -halfDepth);
      shape.absarc(wheelX, 0, halfDepth, -Math.PI / 2, -Math.PI * 1.5, true);
      // Leave the dealer a shallow recess beside the bowl.
      shape.lineTo(-2.13, halfDepth - 0.06);
      shape.lineTo(-1.93, halfDepth - 0.06);
      shape.lineTo(-1.85, halfDepth);
      shape.lineTo(end, halfDepth);
      shape.closePath();
      const drop = new THREE.Path();
      drop.absarc(inletX, -inletZ, 0.071, 0, Math.PI * 2);
      shape.holes.push(drop);
      return shape;
    }
    const apron = (end, depth, y, height, mat) => {
      const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(deckShape(end, depth), {
        depth: height, bevelEnabled: false, curveSegments: 24,
      }), mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = y;
      mesh.castShadow = mesh.receiveShadow = true;
      g.add(mesh);
    };
    apron(1.70, 0.80, RAIL_H - 0.19, 0.227, wood);
    apron(1.704, 0.804, 0.652, 0.012, brass);
    for (const x of [-1.12, 1.12]) {
      block([0.36, 0.59, 1.025], [x, 0.345, 0], wood);
      block([0.41, 0.054, 1.115], [x, 0.027, 0], hide);
      block([0.37, 0.024, 1.04], [x, 0.07, 0], brass);
      block([0.37, 0.027, 1.045], [x, 0.58, 0], brass);
      rod(0.016, 0.17, [x, 0.182, 0.593], brass, 'z');
    }
    rod(0.026, 2.79, [0, 0.182, 0.66], brass);
    const feltMat = new THREE.MeshStandardMaterial({ map: makeFeltLayoutTexture(), roughness: 0.96, metalness: 0 });
    const layout = new THREE.ShapeGeometry(deckShape(FELT.FW / 2, FELT.FD / 2), 24);
    // The extended apron takes the unprinted edge colour. Keep the UVs of
    // every printed cell identical to the hit map on the original rectangle.
    const { position, uv } = layout.attributes;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, 0.5 + position.getX(i) / FELT.FW, 0.5 + position.getY(i) / FELT.FD);
    }
    const feltTop = new THREE.Mesh(layout, feltMat);
    feltTop.rotation.x = -Math.PI / 2;
    feltTop.position.y = surface;
    feltTop.receiveShadow = true;
    feltTop.name = 'roulette-felt';
    g.add(feltTop);
    // Rounded padded rail with an inset seam and a gilded inner fillet.
    for (const sign of [-1, 1]) {
      const start = sign === 1 ? wheelX : -1.17;
      const length = 1.68 - start, mid = start + length / 2;
      const roll = rod(0.064, length, [mid, 0.838, sign * 0.80], hide);
      roll.scale.z = 1.12;
      rod(0.005, length, [mid, 0.887, sign * 0.754], brass);
      rod(0.003, length, [mid, 0.897, sign * 0.828], brass);
      for (const x of [start, 1.68]) {
        const corner = new THREE.Mesh(new THREE.SphereGeometry(0.065, 20, 14), hide);
        corner.position.set(x, 0.838, sign * 0.80); corner.castShadow = true; g.add(corner);
      }
    }
    rod(0.064, 1.60, [1.68, 0.838, 0], hide, 'z');
    rod(0.005, 1.51, [1.636, 0.887, 0], brass, 'z');

    // Support the round end under the inset wheel.
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.71, 0.76, 0.19, 48),
      A.woodMaterial('#241408'));
    bowl.position.set(wheelX, 0.535, 0);
    bowl.castShadow = true; bowl.receiveShadow = true;
    g.add(bowl);
    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.44, 0.46, 24),
      A.woodMaterial('#241408'));
    pedestal.position.set(wheelX, 0.22, 0);
    pedestal.castShadow = true; pedestal.receiveShadow = true;
    g.add(pedestal);
    const wheelMount = new THREE.Group();
    wheelMount.position.set(wheelX, 0.78, 0);
    const wheel = buildWheel(wheelMount);
    g.add(wheelMount);

    // Bet-chip layer: ghost bets live here so the first live setBets()
    // replaces them, and every live bet lands/clears through this group.
    const betLayer = new THREE.Group();
    betLayer.name = 'roulette-bets';
    betLayer.userData.live = true;
    let actionGeneration = 0;
    g.add(betLayer);
    // Hundreds of stationary chips share a lighter disc and the actual
    // denomination prints. Their undersides are never exposed.
    const stockDisc = new THREE.CylinderGeometry(C.chips.CHIP_RADIUS, C.chips.CHIP_RADIUS, C.chips.CHIP_H - 0.0002, 20);
    stockDisc.groups.pop(); // Keep only the edge and top print groups.
    const inventory = (value, columns) => {
      const chip = C.chips.makeChip(value);
      const plaque = chip.geometry.type === 'BoxGeometry';
      const count = columns.reduce((total, [n]) => total + n, 0);
      const stock = new THREE.InstancedMesh(plaque ? chip.geometry : stockDisc, chip.material, count);
      const pose = new THREE.Object3D();
      let index = 0;
      for (const [height, x = 0, z = 0] of columns) {
        for (let i = 0; i < height; i++) {
          pose.position.set(x, i * C.chips.CHIP_H, z);
          pose.rotation.y = plaque ? 0 : Math.random() * 0.3 - 0.15;
          pose.updateMatrix();
          stock.setMatrixAt(index++, pose.matrix);
        }
      }
      stock.userData.value = value;
      stock.castShadow = stock.receiveShadow = true;
      return stock;
    };
    const c1 = inventory(500, [[6]]);
    c1.position.set(0.35, FELT_Y + 0.02 + C.chips.CHIP_H / 2, 0.05);
    betLayer.add(c1);
    const c2 = inventory(100, [[4]]);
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

    // The dealer works from the near end of the colour bank. Stagger
    // the rows around the bowl and step up the heights away from the
    // dealer so the fingers can reach the back row over the front one.
    const bankColumns = new Map();
    const bankTops = new Map();
    const plaqueValue = 0.01;
    const rows = [[100, 25, 10, 50], [1, 500, 5], [5000, 0.5, 1000, plaqueValue]];
    rows.forEach((values, row) => {
      values.forEach((value, column) => {
        // Bring the wider plaques a little closer for the outer reach.
        const z = value === plaqueValue ? -0.30 : -0.444 + row * 0.087;
        const height = value === plaqueValue ? 13 : 12 + row * 2;
        const radius = 0.83 + column * 0.075;
        const x = Math.sqrt(radius * radius - z * z);
        bankColumns.set(value, [[height, x, z]]);
        bankTops.set(value, [wheelX + x, surface + (height + 0.5) * C.chips.CHIP_H, z]);
      });
    });
    // Counted values share the rectangular plaque pile. All other
    // destinations are the next free disc centre on the matching stack.
    function bankDestination(value, added = 0) {
      const [x, y, z] = bankTops.get(value) || bankTops.get(plaqueValue);
      return [x, y + added * C.chips.CHIP_H, z];
    }
    function addStock(value, columns, name) {
      const stock = inventory(value, columns);
      stock.name = name;
      stock.userData.closeDetail = true;
      stock.position.set(wheelX, surface + C.chips.CHIP_H / 2, 0);
      g.add(stock);
      return stock;
    }
    // Continue the fan around the player side of the wheel. Batch the
    // matching piles together, even where the dealer can't reach them.
    [100, 1, 500, 10, 1000, 50, 5000].forEach((value, band) => {
      function fan(row, counts) {
        return counts.map((height, column) => {
          const radius = 0.783 + PITCH * (row + Math.floor(column / 2));
          const angle = -0.16 + band * 0.155 + (column % 2) * 0.075;
          return [height, radius * Math.cos(angle), radius * Math.sin(angle)];
        });
      }
      const full = 17 - band % 3;
      bankColumns.get(value).push(...fan(0, [full, full - 1, full - 3, full - 2]));
      if (band % 2 === 0) {
        const count = 7 + (band / 2) % 2;
        addStock(value, fan(2, [count, count - 1]), 'roulette-reserve');
      }
    });
    for (const [value, columns] of bankColumns) {
      const name = value === plaqueValue ? 'roulette-plaque-bank' : 'roulette-colour-bank';
      const stock = addStock(value, columns, name);
      stock.userData.bankTop = bankTops.get(value);
    }

    const receipts = new THREE.Group();
    receipts.name = 'roulette-bank-receipts';
    receipts.userData.live = true;
    g.add(receipts);

    // Countersunk stainless hopper. Only the small impeller at the foot
    // of the tapered throat turns as chips pass through the deck.
    const sorter = new THREE.Group();
    sorter.name = 'roulette-chip-separator';
    g.add(sorter);
    const steel = new THREE.MeshStandardMaterial({ color: '#98a5b2', metalness: 0.59, roughness: 0.29 });
    const enamel = new THREE.MeshStandardMaterial({ color: '#26314a', metalness: 0.27, roughness: 0.31 });
    const rubber = new THREE.MeshStandardMaterial({ color: '#0b1019', roughness: 0.87 });
    const part = (geometry, material, x, y, z) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      mesh.receiveShadow = true;
      sorter.add(mesh);
      return mesh;
    };
    const profile = [[0.079, 0], [0.077, 0.002], [0.068, 0.002], [0.065, 0],
      [0.051, -0.022], [0.048, -0.035], [0.048, -0.103]];
    const funnel = part(new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 48),
      steel, inletX, surface, inletZ);
    funnel.name = 'roulette-chip-drop';
    const feeder = part(new THREE.CylinderGeometry(0.049, 0.049, 0.004, 32), rubber, inletX, surface - 0.103, inletZ);
    feeder.name = 'roulette-feeder';
    feeder.userData.live = true;
    ringParts(feeder, new THREE.BoxGeometry(0.081, 0.004, 0.006), enamel, 3, (pose, i) => {
      pose.rotation.y = i * Math.PI / 3;
      pose.position.y = 0.004;
    }).userData.closeDetail = true;

    // Inclined seven-channel chipper. The live cuts rise onto a level
    // picking shelf below the rails, out of the returning rake's path.
    const rackX = -1.63, lanePitch = 0.061, lanes = 7;
    // Keep the leading edge low enough for the thumb to pass over the
    // empty sleeves when returning a chip to its colour stack.
    const shelfHeight = 0.024, shelfY = surface + shelfHeight, outletY = shelfY + 0.019;
    const rise = 0.052, rearZ = -0.79, frontZ = -0.645, run = frontZ - rearZ;
    const bevel = 0.004, sideHeight = shelfHeight - 2 * bevel;
    const casing = new THREE.Shape();
    casing.moveTo(rearZ, 0);
    casing.lineTo(rearZ, sideHeight + rise);
    casing.lineTo(frontZ, sideHeight);
    casing.lineTo(-0.557, sideHeight);
    casing.lineTo(-0.557, 0);
    casing.closePath();
    const body = part(new THREE.ExtrudeGeometry(casing, {
      depth: lanes * lanePitch, bevelSegments: 3, bevelSize: bevel, bevelThickness: bevel,
    }), enamel, rackX + lanes * lanePitch / 2, surface + bevel, 0);
    body.name = 'roulette-sorter-casing';
    body.rotation.y = -Math.PI / 2;
    body.castShadow = true;
    const slope = Math.atan2(rise, run), channelLength = Math.hypot(rise, run);
    const ramp = new THREE.Group();
    ramp.position.set(rackX, shelfY + rise / 2, (frontZ + rearZ) / 2);
    ramp.rotation.x = slope;
    sorter.add(ramp);
    const channels = new THREE.Mesh(new THREE.BoxGeometry(lanes * lanePitch, 0.004, channelLength), rubber);
    channels.position.y = 0.002;
    ramp.add(channels);
    const divider = (pose, i) => pose.position.set((i - lanes / 2) * lanePitch, 0.013, 0);
    const bars = ringParts(ramp, new THREE.BoxGeometry(0.008, 0.018, channelLength), enamel, lanes + 1, divider);
    bars.name = 'roulette-sorter-bars';
    bars.castShadow = true;
    ringParts(ramp, new THREE.CylinderGeometry(0.004, 0.004, channelLength, 12), steel, lanes + 1, (pose, i) => {
      divider(pose, i);
      pose.position.y = 0.022;
      pose.rotation.x = Math.PI / 2;
    }).userData.closeDetail = true;
    const stop = new THREE.Mesh(new THREE.BoxGeometry(0.438, 0.035, 0.014), enamel);
    stop.position.set(0, 0.015, -channelLength / 2 + 0.004);
    ramp.add(stop);
    const sleeves = [3, 1, -1].map(i => [rackX + lanePitch * i, -0.595]);
    const well = (pose, i) => pose.position.set(sleeves[i][0], outletY, sleeves[i][1]);
    ringParts(sorter, new THREE.CylinderGeometry(0.031, 0.036, outletY - shelfY, 32), rubber, sleeves.length, (pose, i) => {
      well(pose, i);
      pose.position.y = (shelfY + outletY) / 2;
    });
    ringParts(sorter, new THREE.TorusGeometry(0.03, 0.002, 8, 32), steel, sleeves.length, (pose, i) => {
      well(pose, i);
      pose.rotation.x = Math.PI / 2;
    }).userData.closeDetail = true;
    // The separator owns its contents across the iframe's repeated
    // setBets calls. A spin waits for the last pickup before starting.
    const contents = new THREE.Group();
    contents.name = 'roulette-separator-contents';
    contents.userData.live = true;
    sorter.add(contents);

    const DEALER_HOME = [-2.06, 0, -0.88], BANK = [-1.53, 0, -1.00];
    let dealerRig = null, dealer = null;
    if (opts.withDealer) {
      // walk-in enters from the aisle end of the dealer's own corridor
      // (world +Z = south): the table sits perpendicular to the aisle, so a
      // pit-lane (±X) entry would cross the neighbouring table, and the old
      // local -x path spawned him at the wheel end INSIDE the tote board.
      dealer = A.makeDealer({ seed: opts.dealerSeed, walkIn: [0, 2.2], railHeight: 0.905, station: C.layouts.rouletteStation });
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
      (spots || []).forEach(({ x, z, amount }) => {
        const stk = chipBundle(amount);
        stk.position.set(x, FELT_Y + 0.02 + C.chips.CHIP_H / 2, z);
        betLayer.add(stk);
      });
    };

    // ---- dealer choreography rig (visual only; roulette-live.js drives it) ----
    const CHIP_Y = FELT_Y + 0.02 + C.chips.CHIP_H / 2;
    const RACK_LOCAL = [-1.225, CHIP_Y, -0.485];
    const CUT_LOCAL = [-1.304, CHIP_Y, -0.444];
    const toW = (p) => g.localToWorld(new THREE.Vector3(p[0], p[1], p[2])).toArray();
    const rigPlay = (name, refs, opts = {}) =>
      dealerRig ? dealerRig.play(C.app, name, { refs, ...opts }) : Promise.resolve();
    // Read the rendered rig root. A cached destination is not the actual
    // position after a cancelled walk or during the dealer's entrance.
    const dealerFoot = () => {
      const actor = dealer?.children[0] || dealer;
      return actor ? g.worldToLocal(actor.getWorldPosition(new THREE.Vector3())) : new THREE.Vector3(...DEALER_HOME);
    };
    const walkDealer = (destination, ms, carry, grip) => {
      if (!dealerRig?.walkTo || C.app.REDUCED) return Promise.resolve();
      const foot = dealerFoot();
      const distance = Math.hypot(destination[0] - foot.x, destination[2] - foot.z);
      if (distance < 0.025) return Promise.resolve();
      return dealerRig.walkTo(C.app, toW(destination), { ms: ms || 400 + distance / 1.4 * 1000, carry, grip });
    };

    // dolly: gold cylinder marker, parked (hidden) at the rack
    const markerSlot = [-1.602, surface, -0.509];
    const dolly = new THREE.Group();
    dolly.name = 'roulette-dolly';
    dolly.userData.live = true;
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
        // Bending down to the far row and coming up again takes longer.
        const unhurried = 840 + 960 * C.handPaths.PATHS.rouletteSetMarker.markerReach(cell[2] - stance[2]);
        await walkDealer(placing ? BANK : stance);
        if (!active()) return;
        await rigPlay('rouletteMarker', { rack: knob(from) }, {
          ms: placing ? 760 : unhurried,
          on: { grab: () => { held = true; } }, onProgress: carry,
        });
        if (!active()) return;
        const walk = walkDealer(placing ? stance : BANK, undefined, 'L', 'marker');
        C.app.onFrame(carry);
        try { await walk; } finally { C.app.offFrame(carry); }
        if (!active()) return;
        await rigPlay('rouletteSetMarker', { target: knob(to) }, {
          ms: placing ? unhurried : 760, on: { release }, onProgress: carry,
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
    async function transfer(stack, destination, active, ms, path = 'rouletteBank') {
      if (!active() || !stack.parent) return;
      const height = gripHeight(stack);
      const contact = ([x, y, z]) => toW([x, y + height, z]);
      let held = false;
      const release = () => {
        if (!active() || !stack.parent) return;
        if (held && stack.parent === contents) C.sound?.play?.('chip');
        held = false;
        stack.position.set(...destination);
      };
      await rigPlay(path, {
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

    // From the bank to the felt, then a short push before friction
    // takes over. On a skipped frame, finish the push at the release point.
    async function pay(stack, destination, active, ms, onPush) {
      if (!dealerRig || C.app.REDUCED) return moveStack(stack, destination, ms);
      const extra = stack.children.length > 12 ? splitCut(stack) : null;
      const gliding = [];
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
        const pushMs = C.handPaths.PATHS.roulettePush.dur * Math.max(0.85, ms / 850);
        const strokeMs = (releaseAt - contactAt) * pushMs;
        const distance = direction.length();
        // An arm's push, not a lunge. The chips glide the rest of the way.
        // Far spots get a longer push, and never more than a moment's wait.
        const step = Math.max(1e-3, Math.min(0.17 + 0.05 * C.ik.smooth(distance - 1), 0.42 * distance));
        const slideMs = Math.min(1400, (distance - step) * strokeMs / step);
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
        await rigPlay('roulettePush', { rack: contact(0), target: contact(step), rim: contact(step * 1.2) }, {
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
        gliding.push(slide);
      }
      // The hand goes back for the second cut while the first still glides.
      await Promise.all(gliding);
      if (extra && active()) {
        for (const chip of extra.children.slice()) {
          chip.position.x = PITCH;
          stack.add(chip);
        }
        betLayer.remove(extra);
      }
    }

    // At rest the blade hangs edge-on below the dealer rail. The same
    // handle comes out of the clips, clears the padding, then turns flat.
    const rake = new THREE.Group();
    rake.name = 'roulette-rake';
    rake.userData.live = true;   // and so its stowed copy
    const shaftLength = 1.62, jointHeight = 0.017;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.009, shaftLength, 12), A.woodMaterial('#764524'));
    shaft.name = 'roulette-rake-shaft';
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.010, 0.024, 12), brass);
    cap.position.y = shaftLength / 2 - 0.012;
    shaft.add(cap);
    const head = new THREE.Group();
    head.position.y = jointHeight;
    const crossbar = new THREE.Mesh(new THREE.BoxGeometry(0.228, 0.024, 0.025), brass);
    crossbar.position.y = 0.012 - jointHeight;
    head.add(crossbar, new THREE.Mesh(new THREE.SphereGeometry(0.013, 12, 8), brass));
    for (const x of [-0.107, 0.107]) {
      const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.013, 0.021, 0.055), brass);
      tooth.position.set(x, 0.012 - jointHeight, -0.017); head.add(tooth);
    }
    rake.add(shaft, head);
    rake.traverse(o => { if (o.isMesh) o.castShadow = true; });
    g.add(rake);
    let activeRakeStop = null;
    const up = new THREE.Vector3(0, 1, 0);
    const edge = C.chips.CHIP_RADIUS + 0.0125;
    const cloth = FELT_Y + 0.02;
    const parked = new THREE.Vector3(0.05, 0.645, -0.887);
    const handleAt = x => new THREE.Vector3(x, parked.y + jointHeight + (parked.x - x) * 0.048, parked.z);
    for (const x of [-1.10, -0.17]) {
      const clip = block([0.036, 0.021, 0.118], [x, handleAt(x).y - 0.019, -0.848], brass);
      clip.name = 'roulette-rake-clip';
      block([0.036, 0.015, 0.011], [x, handleAt(x).y - 0.004, parked.z - 0.014], brass);
    }
    function pointShaft(grip) {
      const axis = grip.clone().sub(rake.position).applyAxisAngle(up, -rake.rotation.y).sub(head.position).normalize();
      shaft.position.copy(head.position).addScaledVector(axis, shaftLength / 2);
      shaft.quaternion.setFromUnitVectors(up, axis);
    }
    rake.position.copy(parked);
    head.rotation.z = Math.PI / 2;
    pointShaft(handleAt(-1.3));
    // Keep a stationary display of the tool in the clips while the hand
    // approaches or releases. Geometry and materials are shared.
    const stored = rake.clone();
    stored.name = 'roulette-rake-stowed';
    stored.children[0].name = '';
    stored.userData.live = 'rigid';
    g.add(stored);
    rake.visible = false;

    // One grip from pickup to return. Drive after the walking pose, even
    // between two strokes, so the idle mixer cannot reopen the fingers.
    function takeRake(side, active) {
      const sign = side === 'L' ? 1 : -1;
      const handle = handleAt(side === 'L' ? -1.27 : -1.45);
      // Far enough along for the elbow to stay by the body. The left hand
      // takes the handle from below, as far as a forearm will turn.
      const beside = side === 'L' ? 0.44 : 0.25;
      const station = [handle.x - sign * beside, 0, -1.18];
      const smooth = C.ik.smooth;
      let draw, finish;
      const stop = () => {
        C.app.offFrame(frame);
        if (activeRakeStop !== stop) return;
        activeRakeStop = null;
        rake.visible = false;
        stored.visible = true;
        if (!active()) dealerRig.stop('body');
        dealerRig.gripRake(side, null);
        finish?.();
      };
      const frame = () => {
        if (!active()) return stop();
        draw();
      };
      frame.cancel = stop;
      activeRakeStop = stop;
      const animate = (ms, motion) => new Promise(resolve => {
        const start = performance.now();
        finish = resolve;
        draw = () => {
          const t = Math.min(1, (performance.now() - start) / ms);
          motion(t);
          if (t === 1 && finish) { finish(); finish = null; }
        };
        C.app.onFrame(frame);
      });
      const pose = (grip, blade, yaw, roll, fold = 0, pressure = 1, bend = 0) => {
        const axis = blade.clone().addScaledVector(up, jointHeight).sub(grip).normalize();
        const contact = dealerRig.gripRake(side, g.localToWorld(grip.clone()),
          axis.applyQuaternion(g.getWorldQuaternion(new THREE.Quaternion())), roll, pressure, bend);
        rake.visible = pressure === 1;
        stored.visible = !rake.visible;
        if (!rake.visible) return;
        rake.position.copy(blade);
        rake.rotation.y = yaw;
        head.rotation.z = fold * Math.PI / 2;
        pointShaft(g.worldToLocal(contact));
      };
      // Carry the rake diagonally across the forearm. Keep the same
      // point on the shaft in the fist through the turn and each step.
      const handleLength = parked.clone().addScaledVector(up, jointHeight).distanceTo(handle);
      const carryAngle = -sign * 0.79;
      const carryRoll = -sign * 0.36;
      let strideStart = station[0], strideEnd = station[0];
      function travellingPose(foot) {
        const advance = Math.abs(foot.x - strideStart);
        const weight = smooth(advance / 0.24) * smooth(Math.abs(strideEnd - foot.x) / 0.24);
        const phase = advance * 2 * Math.PI / 0.98;
        const sway = Math.sin(phase) * weight;
        const rise = Math.cos(2 * phase) * weight;
        const grip = new THREE.Vector3(foot.x + sign * (0.36 + 0.013 * sway),
          1.095 + 0.009 * rise, foot.z + 0.32 + 0.024 * sway);
        // The heavier end of the tool lags the wrist slightly.
        const angle = carryAngle + 0.025 * weight * Math.sin(phase - 0.6);
        const pitch = 0.039 + 0.012 * weight * Math.sin(2 * phase - 0.4);
        const tip = grip.clone().addScaledVector(new THREE.Vector3(
          Math.sin(angle) * Math.cos(pitch), Math.sin(pitch), Math.cos(angle) * Math.cos(pitch)), handleLength);
        tip.y -= jointHeight;
        return { grip, tip, angle };
      }
      const carry = (blade, yaw = 0, weight = 0) => {
        const foot = dealerFoot();
        const { grip, tip, angle } = travellingPose(foot);
        let roll = carryRoll;
        if (blade) {
          const extension = smooth((blade.z + 0.64) / 1.15);
          grip.lerp(new THREE.Vector3(foot.x + sign * 0.39 + Math.max(-0.04, Math.min(0.04, blade.x - foot.x)),
            1.035 + 0.035 * extension, foot.z + 0.22 + 0.16 * extension), weight);
          tip.lerp(blade, weight);
          roll -= sign * 0.26 * weight;
        }
        pose(grip, tip, angle * (1 - weight) + yaw * weight, roll);
      };
      let rest;
      const dock = returning => {
        if (!returning) rest = palm(side);
        const duration = side === 'L' ? 1650 : 1300;
        return animate(returning ? duration - 95 : duration, progress => {
          const t = returning ? 1 - progress : progress;
          const reach = smooth(t / 0.33), pressure = smooth((t - 0.29) / 0.09);
          const pull = smooth((t - 0.38) / 0.10), lift = smooth((t - 0.42) / 0.24);
          const turn = C.ik.strideProgress(Math.max(0, (t - 0.62) / 0.38), 0.24);
          const grip = rest.clone().lerp(handle, reach);
          // Clear the lip on the aisle side, then lift and rotate inward.
          grip.z -= 0.078 * (pull - turn) + 0.072 * Math.sin(Math.PI * reach);
          grip.y += (1.095 - handle.y) * lift;
          grip.z += (station[2] + 0.32 - handle.z) * turn + 0.048 * Math.sin(Math.PI * turn);
          grip.x += sign * ((0.36 - beside) * turn + 0.125 * Math.sin(Math.PI * turn));
          const angle = Math.PI / 2 + (carryAngle - Math.PI / 2) * turn;
          const pitch = -0.048 * (1 - lift) + 0.039 * lift;
          const blade = grip.clone().addScaledVector(new THREE.Vector3(
            Math.sin(angle), pitch, Math.cos(angle)), handleLength / Math.sqrt(1 + pitch * pitch));
          blade.y -= jointHeight;
          const liftedRoll = side === 'L' ? -1.75 - 0.45 * lift : 0.42 * (1 - lift);
          pose(grip, blade, angle * turn, liftedRoll + (carryRoll - liftedRoll) * turn,
            1 - turn, pressure, reach * (1 - lift));
        });
      };
      const walk = (to, ms, guide = () => carry()) => {
        strideStart = dealerFoot().x;
        strideEnd = to[0];
        C.app.offFrame(frame);
        const trip = walkDealer(to, ms, side, 'rake');
        draw = guide;
        C.app.onFrame(frame);
        return trip;
      };
      return { station, dock, animate, carry, walk, stop };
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
    async function sweep({ stacks, shift }, x, tool, ms) {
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
      let sounded = false;
      await tool.animate(ms, t => {
        const sideways = shift ? C.ik.smooth((t - 0.33) / 0.12) : 0;
        const travel = shift ? C.ik.smooth((t - 0.45) / 0.31) : C.ik.smooth((t - 0.33) / 0.43);
        const reach = Math.min(C.ik.smooth(t / 0.23), C.ik.smooth((1 - t) / 0.14));
        const lower = Math.min(C.ik.smooth((t - 0.21) / 0.12), C.ik.smooth((0.89 - t) / 0.13));
        const z = farZ + (finishZ - farZ) * travel;
        tool.carry(new THREE.Vector3(x - shift * (1 - sideways), cloth + (1 - lower) * 0.21, z + edge), 0, reach);
        if (t < 0.33) return;
        if (!sounded) { sounded = true; C.sound?.play?.('chipSweep'); }
        for (const { stack, start, gap } of rows) {
          stack.position.x = start.x + shift * sideways;
          stack.position.z = Math.min(start.z, z - gap);
        }
      });
    }

    // Turn the rake sideways and sweep the open layout on the walk
    // back. The toe reaches out to the next group as the preceding one
    // slides into the apron. Shorten the draw before a protected bet.
    async function feedSeparator(stacks, protectedSpots, active, tool) {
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
      await tool.walk([Math.min(1.49, right + 0.15), 0, BANK[2]]);
      if (!active()) return;
      const from = dealerFoot().x;
      // Pace the stroke by distance along the curve. This slows its
      // sideways travel when drawing the rake around winning bets.
      const path = [];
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
        path.push({ x: blade, z: toe, distance: last ? last.distance + Math.hypot(last.x - blade, last.z - toe) : 0 });
      }
      const length = path.at(-1).distance;
      // Plant the toe behind the first group before the feet start moving.
      const turn = (point, weight) => {
        const lower = C.ik.smooth((weight - 0.58) / 0.42);
        tool.carry(new THREE.Vector3(point.x + edge, cloth + (1 - lower) * 0.21, point.z),
          Math.PI / 2 * weight, C.ik.smooth(weight / 0.76));
      };
      const apron = files.every(file => file.z < -0.4);
      await tool.animate(apron ? 260 : 390, t => turn(path[0], C.ik.smooth(t)));
      if (!active()) return;
      let segment = 1, contacted = false;
      const guide = () => {
        if (!active()) return;
        const progress = Math.min(1, Math.max(0, (from - dealerFoot().x) / (from - tool.station[0])));
        const distance = progress * length;
        while (segment < path.length - 1 && distance >= path[segment].distance) segment++;
        const a = path[segment - 1], b = path[segment];
        const t = a.distance === b.distance ? 1 : (distance - a.distance) / (b.distance - a.distance);
        const blade = a.x + (b.x - a.x) * t;
        const toe = a.z + (b.z - a.z) * t;
        tool.carry(new THREE.Vector3(blade + edge, cloth, toe), Math.PI / 2, 1);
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
            // Fall into the throat only when the rim supports less than
            // half the chip. Finish the final group after the walk stops.
            const drop = C.ik.smooth(1 - (x - inletX) / 0.035);
            stack.position.y = CHIP_Y - drop * 0.066;
            if (x <= inletX + 0.001 && file.gap > 0) stack.visible = false;
          }
        }
        feeder.rotation.y = progress * Math.PI * 4;
      };
      await tool.walk(tool.station, Math.max(490, (from - tool.station[0]) * 920, length * 465), guide);
      if (!active()) return;
      guide();
      await tool.animate(500, t => {
        turn(path.at(-1), 1 - C.ik.smooth((t - 0.22) / 0.78));
        for (const stack of stacks) {
          if (!stack.visible) continue;
          stack.position.y = CHIP_Y - 0.066 - 0.037 * C.ik.smooth(t / 0.22);
          if (t >= 0.22) stack.visible = false;
        }
      });
      if (!active()) return;
      for (const stack of stacks) {
        stack.visible = false;
        stack.position.set(inletX, CHIP_Y, inletZ);
        contents.add(stack);
      }
    }

    async function collectLosses(losses, protectedSpots, active) {
      const strokes = precisionPulls(losses, protectedSpots);
      const narrow = strokes.reduce((count, stroke) => count + stroke.stacks.length, 0) === losses.length;
      const tool = takeRake(narrow ? 'R' : 'L', active);
      try {
        await walkDealer(tool.station);
        if (!active()) return;
        await tool.dock(false);
        for (const stroke of strokes) {
          if (!active()) return;
          const x = (stroke.left + stroke.right) / 2;
          const stance = Math.min(1.49, x + 0.15);
          if (Math.abs(stance - dealerFoot().x) > 0.23) await tool.walk([stance, 0, BANK[2]]);
          if (!active()) return;
          await sweep(stroke, x, tool, stroke.careful || stroke.shift ? 1050 : 910);
        }
        if (!active()) return;
        await feedSeparator(losses, protectedSpots, active, tool);
        if (active()) await tool.dock(true);
      } finally { tool.stop(); }
    }

    // Keep the original chips and group them by denomination, but
    // present only a single chip per sleeve for the dealer to pick up.
    function sortByColour() {
      const bins = new Map();
      for (const stack of contents.children.slice()) {
        for (const chip of stack.children.slice()) {
          const value = chip.userData.value;
          const cut = new THREE.Group();
          cut.userData = { value, pile: bankTops.has(value) ? value : plaqueValue };
          cut.visible = false;
          chip.position.set(0, 0, 0);
          cut.add(chip);
          contents.add(cut);
          if (!bins.has(value)) bins.set(value, []);
          bins.get(value).push(cut);
        }
        contents.remove(stack);
      }
      return Array.from(bins.values()).flat();
    }

    // Eject each sorted cut between its guides, slide it down the ramp,
    // and level it on the pickup shelf. Wide plaques bypass the guides.
    function presentChip(cut, index, delay) {
      const [x, z] = sleeves[index];
      const y = outletY + C.chips.CHIP_H / 2;
      const top = rearZ + 0.043;
      const start = performance.now() + delay + index * 65;
      const room = C.app.roomGen;
      return new Promise(resolve => {
        const frame = () => {
          if (room !== C.app.roomGen) return frame.cancel();
          const elapsed = performance.now() - start;
          if (elapsed < 0) return;
          cut.visible = true;
          if (cut.userData.pile === plaqueValue) {
            const rise = C.ik.smooth(elapsed / 450);
            cut.position.set(x, y - 0.021 * (1 - rise), z);
            if (rise === 1) frame.cancel();
            return;
          }
          const lift = C.ik.smooth(elapsed / 185);
          const slide = C.ik.smooth((elapsed - 185) / 350);
          const position = top + (z - top) * slide;
          const level = C.ik.smooth((position - frontZ + 0.062) / 0.055);
          const surfaceY = shelfY + 0.007 + (frontZ - position) * rise / run;
          cut.rotation.x = slope * (1 - level);
          cut.position.set(x, surfaceY + (y - surfaceY) * level - 0.014 * (1 - lift), position);
          if (slide === 1) frame.cancel();
        };
        frame.cancel = () => {
          C.app.offFrame(frame);
          delete cut.userData.chipSlide;
          resolve();
        };
        cut.userData.chipSlide = frame;
        C.app.onFrame(frame);
        frame();
      });
    }

    let sorting = null;
    const emptySeparator = () => {
      sorting = null;
      contents.children.slice().forEach(disposeStack);
      receipts.children.slice().forEach(disposeStack);
    };

    // Independent of actionGeneration: placing, undoing or clearing a
    // player bet must never take chips out of the machine or the hand.
    async function returnChips() {
      const spin = spinGeneration, room = C.app.roomGen;
      const active = () => spinGeneration === spin && room === C.app.roomGen;
      const chips = sortByColour();
      const paced = dealerRig && !C.app.REDUCED;
      if (paced) await walkDealer([-1.66, 0, -0.92]);
      for (let i = 0; i < chips.length && active(); i += sleeves.length) {
        const batch = chips.slice(i, i + sleeves.length);
        if (paced) await Promise.all(batch.map((chip, j) => presentChip(chip, j, i ? 0 : 450)));
        for (const [j, chip] of batch.entries()) {
          if (!active()) return;
          const { value, pile } = chip.userData;
          const stack = receipts.children.filter(other => other.userData.pile === pile);
          // Keep a bounded visible cap on each pile across rounds. As
          // it fills, retire the bottom chip under the matching stock.
          if (stack.length >= 12) {
            disposeStack(stack.shift());
            for (const other of stack) other.position.y -= C.chips.CHIP_H;
          }
          const to = bankDestination(value, stack.length);
          if (paced) {
            const path = j === batch.length - 1 ? 'rouletteReturn' : 'rouletteReturnNext';
            await transfer(chip, to, active, C.handPaths.PATHS[path].dur, path);
          }
          if (!active()) return;
          chip.position.set(...to);
          chip.visible = true;
          receipts.add(chip);
        }
      }
    }
    g.userData.sortChips = () => {
      if (sorting) return sorting;
      if (!contents.children.length) return Promise.resolve();
      const task = returnChips().finally(() => { if (sorting === task) sorting = null; });
      sorting = task;
      return task;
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

    g.userData.settleBets = async ({ losingSpots = [], winningSpots = [], onSort, onBank, onPush }) => {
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
        if (losses.length) await collectLosses(losses, protectedSpots, active);
      } else {
        await Promise.all(losses.map(s => moveStack(s, [inletX, CHIP_Y, inletZ], 560)));
        if (!active()) return;
        for (const stack of losses) {
          stack.visible = false;
          contents.add(stack);
        }
      }
      if (!active()) return;
      if (contents.children.length) {
        onSort?.();
        await g.userData.sortChips();
        if (!active()) return;
      }
      if (paced && winningSpots.length) {
        await walkDealer(BANK);
        if (!active()) return;
        onBank?.();
      }

      // Pay net profit beside the original wager and the marker. Leave
      // space for a second stack on large wagers and keep payouts on felt.
      for (const { x, z, amount, factor } of winningSpots) {
        if (!active()) return;
        const bundle = chipBundle(amount * factor);
        const destination = payoutPosition(x, z, bundle);
        bundle.position.set(...(paced ? CUT_LOCAL : RACK_LOCAL)); betLayer.add(bundle);
        await pay(bundle, destination, active, Math.max(720, 900 - 60 * (winningSpots.length - 1)), onPush);
        onPush = null;
      }
    };

    g.userData.buyIn = () => walkDealer(BANK);

    let spinGeneration = 0;
    g.userData.cancelSpin = () => {
      spinGeneration++; actionGeneration++; markerGeneration++; wheel.cancel(); activeRakeStop?.();
      emptySeparator();
      betLayer.children.forEach(stack => stack.userData.chipSlide?.cancel());
      dealerRig?.stop?.('body'); dealerRig?.stop?.('arms');
      dolly.visible = false;
    };
    // `onClose` fires once per spin, at the moment the dealer calls "no
    // more bets". Procedure: the ball is spun first, and the call comes
    // while it is still running, with a flat hand passed over the layout.
    // Without a dealer's hands to show it, the call comes at the launch.
    g.userData.spinTo = async (pocket, { onLaunch, onClose } = {}) => {
      const prior = spinGeneration;
      if (sorting) await sorting;
      if (prior !== spinGeneration) return;
      const generation = ++spinGeneration, roomGen = C.app.roomGen;
      const active = () => generation === spinGeneration && roomGen === C.app.roomGen;
      markerGeneration++; dolly.visible = false;
      await walkDealer(DEALER_HOME);
      if (!active()) return;
      let called = false;
      const close = () => {
        if (called || !active()) return;
        called = true;
        onClose?.();
      };
      const hands = dealerRig && !C.app.REDUCED && C.handPaths?.PATHS.rouletteLaunch;
      await wheel.spinTo(pocket, dealerRig, active, (direction) => {
        onLaunch?.(direction);
        if (!hands) close();
      }, async () => {
        await walkDealer(BANK);
        if (!active() || called) return;
        rigPlay('noMoreBets', {});
        dealerRig.speak?.(C.app, 'No more bets');
        close();
      });
      close();   // a cancelled launch must not leave the call unsaid
    };

    return g;
  };
})();
