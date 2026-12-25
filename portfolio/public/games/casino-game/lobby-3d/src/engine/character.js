(() => {
  const C = (globalThis.CASINO ??= {});

  // GLB dealer characters: preload once, clone per dealer, mocap idle via
  // AnimationMixer, with a two-bone IK arm layer (Task 7, see makeImpl's
  // "IK bone aiming" / "IK path runner" sections) driving hand-path actions
  // (dealCard, sweepChips, payChips, spinReach, spinFollow, placeDolly,
  // tapRack) over that mocap base.
  // Bone/clip names below are taken from the real committed
  // assets/manifest.json (Quaternius universal rig, UE-style names, one
  // deviation: 'Head' is capitalized) — confirmed against the actual parsed
  // GLB via a node:vm harness (every mapped bone resolves, mixer.clipAction
  // plays without throwing). See task-5-report.md for the harness + output.
  const BONE_MAP = {
    hips: 'pelvis', spine: 'spine_01', chest: 'spine_03',
    neck: 'neck_01', head: 'Head',
    shoulderL: 'clavicle_l', upperArmL: 'upperarm_l', foreArmL: 'lowerarm_l', handL: 'hand_l',
    shoulderR: 'clavicle_r', upperArmR: 'upperarm_r', foreArmR: 'lowerarm_r', handR: 'hand_r',
  };
  const IDLE_CLIP = 'Idle_Loop';
  const TALK_CLIP = 'Idle_Talking_Loop';

  // Task 6: gesture -> mocap clip map. The brief guessed Quaternius names
  // (Wave/Yes/No) that do NOT exist in this committed pack — see
  // assets/manifest.json (dumped in task-6-report.md). Real available clips:
  // A_TPose, Dance_Loop, Hit_Chest, Hit_Head, Idle_Loop, Idle_Talking_Loop,
  // Idle_Torch_Loop, Interact, Jog_Fwd_Loop, PickUp_Table, Punch_Cross,
  // Punch_Jab, Sitting_*, Spell_Simple_*, Sprint_Loop, Walk_Formal_Loop,
  // Walk_Loop. Candidates tried in the browser at the vestibule (receptionist
  // wave-on-approach + the gate welcomeSweep) — see task-6-report.md for the
  // full comparison:
  //   - 'Interact' (2.0s): a two-handed forward-reach-and-return, reads
  //     clearly as an inviting "come in / this way" gesture at both its
  //     native speed (wave) and sped up under an ms override (welcomeSweep).
  //   - 'Spell_Simple_Shoot' (0.5s): one arm snaps up to a raised
  //     palm-forward "halt!" pose almost instantly, then drops — too fast
  //     and forceful to land as a welcome, and over so quick it's barely
  //     perceptible at native speed — rejected for both.
  //   - 'PickUp_Table' (0.833s): both arms reach DOWN toward table height
  //     with a forward lean — wrong silhouette entirely for a standing
  //     greeting/usher gesture — rejected.
  // Chosen: BOTH gesture names map to 'Interact', same clip at different
  // speeds (native ~2s for the unhurried lobby-entry wave, sped up via the
  // caller's existing `ms: 900` override for the brisker gate-side sweep) —
  // exactly the "same clip, different ms" shape the task called out as an
  // acceptable outcome.
  const MOCAP_MAP = {
    wave: { clip: 'Interact', track: 'arms' },
    welcomeSweep: { clip: 'Interact', track: 'arms' },
  };

  // nod / headShake: NO mocap clip exists for either (nothing in the pack
  // reads as an acknowledgement nod or a refusal head-shake — the closest,
  // Hit_Head, is a reaction-to-impact flinch, not a voluntary gesture).
  // Implemented as procedural one-shot deltas on the neck_01 bone instead,
  // mirroring the OLD procedural rig's feel (src/logic/gestures.js
  // CLIPS.nod/headShake): nod pitches down ~0.28 rad and back over 550ms;
  // headShake yaws ±0.3 rad over 650ms. See makeImpl's applyHeadGesture()
  // for the post-mixer application mechanics (mixer.update() overwrites bone
  // transforms every call, so this must layer on AFTER it, every frame —
  // same trick applyLook() already uses for the look-at layer).
  const HEAD_GESTURES = {
    nod: { dur: 550, axis: 'pitch', keys: [
      { at: 0.40, ease: 'outCubic', v: 0.28 },
      { at: 1.00, ease: 'inOutCubic', v: 0 },
    ] },
    headShake: { dur: 650, axis: 'yaw', keys: [
      { at: 0.20, ease: 'inOutCubic', v: 0.3 },
      { at: 0.45, ease: 'inOutCubic', v: -0.3 },
      { at: 0.70, ease: 'inOutCubic', v: 0.18 },
      { at: 1.00, ease: 'inOutCubic', v: 0 },
    ] },
  };
  const HEAD_EASE = {
    outCubic: (t) => 1 - Math.pow(1 - t, 3),
    inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  };
  // Samples a {at,ease,v} keyframe curve at fraction t in [0,1], with an
  // implicit (0, v:0) start key — the gesture is an ADDITIVE offset from
  // whatever the mixer/look-at layer already put on the bone this frame, so
  // it always starts and ends at 0 (a no-op offset) by construction.
  function sampleHeadCurve(keys, t) {
    let prevAt = 0, prevV = 0;
    for (const k of keys) {
      if (t <= k.at) {
        const span = k.at - prevAt;
        const lt = span <= 0 ? 1 : Math.max(0, Math.min(1, (t - prevAt) / span));
        return prevV + (k.v - prevV) * HEAD_EASE[k.ease](lt);
      }
      prevAt = k.at; prevV = k.v;
    }
    return keys[keys.length - 1].v;
  }

  const state = { ready: null, template: null, clips: null, pending: [], failed: false };

  async function fetchGlb(url, timeoutMs = 10000) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: ctl.signal });
      if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
      return await res.arrayBuffer();
    } finally { clearTimeout(timer); }
  }

  const parseGlb = (buf) => new Promise((resolve, reject) =>
    new THREE.GLTFLoader().parse(buf, '', resolve, reject));

  async function preload(baseUrl = './assets/') {
    if (state.ready) return;
    state.ready = 'loading';
    try {
      const [charBuf, clipBuf] = await Promise.all([
        fetchGlb(baseUrl + 'dealer-characters.glb'),
        fetchGlb(baseUrl + 'dealer-clips.glb'),
      ]);
      const [charGltf, clipGltf] = await Promise.all([parseGlb(charBuf), parseGlb(clipBuf)]);
      // validate every mapped bone exists
      const names = new Set();
      charGltf.scene.traverse((o) => names.add(o.name));
      for (const bone of Object.values(BONE_MAP)) {
        if (!names.has(bone)) throw new Error(`bone missing from GLB: ${bone}`);
      }
      state.template = charGltf.scene;
      state.clips = clipGltf.animations.concat(charGltf.animations);
      if (!state.clips.find((c) => c.name === IDLE_CLIP)) throw new Error(`idle clip missing: ${IDLE_CLIP}`);
      // v2 GLBs carry the tuxedo-bake landmarks in scene.extras (GLTFLoader
      // surfaces extras as userData) — without them the tint regions can't
      // be computed, so treat their absence as a load failure (fallback).
      const extras = charGltf.scene.userData || {};
      if (!extras.dealerLandmarks?.skinBase) throw new Error('dealerLandmarks missing from GLB');
      state.landmarks = extras.dealerLandmarks;
      state.hairstyles = extras.hairstyles || [];
      state.ready = 'ready';
      // One a frame: dressing a whole casino at once holds up the page.
      while (state.pending.length) {
        state.pending.shift()();
        if (state.pending.length && globalThis.requestAnimationFrame) await new Promise(requestAnimationFrame);
      }
    } catch (err) {
      state.ready = 'failed';
      state.pending.length = 0;
      console.warn('[character] GLB dealers unavailable, keeping procedural rigs:', err.message);
    }
  }

  function findClip(name) { return state.clips.find((c) => c.name === name) || null; }

  // ---------------------------------------------------------------------
  // v2 dressing (docs/superpowers/specs/2026-07-17-dealer-glb-v2-fixes-
  // design.md). The tuxedo is BAKED into the body base-color texture by
  // tools/build-dealer-assets.mjs — crisp lapel/placket/cuff/belt lines in
  // UV space, face + hand skin texels kept from the original pack texture
  // (so the face has real shading and the eyes mesh has its pupil texture
  // back). The texture is painted in light NEUTRAL tones; per-dealer variety
  // comes from a per-vertex tint multiplied with the texture in the shader:
  //   SKIN     tint = SKINS[seed] / landmarks.skinBase (ratio keeps the
  //            texture's own face shading, just shifts the tone)
  //   SUIT     tint = VESTS[seed] (jacket painted ~0.79 gray -> dark suit)
  //   TROUSERS fixed charcoal (belt texels are near-black already)
  //   WHITE    shirt/cuffs/buttons/shoes — painted final in the texture
  // Vertex regions use the SAME bind-pose position rules as the texture
  // bake — the numbers travel inside the GLB (scene.extras.dealerLandmarks),
  // so bake and runtime can never drift apart. Boundary triangles blend the
  // tint across one edge; the crisp texture lines dominate visually.
  // Rendered through the linear pipeline the old #1b1e26 trousers displayed
  // as ~0.37 sRGB — pale gray that read as BARE LEGS from a few metres, and
  // the white-tinted feet kept the mesh's toe shading visible ("barefoot
  // dealer"). Trousers now sit just above the jacket's darkness and the
  // feet get their own near-black tint so the toe geometry reads as shoes.
  const TROUSERS_TINT = [0.045, 0.05, 0.062];
  const SHOES_TINT = [0.05, 0.05, 0.055];

  // Tint group of a bind-pose vertex — mirrors classify() in
  // tools/build-dealer-assets.mjs, collapsed to the tint groups.
  function tintGroupAt(x, y, z, L) {
    const ax = Math.abs(x);
    if (ax > L.wristX) return 'SKIN';
    // The source's shoulders rise above collarY, which the texture still
    // paints as skin. Skin starts behind the shirt collar, all the way round.
    const around = Math.atan2(ax, z - NECK_Z) * 180 / Math.PI;
    if (y > L.collarY) return y > SHIRT_COLLAR.top(around) - 0.014 ? 'SKIN' : 'YOKE';
    if (y < L.ankleY) return 'SHOES';
    if (ax > L.cuffX && y > 1.30) return 'SUIT';         // inside the shirt cuffs
    if (y > L.collarBandY && around < JACKET_COLLAR.from) return 'WHITE';  // collar edge
    if (y < L.beltTop) return 'TROUSERS';                // trousers + belt band
    if (z > L.frontZMin) {
      if (y >= L.vBottomY && y <= L.vTopY) {
        const half = L.vHalfTop * (y - L.vBottomY) / (L.vTopY - L.vBottomY);
        if (ax < half) return 'WHITE';                   // shirt V
      }
    }
    return 'SUIT';
  }

  // Bakes the per-dealer tint as a 'color' BufferAttribute. The caller MUST
  // have cloned the geometry first — SkeletonUtils.clone() shares geometry
  // across every dealer clone, so writing here without cloning would leak
  // this dealer's tint onto all the others (see the call site).
  function bakeTintColors(geometry, L, skinTint, suitTint) {
    const pos = geometry.attributes.position;
    // The grey the texture has for the jacket over the skin it has there, and
    // half of that, as faces along the border show some of both.
    const yoke = [173, 130, 89].map((skin, i) => suitTint[i] * (1 + 201 / skin) / 2);
    const groups = { SKIN: skinTint, SUIT: suitTint, YOKE: yoke, TROUSERS: TROUSERS_TINT, SHOES: SHOES_TINT, WHITE: [1, 1, 1] };
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const g = groups[tintGroupAt(pos.getX(i), pos.getY(i), pos.getZ(i), L)];
      colors[i * 3] = g[0]; colors[i * 3 + 1] = g[1]; colors[i * 3 + 2] = g[2];
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }

  // The source is an athletic body. Re-cut the clothed surface into a
  // smooth jacket and tapered sleeves; painted lapels alone leave exposed
  // pectorals and biceps visible through the "suit". Skin, facial features,
  // UVs and the original skeleton stay intact.
  const SLEEVE_END = 0.680;
  function tailorSilhouette(mesh) {
    const { position: p, skinIndex: indices, skinWeight: weights } = mesh.geometry.attributes;
    if (!indices || !weights) return;
    const names = mesh.skeleton.bones.map(b => b.name);
    for (let i = 0; i < p.count; i++) {
      let bone = '', weight = -1;
      for (let k = 0; k < 4; k++) {
        const w = weights.array[i * 4 + k];
        if (w > weight) { weight = w; bone = names[indices.array[i * 4 + k]]; }
      }
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (/^(spine_|pelvis)/.test(bone) && y > 0.94 && y < 1.49) {
        const height = Math.max(0, Math.min(1, (y - 0.96) / 0.46));
        const width = 0.158 + 0.052 * height;
        const depth = 0.108 + 0.023 * height;
        const angle = Math.atan2((z + 0.022) / 0.13, x / 0.205);
        const blend = Math.min(1, (y - 0.94) / 0.04, (1.49 - y) / 0.065) * 0.90;
        p.setX(i, x + (Math.cos(angle) * width - x) * blend);
        p.setZ(i, z + (Math.sin(angle) * depth - 0.022 - z) * blend);
      } else if (/^(upperarm|lowerarm)_/.test(bone)) {
        const along = Math.max(0, Math.min(1, (Math.abs(x) - 0.23) / 0.46));
        const radius = 0.061 - 0.029 * along;
        const dy = y - 1.4555, dz = z + 0.069;
        const length = Math.hypot(dy, dz);
        // The last ring of the sleeve becomes its hem, over the shirt cuff,
        // and the wrist is slim enough to come out of both.
        if (length > 0.001 && Math.abs(Math.abs(x) - 0.64) < 0.008) {
          p.setXYZ(i, Math.sign(x) * SLEEVE_END, 1.4555 + dy / length * 0.040, -0.069 + dz / length * 0.040);
        } else if (Math.abs(x) > 0.69) {
          const slim = Math.min(1, (0.0335 + Math.max(0, Math.abs(x) - 0.702)) / length);
          p.setXYZ(i, x, 1.4555 + dy * slim, -0.069 + dz * slim);
        } else if (length > 0.001) {
          const blend = Math.min(0.85, Math.max(0, (Math.abs(x) - 0.21) / 0.065));
          p.setY(i, y + (1.4555 + dy / length * radius - y) * blend);
          p.setZ(i, z + (-0.069 + dz / length * radius * 0.92 - z) * blend);
        }
      }
    }
    p.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
    mesh.geometry.computeBoundingBox();
    mesh.geometry.computeBoundingSphere();
  }

  function clothedBody(group) {
    let body = null;
    const points = o => o.geometry.attributes.position.count;
    group.traverse(o => { if (o.isSkinnedMesh && !(body && points(body) >= points(o))) body = o; });
    return body;
  }

  // Looks straight back at the front of the jacket: where the cloth is at
  // (x, y) in the bind pose, which way it faces and which bones carry it.
  function clothFront(body) {
    const { position } = body.geometry.attributes, index = body.geometry.index.array;
    const faces = [];
    for (let f = 0; f < index.length; f += 3) {
      const [a, b, c] = [index[f], index[f + 1], index[f + 2]];
      const x = [a, b, c].map(i => position.getX(i)), y = [a, b, c].map(i => position.getY(i));
      const box = [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)];
      if (box[1] < -0.2 || box[0] > 0.2 || box[3] < 1.1 || box[2] > 1.6) continue;
      const area = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0]);
      if (area > 1e-9) faces.push({ v: [a, b, c], x, y, area, box });
    }
    return (px, py) => {
      let hit = null;
      for (const { v, x, y, area, box } of faces) {
        if (px < box[0] - 1e-6 || px > box[1] + 1e-6 || py < box[2] - 1e-6 || py > box[3] + 1e-6) continue;
        const k1 = ((px - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (py - y[0])) / area;
        const k2 = ((x[1] - x[0]) * (py - y[0]) - (px - x[0]) * (y[1] - y[0])) / area;
        const k = [1 - k1 - k2, k1, k2];
        if (Math.min(...k) < -1e-6) continue;
        const z = v.reduce((sum, i, n) => sum + position.getZ(i) * k[n], 0);
        if (!hit || z > hit.point.z) hit = { v, k, point: new THREE.Vector3(px, py, z) };
      }
      return hit && clothAt(body, hit);
    };
  }

  // One point of a face of the body: `v` its corners, `k` the share of each.
  function clothAt(body, { v, k, point }) {
    const { normal, skinIndex, skinWeight } = body.geometry.attributes;
    const facing = new THREE.Vector3(), bones = new Map();
    v.forEach((i, n) => {
      facing.addScaledVector(new THREE.Vector3().fromBufferAttribute(normal, i), k[n]);
      for (let j = 0; j < 4; j++) {
        const bone = skinIndex.array[i * 4 + j], weight = skinWeight.array[i * 4 + j] * k[n];
        if (weight > 0) bones.set(bone, (bones.get(bone) ?? 0) + weight);
      }
    });
    const carried = [...bones].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const total = carried.reduce((sum, [, weight]) => sum + weight, 0);
    return { point, normal: facing.normalize(), bones: carried.map(([bone, weight]) => [bone, weight / total]) };
  }

  // The same from inside the neck, looking out level at a height `y`. The
  // angle runs from the throat (0) over the shoulders to the nape (±180).
  const NECK_Z = -0.02;
  function clothAround(body) {
    const { position } = body.geometry.attributes, index = body.geometry.index.array, faces = [];
    for (let f = 0; f < index.length; f += 3) {
      const v = [index[f], index[f + 1], index[f + 2]];
      const corners = v.map(i => new THREE.Vector3().fromBufferAttribute(position, i));
      const y = corners.map(c => c.y);
      if (Math.max(...y) > 1.44 && Math.min(...y) < 1.62 && corners.every(c => Math.abs(c.x) < 0.3)) faces.push({ v, corners });
    }
    const ray = new THREE.Ray(), at = new THREE.Vector3(), share = new THREE.Vector3();
    return (degrees, y) => {
      const angle = degrees * Math.PI / 180;
      ray.origin.set(0, y, NECK_Z);
      ray.direction.set(Math.sin(angle), 0, Math.cos(angle));
      let hit = null, far = 0;
      for (const { v, corners } of faces) {
        if (!ray.intersectTriangle(...corners, false, at) || at.distanceTo(ray.origin) <= far) continue;
        far = at.distanceTo(ray.origin);
        THREE.Triangle.getBarycoord(at, ...corners, share);
        hit = { v, k: share.toArray(), point: at.clone() };
      }
      return hit && clothAt(body, hit);
    };
  }

  // How high things stand around the neck, by the angle. The shirt collar
  // rises to the nape and shows a finger's breadth above that of the jacket.
  const heights = (angles, y) => {
    const line = new THREE.CubicInterpolant(angles, y, 1);
    return degrees => line.evaluate(degrees > 180 ? 360 - degrees : Math.abs(degrees))[0];
  };
  const SHIRT_COLLAR = {
    lift: [0.0035, 0.0035],
    top: heights([0, 45, 90, 135, 180], [1.550, 1.562, 1.588, 1.602, 1.604]),
    foot: heights([0, 45, 90, 135, 180], [1.520, 1.520, 1.545, 1.565, 1.565]),
  };
  const JACKET_COLLAR = {
    from: 42, lift: [0.0075, 0.0055],
    top: heights([42, 65, 90, 135, 180], [1.522, 1.548, 1.572, 1.588, 1.590]),
    foot: heights([42, 50, 58, 66, 74, 82, 90, 98, 114, 135, 180], [1.505, 1.478, 1.452, 1.470, 1.493, 1.513, 1.532, 1.544, 1.553, 1.555, 1.549]),
  };

  // Stands a collar round the neck. It turns in at the top, down to the
  // skin, so that it has an edge. One without a `from` closes on itself.
  function foldCollar(stitch, around, { from, lift: [high, low], top, foot }) {
    const ROWS = 6, start = from ?? -180, end = 360 + (from ? -from : start), steps = Math.round((end - start) / 6);
    const columns = [], triangles = [];
    for (let i = 0; i <= steps; i++) {
      if (i === steps && !from) { columns.push(columns[0]); break; }
      const degrees = start + (end - start) * i / steps, y = top(degrees), drop = y - foot(degrees);
      const column = [stitch(around(degrees, y - 0.003), 0.001)];
      for (let j = 0; j <= ROWS; j++) column.push(stitch(around(degrees, y - drop * j / ROWS), high + (low - high) * j / ROWS));
      columns.push(column);
    }
    for (let i = 1; i <= steps; i++) for (let j = 0; j <= ROWS; j++) {
      const a = columns[i - 1], b = columns[i];
      triangles.push(a[j], a[j + 1], b[j], b[j], a[j + 1], b[j + 1]);
    }
    return triangles;
  }

  // Flat outlines laid over the cloth. Each is cut fine enough to follow the
  // chest and takes the skinning of the cloth under it, so it stays on the
  // jacket in every pose.
  function layOnCloth(front, panels, lift, around, collar, cuts = 10) {
    const position = [], normal = [], skinIndex = [], skinWeight = [], triangles = [];
    const stitch = (cloth, lift) => {
      position.push(...cloth.point.addScaledVector(cloth.normal, lift).toArray());
      normal.push(...cloth.normal.toArray());
      for (let k = 0; k < 4; k++) {
        skinIndex.push(cloth.bones[k]?.[0] ?? 0); skinWeight.push(cloth.bones[k]?.[1] ?? 0);
      }
      return position.length / 3 - 1;
    };
    for (const outline of panels) {
      const flat = outline.map(([x, y]) => new THREE.Vector2(x, y));
      for (const corners of THREE.ShapeUtils.triangulateShape(flat, [])) {
        let [a, b, c] = corners.map(i => flat[i]);
        if (THREE.ShapeUtils.area([a, b, c]) < 0) [b, c] = [c, b];
        const at = [];
        for (let i = 0; i <= cuts; i++) for (let j = 0; j <= cuts - i; j++) {
          const x = a.x + ((b.x - a.x) * i + (c.x - a.x) * j) / cuts, y = a.y + ((b.y - a.y) * i + (c.y - a.y) * j) / cuts;
          (at[i] ??= [])[j] = stitch(front(x, y), lift);
        }
        for (let i = 0; i < cuts; i++) for (let j = 0; j < cuts - i; j++) {
          triangles.push(at[i][j], at[i + 1][j], at[i][j + 1]);
          if (j < cuts - i - 1) triangles.push(at[i + 1][j], at[i + 1][j + 1], at[i][j + 1]);
        }
      }
    }
    const first = position.length / 3, collarFaces = foldCollar(stitch, around, collar);
    triangles.push(...collarFaces);
    // Its shine follows its own fold, not the neck and shoulders below.
    const fold = new THREE.BufferGeometry();
    fold.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    fold.setIndex(collarFaces);
    fold.computeVertexNormals();
    normal.splice(first * 3, Infinity, ...fold.attributes.normal.array.slice(first * 3));
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
    geometry.setIndex(triangles);
    return geometry;
  }

  function attachTailoring(group, bones) {
    group.updateMatrixWorld(true);
    const satin = new THREE.MeshStandardMaterial({ color: '#171c25', roughness: 0.58, metalness: 0, side: THREE.DoubleSide });
    const shirt = new THREE.MeshStandardMaterial({ color: '#eee9df', roughness: 0.80, side: THREE.DoubleSide });
    const gold = C.assets.goldMaterial();
    const body = clothedBody(group);
    // Measured and cut once, on the first to be dressed, for all of them.
    const cloth = state.JacketTrim && state.ShirtTrim ? null : { front: clothFront(body), around: clothAround(body) };
    state.buttonAt ??= cloth?.front(0, 1.158).point;
    const trim = (name, material, lift, collar, panels) => {
      const geometry = state[name] ??= layOnCloth(cloth.front, panels, lift, cloth.around, collar);
      const mesh = new THREE.SkinnedMesh(geometry, material);
      mesh.name = name; mesh.receiveShadow = true;
      mesh.frustumCulled = false;   // three would test the bind pose, half a metre from a dealer at full reach
      mesh.userData.noShadow = true;   // it lies on the jacket, which casts one already
      mesh.position.copy(body.position); mesh.quaternion.copy(body.quaternion); mesh.scale.copy(body.scale);
      body.parent.add(mesh);
      mesh.updateMatrixWorld(true);
      mesh.bind(body.skeleton, body.bindMatrix);
    };
    const pair = points => [points, points.map(([x, y]) => [-x, y])];
    trim('JacketTrim', satin, 0.0050, JACKET_COLLAR, [
      ...pair([[0.057, 1.515], [0.127, 1.455], [0.090, 1.401], [0.104, 1.375], [0, 1.170], [0.002, 1.196], [0.044, 1.405]]),   // lapels, meeting at the button
      [[0.092, 1.377], [0.174, 1.374], [0.174, 1.362], [0.092, 1.365]],   // the welt of the breast pocket
    ]);
    trim('ShirtTrim', shirt, 0.0035, SHIRT_COLLAR, [
      // the front, under the lapels, in two parts that meet where the chest is fullest
      [[0.054, 1.520], [0.049, 1.442], [-0.049, 1.442], [-0.054, 1.520]],
      [[0.049, 1.442], [0.046, 1.405], [0.006, 1.188], [-0.006, 1.188], [-0.046, 1.405], [-0.049, 1.442]],
      ...pair([[0.003, 1.549], [0.046, 1.557], [0.060, 1.512], [0.034, 1.486]]),   // the points of the collar
      [[0.102, 1.376], [0.119, 1.397], [0.132, 1.380], [0.148, 1.391], [0.160, 1.374]],   // pocket square
    ]);
    for (const side of ['L', 'R']) {
      const hand = bones['hand' + side], fore = bones['foreArm' + side];
      const position = hand.getWorldPosition(new THREE.Vector3());
      const direction = position.clone().sub(fore.getWorldPosition(new THREE.Vector3())).normalize();
      // It comes out of the sleeve by a good two centimetres and ends short
      // of the joint, where the hand starts to widen towards the thumb.
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.0365, 0.0330, 0.058, 18), shirt);
      cuff.name = 'ShirtCuff' + side;
      cuff.position.copy(position).addScaledVector(direction, -0.061);
      cuff.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
      cuff.castShadow = true;
      // A shirt cuff stays coaxial with the sleeve when the wrist bends.
      // The mount follows the animated forearm length as well as its roll.
      const mount = new THREE.Group();
      mount.name = 'CuffMount' + side;
      mount.position.copy(hand.position);
      fore.add(mount);
      group.add(cuff); mount.attach(cuff);
      const link = new THREE.Mesh(new THREE.SphereGeometry(0.006, 8, 6), gold);
      link.name = 'Cufflink' + side;
      link.scale.set(1, 0.5, 1);
      link.position.copy(position).addScaledVector(direction, -0.044).add(new THREE.Vector3(0, -0.037, 0));
      group.add(link); mount.attach(link);
    }
    const button = new THREE.Mesh(new THREE.SphereGeometry(0.008, 10, 8), gold);
    button.name = 'JacketButton'; button.scale.set(1, 1, 0.4);
    button.position.copy(bones.spine.worldToLocal(state.buttonAt.clone()));
    bones.spine.add(button);
  }

  // Small gold bow tie, closing the collar. It rides the chest: the shirt
  // front it is tied on does not bow with the head. The group still stands
  // in its bind pose at the origin here, so world space is the model's own.
  function attachBowTie(group, chest) {
    if (!chest) return null;
    group.updateMatrixWorld(true);
    const gold = C.assets.goldMaterial();
    const bow = new THREE.Group();
    bow.name = 'BowTie';
    bow.position.set(0, 1.503, 0.060);
    for (const side of [-1, 1]) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.046, 12), gold);
      cone.position.x = side * 0.026;
      cone.rotation.z = side * Math.PI / 2;
      cone.scale.z = 0.5;
      bow.add(cone);
    }
    const knot = new THREE.Mesh(new THREE.SphereGeometry(0.011, 10, 8), gold);
    knot.position.z = 0.003;
    bow.add(knot);
    bow.traverse(o => { if (o.isMesh) o.castShadow = true; });
    group.add(bow);
    chest.attach(bow);
    return bow;
  }

  // The far staff take a new pose only a few times a second. Between two
  // poses their bones need no multiplying and no upload.
  function restful(skeleton) {
    const { update, bones: [root] } = skeleton, stood = new THREE.Matrix4();
    skeleton.posed = true;
    skeleton.update = () => {
      // Somebody who is carried elsewhere has not posed, but has moved.
      if (!skeleton.posed && stood.equals(root.matrixWorld)) return;
      skeleton.posed = false;
      stood.copy(root.matrixWorld);
      update.call(skeleton);
    };
    return skeleton;
  }

  // three works out the Euler angles of an object after every change of its
  // quaternion. Seventy bones turn several times a frame, and hardly any
  // is asked for its angles, so work them out when they are read.
  class LazyAngles extends THREE.Euler {
    constructor(quaternion) {
      super();
      this.stale = true;
      this.quaternion = quaternion;
      quaternion._onChange(() => { this.stale = true; });
      this._onChange(() => { quaternion.setFromEuler(this, false); });
    }
    read() {
      if (!this.stale) return;
      this.stale = false;
      this.setFromQuaternion(this.quaternion, this._order, false);
    }
    get x() { this.read(); return this._x; }
    get y() { this.read(); return this._y; }
    get z() { this.read(); return this._z; }
    set x(value) { this.read(); this._x = value; this._onChangeCallback(); }
    set y(value) { this.read(); this._y = value; this._onChangeCallback(); }
    set z(value) { this.read(); this._z = value; this._onChangeCallback(); }
    set(x, y, z, order) { this.stale = false; return super.set(x, y, z, order); }
  }

  function buildCharacter(opts) {
    const seed = String(opts.seed ?? '');
    let h = 9;
    for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 0x9e3779b1);
    h = Math.abs(h >>> 0);
    const group = THREE.SkeletonUtils.clone(state.template);
    group.traverse((node) => { if (!node.isBone) return;
      Object.defineProperty(node, 'rotation', { configurable: true, enumerable: true, value: new LazyAngles(node.quaternion) });
    });
    const L = state.landmarks;
    const P = C.rigPalettes;
    // skin tint = target palette tone / the texture's own average skin tone
    // (skinBase, measured by the bake tool) — a multiplier that re-tones the
    // textured face/hands without flattening their shading. Capped at 1.35
    // so pale palette entries can't blow out highlights.
    const base = L.skinBase;
    const skinC = new THREE.Color(P.SKINS[h % P.SKINS.length]);
    const skinTint = [
      Math.min(1.35, skinC.r * 255 / base[0]),
      Math.min(1.35, skinC.g * 255 / base[1]),
      Math.min(1.35, skinC.b * 255 / base[2]),
    ];
    const suitC = new THREE.Color(P.VESTS[(h >>> 6) % P.VESTS.length]);
    // jacket texels are painted ~0.79 gray — lift the dark vest palette a
    // touch so the suit reads as fabric, not a silhouette
    const suitTint = [Math.min(1, suitC.r * 2.2), Math.min(1, suitC.g * 2.2), Math.min(1, suitC.b * 2.2)];
    const hairColor = P.HAIRS[(h >>> 3) % P.HAIRS.length];

    // hairstyle pick: null = bald stays in rotation; beard composes on top.
    // Hair meshes ship in the GLB as static Armature children at bind-pose
    // world position; Object3D.attach() reparents one to the Head bone
    // keeping that placement, so it rides head animation rigidly (same trick
    // as the bow tie, minus the manual matrix math).
    const styles = ['Hair_SimpleParted', 'Hair_Buzzed', 'Hair_SimpleParted', 'Hair_Buns'];
    const hairPick = styles[(h >>> 9) % styles.length];
    const wantBeard = ((h >>> 13) % 10) < 3;

    group.traverse((o) => {
      if (!o.isMesh && !o.isSkinnedMesh) return;
      o.castShadow = true; o.receiveShadow = true;
      o.material = o.material.clone();            // per-dealer tinting
      // match the flat-color lighting of the rest of the lobby: treat texel
      // values as-is instead of sRGB-decoding them (every other material in
      // the scene feeds plain hex colors through the same linear pipeline)
      if (o.material.map) o.material.map.encoding = THREE.LinearEncoding;
      const n = (o.material.name || '').toLowerCase();
      if (n.includes('eye')) return;              // MI_Eyes: pupil texture restored
      if (n.includes('hair')) { o.material.color.set(hairColor); return; }
      // MI_Superhero_Male: tuxedo texture × per-vertex tint
      if (o.isSkinnedMesh && o.geometry.attributes.position) {
        o.geometry = o.geometry.clone();
        bakeTintColors(o.geometry, L, skinTint, suitTint);
        tailorSilhouette(o);
        o.material.vertexColors = true;
        o.material.color.set('#ffffff');
        o.material.roughness = 0.78;
      }
    });

    const bones = {};
    for (const [logical, real] of Object.entries(BONE_MAP)) {
      bones[logical] = group.getObjectByName(real);
    }

    // attach the picked hairstyle (and maybe beard) to the Head bone; remove
    // the rest. updateMatrixWorld first so attach() sees bind-pose matrices.
    group.updateMatrixWorld(true);
    for (const name of state.hairstyles) {
      const node = group.getObjectByName(name);
      if (!node) continue;
      const keep = name === hairPick || (name === 'Hair_Beard' && wantBeard);
      if (keep && bones.head) bones.head.attach(node);
      else node.parent?.remove(node);
    }

    attachTailoring(group, bones);
    const bowTie = attachBowTie(group, bones.chest);
    // Eyes that turn, lids that close and a jaw that opens (face.js). Built
    // while the clone is still in its bind pose at the origin.
    const face = C.face.install(group, bones);
    const body = clothedBody(group);
    const garment = C.batch?.garments ? C.batch.dress(group, body, [hairPick, wantBeard, hairColor].join()) : null;
    const skeletons = [body, garment].filter(Boolean).map(({ skeleton }) => restful(skeleton));
    // 0.96–1.04. The far row of a roulette layout is beyond the shortest,
    // so nobody under 0.99 works behind the rail.
    group.scale.setScalar(Math.max(opts.railHeight ? 0.99 : 0, 0.96 + ((h >>> 9) % 9) * 0.01));
    return { group, bones, mixer: new THREE.AnimationMixer(group), hash: h, bowTie, face, skeletons,
      observer: opts.observer, railHeight: opts.railHeight, blackjack: opts.blackjack,
      station: opts.station, front: opts.station && jacketFront(group) };
  }

  // The outermost points of the jacket front, from the seat of the
  // trousers to the chest, with the bones that carry them. Enough to know
  // where a leaning body meets the table without skinning every vertex.
  function jacketFront(group) {
    const body = clothedBody(group);
    const { position, skinIndex, skinWeight } = body.geometry.attributes, { bones, boneInverses } = body.skeleton;
    const cells = new Map(), v = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      let main = 0;
      for (let k = 1; k < 4; k++) if (skinWeight.array[i * 4 + k] > skinWeight.array[i * 4 + main]) main = k;
      if (!/^(spine|pelvis)/.test(bones[skinIndex.array[i * 4 + main]].name)) continue;
      v.fromBufferAttribute(position, i).applyMatrix4(body.bindMatrix);
      if (v.z < 0) continue;
      const cell = Math.round(v.x / 0.05) + ':' + Math.round(v.y / 0.035), best = cells.get(cell);
      if (!best || v.z > best.z) cells.set(cell, { i, z: v.z });
    }
    return [...cells.values()].map(({ i }) => {
      const at = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(body.bindMatrix), pulls = [];
      for (let k = 0; k < 4; k++) {
        const w = skinWeight.array[i * 4 + k], bone = skinIndex.array[i * 4 + k];
        if (w > 0.01) pulls.push({ bone: bones[bone], w, at: at.clone().applyMatrix4(boneInverses[bone]) });
      }
      return pulls;
    });
  }

  // charImpl: same method contract as rig.js's rig object.
  function makeImpl(app, built) {
    const { group, bones, mixer } = built;
    const tokens = { arms: 0, head: 0, body: 0, mouth: 0 };
    const H = C.humanize;
    let frameTime = 0;   // seconds since the pose on screen
    let idleHook = null;
    let idleAction = null;
    let mocapArmsToken = null, walking = false;

    // The source has very short forearms and oversized hands. Restore
    // adult arm proportions through the skeleton so skinning, cuffs and
    // finger joints all remain attached, including during mocap playback.
    const proportionScales = [];
    for (const side of ['L', 'R']) {
      for (const [bone, factor] of [[bones['upperArm' + side], 1.13], [bones['hand' + side], 0.78]]) {
        bone.scale.multiplyScalar(factor);
        proportionScales.push({ bone, scale: bone.scale.clone() });
      }
    }

    // ---- IK bone aiming (Task 7) ----
    // For each arm bone captured at build time: restDir = direction from the
    // bone to its child in the bone's LOCAL space (rest pose). Aiming =
    // rotate the bone so restDir points along a desired world direction.
    const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
    const _v4 = new THREE.Vector3();
    const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
    const _m1 = new THREE.Matrix4();
    const _identityQ = new THREE.Quaternion();
    const armChains = {};
    group.updateMatrixWorld(true);   // bind-pose world matrices for the wrist capture below
    for (const side of ['L', 'R']) {
      const upper = bones['upperArm' + side], fore = bones['foreArm' + side], hand = bones['hand' + side];
      if (!upper || !fore || !hand) continue;
      const upperLen = fore.position.length() * upper.getWorldScale(_v1).x;
      const foreLen = hand.position.length() * fore.getWorldScale(_v1).x;
      // Bind wrist frame for the hand-orientation layer: at T-pose the
      // fingers run along the arm (hand away from elbow) with the palm flat
      // DOWN (same bind-pose fact the finger-curl layer relies on). Captured
      // as an orthonormal basis + the hand bone's bind world quaternion, so
      // at runtime a target basis (fingers along the SOLVED forearm, palm
      // down) maps to an absolute world orientation for the hand.
      const bindFingers = hand.getWorldPosition(new THREE.Vector3())
        .sub(fore.getWorldPosition(_v1)).normalize();
      const bindPalm = new THREE.Vector3(0, -1, 0)
        .addScaledVector(bindFingers, -bindFingers.dot(_v2.set(0, -1, 0))).normalize();
      _m1.makeBasis(bindFingers, bindPalm, _v1.crossVectors(bindFingers, bindPalm));
      armChains[side] = {
        upper, fore, hand, upperLen, foreLen, cuff: fore.getObjectByName('CuffMount' + side),
        upperRestQ: upper.quaternion.clone(), foreRestQ: fore.quaternion.clone(),
        restDirUpper: fore.position.clone().normalize(),   // child dir in upper's local space
        restDirFore: hand.position.clone().normalize(),
        handRestInvQ: hand.quaternion.clone().invert(),
        handBindWorldQ: hand.getWorldQuaternion(new THREE.Quaternion()),
        handBindBasisInvQ: new THREE.Quaternion().setFromRotationMatrix(_m1).invert(),
        gripOffset: new THREE.Vector3(), inherit: null, turns: [],
        swing: { shown: null, last: null, v: 0, next: { x: 0, v: 0 } },
        // Small objects sit between the thumb and opposing fingertips,
        // further from the wrist than a flat card under the palm.
        pinch: Object.fromEntries(Object.entries({
          chip: [0.082, 0.046, 0.015], push: [0.108, 0.046, 0.015],
          ball: [0.060, 0.068, 0.012], rake: [0.016, 0.014, 0],
          marker: [0.067, 0.044, 0.016],
          press: [0.133, 0.029, 0.022], pinch: [0.065, 0.044, 0.026], curl: [0, 0.013, 0],
        }).map(([name, [reach, depth, inset]]) => [name,
          bindFingers.clone().multiplyScalar(reach).addScaledVector(bindPalm, depth)
            .add(_v1.set(0, 0, inset)).applyQuaternion(hand.getWorldQuaternion(_q1).invert()),
        ])),
        contactLocal: bindFingers.clone().multiplyScalar(0.086)
          .addScaledVector(bindPalm, 0.022)
          .applyQuaternion(hand.getWorldQuaternion(new THREE.Quaternion()).invert()),
      };
    }
    // Imported clips animate every finger, including a closed fist during
    // idle. Build absolute joint orientations once, then blend between
    // them independently for the hand drawing and the hand receiving.
    const fingers = { L: [], R: [] };
    const names = ['index', 'middle', 'ring', 'pinky', 'thumb'];
    group.traverse(bone => {
      const match = bone.isBone && bone.name.match(/^(index|middle|ring|pinky|thumb)_0([123])_([lr])$/);
      if (!match || !bone.children[0]) return;
      const side = match[3].toUpperCase(), digit = names.indexOf(match[1]), joint = Number(match[2]) - 1;
      const invQ = bone.getWorldQuaternion(new THREE.Quaternion()).invert();
      const dir = bone.children[0].getWorldPosition(new THREE.Vector3()).sub(bone.getWorldPosition(_v1));
      const axis = dir.cross(_v1.set(0, -1, 0)).applyQuaternion(invQ).normalize();
      const oppose = _v1.set(0, side === 'L' ? 1 : -1, 0).applyQuaternion(invQ);
      const poses = {};
      for (const [name, angles] of Object.entries(C.ik.grips)) {
        const pose = bone.quaternion.clone();
        const yaw = C.ik.fingerYaw[name];
        if (yaw && (digit === 4 || joint === 0)) {
          pose.multiply(_q1.setFromAxisAngle(oppose, yaw[digit + joint]));
        } else if (digit === 4 && joint === 0) {
          // Oppose the thumb to the working finger for each grip.
          const opposition = { ball: 0.50, chip: 0.34, marker: 0.43, rake: 0.23, service: 0.32, card: 0.47, open: 0.39,
            pinch: 0.47, press: 0.38 };
          pose.multiply(_q1.setFromAxisAngle(oppose, opposition[name] || 0.08));
        }
        poses[name] = pose.multiply(_q1.setFromAxisAngle(axis, angles[digit][joint])).normalize();
      }
      const rest = built.blackjack ? poses.atRest : poses.relaxed;
      fingers[side].push({ bone, digit, joint, poses, rest, current: rest.clone(),
        axis: axis.clone(), bindInv: bone.quaternion.clone().invert(), fit: 0 });
    });

    function applyFingerCurl(dt, t) {
      const ease = 1 - Math.exp(-Math.max(0, dt) * 32);
      for (const side of ['L', 'R']) {
        const hand = activePath?.hands.find(h => h.side === side);
        const grip = hand && !hand.resting ? hand.grip : carrySide === side ? carryGrip : 'relaxed';
        const bank = grip === 'chip' && hand && C.ik.bankGrips[activePath.name];
        const cut = bank === 'chipSort' && C.ik.chipCut(hand.wps, t, activePath.sortCount);
        const weight = grip === 'relaxed' ? 1 : hand?.pressure ?? (grip === 'marker' ? 1 : walkWeight);
        for (const { bone, digit, joint, poses, rest, current } of fingers[side]) {
          if (bank) {
            _q2.copy(poses[bank]);
            if (hand.chain.rackPose) _q2.slerp(poses.chipEdge, hand.chain.rackPose.weight);
            _q1.copy(poses.chipReady).slerp(_q2, C.ik.fingerPressure(weight, digit, joint, cut));
          } else if (grip === 'relaxed' || activePath?.name === 'blackjackRest') _q1.copy(rest);
          else _q1.copy(poses.open).slerp(poses[grip] || poses.open, weight);
          const deal = hand?.chain.deal;
          if (deal) {
            const ready = built.blackjack && activePath.path.sweep ? poses.chipReady : poses.open;
            _q1.copy(ready).slerp(poses.press, deal.press).slerp(poses.pinch, deal.pinch);
          }
          const snap = grip === 'ball' && activePath?.wheelPose?.snap;
          if (snap) _q1.slerp(poses.snap, snap);
          // A second smoothing pass would lag behind the prop's pressure
          // curve and push still-curled fingertips through the cloth.
          if (deal || snap || grip === 'service' || grip === 'marker' || (bank && weight)
              || (grip === 'relaxed' && (!built.blackjack || !activePath)) || hand?.pressure === 1) current.copy(_q1);
          else current.slerp(_q1, ease);
          bone.quaternion.copy(current);
        }
      }
    }

    // Whatever the grip was drawn for, the fingers stop at the cloth and at
    // the faces of the cards they meet. Runs once hands and cards have their
    // places for this frame. How far a hinge can open and close, in radians:
    const HINGES = [[-0.42, 1.55], [-0.04, 1.85], [-0.12, 1.35]], THUMB = [[-1.0, 0.7], [-0.25, 0.9], [-0.35, 1.2]];
    const PAD = 0.0062;
    // The straight stretches of a bent card, in its own Y and Z. Its back
    // is turned round, so the depth of the shared geometry changes sign.
    function bentRuns({ position }) {
      const rows = [], runs = [];
      for (let i = 0; i < position.count; i += 2) rows.push([position.getY(i), -position.getZ(i)]);
      rows.sort((a, b) => a[0] - b[0]);
      let from = 0;
      const slope = i => Math.atan2(rows[i + 1][1] - rows[i][1], rows[i + 1][0] - rows[i][0]);
      for (let i = 1; i < rows.length; i++) {
        if (i < rows.length - 1 && Math.abs(slope(i) - slope(i - 1)) < 0.02) continue;
        runs.push([rows[from], rows[i]]);
        from = i;
      }
      return runs;
    }
    // Flesh past the last joint marker of each finger, less the pad itself.
    const NAIL = [0.0062, 0.0028, 0.0042, 0, 0];
    function touchSurfaces(dt) {
      const { station } = built, table = group.parent?.parent;
      const up = [0, 1, 0], cloth = station && table ? table.localToWorld(new THREE.Vector3(0, station.feltY, 0)).toArray() : null;
      const tray = cloth && table.userData.discard;
      for (const side of ['L', 'R']) {
        const ch = armChains[side], hand = ch.hand.getWorldPosition(new THREE.Vector3());
        const surfaces = [];
        if (cloth && hand.y - cloth[1] < 0.2) surfaces.push({ at: cloth, normal: up, covers: () => true });
        if (tray) {
          // The floor of the discard tray, as far as a finger may hang over
          // its edge, and the pile that lies in it.
          const spot = tray.getWorldPosition(new THREE.Vector3());
          const c = table.matrixWorld.elements[0], s = table.matrixWorld.elements[2];
          if (spot.distanceTo(hand) < 0.36) for (const [height, W, H] of [[0.018, 0.120, 0.150],
            [tray.userData.surface, C.layouts.CARD_W / 2, C.layouts.CARD_H / 2]]) {
            surfaces.push({ at: [spot.x, spot.y + height, spot.z], normal: up, covers: p => {
              const x = p[0] - spot.x, z = p[2] - spot.z;
              return Math.abs(x * c + z * s) < W && Math.abs(z * c - x * s) < H;
            } });
          }
        }
        for (const card of C.cards?.loose ?? []) {
          if (!card.visible || !card.parent) continue;
          card.updateWorldMatrix(true, false);
          const e = card.matrixWorld.elements;
          if (Math.hypot(e[12] - hand.x, e[13] - hand.y, e[14] - hand.z) > 0.26) continue;
          const thickness = Math.hypot(e[8], e[9], e[10]);
          const at = [e[12], e[13], e[14]], W = C.layouts.CARD_W / 2 - 0.001, H = C.layouts.CARD_H / 2 - 0.001;
          // Flat, or the stretches of a card still bent over the shoe's lip.
          for (const [[y0, z0], [y1, z1]] of card.userData.bend ? bentRuns(card.userData.bend) : [[[-H, 0], [H, 0]]]) {
            const length = Math.hypot(y1 - y0, z1 - z0), cy = (y1 - y0) / length, cz = (z1 - z0) / length;
            const along = [0, 1, 2].map(k => e[4 + k] * cy + e[8 + k] * cz);
            surfaces.push({
              at: at.map((v, k) => v + e[4 + k] * y0 + e[8 + k] * z0),
              // A squeezed packet is scaled along its thickness.
              normal: [0, 1, 2].map(k => e[8 + k] / thickness * cy - e[4 + k] * cz), sheet: true,
              covers(p) {
                const x = p[0] - this.at[0], y = p[1] - this.at[1], z = p[2] - this.at[2];
                const run = x * along[0] + y * along[1] + z * along[2];
                return Math.abs(x * e[0] + y * e[1] + z * e[2]) < W && run >= 0 && run <= length;
              },
            });
          }
        }
        const boxes = (activePath?.boxes ?? []).filter(b => !b.under || b.under === side), { aside, over } = activePath?.hands.find(h => h.side === side)?.held ?? {};
        const digits = [[], [], [], [], []];
        for (const f of fingers[side]) digits[f.digit][f.joint] = f;
        digits.forEach((joints, digit) => {
          let turn = [0, 0, 0];
          if (surfaces.length || boxes.length) {
            // The hand is up to date. One pass down the finger is enough.
            joints[0].bone.updateWorldMatrix(joints[0].bone.parent !== ch.hand, true);
            const place = o => { const e = o.matrixWorld.elements; return [e[12], e[13], e[14]]; };
            const limits = digit === 4 ? THUMB : HINGES;
            const points = [...joints.map(f => place(f.bone)), place(joints[2].bone.children[0])];
            const last = Math.hypot(...points[3].map((v, i) => v - points[2][i]));
            points[3] = points[3].map((v, i) => v + (v - points[2][i]) * NAIL[digit] / last);
            turn = C.ik.fitDigit({
              points,
              axes: joints.map((f) => {
                f.bone.matrixWorld.decompose(_v3, _q1, _v4);
                return f.axis.clone().applyQuaternion(_q1).toArray();
              }),
              room: joints.map((f, j) => {
                const q = _q2.copy(f.bindInv).multiply(f.bone.quaternion);
                const bent = 2 * Math.atan2(q.x * f.axis.x + q.y * f.axis.y + q.z * f.axis.z, q.w);
                return [Math.min(0, limits[j][0] - bent), Math.max(0, limits[j][1] - bent)];
              }),
            }, boxes.length ? [...surfaces, ...boxes.map((b, i) => C.ik.boxSurface(b, faceOf(`${side}${digit}:${i}:${over}`, b.near, points[0], points, b.under ? [0, 0, 0] : aside), PAD))] : surfaces, PAD);
          }
          joints.forEach((f, j) => {
            // Yield at once, settle back at the pace of a relaxing finger.
            const growing = Math.abs(turn[j]) > Math.abs(f.fit) && turn[j] * f.fit >= 0;
            f.fit += (turn[j] - f.fit) * (1 - Math.exp(-dt * (growing ? 160 : 24)));
            if (Math.abs(f.fit) > 1e-4) f.bone.quaternion.multiply(_q1.setFromAxisAngle(f.axis, f.fit));
          });
        });
      }
    }

    // Rotate `bone` so that `restDir` (local) points at world direction `dirW`.
    function aimBone(bone, restDir, restQ, dirW, weight) {
      bone.parent.getWorldQuaternion(_q1);
      _v1.copy(dirW).applyQuaternion(_q2.copy(_q1).invert());   // desired dir, parent-local
      _q2.setFromUnitVectors(_v4.copy(restDir).applyQuaternion(restQ), _v1.normalize()).multiply(restQ);
      if (weight >= 1) bone.quaternion.copy(_q2);
      else bone.quaternion.slerp(_q2, weight);
    }

    // While the other hand carries the rake, the free arm stays square to
    // the table as the body turns to walk along it.
    const keepsToRail = ch => !!(rail && group.parent && ch !== armChains[carrySide]
      && rail.railElbow(ch === armChains.L ? 1 : -1));

    // The elbow has weight. Whatever the solver would like, it swings round
    // the line from shoulder to wrist at the speed of an arm and never
    // jumps to a new side. The wrist and both bone lengths are untouched.
    // One frame may solve several times, always from the last shown pose.
    const _swing = new THREE.Vector3(), _bend = new THREE.Vector3(), _aim = new THREE.Vector3();
    function followElbow(ch, r, s, minY) {
      _aim.set(r.hand[0] - s[0], r.hand[1] - s[1], r.hand[2] - s[2]).normalize();
      _bend.set(r.elbow[0] - s[0], r.elbow[1] - s[1], r.elbow[2] - s[2]);
      const along = _bend.dot(_aim), radius = _bend.addScaledVector(_aim, -along).length();
      if (radius < 1e-5) return;
      _bend.divideScalar(radius);
      (keepsToRail(ch) ? group.parent : group).getWorldQuaternion(_q2);
      const swing = ch.swing;
      if (swing.shown && frameTime < 0.2) {
        const from = _swing.copy(swing.shown).applyQuaternion(_q2);
        from.addScaledVector(_aim, -from.dot(_aim));
        if (from.lengthSq() > 1e-6) {
          from.normalize();
          const angle = Math.atan2(_v4.crossVectors(from, _bend).dot(_aim), from.dot(_bend));
          swing.next.x = 0; swing.next.v = swing.v;
          // A sleeve about to brush something is pulled away quicker, but
          // the arm still takes its time to go round to another side.
          const at = [0, 1, 2].map(i => s[i] + along * _aim.getComponent(i) + radius * from.getComponent(i));
          const brush = sleeveRoom ? C.ik.sleeveDepth(at, r.hand, sleeveRoom) : 0;
          H.spring(swing.next, angle, frameTime, 17 + 15 * Math.min(1, brush / 0.04) * (1 - C.ik.smooth((Math.abs(angle) - 0.25) / 0.4)));
          const goal = _bend.clone();
          let low = 0;
          _bend.copy(from.applyAxisAngle(_aim, swing.next.x));
          // Swinging or not, it never drops onto the rail. It already
          // gives way on the way down.
          const near = 0.05, height = s[1] + along * _aim.y + radius * _bend.y;
          const least = height - minY < near ? minY + near * Math.exp((height - minY) / near - 1) : height;
          const most = Math.sqrt(1 - _aim.y * _aim.y);
          if (least > height && radius * most > 1e-4) {
            const rise = Math.min(1, (least - s[1] - along * _aim.y) / (radius * most));
            const up = _swing.set(0, 1, 0).addScaledVector(_aim, -_aim.y).divideScalar(most);
            const out = _v4.crossVectors(_aim, up);
            const way = out.dot(_bend) < 0 ? -1 : 1;
            // On its way to the other side it may pass the lowest point,
            // as long as that is only millimetres down. Held up here, it
            // would be stuck on the side of the body. It rises out of the
            // dip as gently as it went in.
            low = Math.max(way * out.dot(goal) < 0 ? C.ik.smooth((-0.84 - rise) / 0.12) : 0,
              (swing.low || 0) * Math.exp(-12 * frameTime));
            _bend.multiplyScalar(low).addScaledVector(up, (1 - low) * rise)
              .addScaledVector(out, (1 - low) * way * Math.sqrt(1 - rise * rise)).normalize();
          }
          swing.next.low = low;
          for (let i = 0; i < 3; i++) {
            r.elbow[i] = s[i] + along * _aim.getComponent(i) + radius * _bend.getComponent(i);
          }
        }
      }
      swing.last = (swing.last || new THREE.Vector3()).copy(_bend).applyQuaternion(_q2.invert());
    }

    // Keep each elbow on its own side, bringing them in on two-hand work.
    function applyArmIK(side, targetW, weight) {
      const ch = armChains[side];
      if (!ch || weight <= 0) return;
      // Mocap includes bone translations as well as rotations. Its arm
      // lengths differ slightly from the model's T-pose, so solving with
      // cached bind lengths misses the card by several centimetres.
      ch.upperLen = ch.fore.position.length() * ch.upper.getWorldScale(_v1).x;
      ch.foreLen = ch.hand.position.length() * ch.fore.getWorldScale(_v1).x;
      ch.upper.getWorldPosition(_v3);
      const s = [_v3.x, _v3.y, _v3.z];
      // With a long handle, keep the elbow back relative to the rail as
      // the feet turn. The walk's forward axis can be across the body.
      const freeArm = keepsToRail(ch);
      ((ch.rake || freeArm) && group.parent ? group.parent : group).getWorldQuaternion(_q1);
      // This GLB's anatomical left is +X. Reversing the signs bends both
      // elbows inward through the ribcage when the hands reach forward.
      const flare = 0.48 - 0.31 * (ch.twinned || 0);
      const back = ch.rake ? 0.62 : 0.10 + (freeArm ? 0.46 * walkWeight : 0);
      // Let gravity bring the elbows towards the waist. Only the working
      // elbow needs to clear the table, independently of the other arm.
      const posture = activePath?.table;
      const working = posture ? activePath.hands.find(h => h.side === side)?.pressure || 0 : 0;
      const blend = posture ? C.ik.smooth((appliedPathLean.fwd - 0.04) / 0.34) : 0;
      const outward = flare + (0.31 + 0.18 * working - flare) * blend;
      _v2.set(side === 'L' ? outward : -outward, -1, -back - (0.35 - 0.21 * working) * blend);
      // Reaching over something that stands in the way, the elbow leads.
      const over = activePath?.over && activePath.hands.some(h => h.side === side)
        ? activePath.over * C.ik.smooth(activePath.t / 0.10) * (1 - C.ik.smooth((activePath.t - 0.74) / 0.18)) : 0;
      if (over) _v2.lerp(_v4.set(side === 'L' ? 0.35 : -0.35, 1, 0), over);
      _v2.applyQuaternion(_q1);
      const minElbowY = posture ? activePath.minElbowY + Math.max(ch.clearance, 0.026 * working) : undefined;
      const r = C.ik.solveTwoBone({
        shoulder: s, target: [targetW.x, targetW.y, targetW.z],
        upperLen: ch.upperLen, foreLen: ch.foreLen, pole: [_v2.x, _v2.y, _v2.z], minElbowY,
      });
      if (sleeveRoom) r.elbow = C.ik.clearElbow({ shoulder: s, elbow: r.elbow, hand: r.hand }, sleeveRoom, sleeveRoom.out[side]);
      followElbow(ch, r, s, minElbowY);
      aimBone(ch.upper, ch.restDirUpper, ch.upperRestQ,
        _v1.set(r.elbow[0] - s[0], r.elbow[1] - s[1], r.elbow[2] - s[2]), weight);
      ch.upper.updateWorldMatrix(true, false);
      ch.fore.getWorldPosition(_v3);
      aimBone(ch.fore, ch.restDirFore, ch.foreRestQ,
        _v1.set(r.hand[0] - _v3.x, r.hand[1] - _v3.y, r.hand[2] - _v3.z), weight);
    }

    // Wrist layer: aimBone() places the upper arm and forearm but says
    // nothing about the HAND bone — it kept whatever local rotation the
    // mocap idle last wrote, on top of a swing-only (twist-less) forearm
    // aim, so mid-path the palm routinely froze twisted up/outward at
    // anatomically impossible wrist angles. Every IK frame this re-derives
    // the hand's world orientation from human constraints instead: fingers
    // continue along the ACTUAL solved forearm axis, palm kept flat DOWN
    // over the table (the dealing posture every routed path wants), then
    // maps it through the captured bind frame and blends at the same
    // weight as the arm solve so it ramps in/out with the path.
    function applyHandOrient(side, weight) {
      const ch = armChains[side];
      if (!ch || weight <= 0) return;
      ch.fore.updateWorldMatrix(true, false);
      const fingers = ch.hand.getWorldPosition(_v4).sub(ch.fore.getWorldPosition(_v1));
      if (fingers.lengthSq() < 1e-8) return;
      fingers.normalize();
      // Contact actions use a level palm. Finger articulation supplies the
      // small card pinch; aiming the whole hand down with the forearm puts
      // the card across the knuckles instead of under the fingertips.
      const horizontal = Math.hypot(fingers.x, fingers.z);
      if (horizontal > 1e-4) {
        fingers.set(fingers.x / horizontal, 0, fingers.z / horizontal);
      }
      const freeStride = rail && side !== carrySide ? walkWeight : 0;
      if (freeStride) {
        fingers.y = -0.17 * freeStride;
        fingers.normalize();
      } else if (ch.wheelPitch) {
        fingers.multiplyScalar(Math.cos(ch.wheelPitch));
        fingers.y = -Math.sin(ch.wheelPitch);
      } else if (ch.deal || ch.rackPose) {
        const { pitch, weight, yaw = 0 } = ch.deal || ch.rackPose;
        const ahead = _v2.set(Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
          .applyQuaternion(group.getWorldQuaternion(_q1));
        fingers.lerp(ahead, weight).normalize();
      } else if (ch.twinned) {
        // As the hands meet at the middle of a packet, straighten both
        // wrists toward the players. Following the converging forearms
        // here would cross the fingers through each other.
        const ahead = _v2.set(side === 'L' ? 0.04 : -0.04, 0, 1).applyQuaternion(group.getWorldQuaternion(_q1));
        fingers.lerp(ahead, ch.twinned).normalize();
      }
      const palm = _v1.set(0, -1, 0);
      if (Math.abs(fingers.dot(palm)) > 0.96) {
        // forearm near-vertical: "down" is degenerate — face the palm the
        // way the character faces so the wrist never snaps
        group.getWorldQuaternion(_q1);
        palm.set(0, 0, 1).applyQuaternion(_q1);
      }
      palm.addScaledVector(fingers, -fingers.dot(palm)).normalize();
      // The idle dealing pose holds both palms parallel to the felt.
      // Turn the unoccupied hand inward and relax the wrist in stride.
      if (freeStride) palm.applyAxisAngle(fingers, (side === 'L' ? -0.74 : 0.74) * freeStride);
      if (ch.deal) palm.applyAxisAngle(fingers, ch.deal.roll);
      _m1.makeBasis(fingers, palm, _v2.crossVectors(fingers, palm));
      const targetWorldQ = _q1.setFromRotationMatrix(_m1);
      if (ch.rake) {
        // Reaching under the rail turns the palm from down to up. Pass
        // through thumb up, as a forearm does, not the long way round.
        const { rotation, via, weight } = ch.rake;
        if (via) targetWorldQ.slerp(via, weight).slerp(_q2.copy(via).slerp(rotation, weight), weight);
        else targetWorldQ.slerp(rotation, weight);
      }
      targetWorldQ.multiply(ch.handBindBasisInvQ).multiply(ch.handBindWorldQ);
      if (ch.inherit && layering) {
        inheritTurn(ch, targetWorldQ);
      }
      const localQ = ch.fore.getWorldQuaternion(_q2).invert().multiply(targetWorldQ);
      // Pronation happens in the forearm. Separate axial twist from
      // wrist flexion so the skin and cuff follow the turning radius.
      const delta = _q1.copy(localQ).multiply(ch.handRestInvQ);
      const axis = ch.restDirFore;
      const projection = delta.x * axis.x + delta.y * axis.y + delta.z * axis.z;
      const twist = delta.set(axis.x * projection, axis.y * projection, axis.z * projection, delta.w).normalize();
      // Turning a palm right over is more than one elbow can show without
      // wringing the sleeve. A gesture may leave part of the turn at the wrist.
      const share = weight * (ch.deal?.twistShare ?? 1);
      if (share < 1) twist.slerp(_identityQ, 1 - share);
      ch.fore.quaternion.multiply(twist);
      localQ.premultiply(twist.invert());
      if (weight >= 1) ch.hand.quaternion.copy(localQ);
      else ch.hand.quaternion.slerp(localQ, weight);
    }

    function handContactWorld(side = 'R') {
      const ch = armChains[side];
      if (!ch) return null;
      ch.hand.updateWorldMatrix(true, false);
      return ch.hand.localToWorld(ch.contactLocal.clone().add(ch.gripOffset));
    }

    function applyPalmIK(side, contact, weight, give) {
      const ch = armChains[side];
      const wristTarget = contact.clone();
      // Invert the grip transform instead of placing the wrist at the
      // card. Re-solving also updates the forearm-dependent hand yaw.
      const passes = ch.gripOffset.lengthSq() ? 6 : 3;
      for (let i = 0; i < passes; i++) {
        applyArmIK(side, clampToReach(side, wristTarget, 0.985, give), weight);
        applyHandOrient(side, weight);
        const delta = contact.clone().sub(handContactWorld(side));
        if (delta.lengthSq() < 1e-8) break;
        // Long fingertip offsets can oscillate about a tucked wrist.
        // Damp corrections after the first estimate to converge cleanly.
        const next = ch.hand.getWorldPosition(_v1).add(delta);
        wristTarget.lerp(next, i && passes > 3 ? 0.67 : 1);
      }
      ch.wristFrom = (ch.wristFrom || new THREE.Vector3()).subVectors(wristTarget, contact);
    }

    // Solve after the locomotion layer. The true grip on the skinned
    // hand lies 102 mm along the fingers and 36 mm below the wrist in
    // bind space, with the index end of the shaft 0.31 forward per unit.
    // A new action begins from the hand on screen, whatever the last one
    // left it doing: the difference in the turn of the palm and in where
    // the fingers hold is handed over, then fades within a few frames.
    const HANDOVER = 200;
    let layering = false;   // true while solving the pose that will be shown
    function handOver(ch, ms = HANDOVER) {
      ch.hand.updateWorldMatrix(true, false);
      ch.inherit = { t0: performance.now(), ms, weight: 1, turn: null, grip: null, shownGrip: ch.gripOffset.clone(),
        shownTurn: group.getWorldQuaternion(_q1).invert().multiply(ch.hand.getWorldQuaternion(_q2)).clone() };
    }
    function ageHandOver(ch) {
      if (!ch.inherit) return;
      ch.inherit.settled = !!ch.inherit.turn;
      ch.inherit.weight = 1 - C.ik.smooth((performance.now() - ch.inherit.t0) / ch.inherit.ms);
      if (ch.inherit.weight <= 0) ch.inherit = null;
    }
    function inheritTurn(ch, palm) {
      const { inherit } = ch;
      // The palm follows the forearm, so the difference is only known once
      // the arm has been solved. Until then, each pass measures it afresh.
      if (!inherit.settled) inherit.turn = group.getWorldQuaternion(new THREE.Quaternion()).multiply(inherit.shownTurn)
        .multiply(_q2.copy(palm).invert());
      palm.premultiply(_q2.copy(_identityQ).slerp(inherit.turn, inherit.weight));
    }
    function inheritGrip(ch) {
      if (!ch.inherit) return;
      ch.inherit.grip ??= ch.inherit.shownGrip.clone().sub(ch.gripOffset);
      ch.gripOffset.addScaledVector(ch.inherit.grip, ch.inherit.weight);
    }
    // The last solve of a frame is the elbow the next frame continues from.
    function rememberElbows() {
      for (const { swing } of Object.values(armChains)) {
        if (swing.last) { (swing.shown ??= new THREE.Vector3()).copy(swing.last); swing.v = swing.next.v; swing.low = swing.next.low; }
      }
    }

    let raking = false;
    function gripRake(side, contact, axis, roll, pressure, bend) {
      if (!contact) {
        // The empty hand settles from where it left the handle.
        const ch = armChains[side];
        if (!idleHook || !ch) return;
        recovery = { t0: performance.now(), ms: 320, wrists: new Map([[ch, ch.hand.getWorldPosition(new THREE.Vector3())]]), brief: true };
        handOver(ch, 260);
        return;
      }
      raking = true;
      if (bend) {
        const free = side === 'R' ? 'L' : 'R';
        const brace = handContactWorld(free);
        applyLean({ fwd: 0.43 * bend, yaw: 0, side: (side === 'L' ? 0.32 : -0.32) * bend });
        bones.neck.rotation.x += 0.26 * bend;
        applyPalmIK(free, brace, 1);
      }
      const ch = armChains[side];
      // A shaft in line with the forearm lies diagonally across the palm.
      const along = axis.dot(_v2.set(0, 0, 1).applyQuaternion(group.getWorldQuaternion(_q1)));
      const frame = C.rig.rakeFrame(side, axis, roll, 0.55 + 0.32 * Math.max(0, along) ** 3);
      _m1.makeBasis(frame.fingers, frame.palm, _v2.crossVectors(frame.fingers, frame.palm));
      ch.rake = { rotation: new THREE.Quaternion().setFromRotationMatrix(_m1), weight: Math.max(bend, pressure) };
      if (bend && ch.rake.weight < 1) {
        const inward = new THREE.Vector3(side === 'L' ? -1 : 1, 0, 0).applyQuaternion(group.getWorldQuaternion(_q1));
        inward.addScaledVector(frame.fingers, -inward.dot(frame.fingers)).normalize();
        _m1.makeBasis(frame.fingers, inward, _v2.crossVectors(frame.fingers, inward));
        ch.rake.via = new THREE.Quaternion().setFromRotationMatrix(_m1);
      }
      ch.gripOffset.copy(ch.pinch.rake).multiplyScalar(pressure);
      sleeveRoom = measureRoom();
      applyPalmIK(side, contact, 1);
      ch.rake = null;
      for (const { bone, poses } of fingers[side]) {
        bone.quaternion.copy(poses.open).slerp(poses.rake, pressure);
      }
      return handContactWorld(side);
    }

    // Moving between the working stance and an arm animated by a clip. The
    // joints of the two poses can be more than half a turn apart, where a
    // direct blend spins the forearm. Blend what is seen instead: where the
    // wrist is, which way the elbow points and how the palm is turned.
    // Either end reproduces its pose exactly.
    let clipWeight = 0;
    const worldQ = (bone) => bone.getWorldQuaternion(new THREE.Quaternion());
    function readArm(ch) {
      ch.hand.updateWorldMatrix(true, false);
      const [shoulder, elbow, wrist] = [ch.upper, ch.fore, ch.hand].map(b => b.getWorldPosition(new THREE.Vector3()));
      const along = wrist.clone().sub(shoulder).normalize(), side = elbow.clone().sub(shoulder);
      const pose = { shoulder, wrist, palm: worldQ(ch.hand), rolls: [],
        upperLen: elbow.distanceTo(shoulder), foreLen: wrist.distanceTo(elbow),
        side: side.addScaledVector(along, -side.dot(along)).normalize() };
      // What each bone turns about its own length beyond a plain swing.
      const upper = ch.upper.quaternion.clone(), fore = ch.fore.quaternion.clone();
      for (const [bone, dir, rest, to, shown] of [
        [ch.upper, ch.restDirUpper, ch.upperRestQ, elbow, upper], [ch.fore, ch.restDirFore, ch.foreRestQ, wrist, fore]]) {
        const from = bone === ch.upper ? shoulder : elbow;
        aimBone(bone, dir, rest, _swing.copy(to).sub(from), 1);
        pose.rolls.push(bone.quaternion.clone().invert().multiply(shown));
        bone.quaternion.copy(shown);
      }
      return pose;
    }
    // Part of a turn, kept going the same way round once it has begun even
    // if the two poses pass more than half a turn apart.
    function partTurn(ch, key, turn, weight) {
      const past = ch.turns[key];
      if (past ? turn.dot(past) < 0 : turn.w < 0) turn.set(-turn.x, -turn.y, -turn.z, -turn.w);
      ch.turns[key] = turn.clone();
      const sine = Math.hypot(turn.x, turn.y, turn.z);
      if (sine < 1e-7) return turn.identity();
      const angle = 2 * Math.atan2(sine, turn.w) * weight;
      return turn.setFromAxisAngle(_aim.set(turn.x, turn.y, turn.z).divideScalar(sine), angle);
    }
    const between = (a, b) => a.clone().invert().multiply(b);
    function blendArm(ch, a, b, weight) {
      const wrist = a.wrist.clone().lerp(b.wrist, weight), s = a.shoulder;
      const r = C.ik.solveTwoBone({ shoulder: s.toArray(), target: wrist.toArray(),
        upperLen: a.upperLen, foreLen: a.foreLen, pole: a.side.clone().lerp(b.side, weight).toArray() });
      if (sleeveRoom) r.elbow = C.ik.clearElbow({ shoulder: s.toArray(), elbow: r.elbow, hand: r.hand }, sleeveRoom,
        sleeveRoom.out[ch === armChains.L ? 'L' : 'R']);
      followElbow(ch, r, s.toArray());
      const elbow = _bend.set(...r.elbow);
      aimBone(ch.upper, ch.restDirUpper, ch.upperRestQ, _swing.copy(elbow).sub(s), 1);
      ch.upper.quaternion.multiply(a.rolls[0]).multiply(partTurn(ch, 0, between(a.rolls[0], b.rolls[0]), weight));
      ch.fore.updateWorldMatrix(true, false);
      aimBone(ch.fore, ch.restDirFore, ch.foreRestQ, _swing.set(...r.hand).sub(elbow), 1);
      ch.fore.quaternion.multiply(a.rolls[1]).multiply(partTurn(ch, 1, between(a.rolls[1], b.rolls[1]), weight));
      ch.fore.updateWorldMatrix(true, false);
      ch.hand.quaternion.copy(worldQ(ch.fore).invert().multiply(a.palm).multiply(partTurn(ch, 2, between(a.palm, b.palm), weight)));
    }

    function applyNeutralArms() {
      // The formal clip swings the fingertips as low as 0.61 m. Only
      // use its arm motion in open space, never beside a padded rail.
      const swingWeight = Math.max(rail ? 0 : walkWeight, C.ik.smooth(clipWeight));
      if (!idleAction || (swingWeight === 1 && !carrySide)) return;
      // Keep the stride in the direction of travel, but turn the upper
      // body toward the cloth and close the carrying hand on the shaft.
      if (carrySide && carryGrip === 'rake') {
        const turn = rail ? -rail.yaw * 0.43 : 0.46;
        applyLean({ yaw: turn * walkWeight, fwd: 0.08 * walkWeight, side: 0 });
        bones.neck.rotation.y += (rail ? -rail.yaw * 0.24 : 0.38) * walkWeight;
        bones.neck.rotation.x += 0.26 * walkWeight;
      }
      // Relax the wrists inward. Slightly stagger the two hands and let
      // the resting forearms breathe with the torso instead of pinning
      // them to a symmetrical pair of world points.
      for (const side of ['L', 'R']) {
        if (swingWeight === 1 && carrySide !== side) continue;
        const sign = side === 'L' ? 1 : -1;
        const sway = Math.sin(mixer.time * 1.65 + built.hash % 17 + sign * 0.35);
        const target = new THREE.Vector3(
          sign * ((built.observer ? 0.064 : 0.18) + sway * 0.007),
          built.observer ? 0.977 + sign * 0.025 + sway * 0.004 : 1.055 + 0.006 * (sway + sign),
          (built.observer ? 0.173 : 0.225) - 0.02 * sign + 0.008 * sway);
        // Clear the raised sorter even on short dealers.
        // The left hand carries the marker hanging below the fingers.
        if (built.railHeight) {
          const clearance = side === 'L' ? 0.265 : 0.21;
          target.y = (built.railHeight + clearance + 0.006 * sway) / group.scale.y;
        }
        if (rail && carrySide !== side) rail.tuck(target, sign, walkWeight, walkPhase);
        group.localToWorld(target);
        const ch = armChains[side];
        if (carrySide === side) target.y += (rail && side === 'L' ? 0.06 : 0.10) * walkWeight;
        if (carrySide === side && carryGrip === 'rake') {
          target.addScaledVector(_v1.set(0.15, -0.045, -0.085).applyQuaternion(group.getWorldQuaternion(_q1)), walkWeight);
          ch.gripOffset.copy(ch.pinch.rake).multiplyScalar(walkWeight);
        }
        const swinging = swingWeight > 0 && carrySide !== side ? readArm(ch) : null;
        applyArmIK(side, target, 1);
        applyHandOrient(side, 1);
        if (carrySide === side && carryGrip === 'marker') {
          const knob = handContactWorld(side);
          const swing = Math.cos(walkPhase * Math.PI * 2);
          knob.lerp(group.localToWorld(new THREE.Vector3(0.135, 1.19 / group.scale.y + 0.008 * swing,
            0.31 - 0.022 * swing)), walkWeight);
          ch.gripOffset.copy(ch.pinch.marker);
          applyPalmIK(side, knob, 1);
        }
        if (swinging) blendArm(ch, readArm(ch), swinging, swingWeight);
        else ch.turns = [];
      }
    }

    // Refs and absolute positions are already world-space. Only offsets
    // authored in the dealer's local frame rotate with the station.
    function resolveWaypointPos(wp, refs, side, rotQ) {
      if (wp.rest) {
        return group.localToWorld(new THREE.Vector3(side === 'L' ? 0.21 : -0.21, 1.075, 0.245));
      }
      const base = wp.pos ? _v1.set(...wp.pos) : _v1.set(...refs[wp.ref]);
      if (wp.offset) base.add(_v2.set(...wp.offset).applyQuaternion(rotQ));
      return base.clone();
    }

    // Pitch-point clamp (v2 spec): a dealer PITCHES cards — the hand never
    // stretches past a comfortable fraction of its actual reach; the card
    // (or chip) flies the rest of the way from the release event. Without
    // this, table targets ~1.4m away pin the ~0.55m arm at full extension
    // and the whole gesture collapses into the frozen chest-height wobble
    // that was v1's core complaint. Applied to every resolved waypoint, so
    // near targets pass through untouched and only far ones pull in.
    const REACH_FRACTION = 0.96;
    // An arm opens gradually towards its full length. From `give` on, the
    // body takes over more and more of the way instead of a locked elbow.
    function clampToReach(side, posV, fraction = REACH_FRACTION, give = fraction) {
      const ch = armChains[side];
      if (!ch) return posV;
      ch.upper.getWorldPosition(_v3);
      const arm = ch.upperLen + ch.foreLen, over = _v3.distanceTo(posV) / arm - give, rest = fraction - give;
      const maxD = arm * (over > 0 && rest > 0 ? give + rest * (1 - Math.exp(-over / rest)) : fraction);
      return posV.fromArray(C.ik.clampTableReach(_v3.toArray(), posV.toArray(), maxD));
    }

    // A follow-through may reuse an earlier ref on this dealer.
    const lastRefs = {};
    const warnedMissingRefs = new Set();

    const RAMP = 120;
    let activePath = null;   // { token, gen, path, hands, on, dur, holdAtEnd, t0, holding,
                              //   resolved, released, resolveOnce, finish } | null
    let appliedPathLean = { yaw: 0, fwd: 0, side: 0, shift: 0, forward: 0, rise: 0 };

    // Packs of cards on the table: `stacks(t)` lists them as boxes in the
    // table's frame, { at, half, rotation }, for the moment being solved.
    function placeStacks(list) {
      const table = group.parent?.parent;
      if (!list?.length || !table) return [];
      const turn = table.getWorldQuaternion(new THREE.Quaternion());
      return list.map(({ at, half, rotation = [0, 0, 0], under }) => {
        const q = turn.clone().multiply(_q1.setFromEuler(new THREE.Euler(...rotation, 'YXZ')));
        const box = { half, under, at: table.localToWorld(new THREE.Vector3(...at)).toArray(),
          axes: [0, 1, 2].map(k => new THREE.Vector3().setComponent(k, 1).applyQuaternion(q).toArray()) };
        return { ...box, near: { ...box, half: half.map(v => v + PAD) } };
      });
    }
    // And `hold(side, t)` is where a palm lies on one of them, in the same
    // frame, or nothing while that hand is busy with something else.
    function placeHold(held) {
      const table = held && group.parent?.parent;
      if (!table) return null;
      const aside = new THREE.Vector3(...held.aside);
      if (aside.lengthSq()) aside.transformDirection(table.matrixWorld);
      return { ...held, at: table.localToWorld(new THREE.Vector3(...held.at)), aside: aside.toArray() };
    }
    // While it touches one it stays on the same face of it.
    const faceOf = (key, box, from, points, aside) => {
      const { faces } = activePath;
      if (!faces[key] || !C.ik.openFace(box, faces[key], aside) || !points.some(p => C.ik.insideFace(box, faces[key], p) > 0)) faces[key] = C.ik.boxFace(box, from, aside);
      return faces[key];
    };
    function playPath(name, { refs: callRefs = {}, ms, on = {}, onProgress, over = 0, stacks, hold } = {}) {
      const path = C.handPaths.PATHS[name];
      if (!path) return Promise.resolve();
      const refs = Object.assign({}, lastRefs, callRefs);
      // Validate before superseding an action or feeding targets to IK.
      for (const wps of Object.values(path.hands)) {
        for (const w of wps) {
          if (w.ref && !refs[w.ref]) {
            if (!warnedMissingRefs.has(name)) {
              warnedMissingRefs.add(name);
              console.warn(`[character] playPath('${name}'): missing ref '${w.ref}', skipping`);
            }
            return Promise.resolve();
          }
        }
      }
      Object.assign(lastRefs, callRefs);
      const token = ++tokens.arms;   // cancels any running mocap one-shot on 'arms' AND any active path
      const gen = app.roomGen;
      const dur = ms || path.dur;
      if (app.REDUCED) return Promise.resolve();
      // per-hand: waypoints resolved to world Vector3s up front (refs are
      // static per call, same semantics as gestures.js). rotQ resolved once
      // here (dealers don't rotate mid-path) and reused for every waypoint's
      // offset in resolveWaypointPos — not re-queried per waypoint/frame.
      group.getWorldQuaternion(_q1);
      // mirrorBySide (hand-paths.js): single-R paths anchored on a ref that
      // sits on the dealer's LEFT (group-local +x) swap to the left arm with
      // X-offsets negated — drawing from a left-side shoe with the right
      // hand crosses the chest (user-reported as "totally broken").
      let handsDef = path.hands;
      if (path.mirrorBySide && refs[path.mirrorBySide] && path.hands.R && !path.hands.L) {
        _v1.set(...refs[path.mirrorBySide]);
        if (group.worldToLocal(_v1).x > 0.05) {
          handsDef = {
            L: path.hands.R.map((w) => (w.offset ? { ...w, offset: [-w.offset[0], w.offset[1], w.offset[2]] } : w)),
          };
        }
      }
      const hands = Object.entries(handsDef).map(([side, wps]) => ({
        side,
        chain: armChains[side],
        // Only the extended fingertip pads bear on the rotor.
        grip: path.wheel && side === 'L' ? 'press' : path.grip || 'open',
        // Continue from the last displayed pose, including held contacts.
        start: path.anchor === 'palm' ? handContactWorld(side)
          : armChains[side]?.hand.getWorldPosition(new THREE.Vector3()),
        wps: wps.map((w) => ({
          at: w.at, radius: w.radius, driven: w.ease === 'accelerate',
          ease: path.continuous && !w.ease ? C.ik.smooth : C.tween.easings[w.ease || 'inOutCubic'],
          arc: w.arc || 0, event: w.event || null, ready: w.ready, fired: false,
          rest: !!w.rest,
          pos: resolveWaypointPos(w, refs, side, _q1),
        })),
      })).filter((h) => h.chain);
      if (!hands.length) return Promise.resolve();
      for (const h of hands) {
        // A stroke that throws or pushes has its own speed at release, and
        // the wheel paths follow the rotor. Everything else flows.
        if (!path.wheel && !h.wps.some(w => w.driven)) {
          h.route = [{ at: 0, pos: h.start, stop: true }, ...h.wps.map(w => ({ at: w.at, pos: w.pos, stop: !!w.event }))];
          if (path.toss?.side === h.side && callRefs.pitchVelocity) C.handPaths.throwAt(h.route, callRefs.pitchVelocity, path.toss);
        }
      }
      // The trunk follows the hands until their last piece of work, then
      // comes upright in its own time (straighten).
      const homeward = hands.every(h => h.wps[h.wps.length - 1].rest);
      const workEnd = homeward ? Math.max(...hands.map(h => h.wps[h.wps.length - 2]?.at ?? 0)) : 1;
      const release = acquireDrive();   // keep driveFrame ticking even without setIdle()
      // Keep extended hands on the target while the next action starts.
      const holdAtEnd = !path.cycle && !Object.values(path.hands).every((wps) => wps[wps.length - 1].rest);
      return new Promise((resolve) => {
        // Release the outgoing drive after acquiring its replacement so
        // a chained gesture neither leaks nor loses the frame hook.
        if (activePath) activePath.finish();
        const entry = {
          token, gen, name, path, hands, on, dur, onProgress, stacks, boxes: [], faces: {}, hold, holdAtEnd, over, t0: performance.now(),
          table: C.handPaths.tableReach(path),
          lead: C.handPaths.reachLead(path, hands[0].start.distanceTo(hands[0].wps[0].pos), dur),
          minElbowY: group.getWorldPosition(_v1).y + 0.961,
          sortCount: callRefs.sortCount,
          stance: path.wager && C.rig.wagerStance(group, refs.shoe, hands[0].side, bones, built.station?.dealerEdge),
          leanKeys: makeLeanKeys(hands, path, workEnd), workEnd, leanSpeed: { ...trunkSpeed },
          freeArm: hands.length === 1 && idleAction ? {
            side: hands[0].side === 'L' ? 'R' : 'L',
            from: handContactWorld(hands[0].side === 'L' ? 'R' : 'L'),
          } : null,
          holding: false, resolved: false, released: false,
          // A held pose resolves now and releases its drive later.
          resolveOnce() {
            if (entry.resolved) return;
            entry.resolved = true;
            resolve();
          },
          finish() {
            if (entry.stance) entry.stance.reset();
            entry.resolveOnce();
            if (activePath === entry) {
              activePath = null;
              if (!recovery) for (const ch of Object.values(armChains)) handOver(ch);
            }
            if (!entry.released) { entry.released = true; release(); }
          },
        };
        activePath = entry;
        for (const ch of Object.values(armChains)) handOver(ch);
      });
    }

    // The trunk carries more inertia than the fingers. Build a separate
    // smooth curve between contact poses, ignoring the little hand arcs
    // that would otherwise pitch the entire torso back and forth.
    function makeLeanKeys(hands, path, workEnd) {
      const keys = [{ at: 0, ...appliedPathLean }];
      if (path.blackjack) {
        // The body stays centred through repeated draws. Only the
        // forearms follow the fast turn and pitch of the card.
        const ready = { yaw: 0.19, fwd: 0.26, side: 0.045, forward: 0.045 };
        return [...keys, { at: 0.17, ...ready }, { at: 0.50, ...ready, side: 0.006 },
          { at: 0.83, ...ready, side: 0, fwd: 0.31 }, { at: 1, ...ready }];
      }
      if (path.wheel) {
        // Shift over the pocket once. Avoid making the shoulders chase
        // the much quicker hand movements on the race and number ring.
        return [...keys, { at: 0.27, fwd: 0.32, yaw: 0.09, side: -0.06 },
          { at: 0.48, fwd: 0.31, yaw: -0.06, side: -0.04 },
          { at: 0.70, fwd: 0.17, yaw: 0.04, side: path.wheel > 0 ? -0.02 : -0.11 },
          { at: 0.80, fwd: 0.17, yaw: 0.04, side: path.wheel > 0 ? -0.02 : -0.11 },
          { at: 1, fwd: 0, yaw: 0, side: 0 }];
      }
      const times = [...new Set(hands.flatMap(h => h.wps.map(w => w.at)))].sort((a, b) => a - b);
      for (const at of times) {
        // The opening grip of a linked sweep inherits the last pose.
        // Re-aiming the torso at that instant would snap it to the
        // midpoint of the two hands as the receiving arm joins in.
        if (path.sweep && at <= 0.01) continue;
        // The hand lowers into the tray on its own. Avoid bobbing the
        // head twice for every colour in the payment.
        const banking = path === C.handPaths.PATHS.returnToRack;
        if (banking && at > 0.30 && at < workEnd && at !== 0.55) continue;
        if (path === C.handPaths.PATHS.takeFromRack && at < 0.28) continue;
        if (at > workEnd) break;
        const local = new THREE.Vector3();
        for (const h of hands) {
          const i = h.wps.findIndex(wp => wp.at >= at);
          const wp = h.wps[i], prev = h.wps[i - 1];
          const start = prev?.at || 0;
          local.add(_v1.copy(prev?.pos || h.start).lerp(wp.pos, (at - start) / (wp.at - start)));
        }
        group.worldToLocal(local.divideScalar(hands.length));
        if (path.posture || path.feltLean) {
          const pose = (path.posture || path.feltLean)(local, hands[0].side);
          // The rack is at the dealer's waist. Coming back to it, the
          // body is already most of the way up as the chips go in.
          if (banking && at === workEnd) for (const k in pose) pose[k] *= 0.3;
          keys.push({ at, ...pose });
          continue;
        }
        // Idle mocap puts the right shoulder 11 cm behind its partner.
        // Square the shoulder girdle as the dealer bends over the layout.
        const low = C.ik.smooth((1.11 - local.y) / 0.24);
        const reach = C.ik.smooth((local.z - 0.20) / 0.30);
        const square = idleAction ? low * reach : 0;
        keys.push({
          at,
          yaw: 0.29 * square + Math.max(-0.20, Math.min(0.20, Math.atan2(local.x, Math.abs(local.z) + 0.10) * 0.26)),
          fwd: Math.max(0, Math.min(0.34, (local.z - 0.10) * 0.90)) + 0.19 * square,
          side: Math.max(-0.14, Math.min(0.14, local.x * 0.32)),
        });
      }
      return keys;
    }

    const LEAN = ['yaw', 'fwd', 'side', 'shift', 'forward', 'rise'];
    const upright = () => Object.fromEntries(LEAN.map(k => [k, 0]));
    const leanValue = (key, axis) => key[axis] || 0;
    function leanAt({ leanKeys, leanSpeed, dur }, t) {
      return Object.fromEntries(LEAN.map(k =>
        [k, C.ik.flow(leanKeys, t, k, leanValue, leanSpeed[k] * dur / 1000)]));
    }
    // Nobody springs upright between two reaches. With no work left the
    // trunk rises over most of a second, so a dealer turning one card
    // after another stays bent over the row until the last of them.
    const trunkSpeed = upright();
    function straighten(dt) {
      let moving = false;
      for (const k of LEAN) {
        const state = { x: appliedPathLean[k] || 0, v: trunkSpeed[k] };
        appliedPathLean[k] = H.spring(state, 0, dt, 5.2);
        trunkSpeed[k] = state.v;
        if (Math.abs(state.x) > 4e-4 || Math.abs(state.v) > 2e-3) moving = true;
      }
      if (!moving) for (const k of LEAN) appliedPathLean[k] = trunkSpeed[k] = 0;
      return moving;
    }
    function trackTrunk(before, dt) {
      if (dt > 1e-4) for (const k of LEAN) trunkSpeed[k] = ((appliedPathLean[k] || 0) - (before[k] || 0)) / dt;
    }

    // Up on the toes for the last few centimetres: the heels leave the
    // floor and the balls of the feet stay on it.
    const feet = ['l', 'r'].map(side => ['foot_', 'ball_'].map(name => group.getObjectByName(name + side)))
      .filter(([foot, ball]) => foot && ball);
    function standOnToes(rise) {
      _v1.set(0, rise, 0).applyQuaternion(bones.hips.parent.getWorldQuaternion(_q2).invert());
      bones.hips.position.addScaledVector(_v1, 1 / bones.hips.parent.getWorldScale(_v2).x);
      const turned = group.getWorldQuaternion(new THREE.Quaternion()).invert();
      for (const [foot, ball] of feet) {
        const sole = ball.getWorldPosition(new THREE.Vector3()).sub(foot.getWorldPosition(_v2));
        const length = Math.hypot(sole.x, sole.z);
        const axis = new THREE.Vector3(sole.z, 0, -sole.x).divideScalar(length).applyQuaternion(turned);
        const down = Math.atan2(-sole.y, length), angle = Math.asin(Math.min(0.9, (rise - sole.y) / sole.length())) - down;
        turnAbout(foot, axis, angle);
        turnAbout(ball, axis, -angle);
      }
    }

    // Distribute a reach between lower back, thorax and collarbones.
    // Move the shoulders before the IK pass so palm contact remains exact.
    const thighs = ['thigh_l', 'thigh_r'].map(name => group.getObjectByName(name)).filter(Boolean);
    function applyLean({ yaw, fwd, side, shift = 0, forward = 0, rise = 0 }) {
      if (rise > 1e-4) standOnToes(rise);
      if (shift || forward) {
        // Shift over the planted feet. Counter-rotate the thighs so the
        // dealer doesn't drag both shoes sideways with the upper body.
        const distance = Math.hypot(shift, forward);
        const frame = group.getWorldQuaternion(_q1);
        const delta = _v1.set(shift, -distance * distance / 1.7, forward).applyQuaternion(frame);
        delta.applyQuaternion(bones.hips.parent.getWorldQuaternion(_q2).invert());
        bones.hips.position.addScaledVector(delta, 1 / bones.hips.parent.getWorldScale(_v2).x);
        const axis = _v1.set(forward, 0, -shift).normalize().applyQuaternion(frame);
        axis.applyQuaternion(bones.hips.getWorldQuaternion(_q2).invert());
        for (const thigh of thighs) thigh.quaternion.premultiply(_q2.setFromAxisAngle(axis, distance / 0.85));
      }
      // Rotate the base of the spine around the hip joint as well as
      // flexing the vertebrae. Hips and feet remain in the mocap stance.
      bones.spine.position.applyQuaternion(_q1.setFromAxisAngle(_v1.set(1, 0, 0), fwd));
      bones.spine.rotation.x += fwd * 0.85;
      bones.spine.rotation.y += yaw * 0.46;
      bones.spine.rotation.z -= side * 0.75;
      bones.chest.rotation.x += fwd * 0.15;
      bones.chest.rotation.y += yaw * 0.54;
      bones.chest.rotation.z -= side * 0.25;
      for (const key of ['L', 'R']) {
        const sign = key === 'L' ? 1 : -1;
        // Bring the reaching shoulder over the felt, letting the other
        // shoulder follow the torso instead of translating the feet.
        const reach = Math.max(0, fwd + side * sign);
        const shoulder = bones['shoulder' + key];
        shoulder.position.z += reach * 0.050;
        shoulder.position.y -= reach * 0.032;
      }
    }

    // Nobody can lean through a table. As the waist comes up to the rail
    // the hips go back over the heels while the shoulders carry on over
    // the layout.
    const carriers = built.front && [...new Set(built.front.flatMap(pulls => pulls.map(p => p.bone)))]
      .map(bone => { let depth = 0; for (let up = bone; up !== group; up = up.parent) depth++; return { bone, depth }; })
      .sort((a, b) => a.depth - b.depth)
      // A bone that hangs on an earlier one need not climb to the hips again.
      .map(({ bone }, i, all) => ({ bone, climb: !all.slice(0, i).some(other => other.bone === bone.parent) }));
    // Calls `see` with each point of the jacket front, in the table's frame.
    function measureFront(see) {
      if (!built.front || !group.parent?.parent) return false;
      for (const { bone, climb } of carriers) bone.updateWorldMatrix(climb, false);
      // group.parent is the dealer's post, and stands in the table's frame.
      const toTable = _m1.copy(group.parent.parent.matrixWorld).invert();
      for (const pulls of built.front) {
        _v2.set(0, 0, 0);
        for (const { bone, w, at } of pulls) _v2.addScaledVector(_v4.copy(at).applyMatrix4(bone.matrixWorld), w);
        see(_v2.applyMatrix4(toTable));
      }
      return true;
    }
    // Standing well clear, look again only every few frames.
    let farFrames = 0;
    function clearEdge(again, idle) {
      if (idle && farFrames > 0) { farFrames--; return false; }
      let inside = -1;
      if (!measureFront(p => { inside = Math.max(inside, C.layouts.pastEdge(built.station.dealerEdge, p.x, p.y, p.z)); })) return false;
      // Ease in over the last centimetres so the hips never jerk.
      const SOFT = again ? 0 : 0.018, near = inside + 0.004 + SOFT;
      farFrames = near < -0.03 ? 5 : 0;
      if (near <= 0) return false;
      const back = near < 2 * SOFT ? near * near / (4 * SOFT) : near - SOFT;
      // Straight away from the table, whichever way the feet are turned.
      _v2.set(0, 0, -1).transformDirection(group.parent.parent.matrixWorld).multiplyScalar(back / group.scale.z)
        .applyQuaternion(group.getWorldQuaternion(_q1).invert());
      applyLean({ yaw: 0, fwd: 0, side: 0, shift: _v2.x, forward: _v2.z });
      return true;
    }

    // An arm is not the whole reach. As it opens, the shoulder slides after
    // the hand and the trunk follows, by whatever this particular dealer is
    // short of. The chest may come down as far as the felt and no further.
    const stretch = { yaw: 0, fwd: 0, side: 0 };
    let freedom = null;
    const FAR = { yaw: 0.35, fwd: 0.40, side: 0.24 }, BLADE = 0.055;
    function reachOut(ap, dt) {
      const fade = Math.exp(-7 * dt), hip = bones.hips.getWorldPosition(new THREE.Vector3());
      const frame = new THREE.Matrix4().extractRotation(group.matrixWorld);
      const axes = { fwd: [1, 0, 0], yaw: [0, 1, 0], side: [0, 0, -1] }, ease = { fwd: 1, yaw: 0.35, side: 0.35 };
      for (const k in axes) axes[k] = new THREE.Vector3(...axes[k]).applyMatrix4(frame);
      // The way from the shoulder to where the wrist has to be, less what
      // the arm covers by itself.
      const short = (ch, contact) => {
        const arm = ch.upperLen + ch.foreLen, room = 0.045 * arm;
        ch.upper.updateWorldMatrix(true, false);
        const shoulder = ch.upper.getWorldPosition(new THREE.Vector3());
        const way = contact.clone().add(ch.wristFrom).sub(shoulder), over = way.length() - 0.93 * arm;
        return { shoulder, way: way.normalize(), go: over > 0 ? over - room * (1 - Math.exp(-over / room)) : 0 };
      };
      const working = ap.hands.filter(({ chain }) => chain.wristFrom && chain.upperLen);
      const slide = (side, way, by) => {
        const blade = bones['shoulder' + side], local = way.clone().applyQuaternion(blade.parent.getWorldQuaternion(_q1).invert());
        blade.position.addScaledVector(local, by / blade.parent.getWorldScale(_v1).x);
      };
      for (const { side, chain, _pathPos } of working) {
        const { way, go } = short(chain, _pathPos);
        if (go) slide(side, way, BLADE * (1 - Math.exp(-go / BLADE)));
      }
      let room = FAR.fwd;
      const hipZ = group.parent?.parent ? group.parent.parent.worldToLocal(hip.clone()).z : 0;
      measureFront(p => {
        if (p.z - hipZ > 0.05) room = Math.min(room, Math.max(0, C.layouts.above(built.station.dealerEdge, p.x, p.y, p.z) - 0.006) / (p.z - hipZ));
      });
      // Lying across the edge, turning or tipping would only press the
      // chest into it. What is left then comes from the shoulder.
      // The jacket comes off the edge from one moment to the next. The back
      // bends on at its own pace.
      room = freedom = Math.min(room, (freedom ?? room) + 0.6 * dt);
      const free = C.ik.smooth(room / 0.25);
      const total = { yaw: 0, fwd: 0, side: 0 }, most = { yaw: FAR.yaw * free, fwd: room, side: FAR.side * free };
      const add = more => {
        for (const k in total) {
          const to = Math.max(-most[k], Math.min(most[k], total[k] + more[k]));
          more[k] = to - total[k]; total[k] = to;
        }
        if (Math.abs(more.yaw) + Math.abs(more.fwd) + Math.abs(more.side) < 1e-5) return false;
        applyLean(more);
        clearEdge(true);
        return true;
      };
      add({ yaw: stretch.yaw * fade, fwd: stretch.fwd * fade, side: stretch.side * fade });
      for (let round = 0; round < 3; round++) {
        const more = { yaw: 0, fwd: 0, side: 0 };
        for (const { chain: ch, _pathPos } of working) {
          const { shoulder, way, go } = short(ch, _pathPos);
          if (go < 1e-4) continue;
          const lever = shoulder.sub(hip), gain = {};
          let sum = 0.012;
          for (const k in axes) {
            gain[k] = _v2.crossVectors(axes[k], lever).dot(way);
            if (k === 'fwd' && total.fwd >= room) gain.fwd = 0;
            sum += ease[k] * gain[k] ** 2;
          }
          for (const k in axes) more[k] += ease[k] * gain[k] * go / sum;
        }
        if (!add(more)) break;
      }
      Object.assign(stretch, total);
    }

    // Room for the sleeves, measured once the trunk has its pose for this
    // frame: outside the jacket, and above the table and all that is on it.
    let sleeveRoom = null;
    const spineBones = ['spine_01', 'spine_03', 'neck_01'].map(name => group.getObjectByName(name));
    const spineInv = group.getObjectByName('spine_03').getWorldQuaternion(new THREE.Quaternion()).invert();
    function measureRoom() {
      const { station } = built, table = group.parent?.parent;
      if (!station || !table) return null;
      const toTable = table.matrixWorld.clone().invert().elements;
      const joints = spineBones.map(b => { b.updateWorldMatrix(true, false); return b.getWorldPosition(new THREE.Vector3()).toArray(); });
      const across = new THREE.Vector3(1, 0, 0).applyQuaternion(worldQ(spineBones[1]).multiply(spineInv)).toArray();
      const trunk = [[joints[0], joints[1], 0.108], [joints[1], joints[2], 0.08]].map(([a, b, deep]) => {
        const axis = b.map((v, i) => v - a[i]);
        return { a, axis, size: axis[0] ** 2 + axis[1] ** 2 + axis[2] ** 2, deep };
      });
      const WIDE = 0.185, local = [0, 0, 0];
      const room = (p, radius) => {
        for (let i = 0; i < 3; i++) local[i] = toTable[i] * p[0] + toTable[i + 4] * p[1] + toTable[i + 8] * p[2] + toTable[i + 12];
        let worst = C.layouts.sunk(station.dealerEdge, station.props, station.feltY, local, radius);
        for (const { a, axis, size, deep } of trunk) {
          const x = p[0] - a[0], y = p[1] - a[1], z = p[2] - a[2];
          const t = (x * axis[0] + y * axis[1] + z * axis[2]) / size;
          if (t < 0 || t > 1) continue;
          const ox = x - axis[0] * t, oy = y - axis[1] * t, oz = z - axis[2] * t;
          const side = ox * across[0] + oy * across[1] + oz * across[2];
          const front = Math.sqrt(Math.max(0, ox * ox + oy * oy + oz * oz - side * side));
          const near = Math.hypot(side / (WIDE + radius), front / (deep + radius));
          if (near < 1) worst = Math.max(worst, (1 - near) * (deep + radius));
        }
        return worst;
      };
      const left = new THREE.Vector3(1, 0, 0).applyQuaternion(worldQ(group)).toArray();
      room.out = { L: left, R: left.map(v => -v) };
      return room;
    }

    // Hands left out over the layout come home at the pace of an idle arm.
    let recovery = null;
    function beginRecovery() {
      if (!idleHook || !activePath || walking) return;
      const wrists = new Map(activePath.hands.map(({ chain }) => [chain, chain.hand.getWorldPosition(new THREE.Vector3())]));
      const far = Math.max(...[...wrists.values()].map(p => p.distanceTo(group.localToWorld(_v1.set(0, 1.05, 0.22)))));
      recovery = { t0: performance.now(), ms: 300 + 520 * Math.min(1, far), wrists };
      for (const ch of wrists.keys()) handOver(ch, recovery.ms * 0.8);
    }

    function applyArmPath(dt) {
      const ap = activePath;
      if (ap && (tokens.arms !== ap.token || app.roomGen !== ap.gen)) ap.finish();
      for (const ch of Object.values(armChains)) ageHandOver(ch);
      if (!activePath) {
        freedom = null;
        applyFingerCurl(dt);
        // Hands that are resting stay where they rest while the body
        // rises behind them. Arms swinging in a stride go with the body.
        const swinging = rail ? 0 : walkWeight;
        for (const k in stretch) { appliedPathLean[k] += stretch[k]; stretch[k] = 0; }
        const planted = idleAction && mocapArmsToken === null && swinging < 1;
        const arms = planted ? Object.values(armChains).map(ch => ({ ch, rest: readArm(ch) })) : [];
        const rising = straighten(dt);
        if (rising) applyLean(appliedPathLean);
        const pushed = clearEdge(false, !rising && !recovery && !rail && !swinging);
        // Turned along the rail, the chest comes round towards the free arm.
        sleeveRoom = rising || recovery || rail ? measureRoom() : null;
        for (const { ch, rest } of arms) {
          const from = recovery?.wrists.get(ch);
          if (!rising && !pushed && !from && !ch.inherit && !rail) continue;
          const carried = readArm(ch);
          rest.shoulder.copy(carried.shoulder);
          if (from) rest.wrist.lerpVectors(from, rest.wrist, C.ik.smooth((performance.now() - recovery.t0) / recovery.ms));
          if (ch.inherit) inheritTurn(ch, rest.palm);
          blendArm(ch, rest, carried, swinging);
        }
        if (recovery && performance.now() - recovery.t0 >= recovery.ms) recovery = null;
        return;
      }
      recovery = null;
      const now = performance.now();
      // The lead only stretches the first reach, which ends at rest.
      const spent = now - ap.t0, touch = ap.lead ? ap.path.lead * ap.dur : 0;
      const clock = (spent < touch + ap.lead ? spent * touch / (touch + ap.lead) : spent - ap.lead) / ap.dur;
      const t = ap.path.blackjack ? C.handPaths.dealClock(clock) : Math.min(1, clock);
      ap.t = t;
      if (ap.path.wheel) ap.wheelPose = C.handPaths.wheelPose(t);
      const w = ap.path.continuous || idleAction ? 1 : Math.min(1, (now - ap.t0) / RAMP)
        * (ap.path.cycle || ap.holdAtEnd ? 1 : Math.min(1, ((1 - t) * ap.dur) / RAMP + 0.001));
      // pass 1: resolve each hand's current path position. Split from the
      // IK pass because the torso lean below moves the SHOULDERS — it must
      // be applied before the solve so the solver compensates within the
      // same frame (lean-after-IK left the hand short of its target by the
      // lean amount, caught by the character-ik waypoint-accuracy tests).
      for (const h of ap.hands) {
        // The neutral pose was solved immediately before this layer. Use
        // its true palm contact as a rest endpoint, rather than treating a
        // wrist target as a palm target (which adds an 8cm terminal snap).
        if (ap.path.continuous || idleAction) {
          const neutral = ap.path.anchor === 'palm' ? handContactWorld(h.side)
            : h.chain.hand.getWorldPosition(new THREE.Vector3());
          for (const wp of h.wps) if (wp.rest) wp.pos.copy(neutral);
        }
        if (!h.start) h.start = ap.path.anchor === 'palm' ? handContactWorld(h.side)
          : h.chain.hand.getWorldPosition(new THREE.Vector3());
        // find current segment
        let prevAt = 0, prevPos = h.start, cur = h.wps[h.wps.length - 1];
        for (const wp of h.wps) {
          if (t <= wp.at || wp === h.wps[h.wps.length - 1]) { cur = wp; break; }
          prevAt = wp.at; prevPos = wp.pos;
        }
        const span = Math.max(1e-4, cur.at - prevAt);
        const st = Math.min(1, (t - prevAt) / span);
        const pos = _v1;
        const lift = 4 * st * (1 - st);
        if (h.route) {
          h.route[0].pos = h.start;
          pos.set(C.ik.flow(h.route, t, 'x'), C.ik.flow(h.route, t, 'y'), C.ik.flow(h.route, t, 'z'));
          pos.y += cur.arc * lift * lift;
        } else {
          const e = cur.ease(st);
          pos.copy(prevPos).lerp(cur.pos, e);
          if (cur.radius) C.handPaths.wheelArc(pos, prevPos, cur.pos, e, cur.radius);
          pos.y += cur.arc * lift;
        }
        if (ap.path.deal && h.side === 'L') pos.y -= C.handPaths.drawDrop(t);
        // A hand on a pack goes wherever the pack is at this moment.
        h.held = placeHold(ap.hold?.(h.side, t));
        if (h.held) pos.lerp(h.held.at, h.held.weight);
        if (!h._pathPos) h._pathPos = new THREE.Vector3();
        h._pathPos.copy(pos);
        h.pressure = C.ik.gripWeight(h.wps, t, ap.dur, h.grip);
        h.resting = t === 1 && cur.rest && !(h.grip === 'marker' && h.pressure);
      }
      const freeTarget = ap.freeArm && handContactWorld(ap.freeArm.side);
      const lean = { ...appliedPathLean };
      // Even a skipped frame passes through the last working pose.
      if (!ap.worked) {
        ap.worked = t > ap.workEnd;
        appliedPathLean = leanAt(ap, t);
        trackTrunk(lean, dt);
      } else straighten(dt);
      applyLean(appliedPathLean);
      if (ap.stance) ap.stance.step(t);
      clearEdge();
      if (!ap.path.wheel && !ap.stance) reachOut(ap, dt);
      sleeveRoom = measureRoom();
      if (ap.path.feltLean) {
        const reach = Math.hypot(appliedPathLean.fwd, appliedPathLean.side);
        const shift = 0.065 * C.ik.smooth((reach - 0.47) / 0.48);
        // During a transfer each shoulder follows its own fingers, so
        // the receiving elbow is already extended when it takes over.
        for (const hand of ap.hands) {
          const shoulder = bones['shoulder' + hand.side];
          _v1.set(appliedPathLean.side, 0, appliedPathLean.fwd).multiplyScalar(shift)
            .applyQuaternion(group.getWorldQuaternion(_q1))
            .applyQuaternion(shoulder.parent.getWorldQuaternion(_q2).invert());
          shoulder.position.addScaledVector(_v1, ap.path.sweep ? hand.pressure : 1);
          if (!ap.path.sweep) break;
        }
      }
      if (ap.path.markerReach) {
        // Protract the reaching shoulder for the far row. Keep this
        // horizontal even as the chest bends down over the layout.
        const shift = 0.040 * C.ik.smooth((appliedPathLean.fwd - 0.44) / 0.42);
        const shoulder = bones.shoulderL;
        _v1.set(0, 0, shift).applyQuaternion(group.getWorldQuaternion(_q1))
          .applyQuaternion(shoulder.parent.getWorldQuaternion(_q2).invert());
        shoulder.position.add(_v1);
      }
      // pass 2: IK solve + events against the leaned torso
      layering = true;
      const proximity = ap.hands.length === 2 && ap.path.grip === 'card'
        ? C.ik.smooth((0.29 - ap.hands[0]._pathPos.distanceTo(ap.hands[1]._pathPos)) / 0.15) : 0;
      ap.boxes = placeStacks(ap.stacks?.(t));
      for (const h of ap.hands) {
        // Raise the wrist as the fingertips curl around a small object.
        // Keep the object contact itself on the authored trajectory.
        const offset = h.chain.pinch[ap.name === 'pushPayout' ? 'push' : h.grip];
        if (ap.path.rackPose) h.chain.rackPose = ap.path.rackPose(h.side, t);
        if (ap.wheelPose && h.side === 'L') h.chain.wheelPitch = 0.72 * ap.wheelPose.drive;
        if (ap.path.deal || ap.path.discard) {
          const pose = ap.path.discard ? C.handPaths.discardPose : C.handPaths.cardPose;
          const deal = h.chain.deal = pose(h.side, t, ap.path.blackjack);
          if (ap.path.blackjack && h.side === 'R') {
            // Keep the cuff above the rack as the palm turns down.
            deal.pitch = 0.19 * C.ik.smooth((t - 0.70) / 0.13);
          }
          h.chain.gripOffset.copy(h.chain.pinch.press).multiplyScalar(deal.press)
            .lerp(h.chain.pinch.pinch, deal.reach ?? deal.pinch);
          // The fingertip sweeps an arc as the two distal joints close.
          // Raise the wrist by the sag of that arc to keep the pad on top.
          h.chain.gripOffset.addScaledVector(h.chain.pinch.curl, 4 * deal.press * deal.pinch * (1 - deal.pinch));
        } else if (ap.path.packet) {
          const pose = h.held ? { press: 0, pinch: 0.1, ...h.held, roll: h.held.roll * h.held.weight } : ap.path.pose ? ap.path.pose(h.side, t, h.pressure)
            : C.handPaths.packetPose(h.side, t, h.pressure, ap.path === C.handPaths.PATHS.rifflePacket);
          h.chain.deal = pose;
          h.chain.gripOffset.copy(h.chain.pinch.pinch).multiplyScalar(pose.reach ?? pose.pinch);
        } else if (ap.path.gesture) h.chain.deal = ap.path.gesture(h.side, t);
        else if (offset) h.chain.gripOffset.copy(offset).multiplyScalar(h.pressure);
        if (ap.path.sweep) {
          // Keep the palm in line with the forearm. The index and
          // middle fingers press the face, with a slight outward turn.
          const x = group.worldToLocal(h._pathPos.clone()).x;
          const edge = C.ik.smooth((Math.abs(x) - 0.30) / 0.37);
          // Clear the shoe and the raised discard stock only as the
          // forearm crosses them. Keep the wrist pointed along the fan.
          h.chain.clearance = edge * (h.side === 'L' ? 0.151 : 0.099);
          h.chain.deal = {
            weight: edge + (1 - edge) * 0.52 * h.pressure, pitch: 0.52 + 0.36 * edge,
            yaw: h.side === 'L' ? 0.35 : -0.35, press: h.pressure, pinch: 0, roll: 0,
          };
        }
        h.chain.twinned = proximity;
        inheritGrip(h.chain);
        if (ap.path.anchor === 'palm') applyPalmIK(h.side, h._pathPos, w, ap.stance ? 0.90 : undefined);
        else {
          applyArmIK(h.side, clampToReach(h.side, h._pathPos.clone()), w);
          applyHandOrient(h.side, w);
        }
        if (ap.stance && ap.stance.extend(h._pathPos, handContactWorld(h.side))) {
          h.chain.cuff.position.copy(h.chain.hand.position);
          applyPalmIK(h.side, h._pathPos, w);
        }
      }
      // Brace after the reaching shoulder and chest settle.
      if (ap.freeArm) {
        if (ap.table) {
          const brace = ap.stance
            ? C.ik.smooth(t / 0.39) - 0.47 * C.ik.smooth((t - 0.48) / 0.32)
            : C.ik.smooth((appliedPathLean.fwd - 0.24) / 0.44);
          const sign = ap.freeArm.side === 'L' ? 1 : -1;
          freeTarget.lerp(group.localToWorld(_v1.set(sign * 0.36, 0.98, 0.58)), brace);
        } else if (ap.path.feltLean || ap.path.posture) {
          // Bent over the layout, the idle hand comes forward under its
          // shoulder. Left at the waist, it would push the elbow up.
          const [brace, x, y] = ap.path.posture ? [C.ik.smooth((appliedPathLean.fwd - 0.20) / 0.40), 0.30, 1.0]
            : [C.ik.smooth((appliedPathLean.fwd - 0.46) / 0.38), 0.36, 0.97];
          freeTarget.lerp(group.localToWorld(_v1.set(ap.freeArm.side === 'L' ? x : -x, y, 0.46)), brace);
        }
        // Ease out of an actual handoff even when the new target is
        // the bracing position on the felt. A hand left far out over
        // the table comes home in its own time.
        const { side, from } = ap.freeArm;
        ap.freeArm.ms ??= 310 + 300 * Math.max(0, from.distanceTo(freeTarget) - 0.12);
        inheritGrip(armChains[side]);
        applyPalmIK(side, from.clone().lerp(freeTarget, C.ik.smooth((now - ap.t0) / ap.freeArm.ms)), 1);
      }
      layering = false;
      applyFingerCurl(dt, t);
      // Solve both hands before notifying listeners. A skipped frame can
      // cross multiple events, including a two-hand transfer.
      for (const h of ap.hands) {
        for (const wp of h.wps) {
          if (wp.event && !wp.fired && wp.at <= t) {
            wp.fired = true;
            h.chain.hand.getWorldPosition(_v2);
            ap.on[wp.event]?.(_v2.clone(), { side: h.side, contactWorld: handContactWorld(h.side), aim: h._pathPos.clone() });
          }
        }
      }
      if (!ap.holding && activePath === ap) ap.onProgress?.(t);
      if (t >= 1) {
        if (ap.holdAtEnd) {
          // A held pose keeps solving against the moving torso.
          if (!ap.holding) { ap.holding = true; ap.resolveOnce(); }
        } else {
          ap.finish();
        }
      }
    }

    // Mix visible background idles less often. A stable phase spreads
    // dealers across frames, and the accumulator preserves the idle clock.
    const idlePhase = (built.hash % 997) / 997;
    let lodAcc = 0, wasFar = false;

    // A constant track (or a throttled mixer) may skip a property write.
    // Restore the unmodified pose first, so additive head and shoulder
    // motion can never accumulate from the preceding frame.
    const layers = [bones.hips, ...thighs, ...feet.flat(), bones.spine, bones.chest, bones.neck, bones.head,
      bones.shoulderL, bones.shoulderR].map(bone => ({
      bone, rotation: bone.quaternion.clone(), position: bone.position.clone(),
    }));
    // ---- life layer (logic/humanize.js, engine/face.js) ----
    // Breathing, balance, attention and speech run on every dealer whether
    // or not a script is driving it. All of it is added on top of the mocap
    // pose each frame. The part that moves the trunk is applied BEFORE the
    // arm solve, so hands planted on the layout stay planted while the body
    // moves over them.
    const rand = H.rng(built.hash ^ 0x5bd1e995);
    const life = {
      clock: rand() * 40, seed: built.hash & 0xffff,
      breath: rand(), breathRate: 1 / (3.5 + rand()), air: 0, effort: 0,
      shift: H.shifter(rand), blink: H.blinker(rand), watch: H.attention(rand),
      busy: 0, talk: 0, weight: 0, settle: 9,
      sway: { lean: 0, nod: 0, twist: 0 },
      speech: null, speechT: 0, mood: 0, smile: 0, jaw: 0, round: 0, raise: 0, knit: 0,
      headYaw: { x: 0, v: 0 }, headPitch: { x: 0, v: 0 }, chestYaw: { x: 0, v: 0 },
      gaze: new THREE.Vector3(), gazeYaw: 0, gazePitch: 0, gazeMode: 'rest',
      eye: { yaw: 0, pitch: 0, dartYaw: 0, dartPitch: 0, dartIn: 0 },
    };
    const FORWARD = new THREE.Vector3(0, 0, 1);
    let talkAction = null, talkWeight = 0;
    let walkAim = null;   // { forward, facing, t } while travelling

    // Rotate a bone about an axis given in the dealer's own frame.
    function turnAbout(bone, axis, angle) {
      _v1.copy(axis).applyQuaternion(group.getWorldQuaternion(_q1))
        .applyQuaternion(bone.parent.getWorldQuaternion(_q2).invert());
      bone.quaternion.premultiply(_q2.setFromAxisAngle(_v1, angle));
    }

    function applyLife(dt) {
      life.clock += dt;
      const ease = (rate) => 1 - Math.exp(-dt * rate);
      life.busy += ((activePath && !activePath.holding ? 1 : 0) - life.busy) * ease(5);
      life.talk += ((life.speech ? 1 : 0) - life.talk) * ease(6);
      // 1 standing at ease, falling as the dealer walks or works with its hands.
      const calm = (1 - walkWeight) * (1 - 0.8 * life.busy);

      // Breathing never stops. It deepens and quickens after a walk.
      life.effort = walking ? Math.min(1, life.effort + dt * 0.3) : Math.max(0, life.effort - dt * 0.11);
      life.breath += dt * life.breathRate * (1 + 0.6 * life.effort);
      const air = life.air = H.breath(life.breath) * (0.8 + 0.7 * life.effort);
      bones.chest.rotation.x -= 0.013 * air;
      bones.spine.rotation.x -= 0.004 * air;
      bones.shoulderL.position.y += 0.0026 * air;
      bones.shoulderR.position.y += 0.0026 * air;

      // Balance: a slow drift the trunk never quite holds still against.
      const t = life.clock, s = life.seed, sway = life.sway;
      sway.lean = H.noise(t * 0.21, s) * 0.011 * calm;
      sway.nod = H.noise(t * 0.17 + 31, s + 1) * 0.008 * calm;
      sway.twist = H.noise(t * 0.12 + 67, s + 2) * 0.016 * calm;
      bones.spine.rotation.z += sway.lean;
      bones.spine.rotation.x += sway.nod;
      bones.spine.rotation.y += sway.twist * 0.5;
      bones.chest.rotation.y += sway.twist * 0.5;

      // Weight settles on one leg, stays a while, then crosses to the other.
      // The hips move over the standing foot, the pelvis drops on the free
      // side and the spine curves back so the head stays over the feet.
      const weight = life.weight = life.shift.step(dt, calm > 0.7 && !life.speech) * calm;
      if (Math.abs(weight) > 1e-4) {
        applyLean({ yaw: 0.035 * weight, fwd: 0, side: -0.04 * weight, shift: 0.02 * weight });
        const tilt = 0.028 * weight;
        turnAbout(bones.hips, FORWARD, tilt);
        for (const thigh of thighs) turnAbout(thigh, FORWARD, -tilt);
        turnAbout(bones.spine, FORWARD, -tilt * 0.85);
      }

      // Walking: lean into the first steps, sit back into the last ones, and
      // rock once on arrival before standing still.
      if (walking && walkAim) {
        const ramp = 0.18, u = walkAim.t;
        const push = u < ramp ? Math.sin(Math.PI * u / ramp) : u > 1 - ramp ? -0.7 * Math.sin(Math.PI * (1 - u) / ramp) : 0;
        bones.spine.rotation.x += 0.034 * push;
        life.settle = 0;
      } else if (life.settle < 0.9) {
        life.settle += dt;
        bones.spine.rotation.x += 0.022 * H.settle(life.settle);
      }

      // A long look to one side takes the shoulders part of the way with it.
      const over = life.gazeYaw - H.clamp(life.gazeYaw, -0.42, 0.42);
      H.spring(life.chestYaw, walking ? life.gazeYaw * 0.22 : over * 0.5 * calm, dt, 4.5, 1);
      bones.chest.rotation.y += life.chestYaw.x;

      // Speaking brings in the talking idle under the same planted hands.
      if (talkAction && idleAction) {
        const free = !walking && mocapArmsToken === null;
        const w = free ? 0.6 * life.talk : 0;
        if (w !== talkWeight) {
          talkWeight = w;
          talkAction.setEffectiveWeight(w);
          if (free) idleAction.setEffectiveWeight(1 - w);
        }
      }
    }

    // Eyes, lids, lips and brows. Runs last, once the head has its final
    // pose, so the eyes can fix on a point in the room while the head moves.
    function applyFace(dt) {
      const face = built.face;
      if (!face) return;
      const ease = (rate) => 1 - Math.exp(-dt * rate);
      const eye = life.eye;
      // The eyes never rest on one point. They make small jumps a few times
      // a second, wider ones across a face they are looking at.
      eye.dartIn -= dt;
      if (eye.dartIn <= 0) {
        const wide = life.gazeMode === 'subject' || life.gazeMode === 'directed';
        const span = wide ? 0.034 : 0.013;
        eye.dartYaw = (rand() * 2 - 1) * span;
        eye.dartPitch = (rand() * 2 - 1) * span * 0.7;
        eye.dartIn = 0.3 + rand() * (wide ? 0.9 : 1.7);
      }
      face.eyeRoot.updateWorldMatrix(true, false);
      const local = face.eyeRoot.worldToLocal(_v1.copy(life.gaze));
      const centre = face.eyeCentre.L;
      const dy = local.y - centre.y, dz = local.z - centre.z;
      let yaw = eye.yaw, pitch = eye.pitch;
      if (dz > 0.05) {
        yaw = H.clamp(Math.atan2(local.x, dz) + eye.dartYaw, -0.44, 0.44);
        pitch = H.clamp(Math.atan2(-dy, Math.hypot(local.x, dz)) + eye.dartPitch, -0.30, 0.42);
      }
      // A saccade is over in a few hundredths of a second.
      eye.yaw += (yaw - eye.yaw) * ease(36);
      eye.pitch += (pitch - eye.pitch) * ease(36);
      // Both eyes turn in a little toward a near target.
      const verge = Math.min(0.06, 0.032 / Math.max(0.3, local.length()));
      face.aim('L', eye.yaw - verge, eye.pitch);
      face.aim('R', eye.yaw + verge, eye.pitch);

      // Blink less while concentrating on the hands, more while talking. The
      // upper lid also follows the eye down, half closing over the felt.
      const blink = face.canBlink ? life.blink.step(dt, life.speech ? 1.5 : life.busy > 0.5 ? 0.45 : 1) : 0;
      const lowered = H.clamp((eye.pitch - 0.06) / 0.55, 0, 0.5) + 0.10 * life.smile;
      face.lids(1 - (1 - blink) * (1 - Math.min(0.6, lowered)));

      let open = 0, round = 0, stress = 0, tail = 0;
      const line = life.speech;
      if (line) {
        const m = line.at(life.speechT);
        open = m.open; round = m.round;
        stress = line.stress(life.speechT) * m.talking;
        // A question lifts the brows as it ends.
        if (line.question) tail = H.smooth((life.speechT - line.dur + 500) / 300) * H.smooth((line.dur + 350 - life.speechT) / 300);
      }
      life.jaw += (open - life.jaw) * ease(32);
      life.round += (round - life.round) * ease(24);
      // A service smile for a guest in front of them, more for a greeting.
      const mood = line ? life.mood : life.gazeMode === 'subject' ? 0.16 : 0;
      life.smile += (mood - life.smile) * ease(line ? 5 : 1.6);
      face.mouth(Math.min(1, life.jaw * 0.9 + 0.05 * life.effort * life.air), life.round * 0.8, life.smile);
      const raise = 0.5 * stress + 0.6 * tail + H.clamp(-eye.pitch / 0.3, 0, 0.5) + 0.25 * life.mood * life.talk;
      life.raise += (Math.min(1, raise) - life.raise) * ease(10);
      life.knit += (0.4 * life.busy * (1 - life.talk) - life.knit) * ease(4);
      face.brow(life.raise, life.knit);
    }

    // Eyes, teeth and brows are five draws. Leave them out while the whole
    // head is only a dozen pixels high.
    let faceShown = true;
    function showFace(distance) {
      const face = built.face;
      if (!face || !app.sharpness || app.REDUCED) return;
      const pixels = 0.24 * app.sharpness / Math.max(0.1, distance);
      const shown = pixels > (faceShown ? 13 : 15);
      if (shown === faceShown) return;
      faceShown = face.eyeRoot.visible = shown;
      if (face.brows) face.brows.visible = shown;
    }

    function driveFrame(dt, force = false) {
      const idle = !force && !tempDriveRefs && !recovery && !raking;
      raking = false;
      lodAcc += dt;
      if (idle && !C.rig.isVisible(group)) return;
      const distance = app.camera ? group.getWorldPosition(_v1).distanceTo(app.camera.position) : 0;
      // Before any early return: whoever comes near has eyes at once.
      showFace(distance);
      const far = distance > 10;
      if (far !== wasFar) {
        wasFar = far;
        group.traverse((o) => { if (o.isMesh || o.isSkinnedMesh) o.castShadow = !far && !o.userData.noShadow; });
      }
      if (idle && distance > 4.5) {
        const rate = far ? (app.IS_MOBILE ? 8 : 10) : (app.IS_MOBILE ? 15 : 20);
        const slot = mixer.time * rate + idlePhase;
        if (Math.floor(slot + lodAcc * rate) === Math.floor(slot)) {
          // The pose stands, and with it every matrix below. A bubble bobs.
          group.matrixWorldAutoUpdate = !!group.userData._bubble;
          return;
        }
      }
      group.matrixWorldAutoUpdate = true;
      for (const skeleton of built.skeletons) skeleton.posed = true;
      dt = lodAcc;
      lodAcc = 0;
      frameTime = dt;
      rememberElbows();
      if (activePath?.stance) activePath.stance.reset();
      for (const { bone, rotation, position } of layers) {
        bone.quaternion.copy(rotation); bone.position.copy(position);
      }
      advanceWalk?.();
      mixer.update(dt);
      for (const { bone, rotation, position } of layers) {
        rotation.copy(bone.quaternion); position.copy(bone.position);
      }
      for (const { bone, scale } of proportionScales) bone.scale.copy(scale);
      for (const side of ['L', 'R']) {
        const chain = armChains[side];
        chain.cuff.position.copy(chain.hand.position);
        chain.gripOffset.set(0, 0, 0);
        chain.twinned = 0;
        chain.clearance = 0;
        chain.deal = null;
        chain.rackPose = null;
        chain.wheelPitch = 0;
      }
      sleeveRoom = null;
      applyLife(dt);
      clipWeight = H.clamp(clipWeight + (mocapArmsToken === null ? -dt : dt) / 0.28, 0, 1);
      applyNeutralArms();
      applyArmPath(dt);
      if (activePath || recovery) touchSurfaces(dt);
      if (!walking) carrySide = null;
      applyLook(dt);
      applyHeadGesture();
      applyFace(dt);
    }

    function setIdle() {
      if (app.REDUCED || idleHook) return idleHook;
      const gen = app.roomGen;
      idleAction = mixer.clipAction(findClip(IDLE_CLIP));
      idleAction.play();
      idleAction.time = (built.hash % 100) * findClip(IDLE_CLIP).duration / 100;
      const talkClip = findClip(TALK_CLIP);
      if (talkClip) {
        talkAction = mixer.clipAction(talkClip);
        talkAction.play();
        talkAction.setEffectiveWeight(talkWeight = 0);
      }
      driveFrame(0, true);
      const hook = (dt) => {
        if (app.roomGen !== gen) { idleAction?.stop(); return app.offFrame(hook); }
        driveFrame(dt);
      };
      hook.cancel = () => app.offFrame(hook);
      app.onFrame(hook);
      idleHook = hook;
      return hook;
    }

    // ---- attention: where the head and eyes are pointed ----
    // In order of priority: the direction of travel while walking, the
    // hands while they work, a target a script asked for, and otherwise
    // whatever the dealer chooses to look at (humanize.js attention()). The
    // head is a spring, so it starts late, arrives a little late and
    // settles; the eyes get there first (applyFace).
    const look = { yaw: 0, pitch: 0, tYaw: 0, tPitch: 0, at: -1e9, point: null };
    // The head bone's bind orientation. With it, the direction the face
    // points can be read back out of any animated pose.
    const headBindInvQ = bones.head.getWorldQuaternion(new THREE.Quaternion()).invert();
    const eyeMid = built.face ? built.face.eyeCentre.L.clone().add(built.face.eyeCentre.R).multiplyScalar(0.5) : null;
    const eyeWorld = new THREE.Vector3(), bodyInvQ = new THREE.Quaternion();
    // Direction from the eyes to a point in the room, as yaw and pitch in
    // the dealer's own frame. Pitch is positive downward.
    function sightTo(point) {
      const d = _v2.copy(point).sub(eyeWorld).applyQuaternion(bodyInvQ);
      const flat = Math.hypot(d.x, d.z) || 1e-4;
      return { yaw: Math.atan2(d.x, d.z), pitch: -Math.atan2(d.y, flat), dist: flat };
    }
    function applyLook(dt) {
      // Read the pose the body layers have produced so far: where the eyes
      // are, and which way the face already points. The head is then turned
      // by the difference, so it ends up on the target whatever the mocap
      // posture underneath is doing.
      bones.head.updateWorldMatrix(true, false);
      group.getWorldQuaternion(bodyInvQ).invert();
      if (eyeMid) built.face.eyeRoot.updateWorldMatrix(false, false);
      if (eyeMid) built.face.eyeRoot.localToWorld(eyeWorld.copy(eyeMid));
      else bones.head.getWorldPosition(eyeWorld);
      const facing = _v3.copy(FORWARD).applyQuaternion(headBindInvQ)
        .applyQuaternion(bones.head.getWorldQuaternion(_q1)).applyQuaternion(bodyInvQ);
      const baseYaw = Math.atan2(facing.x, facing.z), basePitch = -Math.asin(H.clamp(facing.y, -1, 1));

      let yaw, pitch, omega = 7.5, fixed = false;
      if (walking && walkAim) {
        // Look where the feet are going, then at where the walk will end.
        // The body turns later than this, so the head leads every turn.
        const heading = _v2.copy(FORWARD).applyQuaternion(group.quaternion);
        const turn = (walkAim.t > 0.70 ? walkAim.facing : walkAim.forward) - Math.atan2(heading.x, heading.z);
        life.gazeYaw = H.clamp(Math.atan2(Math.sin(turn), Math.cos(turn)), -0.8, 0.8);
        life.gazePitch = 0.07;
        life.gazeMode = 'walk';
        yaw = life.gazeYaw * 0.85 - baseYaw;
        pitch = life.gazePitch - basePitch;
        omega = 9;
      } else if (activePath && !activePath.path.gesture) {
        // Follow the live point of contact while working. (A gesture is
        // made to the players, so the eyes stay up with them.) At a two-handed
        // transfer, look between the hands. The back has already pitched
        // toward the table, so subtract that rotation from the neck's aim.
        _v2.set(0, 0, 0);
        for (const h of activePath.hands) _v2.add(h._pathPos || h.start);
        life.gaze.copy(_v2.divideScalar(activePath.hands.length));
        fixed = true;
        const p = group.worldToLocal(_v2);
        yaw = Math.max(-0.49, Math.min(0.49, Math.atan2(p.x, Math.max(0.25, p.z)) * 0.61 - appliedPathLean.yaw));
        pitch = Math.max(-0.12, Math.min(0.44,
          Math.atan2(1.40 - p.y, Math.hypot(p.x, p.z)) * 0.63 - appliedPathLean.fwd * 0.67));
        if (activePath.wheelPose) {
          yaw += (0.56 - yaw) * activePath.wheelPose.layout;
          pitch += (0.19 - pitch) * activePath.wheelPose.layout;
          fixed = activePath.wheelPose.layout < 0.5;
        }
        omega = 11;
        life.gazeYaw = yaw + baseYaw; life.gazePitch = pitch + basePitch; life.gazeMode = 'work';
      } else {
        // A script's target holds for a few seconds. After that the dealer
        // looks about for itself, drifting back to face the front.
        const since = life.clock - look.at, directed = since < 6 && look.point;
        const fade = directed ? 1 : Math.max(0, 1 - (since - 6) / 10);
        let g;
        if (directed) {
          const aim = sightTo(look.point);
          g = { yaw: H.clamp(aim.yaw, -0.9, 0.9), pitch: H.clamp(aim.pitch, -0.4, 0.7), mode: 'directed' };
          fixed = true;
          life.gaze.copy(look.point);
        } else {
          const subject = app.camera ? sightTo(app.camera.position) : null;
          g = life.watch.step(dt, { subject, down: built.observer ? 0.2 : 0.34, engaged: life.talk > 0.3,
            rest: { yaw: look.tYaw * fade, pitch: look.tPitch * fade + 0.03 * (1 - fade) } });
          if (g.mode === 'subject') { life.gaze.copy(app.camera.position); fixed = true; }
        }
        // People blink as their eyes cross a wide angle.
        if (Math.abs(g.yaw - life.gazeYaw) + Math.abs(g.pitch - life.gazePitch) > 0.4) life.blink.trigger();
        life.gazeYaw = g.yaw; life.gazePitch = g.pitch; life.gazeMode = g.mode;
        yaw = H.clamp(H.headShare(g.yaw, 0.09, 0.82) - baseYaw, -0.75, 0.75);
        pitch = H.clamp(H.headShare(g.pitch, 0.05, 0.78) - basePitch, -0.45, 0.5);
      }
      if (!fixed) {
        // No point in the room to fix on: look four metres out along the line of sight.
        const flat = Math.cos(life.gazePitch) * 4;
        life.gaze.set(Math.sin(life.gazeYaw) * flat, -Math.sin(life.gazePitch) * 4, Math.cos(life.gazeYaw) * flat)
          .applyQuaternion(_q1.copy(bodyInvQ).invert()).add(eyeWorld);
      }
      look.yaw = H.spring(life.headYaw, yaw, dt, omega, 0.8);
      look.pitch = H.spring(life.headPitch, pitch, dt, omega, 0.86);
      // Speech moves the head: a dip on each stressed syllable and a slow
      // wander between them. A question ends with the head tipped.
      let beat = 0, wander = 0, tip = 0;
      if (life.talk > 0.01) {
        const t = life.clock, s = life.seed, line = life.speech;
        beat = (line ? 0.045 * line.stress(life.speechT) : 0) + H.noise(t * 1.3, s + 5) * 0.018 * life.talk;
        wander = H.noise(t * 0.9 + 11, s + 6) * 0.034 * life.talk;
        tip = H.noise(t * 0.7 + 23, s + 7) * 0.028 * life.talk;
        if (line?.question) tip += 0.07 * H.smooth((life.speechT - line.dur + 500) / 350) * life.talk;
      }
      bones.neck.rotation.y += (look.yaw + wander) * 0.4;
      bones.neck.rotation.x += (look.pitch + beat) * 0.4;
      bones.neck.rotation.z += tip * 0.4;
      bones.head.rotation.y += (look.yaw + wander) * 0.6;
      bones.head.rotation.x += (look.pitch + beat) * 0.6;
      bones.head.rotation.z += tip * 0.6;
    }
    function lookAt(_app, worldTarget) {
      const local = group.worldToLocal(new THREE.Vector3(...worldTarget));
      look.tYaw = Math.max(-0.7, Math.min(0.7, Math.atan2(local.x, local.z)));
      const flat = Math.hypot(local.x, local.z) || 1e-4;
      look.tPitch = Math.max(-0.35, Math.min(0.35, -Math.atan2(local.y - 1.5, flat)));
      look.point = (look.point || new THREE.Vector3()).set(...worldTarget);
      look.at = life.clock;
      if (app.REDUCED) {
        look.yaw = life.headYaw.x = look.tYaw; look.pitch = life.headPitch.x = look.tPitch;
        life.headYaw.v = life.headPitch.v = 0;
      }
    }

    // ---- procedural head gesture layer (nod / headShake — see HEAD_GESTURES
    // doc comment up top for why these are procedural, not mocap clips) ----
    let headGesture = null;   // { spec: {dur,axis,keys}, t0, done } | null
    function applyHeadGesture() {
      if (!headGesture || !bones.neck) return;
      const g = headGesture;
      const t = g.spec.dur <= 0 ? 1 : Math.min(1, (performance.now() - g.t0) / g.spec.dur);
      const v = sampleHeadCurve(g.spec.keys, t);
      if (g.spec.axis === 'pitch') bones.neck.rotation.x += v;
      else bones.neck.rotation.y += v;
      if (t >= 1) g.done();
    }

    // Shared "keep the mixer + extra layers running" driver for one-shots
    // fired while setIdle() was never called (be safe — see Task 6 brief).
    // Ref-counted so a concurrent mocap one-shot (arms) and head gesture
    // (head) never both install their own hook and double-call
    // mixer.update() in the same frame; self-tears-down the instant a real
    // setIdle() hook takes over.
    let tempDriveHook = null, tempDriveRefs = 0;
    function acquireDrive() {
      tempDriveRefs += 1;
      group.matrixWorldAutoUpdate = true;   // a hand may be given something before the next pose
      if (!idleHook && !tempDriveHook) {
        const gen = app.roomGen;
        tempDriveHook = (dt) => {
          if (app.roomGen !== gen || idleHook) { app.offFrame(tempDriveHook); tempDriveHook = null; return; }
          driveFrame(dt);
        };
        app.onFrame(tempDriveHook);
      }
      return () => {
        tempDriveRefs = Math.max(0, tempDriveRefs - 1);
        if (tempDriveRefs === 0 && tempDriveHook) { app.offFrame(tempDriveHook); tempDriveHook = null; }
      };
    }

    // Walking in and travelling along the betting rail use the same
    // distance clock. In Walk_Formal_Loop the planted ball of either foot
    // moves back 0.049 local metres per 50 ms. Match that measured speed
    // even when table scripts override the duration or the frame rate dips.
    const WALK_SPEED = 0.98;
    let rail = null, walkPhase = 0;
    let travelFinish = null, advanceWalk = null, walkWeight = 0, carrySide = null, carryGrip = 'chip';
    function walkIn(enterWorld) {
      if (app.REDUCED || !idleAction) return Promise.resolve();
      travelFinish?.();
      const [dx, dz] = Array.isArray(enterWorld) ? enterWorld : [-2.4, 0];
      const post = group.position.clone();
      const entry = group.getWorldPosition(new THREE.Vector3()).add(_v1.set(dx, 0, dz));
      if (group.parent) group.parent.worldToLocal(entry);
      group.position.copy(entry);
      return travel(post, Math.hypot(dx, dz) / 1.12 * 1000, true);
    }

    function walkTo(_app, worldTarget, { ms, carry, grip } = {}) {
      travelFinish?.();
      const destination = new THREE.Vector3(...worldTarget);
      if (group.parent) group.parent.worldToLocal(destination);
      const distance = group.position.distanceTo(destination);
      return travel(destination, ms || Math.max(350, distance / 0.9 * 1000), false, carry, grip);
    }

    function travel(destination, duration, entering, carry = null, grip = 'chip') {
      activePath?.finish();
      if (!recovery?.brief) recovery = null;
      const start = group.position.clone(), facing = group.quaternion.clone();
      const distance = start.distanceTo(destination);
      const clip = findClip('Walk_Formal_Loop');
      if (!clip || app.REDUCED || distance < 0.005) {
        group.position.copy(destination);
        return Promise.resolve();
      }
      const token = ++tokens.body, gen = app.roomGen;
      rail = built.railHeight && C.rig.railStride(start, destination, grip);
      const yaw = rail?.yaw ?? Math.atan2(destination.x - start.x, destination.z - start.z);
      const forward = new THREE.Quaternion().setFromAxisAngle(_v1.set(0, 1, 0), yaw);
      const ahead = _v1.copy(FORWARD).applyQuaternion(facing);
      walkAim = { forward: yaw, facing: Math.atan2(ahead.x, ahead.z), t: 0 };
      if (entering) {
        group.quaternion.copy(forward);
        if (rail) group.position.z -= rail.back;
      }
      const action = mixer.clipAction(clip);
      action.reset().setLoop(THREE.LoopRepeat, Infinity).play();
      action.paused = true;
      // Turning toward the walk and back again takes the feet time, however
      // short the walk is.
      const pivot = Math.min(0.42, Math.max(0.19, 540 * facing.angleTo(forward) / (Math.PI / 2) / duration));
      const blend = Math.min(0.42, Math.max(0.17, 240 / duration));
      const release = acquireDrive();
      walking = true;
      carrySide = carry;
      carryGrip = grip;
      const t0 = performance.now();
      return new Promise(resolve => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          walking = false;
          walkAim = null;
          rail = null;
          walkWeight = 0;
          if (carryGrip !== 'marker') carrySide = null;
          advanceWalk = null;
          travelFinish = null;
          app.offFrame(watch);
          if (entering) group.position.copy(destination);
          group.quaternion.copy(facing);
          action.stop();
          idleAction?.setEffectiveWeight(1);
          release();
          resolve();
        };
        const watch = () => {
          if (app.roomGen !== gen || tokens.body !== token) finish();
        };
        watch.cancel = finish;
        travelFinish = finish;
        app.onFrame(watch);
        advanceWalk = () => {
          if (app.roomGen !== gen || tokens.body !== token) return finish();
          const t = Math.min(1, (performance.now() - t0) / duration);
          if (walkAim) walkAim.t = t;
          const d = distance * C.ik.strideProgress(t);
          const turnIn = entering ? 1 : C.ik.smooth(t / pivot);
          const turnOut = C.ik.smooth((1 - t) / pivot);
          group.position.lerpVectors(start, destination, d / distance);
          // Step clear of the table before turning side-on to it.
          if (rail) group.position.z -= rail.back * (entering ? 1 : C.ik.smooth(t / pivot / 0.82)) * turnOut;
          group.quaternion.slerpQuaternions(facing, forward, turnIn * turnOut);
          action.time = (d / (WALK_SPEED * group.scale.x)) % clip.duration;
          walkPhase = action.time / clip.duration;
          walkWeight = C.ik.smooth(Math.min(t, 1 - t) / blend);
          action.setEffectiveWeight(walkWeight);
          idleAction?.setEffectiveWeight(1 - walkWeight);
          if (t === 1) finish();
        };
      });
    }

    function playHeadGesture(name, ms) {
      const spec = HEAD_GESTURES[name];
      const token = ++tokens.head;
      const gen = app.roomGen;
      if (app.REDUCED) return Promise.resolve();
      const release = acquireDrive();
      return new Promise((resolve) => {
        const entry = { spec: { ...spec, dur: ms || spec.dur }, t0: performance.now() };
        life.blink.trigger();   // a nod or a shake of the head starts with a blink
        const done = () => {
          if (headGesture === entry) headGesture = null;
          app.offFrame(watch);
          release();
          resolve();
        };
        entry.done = done;
        headGesture = entry;
        const watch = () => {
          if (tokens.head !== token || app.roomGen !== gen) done();
        };
        watch.cancel = done;
        app.onFrame(watch);
      });
    }

    function playMocap(name, ms) {
      const entry = MOCAP_MAP[name];
      const clip = findClip(entry.clip);
      if (!clip) return Promise.resolve();
      // Accumulated idle time predates this clip. Apply it before the
      // new action joins the mixer so even a long absence costs one pose.
      if (lodAcc) driveFrame(0, true);
      const token = ++tokens[entry.track];
      mocapArmsToken = token;
      const gen = app.roomGen;
      const action = mixer.clipAction(clip);
      action.reset();
      action.setLoop(THREE.LoopOnce, 1);
      // Hold the last frame while the idle fades back in. An unclamped clip
      // drops out at once and shows the bind pose for a frame.
      action.clampWhenFinished = true;
      action.timeScale = ms ? (clip.duration * 1000) / ms : 1;
      if (app.REDUCED) return Promise.resolve();
      idleAction && action.crossFadeFrom(idleAction, 0.25, false);
      action.play();
      const release = acquireDrive();
      return new Promise((resolve) => {
        const done = () => {
          if (mocapArmsToken === token) mocapArmsToken = null;
          mixer.removeEventListener('finished', onFin);
          app.offFrame(watch);
          if (idleAction) { idleAction.reset(); idleAction.play(); action.crossFadeTo(idleAction, 0.25, false); }
          release();
          resolve();
        };
        const onFin = (e) => { if (e.action === action) done(); };
        const watch = () => {
          if (tokens[entry.track] !== token || app.roomGen !== gen) { action.stop(); done(); }
        };
        watch.cancel = () => { action.stop(); done(); };
        mixer.addEventListener('finished', onFin);
        app.onFrame(watch);
      });
    }

    // armsRest resolves immediately. The idle loop eases the extended
    // pose back into the service stance unless another action takes over.
    function play(_a, name, opts = {}) {
      if (MOCAP_MAP[name]) return playMocap(name, opts.ms);
      if (HEAD_GESTURES[name]) return playHeadGesture(name, opts.ms);
      if (name === 'armsRest') { beginRecovery(); tokens.arms += 1; return Promise.resolve(); }
      const path = C.handPaths.PATHS[name];
      if (!path) return Promise.resolve();
      if (path.gesture && !opts.refs?.front) opts = { ...opts, refs: { ...opts.refs, front: frontOfDealer() } };
      return playPath(name, opts);
    }
    // A point on the felt in front of the dealer, for gestures made to the
    // room: at the height the hands are resting, a forearm's length out.
    function frontOfDealer() {
      const height = Math.min(handContactWorld('L').y, handContactWorld('R').y);
      const p = group.localToWorld(new THREE.Vector3(0, 0, 0.40));
      return [p.x, height, p.z];
    }
    // See rig.js's stop() for why 'mouth' also cancels via stopBubble.
    const stop = (track) => {
      tokens[track] += 1;
      if (track === 'mouth') C.assets.stopBubble(group);
    };
    // Lines a dealer says with a smile.
    const WARM = /welcome|enjoy|good luck|thank|congrat|winner|well done|歡迎|恭喜|多謝|好運/i;
    function say(_app, text, o = {}) {
      const bubble = (mouthPulse) => C.assets.speechBubbleOn(app, group, text, { ...o, mouthPulse });
      if (app.REDUCED) return bubble(null);
      // The bubble's own frame hook reports the time into the line. The
      // face reads it from here on its next frame (applyFace, applyLook).
      const line = H.speech(text, o.ms ?? 2600);
      life.speech = line;
      life.speechT = 0;
      life.mood = WARM.test(text) ? 0.75 : 0.2;
      const release = acquireDrive();   // keep the face moving even without setIdle()
      return bubble((t) => { if (life.speech === line) life.speechT = t; }).then(() => {
        if (life.speech === line) life.speech = null;
        release();
      });
    }
    // Lip movement for a line that is heard, not shown: the roulette calls
    // come from the sound engine and have no speech bubble.
    function speak(_app, text, o = {}) {
      if (app.REDUCED || !built.face) return Promise.resolve();
      const line = H.speech(text, o.ms ?? 320 + 215 * H.speech(text, 1000).count);
      const token = ++tokens.mouth, gen = app.roomGen, t0 = performance.now();
      life.speech = line;
      life.speechT = 0;
      life.mood = WARM.test(text) ? 0.75 : 0.2;
      const release = acquireDrive();
      return new Promise((resolve) => {
        const done = () => {
          app.offFrame(watch);
          if (life.speech === line) life.speech = null;
          release();
          resolve();
        };
        const watch = () => {
          const t = performance.now() - t0;
          if (tokens.mouth !== token || app.roomGen !== gen || life.speech !== line || t >= line.dur) done();
          else life.speechT = t;
        };
        watch.cancel = done;
        app.onFrame(watch);
      });
    }
    function dispose() {
      travelFinish?.();
      activePath?.finish();
      idleHook?.cancel(); idleHook = null;
      mixer.stopAllAction();
      group.parent?.remove(group);
    }

    return { group, bones, mixer, tokens, play, stop, say, speak, lookAt, setIdle, walkIn, walkTo, handContactWorld, gripRake, dispose,
      life, face: built.face };
  }

  function attach(app, root, opts, onReady) {
    const build = () => {
      if (state.ready !== 'ready') return;
      const impl = makeImpl(app, buildCharacter(opts));
      root.add(impl.group);
      onReady(impl);
    };
    if (state.ready === 'ready') build();
    else if (state.ready === 'loading') state.pending.push(build);
    // 'failed' / null → never fires; procedural rig stays
  }

  C.character = { preload, attach, get ready() { return state.ready; } };
})();
