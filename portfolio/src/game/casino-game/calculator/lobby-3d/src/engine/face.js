(() => {
  const C = (globalThis.CASINO ??= {});

  // Face rig for the GLB dealer. The source model has a sculpted face but no
  // facial bones and no blend shapes, so its expression never changed. This
  // builds what is missing out of the mesh itself, once, and shares it
  // between every dealer:
  //   eyes   the two eyeballs are cut out of the skinned Eyes mesh and hung
  //          from the head as rigid spheres that turn about their own centre
  //   skin   the face is bound to the head alone, so that it cannot slide
  //          over the eyeballs and teeth when the neck bends
  //   lids   a morph that slides the rings of eyelid skin over the eyeball
  //   jaw    a morph that swings the chin and lower lip about a hinge near
  //          the ear, opening the mouth cavity modelled behind the lips
  //   lips   morphs for a smile and for a rounded vowel
  //   mouth  the pocket behind the lips is shaded dark, and a row of upper
  //          teeth hangs inside it, so an open mouth has depth
  //   brows  morphs that raise or knit the eyebrow mesh
  //   lashes the upper lashes are part of the eyebrow mesh; a morph carries
  //          them down with the lid
  // Nothing here animates. character.js sets the values every frame.

  const smooth = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
  const EYE_CLEAR = 0.0009;   // the closed lid rides this far above the eyeball
  const JAW_ANGLE = 0.125;    // radians fully open: about 13 mm between the lips
  const BODY_TARGETS = ['jaw', 'blink', 'smile', 'round'];
  const BROW_TARGETS = ['raise', 'knit', 'blink'];

  // A UV seam splits one point of the surface into several vertices. Treat
  // them as a single point, so rings of skin can be walked across a seam
  // and every copy of a point moves by the same amount.
  function topology(geometry, inside) {
    const pos = geometry.attributes.position, nor = geometry.attributes.normal, index = geometry.index;
    const canon = new Map(), root = new Int32Array(pos.count).fill(-1);
    const normals = new Map();
    for (let i = 0; i < pos.count; i++) {
      if (!inside(i)) continue;
      const key = `${Math.round(pos.getX(i) * 1e5)},${Math.round(pos.getY(i) * 1e5)},${Math.round(pos.getZ(i) * 1e5)}`;
      if (!canon.has(key)) canon.set(key, i);
      const r = root[i] = canon.get(key);
      const sum = normals.get(r) || normals.set(r, [0, 0, 0]).get(r);
      sum[0] += nor.getX(i); sum[1] += nor.getY(i); sum[2] += nor.getZ(i);
    }
    const near = new Map();
    const link = (a, b) => {
      if (a < 0 || b < 0 || a === b) return;
      (near.get(a) || near.set(a, new Set()).get(a)).add(b);
      (near.get(b) || near.set(b, new Set()).get(b)).add(a);
    };
    for (let t = 0; t < index.count; t += 3) {
      const a = root[index.getX(t)], b = root[index.getX(t + 1)], c = root[index.getX(t + 2)];
      link(a, b); link(b, c); link(c, a);
    }
    // How far the surface at a point faces up (1) or down (-1).
    const normal = (i) => { const n = normals.get(root[i]), l = Math.hypot(n[0], n[1], n[2]) || 1; return [n[0] / l, n[1] / l, n[2] / l]; };
    const facing = (i) => normal(i)[1];
    return { root, near, facing, normal };
  }

  // Splits the Eyes mesh into its two spheres, each recentred on its own
  // middle. `toWorld` is the mesh's bind-pose world matrix.
  function eyeParts(geometry, toWorld) {
    if (geometry.userData.eyeParts) return geometry.userData.eyeParts;
    const pos = geometry.attributes.position, nor = geometry.attributes.normal, uv = geometry.attributes.uv;
    const index = geometry.index;
    const v = new THREE.Vector3(), rotate = new THREE.Matrix3().getNormalMatrix(toWorld);
    const parts = {};
    for (const [side, sign] of [['L', 1], ['R', -1]]) {
      const box = new THREE.Box3();
      for (let i = 0; i < pos.count; i++) {
        if (pos.getX(i) * sign > 0) box.expandByPoint(v.fromBufferAttribute(pos, i).applyMatrix4(toWorld));
      }
      if (box.isEmpty()) return null;
      const centre = box.getCenter(new THREE.Vector3());
      const map = new Map(), P = [], N = [], U = [], I = [];
      for (let t = 0; t < index.count; t++) {
        const i = index.getX(t);
        if (pos.getX(index.getX(t - t % 3)) * sign <= 0) continue;
        if (!map.has(i)) {
          map.set(i, P.length / 3);
          v.fromBufferAttribute(pos, i).applyMatrix4(toWorld).sub(centre);
          P.push(v.x, v.y, v.z);
          v.fromBufferAttribute(nor, i).applyMatrix3(rotate).normalize();
          N.push(v.x, v.y, v.z);
          U.push(uv.getX(i), uv.getY(i));
        }
        I.push(map.get(i));
      }
      const ball = new THREE.BufferGeometry();
      ball.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      ball.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
      ball.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
      ball.setIndex(I);
      ball.computeBoundingSphere();
      parts[side] = { geometry: ball, centre, radius: (box.max.y - box.min.y) / 2 };
    }
    return (geometry.userData.eyeParts = parts);
  }

  // Eyelids. Behind each eyeball the socket closes to a single vertex, and
  // the skin spreads out from it in rings: the back of the socket, the lid
  // margin, then two rings of lid skin. Closing the eye slides the upper
  // margin down to meet the lower one, with the outer rings following less,
  // and keeps every moved point just clear of the eyeball.
  function lidDeltas(geometry, topo, centre, radius, out) {
    const pos = geometry.attributes.position;
    const rel = (i) => [pos.getX(i) - centre.x, pos.getY(i) - centre.y, pos.getZ(i) - centre.z];
    let seed = -1, deepest = 0;
    for (const i of topo.near.keys()) {
      const [x, y, z] = rel(i);
      if (Math.hypot(x, y) < radius * 0.5 && z < deepest && z > -radius * 1.5) { deepest = z; seed = i; }
    }
    if (seed < 0) return false;
    const hop = new Map([[seed, 0]]);
    let frontier = [seed];
    for (let h = 1; h <= 4; h++) {
      const next = [];
      for (const a of frontier) for (const b of topo.near.get(a)) if (!hop.has(b)) { hop.set(b, h); next.push(b); }
      frontier = next;
    }
    const margin = [...hop].filter(([, h]) => h === 2).map(([i]) => rel(i)).sort((a, b) => a[0] - b[0]);
    if (margin.length < 6) return false;
    // The two corners of the eye divide the margin into an upper and a
    // lower lid.
    const first = margin[0], last = margin[margin.length - 1];
    const cornerY = (x) => first[1] + (last[1] - first[1]) * (x - first[0]) / (last[0] - first[0]);
    const upper = [first], lower = [first];
    for (const p of margin.slice(1, -1)) (p[1] > cornerY(p[0]) ? upper : lower).push(p);
    upper.push(last); lower.push(last);
    const edge = (line, x) => {
      let k = 1;
      while (k < line.length - 1 && line[k][0] < x) k++;
      const a = line[k - 1], b = line[k], u = (x - a[0]) / Math.max(1e-6, b[0] - a[0]);
      return [a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
    };
    const FOLLOW = { upper: [0, 0, 1, 0.72, 0.30], lower: [0, 0, 1, 0.50, 0.15] };
    // How far a point `p` (relative to the eye centre) travels when the
    // eye closes, following its lid by `follow`. Null if it stays put.
    const travelOf = (p, above, follow) => {
      if (p[0] <= first[0] || p[0] >= last[0]) return null;
      const top = edge(upper, p[0]), bottom = edge(lower, p[0]);
      // The lower lid rises a fifth of the way to meet the upper one.
      const meet = [bottom[0] + (top[0] - bottom[0]) * 0.2, bottom[1] + (top[1] - bottom[1]) * 0.2];
      const from = above ? top : bottom;
      let dx = 0, dy = (meet[0] - from[0]) * follow, dz = (meet[1] - from[1]) * follow;
      const travel = Math.hypot(dy, dz);
      if (travel < 1e-5) return null;
      const q = [p[0], p[1] + dy, p[2] + dz], r = Math.hypot(q[0], q[1], q[2]);
      if (r < radius + EYE_CLEAR) {
        const push = ((radius + EYE_CLEAR) / r - 1) * smooth(travel / 0.003);
        dx = q[0] * push; dy += q[1] * push; dz += q[2] * push;
      }
      return [dx, dy, dz];
    };
    let moved = 0;
    for (const [i, h] of hop) {
      if (h < 2) continue;
      const p = rel(i), above = p[1] > cornerY(p[0]);
      const d = travelOf(p, above, (above ? FOLLOW.upper : FOLLOW.lower)[h]);
      if (!d) continue;
      out.set(i, d);
      moved++;
    }
    if (!moved) return null;
    // The lashes grow from the upper margin and travel exactly as the
    // point of the margin beside them does.
    return (x) => {
      if (x <= first[0] || x >= last[0]) return null;
      const top = edge(upper, x);
      return travelOf([x, top[0], top[1]], true, 1);
    };
  }

  // The lips meet where two points of the centre line all but touch, one
  // facing down and one facing up.
  function mouthLandmarks(geometry, topo, eyes) {
    const pos = geometry.attributes.position;
    const X = (i) => pos.getX(i), Y = (i) => pos.getY(i), Z = (i) => pos.getZ(i);
    const mid = [...topo.near.keys()].filter((i) => Math.abs(X(i)) < 0.003 && Y(i) < eyes.y - 0.04 && Z(i) > eyes.z);
    let seam = null;
    for (const a of mid) {
      if (topo.facing(a) > -0.5) continue;
      for (const b of mid) {
        if (topo.facing(b) < 0.5) continue;
        const d = Math.hypot(Y(a) - Y(b), Z(a) - Z(b));
        if (d < 0.0008 && (!seam || d < seam.d)) seam = { d, y: (Y(a) + Y(b)) / 2, z: (Z(a) + Z(b)) / 2 };
      }
    }
    if (!seam) return null;
    // Everything inside the mouth faces up or down. Its widest point is
    // the corner of the lips.
    const inMouth = (i) => Math.abs(Y(i) - seam.y) <= 0.0055 && Z(i) >= seam.z - 0.028 && Z(i) <= seam.z + 0.003
      && Math.abs(X(i)) < 0.05 && Math.abs(topo.facing(i)) >= 0.5;
    let width = 0;
    for (const i of topo.near.keys()) if (inMouth(i)) width = Math.max(width, Math.abs(X(i)));
    let cornerZ = 0, n = 0;
    for (const i of topo.near.keys()) if (inMouth(i) && Math.abs(X(i)) > width * 0.9) { cornerZ += Z(i); n++; }
    // The lip line is a hard edge: each point on it is two vertices, one
    // on the outside of the lip and one, facing back into the head, where
    // the pocket of the mouth begins. Behind that the pocket has a roof, a
    // floor and a back.
    const nor = geometry.attributes.normal;
    const edge = [];
    for (let i = 0; i < pos.count; i++) {
      if (topo.root[i] >= 0 && nor.getZ(i) < -0.35 && inMouth(topo.root[i])) edge.push([Math.abs(X(i)), Z(i)]);
    }
    edge.sort((a, b) => a[0] - b[0]);
    const lipZ = (x) => {
      const ax = Math.abs(x);
      let k = 1;
      while (k < edge.length - 1 && edge[k][0] < ax) k++;
      const a = edge[k - 1], b = edge[k];
      return a[1] + (b[1] - a[1]) * Math.max(0, Math.min(1, (ax - a[0]) / Math.max(1e-6, b[0] - a[0])));
    };
    // How far into the pocket a vertex is: 0 outside the mouth, rising
    // from the inner edge of the lip to 1 at the back.
    const depth = (i) => {
      const nz = nor.getZ(i);
      if (nz > 0.55 || !inMouth(topo.root[i])) return 0;
      if (nz < -0.35) return 0.4;
      return 0.86 + 0.14 * smooth((seam.z - Z(i) - 0.004) / 0.012);
    };
    return { y: seam.y, z: seam.z, width, cornerZ: cornerZ / n, inMouth, lipZ: edge.length > 1 ? lipZ : null, depth };
  }

  // Upper teeth: six of them, from canine to canine, standing in the pocket
  // just behind the lips. They are hidden by the closed lips and by the
  // floor of the mouth, and their tips show as the jaw drops. Shaded darker
  // toward the gum, where the upper lip would shadow them.
  const TEETH = [[0, 0.0076, 0.0031], [0.0076, 0.0134, 0.0026], [0.0134, 0.0194, 0.0028]];   // from x, to x, length below the lip line
  const TOOTH_PROFILE = [[0, 0.0009], [0.18, 0.0002], [0.5, 0], [0.82, 0.0002], [1, 0.0009]];   // across a tooth: how far its edge is rounded up
  function teethGeometry(mouth) {
    const P = [], K = [], I = [];
    const top = mouth.y + 0.0026;
    for (const sign of [1, -1]) {
      for (const [from, to, length] of TEETH) {
        const base = P.length / 3;
        TOOTH_PROFILE.forEach(([u, rise]) => {
          const x = (from + (to - from) * (0.03 + 0.94 * u)) * sign;
          const z = mouth.lipZ(x) - 0.0036 + 0.0005 * Math.sin(u * Math.PI);
          const shade = 0.72 + 0.28 * Math.sin(u * Math.PI);
          P.push(x, top, z - 0.0006, x, mouth.y - length + rise, z);
          K.push(0.30 * shade, 0.28 * shade, 0.25 * shade, 0.86 * shade, 0.83 * shade, 0.75 * shade);
        });
        for (let c = 0; c < (TOOTH_PROFILE.length - 1) * 2; c += 2) {
          const a = base + c, b = a + 1, d = a + 2, e = a + 3;
          if (sign > 0) I.push(a, b, d, d, b, e); else I.push(a, d, b, d, e, b);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(K, 3));
    geometry.setIndex(I);
    geometry.computeVertexNormals();
    return geometry;
  }

  // How far a point of the face follows the jaw, 0 to 1. Inside the mouth
  // and along the lips the split is sharp: the floor of the mouth and the
  // lower lip go with the jaw, the roof and the upper lip stay. Out across
  // the cheek it fades along the line from the corner of the mouth up to
  // the ear, and the corner itself moves half way.
  function jawFollow(x, y, z, facing, mouth, inside) {
    const ax = Math.abs(x);
    let w;
    if (inside) {
      w = facing > 0 ? 1 : 0;
      w += (0.5 - w) * smooth((ax - 0.75 * mouth.width) / (0.25 * mouth.width));
    } else {
      const sharp = smooth((mouth.y - y + 0.001) / 0.002);
      const jawLine = mouth.y + Math.max(0, mouth.cornerZ - z) * 0.42;
      const soft = smooth((jawLine - y + 0.009) / 0.018);
      w = sharp + (soft - sharp) * smooth((ax - 0.8 * mouth.width) / (0.45 * mouth.width));
    }
    return w * smooth((z + 0.005) / 0.04);
  }

  // What opening the jaw, smiling and rounding the lips each do to a point
  // of the face. The hinge is near the ear.
  const hingeOf = mouth => ({ y: mouth.y + 0.030, z: mouth.z - 0.105 });
  function moveFace(x, y, z, follow, fade, mouth, write) {
    if (follow > 1e-4) {
      const hinge = hingeOf(mouth), a = JAW_ANGLE * follow, ry = y - hinge.y, rz = z - hinge.z;
      write('jaw', 0, ry * Math.cos(a) - rz * Math.sin(a) - ry, ry * Math.sin(a) + rz * Math.cos(a) - rz);
    }
    if (z < 0) return;
    // Both lip shapes are centred on the corner of the mouth.
    const sign = x < 0 ? -1 : 1;
    const d = Math.hypot(Math.abs(x) - mouth.width, y - mouth.y, z - mouth.cornerZ);
    const corner = Math.pow(smooth(1 - d / 0.034), 2) * fade;
    if (corner > 1e-4) {
      write('smile', sign * 0.0042 * corner, 0.0046 * corner, -0.0028 * corner);
      write('round', -sign * 0.0048 * corner, 0, 0.0012 * corner);
    }
    const lip = smooth(1 - Math.abs(y - mouth.y) / 0.012) * Math.max(0, 1 - Math.pow(x / mouth.width, 2))
      * smooth((z - mouth.z + 0.014) / 0.006) * fade;
    if (lip > 1e-4) write('round', 0, 0, 0.0024 * lip);
  }

  // A beard is a mesh of its own on the head bone. It goes with the skin it
  // grows from: the chin with the jaw, the moustache with the upper lip.
  const BEARD_TARGETS = ['jaw', 'smile', 'round'];
  function buildBeardTargets(mesh, mouth) {
    const pos = mesh.geometry.attributes.position, p = new THREE.Vector3(), d = new THREE.Vector3();
    const inverse = mesh.matrixWorld.clone().invert(), origin = new THREE.Vector3().applyMatrix4(inverse);
    const arrays = Object.fromEntries(BEARD_TARGETS.map((name) => [name, new Float32Array(pos.count * 3)]));
    for (let i = 0; i < pos.count; i++) {
      const { x, y, z } = p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      moveFace(x, y, z, jawFollow(x, y, z, 0, mouth, false), 1, mouth, (name, dx, dy, dz) => {
        d.set(dx, dy, dz).applyMatrix4(inverse).sub(origin);
        for (let k = 0; k < 3; k++) arrays[name][i * 3 + k] += d.getComponent(k);
      });
    }
    return arrays;
  }

  function buildBodyTargets(mesh, eyes) {
    const geometry = mesh.geometry;
    const pos = geometry.attributes.position;
    const { skinIndex, skinWeight } = geometry.attributes;
    const head = mesh.skeleton.bones.findIndex((b) => b.name === 'Head');
    const weights = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const joints = [skinIndex.getX(i), skinIndex.getY(i), skinIndex.getZ(i), skinIndex.getW(i)];
      const amounts = [skinWeight.getX(i), skinWeight.getY(i), skinWeight.getZ(i), skinWeight.getW(i)];
      joints.forEach((joint, k) => { if (joint === head) weights[i] += amounts[k]; });
    }
    const topo = topology(geometry, (i) => weights[i] > 0.1);
    const arrays = Object.fromEntries(BODY_TARGETS.map((name) => [name, new Float32Array(pos.count * 3)]));
    const write = (name, i, dx, dy, dz) => {
      const a = arrays[name];
      a[i * 3] += dx; a[i * 3 + 1] += dy; a[i * 3 + 2] += dz;
    };

    // blink
    const lids = new Map();
    const lash = {};
    for (const side of ['L', 'R']) lash[side] = lidDeltas(geometry, topo, eyes[side].centre, eyes[side].radius, lids);
    const blinks = !!(lash.L && lash.R);
    if (blinks) {
      for (let i = 0; i < pos.count; i++) {
        const d = topo.root[i] >= 0 && lids.get(topo.root[i]);
        if (d) write('blink', i, d[0], d[1], d[2]);
      }
    }

    // jaw, smile, round
    const eyeLine = { y: (eyes.L.centre.y + eyes.R.centre.y) / 2, z: (eyes.L.centre.z + eyes.R.centre.z) / 2 };
    const mouth = mouthLandmarks(geometry, topo, eyeLine);
    const shade = [];
    if (mouth) {
      for (let i = 0; i < pos.count; i++) {
        if (topo.root[i] < 0) continue;
        const dark = mouth.depth(i);
        if (dark > 0) shade.push(i, 1 - 0.96 * dark);
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        const inside = mouth.inMouth(topo.root[i]);
        const fade = smooth((weights[i] - 0.25) / 0.4);
        const follow = jawFollow(x, y, z, topo.facing(i), mouth, inside) * fade;
        moveFace(x, y, z, follow, fade, mouth, (name, dx, dy, dz) => write(name, i, dx, dy, dz));
      }
    }
    return { arrays, blinks, lash, mouth, count: pos.count, binding: faceBinding(pos, weights, eyes, mouth),
      shade, teeth: mouth?.lipZ ? teethGeometry(mouth) : null };
  }

  // The eyeballs and teeth follow the head bone exactly, but the model
  // shares the skin of the face with the neck: 7% round the eyes, 15% at
  // the lips, 30% on the chin. Bending the neck therefore dragged the lids
  // a millimetre across the eyeballs, and sheared the mouth sideways when
  // the head turned. A face is rigid on its skull. This lists how far each
  // point has to move onto the head bone: fully across the front of the
  // face down to the chin, fading out under the jaw and behind the cheek.
  const SOCKET_RIGID = 0.030, SOCKET_REACH = 0.058;
  function faceBinding(pos, weights, eyes, mouth) {
    const list = [];
    for (let i = 0; i < pos.count; i++) {
      if (weights[i] <= 0 || weights[i] >= 0.9999) continue;
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      let d = Infinity;
      for (const side of ['L', 'R']) {
        const c = eyes[side].centre;
        d = Math.min(d, Math.hypot(x - c.x, y - c.y, z - c.z));
      }
      let k = 1 - smooth((d - SOCKET_RIGID) / (SOCKET_REACH - SOCKET_RIGID));
      if (mouth) k = Math.max(k, smooth((y - mouth.y + 0.060) / 0.022) * smooth((z + 0.010) / 0.045));
      if (k > 1e-3) list.push(i, k);
    }
    return list;
  }
  function bindFace(mesh, list) {
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    const head = mesh.skeleton.bones.findIndex((b) => b.name === 'Head');
    for (let n = 0; n < list.length; n += 2) {
      const i = list[n], k = list[n + 1];
      const joints = [skinIndex.getX(i), skinIndex.getY(i), skinIndex.getZ(i), skinIndex.getW(i)];
      const amounts = [skinWeight.getX(i), skinWeight.getY(i), skinWeight.getZ(i), skinWeight.getW(i)];
      let own = 0;
      joints.forEach((joint, slot) => { if (joint === head) own += amounts[slot]; });
      const gain = 1 + (1 / own - 1) * k;   // head weights grow to own + (1 - own) k
      skinWeight.setXYZW(i, ...amounts.map((a, slot) => a * (joints[slot] === head ? gain : 1 - k)));
    }
    skinWeight.needsUpdate = true;
  }

  // No light reaches the inside of the mouth. The dealer's tint is baked
  // into vertex colours, so the pocket is darkened there.
  function shadeMouth(mesh, list) {
    const colour = mesh.geometry.attributes.color;
    if (!colour) return;
    for (let n = 0; n < list.length; n += 2) {
      const i = list[n], k = list[n + 1];
      colour.setXYZ(i, colour.getX(i) * k, colour.getY(i) * k, colour.getZ(i) * k);
    }
    colour.needsUpdate = true;
  }

  // The eyebrow mesh holds four separate pieces: two brows and two strips
  // of upper lashes. Returns which eye each lash vertex belongs to.
  function lashOwners(geometry, eyes) {
    const pos = geometry.attributes.position, index = geometry.index;
    const parent = Int32Array.from({ length: pos.count }, (_, i) => i);
    const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    const seen = new Map();
    for (let i = 0; i < pos.count; i++) {
      const key = `${Math.round(pos.getX(i) * 1e5)},${Math.round(pos.getY(i) * 1e5)},${Math.round(pos.getZ(i) * 1e5)}`;
      if (seen.has(key)) parent[find(i)] = find(seen.get(key)); else seen.set(key, i);
    }
    for (let t = 0; t < index.count; t += 3) {
      const a = find(index.getX(t));
      parent[find(index.getX(t + 1))] = a; parent[find(index.getX(t + 2))] = a;
    }
    const boxes = new Map();
    for (let i = 0; i < pos.count; i++) {
      const r = find(i);
      const box = boxes.get(r) || boxes.set(r, { lo: Infinity, hi: -Infinity, x: 0, n: 0 }).get(r);
      box.lo = Math.min(box.lo, pos.getY(i)); box.hi = Math.max(box.hi, pos.getY(i));
      box.x += pos.getX(i); box.n++;
    }
    // A strip of lashes straddles the middle of its eye. A brow sits
    // wholly above it.
    const owner = new Array(pos.count).fill(null);
    for (let i = 0; i < pos.count; i++) {
      const box = boxes.get(find(i)), side = box.x / box.n > 0 ? 'L' : 'R';
      if (box.lo < eyes[side].centre.y + eyes[side].radius * 0.2) owner[i] = side;
    }
    return owner;
  }

  function buildBrowTargets(geometry, eyes, lash) {
    const pos = geometry.attributes.position;
    const owner = geometry.index ? lashOwners(geometry, eyes) : [];
    const raise = new Float32Array(pos.count * 3), knit = new Float32Array(pos.count * 3);
    const blink = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), ax = Math.abs(x);
      if (owner[i]) {
        const d = lash[owner[i]]?.(x - eyes[owner[i]].centre.x);
        if (d) blink.set(d, i * 3);
        continue;
      }
      // The outer end of a brow lifts less than its arch.
      const lift = 1 - 0.3 * smooth(ax / 0.06);
      raise[i * 3 + 1] = 0.0040 * lift;
      raise[i * 3 + 2] = 0.0004;
      const inner = 1 - smooth(ax / 0.04);
      knit[i * 3] = -Math.sign(x) * 0.0015 * inner;
      knit[i * 3 + 1] = -0.0019 * inner;
      knit[i * 3 + 2] = 0.0003 * inner;
    }
    return { raise, knit, blink };
  }

  // Morph attributes are shared between dealers. Each dealer keeps its own
  // influences.
  function setTargets(mesh, names, attributes) {
    mesh.geometry.morphAttributes.position = attributes;
    mesh.geometry.morphTargetsRelative = true;
    mesh.updateMorphTargets();
    return Object.fromEntries(names.map((name) => [name, mesh.morphTargetDictionary[name]]));
  }
  const asAttributes = (names, arrays) => names.map((name) => {
    const attribute = new THREE.Float32BufferAttribute(arrays[name], 3);
    attribute.name = name;
    return attribute;
  });

  const shared = { body: null, brows: null, teethMaterial: null };
  const prepared = new WeakSet();

  // `group` must still be in its bind pose with an identity transform, as
  // it is inside buildCharacter(). Returns null when the model has no eyes
  // to work from.
  function install(group, bones) {
    let body = null, eyesMesh = null, brows = null;
    const beard = [];
    group.getObjectByName('Hair_Beard')?.traverse((o) => { if (o.isMesh) beard.push(o); });
    group.traverse((o) => {
      if (!o.isSkinnedMesh) return;
      const material = (o.material.name || '').toLowerCase();
      if (material.includes('eye')) eyesMesh = o;
      else if (/brow/i.test(o.name)) brows = o;
      else if (o.geometry.attributes.color) body = o;
    });
    if (!body || !eyesMesh || !bones.head || !eyesMesh.geometry.index) return null;
    group.updateMatrixWorld(true);
    const parts = eyeParts(eyesMesh.geometry, eyesMesh.matrixWorld);
    if (!parts) return null;

    // eyes
    const eyeRoot = new THREE.Group();
    eyeRoot.name = 'EyeRig';
    const eyes = {};
    for (const side of ['L', 'R']) {
      const pivot = new THREE.Group();
      pivot.name = 'Eye' + side;
      pivot.position.copy(parts[side].centre);
      pivot.rotation.order = 'YXZ';
      const ball = new THREE.Mesh(parts[side].geometry, eyesMesh.material);
      ball.name = 'Eyeball' + side;
      ball.receiveShadow = true;
      ball.userData.noShadow = true;   // too small to cast one worth a draw call
      pivot.add(ball);
      eyeRoot.add(pivot);
      eyes[side] = pivot;
    }
    group.add(eyeRoot);
    bones.head.attach(eyeRoot);
    eyesMesh.parent.remove(eyesMesh);

    // lids, jaw and lips
    if (!shared.body || shared.body.count !== body.geometry.attributes.position.count) {
      const built = buildBodyTargets(body, parts);
      shared.body = { ...built, attributes: asAttributes(BODY_TARGETS, built.arrays) };
    }
    const slot = setTargets(body, BODY_TARGETS, shared.body.attributes);
    // Each dealer has its own copy of the body geometry, and so of its
    // skin weights and colours. (A clone shares userData with its source,
    // so a flag there would not tell the copies apart.)
    if (!prepared.has(body.geometry)) {
      bindFace(body, shared.body.binding);
      shadeMouth(body, shared.body.shade);
      prepared.add(body.geometry);
    }
    if (shared.body.teeth) {
      shared.teethMaterial ??= new THREE.MeshStandardMaterial({ color: '#d8d2c4', roughness: 0.38, vertexColors: true, side: THREE.DoubleSide });
      const teeth = new THREE.Mesh(shared.body.teeth, shared.teethMaterial);
      teeth.name = 'Teeth';
      teeth.userData.noShadow = true;
      eyeRoot.add(teeth);
    }
    const skin = body.morphTargetInfluences;

    // brows
    let browSlot = null;
    if (brows) {
      if (!brows.geometry.morphAttributes.position) {
        shared.brows = asAttributes(BROW_TARGETS, buildBrowTargets(brows.geometry, parts, shared.body.lash));
        setTargets(brows, BROW_TARGETS, shared.brows);
      } else brows.updateMorphTargets();
      browSlot = brows.morphTargetDictionary;
    }

    if (shared.body.mouth) {
      beard.forEach((mesh) => {
        if (mesh.geometry.morphAttributes.position) return mesh.updateMorphTargets();
        setTargets(mesh, BEARD_TARGETS, asAttributes(BEARD_TARGETS, buildBeardTargets(mesh, shared.body.mouth)));
      });
    }

    return {
      body, brows, beard, eyeRoot, eyes,
      eyeCentre: { L: parts.L.centre.clone(), R: parts.R.centre.clone() },
      canBlink: shared.body.blinks, canSpeak: !!shared.body.mouth,
      // yaw turns the eye toward the dealer's own left, pitch turns it down
      aim(side, yaw, pitch) { eyes[side].rotation.set(pitch, yaw, 0); },
      lids(closed) {
        skin[slot.blink] = closed;
        if (browSlot) brows.morphTargetInfluences[browSlot.blink] = closed;
      },
      mouth(open, round = 0, smile = 0) {
        skin[slot.jaw] = open; skin[slot.round] = round; skin[slot.smile] = smile;
        for (const { morphTargetInfluences: hair } of beard) if (hair) { hair[0] = open; hair[1] = smile; hair[2] = round; }
      },
      brow(raise, knit = 0) {
        if (!browSlot) return;
        brows.morphTargetInfluences[browSlot.raise] = raise;
        brows.morphTargetInfluences[browSlot.knit] = knit;
      },
      get values() {
        return { blink: skin[slot.blink], jaw: skin[slot.jaw], round: skin[slot.round], smile: skin[slot.smile] };
      },
    };
  }

  C.face = { install, BODY_TARGETS, BROW_TARGETS, JAW_ANGLE, EYE_CLEAR, shared };
})();
