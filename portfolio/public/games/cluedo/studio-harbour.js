import { SIDE, at, hatch, passageEnds } from './studio-layout.js';
import { group, surface } from './studio-craft.js';

const bronze = '#87613c',
  copper = '#c87736',
  varnish = '#4f2224',
  ivory = '#efdaa4';
const glow = '+#ffba62',
  pearl = '+#ffe6a4',
  jade = '#09634e',
  red = '#b32720';

// Slate setts under the raised walking paths. One continuous layout of
// joints across all terraces keeps the fragment count low on phones.
export function slate(T, rng) {
  const map = surface(T, 512, 512, c => {
    c.fillStyle = '#101625';
    c.fillRect(0, 0, 512, 512);
    const colors = ['#162939', '#24303b', '#1c3141', '#192635', '#253642', '#293444'];
    for (let y = 0; y < 512; y += 32) {
      for (let x = -32 * ((y / 32) % 2); x < 512; x += 64) {
        c.fillStyle = colors[Math.floor(rng() * colors.length)];
        c.fillRect(x + 1, y + 1, 62.9, 30.8);
        c.fillStyle = '#496173';
        c.fillRect(x + 1, y + 1, 61, 1);
        c.fillStyle = '#0e1929';
        c.fillRect(x + 1, y + 30, 62, 1.75);
      }
    }
    for (let k = 0; k < 11000; k++) {
      c.fillStyle = k % 2 ? '#11142163' : '#62a4be27';
      c.fillRect(rng() * 512, rng() * 512, rng() * 5, 0.79);
    }
  });
  map.wrapS = map.wrapT = T.RepeatWrapping;
  const mat = new T.MeshLambertMaterial({ map });
  return (parent, x, z, h, w, d) => {
    const geo = new T.PlaneGeometry(w, d);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, (x + w * (uv.getX(i) - 0.5)) / 260, (z + d * (uv.getY(i) - 0.5)) / 260);
    }
    const mesh = new T.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, h, z);
    mesh.receiveShadow = true;
    parent.add(mesh);
  };
}

