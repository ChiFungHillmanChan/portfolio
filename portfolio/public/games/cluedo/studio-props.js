import { surface, tau } from './studio-craft.js';

const brass = '#bd8434',
  gold = '#efb957',
  ivory = '#fff0c5';
const walnut = '#391a1a',
  teak = '#863422',
  black = '#17131e';
const red = '#a81922',
  jade = '#117657',
  enamel = '#daddd1';
const light = '+#ffe6a0',
  rim = '+#fff7d3';
const signs = ['發財', '冰室', 'KTV', '酒', '吉', '星', '海鮮', '武', ''];

// Draw the small sign lettering on its actual enamel or glass face. The
// surrounding frame, lattice, roof, bulbs and fixtures are separate solids.
function lettering(T, word, fg, bg, neon) {
  return surface(T, 384, 160, (c, w, h) => {
    c.fillStyle = bg;
    c.fillRect(0, 0, w, h);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const size = Math.min(128, 311 / word.length);
    c.font = `bold ${size}px "Weibei TC","STKaiti","Songti TC",serif`;
    c.fillStyle = fg;
    c.strokeStyle = fg;
    c.lineWidth = 4;
    c.strokeRect(9, 9, w - 18, h - 18);
    if (neon) {
      c.shadowBlur = 22;
      c.shadowColor = fg;
      c.strokeText(word, w / 2, h / 2);
      c.strokeText(word, w / 2, h / 2);
      c.fillStyle = '#fff2f8';
    } else {
      c.lineWidth = 1.5;
      c.strokeRect(17, 17, w - 34, h - 34);
    }
    c.fillText(word, w / 2, h / 2 + 4);
  });
}

