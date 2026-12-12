(() => {
  const C = (globalThis.CASINO ??= {});

  // Oversized cards (~1.55x a real 9x12.6cm card) — the "first-person casino"
  // readability trick. Every card mesh, painted box, and deal target derives
  // from these two numbers so they cannot drift apart.
  const CARD_W = 0.14, CARD_H = 0.196;

  // Work in cents so chip labels exactly account for the payout. Reserve
  // the twentieth object for the full remaining value: makeChip renders
  // a nonstandard denomination as a counted plaque instead of losing money
  // to the mesh cap. Wallet settlement remains the caller's responsibility.
  const DENOM_CENTS = [500000, 100000, 50000, 10000, 5000, 2500, 1000, 500, 100, 50, 1];
  function chipBreakdown(amount) {
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) return [];
    let left = Math.round(amount * 100);
    if (!Number.isSafeInteger(left)) return [];
    const out = [];
    for (const cents of DENOM_CENTS) {
      while (left >= cents) {
        if (out.length === 19) { out.push(left / 100); return out; }
        out.push(cents / 100);
        left -= cents;
      }
    }
    return out;
  }

  // ---------- blackjack (half-disc table, radius 1.6, felt +Z side, FELT_Y 0.83)
  // The felt is a HALF-disc: its flat (dealer) edge is at z = 0 and felt only
  // exists for z in [0, 1.6]. The original room constants floated the dealer
  // cards and shoe at negative z — off the table. Everything here (cards,
  // shoe, chip endpoints) sits fully on the felt, i.e. footprint z >= 0.
  const blackjack = {
    feltY: 0.83, cardY: 0.833,
    decks: 6, shoePos: [0.686, 0.83, 0.23], shoeYaw: -Math.PI / 2 + 0.32,
    rackPos: [0, 0.83, 0.12],
    discardPos: [-0.72, 0.83, 0.145],
    chipSource: [1.0, 0.85, 1.05],          // near table edge at the player's right
    dealerChipPos: [0, 0.85, 0.10],
    playerSlots: [[0.27, 0.86, 0.50], [0.44, 0.86, 0.50]],
    dealerSlots: [[-0.30, 0.833, 0.39], [-0.14, 0.833, 0.39]],
    fanDx: 0.12,                             // 3rd+ card continues right of slot[1]
    spots: {
      main:               { pos: [0.36, 0.845, 0.78], r: 0.11,  label: 'MAIN' },
      perfectPair:        { pos: [0.10, 0.845, 0.88], r: 0.075, label: 'PP' },
      twentyOnePlusThree: { pos: [0.62, 0.845, 0.88], r: 0.075, label: '21+3' },
    },
    poseDeal: { pos: [0.12, 1.35, 1.25], look: [0.08, 0.84, 0.25] },
    // v2 floor-table seat geometry (polar, radii from table center). The
    // table builder AND blackjack-live.js both use seatPoint so painted
    // spots, chips and cards can never drift apart.
    seat: {
      // Keep both outer fans in front of the shoe and discard tray.
      count: 6, angleStart: 145, angleStep: 22, stoolR: 1.95,
      mainR: 1.40, sideR: 1.19, sideDx: 0.07,
      mainRadius: 0.095, sideRadius: 0.056,  // printed betting circles
      cardsR: 1.02, stackDr: 0.062, splitDx: 0.079, splitBetDx: 0.15,
      fanDepth: 0.19, splitFanDepth: 0.13,
    },
  };
  blackjack.seatPoint = (a, radius, tangent = 0) => [
    Math.cos(a) * radius - Math.sin(a) * tangent,
    Math.sin(a) * radius + Math.cos(a) * tangent,
  ];

  // ---------- baccarat (ellipse felt rx 1.692 / rz 0.799, FELT_Y 0.82)
  // Macau-style layout: dealer strip (chip rack/shoe/discard) at -z, the
  // card-dealing area between it and six numbered seat sectors of betting
  // arcs on the +z side. Angles: 90° = player edge; x = cos(a)*f*rx,
  // z = sin(a)*f*rz — shared by seatSpot() and the painted felt texture.
  const baccarat = {
    feltY: 0.82, cardY: 0.823,
    feltRx: 1.692, feltRz: 0.799,
    rackPos: [0, 0.82, -0.52],
    decks: 4, shoePos: [0.666, 0.82, -0.447], shoeYaw: -Math.PI / 2 + 0.32,
    discardPos: [-0.78, 0.82, -0.49],
    chipSource: [1.05, 0.84, 0.35],
    dealerChipPos: [0, 0.84, -0.32],
    // two upright slots + the third card laid SIDEWAYS outboard of them
    // (slot index 2), as dealt in real baccarat.
    playerSlots: [[-0.45, 0.823, -0.076], [-0.28, 0.823, -0.076], [-0.66, 0.823, -0.076]],
    bankerSlots: [[0.28, 0.823, -0.076], [0.45, 0.823, -0.076], [0.66, 0.823, -0.076]],
    cardAreas: {
      player: { x0: -0.79, x1: -0.17, z0: -0.272, z1: 0.052, titleZ: -0.229 },
      banker: { x0: 0.17, x1: 0.79, z0: -0.272, z1: 0.052, titleZ: -0.229 },
    },
    dealSequence(round) {
      const step = (hand, index) => ({
        hand, index, card: round[hand + 'Cards'][index],
        pos: this[hand + 'Slots'][index], sideways: index === 2, faceDown: index < 2,
      });
      return [step('player', 0), step('banker', 0), step('player', 1), step('banker', 1),
        step('player', 2), step('banker', 2)].filter((item) => item.card != null);
    },
    spots: {},   // per-seat boxes are printed on the felt instead
    seatAngles: [27.5, 52.5, 77.5, 102.5, 127.5, 152.5],   // seat 1..6
    betFracs: { tie: 0.46, banker: 0.66, player: 0.81 },
    // Radial fractions and per-seat half angle used by both ink and pointer hits.
    betBands: { tie: [0.38, 0.54], banker: [0.55, 0.727], player: [0.737, 0.90] },
    betHalfAngle: 12,
    seatSpot(seat, kind) {
      const a = (this.seatAngles[seat] * Math.PI) / 180;
      const f = this.betFracs[kind];
      return [Math.cos(a) * f * this.feltRx, Math.sin(a) * f * this.feltRz];
    },
    poseDeal: { pos: [0, 1.32, 0.82], look: [0, 0.85, -0.15] },
  };

  // Front card sits on a 45° ramp. Its centre is inside the hood. The
  // finger touches lower down the same face, through the U-shaped port.
  const shoe = {
    pitch: Math.PI / 4, contact: [0, 0.047, 0.181], center: [0, 0.092, 0.136],
    step: 0.00079, rise: 0.00005,
  };
  for (const table of [blackjack, baccarat]) {
    const at = ([, y, z]) => [
      table.shoePos[0] + Math.sin(table.shoeYaw) * z,
      table.feltY + y,
      table.shoePos[2] + Math.cos(table.shoeYaw) * z,
    ];
    table.shoeMouth = at(shoe.contact);
    table.shoeCardCenter = at(shoe.center);
    table.shoePitch = shoe.pitch;
  }

  // UTH training uses the centre seat. Cards, chip stacks and printed
  // guides share these positions, including when the table faces south.
  const uth = {
    feltY: 0.82, cardY: 0.823,
    deckPos: [0.47, 0.82, -0.53],
    discardPos: [-0.535, 0.82, -0.50],
    rackPos: [0, 0.82, -0.62],
    chipSource: [0.42, 0.823, 0.68],
    dealerChipPos: [0, 0.90, -0.62],
    playerSlots: [[-0.09, 0.823, 0.54], [0.09, 0.823, 0.54]],
    dealerSlots: [[-0.09, 0.823, -0.32], [0.09, 0.823, -0.32]],
    boardSlots: [-0.38, -0.19, 0, 0.19, 0.38].map(x => [x, 0.823, -0.02]),
    spots: {
      trips: { pos: [-0.345, 0.823, 0.25], r: 0.087, label: 'TRIPS' },
      ante:  { pos: [-0.115, 0.823, 0.25], r: 0.095, label: 'ANTE' },
      blind: { pos: [0.115, 0.823, 0.25], r: 0.095, label: 'BLIND' },
      play:  { pos: [0.345, 0.823, 0.25], r: 0.095, label: 'PLAY' },
    },
    poseDeal: { pos: [0, 1.3, 0.95], look: [0, 0.85, -0.2] },
  };

  // ---------- roulette: map a 2D overlay spot id to a world (x, z) on the
  // painted felt. Mirrors makeFeltLayoutTexture's geometry EXACTLY
  // (src/rooms/roulette.js): 1024x512 canvas on a 3.28 x 1.48 box top.
  // Canvas u runs along world +x. The v->z SIGN is verified in-browser in
  // Task 9 — if the rows land mirrored, flip Z_SIGN there (one constant).
  const R_TEX = { W: 1024, H: 512, gx: 40, gy: 30, gw: 940, gh: 380, zeroW: 70, oy: 434, oh: 56 };
  const R_FELT = { w: 3.28, d: 1.48 };
  const Z_SIGN = 1;
  const ROWS = [
    [3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36],
    [2, 5, 8, 11, 14, 17, 20, 23, 26, 29, 32, 35],
    [1, 4, 7, 10, 13, 16, 19, 22, 25, 28, 31, 34],
  ];
  function rouletteSpotPx(id) {
    const { gx, gy, gw, gh, zeroW, oy, oh } = R_TEX;
    const cellW = (gw - zeroW) / 12, cellH = gh / 3, ow = gw / 6;
    if (id === 'n0') return [gx + zeroW / 2, gy + gh / 2];
    if (/^n\d+$/.test(id)) {
      const n = Number(id.slice(1));
      const r = ROWS.findIndex((row) => row.includes(n));
      const c = ROWS[r].indexOf(n);
      return [gx + zeroW + (c + 0.5) * cellW, gy + (r + 0.5) * cellH];
    }
    if (/^c[123]$/.test(id)) {
      const r = { c3: 0, c2: 1, c1: 2 }[id];
      return [gx + gw + 30, gy + (r + 0.5) * cellH];
    }
    if (/^d[123]$/.test(id)) {
      const i = Number(id.slice(1)) - 1;
      return [gx + (i + 0.5) * (gw / 3), oy - 40];
    }
    const i = ['low', 'even', 'red', 'black', 'odd', 'high'].indexOf(id);
    return [gx + (i + 0.5) * ow, oy + oh / 2];
  }
  function rouletteSpotPos(id) {
    const [px, py] = rouletteSpotPx(id);
    return [(px / R_TEX.W - 0.5) * R_FELT.w, Z_SIGN * (py / R_TEX.H - 0.5) * R_FELT.d];
  }

  C.layouts = { CARD_W, CARD_H, chipBreakdown, shoe, blackjack, baccarat, uth, rouletteSpotPos };
})();
