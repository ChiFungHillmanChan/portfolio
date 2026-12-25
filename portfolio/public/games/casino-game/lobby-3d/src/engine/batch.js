(() => {
  const C = (globalThis.CASINO ??= {});

  // Every mesh costs the processor a submission, whatever its size. The
  // room is built from a few thousand small parts, so whatever never moves
  // is baked together here once it stands in its place: one mesh for each
  // look. The builders stay as they are, and the tests see their parts.
  //
  // Anything that moves, hides or changes its colour later must carry
  // `userData.live`, on itself or on a parent. A live group whose parts
  // only move together says 'rigid', and is baked as a thing of its own.
  // tests/batch.test.mjs plays every action at every station and fails on
  // a part that forgot it.

  // One material paints everything. The colour, roughness and metalness of
  // each part travel with its vertices, so nothing is averaged, and so does
  // the number of its print: 0 for none, or a layer of the sheet below.
  const FINISH = {
    vertex: ['attribute vec3 finish;\nvarying vec3 vFinish;\n', '\nvFinish = finish;\n'],
    fragment: 'precision highp sampler2DArray;\nuniform sampler2DArray prints;\nvarying vec3 vFinish;\n',
    map: `vec4 printed = texture( prints, vec3( vUv, max( floor( vFinish.z - 0.5 ), 0.0 ) ) );
      if ( vFinish.z > 0.5 ) diffuseColor.rgb *= printed.rgb;`,
  };

  // Wood grain, plaques, the edges of chips: small prints on one sheet.
  const SHEET = 256;
  const sheet = { maps: [], uniform: { value: null }, drawn: 0 };
  const fits = (map) => map.image?.getContext && map.image.width <= SHEET && map.image.height <= SHEET
    && map.encoding === THREE.sRGBEncoding && map.flipY && map.center.x === 0 && map.center.y === 0;
  function layerOf(map) {
    let at = sheet.maps.findIndex(other => other.image === map.image);
    if (at < 0) at = sheet.maps.push(map) - 1;
    return at + 1;
  }
  // Prints are collected while the room is built and laid out once.
  function printSheet() {
    if (sheet.drawn === sheet.maps.length) return;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SHEET;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    sheet.uniform.value?.dispose();
    sheet.uniform.value = layered(SHEET, SHEET, sheet.maps.map(({ image }) => () => {
      ctx.clearRect(0, 0, SHEET, SHEET);
      ctx.drawImage(image, 0, 0, SHEET, SHEET);
      return ctx.getImageData(0, 0, SHEET, SHEET).data;
    }), sheet.maps[0]);
    sheet.uniform.value.wrapS = sheet.uniform.value.wrapT = THREE.RepeatWrapping;
    sheet.drawn = sheet.maps.length;
  }

  const paints = new Map();
  function paint(side) {
    if (paints.has(side)) return paints.get(side);
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, side });
    material.name = 'paint';
    // three only passes coordinates to a material that has a map.
    material.defines = { ...material.defines, USE_UV: '' };
    material.onBeforeCompile = (shader) => {
      shader.uniforms.prints = sheet.uniform;
      shader.vertexShader = FINISH.vertex[0] + shader.vertexShader
        .replace('#include <begin_vertex>', '#include <begin_vertex>' + FINISH.vertex[1]);
      shader.fragmentShader = FINISH.fragment + shader.fragmentShader
        .replace('#include <map_fragment>', FINISH.map)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vFinish.x;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vFinish.y;');
    };
    material.customProgramCacheKey = () => 'paint';
    paints.set(side, material);
    return material;
  }
  const lights = new Map();   // unlit strips, by side and fog
  function unlit(side, fog) {
    const key = side + ':' + fog;
    if (!lights.has(key)) lights.set(key, new THREE.MeshBasicMaterial({ vertexColors: true, side, fog }));
    return lights.get(key);
  }

  const untouched = THREE.Material.prototype.onBeforeCompile;
  const solid = (m) => !m.transparent && m.opacity === 1 && m.alphaTest === 0 && !m.wireframe && m.visible
    && m.depthTest && m.depthWrite && m.colorWrite && !m.polygonOffset && m.blending === THREE.NormalBlending
    && m.onBeforeCompile === untouched && !m.vertexColors && !m.flatShading && m.toneMapped
    && (m.type === 'MeshStandardMaterial' || m.type === 'MeshBasicMaterial');
  const textures = (m) => Object.values(m).filter(value => value?.isTexture);
  const dark = (m) => !m.emissive || m.emissiveIntensity === 0 || m.emissive.getHex() === 0;

  // Two materials with the same key draw the same picture.
  function lookOf(m) {
    if (!solid(m)) return null;
    const maps = textures(m);
    if (!maps.length && m.type === 'MeshBasicMaterial') return `unlit:${m.side}:${m.fog}`;
    if (dark(m) && m.fog && m.type === 'MeshStandardMaterial' && (!maps.length || (maps.length === 1 && maps[0] === m.map && fits(m.map)))) return `paint:${m.side}`;
    return [m.type, ...Object.keys(m).filter(key => !['uuid', 'id', 'name', 'userData', 'version'].includes(key)).map((key) => {
      const value = m[key];
      if (value?.isTexture) return key + value.uuid;
      if (value?.isColor || value?.isVector2) return key + value.toArray();
      return typeof value === 'object' && value !== null ? '' : key + value;
    })].join();
  }

  // ---------- baking ----------
  const normalMatrix = new THREE.Matrix3();
  // Half a million corners pass through here while the player waits at the
  // door, so read plain arrays.
  function numbers(attribute) {
    if (!attribute.isInterleavedBufferAttribute && !attribute.normalized) return attribute.array;
    const list = new Float32Array(attribute.count * 3);
    for (let i = 0; i < attribute.count; i++) list.set([attribute.getX(i), attribute.getY(i), attribute.getZ(i)], i * 3);
    return list;
  }

  // parts: [{ geometry, matrix, material, start, count }]
  function bake(parts, look) {
    let vertices = 0, indices = 0;
    for (const part of parts) { vertices += part.geometry.attributes.position.count; indices += part.count; }
    const painted = look.startsWith('paint'), coloured = painted || look.startsWith('unlit');
    const position = new Float32Array(vertices * 3), normal = new Float32Array(vertices * 3);
    const uv = parts.some(({ material }) => material.map) ? new Float32Array(vertices * 2) : null;
    const color = coloured ? new Float32Array(vertices * 3) : null, finish = painted ? new Float32Array(vertices * 3) : null;
    const index = vertices > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
    let at = 0, to = 0;
    for (const { geometry, matrix, material, start, count } of parts) {
      const source = geometry.attributes, { map } = material;
      const layer = painted && map ? layerOf(map) : 0;
      if (layer) map.updateMatrix();
      // The sheet repeats. A print that should end at its edge stops half
      // a dot short of it.
      const rim = 0.5 / SHEET, turn = layer ? map.matrix.elements : null;
      const endS = layer && map.wrapS !== THREE.RepeatWrapping, endT = layer && map.wrapT !== THREE.RepeatWrapping;
      const print = uv && source.uv && (layer || !painted) ? source.uv : null;
      const m = matrix.elements, n = normalMatrix.getNormalMatrix(matrix).elements;
      const corners = numbers(source.position), facing = numbers(source.normal);
      const { r = 0, g = 0, b = 0 } = material.color ?? {}, { roughness, metalness } = material;
      for (let i = 0; i < source.position.count; i++) {
        const from = i * 3, into = (at + i) * 3;
        let x = corners[from], y = corners[from + 1], z = corners[from + 2];
        position[into] = m[0] * x + m[4] * y + m[8] * z + m[12];
        position[into + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
        position[into + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        for (let k = 0; k < 3; k++) {
          const value = position[into + k];
          if (value < low[k]) low[k] = value;
          if (value > high[k]) high[k] = value;
        }
        x = facing[from]; y = facing[from + 1]; z = facing[from + 2];
        const nx = n[0] * x + n[3] * y + n[6] * z, ny = n[1] * x + n[4] * y + n[7] * z, nz = n[2] * x + n[5] * y + n[8] * z;
        const size = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        normal[into] = nx / size; normal[into + 1] = ny / size; normal[into + 2] = nz / size;
        if (print) {
          let u = print.getX(i), w = print.getY(i);
          if (turn) {
            [u, w] = [turn[0] * u + turn[3] * w + turn[6], turn[1] * u + turn[4] * w + turn[7]];
            if (endS) u = Math.min(1 - rim, Math.max(rim, u));
            if (endT) w = Math.min(1 - rim, Math.max(rim, w));
          }
          uv[(at + i) * 2] = u; uv[(at + i) * 2 + 1] = w;
        }
        if (color) { color[into] = r; color[into + 1] = g; color[into + 2] = b; }
        if (finish) { finish[into] = roughness; finish[into + 1] = metalness; finish[into + 2] = layer; }
      }
      // A mirrored part would come out with its faces turned inwards.
      const flip = matrix.determinant() < 0, order = geometry.index?.array;
      for (let i = 0; i < count; i += 3) {
        for (let k = 0; k < 3; k++) {
          const from = start + i + (flip ? 2 - k : k);
          index[to++] = at + (order ? order[from] : from);
        }
      }
      at += source.position.count;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    if (uv) geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (color) geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
    if (finish) geometry.setAttribute('finish', new THREE.BufferAttribute(finish, 3));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    const middle = new THREE.Vector3(...low.map((value, k) => (value + high[k]) / 2));
    geometry.boundingSphere = new THREE.Sphere(middle, middle.distanceTo(new THREE.Vector3(...high)));
    return geometry;
  }
  function materialFor(look, first) {
    if (look.startsWith('paint')) return paint(first.side);
    if (look.startsWith('unlit')) return unlit(first.side, first.fog);
    return first;
  }

  // The pieces of a mesh with one material each, or null if any of them
  // cannot be baked.
  function pieces(mesh) {
    const { geometry, material } = mesh;
    const total = geometry.index?.count ?? geometry.attributes.position?.count;
    if (!total || !geometry.attributes.normal || geometry.drawRange.count !== Infinity) return null;
    if (Object.keys(geometry.morphAttributes).length) return null;
    const list = Array.isArray(material)
      ? geometry.groups.map(({ start, count, materialIndex }) => ({ start, count, material: material[materialIndex] }))
      : [{ start: 0, count: total, material }];
    for (const piece of list) {
      if (!piece.material || !(piece.look = lookOf(piece.material))) return null;
    }
    return list.length ? list : null;
  }

  // Small rows (legs, studs, dividers) are cheaper baked than instanced.
  const ROW = 9000;
  const held = (node) => node.userData.live || node.userData.rig || node.userData.baked;

  // Bakes what stands still under `root` and freezes the rest of it.
  function still(root) {
    if (root.userData.rig) return { taken: 0, baked: [] };
    root.updateWorldMatrix(true, true);
    const home = root.matrixWorld.clone().invert(), shadows = !C.app?.IS_MOBILE;
    const buckets = new Map(), taken = [], quiet = [], rigid = [], place = new THREE.Matrix4();
    (function visit(node, detail) {
      if (node !== root && (held(node) || !node.visible || C.app?.isPickable?.(node))) {
        if (node.userData.live === 'rigid') rigid.push(node);
        return;
      }
      if (node.isLight || node.isCamera || node.isBone) return;
      if (node !== root) quiet.push(node);
      detail ||= node !== root && !!node.userData.closeDetail;
      for (const child of node.children) visit(child, detail);
      if (!node.isMesh || node.isSkinnedMesh || node === root || node.renderOrder !== 0) return;
      const list = pieces(node);
      if (!list) return;
      const triangles = list.reduce((sum, piece) => sum + piece.count / 3, 0);
      if (node.isInstancedMesh && (triangles * node.count > ROW || node.instanceColor)) return;
      const local = home.clone().multiply(node.matrixWorld);
      for (const piece of list) {
        const key = [piece.look, detail, shadows && node.castShadow, shadows && node.receiveShadow].join('|');
        if (!buckets.has(key)) buckets.set(key, { look: piece.look, detail, cast: node.castShadow, receive: node.receiveShadow, parts: [] });
        const { parts } = buckets.get(key), { start, count, material } = piece;
        for (let i = 0; i < (node.isInstancedMesh ? node.count : 1); i++) {
          const matrix = local.clone();
          if (node.isInstancedMesh) { node.getMatrixAt(i, place); matrix.multiply(place); }
          parts.push({ geometry: node.geometry, matrix, material, start, count });
        }
      }
      taken.push(node);
    })(root, false);

    rigid.forEach(still);
    for (const node of taken) {
      // A baked part may still carry one that is not.
      if (node.children.length) {
        const mount = new THREE.Group();
        mount.name = node.name; mount.matrixAutoUpdate = false;
        mount.matrix.copy(node.matrix); mount.matrix.decompose(mount.position, mount.quaternion, mount.scale);
        node.parent.add(mount);
        mount.add(...node.children.slice());
      }
      node.removeFromParent();
    }
    // Their matrices are final. Only what is live keeps composing its own.
    for (const node of quiet) if (node.parent) { node.updateMatrix(); node.matrixAutoUpdate = false; }
    const baked = [];
    for (const { look, detail, cast, receive, parts } of buckets.values()) {
      const mesh = new THREE.Mesh(bake(parts, look), materialFor(look, parts[0].material));
      mesh.name = 'baked';
      mesh.castShadow = cast; mesh.receiveShadow = receive;
      mesh.userData.baked = true;
      if (detail) mesh.userData.closeDetail = true;
      mesh.matrixAutoUpdate = false;
      root.add(mesh);
      baked.push(mesh);
    }
    root.updateMatrixWorld(true);
    return { taken: taken.length, baked };
  }

  // ---------- chips ----------
  // A bank holds a pile of every denomination. The prints go into one
  // layered texture, so that all of its piles are a single instanced mesh.
  let prints = null;
  function layers(maps) {
    const { width, height } = maps[0].image;
    return layered(width, height, maps.map(({ image }) => () => image.getContext('2d').getImageData(0, 0, width, height).data), maps[0]);
  }
  function layered(width, height, pictures, like) {
    const maps = pictures, data = new Uint8Array(width * height * 4 * maps.length);
    pictures.forEach((picture, i) => data.set(picture(), i * width * height * 4));
    // A canvas is uploaded upside down; an array has to be turned by hand.
    const row = new Uint8Array(width * 4);
    for (let layer = 0; layer < maps.length; layer++) {
      for (let y = 0; y < height >> 1; y++) {
        const a = (layer * height + y) * width * 4, b = (layer * height + height - 1 - y) * width * 4;
        row.set(data.subarray(a, a + width * 4)); data.copyWithin(a, b, b + width * 4); data.set(row, b);
      }
    }
    const texture = new THREE.DataArrayTexture(data, width, height, maps.length);
    texture.encoding = like.encoding; texture.anisotropy = like.anisotropy;
    texture.minFilter = THREE.LinearMipmapLinearFilter; texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = true; texture.needsUpdate = true;
    // The graphics card keeps its own copy. A phone has better uses for ours.
    texture.onUpdate = () => { texture.image.data = null; texture.onUpdate = null; };
    return texture;
  }
  function printed(source, texture) {
    const material = new THREE.MeshStandardMaterial({ roughness: source.roughness, metalness: source.metalness });
    // three only passes coordinates to a material that has a map.
    material.defines = { ...material.defines, USE_UV: '' };
    material.onBeforeCompile = (shader) => {
      shader.uniforms.prints = { value: texture };
      shader.uniforms.uvTransform = { value: new THREE.Matrix3() };
      shader.vertexShader = 'attribute float print;\nvarying float vPrint;\n' + shader.vertexShader
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPrint = print;\n');
      shader.fragmentShader = 'precision highp sampler2DArray;\nuniform sampler2DArray prints;\nvarying float vPrint;\n' + shader.fragmentShader
        .replace('#include <map_fragment>', 'diffuseColor *= texture( prints, vec3( vUv, floor( vPrint + 0.5 ) ) );');
    };
    material.customProgramCacheKey = () => 'prints';
    return material;
  }

  function piles(root) {
    const stocks = [];
    root.traverse((node) => {
      if (!node.isInstancedMesh || !Array.isArray(node.material) || node.material.length !== 2) return;
      for (let up = node; up !== root; up = up.parent) if (up.userData.live || !up.visible) return;
      if (node.material.every(m => C.chips.isShared(m))) stocks.push(node);
    });
    const { geometry } = stocks[0] ?? {};
    const same = stocks.filter(stock => stock.geometry === geometry && !!stock.userData.closeDetail === !!stocks[0].userData.closeDetail);
    if (same.length < 3) return null;
    root.updateWorldMatrix(true, true);
    if (!prints) {
      const values = Object.keys(C.chips.CHIP_COLORS).map(Number), chips = values.map(value => C.chips.makeChip(value));
      prints = { values, materials: [0, 1].map(i => printed(chips[0].material[i], layers(chips.map(chip => chip.material[i].map)))) };
    }
    const home = root.matrixWorld.clone().invert(), chips = [];
    for (const stock of same) {
      const local = home.clone().multiply(stock.matrixWorld), print = prints.values.indexOf(stock.userData.value);
      for (let i = 0; i < stock.count; i++) {
        const matrix = new THREE.Matrix4();
        stock.getMatrixAt(i, matrix);
        chips.push({ matrix: matrix.premultiply(local), print });
      }
    }
    // Only the last chip of a pile shows its face.
    const seat = ({ matrix: { elements: e } }, up = 0) => [e[12], e[13] + up, e[14]].map(value => Math.round(value * 2000)).join();
    const covered = new Set(chips.map(chip => seat(chip, -C.chips.CHIP_H)));
    const made = [chips, chips.filter(chip => !covered.has(seat(chip)))].map((list, slot) => {
      const shape = geometry.clone(), { start, count } = geometry.groups[slot];
      shape.clearGroups();
      shape.setIndex(Array.from(geometry.index.array.slice(start, start + count)));
      shape.setAttribute('print', new THREE.InstancedBufferAttribute(Float32Array.from(list, chip => chip.print), 1));
      const all = new THREE.InstancedMesh(shape, prints.materials[slot], list.length);
      list.forEach((chip, i) => all.setMatrixAt(i, chip.matrix));
      all.name = slot ? 'baked-chip-faces' : 'baked-chip-edges';
      all.castShadow = same[0].castShadow; all.receiveShadow = same[0].receiveShadow;
      if (same[0].userData.closeDetail) all.userData.closeDetail = true;
      all.userData.baked = true; all.matrixAutoUpdate = false;
      root.add(all);
      all.updateMatrixWorld(true);
      return all;
    });
    same.forEach(stock => stock.removeFromParent());
    return made;
  }

  // ---------- clothes ----------
  // The hair, collars, cuffs, links, buttons and tie of a dealer hang on a
  // dozen bones. Together they become one garment that bends with them.
  // Called on a character that still stands in its bind pose.
  const garments = new Map();
  function dress(group, body, key) {
    group.updateMatrixWorld(true);
    const wear = [];
    group.traverse((node) => {
      if (!node.isMesh || node === body || !node.visible || !node.geometry.attributes.normal) return;
      if (node.morphTargetInfluences?.length || Array.isArray(node.material)) return;
      if (node.material.map || !lookOf(node.material)?.startsWith('paint')) return;   // the sheet is already printed
      if (!node.isSkinnedMesh || node.skeleton === body.skeleton) wear.push(node);
    });
    if (wear.length < 2) return null;
    const { skeleton } = body, bones = [], inverses = [];
    const slotOf = (bone) => {
      let slot = bones.indexOf(bone);
      if (slot < 0) {
        slot = bones.push(bone) - 1;
        const own = skeleton.bones.indexOf(bone);
        inverses.push(own < 0 ? bone.matrixWorld.clone().invert() : skeleton.boneInverses[own].clone());
      }
      return slot;
    };
    // Walked in the same order for every dealer, so that a cached garment
    // finds its bones in the same slots.
    const joints = wear.map((node) => {
      if (!node.isSkinnedMesh) return slotOf(node.parent);
      const { skinIndex, skinWeight } = node.geometry.attributes, slots = new Map();
      for (let i = 0; i < skinIndex.array.length; i++) {
        const own = skinIndex.array[i];
        if (skinWeight.array[i] > 0 && !slots.has(own)) slots.set(own, slotOf(skeleton.bones[own]));
      }
      return slots;
    });
    if (!garments.has(key)) {
      const parts = wear.map((node, i) => {
        // A rigid part is laid where its bone will carry it from.
        const matrix = node.isSkinnedMesh ? node.bindMatrix.clone()
          : inverses[joints[i]].clone().invert().multiply(node.parent.matrixWorld.clone().invert()).multiply(node.matrixWorld);
        return { geometry: node.geometry, matrix, material: node.material, start: 0,
          count: node.geometry.index?.count ?? node.geometry.attributes.position.count };
      });
      const geometry = bake(parts, 'paint'), total = geometry.attributes.position.count;
      const skinIndex = new Uint8Array(total * 4), skinWeight = new Float32Array(total * 4);
      let at = 0;
      wear.forEach((node, n) => {
        const source = node.geometry.attributes;
        for (let i = 0; i < source.position.count; i++, at++) {
          if (!node.isSkinnedMesh) { skinIndex[at * 4] = joints[n]; skinWeight[at * 4] = 1; continue; }
          for (let k = 0; k < 4; k++) {
            const weight = source.skinWeight.array[i * 4 + k];
            if (!(weight > 0)) continue;
            skinIndex[at * 4 + k] = joints[n].get(source.skinIndex.array[i * 4 + k]);
            skinWeight[at * 4 + k] = weight;
          }
        }
      });
      geometry.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
      geometry.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
      garments.set(key, geometry);
    }
    const garment = new THREE.SkinnedMesh(garments.get(key), paint(THREE.DoubleSide));
    garment.name = 'Garment';
    garment.castShadow = garment.receiveShadow = true;
    garment.frustumCulled = false;   // three would test the bind pose
    group.add(garment);
    garment.updateMatrixWorld(true);
    garment.bind(new THREE.Skeleton(bones, inverses), new THREE.Matrix4());
    wear.forEach(node => node.removeFromParent());
    return garment;
  }

  C.batch = { still, piles, dress, lookOf, printSheet };
})();