function boats(b) {
  const { local, box, drum, rod, oval, hoop } = b;
  function deck(x, z, h, w, d, c) {
    box(x, z, h, w, d, 4.6, c);
    for (const s of [-1, 1]) oval(x + (s * w) / 2, z, h, d * 0.47, d * 0.51, 2.4, c, 0, 0, 0, 12);
  }
  function wake(width) {
    for (const s of [-1, 1])
      for (let k = 0; k < 4; k++) {
        const x = width * (k / 4 - 0.32);
        box(x, s * (33 + 3 * Math.sin(k)), 0.58, 16 + 5 * k, 2, 1, '+#448698', 0, s * 0.07);
        box(x - 23, s * (40 - 3 * Math.sin(k)), 0.58, 8 + 2 * k, 1, 1, '+#58959c', 0, s * 0.04);
      }
  }
  // A double-ended green and ivory harbour ferry moored beside the market.
  local(136, 1392, -82, -0.138, () => {
    wake(153);
    deck(0, 0, 2, 119, 46, '#0a2839');
    deck(0, 0, 5, 120, 49, '#267863');
    deck(0, 0, 8, 122, 48, ivory);
    box(0, 0, 16, 125, 44, 15, jade, 3);
    for (const s of [-1, 1]) {
      for (let i = -6; i <= 6; i++) {
        const x = i * 9.2;
        box(x, s * 22, 15, 7, 2, 9, i % 3 ? '+#ffd475' : '#215061');
        box(x, s * 20, 28, 7, 2, 10, i % 4 ? pearl : '#467386');
        if (i % 3 === 0) hoop(x, s * 25, 8, 5.5, 1.6, '#141827', 0, 0, 9);
      }
      box(s * 64, 0, 29, 17, 35, 17, ivory, 2.4);
      box(s * 68, 0, 32, 12, 36, 7, '#18504c');
      box(s * 65, 0, 39, 21, 41, 3, jade, 1);
      rod(s * 62, 0, 39, s * 62, 0, 65, 1.16, bronze);
      rod(s * 42, 0, 40, s * 62, 0, 58, 0.45, ivory);
      box(s * 66, 0, 60, 9, 2, 6, red);
      hoop(s * 47, s * 22, 29, 4, 1.01, red, 0, 0, 10);
    }
    deck(0, 0, 22, 127, 47, ivory);
    box(0, 0, 29, 116, 38, 15, ivory, 1);
    deck(0, 0, 37.4, 104, 48, '#387866');
    box(0, 0, 39.6, 89, 38, 2, '#d7ceb0');
    drum(0, 0, 46, 7, 13, '#102735', 7, 12);
    drum(0, 0, 49, 7.2, 5, red, 7.2, 12);
    drum(0, 0, 54, 8.15, 5, '#151923', 8.15, 12);
    for (const s of [-1, 1]) {
      box(s * 28, 0, 42, 14, 22, 3, '#448c81', 1.3);
      for (let i = -1; i <= 1; i++) box(s * 28, i * 6, 44, 12, 1, 1, jade);
    }
  });

  // Two battened red sails. Individual strips give the canvas its belly.
  local(1125, 1416, -82, 0.14, () => {
    wake(142);
    deck(0, 0, 4, 116, 42, varnish);
    deck(0, 0, 10, 120, 44, '#8b4628');
    box(0, 0, 13, 119, 38, 4, copper, 1.4);
    box(29, 0, 23, 59, 36, 19, varnish, 2);
    for (const s of [-1, 1]) {
      for (let j = 0; j < 6; j++) box(5 + j * 9.3, s * 18, 23, 7, 2, 10, glow);
      for (let j = -4; j <= 4; j++) box(j * 15, s * 20, 20, 2, 2, 14, bronze);
      box(0, s * 20, 27, 121, 2, 2, ivory);
    }
    box(30, 0, 34, 65, 41, 5, '#2b484b', 1.4);
    for (const [u, h, r] of [
      [-26, 85, 1],
      [36, 56, 0.73],
    ]) {
      const start = u < 0 ? 14 : 35;
      rod(u, 0, 12, u, 0, start + h + 5, 2.24, varnish, 1.71, 8);
      for (let k = 0; k < 6; k++) {
        const x = u + (9 - k * 1.6) * r,
          y = start + (h * (k + 0.5)) / 6;
        const span = (63 - 2 * k - k * k * 0.51) * r;
        const z = 2 + Math.sin(((k + 0.5) / 6) * Math.PI) * 10;
        box(x, z, y, span, 2, h / 5.85, k % 2 ? '#e93a1a' : '#ac1816', 0, -0.44, 0.1, -0.09);
        box(x, z + 1.37, y - h / 12, span + 2, 1.67, 2.1, '#6e2119', 0, -0.44, 0, -0.09);
      }
      box(u + 4, 0, start + h + 5, 10, 2, 5, red);
    }
  });
}

function tenements(b, rng) {
  // A line of lit tenement roofs just behind the backs of the sets.
  const { box, drum, rod } = b;
  const paints = ['#13334a', '#164653', '#19263b', '#163650', '#224955'];
  for (let x = 0; x < SIDE - 36; ) {
    const w = 32 + Math.floor(rng() * 45);
    const mid = x + w / 2;
    const h = 76 + Math.floor(rng() * 25);
    const z = 58 + Math.round(rng() * 19);
    box(mid, z, h - 78, w - 1, 54, 156, paints[Math.floor(rng() * paints.length)]);
    box(mid, z, h, w + 1, 55, 3, '#355062');
    box(mid, z, h + 2, w - 4, 51, 2, '#102535');
    box(mid + w * 0.16, z, h + 7, 19, 18, 10, '#243c53');
    if (w > 50) {
      drum(mid - 13, z + 4, h + 9, 7, 15, '#3d4758', 7, 9);
      rod(mid - 13, z + 4, h + 13, mid - 13, z + 4, h + 32, 0.7, bronze);
    }
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i < Math.floor(w / 11); i++) {
        const k = rng();
        if (k < 0.31) continue;
        box(x + 7 + i * 11, z + 27, h - 9 - j * 15, 6, 1, 9, k < 0.69 ? '+#267481' : k < 0.89 ? '+#eba965' : '+#f08252');
      }
    }
    x += w;
  }
}

