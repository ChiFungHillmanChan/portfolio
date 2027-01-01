// Small, reusable modelling tools for the film set and the six articulated
// actors. Dimensions use floor coordinates (x, z, height). Bake repeated
// solids into indexed buffers per rigid part rather than draw every tile.
export const tau = Math.PI * 2;
export const clamp = x => Math.max(0, Math.min(1, x));
export const ease = x => {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
};
export function random(seed = 73) {
  let state = seed;
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
}

export function surface(T, w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d'), w, h);
  const map = new T.CanvasTexture(canvas);
  map.encoding = T.sRGBEncoding;
  map.anisotropy = 4;
  return map;
}

export function group(T, parent, name, x = 0, z = 0, h = 0) {
  const model = new T.Group();
  model.name = name;
  model.position.set(x, h, z);
  parent.add(model);
  return model;
}

// Three points per corner. Share all 24 vertices between faces, edges
// and corner triangles so hundreds of small bevels stay cheap on mobile.
function softenedBox(T, w, d, h, radius) {
  const r = Math.min(radius, Math.min(w, d, h) * 0.49);
  const extent = [w / 2, h / 2, d / 2],
    xyz = [],
    normals = [],
    index = [];
  const a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3();
  function face(...vertices) {
    a.fromArray(xyz, vertices[0] * 3);
    b.fromArray(xyz, vertices[1] * 3).sub(a);
    c.fromArray(xyz, vertices[2] * 3).sub(a);
    if (b.cross(c).dot(a) < 0) vertices.reverse();
    index.push(vertices[0], vertices[1], vertices[2]);
    if (vertices.length === 4) index.push(vertices[0], vertices[2], vertices[3]);
  }
  for (let corner = 0; corner < 8; corner++) {
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < 3; k++) {
        const sign = corner & (1 << k) ? 1 : -1;
        xyz.push((extent[k] - (k === j ? 0 : r)) * sign);
        normals.push(k === j ? sign : 0);
      }
    face(corner * 3, corner * 3 + 1, corner * 3 + 2);
  }
  for (let j = 0; j < 3; j++) {
    const u = (j + 1) % 3,
      v = (j + 2) % 3,
      x = 1 << u,
      y = 1 << v;
    for (const i of [0, 1 << j]) {
      face(3 * i + j, 3 * (i + x) + j, 3 * (i + x + y) + j, 3 * (i + y) + j);
    }
    for (const i of [0, x, y, x + y]) {
      const k = i + (1 << j);
      face(3 * i + u, 3 * i + v, 3 * k + v, 3 * k + u);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(xyz, 3));
  geo.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
  geo.setIndex(index);
  return geo;
}

function mist(T) {
  const map = surface(T, 96, 96, c => {
    const soft = c.createRadialGradient(48, 48, 0, 48, 48, 48);
    for (const [p, f] of [
      [0, 0.89],
      [0.21, 0.46],
      [0.58, 0.11],
      [1, 0],
    ])
      soft.addColorStop(p, `rgba(255,255,255,${f})`);
    c.fillStyle = soft;
    c.fillRect(0, 0, 96, 96);
  });
  return new T.MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
  });
}

