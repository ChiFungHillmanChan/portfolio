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
      state.pending.splice(0).forEach((fn) => fn());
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
  // tools/build-dealer-assets.mjs, collapsed to the five tint groups.
  function tintGroupAt(x, y, z, L) {
    const ax = Math.abs(x);
    // The source's trapezius extends above collarY. Keep only the actual
    // neck/head bare; the old height-only mask exposed a skin wedge from
    // the throat all the way onto one shoulder during the idle pose.
    // The jaw in front of the ear is as wide as that mask: without the last
    // test one vertex on each cheek took the suit colour, a dark blotch.
    if (y > L.collarY && y < 1.63 && ax > 0.062 && ax < 0.25 && !(z > 0.01 && y > 1.59)) return 'SUIT';
    if (y > L.collarY || ax > L.wristX) return 'SKIN';
    if (y < L.ankleY) return 'SHOES';
    if (ax > L.cuffX && y > 1.30) return 'WHITE';        // shirt cuffs
    if (y > L.collarBandY && z > 0 && ax < 0.09) return 'WHITE';  // collar edge
    if (y < L.beltTop) return 'TROUSERS';                // trousers + belt band
    if (z > L.frontZMin) {
      if (y >= L.vBottomY && y <= L.vTopY) {
        const half = L.vHalfTop * (y - L.vBottomY) / (L.vTopY - L.vBottomY);
        if (ax < half) return 'WHITE';                   // shirt V
      } else if (y < L.vBottomY && ax < L.placketHalf) {
        return 'WHITE';                                  // button placket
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
    const groups = { SKIN: skinTint, SUIT: suitTint, TROUSERS: TROUSERS_TINT, SHOES: SHOES_TINT, WHITE: [1, 1, 1] };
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
        if (length > 0.001) {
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

  function attachTailoring(group, bones) {
    group.updateMatrixWorld(true);
    const satin = new THREE.MeshStandardMaterial({ color: '#171c25', roughness: 0.36, metalness: 0.16, side: THREE.DoubleSide });
    const shirt = new THREE.MeshStandardMaterial({ color: '#eee9df', roughness: 0.80, side: THREE.DoubleSide });
    const gold = C.assets.goldMaterial();
    const panel = (name, bone, points, material) => {
      const positions = points.flatMap(p => bone.worldToLocal(new THREE.Vector3(...p)).toArray());
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      const triangles = [];
      for (let i = 1; i < points.length - 1; i++) triangles.push(0, i, i + 1);
      geometry.setIndex(triangles);
      geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = name; mesh.castShadow = true; mesh.receiveShadow = true;
      bone.add(mesh);
      return mesh;
    };
    for (const [side, sign] of [['L', 1], ['R', -1]]) {
      const mirror = points => points.map(([x, y, z]) => [x * sign, y, z]);
      panel('Lapel' + side, bones.chest, mirror([
        [0.057, 1.515, 0.067], [0.127, 1.455, 0.100], [0.090, 1.401, 0.117],
        [0.104, 1.375, 0.116], [0.014, 1.195, 0.124], [0.044, 1.405, 0.121],
      ]), satin);
      panel('Collar' + side, bones.neck, mirror([
        [0.006, 1.552, 0.061], [0.039, 1.550, 0.046],
        [0.047, 1.512, 0.079], [0.023, 1.504, 0.095],
      ]), shirt);
      const hand = bones['hand' + side], fore = bones['foreArm' + side];
      const position = hand.getWorldPosition(new THREE.Vector3());
      const direction = position.clone().sub(fore.getWorldPosition(new THREE.Vector3())).normalize();
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.037, 0.045, 16), shirt);
      cuff.name = 'ShirtCuff' + side;
      cuff.position.copy(position).addScaledVector(direction, -0.022);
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
      link.position.copy(position).addScaledVector(direction, -0.024).add(new THREE.Vector3(0, -0.036, 0));
      group.add(link); mount.attach(link);
    }
    // A welt pocket and small pin give the dark jacket readable tailoring
    // at the normal table camera distance.
    panel('BreastPocket', bones.chest, [[0.092, 1.377, 0.111], [0.174, 1.374, 0.084],
      [0.174, 1.362, 0.084], [0.092, 1.365, 0.111]], satin);
    panel('PocketSquare', bones.chest, [[0.102, 1.377, 0.113], [0.119, 1.397, 0.109],
      [0.132, 1.380, 0.103], [0.148, 1.391, 0.098], [0.160, 1.375, 0.092]], shirt);
    const button = new THREE.Mesh(new THREE.SphereGeometry(0.008, 10, 8), gold);
    button.name = 'JacketButton'; button.scale.set(1, 1, 0.4);
    button.position.copy(bones.spine.worldToLocal(new THREE.Vector3(0.013, 1.153, 0.116)));
    bones.spine.add(button);
  }

  // Small gold bow tie riding the neck_01 BONE — an Object3D child of a
  // bone inherits its animated transform every frame for free (no per-frame
  // code needed), same trick rig.js's own procedural bow tie uses (see
  // rig.js ~L76-83), just parented to a GLB bone instead of a joint Group.
  //
  // Placement math: buildCharacter() runs before `group` is ever added to a
  // parent, and `group` itself carries an identity transform at this point
  // (table placement/rotation happens later, in floor/*.js, via
  // root.add(impl.group)) — so "world" space here IS the rig's own rest-
  // pose reference frame, and group-local +Z is "forward" (confirmed by
  // inspecting the Eyes mesh: its world-space Z sits well in front of the
  // Head bone's own Z in this rest pose). We express the collar offset in
  // that frame (small offset down + forward from neck_01's rest position,
  // wings splayed left/right) and convert into neck_01's local space via
  // its (already-updated) matrixWorld, so the result is correct regardless
  // of the neck bone's own local axis convention.
  function attachBowTie(group, neckBone) {
    if (!neckBone) return null;
    group.updateMatrixWorld(true);
    const gold = C.assets.goldMaterial();
    const coneGeo = new THREE.ConeGeometry(0.028, 0.05, 8);
    const knotGeo = new THREE.SphereGeometry(0.018, 8, 6);

    const neckWorldPos = new THREE.Vector3();
    neckBone.getWorldPosition(neckWorldPos);
    const neckWorldQuat = new THREE.Quaternion();
    neckBone.getWorldQuaternion(neckWorldQuat);
    const neckInvQuat = neckWorldQuat.clone().invert();
    const worldZAxis = new THREE.Vector3(0, 0, 1);

    const bow = new THREE.Group();
    bow.name = 'BowTie';
    for (const sx of [-1, 1]) {
      const cone = new THREE.Mesh(coneGeo, gold);
      const worldPos = neckWorldPos.clone().add(new THREE.Vector3(sx * 0.035, -0.05, 0.12));
      cone.position.copy(neckBone.worldToLocal(worldPos));
      const worldQuat = new THREE.Quaternion().setFromAxisAngle(worldZAxis, sx * Math.PI / 2);
      cone.quaternion.copy(neckInvQuat.clone().multiply(worldQuat));
      cone.castShadow = true;
      bow.add(cone);
    }
    const knot = new THREE.Mesh(knotGeo, gold);
    knot.position.copy(neckBone.worldToLocal(neckWorldPos.clone().add(new THREE.Vector3(0, -0.05, 0.125))));
    knot.castShadow = true;
    bow.add(knot);

    neckBone.add(bow);
    return bow;
  }

  function buildCharacter(opts) {
    const seed = String(opts.seed ?? '');
    let h = 9;
    for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 0x9e3779b1);
    h = Math.abs(h >>> 0);
    const group = THREE.SkeletonUtils.clone(state.template);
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
    const bowTie = attachBowTie(group, bones.neck);
    // Eyes that turn, lids that close and a jaw that opens (face.js). Built
    // while the clone is still in its bind pose at the origin.
    const face = C.face.install(group, bones);
    group.scale.setScalar(0.96 + ((h >>> 9) % 9) * 0.01);   // 0.96–1.04
    return { group, bones, mixer: new THREE.AnimationMixer(group), hash: h, bowTie, face,
      observer: opts.observer, railHeight: opts.railHeight, blackjack: opts.blackjack };
  }

  // charImpl: same method contract as rig.js's rig object.
  function makeImpl(app, built) {
    const { group, bones, mixer } = built;
    const tokens = { arms: 0, head: 0, body: 0, mouth: 0 };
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
        gripOffset: new THREE.Vector3(),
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
      fingers[side].push({ bone, digit, joint, poses, rest, current: rest.clone() });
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

    // Rotate `bone` so that `restDir` (local) points at world direction `dirW`.
    function aimBone(bone, restDir, restQ, dirW, weight) {
      bone.parent.getWorldQuaternion(_q1);
      _v1.copy(dirW).applyQuaternion(_q2.copy(_q1).invert());   // desired dir, parent-local
      _q2.setFromUnitVectors(_v4.copy(restDir).applyQuaternion(restQ), _v1.normalize()).multiply(restQ);
      if (weight >= 1) bone.quaternion.copy(_q2);
      else bone.quaternion.slerp(_q2, weight);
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
      const freeArm = side !== carrySide && rail?.railElbow(side === 'L' ? 1 : -1);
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
      _v2.set(side === 'L' ? outward : -outward, -1, -back - (0.35 - 0.21 * working) * blend).applyQuaternion(_q1);
      const r = C.ik.solveTwoBone({
        shoulder: s, target: [targetW.x, targetW.y, targetW.z],
        upperLen: ch.upperLen, foreLen: ch.foreLen, pole: [_v2.x, _v2.y, _v2.z],
        minElbowY: posture ? activePath.minElbowY + Math.max(ch.clearance, 0.026 * working) : undefined,
      });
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
      if (ch.rake) targetWorldQ.slerp(ch.rake.rotation, ch.rake.weight);
      targetWorldQ.multiply(ch.handBindBasisInvQ).multiply(ch.handBindWorldQ);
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

    function applyPalmIK(side, contact, weight) {
      const ch = armChains[side];
      const wristTarget = contact.clone();
      // Invert the grip transform instead of placing the wrist at the
      // card. Re-solving also updates the forearm-dependent hand yaw.
      const passes = ch.gripOffset.lengthSq() ? 6 : 3;
      for (let i = 0; i < passes; i++) {
        applyArmIK(side, clampToReach(side, wristTarget, 0.985), weight);
        applyHandOrient(side, weight);
        const delta = contact.clone().sub(handContactWorld(side));
        if (delta.lengthSq() < 1e-8) break;
        // Long fingertip offsets can oscillate about a tucked wrist.
        // Damp corrections after the first estimate to converge cleanly.
        const next = ch.hand.getWorldPosition(_v1).add(delta);
        wristTarget.lerp(next, i && passes > 3 ? 0.67 : 1);
      }
    }

    // Solve after the locomotion layer. The true grip on the skinned
    // hand lies 102 mm along the fingers and 36 mm below the wrist in
    // bind space, with the index end of the shaft 0.31 forward per unit.
    let raking = false;
    function gripRake(side, contact, axis, roll, pressure, bend) {
      if (!contact) return; // the next mixer tick restores the neutral pose
      raking = true;
      if (bend) {
        const free = side === 'R' ? 'L' : 'R';
        const brace = handContactWorld(free);
        applyLean({ fwd: 0.43 * bend, yaw: 0, side: (side === 'L' ? 0.32 : -0.32) * bend });
        bones.neck.rotation.x += 0.26 * bend;
        applyPalmIK(free, brace, 1);
      }
      const ch = armChains[side];
      const frame = C.rig.rakeFrame(side, axis, roll, 0.31);
      _m1.makeBasis(frame.fingers, frame.palm, _v2.crossVectors(frame.fingers, frame.palm));
      ch.rake = { rotation: new THREE.Quaternion().setFromRotationMatrix(_m1), weight: Math.max(bend, pressure) };
      ch.gripOffset.copy(ch.pinch.rake).multiplyScalar(pressure);
      applyPalmIK(side, contact, 1);
      ch.rake = null;
      for (const { bone, poses } of fingers[side]) {
        bone.quaternion.copy(poses.open).slerp(poses.rake, pressure);
      }
      return handContactWorld(side);
    }

    function applyNeutralArms() {
      // The formal clip swings the fingertips as low as 0.61 m. Only
      // use its arm motion in open space, never beside a padded rail.
      const swingWeight = rail ? 0 : walkWeight;
      if (!idleAction || mocapArmsToken !== null || (swingWeight === 1 && !carrySide)) return;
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
        const moving = swingWeight > 0 && carrySide !== side ? [ch.upper, ch.fore, ch.hand].map(b => [b, b.quaternion.clone()]) : null;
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
        if (moving) for (const [b, q] of moving) b.quaternion.slerp(q, swingWeight);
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
    function clampToReach(side, posV, fraction = REACH_FRACTION) {
      const ch = armChains[side];
      if (!ch) return posV;
      ch.upper.getWorldPosition(_v3);
      const maxD = (ch.upperLen + ch.foreLen) * fraction;
      return posV.fromArray(C.ik.clampTableReach(_v3.toArray(), posV.toArray(), maxD));
    }

    // A follow-through may reuse an earlier ref on this dealer.
    const lastRefs = {};
    const warnedMissingRefs = new Set();

    const RAMP = 120;
    let activePath = null;   // { token, gen, path, hands, on, dur, holdAtEnd, t0, holding,
                              //   resolved, released, resolveOnce, finish } | null
    let appliedPathLean = { yaw: 0, fwd: 0, side: 0 };

    function playPath(name, { refs: callRefs = {}, ms, on = {}, onProgress } = {}) {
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
          at: w.at, radius: w.radius,
          ease: path.wheel && !w.ease ? C.ik.smooth : C.tween.easings[w.ease || 'inOutCubic'],
          arc: w.arc || 0, event: w.event || null, fired: false,
          rest: !!w.rest,
          pos: resolveWaypointPos(w, refs, side, _q1),
        })),
      })).filter((h) => h.chain);
      if (!hands.length) return Promise.resolve();
      const release = acquireDrive();   // keep driveFrame ticking even without setIdle()
      // Keep extended hands on the target while the next action starts.
      const holdAtEnd = !path.cycle && !Object.values(path.hands).every((wps) => wps[wps.length - 1].rest);
      return new Promise((resolve) => {
        // Release the outgoing drive after acquiring its replacement so
        // a chained gesture neither leaks nor loses the frame hook.
        if (activePath) activePath.finish();
        const entry = {
          token, gen, name, path, hands, on, dur, onProgress, holdAtEnd, t0: performance.now(),
          table: C.handPaths.tableReach(path),
          minElbowY: group.getWorldPosition(_v1).y + 0.961,
          pitchVelocity: callRefs.pitchVelocity,
          sortCount: callRefs.sortCount,
          stance: path.wager && C.rig.wagerStance(group, refs.shoe, hands[0].side, bones),
          leanKeys: makeLeanKeys(hands, path),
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
            if (activePath === entry) activePath = null;
            if (!entry.released) { entry.released = true; release(); }
          },
        };
        activePath = entry;
      });
    }

    // The trunk carries more inertia than the fingers. Build a separate
    // smooth curve between contact poses, ignoring the little hand arcs
    // that would otherwise pitch the entire torso back and forth.
    function makeLeanKeys(hands, path) {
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
        if (path === C.handPaths.PATHS.returnToRack && (at < 0.41 || (at > 0.55 && at < 1))) continue;
        if (path === C.handPaths.PATHS.takeFromRack && at < 0.28) continue;
        if (at === 1 && hands.every(h => h.wps[h.wps.length - 1].rest)) {
          keys.push({ at, yaw: 0, fwd: 0, side: 0 });
          break;
        }
        const local = new THREE.Vector3();
        for (const h of hands) {
          const i = h.wps.findIndex(wp => wp.at >= at);
          const wp = h.wps[i], prev = h.wps[i - 1];
          const start = prev?.at || 0;
          local.add(_v1.copy(prev?.pos || h.start).lerp(wp.pos, (at - start) / (wp.at - start)));
        }
        group.worldToLocal(local.divideScalar(hands.length));
        if (path.posture || path.feltLean) {
          keys.push({ at, ...(path.posture || path.feltLean)(local, hands[0].side) });
          continue;
        }
        // A marker has to reach the exact cell. Hinge at the waist and
        // rotate the left shoulder forward as the target gets farther.
        if (path.markerReach) {
          const reach = path.markerReach(local.z);
          keys.push({ at, yaw: -0.44 * reach, fwd: 0.24 + 0.84 * reach, side: -0.09 * reach });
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

    function leanAt(keys, t) {
      const i = Math.max(1, keys.findIndex(k => k.at >= t));
      const a = keys[i - 1], b = keys[i];
      const u = C.ik.smooth((t - a.at) / (b.at - a.at));
      const lerp = k => (a[k] || 0) * (1 - u) + (b[k] || 0) * u;
      return { yaw: lerp('yaw'), fwd: lerp('fwd'), side: lerp('side'), shift: lerp('shift'), forward: lerp('forward') };
    }

    // Distribute a reach between lower back, thorax and collarbones.
    // Move the shoulders before the IK pass so palm contact remains exact.
    const thighs = ['thigh_l', 'thigh_r'].map(name => group.getObjectByName(name)).filter(Boolean);
    function applyLean({ yaw, fwd, side, shift = 0, forward = 0 }) {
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

    let recovery = null;
    function beginRecovery() {
      if (!idleHook || !activePath || walking) return;
      const arms = activePath.hands.flatMap(({ chain }) => [chain.upper, chain.fore, chain.hand]);
      recovery = { t0: performance.now(), lean: appliedPathLean,
        arms: arms.map(bone => ({ bone, from: bone.quaternion.clone() })) };
    }

    function applyArmPath(dt) {
      const ap = activePath;
      if (ap && (tokens.arms !== ap.token || app.roomGen !== ap.gen)) ap.finish();
      if (!activePath) {
        applyFingerCurl(dt);
        appliedPathLean = { yaw: 0, fwd: 0, side: 0 };
        if (!recovery) return;
        const t = C.ik.smooth((performance.now() - recovery.t0) / 285);
        for (const key of Object.keys(recovery.lean)) appliedPathLean[key] = recovery.lean[key] * (1 - t);
        applyLean(appliedPathLean);
        for (const { bone, from } of recovery.arms) bone.quaternion.slerp(from, 1 - t);
        if (t >= 1) recovery = null;
        return;
      }
      recovery = null;
      const now = performance.now();
      const t = Math.min(1, (now - ap.t0) / ap.dur);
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
        const smoothPath = ap.path.blackjack || ap.name === 'blackjackRest' || ap.table;
        const e = smoothPath || ap.path.deal || ap.path.markerReach || ap.path.feltLean ? C.ik.smooth(st) : cur.ease(st);
        const pos = _v1.copy(prevPos).lerp(cur.pos, e);
        if (cur.radius) C.handPaths.wheelArc(pos, prevPos, cur.pos, e, cur.radius);
        const lift = 4 * st * (1 - st);
        pos.y += cur.arc * (smoothPath ? lift * lift : lift);
        if (ap.path.deal && h.side === 'L') pos.y -= C.handPaths.drawDrop(t);
        if (ap.pitchVelocity && h.side === 'R') pos.addScaledVector(ap.pitchVelocity, C.handPaths.flick(t, ap.path.blackjack));
        if (!h._pathPos) h._pathPos = new THREE.Vector3();
        h._pathPos.copy(pos);
        h.pressure = C.ik.gripWeight(h.wps, t, ap.dur, h.grip);
        h.resting = t === 1 && cur.rest && !(h.grip === 'marker' && h.pressure);
      }
      const freeTarget = ap.freeArm && handContactWorld(ap.freeArm.side);
      appliedPathLean = leanAt(ap.leanKeys, t);
      applyLean(appliedPathLean);
      if (ap.stance) ap.stance.step(t);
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
        const shift = 0.034 * C.ik.smooth((appliedPathLean.fwd - 0.50) / 0.52);
        const shoulder = bones.shoulderL;
        _v1.set(0, 0, shift).applyQuaternion(group.getWorldQuaternion(_q1))
          .applyQuaternion(shoulder.parent.getWorldQuaternion(_q2).invert());
        shoulder.position.add(_v1);
      }
      // pass 2: IK solve + events against the leaned torso
      const proximity = ap.hands.length === 2 && ap.path.grip === 'card'
        ? C.ik.smooth((0.29 - ap.hands[0]._pathPos.distanceTo(ap.hands[1]._pathPos)) / 0.15) : 0;
      for (const h of ap.hands) {
        // Raise the wrist as the fingertips curl around a small object.
        // Keep the object contact itself on the authored trajectory.
        const offset = h.chain.pinch[ap.name === 'pushPayout' ? 'push' : h.grip];
        if (ap.path.rackPose) h.chain.rackPose = ap.path.rackPose(h.side, t);
        if (ap.wheelPose && h.side === 'L') h.chain.wheelPitch = 0.47 * ap.wheelPose.drive;
        if (ap.path.deal || ap.path.discard) {
          const pose = ap.path.discard ? C.handPaths.discardPose : C.handPaths.cardPose;
          const deal = h.chain.deal = pose(h.side, t, ap.path.blackjack);
          if (ap.path.blackjack && h.side === 'R') {
            // Keep the cuff above the rack as the palm turns down.
            deal.pitch = 0.19 * C.ik.smooth((t - 0.70) / 0.13);
          }
          h.chain.gripOffset.copy(h.chain.pinch.press).multiplyScalar(deal.press)
            .lerp(h.chain.pinch.pinch, deal.pinch);
          // The fingertip sweeps an arc as the two distal joints close.
          // Raise the wrist by the sag of that arc to keep the pad on top.
          h.chain.gripOffset.addScaledVector(h.chain.pinch.curl, 4 * deal.press * deal.pinch * (1 - deal.pinch));
        } else if (ap.path.packet) {
          const pose = C.handPaths.packetPose(h.side, t, h.pressure, ap.path === C.handPaths.PATHS.rifflePacket);
          h.chain.deal = pose;
          h.chain.gripOffset.copy(h.chain.pinch.pinch).multiplyScalar(pose.pinch);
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
            weight: Math.max(edge, 0.52 * h.pressure), pitch: 0.52 + 0.36 * edge,
            yaw: h.side === 'L' ? 0.35 : -0.35, press: h.pressure, pinch: 0, roll: 0,
          };
        }
        h.chain.twinned = proximity;
        if (ap.path.anchor === 'palm') applyPalmIK(h.side, h._pathPos, w);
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
        } else if (ap.path.feltLean) {
          const brace = C.ik.smooth((appliedPathLean.fwd - 0.46) / 0.38);
          const across = ap.freeArm.side === 'L' ? 0.36 : -0.36;
          freeTarget.lerp(group.localToWorld(_v1.set(across, 0.97, 0.46)), brace);
        }
        // Ease out of an actual handoff even when the new target is
        // the bracing position on the felt.
        const { side, from } = ap.freeArm;
        applyPalmIK(side, from.clone().lerp(freeTarget, C.ik.smooth((now - ap.t0) / 310)), 1);
      }
      applyFingerCurl(dt, t);
      // Solve both hands before notifying listeners. A skipped frame can
      // cross multiple events, including a two-hand transfer.
      for (const h of ap.hands) {
        for (const wp of h.wps) {
          if (wp.event && !wp.fired && wp.at <= t) {
            wp.fired = true;
            h.chain.hand.getWorldPosition(_v2);
            ap.on[wp.event]?.(_v2.clone(), { side: h.side, contactWorld: handContactWorld(h.side) });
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
    const layers = [bones.hips, ...thighs, bones.spine, bones.chest, bones.neck, bones.head,
      bones.shoulderL, bones.shoulderR].map(bone => ({
      bone, rotation: bone.quaternion.clone(), position: bone.position.clone(),
    }));
    // ---- life layer (logic/humanize.js, engine/face.js) ----
    // Breathing, balance, attention and speech run on every dealer whether
    // or not a script is driving it. All of it is added on top of the mocap
    // pose each frame. The part that moves the trunk is applied BEFORE the
    // arm solve, so hands planted on the layout stay planted while the body
    // moves over them.
    const H = C.humanize;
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

    function driveFrame(dt, force = false) {
      const idle = !force && !tempDriveRefs && !recovery && !raking;
      raking = false;
      lodAcc += dt;
      if (idle && !C.rig.isVisible(group)) return;
      const distance = app.camera ? group.getWorldPosition(_v1).distanceTo(app.camera.position) : 0;
      const far = distance > 10;
      if (far !== wasFar) {
        wasFar = far;
        group.traverse((o) => { if (o.isMesh || o.isSkinnedMesh) o.castShadow = !far && !o.userData.noShadow; });
      }
      if (idle && distance > 4.5) {
        const rate = far ? (app.IS_MOBILE ? 8 : 10) : (app.IS_MOBILE ? 15 : 20);
        const slot = mixer.time * rate + idlePhase;
        if (Math.floor(slot + lodAcc * rate) === Math.floor(slot)) return;
      }
      dt = lodAcc;
      lodAcc = 0;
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
      applyLife(dt);
      applyNeutralArms();
      applyArmPath(dt);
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
      recovery = null;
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
          const turnIn = entering ? 1 : C.ik.smooth(t / 0.19);
          const turnOut = C.ik.smooth((1 - t) / 0.20);
          group.position.lerpVectors(start, destination, d / distance);
          if (rail) group.position.z -= rail.back * turnIn * turnOut;
          group.quaternion.slerpQuaternions(facing, forward, turnIn * turnOut);
          action.time = (d / (WALK_SPEED * group.scale.x)) % clip.duration;
          walkPhase = action.time / clip.duration;
          walkWeight = C.ik.smooth(Math.min(t, 1 - t) / 0.17);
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
      action.clampWhenFinished = false;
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
