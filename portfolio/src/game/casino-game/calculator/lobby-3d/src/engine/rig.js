(() => {
  const C = (globalThis.CASINO ??= {});

  // Humanoid rig: jointed procedural figure + a generic pose-clip player.
  // Clip DATA lives in src/logic/gestures.js (pure, node-tested); this file
  // owns the THREE side: building the body and animating joint quaternions.
  // All hooks carry the roomGen guard + .cancel (same idiom as dealCardTo).

  const SKINS = ['#e8c39e', '#d9a877', '#c98f63', '#a06a44', '#f0d0b0'];
  const HAIRS = ['#161616', '#2e1d10', '#4a3520', '#3a3a3f', '#241a12'];
  const VESTS = ['#1a1a1a', '#2a1018', '#10222e', '#1c2416', '#221c30'];
  const HAIR_STYLES = ['cap', 'side', 'long', 'bun'];

  const hashSeed = (s) => {
    let h = 9;
    for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 0x9e3779b1);
    return Math.abs(h >>> 0);
  };

  // The floor can hide an entire table without detaching its rig. Idle
  // hooks still run in that case, including under the procedural fallback.
  function isVisible(group) {
    for (let node = group; node; node = node.parent) if (!node.visible) return false;
    return true;
  }

  // Beside a rail, +Z is toward the cloth in the dealer root's frame.
  // Take a shallow step back before turning, keeping short moves more
  // square to the table. Both skeletons use the same lane and arm rhythm.
  function railStride(start, destination, grip) {
    const dx = destination.x - start.x;
    const turn = C.ik.smooth((Math.abs(dx) - 0.16) / 0.62);
    const yaw = Math.sign(dx) * Math.PI / 2 * turn;
    return {
      yaw,
      // Give the trailing arm room on the outward carry. On the
      // return stroke the blade has to stay within reach of the felt.
      back: grip === 'rake' ? Math.min(dx > 0 ? 0.31 : 0.105, Math.abs(dx) * 0.20)
        : Math.min(0.20, Math.abs(dx) * 0.21),
      railElbow: sign => grip === 'rake' && sign * yaw < 0,
      tuck(wrist, sign, weight, phase) {
        // Keep the elbows bent and swing the forearms opposite the feet.
        const swing = -sign * Math.cos(phase * Math.PI * 2);
        const tucked = this.railElbow(sign);
        wrist.x += (sign * (tucked ? 0.22 : 0.15) - wrist.x) * weight;
        wrist.y += (0.046 + 0.011 * swing) * weight;
        const forward = tucked ? 0.196 + 0.025 * swing : 0.215 + 0.045 * swing;
        wrist.z += (forward - wrist.z) * weight;
        // The free arm follows the chest, not the feet. Otherwise the
        // forward arm crosses the hand holding the rake on the way out.
        if (tucked) {
          wrist.applyAxisAngle(new THREE.Vector3(0, 1, 0), -yaw * 0.9 * weight);
        }
      },
    };
  }

  // A blackjack dealer steps along the straight edge and back in the
  // same stroke as the pickup. The outside foot leads, then the other
  // follows. Save just these temporary changes over each animation frame.
  function wagerStance(group, pickup, side, joints, edge) {
    const skinned = !!joints.hips;
    const spot = group.worldToLocal(new THREE.Vector3(...pickup)).multiply(group.scale);
    const dx = Math.sign(spot.x) * Math.max(0, Math.abs(spot.x) - 0.27) * 0.84;
    // Step up to the table, or back round the corner of the notch.
    const post = group.parent, foot = post && group.position.x + dx + post.position.x;
    const dz = edge ? Math.max(-0.30, Math.min(0.02,
      C.layouts.edgeAt(edge, foot, 0.8) - 0.125 - group.position.z - post.position.z)) : 0.155;
    const legs = ['L', 'R'].map(key => ({
      leads: key === side,
      joint: skinned ? group.getObjectByName('thigh_' + key.toLowerCase()) : joints['hip' + key],
    }));
    const hand = joints[(skinned ? 'hand' : 'wrist') + side];
    const shoulder = joints['shoulder' + side];
    // Keep the skinned sleeve continuous on the longest reach. Sliding
    // the wrist bone out of the jacket exposes skin behind the cuff.
    const sleeve = skinned ? joints['upperArm' + side] : shoulder;
    // The procedural jacket is rigid. Carry the collar and the seam
    // with the shoulder so the sleeve cannot detach on a long reach.
    const jacket = skinned ? [] : joints.spine.children.flatMap(child =>
      child.isMesh ? [child.position, child.scale] : [child.position]);
    const cuffs = skinned ? [] : [...shoulder.children, ...joints['elbow' + side].children]
      .filter(child => child.isMesh).map(child => child.scale);
    const state = [group.position, ...legs.map(leg => leg.joint.quaternion), joints.spine.position, sleeve.scale, hand.scale];
    if (skinned) state.push(joints.chest.position, shoulder.position);
    else state.push(...jacket, ...cuffs);
    const rest = state.map(value => value.clone());
    let moved = false;
    const q = new THREE.Quaternion(), axis = new THREE.Vector3(-dz, 0, dx).normalize();
    const range = Math.hypot(dx, dz);
    const shift = (joint, delta, amount) => {
      const local = delta.clone().applyQuaternion(joint.parent.getWorldQuaternion(q).invert());
      joint.position.addScaledVector(local, amount / joint.parent.getWorldScale(new THREE.Vector3()).x);
    };
    return {
      reset() {
        if (moved) state.forEach((value, i) => value.copy(rest[i]));
        moved = false;
      },
      step(t) {
        state.forEach((value, i) => rest[i].copy(value));
        moved = true;
        const ramp = (a, b) => C.ik.smooth((t - a) / (b - a));
        const weight = ramp(0, 0.35) - ramp(0.49, 0.79);
        group.position.x += dx * weight;
        group.position.z += dz * weight;
        for (const { joint, leads } of legs) {
          const foot = leads ? ramp(0, 0.24) - ramp(0.59, 0.79) : ramp(0.11, 0.35) - ramp(0.49, 0.69);
          const local = axis.clone().applyQuaternion(group.getWorldQuaternion(q))
            .applyQuaternion(joint.parent.getWorldQuaternion(q).invert());
          joint.quaternion.premultiply(q.setFromAxisAngle(local, range * (foot - weight) / 0.85));
        }
      },
      // Measure the residual after the lean and two-bone solve. Share
      // the last part of the reach over the back, clavicle and sleeve,
      // keeping the feet behind the rail and the hand its normal size.
      extend(target, actual) {
        const delta = target.clone().sub(actual);
        delta.y = 0;
        const gap = delta.length();
        if (gap < 0.002) return false;
        const distance = Math.min(0.42, gap * (skinned ? 1.06 : 1.19));
        delta.normalize();
        shift(joints.spine, delta, distance * (skinned ? 0.14 : 0.18));
        if (skinned) shift(joints.chest, delta, distance * 0.18);
        else for (const vector of jacket) vector.y *= 1 + distance * 0.32 / 0.46;
        shift(shoulder, delta, distance * (skinned ? 0.23 : 0.08));
        const scale = 1 + distance * 0.45 / 0.56;
        sleeve.scale.multiplyScalar(scale);
        hand.scale.multiplyScalar(1 / scale);
        for (const cuff of cuffs) { cuff.x /= scale; cuff.z /= scale; }
        return true;
      },
    };
  }

  // The handle runs across the fingers, diagonally toward the thumb.
  // Roll about the shaft as the blade swings out over the layout.
  function rakeFrame(side, axis, roll, skew) {
    const palm = new THREE.Vector3(0, -1, 0);
    palm.addScaledVector(axis, axis.y).normalize().applyAxisAngle(axis, roll);
    const fingers = palm.clone().cross(axis).multiplyScalar(side === 'R' ? 1 : -1)
      .addScaledVector(axis, skew).normalize();
    return { fingers, palm };
  }

  const ellipsoid = (name, parent, material, position, size, segments = 20) => {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, segments, 14), material);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = name;
    mesh.position.set(...position); mesh.scale.set(...size);
    parent.add(mesh);
    return mesh;
  };

  function makePalm(wrist, side, skinMat) {
    const sign = side === 'L' ? 1 : -1;
    const digits = [];
    ellipsoid('Palm' + side, wrist, skinMat, [0, 0, 0.037], [0.038, 0.018, 0.052]);
    for (const [index, length] of [0.060, 0.070, 0.064, 0.048].entries()) {
      const base = new THREE.Group(); base.name = 'Finger' + index + side;
      base.position.set(sign * (index - 1.5) * 0.018, -0.001, 0.073);
      wrist.add(base);
      const middle = new THREE.Group(), tip = new THREE.Group();
      base.add(middle); middle.add(tip);
      middle.position.z = length * 0.45; tip.position.z = length * 0.30;
      ellipsoid('FingerProximal', base, skinMat, [0, 0, length * 0.22], [0.008, 0.009, length * 0.31], 10);
      ellipsoid('FingerMiddle', middle, skinMat, [0, 0, length * 0.14], [0.0076, 0.008, length * 0.23], 10);
      ellipsoid('FingerTip', tip, skinMat, [0, 0, length * 0.10], [0.007, 0.007, length * 0.19], 10);
      digits.push([base, middle, tip]);
    }
    const thumb = new THREE.Group(); thumb.name = 'Thumb' + side;
    thumb.position.set(-sign * 0.035, -0.006, 0.029);
    const thumbTip = new THREE.Group(); thumbTip.position.z = 0.028;
    wrist.add(thumb); thumb.add(thumbTip);
    ellipsoid('ThumbBase', thumb, skinMat, [0, 0, 0.014], [0.014, 0.013, 0.027], 12);
    ellipsoid('ThumbTip', thumbTip, skinMat, [0, 0, 0.014], [0.010, 0.010, 0.019], 12);
    digits.push([thumb, thumbTip]);
    return digits;
  }

  // A first-person hand gives a distant wager a short push toward the
  // dealer. Fade out the sleeve past the rail, even in an overhead view.
  function makePlayerHand() {
    const hand = new THREE.Group();
    hand.name = 'player-hand';
    const digits = makePalm(hand, 'R', new THREE.MeshStandardMaterial({ color: SKINS[1], roughness: 0.72 }));
    const sleeve = new THREE.CylinderGeometry(0.052, 0.028, 0.34, 16, 10, true);
    const points = sleeve.attributes.position, colors = [];
    for (let i = 0; i < points.count; i++) {
      colors.push(1, 1, 1, 1 - C.ik.smooth((points.getY(i) + 0.077) / 0.24));
    }
    sleeve.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
    const jacket = new THREE.Mesh(sleeve, new THREE.MeshStandardMaterial({
      color: '#243646', vertexColors: true, transparent: true, roughness: 0.89,
    }));
    jacket.rotation.x = -1.34; jacket.position.set(0, 0.039, -0.166);
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.029, 0.028, 0.023, 16),
      new THREE.MeshStandardMaterial({ color: '#eadcc3', roughness: 0.63 }));
    cuff.rotation.x = jacket.rotation.x; cuff.position.set(0, 0.002, -0.008);
    hand.add(jacket, cuff);
    const materials = [hand.getObjectByName('PalmR').material, jacket.material, cuff.material];
    materials.forEach(mat => { mat.transparent = true; });
    hand.userData.press = (strength, opacity) => {
      materials.forEach(mat => { mat.opacity = opacity; });
      digits.forEach((chain, finger) => chain.forEach((joint, index) => {
        const start = C.ik.grips.relaxed[finger][index];
        joint.rotation.x = start + (C.ik.grips.press[finger][index] - start) * strength;
        if (finger === 4 && !index) {
          joint.rotation.x += 0.56;
          joint.rotation.y = 0.54 - 0.16 * strength;
        }
      }));
    };
    return hand;
  }

  function makeHumanRig({ suit = '#1a1a1a', shirt = '#f2f0e8', seed = '', railHeight, blackjack, station } = {}) {
    const h = hashSeed(seed || Math.floor(performance.now()));
    // >>> keeps the shifted index unsigned — a signed >> on a hash above 2^31
    // went negative, so HAIRS[-4]/VESTS[-4] were undefined and THREE fell
    // back to white hair/vests for half of all seeds.
    const skin = SKINS[h % SKINS.length];
    const hairC = HAIRS[(h >>> 3) % HAIRS.length];
    const vestC = seed ? VESTS[(h >>> 6) % VESTS.length] : suit;
    const hairStyle = HAIR_STYLES[(h >>> 9) % HAIR_STYLES.length];

    const suitMat = new THREE.MeshStandardMaterial({ color: suit, roughness: 0.6, metalness: 0.05 });
    const vestMat = new THREE.MeshStandardMaterial({ color: vestC, roughness: 0.55, metalness: 0.08 });
    const hairMat = new THREE.MeshStandardMaterial({ color: hairC, roughness: 0.65, metalness: 0 });
    const shirtMat = new THREE.MeshStandardMaterial({ color: shirt, roughness: 0.5, metalness: 0 });
    const skinMat = new THREE.MeshStandardMaterial({ color: skin, roughness: 0.6, metalness: 0 });
    const darkMat = new THREE.MeshStandardMaterial({ color: '#22160e', roughness: 0.5, metalness: 0 });

    const group = new THREE.Group();
    const joints = {};
    const jointAt = (name, parent, x, y, z) => {
      const j = new THREE.Group();
      j.position.set(x, y, z);
      parent.add(j);
      joints[name] = j;
      return j;
    };
    const shadow = (m) => { m.castShadow = true; m.receiveShadow = true; return m; };

    const surface = (name, parent, rings, material) => {
      const positions = [], indices = [], sides = 24;
      rings.forEach(([y, width, depth], row) => {
        for (let i = 0; i <= sides; i++) {
          const angle = i / sides * Math.PI * 2;
          positions.push(Math.cos(angle) * width, y, Math.sin(angle) * depth);
          if (row && i < sides) {
            const n = row * (sides + 1) + i;
            indices.push(n, n + 1, n - sides - 1, n + 1, n - sides, n - sides - 1);
          }
        }
      });
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      if (rings[1][0] < rings[0][0]) {
        for (let i = 0; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
      }
      geometry.setIndex(indices); geometry.computeVertexNormals();
      const mesh = shadow(new THREE.Mesh(geometry, material)); mesh.name = name;
      parent.add(mesh);
      return mesh;
    };
    const panel = (name, parent, points, material) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3));
      const indices = [];
      for (let i = 1; i < points.length - 1; i++) indices.push(0, i, i + 1);
      geometry.setIndex(indices); geometry.computeVertexNormals();
      const mesh = shadow(new THREE.Mesh(geometry, material)); mesh.name = name; parent.add(mesh);
      return mesh;
    };
    const satinMat = new THREE.MeshStandardMaterial({ color: '#111722', roughness: 0.35, metalness: 0.12, side: THREE.DoubleSide });
    shirtMat.side = THREE.DoubleSide;
    const gold = C.assets.goldMaterial();

    // The fallback uses the same proportions and anatomical side convention
    // as the imported skeleton: +X is the dealer's left, +Z faces the table.
    const HIP_Y = 0.88, THIGH = 0.44, SHIN = 0.42;
    for (const [side, sign] of [['L', 1], ['R', -1]]) {
      const hip = jointAt('hip' + side, group, sign * 0.085, HIP_Y, 0);
      surface('TrouserThigh' + side, hip, [[0, 0.077, 0.078], [-0.12, 0.070, 0.072],
        [-THIGH, 0.047, 0.052]], suitMat);
      const knee = jointAt('knee' + side, hip, 0, -THIGH, 0);
      surface('TrouserShin' + side, knee, [[0, 0.048, 0.053], [-0.24, 0.045, 0.048],
        [-SHIN + 0.035, 0.043, 0.047]], suitMat);
      const ankle = jointAt('ankle' + side, knee, 0, -SHIN, 0);
      ellipsoid('OxfordShoe' + side, ankle, darkMat, [0, 0.018, 0.042], [0.052, 0.038, 0.117]);
    }

    const spine = jointAt('spine', group, 0, HIP_Y, 0);
    surface('TailoredJacket', spine, [[-0.035, 0.154, 0.097], [0.055, 0.162, 0.106],
      [0.19, 0.147, 0.102], [0.35, 0.184, 0.118], [0.46, 0.196, 0.109],
      [0.52, 0.112, 0.081], [0.54, 0.056, 0.058]], vestMat);
    panel('ShirtFront', spine, [[-0.051, 0.535, 0.072], [0.051, 0.535, 0.072],
      [0.017, 0.205, 0.113], [-0.017, 0.205, 0.113]], shirtMat);
    for (const [side, sign] of [['L', 1], ['R', -1]]) {
      const mirror = points => points.map(([x, y, z]) => [sign * x, y, z]);
      panel('Lapel' + side, spine, mirror([[0.050, 0.54, 0.077], [0.128, 0.475, 0.097],
        [0.09, 0.40, 0.121], [0.11, 0.38, 0.122], [0.014, 0.19, 0.118], [0.035, 0.40, 0.125]]), satinMat);
      panel('Collar' + side, spine, mirror([[0.003, 0.567, 0.052], [0.043, 0.565, 0.044],
        [0.068, 0.526, 0.080], [0.026, 0.492, 0.098]]), shirtMat);
      ellipsoid('BowTie' + side, spine, satinMat, [sign * 0.027, 0.531, 0.096], [0.034, 0.019, 0.013], 12);
    }
    ellipsoid('BowKnot', spine, gold, [0, 0.531, 0.100], [0.012, 0.014, 0.010], 12);
    for (const y of [0.29, 0.355, 0.42]) ellipsoid('ShirtButton', spine, darkMat, [0, y, 0.121], [0.005, 0.005, 0.003], 8);
    panel('BreastPocket', spine, [[0.094, 0.371, 0.113], [0.159, 0.367, 0.079],
      [0.159, 0.353, 0.079], [0.094, 0.357, 0.114]], satinMat);
    panel('PocketSquare', spine, [[0.099, 0.37, 0.115], [0.114, 0.394, 0.108],
      [0.131, 0.376, 0.098], [0.143, 0.388, 0.092], [0.153, 0.369, 0.084]], shirtMat);

    // An oval cranium, shaped jaw and bridge replace the old sphere face.
    const neck = jointAt('neck', spine, 0, 0.55, 0);
    const neckMesh = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.041, 0.047, 0.09, 16), skinMat));
    neckMesh.position.y = 0.032; neck.add(neckMesh);
    surface('Head', neck, [[0.052, 0.021, 0.032], [0.065, 0.052, 0.057],
      [0.09, 0.073, 0.075], [0.13, 0.086, 0.089], [0.18, 0.085, 0.084],
      [0.221, 0.074, 0.074], [0.252, 0.039, 0.042], [0.258, 0.001, 0.001]], skinMat);
    ellipsoid('NoseBridge', neck, skinMat, [0, 0.145, 0.083], [0.012, 0.030, 0.015]);
    ellipsoid('Nose', neck, skinMat, [0, 0.126, 0.095], [0.018, 0.015, 0.023]);
    const lips = new THREE.MeshStandardMaterial({ color: '#9c6354', roughness: 0.82 });
    const mouth = ellipsoid('Mouth', neck, lips, [0, 0.088, 0.075], [0.023, 0.004, 0.006], 16);
    const white = new THREE.MeshStandardMaterial({ color: '#f2ece0', roughness: 0.40 });
    const iris = new THREE.MeshStandardMaterial({ color: '#4c463a', roughness: 0.34 });
    const eyes = [];
    for (const sign of [-1, 1]) {
      ellipsoid('Ear', neck, skinMat, [sign * 0.087, 0.13, -0.001], [0.014, 0.027, 0.018], 12);
      const eye = new THREE.Group(); eye.position.set(sign * 0.033, 0.157, 0.077); neck.add(eye); eyes.push(eye);
      ellipsoid('EyeWhite', eye, white, [0, 0, 0], [0.020, 0.011, 0.009], 16);
      // The iris, pupil and catchlight slide across the white together
      // as the eye turns (see the life layer in setIdle).
      eye.userData.gaze = [
        ellipsoid('Iris', eye, iris, [0, 0, 0.008], [0.008, 0.008, 0.003], 12),
        ellipsoid('Pupil', eye, darkMat, [0, 0, 0.011], [0.004, 0.005, 0.002], 10),
        ellipsoid('EyeCatchlight', eye, white, [-0.002, 0.002, 0.013], [0.0017, 0.0017, 0.001], 8),
      ].map((part) => ({ part, x: part.position.x, y: part.position.y }));
      const brow = ellipsoid('Eyebrow', neck, hairMat, [sign * 0.034, 0.180, 0.079], [0.022, 0.0045, 0.004], 12);
      brow.rotation.z = -sign * 0.10;
    }
    const hair = shadow(new THREE.Mesh(new THREE.SphereGeometry(1, 24, 14, 0, Math.PI * 2, 0, 1.36), hairMat));
    hair.name = 'StyledHair'; hair.position.set(0, 0.159, -0.007); hair.scale.set(0.090, 0.105, 0.089);
    neck.add(hair);
    if (hairStyle === 'bun' || hairStyle === 'long') {
      ellipsoid('NeatBun', neck, hairMat, [0, 0.188, -0.090], [0.047, 0.043, 0.041]);
    } else {
      const part = ellipsoid('SidePart', neck, hairMat, [-0.019, 0.221, 0.055], [0.066, 0.028, 0.040]);
      part.rotation.z = 0.15;
    }

    // Sleeves taper into shaped palms, four separate fingers and opposed
    // thumbs. The wrist frame is +Z fingers / -Y palm normal.
    const UPPER = 0.30, FORE = 0.28;
    const digits = { L: [], R: [] };
    for (const [side, sign] of [['L', 1], ['R', -1]]) {
      const shoulder = jointAt('shoulder' + side, spine, sign * 0.185, 0.46, -0.008);
      surface('JacketSleeve' + side, shoulder, [[0, 0.060, 0.062], [-0.08, 0.056, 0.057],
        [-UPPER, 0.041, 0.043]], vestMat);
      ellipsoid('ShoulderSeam' + side, shoulder, vestMat, [0, 0, 0], [0.060, 0.044, 0.061]);
      const elbow = jointAt('elbow' + side, shoulder, 0, -UPPER, 0);
      surface('ForeSleeve' + side, elbow, [[0.015, 0.042, 0.044], [-0.14, 0.036, 0.037],
        [-FORE + 0.024, 0.028, 0.031]], vestMat);
      const wrist = jointAt('wrist' + side, elbow, 0, -FORE, 0);
      const cuff = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.030, 0.034, 16), shirtMat));
      cuff.name = 'ShirtCuff' + side; cuff.position.y = 0.013; elbow.add(cuff); cuff.position.y = -FORE + 0.012;
      digits[side] = makePalm(wrist, side, skinMat);

      group.updateMatrixWorld(true);
      const shoulderPos = shoulder.getWorldPosition(new THREE.Vector3());
      const target = new THREE.Vector3(sign * 0.22, railHeight ? railHeight + 0.21 : 1.04, 0.23);
      if (C.ik) {
        const solve = C.ik.solveTwoBone({ shoulder: shoulderPos.toArray(), target: target.toArray(),
          upperLen: UPPER, foreLen: FORE, pole: [sign * 0.45, -1, -0.1] });
        shoulder.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0),
          new THREE.Vector3(...solve.elbow).sub(shoulderPos).normalize());
        shoulder.updateWorldMatrix(true, false);
        const localDir = new THREE.Vector3(...solve.hand).sub(new THREE.Vector3(...solve.elbow))
          .applyQuaternion(shoulder.getWorldQuaternion(new THREE.Quaternion()).invert()).normalize();
        elbow.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), localDir);
      } else { shoulder.rotation.x = -0.32; elbow.rotation.x = -1.05; }
      elbow.updateWorldMatrix(true, false);
      wrist.quaternion.copy(elbow.getWorldQuaternion(new THREE.Quaternion()).invert());
    }

    // Capture the rig's own resources before props can be attached to hands.
    const bodyResources = new Set();
    group.traverse(part => {
      if (!part.isMesh) return;
      bodyResources.add(part.geometry);
      bodyResources.add(part.material);
    });
    function dispose() {
      ['arms', 'head', 'body', 'mouth'].forEach(stop);
      lookToken++;
      group.removeFromParent();
      bodyResources.forEach(resource => resource.dispose());
      bodyResources.clear();
    }

    // ---- store rest pose + group-local base positions for aim solving
    group.updateMatrixWorld(true);
    const _wv = new THREE.Vector3();
    for (const [name, j] of Object.entries(joints)) {
      j.userData.restQ = j.quaternion.clone();
      j.getWorldPosition(_wv);
      j.userData.basePos = group.worldToLocal(_wv.clone());
      if (name.startsWith('wrist')) {
        j.userData.basePalmPos = group.worldToLocal(j.localToWorld(new THREE.Vector3(0, -0.017, 0.068)));
      }
    }

    // ---- clip player ----
    const tokens = { arms: 0, head: 0, body: 0, mouth: 0 };
    const DOWN = new THREE.Vector3(0, -1, 0);
    const _v = new THREE.Vector3();
    const _e = new THREE.Euler();
    const _q = new THREE.Quaternion();
    let activePathHook = null;
    let serviceLean = 0, serviceSide = 0, serviceYaw = 0;
    function shiftHips(x, z) {
      spine.position.x = x;
      spine.position.z = z;
      for (const sign of [-1, 1]) {
        const hip = joints[sign > 0 ? 'hipL' : 'hipR'];
        hip.position.x = sign * 0.085 + x;
        hip.position.z = z;
        hip.rotation.x = z / HIP_Y;
        hip.rotation.z = -x / HIP_Y;
      }
    }
    const gripOffset = { L: new THREE.Vector3(), R: new THREE.Vector3() };
    const pinch = { ball: [0.024, -0.029, 0.021], chip: [0.021, -0.007, 0.022],
      marker: [0.021, -0.007, 0.022], rake: [0.005, -0.021, 0.022] };
    const pressOffset = new THREE.Vector3(0.027, -0.010, 0.058);
    const edgeOffset = new THREE.Vector3(0.027, -0.014, 0.029);
    let neutralLook = null;
    function clearLean() {
      if (spine.position.x || spine.position.z) shiftHips(0, 0);
      spine.rotation.x -= serviceLean;
      spine.rotation.z += serviceSide;
      spine.rotation.y -= serviceYaw;
      serviceLean = serviceSide = serviceYaw = 0;
      if (neutralLook) neck.rotation.copy(neutralLook);
      neutralLook = null;
    }
    function poseDigits(side, grip = 'relaxed', pressure = 1, ease = 1, deal, snap = 0, edge = 0, path, cut) {
      const { grips, fingerYaw } = C.ik;
      const bank = grip === 'chip' && C.ik.bankGrips[path];
      const pose = bank || (grip === 'relaxed' && blackjack ? 'atRest' : grip);
      const shape = grips[pose] || grips.open;
      const sign = side === 'L' ? 1 : -1;
      if (bank && pressure) ease = 1;
      digits[side].forEach((joints, digit) => {
        joints.forEach((joint, i) => {
          const open = (bank ? grips.chipReady : grips.open)[digit][i];
          const weight = bank ? C.ik.fingerPressure(pressure, digit, i, cut) : pressure;
          let bend = shape[digit][i];
          if (edge) bend += (grips.chipEdge[digit][i] - bend) * edge;
          // The procedural pads extend past the terminal joint. Arch
          // the longer middle finger to keep both pads on the same rim.
          if (bank && digit === 1) bend += [-0.32, 0.27, 0.17][i];
          else if (bank && !i && digit < 4) bend -= 0.09;
          let angle = open + (bend - open) * weight;
          if (snap) angle += (grips.snap[digit][i] - angle) * snap;
          if (deal) {
            const draw = open + (grips.press[digit][i] - open) * deal.press;
            const pinch = grips.pinch[digit][i] + (digit < 2 && i === 0 ? 0.18 : 0);
            angle = draw + (pinch - draw) * deal.pinch;
          }
          const thumb = digit === 4 && i === 0;
          joint.rotation.x += (angle + (thumb ? 0.56 : 0) - joint.rotation.x) * ease;
          if (thumb && bank) {
            const close = bank === 'chipPush' ? 0 : weight;
            joint.position.y = -0.006 - 0.0035 * close;
            joint.position.z = 0.029;
            joint.rotation.y += (sign * (0.49 * close - 0.43) - joint.rotation.y) * ease;
          } else if (thumb) {
            const pinching = ['rake', 'chip', 'marker', 'service', 'ball'].includes(grip);
            // The short fallback thumb has two joints. Advance its base
            // around the palm as the pads oppose one another at the edge.
            const oppose = deal?.pinch || 0;
            joint.position.set(joint.position.x, -0.006 - 0.014 * oppose, 0.029 + 0.031 * oppose);
            const target = (side === 'L' ? -1 : 1) * (0.50 - (pinching ? 0.78 * pressure : 0.69 * oppose));
            joint.rotation.y += (target - joint.rotation.y) * ease;
          } else if (!i || digit === 4) {
            const key = digit + i;
            const ready = bank ? fingerYaw.chipReady[key] : 0;
            const yaw = fingerYaw[pose]?.[key] || 0;
            joint.rotation.y += (sign * (ready + (yaw - ready) * weight) - joint.rotation.y) * ease;
          }
        });
      });
    }
    if (C.ik) for (const side of ['L', 'R']) poseDigits(side);
    const lastRefs = {};

    function handContactWorld(side = 'R') {
      const wrist = joints['wrist' + side];
      wrist.updateWorldMatrix(true, false);
      return wrist.localToWorld(new THREE.Vector3(0, -0.017, 0.068).add(gripOffset[side]));
    }

    function gripRake(side, contact, axis, roll, pressure, bend) {
      if (!contact) {
        clearLean();
        gripOffset[side].set(0, 0, 0);
        poseDigits(side);
        for (const joint of ['shoulder', 'elbow', 'wrist']) {
          const bone = joints[joint + side];
          bone.quaternion.copy(bone.userData.restQ);
        }
        return;
      }
      if (!travelCancel) {
        clearLean();
        const sign = side === 'L' ? 1 : -1;
        serviceLean = 0.37 * bend;
        serviceSide = sign * 0.29 * bend;
        spine.rotation.x += serviceLean;
        spine.rotation.z -= serviceSide;
        neutralLook = neck.rotation.clone();
        neck.rotation.x += 0.28 * bend;
        const other = side === 'R' ? 'L' : 'R';
        poseArm(other, group.localToWorld(joints['wrist' + other].userData.basePos.clone()), false);
      }
      gripOffset[side].set(0, -0.013, 0.012).multiplyScalar(pressure);
      const rake = rakeFrame(side, axis, roll, 0.08);
      rake.weight = Math.max(bend, pressure);
      poseArm(side, contact, true, 0, null, 0, rake);
      poseDigits(side, 'rake', pressure);
      return handContactWorld(side);
    }

    function poseArm(side, target, palmAnchor, proximity = 0, deal, wheelPitch = 0, rake, table = false) {
      const shoulder = joints['shoulder' + side], elbow = joints['elbow' + side], wrist = joints['wrist' + side];
      const rootQ = group.getWorldQuaternion(new THREE.Quaternion());
      const scale = shoulder.getWorldScale(new THREE.Vector3()).x;
      const flare = 0.48 - 0.31 * proximity;
      const pole = new THREE.Vector3(side === 'L' ? flare : -flare, -1, rake ? -0.62 : table ? -0.24 : -0.1);
      const minElbowY = table ? group.getWorldPosition(new THREE.Vector3()).y + 0.987 : undefined;
      pole.applyQuaternion(rake && group.parent ? group.parent.getWorldQuaternion(new THREE.Quaternion()) : rootQ);
      const wristTarget = target.clone();
      const passes = palmAnchor ? (gripOffset[side].lengthSq() ? 5 : 3) : 1;
      for (let pass = 0; pass < passes; pass++) {
        const s = shoulder.getWorldPosition(new THREE.Vector3());
        const limited = C.ik.clampTableReach(s.toArray(), wristTarget.toArray(), (UPPER + FORE) * scale * 0.97);
        const solved = C.ik.solveTwoBone({ shoulder: s.toArray(), target: limited,
          upperLen: UPPER * scale, foreLen: FORE * scale, pole: pole.toArray(), minElbowY });
        const aim = (joint, from, to) => {
          const dir = new THREE.Vector3(...to).sub(from).normalize();
          dir.applyQuaternion(joint.parent.getWorldQuaternion(new THREE.Quaternion()).invert());
          joint.quaternion.setFromUnitVectors(DOWN, dir);
          joint.updateWorldMatrix(true, true);
        };
        aim(shoulder, s, solved.elbow);
        aim(elbow, elbow.getWorldPosition(new THREE.Vector3()), solved.hand);
        const forward = wrist.getWorldPosition(new THREE.Vector3()).sub(elbow.getWorldPosition(new THREE.Vector3()));
        forward.y = 0;
        if (forward.lengthSq() < 1e-6) forward.set(0, 0, 1).applyQuaternion(rootQ);
        forward.normalize();
        if (wheelPitch) {
          forward.multiplyScalar(Math.cos(wheelPitch));
          forward.y = -Math.sin(wheelPitch);
        }
        if (deal) {
          const yaw = deal.yaw || 0;
          const ahead = new THREE.Vector3(Math.sin(yaw) * Math.cos(deal.pitch), -Math.sin(deal.pitch),
            Math.cos(yaw) * Math.cos(deal.pitch)).applyQuaternion(rootQ);
          forward.lerp(ahead, deal.weight).normalize();
        } else if (proximity) {
          const ahead = new THREE.Vector3(side === 'L' ? 0.07 : -0.07, 0, 1).applyQuaternion(rootQ);
          forward.lerp(ahead, proximity).normalize();
        }
        const up = new THREE.Vector3(0, 1, 0), right = up.clone().cross(forward).normalize();
        if (deal) {
          right.applyAxisAngle(forward, deal.roll);
          up.crossVectors(forward, right);
        }
        const handQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, forward));
        if (rake) {
          up.copy(rake.palm).negate();
          const basis = new THREE.Matrix4().makeBasis(right.crossVectors(up, rake.fingers), up, rake.fingers);
          handQ.slerp(new THREE.Quaternion().setFromRotationMatrix(basis), rake.weight);
        }
        wrist.quaternion.copy(elbow.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(handQ));
        if (palmAnchor) {
          const delta = target.clone().sub(handContactWorld(side));
          wristTarget.copy(wrist.getWorldPosition(new THREE.Vector3())).add(delta);
        }
      }
    }

    function playPath(app, path, { refs: incoming = {}, ms, on = {}, onProgress, name }) {
      const refs = { ...lastRefs, ...incoming };
      if (Object.values(path.hands).some(wps => wps.some(w => w.ref && !refs[w.ref]))) return Promise.resolve();
      Object.assign(lastRefs, incoming);
      const service = path.grip === 'service';
      activePathHook?.cancel(true);
      const initialSide = serviceSide, initialYaw = serviceYaw;
      const startLook = neck.rotation.clone();
      neutralLook ??= startLook;
      const initialLean = serviceLean;
      const startX = spine.position.x, startZ = spine.position.z;
      const token = ++tokens.arms, gen = app.roomGen, t0 = performance.now(), duration = ms || path.dur;
      const rotation = group.getWorldQuaternion(new THREE.Quaternion());
      let hands = path.hands;
      if (path.mirrorBySide && hands.R && !hands.L
        && group.worldToLocal(new THREE.Vector3(...refs[path.mirrorBySide])).x > 0.05) {
        hands = { L: hands.R.map(w => w.offset ? { ...w, offset: [-w.offset[0], w.offset[1], w.offset[2]] } : w) };
      }
      const tracks = Object.entries(hands).map(([side, waypoints]) => ({
        grip: path.wheel && side === 'L' ? 'press' : path.grip || 'open',
        side, start: path.anchor === 'palm' ? handContactWorld(side)
          : joints['wrist' + side].getWorldPosition(new THREE.Vector3()),
        waypoints: waypoints.map(w => {
          const base = path.anchor === 'palm' ? 'basePalmPos' : 'basePos';
          const pos = w.rest ? group.localToWorld(joints['wrist' + side].userData[base].clone())
            : new THREE.Vector3(...(w.pos || refs[w.ref]));
          if (w.offset) pos.add(new THREE.Vector3(...w.offset).applyQuaternion(rotation));
          return { ...w, pos, fired: false };
        }),
      }));
      const free = tracks.length === 1 ? (tracks[0].side === 'R' ? 'L' : 'R') : null;
      const stance = path.wager && wagerStance(group, refs.shoe, tracks[0].side, joints, station?.dealerEdge);
      const freeStart = free && handContactWorld(free);
      const hold = !path.cycle && Object.values(hands).some(wps => !wps[wps.length - 1].rest);
      let ended = false;
      const gaze = new THREE.Vector3();
      return new Promise(resolve => {
        const hook = (dt = 1 / 60) => {
          if (tokens.arms !== token || app.roomGen !== gen) { hook.cancel(); return; }
          const t = app.REDUCED ? 1 : Math.min(1, (performance.now() - t0) / duration);
          const wheel = path.wheel && C.handPaths.wheelPose(t);
          if (stance) { stance.reset(); stance.step(t); }
          gaze.set(0, 0, 0);
          for (const track of tracks) {
            let previousAt = 0, previous = track.start;
            let current = track.waypoints[track.waypoints.length - 1];
            for (const waypoint of track.waypoints) {
              if (t <= waypoint.at || waypoint === current) { current = waypoint; break; }
              previousAt = waypoint.at; previous = waypoint.pos;
            }
            const portion = Math.min(1, Math.max(0, (t - previousAt) / (current.at - previousAt)));
            const ease = path.deal || name === 'blackjackRest' || path.markerReach || path.feltLean || (wheel && !current.ease)
              ? C.ik.smooth : C.tween.easings[current.ease || 'inOutCubic'];
            const u = ease(portion);
            const position = previous.clone().lerp(current.pos, u);
            if (current.radius) C.handPaths.wheelArc(position, previous, current.pos, u, current.radius);
            const lift = 4 * portion * (1 - portion);
            position.y += (current.arc || 0) * (path.blackjack || name === 'blackjackRest' || C.handPaths.tableReach(path) ? lift * lift : lift);
            if (path.deal && track.side === 'L') position.y -= C.handPaths.drawDrop(t);
            if (incoming.pitchVelocity && track.side === 'R') {
              position.addScaledVector(incoming.pitchVelocity, C.handPaths.flick(t, path.blackjack));
            }
            track.position = position;
            gaze.add(position);
          }
          group.worldToLocal(gaze.divideScalar(tracks.length));
          const weight = hold || path.cycle ? 1 : C.ik.smooth((1 - t) * 3);
          const blend = C.ik.smooth(t * duration / Math.min(185, duration * 0.28));
          const approach = (start, value) => start + (value * weight - start) * blend;
          // Bend over the rail to place the marker. The fallback's
          // shorter forearm needs the left shoulder a little farther in.
          const reach = path.markerReach?.(gaze.z);
          const felt = path.feltLean?.(gaze, tracks[0].side);
          const posture = path.posture?.(gaze, tracks[0].side);
          if (!stance && (felt?.forward || startX || startZ)) {
            shiftHips(approach(startX, felt?.shift || 0), approach(startZ, felt?.forward || 0));
          }
          const lean = approach(initialLean, path.markerReach ? 0.24 + 0.98 * reach
            : felt ? felt.fwd * 1.16 : posture ? posture.fwd : service ? 0.20
            : Math.max(0, Math.min(0.41, (gaze.z - 0.10) * 0.96)));
          const side = approach(initialSide, path.markerReach ? -0.19 * reach
            : felt ? felt.side * 1.08 : posture ? posture.side : Math.max(-0.14, Math.min(0.14, gaze.x * 0.32)));
          const angle = Math.atan2(gaze.x, Math.max(0.25, gaze.z));
          const yaw = approach(initialYaw, path.markerReach ? -0.31 * reach : felt ? felt.yaw - 0.20
            : posture ? posture.yaw : angle * 0.18);
          spine.rotation.x += lean - serviceLean; spine.rotation.z -= side - serviceSide;
          spine.rotation.y += yaw - serviceYaw;
          serviceLean = lean; serviceSide = side; serviceYaw = yaw;
          const pitch = Math.atan2(1.4 - gaze.y, Math.hypot(gaze.x, gaze.z)) * 0.55 - lean * 0.6;
          // A signal is for the players: the head stays up with them.
          if (!path.gesture) {
            neck.rotation.y = startLook.y + (angle * 0.50 - startLook.y) * blend * weight;
            neck.rotation.x = startLook.x + (pitch - startLook.x) * blend * weight;
          }
          if (wheel) {
            neck.rotation.y += (0.56 - neck.rotation.y) * wheel.layout * weight;
            neck.rotation.x += (0.19 - neck.rotation.x) * wheel.layout * weight;
          }
          const proximity = tracks.length === 2 && path.grip === 'card'
            ? C.ik.smooth((0.29 - tracks[0].position.distanceTo(tracks[1].position)) / 0.15) : 0;
          for (const track of tracks) {
            const pressure = C.ik.gripWeight(track.waypoints, t, duration, track.grip);
            const offset = gripOffset[track.side].set(0, 0, 0);
            const deal = path.pose ? path.pose(track.side, t, pressure) : path.packet
              ? C.handPaths.packetPose(track.side, t, pressure, path === C.handPaths.PATHS.rifflePacket)
              : path.discard ? C.handPaths.discardPose(track.side, t)
              : path.deal ? C.handPaths.cardPose(track.side, t, path.blackjack)
              : path.gesture && path.gesture(track.side, t);
            if (deal || pinch[track.grip]) {
              if (deal) offset.copy(pressOffset).multiplyScalar(deal.press).lerp(edgeOffset, deal.pinch);
              else offset.set(...(name === 'pushPayout' ? [0.021, -0.007, 0.050] : pinch[track.grip])).multiplyScalar(pressure);
              if (path.markerReach) offset.z += 0.025 * reach;
              if (track.side === 'L') offset.x *= -1;
            }
            if (felt && track.grip === 'press') offset.copy(pressOffset).multiplyScalar(pressure);
            const driving = wheel && track.side === 'L';
            if (driving) offset.copy(pressOffset).multiplyScalar(wheel.drive);
            const snap = wheel && track.side === 'R' ? wheel.snap : 0;
            const edge = path.rackPose?.(track.side, t);
            poseArm(track.side, track.position, path.anchor === 'palm', proximity, deal || edge,
              driving ? 0.47 * wheel.drive : 0, null, C.handPaths.tableReach(path));
            if (stance && stance.extend(track.position, handContactWorld(track.side))) {
              poseArm(track.side, track.position, true, 0, null, 0, null, true);
            }
            const cut = name === 'sortStack' && C.ik.chipCut(track.waypoints, t, refs.sortCount);
            poseDigits(track.side, track.grip, pressure, deal || snap || pressure === 1 ? 1 : 1 - Math.exp(-32 * dt),
              deal, snap, edge?.weight, name, cut);
          }
          if (free) {
            gripOffset[free].set(0, 0, 0);
            poseDigits(free, 'relaxed', 1, 1 - Math.exp(-32 * dt));
            const rest = group.localToWorld(joints['wrist' + free].userData.basePalmPos.clone());
            if (felt) {
              const brace = C.ik.smooth((lean - 0.53) / 0.44);
              rest.lerp(group.localToWorld(new THREE.Vector3(free === 'L' ? 0.36 : -0.36, 0.97, 0.46)), brace);
            }
            poseArm(free, freeStart.clone().lerp(rest, C.ik.smooth(t * duration / 310)), true);
          }
          for (const track of tracks) {
            for (const wp of track.waypoints) {
              if (wp.event && !wp.fired && wp.at <= t) {
                wp.fired = true;
                on[wp.event]?.(joints['wrist' + track.side].getWorldPosition(new THREE.Vector3()),
                  { side: track.side, contactWorld: handContactWorld(track.side) });
              }
            }
          }
          if (!ended && activePathHook === hook) onProgress?.(t);
          if (t >= 1) {
            ended = true;
            resolve();
            if (!hold || app.REDUCED) {
              const carrying = path === C.handPaths.PATHS.rouletteMarker;
              hook.cancel((path.cycle || carrying) && !app.REDUCED);
            }
          }
        };
        hook.cancel = (preserveLean = false) => {
          if (stance) stance.reset();
          app.offFrame(hook);
          if (activePathHook === hook) {
            if (!preserveLean) {
              clearLean();
              for (const { side } of tracks) { gripOffset[side].set(0, 0, 0); poseDigits(side); }
            }
            activePathHook = null;
          }
          resolve();
        };
        activePathHook = hook;
        hook.signal = !!path.gesture;
        if (app.REDUCED) hook();
        else app.onFrame(hook);
      });
    }

    let travelCancel = null;
    function walkTo(app, worldTarget, { ms, carry, grip = 'chip' } = {}) {
      travelCancel?.(); activePathHook?.cancel(); clearLean();
      group.updateWorldMatrix(true, true);
      const destination = new THREE.Vector3(...worldTarget);
      if (group.parent) group.parent.worldToLocal(destination);
      const start = group.position.clone(), facing = group.quaternion.clone();
      const distance = start.distanceTo(destination);
      const duration = ms || Math.max(350, distance / 0.9 * 1000);
      if (app.REDUCED) { group.position.copy(destination); return Promise.resolve(); }
      const token = ++tokens.body, gen = app.roomGen, t0 = performance.now();
      const rail = railHeight && railStride(start, destination, grip);
      const yaw = rail?.yaw ?? Math.atan2(destination.x - start.x, destination.z - start.z);
      const travelQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      return new Promise(resolve => {
        const hook = () => {
          if (tokens.body !== token || app.roomGen !== gen) { hook.cancel(); return; }
          const t = Math.min(1, (performance.now() - t0) / duration);
          const progress = C.ik.strideProgress(t);
          const weight = C.ik.smooth(Math.min(t, 1 - t) / 0.18);
          group.position.lerpVectors(start, destination, progress);
          if (rail) group.position.z -= rail.back * weight;
          group.quaternion.slerpQuaternions(facing, travelQ, weight);
          if (grip === 'rake') {
            const turn = (rail ? -yaw * 0.52 : 0.46) * weight;
            spine.rotation.y += turn - serviceYaw;
            serviceYaw = turn;
          }
          // Alternate stance and swing on a distance clock. In stance the
          // ankle travels backwards relative to the hips exactly as fast
          // as the body advances. Solve both knees against the same pelvis.
          const stride = 0.92, phase = distance * progress / stride;
          const planted = (0.25 - phase % 0.5) * stride * weight;
          const leg = THIGH + SHIN;
          const height = Math.sqrt(leg * leg - planted * planted) - 0.009 * weight;
          spine.position.y = HIP_Y + height - leg;
          for (const [side, sign] of [['L', 1], ['R', -1]]) {
            const step = (phase + (side === 'L' ? 0 : 0.5)) % 1;
            const swing = Math.max(0, (step - 0.5) * 2);
            const lift = Math.sin(Math.PI * swing) ** 2 * 0.085 * weight;
            const z = step < 0.5 ? planted : (C.ik.smooth(swing) - 0.5) * stride * 0.5 * weight;
            const reach = Math.min(leg, Math.hypot(height - lift, z));
            const knee = Math.acos(Math.min(1, (reach ** 2 - THIGH ** 2 - SHIN ** 2) / (2 * THIGH * SHIN)));
            const hip = -Math.atan2(z, height - lift) - Math.atan2(SHIN * Math.sin(knee), THIGH + SHIN * Math.cos(knee));
            joints['hip' + side].position.y = spine.position.y;
            joints['hip' + side].rotation.x = hip;
            joints['knee' + side].rotation.x = knee;
            joints['ankle' + side].rotation.x = -hip - knee + lift * 1.6;
            if (!activePathHook) {
              const arm = joints['shoulder' + side];
              arm.quaternion.copy(arm.userData.restQ);
              if (carry === side) {
                const held = joints['wrist' + side].userData.basePalmPos.clone();
                held.y += 0.08 * weight;
                if (grip === 'marker') {
                  gripOffset[side].set(...pinch.marker);
                  gripOffset[side].x *= -sign;
                } else if (grip === 'rake') {
                  held.x += 0.15 * weight;
                  held.z -= 0.085 * weight;
                  gripOffset[side].set(...pinch.rake).multiplyScalar(weight);
                }
                poseArm(side, group.localToWorld(held), true);
                poseDigits(side, grip, grip === 'marker' ? 1 : weight);
              } else if (rail) {
                const wrist = joints['wrist' + side].userData.basePos.clone();
                rail.tuck(wrist, sign, weight, phase);
                poseArm(side, group.localToWorld(wrist), false);
              } else arm.rotation.x += (0.26 + sign * 0.19 * Math.cos(phase * Math.PI * 2)) * weight;
            }
          }
          if (t >= 1) hook.cancel(grip === 'marker');
        };
        hook.cancel = (holdingMarker = false) => {
          app.offFrame(hook); group.quaternion.copy(facing);
          if ((grip === 'rake' || grip === 'marker') && !activePathHook && !holdingMarker) {
            clearLean();
            if (carry) gripOffset[carry].set(0, 0, 0);
          }
          spine.position.y = HIP_Y;
          for (const side of ['L', 'R']) {
            joints['hip' + side].position.y = HIP_Y;
            const keepArm = activePathHook || (holdingMarker && side === carry);
            if (!keepArm && side === carry) poseDigits(side);
            for (const name of ['hip', 'knee', 'ankle', ...(keepArm ? [] : ['shoulder', 'elbow', 'wrist'])]) {
              const joint = joints[name + side];
              joint.quaternion.copy(joint.userData.restQ);
            }
          }
          if (travelCancel === hook.cancel) travelCancel = null;
          resolve();
        };
        travelCancel = hook.cancel; app.onFrame(hook);
      });
    }

    function targetQuat(joint, tgt, refs) {
      if (tgt.rest) return joint.userData.restQ.clone();
      if (tgt.e) {
        _e.set(tgt.e[0], tgt.e[1], tgt.e[2]);
        return joint.userData.restQ.clone().multiply(_q.setFromEuler(_e).clone());
      }
      const ref = refs[tgt.aim];
      if (!ref) return joint.userData.restQ.clone();   // missing ref -> rest, never crash
      const local = group.worldToLocal(new THREE.Vector3(ref[0], ref[1], ref[2]));
      _v.copy(local).sub(joint.userData.basePos).normalize();
      return new THREE.Quaternion().setFromUnitVectors(DOWN, _v);
    }

    function play(app, clipName, { refs = {}, ms, on = {}, onProgress } = {}) {
      const path = C.ik && C.handPaths?.PATHS[clipName];
      if (path) {
        // A gesture made to the room is placed in front of the dealer, at
        // the height the hands are resting (same rule as character.js).
        if (path.gesture && !refs.front) {
          const p = group.localToWorld(new THREE.Vector3(0, 0, 0.40));
          refs = { ...refs, front: [p.x, Math.min(handContactWorld('L').y, handContactWorld('R').y), p.z] };
        }
        return playPath(app, path, { refs, ms, on, onProgress, name: clipName });
      }
      if (clipName === 'armsRest') clearLean();
      const clip = C.gestures.CLIPS[clipName];
      if (!clip) return Promise.resolve();
      const token = ++tokens[clip.track];
      const dur = ms || clip.dur;
      const gen = app.roomGen;
      // Precompute each key's absolute-quat targets once, up front.
      const keyTargets = clip.keys.map((k) => ({
        at: k.at,
        ease: C.tween.easings[k.ease || 'inOutCubic'],
        targets: Object.entries(k.joints).map(([name, tgt]) => ({
          joint: joints[name], to: targetQuat(joints[name], tgt, refs),
        })),
      }));
      if (app.REDUCED) {
        keyTargets.forEach((k) => k.targets.forEach(({ joint, to }) => joint.quaternion.copy(to)));
        return Promise.resolve();
      }
      return new Promise((resolve) => {
        let ki = 0, segStart = 0;
        let seg = null;   // { from: [{joint, fromQ, to}], t0, len, ease }
        const startSeg = () => {
          const k = keyTargets[ki];
          seg = {
            pairs: k.targets.map(({ joint, to }) => ({ joint, from: joint.quaternion.clone(), to })),
            t0: performance.now(), len: (k.at - segStart) * dur, ease: k.ease,
          };
        };
        startSeg();
        const hook = () => {
          if (tokens[clip.track] !== token || app.roomGen !== gen) { app.offFrame(hook); return resolve(); }
          const t = seg.len <= 0 ? 1 : Math.min(1, (performance.now() - seg.t0) / seg.len);
          const e = seg.ease(t);
          seg.pairs.forEach(({ joint, from, to }) => joint.quaternion.slerpQuaternions(from, to, e));
          if (t >= 1) {
            segStart = keyTargets[ki].at;
            ki += 1;
            if (ki >= keyTargets.length) { app.offFrame(hook); return resolve(); }
            startSeg();
          }
        };
        hook.cancel = () => { app.offFrame(hook); resolve(); };
        app.onFrame(hook);
      });
    }

    // Bumping tokens[track] alone cancels play()'s clip loop; 'mouth' also
    // needs to cancel the bubble helper's own frame hook in assets.js (its
    // cancellation state lives in a module-local, group-keyed map there, not
    // in this rig's tokens object — see stopBubble's comment).
    const stop = (track) => {
      tokens[track] += 1;
      if (track === 'arms') { activePathHook?.cancel(); clearLean(); }
      if (track === 'body') travelCancel?.();
      if (track === 'mouth') C.assets.stopBubble(group);
    };

    // ---- speech bubble + mouth ----
    // Bubble sprite/timer bookkeeping now lives in assets.js's speechBubbleOn
    // (shared with the GLB character impl) — this just supplies the
    // procedural mouth-flap pulse.
    // The mouth takes its shape from the same reading of the line as the
    // GLB character's jaw (logic/humanize.js): open on each vowel, narrow
    // on a rounded one, shut at every pause.
    const H = C.humanize;
    const rand = H ? H.rng(h ^ 0x5bd1e995) : Math.random;
    const life = H ? {
      blink: H.blinker(rand), watch: H.attention(rand), breath: rand(), breathRate: 0.2 + rand() * 0.05,
      seed: rand() * 100, speech: null, gazeMode: 'rest', eye: { yaw: 0, pitch: 0 },
    } : null;
    // The mouth is a unit sphere scaled to its size, so a shape is a
    // multiple of that size (a bare `scale.y = 1` is a metre of lip).
    const lipSize = mouth.scale.clone();
    const shapeMouth = (open, round) => {
      mouth.scale.set(lipSize.x * (1 - 0.3 * round), lipSize.y * (1 + open * 2.8), lipSize.z);
    };
    function say(app, text, o = {}) {
      const line = H?.speech(text, o.ms ?? 2600);
      if (life) life.speech = line;
      const done = () => { if (life?.speech === line) life.speech = null; };
      return C.assets.speechBubbleOn(app, group, text, {
        ...o,
        mouthPulse: (t) => {
          if (!line) return shapeMouth(Math.abs(Math.sin(t / 90)) * 0.93, 0);
          const shape = t > 0 && life.speech === line ? line.at(t) : { open: 0, round: 0 };
          shapeMouth(shape.open, shape.round);
        },
      }).then(done, done);
    }
    // Lip movement for a line that is heard, not shown in a bubble.
    function speak(app, text, o = {}) {
      if (app.REDUCED || !H) return Promise.resolve();
      const line = H.speech(text, o.ms ?? 320 + 215 * H.speech(text, 1000).count);
      const token = ++tokens.mouth, gen = app.roomGen, t0 = performance.now();
      life.speech = line;
      return new Promise((resolve) => {
        const hook = () => {
          const t = performance.now() - t0;
          if (tokens.mouth !== token || app.roomGen !== gen || life.speech !== line || t >= line.dur) return hook.cancel();
          const shape = line.at(t);
          shapeMouth(shape.open, shape.round);
        };
        hook.cancel = () => {
          app.offFrame(hook);
          if (life.speech === line) { life.speech = null; shapeMouth(0, 0); }
          resolve();
        };
        app.onFrame(hook);
      });
    }

    // ---- head look (neck yaw + slight pitch, clamped) ----
    let lookToken = 0;
    function lookAt(app, worldTarget) {
      const token = ++lookToken;
      const local = group.worldToLocal(new THREE.Vector3(worldTarget[0], worldTarget[1], worldTarget[2]));
      const yaw = Math.max(-0.7, Math.min(0.7, Math.atan2(local.x, local.z)));
      const flat = Math.hypot(local.x, local.z) || 1e-4;
      const pitch = Math.max(-0.35, Math.min(0.35, -Math.atan2(local.y - 1.5, flat)));
      if (app.REDUCED) { neck.rotation.y = yaw; neck.rotation.x = pitch; return; }
      const gen = app.roomGen;
      const t0 = performance.now(), fy = neck.rotation.y, fx = neck.rotation.x;
      const hook = () => {
        if (lookToken !== token || app.roomGen !== gen) return app.offFrame(hook);
        const t = Math.min(1, (performance.now() - t0) / 300);
        const e = C.tween.easings.outCubic(t);
        neck.rotation.y = fy + (yaw - fy) * e;
        neck.rotation.x = fx + (pitch - fx) * e;
        if (t >= 1) app.offFrame(hook);
      };
      hook.cancel = () => app.offFrame(hook);
      app.onFrame(hook);
    }

    // ---- idle: breath sway + weight shift + blink ----
    // The same life maths as the GLB character, on simpler parts: lids
    // that close and reopen at a blink's real speed, breathing with a
    // pause after each breath, and eyes that find the player, look away
    // and dart. The neck stays with lookAt() and the hand paths.
    function setIdle(app) {
      if (app.REDUCED) return null;
      const gen = app.roomGen;
      let nextBlink = 2 + Math.random() * 3, blinkEnd = 0;
      let shiftPhase = Math.random() * Math.PI * 2;
      const view = new THREE.Vector3();
      const hook = (dt, elapsed) => {
        if (app.roomGen !== gen) return app.offFrame(hook);
        if (!activePathHook && !travelCancel && !isVisible(group)) return;
        let air = 0;
        if (life) {
          life.breath = (life.breath + dt * life.breathRate) % 1;
          air = H.breath(life.breath);
        }
        spine.rotation.z = Math.sin(elapsed * 0.8 + shiftPhase) * 0.02 - serviceSide;
        spine.rotation.x = Math.sin(elapsed * 0.55 + shiftPhase) * 0.012 + serviceLean - 0.014 * air;
        // Weight shifts through the torso. Rotating the resting hips
        // about their sockets would slide both shoes across the floor.
        if (!life) {
          if (elapsed > nextBlink) { blinkEnd = elapsed + 0.13; nextBlink = elapsed + 2 + Math.random() * 3.5; }
          const blinking = elapsed < blinkEnd;
          eyes.forEach((e) => { e.scale.y = blinking ? 0.08 : 1; });
          return;
        }
        let subject = null;
        if (app.camera) {
          group.worldToLocal(view.copy(app.camera.position));
          const flat = Math.hypot(view.x, view.z) || 1e-4;
          subject = { yaw: Math.atan2(view.x, view.z), pitch: -Math.atan2(view.y - 1.6, flat), dist: flat };
        }
        const working = !!((activePathHook && !activePathHook.signal) || travelCancel);
        const g = working ? { yaw: neck.rotation.y, pitch: neck.rotation.x, mode: 'work' }
          : life.watch.step(dt, { subject, engaged: !!life.speech });
        if (Math.abs(g.yaw - neck.rotation.y - life.eye.yaw) > 0.35) life.blink.trigger();
        // The eyes cover what the neck has not turned to, with small darts.
        const ease = 1 - Math.exp(-dt * 30);
        const dart = H.noise(elapsed * 1.7, life.seed) * 0.03;
        life.eye.yaw += (H.clamp(g.yaw - neck.rotation.y, -0.5, 0.5) + dart - life.eye.yaw) * ease;
        life.eye.pitch += (H.clamp(g.pitch - neck.rotation.x, -0.3, 0.4) - life.eye.pitch) * ease;
        life.gazeMode = g.mode;
        const closed = Math.max(life.blink.step(dt, life.speech ? 1.5 : working ? 0.45 : 1), H.clamp(life.eye.pitch * 0.9, 0, 0.4));
        eyes.forEach((e) => {
          e.scale.y = 1 - 0.92 * closed;
          for (const { part, x, y } of e.userData.gaze) part.position.set(x + life.eye.yaw * 0.014, y - life.eye.pitch * 0.008, part.position.z);
        });
      };
      hook.cancel = () => app.offFrame(hook);
      app.onFrame(hook);
      return hook;
    }

    return { group, joints, play, stop, say, speak, lookAt, setIdle, walkTo, handContactWorld, gripRake, dispose, life };
  }

  C.rig = { makeHumanRig, makePlayerHand, isVisible, railStride, rakeFrame, wagerStance };
  C.rigPalettes = { SKINS, HAIRS, VESTS };
})();