export function workshop(T) {
  const shapes = new Map(),
    colors = new Map();
  const solid = new T.MeshLambertMaterial({ vertexColors: true });
  const lit = new T.MeshBasicMaterial({ vertexColors: true });
  let haze;
  const identity = new T.Quaternion();
  const up = new T.Vector3(0, 1, 0);
  const position = new T.Vector3(),
    scale = new T.Vector3(),
    q = new T.Quaternion();
  const vector = new T.Vector3(),
    normal = new T.Vector3(),
    rot = new T.Euler();
  const matrix = new T.Matrix4(),
    normals = new T.Matrix3();
  const cached = (key, fn) => {
    if (!shapes.has(key)) shapes.set(key, fn());
    return shapes.get(key);
  };
  const tint = hex => {
    if (!colors.has(hex)) colors.set(hex, new T.Color(hex).convertSRGBToLinear());
    return colors.get(hex);
  };
  const cube = cached('cube', () => new T.BoxGeometry());
  const ball = (n, m) => cached(`sphere${n}:${m}`, () => new T.SphereGeometry(1, n, m));

  function batch(parent, name = 'set', shadows = true) {
    const store = () => ({ points: [], directions: [], rgb: [], faces: [] });
    const matte = store(),
      lamps = store();
    const flares = [];
    const transforms = [];
    let transform;
    function local(x, z, h, yaw, draw, pitch = 0) {
      const frame = new T.Matrix4().makeRotationY(yaw);
      if (pitch) frame.multiply(new T.Matrix4().makeRotationX(pitch));
      frame.setPosition(x, h, z);
      transforms.push(transform);
      if (transform) frame.premultiply(transform);
      transform = frame;
      draw();
      transform = transforms.pop();
    }
    function add(geo, x, z, h, sx, sz, sy, color, orientation) {
      const glow = typeof color === 'string' && color[0] === '+';
      const c = tint(glow ? color.slice(1) : color);
      const { points, directions, rgb, faces } = glow ? lamps : matte;
      const offset = points.length / 3;
      const {
        attributes: { position: vertices, normal: ns },
        index,
      } = geo;
      matrix.compose(position.set(x, h, z), orientation || identity, scale.set(sx, sy, sz));
      if (transform) matrix.premultiply(transform);
      normals.getNormalMatrix(matrix);
      for (let j = 0; j < vertices.count; j++) {
        vector.fromBufferAttribute(vertices, j).applyMatrix4(matrix);
        normal.fromBufferAttribute(ns, j).applyNormalMatrix(normals);
        points.push(vector.x, vector.y, vector.z);
        directions.push(normal.x, normal.y, normal.z);
        rgb.push(c.r, c.g, c.b);
      }
      if (index) {
        for (const n of index.array) faces.push(offset + n);
      } else {
        for (let n = 0; n < vertices.count; n++) faces.push(offset + n);
      }
    }
    function box(x, z, h, w, d, height, color, bevel = 0, yaw = 0, pitch = 0, roll = 0) {
      const rotation = q.setFromEuler(rot.set(pitch, yaw, roll, 'YXZ'));
      if (bevel) {
        const shape = cached(`box${w}/${d}/${height}/${bevel}`, () => softenedBox(T, w, d, height, bevel));
        add(shape, x, z, h, 1, 1, 1, color, rotation);
      } else add(cube, x, z, h, w, d, height, color, rotation);
    }
    function oval(x, z, h, rx, rz, ry, color, yaw = 0, pitch = 0, roll = 0, n = 10) {
      add(
        ball(n, Math.max(4, Math.round(n * 0.58))),
        x,
        z,
        h,
        rx,
        rz,
        ry,
        color,
        q.setFromEuler(rot.set(pitch, yaw, roll, 'YXZ'))
      );
    }
    function cylinder(bottom, top, segments) {
      return cached(`tube${top / bottom}:${segments}`, () => new T.CylinderGeometry(top / bottom, 1, 1, segments));
    }
    function drum(x, z, h, r, height, color, top = r, segments = 16, pitch = 0, roll = 0) {
      add(cylinder(r, top, segments), x, z, h, r, r, height, color, q.setFromEuler(rot.set(pitch, 0, roll)));
    }
    function rod(x, z, h, x1, z1, h1, r, color, r1 = r, sides = 7) {
      vector.set(x1 - x, h1 - h, z1 - z);
      const len = vector.length();
      if (len < 0.001) return;
      q.setFromUnitVectors(up, vector.normalize());
      add(cylinder(r, r1, sides), (x + x1) / 2, (z + z1) / 2, (h + h1) / 2, r, r, len, color, q);
    }
    // A sequence of elliptical cross-sections (height, radii, z offset).
    // Share the ring vertices for smooth normals along the silhouette.
    function form(profile, color, sides = 16) {
      const xyz = [],
        index = [];
      for (let j = 0; j < profile.length; j++) {
        const [y, rx, rz, z = 0] = profile[j];
        for (let k = 0; k < sides; k++) {
          const a = (k * tau) / sides;
          xyz.push(rx * Math.sin(a), y, z + rz * Math.cos(a));
          if (!j) continue;
          const i = (j - 1) * sides + k,
            next = (j - 1) * sides + ((k + 1) % sides);
          index.push(i, next, i + sides, next, next + sides, i + sides);
        }
      }
      const geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.Float32BufferAttribute(xyz, 3));
      geo.setIndex(index);
      geo.computeVertexNormals();
      add(geo, 0, 0, 0, 1, 1, 1, color);
    }
    function hoop(x, z, h, r, tube, color, pitch = Math.PI / 2, yaw = 0, n = 24) {
      const geo = cached(`hoop${tube / r}:${n}`, () => new T.TorusGeometry(1, tube / r, 6, n));
      add(geo, x, z, h, r, r, r, color, q.setFromEuler(rot.set(pitch, yaw, 0, 'YXZ')));
    }
    function panel(x, z, h, w, height, image, pitch = 0, yaw = 0, transparent = false) {
      const material = new T.MeshBasicMaterial({ map: image, transparent, depthWrite: !transparent });
      const mesh = new T.Mesh(new T.PlaneGeometry(w, height), material);
      mesh.name = name + ' print';
      mesh.position.set(x, h, z);
      mesh.rotation.set(pitch, yaw, 0, 'YXZ');
      if (transform) mesh.applyMatrix4(transform);
      parent.add(mesh);
      return mesh;
    }
    function glow(x, z, h, r, color) {
      const p = new T.Vector3(x, h, z);
      if (transform) p.applyMatrix4(transform);
      flares.push({ p, r, c: tint(color) });
    }
    function finish() {
      for (const { points, directions, rgb, faces } of [matte, lamps]) {
        if (!faces.length) continue;
        const geo = new T.BufferGeometry();
        geo.setAttribute('position', new T.Float32BufferAttribute(points, 3));
        geo.setAttribute('normal', new T.Float32BufferAttribute(directions, 3));
        geo.setAttribute('color', new T.Float32BufferAttribute(rgb, 3));
        geo.setIndex(faces);
        const mesh = new T.Mesh(geo, points === lamps.points ? lit : solid);
        mesh.name = name;
        mesh.castShadow = mesh.receiveShadow = shadows && points === matte.points;
        parent.add(mesh);
      }
      if (flares.length) {
        const geo = new T.PlaneGeometry(1, 1);
        const mesh = new T.InstancedMesh(geo, (haze ??= mist(T)), flares.length);
        // The same soft spill is visible from the elevated and street views.
        // Depth testing lets a passing actor eclipse it.
        mesh.name = name + ' glow';
        for (const [j, { p, r, c }] of flares.entries()) {
          matrix
            .makeRotationX(-0.8)
            .scale(scale.set(r * 2, r * 2, 1))
            .setPosition(p);
          mesh.setMatrixAt(j, matrix);
          mesh.setColorAt(j, c);
        }
        parent.add(mesh);
      }
      return parent;
    }
    return { box, oval, drum, rod, hoop, form, panel, glow, local, finish };
  }
  return { batch };
}

export function disposeTree(root) {
  const resources = new Set();
  root.traverse(node => {
    if (node.isInstancedMesh) resources.add(node);
    if (node.geometry) resources.add(node.geometry);
    if (!node.material) return;
    resources.add(node.material);
    if (node.material.map) resources.add(node.material.map);
  });
  resources.forEach(resource => resource.dispose());
}
