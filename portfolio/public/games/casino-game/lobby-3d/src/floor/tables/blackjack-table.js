(() => {
  const C = (globalThis.CASINO ??= {});
  C.floor = C.floor || {};
  C.floor.tables = C.floor.tables || {};

  // The dealer edge is z = 0, seats face inward from the positive Z arc.
  const TABLE_R = 1.6, APRON_H = 0.18, FELT_Y = 0.83;
  const seatAngle = (i) => {
    const seat = C.layouts.blackjack.seat;
    return ((seat.angleStart - i * seat.angleStep) * Math.PI) / 180;
  };

  // The layout uses a full 2:1 canvas. Circles are ink on the same surface
  // as the rules and card guides, registered to the live bet positions.
  let feltTexture = null;
  function makeBlackjackFeltTexture() {
    if (feltTexture) return feltTexture;
    const L = C.layouts.blackjack, S = L.seat;
    const W = 2048, H = 1024, unit = H / TABLE_R;
    const GOLD = '#e6bb73', IVORY = '#fff2ca';
    feltTexture = C.assets.canvasTexture(W, H, (ctx) => {
      ctx.translate(W / 2, 0);
      const nap = ctx.createRadialGradient(0, 460, 90, 0, 0, H);
      nap.addColorStop(0, '#086249');
      nap.addColorStop(0.78, '#065640');
      nap.addColorStop(0.95, '#074431');
      nap.addColorStop(1, '#032b23');
      ctx.fillStyle = nap;
      ctx.fillRect(-H, 0, W, H);
      ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
      const line = (r, start, end, weight, ink) => {
        ctx.beginPath(); ctx.arc(0, 0, r * unit, start, end);
        ctx.strokeStyle = ink; ctx.lineWidth = weight; ctx.stroke();
      };
      const at = (angle, r, offset, draw) => {
        const [x, z] = L.seatPoint(angle, r, offset);
        ctx.save(); ctx.translate(x * unit, z * unit);
        ctx.rotate(angle - Math.PI / 2);
        draw();
        ctx.restore();
      };
      const lettering = (text, r, font, tracking, ink) => {
        ctx.font = font; ctx.fillStyle = ink;
        const advances = [...text].map((c) => (ctx.measureText(c).width + tracking) / (r * unit));
        let angle = Math.PI / 2 + advances.reduce((a, b) => a + b) / 2;
        [...text].forEach((c, i) => {
          at(angle - advances[i] / 2, r, 0, () => ctx.fillText(c, 0, 0));
          angle -= advances[i];
        });
      };

      // Only rules offered by the European game belong on the cloth.
      const start = Math.PI * 0.17, end = Math.PI - start;
      for (const r of [0.644, 0.774, 0.89]) line(r, start, end, 3, GOLD);
      for (const r of [0.63, 0.904]) line(r, start, end, 1.5, GOLD);
      line(0.832, start, end, 70, 'rgba(0,27,24,.38)');
      lettering('BLACKJACK PAYS 3 TO 2', 0.71, 'bold 54px Georgia, serif', 5, IVORY);
      lettering('DEALER STANDS ON ALL 17s', 0.833, 'bold 28px Georgia, serif', 4, GOLD);
      for (const angle of [start, end]) {
        at(angle, 0.767, 0, () => {
          ctx.strokeStyle = GOLD; ctx.lineWidth = 3;
          ctx.beginPath(); ctx.moveTo(0, -88); ctx.lineTo(0, 88); ctx.stroke();
          ctx.font = '55px Georgia, serif'; ctx.fillStyle = GOLD;
          ctx.fillText('♦', angle === start ? 38 : -38, 0);
        });
      }

      // Dealer hand, then one numbered position per seat. Leave room for
      // the cards to fan in, and for a split stake beside the main circle.
      ctx.strokeStyle = 'rgba(239,222,172,.49)'; ctx.lineWidth = 2;
      for (const [x, , z] of L.dealerSlots) {
        const w = (C.layouts.CARD_W + 0.008) * unit, h = (C.layouts.CARD_H + 0.008) * unit;
        C.assets.roundRect(ctx, x * unit - w / 2, z * unit - h / 2, w, h, 8); ctx.stroke();
      }
      line(1.509, 0.06, Math.PI - 0.06, 2, 'rgba(243,207,137,.59)');
      const roundel = (r, ink, weight, fill) => {
        ctx.beginPath(); ctx.arc(0, 0, r, 0, 2 * Math.PI);
        if (fill) { ctx.fillStyle = fill; ctx.fill(); }
        ctx.strokeStyle = ink; ctx.lineWidth = weight; ctx.stroke();
      };
      for (let i = 0; i < S.count; i++) {
        const a = seatAngle(i);
        at(a, S.mainR, 0, () => {
          roundel(S.mainRadius * unit, GOLD, 4, '#074132');
          roundel(S.mainRadius * unit - 8, IVORY, 2);
          ctx.fillStyle = IVORY; ctx.font = 'bold 25px Georgia, serif';
          ctx.fillText('MAIN', 0, 1);
        });
        for (const side of [-1, 1]) {
          at(a, S.sideR, side * S.sideDx, () => {
            roundel(S.sideRadius * unit, GOLD, 3, side < 0 ? '#87293a' : '#183858');
            ctx.fillStyle = IVORY; ctx.font = 'bold 23px Arial, sans-serif';
            ctx.fillText(side < 0 ? 'PP' : '21+3', 0, 1, 58);
          });
        }
        at(a, S.cardsR, 0, () => {
          ctx.fillStyle = 'rgba(248,227,174,.5)'; ctx.font = 'italic 42px Georgia, serif';
          ctx.fillText(String(i + 1), 0, 0);
          for (const side of [-1, 1]) {
            ctx.fillRect(32 * side - 12, 0, 24, 2);
          }
        });
        if (i + 1 < S.count) {
          at((a + seatAngle(i + 1)) / 2, 1.25, 0, () => {
            ctx.fillStyle = 'rgba(222,206,147,.42)';
            ctx.fillRect(-1, -125, 2, 110); ctx.fillRect(-1, 15, 2, 110);
            ctx.font = '25px Georgia, serif'; ctx.fillText('♦', 0, 0);
          });
        }
      }
      ctx.translate(-H, 0);
      C.assets.clothGrain(ctx, W, H);
    });
    feltTexture.anisotropy = 8;
    return feltTexture;
  }

  // opts: { tierName, limitsText, minChipLabel, accent, withDealer }
  C.floor.tables.blackjack = (opts = {}) => {
    const A = C.assets;
    const L = C.layouts.blackjack;
    const S = L.seat;
    const seatPoint = L.seatPoint;
    const SEAT_COUNT = S.count, SEAT_R = S.stoolR;
    const MAIN_R = S.mainR, SIDE_R = S.sideR, SIDE_DX = S.sideDx;
    const g = new THREE.Group();

    // CylinderGeometry starts on +Z and sweeps toward +X. Rotate its half
    // cylinder so the straight dealer edge and +Z felt semicircle coincide.
    const skirt = new THREE.Mesh(
      new THREE.CylinderGeometry(TABLE_R, TABLE_R, APRON_H, 96, 1, true, 0, Math.PI),
      A.woodMaterial('#4b281c'),
    );
    skirt.rotation.y = -Math.PI / 2;
    skirt.position.y = FELT_Y - APRON_H / 2;
    skirt.castShadow = true; skirt.receiveShadow = true;
    g.add(skirt);
    // flat back panel closing the half cylinder
    const back = new THREE.Mesh(new THREE.BoxGeometry(TABLE_R * 2, APRON_H, 0.06),
      A.woodMaterial('#241408'));
    back.position.set(0, FELT_Y - APRON_H / 2, -0.03);
    back.castShadow = true; back.receiveShadow = true;
    g.add(back);

    // A shallow apron over inset pedestals leaves the rail clear for knees
    // and feet, instead of filling the whole half-disc down to the floor.
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.23, FELT_Y - APRON_H, 20),
        A.woodMaterial('#241408'));
      post.name = 'blackjack-pedestal';
      post.position.set(side * 0.55, (FELT_Y - APRON_H) / 2, 0.59);
      post.castShadow = true; post.receiveShadow = true; g.add(post);
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.31, 0.045, 20),
        A.woodMaterial('#241408'));
      foot.name = 'blackjack-pedestal-foot';
      foot.position.set(side * 0.55, 0.0225, 0.59);
      foot.castShadow = true; foot.receiveShadow = true; g.add(foot);
    }

    // The skirt has no upper cap. A wooden face in the felt plane flickers
    // through the layout, especially at seated eye height or across the pit.
    const geometry = new THREE.CircleGeometry(TABLE_R, 96, Math.PI, Math.PI);
    const uv = geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * 2);
    const felt = new THREE.Mesh(geometry,
      new THREE.MeshStandardMaterial({ map: makeBlackjackFeltTexture(), roughness: 0.97 }));
    felt.name = 'blackjack-felt';
    felt.rotation.x = -Math.PI / 2; felt.position.y = FELT_Y;
    felt.receiveShadow = true; g.add(felt);
    const bottom = new THREE.Mesh(new THREE.CircleGeometry(TABLE_R, 96, 0, Math.PI), skirt.material);
    bottom.rotation.x = Math.PI / 2; bottom.position.y = FELT_Y - APRON_H; g.add(bottom);

    // A broad, low armrest clears chips slid from the player's rack. Two
    // parallel seams follow the crown, with a brass inlay in the wood below.
    const leather = A.armrestMaterial();
    const arc = (r, tube, y, material, segments = 6) => {
      const mesh = new THREE.Mesh(new THREE.TorusGeometry(r, tube, segments, 96, Math.PI), material);
      mesh.userData.closeDetail = tube < 0.01;
      mesh.rotation.x = Math.PI / 2; mesh.position.y = y;
      mesh.receiveShadow = true; g.add(mesh);
      return mesh;
    };
    const rim = arc(TABLE_R, 0.075, FELT_Y - 0.014, leather, 20);
    rim.name = 'blackjack-arm-rail';
    rim.scale.z = 0.56; rim.castShadow = true;
    const railUV = rim.geometry.attributes.uv;
    for (let i = 0; i < railUV.count; i++) {
      railUV.setXY(i, railUV.getX(i) * 25, railUV.getY(i) * 3);
    }
    const thread = new THREE.MeshStandardMaterial({ color: '#af8b69', roughness: 1 });
    for (const side of [-1, 1]) {
      arc(TABLE_R + side * 0.05, 0.0013, FELT_Y + 0.017, thread);
    }
    const brass = new THREE.MeshStandardMaterial({ color: '#ca9c61', roughness: 0.38, metalness: 0.55 });
    arc(TABLE_R, 0.005, FELT_Y - 0.065, brass);
    arc(TABLE_R, 0.003, FELT_Y - 0.147, brass);
    const rimBack = new THREE.Mesh(new THREE.BoxGeometry(TABLE_R * 2 + 0.15, 0.076, 0.06), leather);
    rimBack.position.set(0, FELT_Y - 0.014, -0.03); g.add(rimBack);

    const shoeGroup = C.cards.makeShoe(L.decks);
    g.userData.shoe = shoeGroup;
    shoeGroup.position.set(...L.shoePos);
    shoeGroup.rotation.y = L.shoeYaw;
    g.add(shoeGroup);
    const discard = C.cards.makeDiscardTray(L.decks);
    g.userData.discard = discard;
    discard.position.set(...L.discardPos);
    g.add(discard);

    const station = A.makeDealerRack([25, 100, 100, 500, 500, 1000, 1000, 5000], 0.19);
    station.name = 'blackjack-chip-rack';
    station.position.set(...L.rackPos); g.add(station);

    // stools — every seat is open for a real player; no demo props on the
    // felt (cards/chips only appear from actual live play)
    const stools = A.makeStools(Array.from({ length: SEAT_COUNT }, (_, i) => {
      const a = seatAngle(i);
      // Aisle spacing is 3.9 m per table. Tuck the end stools partway
      // under the apron so adjoining seats clear each other by 4 cm.
      const radius = i === 0 || i === SEAT_COUNT - 1 ? SEAT_R - 0.14 : SEAT_R;
      return [Math.cos(a) * radius, Math.sin(a) * radius];
    }));
    stools.name = 'blackjack-stools';
    g.add(stools);

    let dealerRig = null;
    if (opts.withDealer) {
      // west pit-lane entry, short enough to stay clear of the neighbouring
      // table's dealer (row spacing 3.9m — the old 3.2m walked through him)
      const dealer = A.makeDealer({ seed: opts.dealerSeed, walkIn: [-2.4, 0] });
      dealer.position.set(0, 0, -0.18);
      g.add(dealer);
      dealer.userData.idle(C.app);
      dealerRig = dealer.userData.rig;
    }
    g.userData.dealerRig = dealerRig;

    if (opts.tierName) {
      const plaque = A.makePlaque([opts.tierName.toUpperCase(), opts.limitsText, 'MIN CHIP ' + opts.minChipLabel]);
      plaque.position.set(1.6, 0, 1.55);
      plaque.rotation.y = -0.3;
      g.add(plaque);
    }

    const pad = A.makeGlowPad(4.6, 4.2, opts.accent || '#ffb040');
    pad.position.z = 0.4;
    g.add(pad);
    g.userData.highlight = (on) => pad.userData.setBright(on);
    g.userData.radius = 2.2;

    // live-play rig: everything blackjack-live.js needs, in TABLE-LOCAL coords
    // (convert with group.localToWorld). main2 = the split hand's bet stack.
    g.userData.bj = {
      seat: S, feltY: FELT_Y, seatAngle, seatPoint,
      dealerSlots: L.dealerSlots, fanDx: L.fanDx, shoeLocal: L.shoeMouth, discardLocal: L.discardPos,
      trayLocal: [L.rackPos[0], FELT_Y + 0.020, L.rackPos[2]],
      freeSeats: [0, 1, 2, 3, 4, 5],
      get dealerRig() { return g.userData.dealerRig; },
      spotLocal(i, id) {
        const a = seatAngle(i);
        const at = (radius, tangent) => {
          const [x, z] = seatPoint(a, radius, tangent);
          return [x, FELT_Y + 0.004, z];
        };
        if (id === 'main') return at(MAIN_R, 0);
        if (id === 'main2') return at(MAIN_R, -S.splitDx);
        if (id === 'perfectPair') return at(SIDE_R, -SIDE_DX);
        return at(SIDE_R, SIDE_DX);            // twentyOnePlus3
      },
    };

    return g;
  };
})();