export function dressRoom(T, kit, parent, spec, id, shadow, rng) {
  const { width: w } = spec,
    centre = w / 2;
  const b = kit.batch(parent, 'props-' + id);
  const { box, drum, rod, hoop, oval, local, panel } = b;
  function sign(x, z, h, width, text = signs[id], fg = '#ffdd84', bg = '#741516', neon = false) {
    const height = width / 2.4;
    box(x, z, h, width + 8, 5, height + 8, walnut, 1.6);
    box(x, z + 3, h, width + 4, 3, height + 4, brass, 0.7);
    panel(x, z + 4.7, h, width, height, lettering(T, text, fg, bg, neon));
    if (neon) b.glow(x, z + 12, h, width * 0.67, '#ab245c');
  }
  function windowAt(x, width, lit = '+#a9eceb', height = 42, y = 47) {
    box(x, 6.5, y, width + 7, 5, height + 8, walnut, 1.1);
    box(x, 9, y, width, 2, height, lit);
    for (let i = 0; i <= 4; i++) box(x + width * (i / 4 - 0.5), 11, y, 1.9, 2, height, teak);
    for (let i of [-1, 0, 1]) box(x, 11, y + height * i * 0.35, width, 2, 2, walnut);
    box(x, 10, y - height / 2 - 2, width + 15, 14, 4, gold, 0.8);
  }
  function lamp(x, z, h, r = 12, tint = '+#ff5831') {
    rod(x, z, h + 21, x, 4, h + 21, 1.6, walnut);
    rod(x, z, h, x, z, h + 21, 0.95, brass);
    oval(x, z, h, r, r, r * 1.16, tint, 0, 0, 0, 14);
    b.glow(x, z + r * 0.8, h + r * 0.8, r * 3.8, '#dd4521');
    for (let i of [-1, 1]) {
      drum(x, z, h + i * r * 1.09, r * 0.51, 3, brass);
      hoop(x, z, h + i * r * 0.73, r * 0.794, 0.7, red, Math.PI / 2, 0, 12);
    }
    drum(x, z, h - r * 1.58, 1.15, r, red, 2.5, 6);
  }
  function plant(x, z, r = 14, h = 0) {
    shadow(x, z, 1.5 * r, r * 1.3);
    drum(x, z, h + 0.6 * r, r * 0.61, r * 1.2, '#81402b', r * 0.86, 10);
    drum(x, z, h + 1.1 * r, r * 0.9, 3, '#d8a055', r * 0.9, 10);
    drum(x, z, h + 1.22 * r, r * 0.74, 2, walnut, r * 0.74, 10);
    for (let j = 0; j < 9; j++) {
      const a = j * 2.4;
      oval(
        x + r * 0.53 * Math.sin(a),
        z + r * 0.53 * Math.cos(a),
        h + r * (1.7 + j * 0.09),
        r * 0.36,
        r * (0.84 + j * 0.04),
        r * 0.24,
        ['#147855', '#76a049', '#378c44'][j % 3],
        a,
        -0.48 - j * 0.083,
        0,
        8
      );
    }
  }
  function chair(x, z, yaw, color = red, back = true, width = 30) {
    shadow(x, z, width * 0.85, 23);
    local(x, z, 0, yaw, () => {
      for (const s of [-1, 1]) for (const t of [-1, 1]) box(s * (width / 2 - 4), t * 10, 9, 3, 18 / 6, 18, walnut);
      box(0, 0, 17, width, 28, 4, teak, 1);
      box(0, 0, 20, width - 2, 26, 5, color, 2);
      if (!back) return;
      box(0, -12, 28, width, 5, 24, teak, 1.9);
      box(0, -10, 32, width - 3, 5, 14, color, 2);
      box(0, -12, 40, width + 1, 6, 2, brass);
    });
  }
  function table(x, z, width, depth, top = teak, h = 30) {
    shadow(x + 3, z, width * 0.8, depth * 0.91);
    for (let s of [-1, 1])
      for (let t of [-1, 1]) {
        box(x + s * (width / 2 - 6), z + t * (depth / 2 - 6), h / 2, 5, 5, h, walnut);
      }
    box(x, z, h - 5, width - 4, depth - 4, 6, walnut, 1.5);
    box(x, z, h - 2, width, depth, 1.6, brass);
    box(x, z, h, width, depth, 4, top, 1.5);
  }
  function roundTable(x, z, r, h, top) {
    shadow(x + 4, z + 3, r * 1.6, r * 1.27);
    drum(x, z, 3, r * 0.57, 5, walnut, r * 0.48);
    drum(x, z, h / 2, r * 0.18, h, brass, r * 0.15, 10);
    drum(x, z, h - 4, r, 3.5, brass);
    drum(x, z, h - 1, r, 4, top, r, 24);
  }
  function cup(x, z, h, tea = true) {
    drum(x, z, h + 0.45, 6.3, 1.1, enamel, 6.3, 12);
    drum(x, z, h + 3.5, 3.6, 6, ivory, 4.7, 12);
    drum(x, z, h + 6.65, 3.9, 0.3, tea ? '#903614' : '#5a2b13', 3.9, 12);
    hoop(x + 4, z, h + 3.4, 2.1, 0.68, enamel, 0, 0, 8);
  }
  function bottle(x, z, h, c) {
    drum(x, z, h + 6, 3, 12, c, 3, 8);
    drum(x, z, h + 6, 3.15, 5, '#ffd9a3', 3.15, 8);
    drum(x, z, h + 13, 3, 3, c, 1.3, 8);
    drum(x, z, h + 17, 1.25, 6, c, 1.25, 7);
    drum(x, z, h + 20, 1.6, 2, gold, 1.6, 7);
  }
  function mic(x, z, h = 0) {
    drum(x, z, h + 1.4, 12, 2.8, black);
    drum(x, z, h + 3, 9, 1.3, brass);
    rod(x, z, h, x, z, h + 56, 1.55, gold);
    rod(x, z - 6, h + 54, x, z + 6, h + 58, 2.7, black);
    oval(x, z + 6, h + 58, 4, 4, 4, '#c6b9a8');
  }

  if (id === 0) {
    // Mahjong parlour: four individual racks, a broken wall of tiles and
    // discarded pieces at the centre of the baize.
    for (const x of [55, w - 55]) windowAt(x, 68, '+#95d7b4');
    sign(centre, 12, 53, 77);
    for (const x of [94, 201]) {
      rod(x, 41, 88, x, 6, 88, 1.1, black);
      drum(x, 41, 78, 1.2, 21, walnut);
      drum(x, 41, 66, 19, 12, '#0b7149', 6, 18);
      drum(x, 41, 60, 18, 2, rim, 18, 16);
      b.glow(x, 53, 65, 41, '#af9544');
      drum(x, 41, 73, 5, 4, gold);
    }
    const x = 127,
      z = 108;
    plant(33, 34, 15);
    plant(234, 30, 15);
    table(x, z, 118, 110, '#ab4321', 31);
    box(x, z, 33, 109, 102, 1.4, gold);
    box(x, z, 34, 104, 97, 1.4, '#008856');
    for (let i = 0; i < 4; i++) {
      const angle = (i * Math.PI) / 2;
      chair(x - Math.sin(angle) * 73, z - Math.cos(angle) * 70, angle, '#e33227', true, 39);
      local(x, z, 35, angle, () => {
        box(0, -38, 1.4, 81, 5, 3, walnut);
        for (let j = -6; j <= 6; j++) {
          const left = j * 5.8;
          box(left, -38, 5, 5.2, 4, 8, j % 2 ? ivory : '#d3e5c9');
          box(left, -39.6, 5.2, 5, 1.4, 7, j % 3 ? '#4b9783' : '#186a4d');
          if ((j + 7 * i) % 5) {
            box(left, -27, 2, 5.25, 7, 4, enamel);
            box(left, -27, 4.5, 5.25, 7, 1.3, '#288c6f');
          }
        }
        for (let k = 0; k < 3; k++) {
          box(-6 + 6 * k, -13, 2, 5.4, 7.5, 4, ivory);
          box(-6 + 6 * k, -13, 4.3, 2, 3, 0.8, [red, black, jade][k], 0, 0.45);
        }
      });
    }
    for (const dx of [-1, 1])
      for (const dz of [-1, 1]) {
        drum(x + dx * 49, z + dz * 45, 34, 4, 1, brass, 4, 8);
      }
    roundTable(222, 129, 21, 24, walnut);
    cup(218, 126, 25);
    cup(230, 135, 25);
    // A wall fan beside the window.
    drum(240, 17, 57, 17, 6, '#496464', 17, 20, Math.PI / 2);
    for (let i = 0; i < 3; i++) {
      const a = (tau * i) / 3;
      oval(240 + Math.cos(a) * 7, 21, 57 + Math.sin(a) * 7, 8, 1.5, 4, '#88aca4', 0, 0, a, 8);
    }
    hoop(240, 23, 57, 17, 1.3, brass, 0, 0, 20);
  }

  if (id === 1) {
    // Narrow cha chaan teng. Fluted turquoise vinyl, Formica, a pastry
    // cabinet, hot tea and egg tarts on saucers.
    windowAt(59, 73, light);
    windowAt(w - 59, 73, light);
    sign(centre, 13, 59, 83, '冰室', '#ffeeaa', '#025855');
    for (let k = 0; k < 15; k++) {
      const x = centre + (k - 7) * 18.6;
      const c = k % 2 ? '#1a8b71' : ivory;
      box(x, 17, 78, 18.65, 35, 3, c, 0, 0, 0.32);
      box(x, 33, 69, 18.65, 3, 11, c);
    }
    for (const x of [60, 226]) {
      shadow(x, 51, 62, 55);
      box(x, 36, 13, 77, 37, 22, '#12544b', 3);
      box(x, 23, 32, 77, 10, 36, '#32a281', 4);
      box(x, 41, 23, 77, 26, 8, '#41aa91', 3);
      for (let i = -3; i <= 3; i++) box(x + i * 10, 28, 35, 1, 1.5, 24, '#197160');
      table(x, 75, 68, 36, '#ffdfa4', 31);
      cup(x - 18, 70, 33);
      cup(x + 19, 76, 33, false);
      drum(x + 2, 79, 33.7, 11, 1.4, enamel);
      oval(x + 2, 79, 36, 7.8, 7.8, 4, '#df8525');
      for (let i = -1; i <= 1; i++) box(x + 2 + i * 4, 79, 39.4, 0.7, 10, 0.5, '#f9c050', 0, 0.33);
      for (let s of [-1, 1]) {
        const u = x + s * 20;
        shadow(u, 107, 14, 14);
        drum(u, 107, 2, 9, 3, '#5e4b37');
        drum(u, 107, 10, 2, 16, '#c7cbaf');
        drum(u, 107, 19, 11, 5, '#bf3525');
      }
    }
    box(143, 33, 18, 65, 32, 36, '#a53c20', 2);
    for (const h of [34, 48, 62]) box(143, 34, h, 69, 35, 2, gold);
    for (const x of [112, 174]) for (const z of [20, 50]) box(x, z, 49, 2, 2, 29, brass);
    for (let n = 0; n < 8; n++) {
      const x = 121 + (n % 4) * 15,
        h = 38 + Math.floor(n / 4) * 14;
      oval(x, 40, h, 6.3, 6.1, 4, n % 2 ? '#ee9e26' : '#be6419');
      drum(x, 40, h + 3, 3, 0.9, '#ffd464', 3, 8);
    }
  }

  if (id === 2) {
    // Velvet lounge, a CRT with scrolling bars and a mirrored disco ball.
    for (let i = 0; i < 15; i++) {
      const h = 14 + Math.sin(i * 1.63) ** 2 * 37;
      box(centre + (i - 7) * 15, 7, 21 + h / 2, 5, 4, h, i % 2 ? '+#ee62ff' : '+#71caff');
    }
    sign(215, 17, 57, 93, 'KTV', '#ff6bd7', '#351443', true);
    for (const x of [14, w - 14]) box(x, 9, 42, 3, 4, 60, '+#63eeff');
    table(72, 50, 85, 47, black, 27);
    box(72, 47, 57, 78, 42, 60, '#291b34', 6);
    box(72, 69, 59, 66, 6, 46, '+#5f88cf', 3.5);
    box(72, 73, 56, 50, 2, 2, '+#ffd5ec');
    for (let k = -3; k <= 3; k++) {
      const height = 6 + 10 * Math.cos(k * 0.65) ** 2;
      box(72 + k * 6, 73, 42 + height / 2, 4, 1, height, k < 1 ? '+#fa7eb3' : '+#7dffef');
    }
    for (const x of [17, 125]) {
      box(x, 57, 38, 21, 25, 74, black, 3);
      for (const h of [23, 53]) {
        drum(x, 70, h, 8, 2, '#82547d', 8, 12, Math.PI / 2);
        drum(x, 72, h, 5, 3, black, 3, 10, Math.PI / 2);
      }
    }
    for (let i = 0; i < 6; i++) {
      const a = -0.2 + i * 0.4;
      const x = 161 + 95 * Math.sin(a),
        z = 127 - 89 * Math.cos(a);
      shadow(x, z, 42, 42);
      local(x, z, 0, -a, () => {
        box(0, 0, 15, 41, 47, 27, '#8e1558', 5);
        box(0, -18, 34, 41, 15, 46, '#ce2586', 6);
        box(0, 5, 26, 41, 34, 11, '#c8277b', 5);
        box(0, 23, 6, 40, 1.8, 2, '+#ffa0ef');
        oval(0, -10, 42, 1.7, 1.7, 1.7, gold, 0, 0, 0, 6);
      });
    }
    roundTable(164, 144, 49, 24, '#432550');
    hoop(164, 144, 24, 47, 1.8, '+#f36aff');
    for (let i = 0; i < 3; i++) bottle(147 + i * 12, 137 + (i % 2) * 11, 25, ['#0b6958', '#8f3050', jade][i]);
    cup(187, 157, 25);
    mic(99, 174);
    rod(160, 40, 105, 160, 4, 105, 1.5, black);
    rod(160, 40, 91, 160, 40, 105, 1.1, gold);
    oval(160, 40, 81, 18, 18, 18, '#e4bfec');
    b.glow(160, 53, 96, 59, '#8c52b6');
    for (let j = -2; j <= 2; j++)
      hoop(160, 40, 81 + j * 5, Math.sqrt(18 * 18 - j * j * 25), 0.8, '+#ff7ccd', Math.PI / 2, 0, 12);
    for (let j = 0; j < 6; j++) hoop(160, 40, 81, 18.1, 0.51, '+#aebaff', 0, (j * Math.PI) / 6, 14);
  }
  if (id === 3) {
    // Curved tiled eaves over a wooden inn, with a serving counter,
    // earthenware wine crocks and a tea service.
    for (const x of [62, w - 62]) windowAt(x, 73, '+#ffb45b', 54);
    sign(centre, 11, 54, 57);
    for (const x of [18, 101, 183, w - 18]) {
      drum(x, 18, 40, 5.5, 80, '#941c16', 5.5, 9);
      for (const h of [9, 72]) drum(x, 18, h, 7, 5, brass);
    }
    box(centre, 19, 83, w + 6, 39, 8, '#713526', 2);
    for (let j = -16; j <= 16; j++) {
      const x = centre + j * 9,
        up = 16 * (j / 16) ** 6;
      for (let n = 0; n < 4; n++) {
        const y = 102 - n * (7 - n) + up;
        box(x, n * 11, y, 9.2, 13, 3.4, '#123835', 0, 0, (7 - n * 2) * 0.09);
        rod(x, 11 * n - 6, y + 4.6, x, 11 * n + 6, y + 2, 2.65, n % 2 ? '#2d7461' : '#397f6b');
      }
      drum(x, 40, 91 + up, 3.8, 3, '#9d7334', 3.8, 8, Math.PI / 2);
    }
    for (const x of [42, w - 42]) lamp(x, 47, 61, 15);
    table(160, 38, 134, 31, '#9b542b', 28);
    for (let k = 0; k < 4; k++) {
      const x = 114 + k * 30;
      oval(x, 38, 43, 10, 10, 14, '#502427');
      drum(x, 38, 56, 7, 3, red);
      box(x, 48, 44, 10, 1, 10, '#d6331b', 0, 0, 0, 0.78);
      box(x, 48.6, 44, 4, 1, 5, gold);
    }
    roundTable(99, 119, 43, 30, '#ad5721');
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + 0.23;
      const x = 99 + Math.sin(a) * 56,
        z = 119 + Math.cos(a) * 53;
      drum(x, z, 10, 11, 20, teak, 9, 10);
      drum(x, z, 21, 13, 4, '#d28839', 13, 10);
      shadow(x, z, 20, 20);
      cup(99 + Math.sin(a) * 27, 119 + Math.cos(a) * 27, 31);
    }
    oval(99, 119, 40, 11, 10, 10, '#73c29f');
    drum(99, 119, 50, 7, 2, jade, 6);
    drum(99, 119, 52, 2.7, 3, gold);
    rod(93, 119, 39, 81, 119, 50, 5, jade, 2.1);
    hoop(109, 119, 41, 7, 1.5, jade, 0);
    plant(195, 110, 20);
  }

  function drapes(x, z, width, h, c1, c2) {
    const n = Math.round(width / 9);
    for (let i = 0; i < n; i++) {
      const u = x + ((i + 0.5) / n - 0.5) * width;
      drum(u, z + (i % 2 ? 2 : 0), h / 2, 6, h, i % 2 ? c1 : c2, 4.8, 8);
      drum(u, z + (i % 2 ? 2 : 0), 9, 6.1, 2.2, gold, 6.1, 8);
    }
  }
  function reel(x, z, h, r, c) {
    drum(x, z, h, r, 5, c, r, 24, Math.PI / 2);
    hoop(x, z + 2.7, h, r - 1, 1, brass, 0);
    for (let i = 0; i < 5; i++) {
      const a = (tau * i) / 5;
      drum(x + Math.sin(a) * r * 0.59, z + 2.7, h + Math.cos(a) * r * 0.59, r * 0.24, 1, black, r * 0.24, 9, Math.PI / 2);
    }
    drum(x, z + 3, h, r * 0.17, 2, ivory, r * 0.17, 8, Math.PI / 2);
  }
  if (id === 4) {
    // Art Deco box office with illuminated proscenium, brass film reels
    // and a working-height camera on a splayed tripod.
    drapes(centre, 10, w - 24, 74, '#c21a29', '#800e1d');
    for (const s of [-1, 1]) {
      for (let j = 0; j < 3; j++) {
        const x = centre + s * (79 + j * 13),
          h = 99 - j * 13;
        box(x, 16, h / 2, 14, 19, h, '#8f4827', 1.7);
        box(x, 26, h / 2, 6, 2, h - 11, j % 2 ? light : gold);
        for (const n of [7, h - 4]) box(x, 16, n, 14, 22, 6, brass, 1);
      }
      plant(centre + s * 129, 39, 14);
    }
    for (let k = 0; k < 3; k++) box(centre, 15, 83 + 8 * k, 173 - 30 * k, 18, 10, gold, 1);
    sign(centre, 26, 66, 141, '鴻運電影廠', '#ffea96', '#5c121b');
    for (const y of [35, 97])
      for (let k = -6; k <= 6; k++) {
        oval(centre + 11 * k, 31, y, 2.6, 2.6, 2.6, rim, 0, 0, 0, 6);
      }
    reel(centre, 20, 116, 23, gold);
    for (const x of [centre - 64, centre, centre + 64]) b.glow(x, 47, 102, 63, '#ac6321');
    const x = 58,
      z = 94;
    shadow(x, z, 41, 33);
    local(x, z, 0, 0.79, () => {
      for (let k = 0; k < 3; k++) {
        const a = (tau * k) / 3;
        rod(0, 0, 45, 22 * Math.sin(a), 22 * Math.cos(a), 2, 3.2, walnut, 2.4);
      }
      drum(0, 0, 47, 12, 6, brass);
      box(0, 0, 62, 27, 34, 27, black, 3);
      for (let i of [-1, 1]) reel(13.5, i * 12, 80, 12, '#9d8773');
      rod(0, 14, 63, 0, 31, 63, 6, black, 13, 16);
      drum(0, 32, 63, 12, 2, gold, 12, 16, Math.PI / 2);
      drum(0, 33.2, 63, 9, 2, '#18314a', 9, 16, Math.PI / 2);
      drum(1, 34.4, 66, 2, 1, light, 2, 10, Math.PI / 2);
    });
    for (let j = 0; j < 3; j++) box(235, 62, 9 + j * 10, 69 - j * 7, 49 - j * 5, 10, walnut, 1);
    for (let i = 0; i < 2; i++) reel(225 + 21 * i, 86, 44, 17, i ? brass : gold);
    for (let s of [-1, 1]) {
      const x = centre + s * 65;
      for (let n = 0; n < 2; n++) {
        const z = 51 + n * 59;
        drum(x, z, 2, 9, 3, brass);
        drum(x, z, 20, 2, 36, gold);
        oval(x, z, 39, 4, 4, 4, gold);
      }
      rod(x, 51, 34, x, 80, 24, 2.8, red);
      rod(x, 80, 24, x, 110, 34, 2.8, red);
    }
  }

  if (id === 5) {
    // Scalloped nightclub stage. Velvet, a piano and one microphone.
    for (const x of [47, w - 47]) drapes(x, 14, 75, 80, '#a8163a', '#601025');
    for (const x of [89, w - 89]) {
      box(x, 12, 40, 11, 16, 78, brass, 2);
      for (let k = 0; k < 6; k++) oval(x, 21, 10 + 12 * k, 3, 3, 3, rim, 0, 0, 0, 6);
    }
    for (const r of [28, 36]) hoop(centre, 13, 47, r, 1.9, r === 28 ? '+#ff72c9' : '+#ffe176', 0);
    b.glow(centre, 25, 54, 64, '#de4725');
    for (let k = 0; k < 5; k++) {
      const a = (k * tau) / 5;
      rod(
        centre + Math.sin(a) * 24,
        15,
        47 + Math.cos(a) * 24,
        centre + Math.sin(a + tau * 0.4) * 24,
        15,
        47 + Math.cos(a + tau * 0.4) * 24,
        2,
        '+#ffb571'
      );
    }
    for (const [r, h, c] of [
      [65, 4, walnut],
      [64, 8, gold],
      [62, 13, '#9f1a37'],
    ])
      drum(centre, 55, h, r, 6, c, r, 32);
    for (let k = 0; k < 13; k++) {
      const a = (k - 6) * 0.25;
      oval(centre + 64 * Math.sin(a), 55 + 64 * Math.cos(a), 8, 2, 2, 2, light, 0, 0, 0, 6);
    }
    mic(centre, 92, 16);
    local(223, 73, 0, -0.54, () => {
      box(0, 0, 29, 72, 31, 58, black, 3);
      box(0, 1, 58, 75, 33, 4, walnut, 1);
      box(0, 14, 31, 76, 25, 6, brass, 1);
      for (let k = -9; k <= 9; k++) {
        box(k * 3.4, 21, 35, 3.1, 12, 2, ivory);
        if (k % 3) box(k * 3.4 + 1.4, 18, 37, 1.6, 7, 2, black);
      }
      box(0, 10, 58, 60, 1, 2, gold);
      box(0, 37, 20, 48, 17, 6, '#62162b', 2);
      for (const s of [-1, 1]) box(s * 19, 37, 10, 4, 12, 20, black);
    });
    for (const x of [95, 215]) {
      roundTable(x, 152, 27, 29, '#b9294c');
      cup(x + 10, 152, 30);
      bottle(x - 4, 148, 30, jade);
      chair(x + 37, 161, -1.93, '#b42c42', true, 26);
    }
    lamp(41, 34, 64, 18, '+#ff8a47');
  }

  if (id === 6) {
    // A striped canvas awning, ice trays and enamel tubs at the wet market.
    for (const x of [19, w - 22]) drum(x, 50, 41, 3, 82, '#346063', 3, 8);
    sign(centre, 12, 47, 107, '海鮮', '#effaf2', '#045764');
    for (let k = 0; k < 19; k++) {
      const x = centre + (k - 9) * 14.7,
        c = k % 2 ? '#d72920' : '#ffebc0';
      box(x, 27, 81, 14.8, 61, 2.5, c, 0, 0, 0.27);
      box(x, 56, 67, 14.8, 3, 12, c);
      drum(x, 56, 61, 7.35, 3, c, 7.35, 14, Math.PI / 2);
    }
    function fish(x, z, h, yaw, c) {
      local(x, z, h, yaw, () => {
        oval(0, 0, 1, 5.7, 12, 4.8, c);
        for (const s of [-1, 1]) oval(2.2 * s, -12, 1, 2.3, 5, 1.3, '#2a6874', -0.5 * s, 0, 0, 7);
        oval(0, 4, 4, 5, 5.7, 1.9, '#dce9cf');
        oval(1, 7, 5, 1.2, 1.2, 0.9, black, 0, 0, 0, 6);
      });
    }
    for (let k = 0; k < 3; k++) {
      const x = 62 + 69 * k;
      shadow(x, 86, 59, 45);
      box(x, 79, 13, 65, 66, 26, '#206472', 2);
      box(x, 79, 27, 66, 67, 5, '#cae2dc', 1.6);
      box(x, 78, 30, 60, 61, 2, '#77bac3');
      for (let j = 0; j < 16; j++) {
        const a = x + (rng() - 0.5) * 54,
          z = 79 + (rng() - 0.5) * 54;
        box(a, z, 31.4, 6, 6, 4, j % 2 ? '#a8ece4' : '#fcf4db', 0, rng() * 2);
      }
      for (let i = 0; i < 6; i++)
        fish(
          x + ((i % 3) - 1) * 16,
          67 + Math.floor(i / 3) * 27,
          32,
          0.36 + rng() * 0.25,
          ['#60798e', '#e65438', '#567f7d'][k]
        );
    }
    for (const [x, z, r] of [
      [58, 146, 27],
      [124, 144, 23],
      [196, 147, 24],
    ]) {
      shadow(x, z, r * 1.5, r * 1.5);
      drum(x, z, 11, r - 4, 22, '#b82021', r);
      drum(x, z, 22, r + 1, 3, '#ff6134');
      drum(x, z, 23, r - 2, 2, '#148da0');
      hoop(x, z, 24, r * 0.72, 0.8, '#a6ecea');
      if (x === 58) {
        oval(x, z, 26, 11, 8, 6, '#f34c1c');
        for (let s of [-1, 1]) {
          for (let j = -1; j <= 1; j++) rod(x, z + 3 * j, 27, x + s * 14, z + 9 * j, 25, 1.6, '#fa7c2e');
          oval(x + 11 * s, z + 9, 28, 4, 6, 3, '#fc6626');
        }
      } else fish(x, z, 25, 0.97, '#c3d0de');
    }
    for (const x of [49, 148, 236]) {
      drum(x, 63, 54, 1.2, 19, black);
      drum(x, 63, 44, 12, 11, '#e93924', 5, 10);
      drum(x, 63, 38, 10, 1.8, light);
      b.glow(x, 73, 45, 34, '#e18231');
    }
  }

  if (id === 7) {
    // Training yard. A lion head, a hide drum, wooden dummy and a rack of
    // practice spears leave the front and both side doorways open.
    windowAt(62, 69, '+#ffca70');
    windowAt(w - 62, 69, '+#ffca70');
    sign(centre, 10, 56, 99, '武', '#ffd986', '#281712');
    for (const x of [96, 222]) {
      box(x, 14, 47, 15, 3, 71, red);
      for (let k = 0; k < 6; k++) {
        box(x, 16, 26 + k * 9, 5, 1, 5, gold, 0, 0, 0, 0.6);
      }
      box(x, 14, 12, 19, 5, 4, gold);
    }
    for (let i = 0; i < 2; i++) box(53, 32, 10 + i * 29, 81, 8, 8, walnut, 1);
    for (let k = 0; k < 6; k++) {
      const x = 22 + k * 12;
      drum(x, 33, 42, 2, 84, teak, 2, 7);
      drum(x, 33, 79, 4.6, 13, k % 2 ? '#eed08f' : ivory, 0.1, 6);
      drum(x, 33, 67, 4, 9, red, 2, 8);
    }
    const x = 99,
      z = 106;
    shadow(x, z, 37, 39);
    drum(x, z, 5, 22, 9, walnut, 18, 10);
    drum(x, z, 45, 12, 78, '#85401e', 12, 12);
    for (const h of [11, 69, 80]) drum(x, z, h, 12.7, 3, walnut, 12.7, 12);
    for (const s of [-1, 1]) rod(x, z, 62, x + s * 22, z + 21, 56 + 6 * s, 4, '#b26530', 2.8);
    rod(x, z, 38, x + 12, z + 28, 38, 3, '#ac5925');
    rod(x, z, 29, x - 10, z + 13, 21, 4, teak);
    rod(x - 10, z + 13, 21, x - 13, z + 29, 4, 4, teak);
    const u = 226;
    shadow(u, 106, 40, 42);
    drum(u, 106, 7, 25, 11, walnut);
    oval(u, 106, 27, 27, 27, 23, red);
    drum(u, 106, 43, 23, 7, gold);
    drum(u, 106, 47, 22, 2, '#ffdc9d');
    for (const s of [-1, 1]) rod(u - 8 * s, 85, 50, u + 12 * s, 118, 52, 2, teak);
    // Festive lion head set out on its wooden stand.
    table(163, 43, 69, 41, walnut, 20);
    oval(163, 44, 43, 28, 21, 23, '#ed4320');
    for (const s of [-1, 1]) {
      oval(163 + 27 * s, 42, 54, 9, 7, 13, red, 0, 0, -s * 0.6);
      for (const [r, z, c] of [
        [13, 58, ivory],
        [10, 62, gold],
        [8, 64, black],
        [3, 68, ivory],
      ]) {
        drum(163 + 12 * s, z, 54, r, 5, c, r, 14, Math.PI / 2);
      }
      oval(163 + 12 * s, 55, 65, 14, 5, 5, ivory, 0, 0, 0.34 * s);
    }
    oval(163, 63, 40, 9, 6, 6, jade);
    box(163, 62, 32, 40, 15, 9, ivory, 2);
    box(163, 70, 32, 30, 1, 3, red);
    drum(163, 44, 73, 6, 16, gold, 0.3, 8);
  }

  if (id === 8) {
    // Tenement roof. Two water tanks, aerial, laundry and a table for two.
    const steel = '#83959a',
      dark = '#546378';
    for (const x of [36, 252]) {
      rod(x, 94, 0, x, 94, 83, 1.9, dark);
      box(x, 94, 4, 13, 13, 8, '#7d6e64', 1);
    }
    for (const s of [-1, 1]) rod(144 + 108 * s, 94, 80, 144, 94, 73, 1, walnut);
    for (let i = 0; i < 6; i++) {
      const x = 62 + 32 * i,
        h = 73 + (Math.abs(x - 144) / 108) * 7;
      const c = [ivory, '#d8432d', '#84baca', '#e8b739', '#f9f8eb', '#339476'][i];
      const t = i % 3 === 0 ? 43 : 32;
      box(x, 94, h - t / 2, 22, 3, t, c, 1, 0, 0.09);
      for (let s of [-1, 1]) {
        if (i % 3) box(x + 12 * s, 94, h - 7, 9, 4, 14, c, 1, 0, 0, s * 0.63);
        box(x + 8 * s, 95, h, 2.5, 4, 7, brass, 0.45);
      }
      if (i % 3 === 0) for (const y of [6, 10]) box(x, 97, h - t + y, 21, 0.6, 1.5, '#4585a7');
    }
    for (const [x, z, r, h] of [
      [53, 45, 29, 64],
      [119, 37, 24, 53],
    ]) {
      shadow(x, z, r * 1.6, r * 1.4);
      drum(x, z, h / 2, r, h, steel, r, 18);
      for (let i = 0; i < 5; i++) drum(x, z, 5 + (i * (h - 8)) / 4, r + 1, 3, dark, r + 1, 18);
      drum(x, z, h + 4, r, 7, '#c6c2af', r - 9, 18);
      drum(x, z, h + 10, 9, 5, dark);
      rod(x + r, z, 21, x + r + 8, z, 21, 3, dark);
      rod(x + r + 8, z, 21, x + r + 8, z, 0, 3, dark);
    }
    const x = 189,
      z = 33;
    drum(x, z, 54, 1.9, 108, dark);
    box(x, z, 5, 19, 19, 10, '#756d63');
    local(x, z, 104, 0.5, () => {
      box(0, 0, 0, 78, 2, 2.5, dark);
      for (let i = -3; i <= 3; i++) box(i * 11, 0, 1.5, 2.4, 35 - i * 2, 2.2, '#e0dfc6');
    });
    for (let i = 0; i < 3; i++) plant(247, 26 + 22 * i, 11 + i);
    chair(210, 123, -0.8, '#b72221', true, 27);
    chair(145, 122, 0.67, '#348b80', true, 27);
    roundTable(177, 127, 16, 19, ivory);
    cup(172, 126, 20);
    cup(184, 128, 20);
    drum(86, 121, 12, 13, 24, '#b77142', 18, 12);
    for (let y of [9, 14, 18, 24]) hoop(86, 121, y, 13 + y * 0.21, 1.3, '#e9aa57', Math.PI / 2, 0, 12);
    oval(86, 121, 24, 14, 15, 7, '#ffc8ab');
  }
  b.finish();
}
