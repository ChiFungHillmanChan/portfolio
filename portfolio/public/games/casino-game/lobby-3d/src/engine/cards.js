(() => {
  const C = (globalThis.CASINO ??= {});

  // Large corner indices stay visible in the stacked player hands.
  const TW = 512, TH = 716;

  const RANK_LABEL = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
  for (let r = 2; r <= 10; r++) RANK_LABEL[r] = String(r);
  const SUIT_CHAR = ['♠', '♥', '♦', '♣'];

  function drawCardBack(ctx, red = false) {
    ctx.fillStyle = '#f6f3e5';
    C.assets.roundRect(ctx, 1, 1, TW - 2, TH - 2, 27); ctx.fill();
    ctx.save();
    C.assets.roundRect(ctx, 23, 23, TW - 46, TH - 46, 17); ctx.clip();
    ctx.fillStyle = red ? '#b82234' : '#143767'; ctx.fillRect(0, 0, TW, TH);
    ctx.lineWidth = red ? 4 : 2; ctx.strokeStyle = red ? '#fff1dd' : '#a7c7de';
    for (let x = -TH; x < TW + TH; x += 28) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + TH, TH); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x, TH); ctx.lineTo(x + TH, 0); ctx.stroke();
    }
    ctx.translate(TW / 2, TH / 2);
    for (const y of red ? [] : [-142, 142]) {
      ctx.save(); ctx.translate(0, y);
      ctx.fillStyle = '#112b4e'; ctx.beginPath(); ctx.arc(0, 0, 118, 0, 2 * Math.PI); ctx.fill();
      ctx.lineWidth = 2.5; ctx.strokeStyle = '#e8d5a3';
      for (let i = 0; i < 18; i++) {
        ctx.rotate(Math.PI / 18);
        ctx.beginPath(); ctx.ellipse(0, 0, 42, 110, 0, 0, 2 * Math.PI); ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();
    ctx.strokeStyle = red ? '#a42a35' : '#17335d'; ctx.lineWidth = 5;
    C.assets.roundRect(ctx, 15, 15, TW - 30, TH - 30, 18); ctx.stroke();
  }

  // Match the corner and miniature suit marks without relying on the
  // local font's symbol coverage or the descender of the Q.
  const COURT_SUITS = [
    'M0 -50C-12 -30 -45 -13 -45 9C-45 33 -22 41 -5 24Q-6 41 -23 49H23Q6 41 5 24C22 41 45 33 45 9C45 -13 12 -30 0 -50Z',
    'M0 48C-7 34 -49 3 -49 -20C-49 -52 -14 -56 0 -31C14 -56 49 -52 49 -20C49 3 7 34 0 48Z',
    'M0 -50L40 0L0 50L-40 0Z',
    'M-5 24C-26 49 -59 26 -44 1Q-37 -11 -16 -7C-39 -33 -17 -50 0 -50C17 -50 39 -33 16 -7Q37 -11 44 1C59 26 26 49 5 24Q7 42 23 49H-23Q-7 42 -5 24Z',
  ];
  function courtSuit(ctx, index, x, y, scale) {
    ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
    ctx.fill(new Path2D(COURT_SUITS[index]));
    ctx.restore();
  }

  // The two ends of each portrait share one 280 × 320 engraving. Keep the
  // heavy silhouette and areas of flat colour legible even at table scale.
  function drawCourt(ctx, card, ink) {
    const jack = card.r === 11, queen = card.r === 12;
    const black = card.s === 0 || card.s === 3;
    const navy = '#16192d', blue = '#183e87', red = '#bf1833', gilt = '#f6c441';
    const paper = '#fff9de', light = '#ffeda0', skin = '#ffe4ba', shade = '#dc9960';
    const coat = black ? blue : red, trim = black ? red : blue;
    const paint = (d, fill, stroke = navy, width = 3) => {
      const path = new Path2D(d);
      if (fill) { ctx.fillStyle = fill; ctx.fill(path); }
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(path); }
    };
    const line = (d, color = navy, width = 2) => paint(d, null, color, width);
    const bead = (x, y, r, fill = paper, stroke = navy, width = 2) => {
      ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI);
      ctx.fillStyle = fill; ctx.fill();
      if (stroke) { ctx.lineWidth = width; ctx.strokeStyle = stroke; ctx.stroke(); }
    };

    function doublet() {
      paint('M5 321V277 Q18 221 96 194H161 Q248 219 275 282V321', coat);
      paint('M5 321V272 Q16 240 53 226L150 321', trim);
      paint('M15 261L44 269L30 284Z M47 287L73 295L59 311Z M9 292L38 301L23 316Z', gilt, navy, 2);
      paint('M275 321V271L240 241L135 321', trim);
      paint('M22 239L48 221L180 321H129Z M100 321L218 222L247 242L151 321', gilt);
      line('M36 231L152 320M126 320L233 232', navy, 10);
      for (let i = 0; i < 5; i++) {
        bead(48 + i * 17, 240 + i * 13, 3, paper, null);
        bead(140 + i * 19, 309 - i * 16, 3, paper, null);
      }
    }

    function jackPortrait() {
      // A profile in a slashed cap, with a long curled plume and pieced ruff.
      paint('M40 207L103 186L169 194L197 222L152 259L92 247Z', paper);
      paint('M69 148L102 101L166 149L149 192L164 205L134 232L74 195Z', shade);
      paint('M67 91L177 77Q192 97 187 119L208 143L188 149L190 160L185 164Q191 180 177 187Q162 192 133 181L112 171L88 164Z', skin);
      paint('M97 102L180 89L182 104Q144 91 121 127L110 162L94 143Z M187 124L198 141L184 141Z', shade, null);
      line('M152 111Q168 101 182 110', navy, 5);
      paint('M147 116Q166 133 181 116Q170 106 155 117Z', paper);
      bead(172, 117, 5, navy, null);
      line('M178 128L161 130M177 148L187 148M139 183L121 169');
      paint('M165 157L190 155L186 164L176 165Z', red, navy, 1.5);
      paint('M60 90Q27 124 45 148Q18 157 30 185Q7 202 43 221Q37 201 62 210Q104 225 119 177Q95 171 111 145Q131 138 130 90Z', navy);
      line('M71 106Q46 142 59 161Q38 156 40 184Q41 202 61 198M86 103Q61 138 73 160Q88 190 57 187Q45 180 57 173M64 206Q96 200 86 173M77 204Q101 198 107 181', gilt, 3);
      paint('M111 135C88 111 78 156 109 160', skin);
      line('M96 146Q92 130 104 142');
      bead(105, 163, 7, gilt);
      paint('M67 211L123 231L155 219L172 195L202 204L193 226L170 252L128 268L73 240Z', paper);
      line('M80 218L87 242L99 225L109 253L122 233L130 261L141 230L151 252L155 222L175 235L169 210L192 216L182 201', navy, 3);
      paint('M26 102Q13 65 73 57Q98 8 158 28L202 55Q224 73 191 90L86 119Z', coat);
      paint('M90 63Q131 18 158 36Q134 41 119 67Z M142 64Q178 33 190 59Q174 51 166 65Z', trim, gilt);
      paint('M48 97Q100 54 196 71L189 95Q124 87 65 117Z', gilt);
      line('M61 102Q108 70 185 82', navy, 7);
      paint('M64 92Q65 66 32 74Q17 47 55 30L47 48Q66 17 112 15L87 32L119 26Q102 58 80 60L95 64Z', paper);
      line('M68 90Q50 64 94 29', navy, 3);
      bead(72, 99, 16, gilt); bead(72, 99, 9, red); bead(69, 96, 3, paper, null);
    }

    function sovereign() {
      if (queen) {
        paint('M86 62Q37 65 35 129L11 209L77 244L139 181L210 209Q235 166 182 68Z', trim);
        line('M63 90Q37 149 28 207L72 233M191 100L209 193', gilt, 5);
        paint('M91 153L159 154L160 193L187 222L132 269L74 223L96 197Z', skin);
        paint('M99 167L157 173L156 203L118 222Z', shade, null);
      } else {
        paint('M34 204L68 187L177 183L212 214L187 259L136 285L81 257Z', paper);
        for (let i = 0; i < 4; i++) {
          const x = 59 + i * 17, y = 216 + i * 13;
          bead(x, y, 3, navy); line('M' + x + ' ' + y + 'l-5 9l9 -4Z', navy, 3);
        }
      }
      // The far lock frames the face. The near lock is engraved over the ear.
      const hair = queen ? gilt : navy;
      paint('M63 76Q31 92 52 150Q27 170 50 197Q87 228 126 196L167 178Q219 204 203 146Q217 97 181 70Z', hair);
      paint('M84 72L179 73Q200 98 188 147L184 168Q159 210 137 195Q111 182 94 154L80 130Z', skin);
      paint('M90 79L179 80L188 98Q155 86 127 100L109 128L112 163L136 191L88 156Z', shade, null);
      line(queen ? 'M114 110Q124 100 143 111M166 109Q176 101 186 109'
        : 'M111 103L144 111M166 110L185 103', navy, queen ? 3 : 6);
      paint('M111 114Q127 117 143 120Q126 131 111 114Z M166 119Q175 118 186 113Q180 130 166 119Z', paper, navy, 2);
      bead(132, 119, 4.7, navy, null); bead(177, 118, 4.2, navy, null);
      line('M156 111L165 145L151 147L147 144', navy, 3);
      line('M156 121L153 140L160 140', shade, 3);
      paint('M134 159L147 155L153 157L161 155L171 159Q153 178 134 159Z', red, null);
      line('M138 160H168M149 174H159');
      if (queen) {
        paint('M64 77Q26 110 61 137Q87 159 55 181Q39 214 76 223Q93 241 110 212Q86 222 97 190Q116 169 98 130L112 80Z', gilt);
        line('M78 91Q55 103 78 139Q102 172 76 187Q58 205 79 213M93 91Q75 110 89 128M63 155Q86 166 63 184M193 145Q205 171 192 179', navy, 3);
        line('M64 94Q46 116 77 135M87 215Q78 205 92 186', light, 4);
        paint('M103 143Q77 173 103 179Q122 175 103 143Z', paper);
        bead(103, 142, 6, red);
        line('M110 114L103 111M115 117L109 110M182 115L188 109', navy, 2.5);
        line('M121 143L127 136M127 144L133 137M177 142L183 136', '#d67851', 3);
        for (let i = -4; i <= 4; i++) bead(137 + i * 11, 233 - i * i * 1.6, 5.8);
        paint('M137 239L150 253L137 271L124 253Z', gilt);
        bead(137, 253, 5, red);
      } else {
        line('M114 126L124 131H139M172 130L183 126', shade, 3);
        paint('M69 78Q35 95 59 142Q17 187 88 212L113 176L101 127L120 81Z', navy);
        paint('M94 116Q71 109 76 138Q84 158 105 146', skin);
        line('M85 138Q79 119 95 132', navy, 3);
        paint('M101 132Q116 161 133 164Q158 182 180 157L191 137Q199 173 190 199Q179 238 140 263Q135 238 108 227Q74 213 87 171Z', navy);
        paint('M110 156Q128 130 153 153Q171 136 194 156Q173 151 151 160Z', navy);
        line('M71 95Q55 111 66 143Q29 179 78 197M60 160Q49 174 79 184M95 172Q92 205 133 224L139 241M103 166Q103 194 135 208M117 180L141 196L150 232Q187 205 188 171M139 182L155 202L176 180M158 212L177 193M118 152Q137 142 146 153M160 153Q173 144 184 153', gilt, 2.5);
      }
      crown();
    }

    function crown() {
      paint(queen
        ? 'M48 47L84 61L86 34L115 50L135 14L154 50L180 31L179 57L199 44L187 82Q122 69 66 98Z'
        : 'M53 40L85 55L87 20L114 46L137 13L156 43L182 22L180 53L202 39L188 85Q135 73 69 96Z', gilt);
      line('M67 72Q138 46 191 63M71 87Q131 65 188 76', navy, 3);
      line('M81 72Q132 57 185 66', light, 4);
      for (const [x, y] of [[56, 43], [86, queen ? 34 : 21], [136, 14], [181, queen ? 31 : 22], [200, 42]]) {
        bead(x, y, 5, queen ? paper : red);
      }
      for (const [x, y] of [[83, 76], [105, 71], [164, 68], [181, 69]]) bead(x, y, 5, trim);
      paint('M136 31L153 57L136 80L118 58Z', navy);
      paint('M136 39L147 57L136 71L125 57Z', red, light, 2);
      line('M131 56L136 48', paper, 3);
    }

    function emblem() {
      // Each figure holds its own emblem in the same gloved hand.
      if (jack) {
        paint('M224 286L222 189L249 131L250 201L237 286Z', gilt);
        paint('M224 227Q208 208 214 170L228 189Q209 151 234 107L236 132L247 91Q283 146 251 171L258 147Q257 191 239 212Z', paper);
        line('M247 116L227 229M222 154L232 180L248 160M222 195L231 204', navy, 3);
      } else if (queen) {
        line('M238 181L225 283', navy, 8); line('M238 181L225 283', gilt, 3);
        paint('M231 222Q226 194 203 194Q202 219 231 222Q259 225 262 199Q247 197 231 222Z', blue);
        line('M212 203L224 215M242 216L254 206', gilt);
        for (let i = 0; i < 6; i++) {
          const angle = Math.PI * i / 3;
          bead(237 + 19 * Math.cos(angle), 159 + 19 * Math.sin(angle), 14, red, navy, 3);
        }
        bead(237, 159, 16, gilt); bead(237, 159, 8, paper);
      } else {
        paint('M230 159V138H220V127H230V114H241V127H251V138H241V159Z', gilt);
        bead(235, 192, 37, trim, navy, 4);
        paint('M229 156H241V180Q258 181 272 188V199Q238 186 198 199V188L229 180Z', gilt);
        line('M215 208Q233 217 252 207', gilt, 3);
        bead(235, 186, 9, paper);
      }
      paint('M251 273Q259 254 252 237Q248 221 231 229Q221 222 214 230Q207 239 214 256L205 268L236 287Z', skin);
      line('M224 230Q221 238 238 238M213 240L235 246M213 248L233 255', navy, 2.5);
      paint('M184 321L203 267L259 287L256 321', coat);
      paint('M192 278L206 258L265 282L260 303Z', gilt);
      line('M207 271L253 289', trim, 7);
      bead(229, 279, 7);
    }

    ctx.save(); ctx.translate(TW / 2, TH / 2);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.fillStyle = paper; ctx.fillRect(-140, -320, 280, 640);
    for (let i = 0; i < 2; i++) {
      ctx.save(); ctx.translate(-140, -320);
      if (card.s === 1 || card.s === 3) { ctx.translate(280, 0); ctx.scale(-1, 1); }
      ctx.fillStyle = ink; courtSuit(ctx, card.s, 240, 51, 0.52);
      doublet();
      if (jack) jackPortrait(); else sovereign();
      emblem();
      ctx.restore(); ctx.rotate(Math.PI);
    }
    paint('M-47 0L0 -36L47 0L0 36Z', gilt);
    paint('M-30 0L0 -23L30 0L0 23Z', trim);
    bead(0, 0, 11);
    ctx.strokeStyle = gilt; ctx.lineWidth = 5; ctx.strokeRect(-140, -320, 280, 640);
    ctx.strokeStyle = navy; ctx.lineWidth = 3; ctx.strokeRect(-144, -324, 288, 648);
    ctx.strokeRect(-136, -316, 272, 632);
    ctx.restore();
  }

  function drawCardFace(ctx, card) {
    ctx.fillStyle = '#fffdf3';
    C.assets.roundRect(ctx, 1, 1, TW - 2, TH - 2, 26); ctx.fill();
    ctx.lineWidth = 5; ctx.strokeStyle = '#c0b6a5'; ctx.stroke();
    const suit = SUIT_CHAR[card.s], rank = RANK_LABEL[card.r];
    const court = card.r >= 11 && card.r <= 13, indexX = court ? 59 : 81;
    const ink = card.s === 1 || card.s === 2 ? '#b40720' : '#12171e';
    ctx.fillStyle = ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let i = 0; i < 2; i++) {
      ctx.save();
      if (i) { ctx.translate(TW, TH); ctx.rotate(Math.PI); }
      ctx.font = 'bold 164px Georgia, serif'; ctx.fillText(rank, indexX, court ? 92 : 100, court ? 86 : 135);
      if (court) courtSuit(ctx, card.s, indexX, card.r === 12 ? 245 : 218, 0.92);
      else { ctx.font = '122px Georgia, serif'; ctx.fillText(suit, indexX, 226); }
      ctx.restore();
    }
    const pip = (x, y, size = 100) => {
      ctx.save(); ctx.translate(x, y);
      if (y > TH / 2) ctx.rotate(Math.PI);
      ctx.font = size + 'px Georgia, serif'; ctx.fillText(suit, 0, 0); ctx.restore();
    };
    const n = card.r;
    if (n === 14) { pip(TW / 2, TH / 2, 284); return; }
    if (court) { drawCourt(ctx, card, ink); return; }
    const cx = TW / 2, cy = TH / 2;
    if (n < 4) { pip(cx, 116, 122); pip(cx, TH - 116, 122); }
    else {
      const rows = n >= 9 ? [106, 274, 442, 610] : n >= 6 ? [106, cy, 610] : [106, 610];
      for (const y of rows) { pip(185, y); pip(TW - 185, y); }
    }
    if ([3, 5, 9].includes(n)) pip(cx, cy);
    if (n === 7 || n === 8) pip(cx, 232);
    if (n === 8) pip(cx, TH - 232);
    if (n === 10) { pip(cx, 190); pip(cx, TH - 190); }
  }

  // Immutable stock is shared across tables. Preserve a private position
  // buffer for every card that can bend while leaving a shoe.
  const stock = { color: '#e7e9eb', roughness: 0.8, metalness: 0, alphaTest: 0.5 };
  const shared = new WeakSet();
  const backs = new Map();
  const faces = new Map();
  const liveFaces = new WeakMap();

  function backMaterial(red) {
    if (!backs.has(red)) {
      const map = C.assets.canvasTexture(TW, TH, ctx => drawCardBack(ctx, red));
      map.anisotropy = 8;
      const mat = new THREE.MeshStandardMaterial({ ...stock, map });
      shared.add(mat).add(map);
      backs.set(red, mat);
    }
    return backs.get(red);
  }

  // A bounded LRU avoids retaining a full shoe of high-resolution canvases.
  // The same rank and suit can be in use at several tables simultaneously.
  // An in-use face stays pinned until the final card releases it.
  function trimFaces() {
    const limit = C.app?.IS_MOBILE ? 6 : 12;
    if (faces.size <= limit) return;
    for (const [key, entry] of faces) {
      if (entry.users) continue;
      faces.delete(key);
      entry.material.map.dispose();
      entry.material.dispose();
      if (faces.size <= limit) break;
    }
  }

  function faceMaterial(group, card) {
    const key = card.r + ':' + card.s;
    let entry = faces.get(key);
    if (entry) faces.delete(key);
    else {
      const map = C.assets.canvasTexture(TW, TH, ctx => drawCardFace(ctx, card));
      map.anisotropy = 8;
      entry = { material: new THREE.MeshStandardMaterial({ ...stock, map }), users: 0 };
      shared.add(entry.material).add(map);
    }
    entry.users++;
    faces.set(key, entry);
    liveFaces.set(group, entry);
    trimFaces();
    return entry.material;
  }

  // Cards, chip bundles, and the review scene all use this release path.
  // An instanced mesh owns its instance buffer even when its geometry is
  // shared. Sets prevent double disposal of a two-sided card or cloned prop.
  // Every single card in play, so that hands can feel where they are.
  const loose = new Set();
  function track(card) {
    card.addEventListener('added', () => loose.add(card));
    card.addEventListener('removed', () => loose.delete(card));
    return card;
  }
  function disposeProp(group) {
    group.removeFromParent();
    const resources = new Set();
    group.traverse(part => {
      loose.delete(part);
      part.userData.cancelCardDeal?.();
      part.userData.cancelCardSlide?.();
      part.userData.chipSlide?.cancel();
      const face = liveFaces.get(part);
      if (face) { liveFaces.delete(part); face.users--; }
      if (part.isInstancedMesh) resources.add(part);
      // Dealer clones own joint textures outside the material maps.
      if (part.isSkinnedMesh && part.skeleton) resources.add(part.skeleton);
      if (part.geometry) resources.add(part.geometry);
      for (const mat of Array.isArray(part.material) ? part.material : [part.material]) {
        if (mat) {
          resources.add(mat);
          if (mat.map) resources.add(mat.map);
        }
      }
    });
    for (const resource of resources) {
      if (shared.has(resource) || C.chips?.isShared?.(resource)) continue;
      resource.dispose();
    }
    trimFaces();
  }

  function makeCard(card, color) {
    const red = color === 'red';
    const geo = new THREE.PlaneGeometry(C.layouts.CARD_W, C.layouts.CARD_H, 1, red && card ? 18 : 1);
    const group = new THREE.Group();
    const backMat = backMaterial(red);
    const faceMat = card ? faceMaterial(group, card) : backMat;

    const face = new THREE.Mesh(geo, faceMat);
    face.position.z = 0.0006;
    face.castShadow = true; face.receiveShadow = true;
    const back = new THREE.Mesh(geo, backMat);
    back.rotation.y = Math.PI;
    back.position.z = -0.0006;
    back.castShadow = true; back.receiveShadow = true;

    group.add(face, back);
    group.userData.card = card;
    group.userData.flip = (ms = 400, onDone) =>
      C.tween.to(group.rotation, { y: group.rotation.y + Math.PI }, ms, 'inOutCubic', onDone);
    return track(group);
  }

  // Yellow cut card: solid colour both sides, playing-card footprint. Same
  // group + flip contract as makeCard so dealCardTo can fly it.
  function makeCutCard() {
    const geo = new THREE.PlaneGeometry(C.layouts.CARD_W, C.layouts.CARD_H, 1, 18);
    const mat = new THREE.MeshStandardMaterial({
      color: '#e6c531', roughness: 0.55, metalness: 0, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true; mesh.receiveShadow = true;
    // Turned like the back of a playing card, so it bends the same way
    // over the lip of the shoe.
    mesh.rotation.y = Math.PI;
    const group = new THREE.Group();
    group.add(mesh);
    group.userData.card = null;
    group.userData.flip = (ms = 400, onDone) =>
      C.tween.to(group.rotation, { y: group.rotation.y + Math.PI }, ms, 'inOutCubic', onDone);
    return track(group);
  }

  // The packet uses XZ boxes, while the yellow card is a two-sided XY
  // plane. Its top edge stands proud until it comes down to the port.
  function placeCutCard(marker, pose, exposure = 1) {
    marker.position.copy(pose.position);
    marker.quaternion.copy(pose.quaternion);
    marker.rotateX(-Math.PI / 2);
    marker.translateY(0.024 * exposure);
  }

  // The shoe, discard tray and animated pack share one indexed box.
  // Group the four narrow paper edges and the two printed faces so even
  // 312 cards use just two draws per pack and render no hidden ranks.
  let packGeometry, packMaterials;
  function makePack(count, stationary = false) {
    if (!packGeometry) {
      const paper = new THREE.MeshStandardMaterial({ color: '#f5e7d5', roughness: 0.86 });
      const back = new THREE.MeshStandardMaterial({ map: backMaterial(true).map, roughness: 0.73 });
      const geo = new THREE.BoxGeometry(C.layouts.CARD_W, 0.00051, C.layouts.CARD_H);
      const sides = [], prints = [];
      for (const i of geo.index.array) (geo.attributes.normal.getY(i) ? prints : sides).push(i);
      geo.setIndex(sides.concat(prints));
      geo.clearGroups();
      geo.addGroup(0, sides.length, 0);
      geo.addGroup(sides.length, prints.length, 1);
      geo.computeBoundingSphere();
      // Three r149 tests the geometry's sphere for the entire instance
      // batch. Include the furthest offset in a full six-deck tray or shoe.
      const { step, rise, center } = C.layouts.shoe;
      const capacity = 6 * 52;
      geo.boundingSphere.radius += Math.max(0.019 + capacity * 0.00056, center[2],
        Math.hypot(capacity * rise, center[2] - capacity * step));
      packGeometry = geo;
      packMaterials = [paper, back];
      shared.add(geo).add(paper).add(back);
    }
    const pack = new THREE.InstancedMesh(packGeometry, packMaterials, count);
    pack.userData.live = true;
    pack.castShadow = true;
    pack.receiveShadow = true;
    // Only the live exchange travels outside the stationary envelope.
    pack.frustumCulled = stationary && count <= 312;
    return pack;
  }

  // The card at index zero lies under the dispensing port. Each successive
  // card rests a little higher on the runner, behind the preceding one.
  function inShoe(pose, index) {
    const spec = C.layouts.shoe;
    pose.position.set(0, spec.center[1] + index * spec.rise, spec.center[2] - index * spec.step);
    pose.rotation.set(spec.pitch, 0, 0);
    pose.updateMatrix();
    return pose.matrix;
  }

  // The front of what is still in the shoe, as a box for the fingers.
  function shoeFront(shoe) {
    const { remaining } = shoe.userData, count = Math.min(remaining, 30);
    if (!count) return [];
    const { center, step, rise, pitch } = C.layouts.shoe, { x, y, z } = shoe.position, yaw = shoe.rotation.y;
    const middle = (count - 1) / 2, along = center[2] - middle * step;
    return [{
      at: [x + Math.sin(yaw) * along, y + center[1] + middle * rise, z + Math.cos(yaw) * along], rotation: [pitch, yaw, 0],
      half: [C.layouts.CARD_W / 2, count * 0.00056 / 2, C.layouts.CARD_H / 2],
    }];
  }

  // The panels the hand in front of the shoe rests its fingers on while it
  // takes hold of the stock, in the same form.
  // They are thin, so each is given some depth: the hood inwards, the walls
  // outwards. A finger then lies along them and not across.
  function frontPanels(shoe) {
    const { x, y, z } = shoe.position, yaw = shoe.rotation.y, { pitch } = C.layouts.shoe, DEEP = 0.03;
    const at = (px, py, pz) => [x + Math.cos(yaw) * px + Math.sin(yaw) * pz, y + py, z - Math.sin(yaw) * px + Math.cos(yaw) * pz];
    // Where the middle of the hood lies, up its slope and in from its face.
    const up = 0.1085, into = 0.0074 - DEEP / 2, sin = Math.sin(pitch), cos = Math.cos(pitch);
    return [
      { at: at(0, 0.02 + up * cos + into * sin, 0.217 - up * sin + into * cos), rotation: [-pitch, yaw, 0], half: [0.0864, 0.1099, DEEP / 2], under: 'R' },
      ...[-1, 1].map(side => ({ at: at(side * (0.0776 + DEEP / 2), 0.0885, -0.0805), rotation: [0, yaw, 0], half: [DEEP / 2, 0.0885, 0.1495], under: 'R' })),
    ];
  }

  function makeShoe(decks = 4) {
    const g = new THREE.Group();
    g.name = 'dealing-shoe';
    const { shoe } = C.layouts;
    const black = new THREE.MeshStandardMaterial({ color: '#191a1e', roughness: 0.26, metalness: 0.21 });
    const edge = new THREE.MeshStandardMaterial({ color: '#38393e', roughness: 0.27, metalness: 0.38 });
    const lining = new THREE.MeshStandardMaterial({ color: '#09090b', roughness: 0.87 });
    const add = (name, geometry, material, x, y, z) => {
      const m = new THREE.Mesh(geometry, material);
      m.name = name;
      m.position.set(x, y, z);
      m.castShadow = m.receiveShadow = true;
      g.add(m);
      return m;
    };
    const box = (name, dims, pos, material = black) => add(name, new THREE.BoxGeometry(...dims), material, ...pos);
    const bevel = { depth: 0.006, bevelThickness: 0.0014, bevelSize: 0.0014, bevelSegments: 3 };
    box('shoe-base', [0.173, 0.014, 0.445], [0, 0.007, -0.0075]);
    box('shoe-back', [0.174, 0.176, 0.009], [0, 0.088, -0.225]);
    // Side walls are solid cut profiles. Local X on this profile runs
    // towards the rear of the shoe after it is rotated about Y.
    const wall = new THREE.Shape();
    wall.moveTo(-0.217, 0.003); wall.lineTo(0.226, 0.003);
    wall.lineTo(0.226, 0.175); wall.lineTo(-0.065, 0.175);
    wall.lineTo(-0.217, 0.023); wall.closePath();
    for (const sign of [-1, 1]) {
      add('shoe-side', new THREE.ExtrudeGeometry(wall, bevel), black,
        sign * 0.082 - 0.003, 0, 0).rotation.y = Math.PI / 2;
      box('shoe-top-edge', [0.007, 0.002, 0.292], [sign * 0.082, 0.176, -0.08], edge);
      box('shoe-runner', [0.013, 0.008, 0.405], [sign * 0.059, 0.018, -0.003], lining);
    }
    // A single U-shaped cut passes all the way through the sloping hood.
    // Local Y runs up the incline and the rounded reveal exposes the back.
    const hood = new THREE.Shape(), r = 0.0405;
    hood.moveTo(-0.081, 0); hood.lineTo(-r, 0); hood.lineTo(-r, 0.092);
    hood.absarc(0, 0.092, r, Math.PI, 0, true);
    hood.lineTo(r, 0); hood.lineTo(0.081, 0); hood.lineTo(0.081, 0.217);
    hood.lineTo(-0.081, 0.217); hood.closePath();
    add('shoe-hood', new THREE.ExtrudeGeometry(hood, { ...bevel, curveSegments: 24 }),
      black, 0, 0.02, 0.217).rotation.x = -shoe.pitch;
    const lip = new THREE.Shape();
    lip.moveTo(-0.076, 0); lip.lineTo(-0.076, 0.035);
    lip.quadraticCurveTo(-0.076, 0.043, -0.068, 0.043);
    lip.lineTo(0.068, 0.043); lip.quadraticCurveTo(0.076, 0.043, 0.076, 0.035);
    lip.lineTo(0.076, 0); lip.closePath();
    add('shoe-mouth', new THREE.ExtrudeGeometry(lip, { depth: 0.004, bevelEnabled: false }),
      edge, 0, 0.014, 0.206).rotation.x = Math.PI / 2;

    const capacity = decks * 52, pose = new THREE.Object3D();
    const pack = makePack(capacity, true);
    pack.name = 'shoe-stock';
    pack.position.y = shoe.center[1];
    for (let i = 0; i < capacity; i++) {
      inShoe(pose, i);
      pose.position.y -= pack.position.y;
      pose.updateMatrix();
      pack.setMatrixAt(i, pose.matrix);
    }
    g.add(pack);
    // The paper edges are subpixel at table distance. A continuous print
    // along their upper envelope keeps the red weave and deck seams stable
    // as the camera moves. It shortens with each card drawn.
    const printed = new THREE.MeshStandardMaterial({
      roughness: 0.83,
      map: C.assets.canvasTexture(384, decks * 104, ctx => {
        const h = decks * 104;
        ctx.fillStyle = '#fff5e2'; ctx.fillRect(0, 0, 384, h);
        ctx.fillStyle = '#c44950'; ctx.fillRect(16, 0, 352, h);
        ctx.strokeStyle = '#fff0df'; ctx.lineWidth = 3;
        for (let x = -h; x < 384; x += 17) {
          ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + h, h);
          ctx.moveTo(x, h); ctx.lineTo(x + h, 0); ctx.stroke();
        }
        ctx.fillStyle = '#fff7ed80';
        for (let i = 0; i < h; i += 2) ctx.fillRect(0, i, 384, 1);
        ctx.fillStyle = '#f9edda';
        for (let i = 104; i < h; i += 104) ctx.fillRect(0, i, 384, 4);
      }),
    });
    const edges = add('shoe-edges', new THREE.PlaneGeometry(C.layouts.CARD_W, 1),
      printed, 0, 0, 0);
    edges.rotation.x = -Math.PI / 2 + Math.atan2(shoe.rise, shoe.step);
    edges.castShadow = false;
    edges.userData.live = true;
    // Weighted follower travels with the remaining cards. Lift it
    // out before exchanging the shoe so it never obstructs the reload.
    const follower = box('shoe-follower', [0.144, 0.021, 0.184], [0, 0, 0], edge);
    follower.rotation.x = shoe.pitch;
    const handle = box('shoe-follower-grip', [0.096, 0.014, 0.04], [0, 0, 0], black);
    follower.userData.live = handle.userData.live = true;
    handle.rotation.x = shoe.pitch;
    let marker = null;
    const updateMarker = () => {
      const { remaining, cutRemaining } = g.userData;
      const ahead = remaining - cutRemaining;
      g.userData.cutAtFront = pack.visible && cutRemaining != null && ahead === 0;
      if (!marker) return;
      marker.visible = pack.visible && cutRemaining != null && ahead >= 0;
      if (!marker.visible) return;
      // Halfway between the two neighbouring cards, or just in front
      // of the leading card when the marker is due to be taken out.
      inShoe(pose, ahead ? ahead - 0.5 : -1);
      placeCutCard(marker, pose, Math.min(1, ahead / 12));
    };
    const setCount = n => {
      const left = Math.max(0, Math.min(capacity, n));
      pack.count = left;
      g.userData.remaining = left;
      edges.visible = pack.visible && left > 0;
      edges.scale.y = Math.max(1, left) * Math.hypot(shoe.rise, shoe.step);
      edges.position.y = shoe.center[1] + Math.sin(shoe.pitch) * C.layouts.CARD_H / 2
        + shoe.rise * left / 2 + 0.00055;
      edges.position.z = shoe.center[2] - Math.cos(shoe.pitch) * C.layouts.CARD_H / 2
        - shoe.step * left / 2;
      printed.map.repeat.y = left / capacity;
      follower.position.set(0, 0.089 + left * shoe.rise, shoe.center[2] - left * shoe.step - 0.015);
      handle.position.copy(follower.position).add(new THREE.Vector3(0, 0.029, -0.054));
      updateMarker();
    };
    Object.assign(g.userData, {
      capacity, mouthLocal: [...shoe.contact], setCount, cutRemaining: null,
      setCutRemaining(n) {
        if (!marker && n != null) {
          marker = makeCutCard();
          marker.name = 'shoe-cut-card';
          g.add(marker);
        }
        g.userData.cutRemaining = n;
        updateMarker();
      },
      takeCard: () => setCount(pack.count - 1),
      openForShuffle(open) {
        pack.visible = !open;
        edges.visible = !open && pack.count > 0;
        follower.visible = handle.visible = !open;
        if (!open) setCount(pack.count);
        else updateMarker();
      },
    });
    setCount(capacity);
    return g;
  }

  function makeDiscardTray(decks = 4) {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: '#1a1714', roughness: 0.42, metalness: 0.2 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.018, 0.27), mat);
    base.position.y = 0.009; base.receiveShadow = true; g.add(base);
    // A low lip towards the players only, as the dealer has to get both
    // hands round the pile.
    const far = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.034, 0.01), mat);
    far.position.set(0, 0.035, 0.13); g.add(far);
    const capacity = decks * 52, pose = new THREE.Object3D();
    const pack = makePack(capacity, true);
    pack.name = 'discard-stock';
    for (let i = 0; i < capacity; i++) {
      pose.position.y = 0.019 + i * 0.00056;
      pose.updateMatrix();
      pack.setMatrixAt(i, pose.matrix);
    }
    g.add(pack);
    g.userData.setCount = n => {
      pack.count = Math.min(capacity, Math.max(0, n));
      pack.visible = pack.count > 0;
      g.userData.count = pack.count;
      g.userData.surface = 0.019 + pack.count * 0.00056;
    };
    g.userData.setCount(0);
    return g;
  }

  // A friction slide: horizontal speed decays to zero once, while the card
  // contacts the felt in the first third of travel. No ballistic hump or
  // elastic rebound, including when the shoe mouth starts above the felt.
  function sampleCardSlide(from, to, progress) {
    const t = Math.max(0, Math.min(1, progress));
    if (t === 1) return [...to];
    const travel = 1 - (1 - t) ** 2;
    const touch = Math.min(1, t / 0.3);
    const height = (1 - touch) ** 2;
    // Ride over cards already down, then settle beside them.
    const ride = 0.0016 * (1 - C.ik.smooth((t - 0.8) / 0.2));
    return [
      from[0] + (to[0] - from[0]) * travel,
      to[1] + (from[1] - to[1]) * height + Math.sin(touch * Math.PI) * 0.003 + ride * touch,
      from[2] + (to[2] - from[2]) * travel,
    ];
  }

  function dealCardTo(app, cardMesh, from, to, { ms = 420, flip = false, delay = 0, spin = true, sound = false, fromRotationZ, overTray = false } = {}) {
    if (app.REDUCED) { ms = Math.min(ms, 180); spin = false; }
    cardMesh.userData.cancelCardSlide?.();
    return new Promise((resolve) => {
      const gen = app.roomGen;
      let hook = null, timer = null, cancelled = false;
      const cancel = () => {
        cancelled = true;
        clearTimeout(timer);
        if (hook) app.offFrame(hook);
        resolve();
      };
      cardMesh.userData.cancelCardSlide = cancel;
      cardMesh.position.set(...from);
      const zEnd = cardMesh.rotation.z;
      const zStart = fromRotationZ ?? (spin ? zEnd - 0.09 : zEnd);
      cardMesh.rotation.z = zStart;
      if (!cardMesh.parent) app.scene.add(cardMesh);
      const start = () => {
        const t0 = performance.now();
        if (cancelled || app.roomGen !== gen) return resolve();
        if (sound) C.sound?.play('card');
        hook = () => {
          if (app.roomGen !== gen) { app.offFrame(hook); return resolve(); }
          const t = Math.min(1, (performance.now() - t0) / ms);
          cardMesh.position.set(...sampleCardSlide(from, to, t));
          // Keep a discarded packet above the tray lip until it has
          // cleared the side wall, then drop it onto the discard pile.
          if (overTray) {
            const u = Math.max(0, (t - 0.62) / 0.38);
            cardMesh.position.y = from[1] + (to[1] - from[1]) * u * u;
          }
          cardMesh.rotation.z = zStart + (zEnd - zStart) * (1 - (1 - t) ** 3);
          if (t >= 1) {
            cardMesh.position.set(...to);
            cardMesh.rotation.z = zEnd;
            app.offFrame(hook);
            if (flip) cardMesh.userData.flip(Math.min(220, ms), resolve);
            else resolve();
          }
        };
        hook.cancel = cancel;
        app.onFrame(hook);
      };
      if (delay > 0) timer = setTimeout(start, delay);
      else start();
    });
  }

  // Keep a visible card under the dealing palm from shoe contact to release.
  // Both rig implementations may provide grab/release events. A cancelled or
  // unavailable path completes safely; the next deal waits for arm recovery
  // as well as the card settling so sequential rounds never interrupt a draw.
  function dealCardWithDealer(app, rig, mesh, from, to, opts = {}) {
    const { table, layout } = opts.deal || {};
    const tableQ = table?.getWorldQuaternion(new THREE.Quaternion());
    const yaw = tableQ ? 2 * Math.atan2(tableQ.y, tableQ.w) : 0;
    const faceUp = () => mesh.rotation.set(-Math.PI / 2, 0, yaw + (opts.rotationZ || 0));
    if (!rig || (layout && app.REDUCED)) {
      opts.onGrab?.();
      if (layout) faceUp();
      return dealCardTo(app, mesh, from, to, layout ? { ...opts, fromRotationZ: yaw } : opts);
    }
    const gen = app.roomGen;
    mesh.position.set(...from);
    // The visible front card belongs to the shoe until pressure is made.
    if (layout) mesh.visible = false;
    app.scene.add(mesh);
    let held = false, released = false, cancelled = false, side = 'R', finishFlight;
    let transferOffset = null, transferTime = 0;
    const flight = new Promise((resolve) => { finishFlight = resolve; });
    const point = (p) => Array.isArray(p) ? p : [p.x, p.y, p.z];
    // Bend the stock over the lip, conserving distance along its length.
    // Only the red back is exposed. Both sides share one geometry, so hide
    // the face until its mirrored plane is flat again.
    let bend = null;
    const grip = layout && new THREE.Vector3();
    const press = layout && new THREE.Vector3(-0.073, 0, 0.029).applyQuaternion(tableQ);
    function flatten() {
      if (!bend) return;
      bend.position.array.set(bend.original);
      bend.position.needsUpdate = true;
      bend.geometry.computeVertexNormals();
      mesh.children[0].visible = true;
      bend = mesh.userData.bend = null;
    }
    function draw(t) {
      const { grab, clear, outlet } = C.handPaths.deal;
      const distance = 0.218 * C.ik.smooth((t - grab) / (clear - grab));
      const sin = Math.sin(layout.shoePitch), cos = Math.cos(layout.shoePitch);
      const lip = (layout.shoeCardCenter[1] - layout.feltY - outlet) / sin;
      const run = s => Math.min(s, lip) * cos + Math.max(0, s - lip);
      const rise = s => -Math.min(s, lip) * sin;
      const along = run(distance), height = rise(distance);
      mesh.position.set(...layout.shoeCardCenter).add(grip.set(
        along * Math.sin(layout.shoeYaw), height, along * Math.cos(layout.shoeYaw)));
      table.localToWorld(mesh.position);
      mesh.rotation.set(Math.PI / 2, yaw + layout.shoeYaw, 0, 'YXZ');
      const geometry = (mesh.children[1] || mesh.children[0])?.geometry;
      if (!geometry) return;
      const position = geometry.attributes.position;
      if (!bend) bend = mesh.userData.bend = { geometry, position, original: position.array.slice() };
      if (mesh.children[1]) mesh.children[0].visible = false;
      for (let i = 0; i < position.count; i++) {
        const s = distance + bend.original[i * 3 + 1];
        position.setXYZ(i, bend.original[i * 3], run(s) - along, rise(s) - height);
      }
      position.needsUpdate = true;
      geometry.computeVertexNormals();
    }
    function carry(t, palm) {
      const { clear, edge, inset } = C.handPaths.deal;
      if (t <= clear) return draw(t);
      flatten();
      const left = side === 'L';
      const pose = C.handPaths.cardPose(side, t, layout === C.layouts.blackjack);
      const pivot = left ? 1 - C.ik.smooth((t - clear) / (0.49 - clear)) : 0;
      // Pivot about the pad, then about the pinched rear corner. The two
      // anchors describe the identical card plane at the transfer frame.
      mesh.rotation.set(-Math.PI / 2, yaw + (Math.PI + layout.shoeYaw) * pivot,
        pose.roll + (left ? Math.PI : 0), 'YZX');
      // Hook the thumb around the trailing edge before drawing the
      // corner between the finger pads. The other hand enters side-on.
      const hook = left ? 0.023 * C.ik.smooth((t - 0.33) / 0.043) * C.ik.smooth((0.41 - t) / 0.028) : 0;
      grip.set(left ? -edge : edge, inset + hook, 0).applyQuaternion(mesh.quaternion);
      if (left && pose.pinch < 1) {
        grip.lerp(press, 1 - pose.pinch);
      }
      mesh.position.copy(palm).sub(grip);
    }
    const track = () => {
      if (app.roomGen !== gen) {
        held = false; app.offFrame(track); finishFlight(); return;
      }
      if (!held || layout) return;
      const palm = rig.handContactWorld?.(side) || rig.handWorld?.(side);
      if (palm) {
        const position = point(palm);
        const remaining = transferOffset ? Math.max(0, 1 - (performance.now() - transferTime) / 140) : 0;
        const ease = remaining * remaining * (3 - 2 * remaining);
        mesh.position.set(...position.map((value, index) => value + (transferOffset?.[index] || 0) * ease));
      }
    };
    track.cancel = () => {
      cancelled = true; held = false; app.offFrame(track);
      flatten();
      mesh.userData.cancelCardSlide?.(); finishFlight();
    };
    mesh.userData.cancelCardDeal = track.cancel;
    const release = (world, meta = {}) => {
      if (cancelled || released || app.roomGen !== gen) return;
      released = true;
      if (!held) opts.onGrab?.();
      held = false;
      app.offFrame(track);
      let start = meta.contactWorld || world;
      if (layout) {
        flatten();
        if (start) {
          side = 'R';
          carry(C.handPaths.deal.release, start);
          start = mesh.position;
        }
        mesh.visible = true;
        mesh.rotation.order = 'XYZ';
        faceUp();
      } else if (opts.rotationZ !== undefined) mesh.rotation.z = opts.rotationZ;
      dealCardTo(app, mesh, start ? point(start) : [mesh.position.x, mesh.position.y, mesh.position.z],
        to, layout ? { ...opts, fromRotationZ: yaw } : opts).then(finishFlight);
    };
    const refs = { shoe: from, target: opts.rigTarget || to, ...opts.refs };
    if (layout && opts.ms) {
      const { edge, inset } = C.handPaths.deal;
      const center = new THREE.Vector3(...refs.target)
        .sub(new THREE.Vector3(edge, 0, -inset).applyQuaternion(tableQ));
      // The friction slide starts at twice its average speed. Express it
      // in metres per gesture so slow motion preserves the same stroke.
      const velocity = new THREE.Vector3(...to).sub(center);
      velocity.y = 0;
      refs.pitchVelocity = velocity.multiplyScalar(2 * opts.gestureMs / opts.ms).clampLength(0, 5.5);
    }
    const shoe = opts.deal?.table.userData.shoe;
    const play = rig.play(app, opts.action || 'dealCard', {
      ms: opts.gestureMs,
      onProgress: t => {
        if (cancelled || app.roomGen !== gen) return;
        if (layout && held) {
          const palm = rig.handContactWorld?.(side) || rig.handWorld?.(side);
          if (palm) carry(t, palm);
        }
        opts.onProgress?.(t);
      },
      refs, stacks: shoe && (() => shoeFront(shoe)),
      on: {
        grab: (world, meta = {}) => {
          if (cancelled || released || held || app.roomGen !== gen) return;
          held = true; side = meta.side || 'R';
          opts.onGrab?.();
          if (layout) mesh.visible = true;
          const palm = meta.contactWorld || world;
          if (palm) mesh.position.set(...point(palm));
        },
        contact: (world, meta = {}) => {
          if (cancelled || released || !held || app.roomGen !== gen) return;
          const palm = meta.contactWorld || world;
          if (!palm) return;
          if (!layout) {
            const incoming = point(palm);
            transferOffset = [mesh.position.x, mesh.position.y, mesh.position.z].map((value, index) => value - incoming[index]);
            transferTime = performance.now();
          }
          side = meta.side || side;
          opts.onTransfer?.(world, meta);
        },
        release,
      },
    });
    // Procedural rigs register their pose update in play(). Read the palm
    // afterwards, so a held card never trails that pose by one render frame.
    // Reduced-motion rigs can release synchronously during play().
    if (!released && !cancelled) app.onFrame(track);
    return Promise.resolve(play).then(() => {
      if (cancelled || app.roomGen !== gen) { app.offFrame(track); finishFlight(); }
      else if (!released) release(null);
      return flight;
    });
  }

  // Shared reveal for flat-lying cards (was duplicated in 3 room files).
  // A watcher frame hook carries the roomGen guard + cancel contract: a room
  // switch mid-flip resolves the promise promptly instead of leaving the
  // caller awaiting a tween on a torn-down room. (Double-resolve is safe.)
  function flipFlatCard(app, mesh, ms) {
    if (app.REDUCED) ms = Math.min(ms, 180);
    return new Promise((resolve) => {
      const gen = app.roomGen;
      const guard = () => {
        if (app.roomGen !== gen) { app.offFrame(guard); resolve(); }
      };
      guard.cancel = () => { app.offFrame(guard); resolve(); };
      app.onFrame(guard);
      const baseY = mesh.position.y;
      C.tween.to(mesh.position, { y: baseY + 0.05 }, ms / 2, 'outCubic', () => {
        C.tween.to(mesh.position, { y: baseY }, ms / 2, 'outQuart');
      });
      mesh.userData.flip(ms, () => { app.offFrame(guard); resolve(); });
    });
  }

  // Painted card box: a thin transparent decal plane, dashed cream outline,
  // sized to the card footprint + margin. Lay at feltY + 0.002.
  function makeCardBoxDecal({ label = '', sideways = false } = {}) {
    const w = C.layouts.CARD_W + 0.024, h = C.layouts.CARD_H + 0.024;
    const pw = 128, ph = Math.round(pw * h / w);
    const tx = C.assets.canvasTexture(pw, ph, (ctx) => {
      ctx.clearRect(0, 0, pw, ph);
      ctx.strokeStyle = 'rgba(240,216,120,0.65)';
      ctx.lineWidth = 5;
      ctx.setLineDash([12, 9]);
      C.assets.roundRect(ctx, 6, 6, pw - 12, ph - 12, 12); ctx.stroke();
      ctx.setLineDash([]);
      if (label) {
        ctx.fillStyle = 'rgba(240,216,120,0.8)';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = 'bold 26px Georgia, serif';
        ctx.fillText(label, pw / 2, ph / 2);
      }
    });
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: tx, transparent: true, depthWrite: false }),
    );
    mesh.rotation.x = -Math.PI / 2;
    if (sideways) mesh.rotation.z = Math.PI / 2;
    mesh.renderOrder = 1;
    return mesh;
  }

  C.cards = { frontPanels, loose, disposeProp, makeCard, makeCutCard, placeCutCard, makeShoe, makePack, inShoe, makeDiscardTray, sampleCardSlide, dealCardTo, dealCardWithDealer, flipFlatCard, makeCardBoxDecal };
  C.assets.makeCard = makeCard;
})();