function extras(b, rng) {
  const { local, box, drum, rod, hoop, oval } = b;
  // Model the two metal lift grilles and two hinged brass stair hatches
  // in the open aisle. Their centres are the actual passage endpoints.
  for (const id of passageEnds) {
    const { x, z, h } = hatch(id);
    const lift = id === 2 || id === 6;
    local(x, z, h, 0, () => {
      const metal = lift ? '#537985' : '#8e5536';
      box(0, 0, 0.15, 37, 35, 0.4, bronze);
      box(0, 0, 0.47, 33, 31, 0.35, metal);
      for (let j = -2; j <= 2; j++) box(0, j * 5, 0.82, 29, 2, 0.45, '#302834');
      for (const s of [-1, 1]) box(16 * s, 0, 0.75, 2, 32, 1, lift ? ivory : copper);
    });
  }

  // Hanging baskets of bougainvillea along the lower edge of the terraces.
  function flowers(x, v, h, width, petal) {
    const { z } = at(x, v, h);
    local(x, z, h, 0, () => {
      box(0, 0, 3, width, 16, 14, varnish, 1.3);
      box(0, 0, 10, width + 3, 19, 4, bronze);
      box(0, 0, 13, width, 16, 2, '#19211d');
      for (let j = 0; j < width / 4; j++) {
        const u = (rng() - 0.5) * width,
          y = 11 + rng() * 8,
          w = rng() * 14;
        const color = rng() > 0.4 ? '#1e6440' : '#3b803b';
        oval(u, w, y, 6, 6, 8, color, 0, 0.6, 0, 6);
        if (j % 2) oval(u, w + 1, y + 4, 4.5, 5, 4.8, petal, 0, 0, 0, 6);
        if (j % 4 === 0) {
          const d = rng() * 24;
          rod(u, w, y, u - 3, 17, y - d, 1.45, jade);
          oval(u - 2, 17, y - d, 5, 5, 8, color, 0, 0.2, 0, 6);
          oval(u, 18, y - d + 2, 4, 4, 4, '#e75480', 0, 0, 0, 6);
        }
      }
    });
  }
  flowers(209, 375, 96, 123, '#dd4680');
  flowers(642, 347, 96, 174, '#ff678e');
  flowers(1143, 453, 96, 132, '#f26794');
  flowers(107, 707, 48, 99, '#fa8251');
  flowers(530, 715, 48, 112, '#e61f69');
  flowers(1104, 790, 48, 105, '#ed474d');
  flowers(174, 1118, 0, 98, '#be3276');

  // Brass gas lamps along the stone stair landings.
  for (const [x, v, h, post = 50] of [
    [357, 89, 96],
    [888, 136, 96],
    [333, 487, 48, 23],
    [816, 689, 48],
    [425, 718, 48],
    [895, 579, 48],
    [429, 1033, 0],
    [814, 1024, 0],
    [337, 931, 0],
    [1116, 469, 48],
    [73, 726, 48],
    [444, 121, 96],
    [1214, 877, 0],
  ]) {
    const { z } = at(x, v, h);
    local(x, z, h, 0, () => {
      drum(0, 0, 2, 10, 6, '#583d27', 9, 8);
      drum(0, 0, 9, 6.8, 9, bronze, 4, 8);
      rod(0, 0, 11, 0, 0, post, 2.2, '#232e2c', 1.55);
      local(0, 0, post - 50, 0, () => {
        drum(0, 0, 49, 6.7, 6, bronze, 9.4, 8);
        drum(0, 0, 60, 7.4, 16, pearl, 9, 6);
        b.glow(0, 7, 66, 45, '#e77a31');
        for (const s of [-1, 1]) rod(6 * s, 4, 51, 7 * s, 5, 69, 0.8, varnish);
        drum(0, 0, 72, 13, 8, '#304b42', 4, 6);
        drum(0, 0, 77, 3.2, 5, copper, 0.5, 6);
        hoop(0, 0, 49, 6.5, 1.3, ivory, Math.PI / 2, 0, 8);
      });
    });
  }
}

export function harbour(T, kit, world, rng) {
  const parent = group(T, world, 'waterfront');
  const b = kit.batch(parent, 'quay');
  boats(b);
  tenements(b, rng);
  extras(b, rng);
  b.finish();
}
