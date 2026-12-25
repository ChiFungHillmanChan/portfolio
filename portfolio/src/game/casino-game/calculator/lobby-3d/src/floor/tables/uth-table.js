(() => {
  const C = (globalThis.CASINO ??= {});
  C.floor = C.floor || {};
  C.floor.tables = C.floor.tables || {};

  // The central station is used for training. Four quieter stations sit
  // along the wings, leaving an uninterrupted view of the board.
  const RX = 1.555, RZ = 0.855, BACK = 0.765;
  const SEATS = [164, 124, 90, 56, 16];
  const GOLD = '#efc475', IVORY = '#fff1ce';

  // All lettering, guides and bet rings live on a single cloth map. Keep
  // the original ellipse projection even where the dealer edge is flat.
  function makeFeltTexture(L) {
    const W = 2048, H = 1152, unit = W / 3.2;
    const texture = C.assets.canvasTexture(W, H, ctx => {
      ctx.save();
      ctx.translate(W / 2, H / 2);
      const nap = ctx.createRadialGradient(0, -38, 24, 0, 0, W / 2);
      nap.addColorStop(0, '#08624e');
      nap.addColorStop(0.68, '#064838');
      nap.addColorStop(1, '#032920');
      ctx.fillStyle = nap;
      ctx.fillRect(-W / 2, -H / 2, W, H);
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';

      function text(s, x, y, font, ink = IVORY, width = W) {
        ctx.font = font;
        ctx.fillStyle = ink;
        ctx.fillText(s, x, y, width);
      }
      function box(x, y, w, h, ink, fill) {
        C.assets.roundRect(ctx, x - w / 2, y - h / 2, w, h, 9);
        ctx.fillStyle = fill; ctx.fill();
        ctx.strokeStyle = ink; ctx.lineWidth = 2; ctx.stroke();
      }
      for (const inset of [47, 54]) {
        ctx.beginPath();
        ctx.ellipse(0, 0, RX * unit - inset, RZ * unit - inset, 0, -1.1, Math.PI + 1.1);
        ctx.closePath(); ctx.strokeStyle = GOLD;
        ctx.lineWidth = inset === 47 ? 2.5 : 1; ctx.stroke();
      }

      // The two cards of each hand and the 3 + 2 board reveal use the
      // exact same coordinates as the live dealer's release targets.
      const card = ([x, , z]) => box(x * unit, z * unit, (C.layouts.CARD_W + 0.012) * unit,
        (C.layouts.CARD_H + 0.012) * unit, '#d9c48abb', '#032a2444');
      [...L.dealerSlots, ...L.playerSlots, ...L.boardSlots].forEach(card);
      text('DEALER', 0, -302, 'bold 23px Georgia, serif', GOLD);
      for (const sign of [-1, 1]) {
        ctx.fillStyle = GOLD;
        ctx.fillRect(sign * 118, -206, sign * 37, 2);
        text('♠', sign * 179, -205, '36px Georgia, serif', GOLD);
        ctx.fillRect(sign * 202, -206, sign * 35, 2);
      }
      text('PAIR OR BETTER TO QUALIFY', 0, -110, 'bold 24px Georgia, serif');
      for (const [i, label] of ['FLOP', 'TURN', 'RIVER'].entries()) {
        const x = L.boardSlots[[1, 3, 4][i]][0] * unit;
        text(label, x, 75, 'bold 21px Arial, sans-serif', GOLD);
      }
      text('PLAYER', 0, 255, 'bold 23px Georgia, serif', GOLD);

      function payouts(x, title, pays, guide) {
        ctx.save(); ctx.translate(x, -61);
        box(0, 0, 322, 306, GOLD, '#002b26a8');
        text(title, 0, -125, 'bold 29px Georgia, serif', GOLD);
        ctx.fillStyle = GOLD; ctx.fillRect(-142, -102, 284, 2);
        if (pays) {
          const ranks = Object.keys(pays).reverse();
          ranks.forEach((rank, i) => {
            const y = -80 + 34 * i;
            ctx.textAlign = 'left';
            text(C.uthPaytable.CAT_NAMES[rank], -140, y, 'bold 22px Arial, sans-serif', IVORY, 192);
            ctx.textAlign = 'right';
            text(pays[rank] === 1.5 ? '3 to 2' : pays[rank] + ' to 1', 140, y, 'bold 22px Arial, sans-serif', GOLD, 84);
          });
          if (ranks.length === 6) {
            ctx.textAlign = 'center';
            text('Other wins push', 0, 124, 'italic 23px Georgia, serif', GOLD);
          }
        } else {
          guide.forEach((line, i) => text(line, 0, -48 + i * 77, 'bold 24px Georgia, serif', IVORY, 285));
        }
        ctx.restore();
      }
      payouts(-516, 'BLIND PAYS', C.uthPaytable?.BLIND_PAYS, ['Win the hand', 'Straight or better', 'Other wins push']);
      payouts(516, 'TRIPS PAYS', C.uthPaytable?.TRIPS_PAYS, ['Optional wager', 'Three of a kind', 'or better']);

      function bets(centre) {
        for (const [key, { pos, r, label }] of Object.entries(L.spots)) {
          const x = pos[0] * unit, y = pos[2] * unit;
          ctx.beginPath(); ctx.arc(x, y, r * unit, 0, 2 * Math.PI);
          ctx.fillStyle = key === 'trips' ? '#852c44' : key === 'play' ? '#193d60' : '#073c30';
          ctx.fill(); ctx.strokeStyle = GOLD; ctx.lineWidth = 4; ctx.stroke();
          ctx.beginPath(); ctx.arc(x, y, r * unit - 7, 0, 2 * Math.PI);
          ctx.lineWidth = 1.5; ctx.stroke();
          // Chip stacks sit in the small ring on the training station.
          // Leave each name readable after the player commits.
          if (centre) {
            text(label, x, y - 27, 'bold 22px Arial, sans-serif', IVORY, r * unit * 1.2);
            ctx.beginPath(); ctx.arc(x, y, 18, 0, 2 * Math.PI);
            ctx.strokeStyle = '#efc47580'; ctx.stroke();
          } else text(label, x, y, 'bold 27px Arial, sans-serif', IVORY, r * unit * 1.55);
        }
        text('=', 0, L.spots.ante.pos[2] * unit, 'bold 32px Georgia, serif', GOLD);
      }
      for (const deg of SEATS) {
        const a = deg * Math.PI / 180;
        ctx.save();
        if (deg !== 90) {
          const end = deg < 30 || deg > 150;
          ctx.translate(unit * (end ? 1.24 : 0.70) * Math.sign(Math.cos(a)), unit * (end ? 0.15 : 0.46));
          ctx.rotate(Math.atan2(-RZ * Math.cos(a), RX * Math.sin(a)));
          ctx.scale(0.62, 0.62); ctx.translate(0, -L.spots.ante.pos[2] * unit);
          ctx.globalAlpha = 0.73;
        }
        bets(deg === 90);
        ctx.restore();
      }

      // Foil lettering follows the front lip of the table.
      const title = [...'ULTIMATE TEXAS HOLD’EM'];
      ctx.font = 'bold 42px Georgia, serif';
      const widths = title.map(c => ctx.measureText(c).width + 6);
      let cursor = -widths.reduce((a, b) => a + b) / 2;
      title.forEach((letter, i) => {
        const a = (cursor + widths[i] / 2) / 875;
        cursor += widths[i];
        ctx.save(); ctx.translate(875 * Math.sin(a), 460 * Math.cos(a));
        ctx.rotate(Math.atan2(-460 * Math.sin(a), 875 * Math.cos(a)));
        text(letter, 0, 0, 'bold 42px Georgia, serif');
        ctx.restore();
      });
      ctx.restore();
      C.assets.clothGrain(ctx, W, H);
    });
    texture.anisotropy = 8;
    return texture;
  }

  // A bare pack on the felt. Count changes only reveal or hide instances,
  // so peeling off a card never rebuilds the paper or the back print.
  function makeDeck() {
    const pack = C.cards.makePack(52, true);
    const matrix = new THREE.Matrix4(), spacing = 0.00056;
    for (let i = 0; i < 52; i++) pack.setMatrixAt(i, matrix.makeTranslation(0, (i + 1) * spacing, 0));
    pack.userData.setCount = n => {
      pack.count = Math.max(0, Math.min(52, n));
      pack.visible = pack.count > 0;
      pack.userData.count = pack.count;
      pack.userData.surface = pack.count * spacing;
    };
    pack.userData.setCount(52);
    return pack;
  }

  C.floor.tables.uth = (opts = {}) => {
    const A = C.assets, L = C.layouts.uth;
    const g = new THREE.Group();
    const add = (name, part, pos) => {
      part.name = name;
      part.position.set(...pos);
      g.add(part);
      return part;
    };

    // One contour through the apron, leather and cloth. The straight back
    // lets the trainee reach the rack without intersecting the upholstery.
    const start = -Math.asin(BACK / RZ);
    const contour = Array.from({ length: 97 }, (_, i) => {
      const a = start + (Math.PI - 2 * start) * i / 96;
      return new THREE.Vector2(RX * Math.cos(a), -RZ * Math.sin(a));
    });
    const shape = new THREE.Shape(contour);
    shape.closePath();
    const wood = A.woodMaterial('#311c16');
    const apron = add('uth-apron', new THREE.Mesh(new THREE.ExtrudeGeometry(shape,
      { depth: 0.17, bevelEnabled: false }), wood), [0, L.feltY - 0.173, 0]);
    apron.rotation.x = -Math.PI / 2;
    apron.castShadow = apron.receiveShadow = true;
    for (const side of [-1, 1]) {
      const post = add('uth-pedestal', new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.23, 0.61, 24), wood),
        [0.62 * side, 0.345, 0]);
      post.castShadow = true;
      add('uth-foot', new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.3, 0.042, 24), wood), [0.62 * side, 0.021, 0]);
    }
    const path = new THREE.CurvePath();
    const points = contour.map(p => new THREE.Vector3(p.x, 0, -p.y));
    points.forEach((p, i) => path.add(new THREE.LineCurve3(p, points[(i + 1) % points.length])));
    const rail = add('uth-arm-rail', new THREE.Mesh(new THREE.TubeGeometry(path, 144, 0.045, 12, true),
      A.armrestMaterial()), [0, L.feltY - 0.014, 0]);
    rail.castShadow = rail.receiveShadow = true;
    add('uth-trim', new THREE.Mesh(new THREE.TubeGeometry(path, 144, 0.004, 6, true),
      A.goldMaterial()), [0, L.feltY - 0.132, 0]).userData.closeDetail = true;

    const surface = new THREE.ShapeGeometry(shape);
    const { position, uv } = surface.attributes;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5 + position.getX(i) / 3.2, 0.5 + position.getY(i) / 1.8);
    const felt = add('uth-felt', new THREE.Mesh(surface, new THREE.MeshStandardMaterial({
      map: makeFeltTexture(L), roughness: 1,
    })), [0, L.feltY, 0]);
    felt.rotation.x = -Math.PI / 2;
    felt.receiveShadow = true;

    add('uth-chip-rack', A.makeDealerRack([5000, 1000, 1000, 500, 500, 100, 100, 25], 0.16), L.rackPos);
    g.userData.deck = add('uth-deck', makeDeck(), L.deckPos);
    g.userData.discard = add('uth-discard', C.cards.makeDiscardTray(1), L.discardPos);
    add('uth-stools', A.makeStools(SEATS.map(deg => {
      const a = deg * Math.PI / 180;
      return [Math.cos(a) * 1.8, Math.sin(a) * 1.1];
    })), [0, 0, 0]);

    if (opts.withDealer) {
      const dealer = add('uth-dealer', A.makeDealer({ seed: opts.dealerSeed, walkIn: opts.closed ? false : [-2.6, 0], station: L }),
        [0, 0, -0.97]);
      dealer.userData.idle(C.app);
      g.userData.dealerRig = dealer.userData.rig;
    }

    if (opts.tierName) {
      const lines = opts.closed ? ['DEALER TRAINING', 'Ultimate Texas Hold’em', 'Practice chips only']
        : [opts.tierName.toUpperCase(), opts.limitsText, 'MIN CHIP ' + opts.minChipLabel];
      const plaque = add('uth-plaque', A.makePlaque(lines), [2.05, 0, 0.7]);
      plaque.rotation.y = -0.25;
    }

    const pad = A.makeGlowPad(4.4, 3.2, opts.accent || '#c479ff');
    g.add(pad);
    g.userData.highlight = on => pad.userData.setBright(on);
    g.userData.radius = 2.2;
    return g;
  };
})();
