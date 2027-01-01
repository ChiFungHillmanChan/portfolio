import { group, workshop, tau } from './studio-craft.js';

// Small articulated figures for the nine sets. Costumes follow the original
// invitation portraits. Independently rigid parts share one material.
const ink = '#18121d',
  hair = '#261922',
  brass = '#ce8021',
  gold = '#ffd661',
  cream = '#fff1d4';
const jade = '#179764',
  white = '#fff4dc',
  red = '#c72430',
  wine = '#80162f';
const skin = ['#f8a877', '#ce7948', '#dd8959', '#e39863', '#e6a371', '#da8751'];
const cloth = ['#d28632', '#ffebc9', '#772986', '#204b90', '#932052', '#e3bd89'];
const trousers = ['#752039', '#2d4944', '#35203f', '#1a2549', '#373150', '#52413b'];
const shoulder = [8, 11.9, 9.8, 11.8, 9.8, 9.7];
const waist = [7.4, 8.6, 7.6, 11.5, 10, 9];
const depth = [6.2, 7.3, 6.7, 9.6, 8.6, 7.5];
const boot = [red, '#386156', ink, '#142035', '#77244b', '#883b21'];
export const seatColors = ['#ee3548', '#13b97c', '#ad57d5', '#3f82fd', '#f2bf26', '#fb7532'];
const limbLength = 15.8;
const ankle = 4.2;

function sculptFace(b, i) {
  const { oval, rod, hoop, form } = b;
  const complexion = skin[i];
  const lady = i === 0 || i === 4;
  const black = i === 4 ? '#47383c' : ink;
  const wide = i === 3 || i === 4;
  const jaw = wide ? 10.7 : i === 2 ? 7.3 : 8.7;
  form(
    [
      [-11, 0.2, 0.3, 3],
      [-10, 5.1, 5.7, 3],
      [-7.1, jaw, 8.4, 1.7],
      [-3, wide ? 12.3 : 10.9, 10, 0.7],
      [2, 11.7, 10.6],
      [6, 11.3, 10.4, -0.4],
      [10, 9, 8.4, -0.4],
      [12, 6, 6, -0.55],
      [13.1, 2, 2, -0.5],
      [13.1, 0, 0],
    ],
    complexion,
    24
  );
  for (const s of [-1, 1]) {
    oval(11 * s, 0.5, -2, 2.25, 2.1, 3.3, complexion);
    oval(12 * s, 1.9, -2, 1.1, 1, 1.72, '#bb6045');
    const brow = i === 2 || i === 4 ? 1 : i === 3 ? -1 : 0.27;
    const height = i === 3 ? 4.5 : 3.55;
    rod(2 * s, 10.51, height - brow, 5.3 * s, 9.43, height + 0.58, 1, black, 0.97, 10);
    rod(5.3 * s, 9.43, height + 0.58, 8.1 * s, 7.78, height + 0.41 - 0.42 * s, 0.99, black, 0.33, 9);
    if (i === 1) {
      rod(2 * s, 10.72, 0.14, 4.6 * s, 10.22, 0.8, 0.61, ink, 0.85);
      rod(4.6 * s, 10.22, 0.8, 7.3 * s, 8.37, 0, 0.82, ink, 0.28);
    } else {
      const rx = i === 3 ? 2.7 : 2.42,
        ry = i === 3 ? 2.7 : i === 4 || (i === 5 && s === 1) ? 1.14 : 1.86;
      oval(4.78 * s, 9.72, 0.08, rx, 1.03, ry, white, 0.39 * s);
      oval(4.63 * s, 10.38, 0.18, 1.4, 0.82, ry * 0.92, ink, 0.39 * s);
      oval(4.63 * s - 0.44, 11, 0.72, 0.46, 0.34, 0.52, white, 0, 0, 0, 7);
    }
    if (lady) {
      oval(6.9 * s, 8.4, -3, 2.45, 0.61, 1.14, '#ed876b', s * 0.62);
      rod(1.7 * s, 10.73, 1.21, 5 * s, 10.09, 1.83, 0.31, ink, 0.83);
      rod(5 * s, 10.09, 1.83, 8.5 * s, 8.1, 2.1, 0.82, ink, 0.1);
    }
  }
  oval(0, 10.6, -2.21, i === 5 ? 2.63 : 1.84, 1.69, 1.72, complexion);
  const lip = lady ? '#ac1230' : '#732b29';
  if (i === 0) {
    oval(-1, 10.21, -5.45, 2.27, 0.77, 0.86, lip, 0, 0, 0.12);
    oval(1, 10.21, -5.3, 2.41, 0.77, 0.9, lip, 0, 0, 0.1);
    oval(0.1, 10, -6.06, 2.89, 0.84, 0.83, red, 0, 0, 0.09);
    oval(5, 9.31, -4.89, 0.48, 0.55, 0.45, ink);
    for (const s of [-1, 1]) {
      hoop(12.2 * s, 2.89, -7.8, 3.12, 0.72, gold, 0, 0.34 * s, 14);
      oval(12 * s, 3, -4.6, 1, 1, 1, gold);
    }
  } else if (i === 3) {
    oval(0, 10.27, -6.1, 2.29, 0.84, 2.61, lip);
    oval(0, 10.8, -6.1, 1.77, 0.62, 1.95, ink);
  } else if (i === 1) {
    oval(0, 10, -5.66, 4.27, 0.88, 1.62, lip, 0, 0, 0.08, 16);
    for (let s of [-1, 1]) {
      rod(0, 10.46, -5.84, 4.88 * s, 9.59, -4.38, 1.45, lip, 0.46);
      rod(0, 11.09, -5.53, 4.16 * s, 10.18, -4.58, 0.98, white, 0.43);
    }
    rod(-9, 6, -1.9, -6.8, 8.88, -3.6, 0.41, '#933b32', 0.25);
  } else {
    for (const s of [-1, 1]) {
      const smile = i === 4 ? -1 : i === 5 ? 1 : s;
      rod(0, 10.44, -5.69, 3.6 * s, 9.78, -5.72 + smile, 0.77, lip, 0.39);
    }
  }
  if (i === 2 || i === 3) {
    for (const s of [-1, 1]) {
      const x = s * 5;
      if (i === 2) {
        oval(x, 11.7, -0.62, 4.1, 0.76, 3.7, '#803b18', s * 0.22, 0, s * 0.22, 14);
        rod(x - 2.15, 12.5, -1.35, x, 12.52, 0.9, 0.36, '#db8b3e');
      }
      hoop(x, 11.85, -0.4, 4.07, 0.41, i === 2 ? gold : hair, 0, s * 0.23, 18);
      rod(s * 9, 10.92, -0.5, s * 12.3, 1.43, 0.26, 0.44, brass);
    }
    rod(-1.25, 12.3, -0.07, 1.25, 12.3, -0.07, 0.46, brass);
  }
  if (i === 5)
    for (const s of [-1, 1]) {
      oval(2.65 * s, 10.64, -4.76, 3.32, 1.27, 1.51, hair, s * 0.28, 0, -0.26 * s);
      rod(s * 4.6, 9.6, -5, s * 7.25, 7.8, -6, 1.13, ink, 0.16);
    }
}

function hairstyle(b, i) {
  const { oval, drum, rod, box } = b;
  if (i === 0) {
    oval(0, -5, 4, 15, 12, 12.7, ink, 0, 0, 0, 16);
    for (let j = 0; j < 11; j++) {
      const a = (tau * j) / 11;
      const x = 12.6 * Math.sin(a),
        z = -1 - 10 * Math.cos(a);
      const y = 5 - 8.7 * Math.cos(a) + 1.8 * Math.sin(a);
      oval(x, z, y, 5.8, 6.7, 6.7, j % 3 ? ink : hair, a, 0.42, -0.33, 12);
      oval(x * 0.97, z + 1, y + 4.4, 4.7, 4.1, 3.1, '#38202b', a, 0.36, 0.5);
    }
    oval(-7, 10.9, 9.2, 9.4, 4.6, 5.4, hair, 0.19, -0.11, 0.52, 16);
    oval(-7, 14.2, 10.6, 6.5, 1.3, 1.21, '#56313b', 0.19, -0.13, 0.47);
    oval(-12, 9.7, 6.6, 4.5, 3.4, 4.6, ink);
    oval(-14, 12, 7, 1.84, 2.1, 1.8, red);
  } else if (i === 1) {
    oval(0, -1.5, 8.8, 12, 11, 6.1, ink, 0, 0, 0, 16);
    for (let j = 0; j < 20; j++) {
      const a = (tau * j) / 20;
      oval(
        10.1 * Math.sin(a),
        9.07 * Math.cos(a) - 0.5,
        7.7 + Math.cos(a) * 1.98,
        1.68,
        1.8,
        2.8,
        j % 3 ? ink : hair,
        a,
        0,
        0,
        7
      );
    }
  } else if (i === 2) {
    oval(0, -6.4, -0.7, 13.6, 9.6, 15.1, ink, 0, 0, 0, 16);
    for (let j = -3; j <= 3; j++) {
      oval(j * 3.2, -1.6, 10.7 - Math.abs(j) * 0.64, 3.76, 13.1, 4.61, j % 2 ? ink : hair, 0.077 * j, -0.17, 0, 12);
      oval(j * 3.2, -10, -10, 3.57, 4.37, 9.7, hair, 0, 0.51, j * 0.21);
    }
    for (const s of [-1, 1]) oval(10.6 * s, 2.8, 5.7, 2.68, 5.6, 6, ink, 0.13 * s);
  } else if (i === 3) {
    for (const s of [-1, 1]) oval(10.5 * s, -5, 2, 1.9, 5, 4.2, '#544248', s * 0.2);
    oval(-3.8, 4.9, 11.43, 2.7, 0.95, 0.72, '#ffcc89', -0.48, -0.62);
  } else if (i === 4) {
    const grey = '#71616a',
      shadow = '#423641';
    oval(0, -6.4, 4, 14.7, 11.1, 11.8, shadow, 0, 0, 0, 16);
    for (const s of [-1, 1]) {
      oval(10.9 * s, 1, 6.1, 4.94, 8.6, 8.88, grey, 0.1, 0, 0.39 * s);
      for (let j = 0; j < 3; j++) {
        oval(
          s * (7.7 + j * 2.1),
          5.6 - j,
          11.5 - j * 3.31,
          5.91,
          5.6,
          3.9,
          j % 2 ? grey : '#877980',
          -0.38 * s,
          0,
          -0.71 * s
        );
      }
      oval(s * 12, 3.6, -5.6, 1.82, 1.82, 2.1, jade);
    }
    oval(0, -12.6, 12.6, 8.8, 8.7, 8.9, grey, 0, 0, 0, 14);
    rod(-15, -11, 12.5, 12, -11, 16.7, 1.08, gold);
    oval(12, -11, 16.7, 2.3, 2.2, 2.3, jade);
  } else {
    for (let j = 0; j < 13; j++) {
      const a = (tau * j) / 13;
      oval(
        10 * Math.sin(a),
        10 * Math.cos(a) - 0.9,
        3.8 + 3.9 * Math.cos(a),
        3.91,
        3.47,
        5.21,
        j % 2 ? hair : ink,
        a,
        0.35,
        -0.37,
        9
      );
    }
    oval(0, 0, 9.65, 13.6, 13, 7.96, '#b82c20', 0, 0, 0, 18);
    drum(0, 0, 8.7, 13.57, 3.2, '#d93a27', 13.51, 20);
    oval(0, 11.6, 8.86, 12.4, 8.6, 1.21, '#e03922', 0, 0.108, 0, 18);
    oval(0, 0, 17.6, 2, 2, 1.45, red);
    box(0, 12.95, 12, 6.3, 1.34, 4.33, cream, 0.38);
    box(0, 13.7, 12, 3, 0.38, 2.9, brass, 0, 0, 0, 0.78);
  }
}

function costume(b, i) {
  const { form, rod, box, drum, oval } = b;
  const w = waist[i],
    d = depth[i],
    s = shoulder[i];
  const c = cloth[i],
    tan = skin[i];
  drum(0, 0, 24.6, 4.84, 9.8, tan, 4.74, 12);
  oval(0, 0, 0.3, w + 0.4, 6.6, 4.9, trousers[i]);
  form(
    [
      [0.3, 0, 0],
      [0.5, w + 0.8, d],
      [5, w, d],
      [11, w + 0.2, d + 0.37],
      [17, s + 0.38, d + 0.66],
      [20, s + 0.64, d - 0.18],
      [22, s - 1.5, d - 1.2],
      [23.7, 3.7, 3.26],
      [23.7, 0, 0],
    ],
    c
  );
  form(
    [
      [0, w + 0.96, d + 0.17],
      [2.34, w + 0.78, d + 0.19],
    ],
    i === 4 ? wine : ink
  );
  box(0, d + 0.28, 1.2, 4.7, 1.18, 2.66, brass, 0.61);
  if (i === 0) {
    // Short red dress under a spotted jacket.
    form(
      [
        [-8, 0, 0],
        [-8, 11.35, 9.68, 0.55],
        [-4, 10.32, 8.45],
        [0.25, 8.98, 7.2],
      ],
      wine
    );
    form(
      [
        [-8.52, 11.53, 9.77, 0.55],
        [-7.81, 11.42, 9.7, 0.55],
      ],
      '#c22a37'
    );
    oval(0, d + 0.11, 12, 4, 1.1, 10.15, '#cc2330');
    for (const a of [-1, 1]) {
      rod(a * 7, d - 1.8, 21, a * 2, d + 1.2, 7, 2.11, '#ba631e', 0.71);
      for (let j = 0; j < 9; j++) {
        const x = 4.4 + ((j * 5) % 4) * 1.12,
          y = 3.2 + j * 1.96;
        oval(a * x, d * Math.sqrt(1 - (x / (w + 0.65)) ** 2) + 0.54, y, 1.08, 0.72, 0.65, ink, a * 0.56, 0.4, j * 0.56, 7);
        oval(
          a * (x - 0.55),
          -d * Math.sqrt(1 - ((x - 0.55) / (w + 0.7)) ** 2) - 0.12,
          y,
          1.23,
          0.64,
          0.96,
          hair,
          -a * 0.51,
          0,
          j * 0.72,
          7
        );
      }
    }
    oval(0, d + 1.44, 17, 1.17, 0.73, 1.51, gold);
  } else if (i === 1) {
    oval(0, d - 1.68, 21.2, 6.1, 1.74, 3.82, tan);
    for (const a of [-1, 1]) {
      const x = a * 7.97;
      rod(x, -3.6, 22, x, 5.5, 22, 3.48, '#207d4d', 3.1, 11);
      rod(x, 5.5, 22, x, 7.9, a > 0 ? 10 : 4.7, 3.24, '#126248', 3.54, 10);
      rod(x, 8.5, 21, x, 10.96, a > 0 ? 10 : 4.7, 1.03, '#3a9261', 0.4);
    }
    rod(-7.7, -3.3, 22.8, 7.7, -3.3, 22.8, 3.5, '#147356', 3.5, 10);
  } else if (i === 4) {
    drum(0, 0.3, 23, 5.69, 3.28, wine, 5.84, 14);
    for (let n = 0; n < 4; n++) {
      box(1.7, d + 0.71, 5.7 + n * 4.8, 4.5, 0.9, 0.71, gold, 0.22);
      oval(3.94, d + 0.41, 5.7 + n * 4.8, 0.63, 0.76, 0.7, brass);
    }
    for (let n = 0; n < 6; n++) {
      const x = n % 2 ? 6.77 : -5.4;
      const y = 5.2 + 5.9 * Math.floor(n / 2);
      for (let j = 0; j < 5; j++) {
        const a = (j * tau) / 5;
        oval(
          x + 1.24 * Math.sin(a),
          d * 0.83 + 0.34 - 0.64 * Math.sin(a) * Math.sign(x),
          y + 1.17 * Math.cos(a),
          1.08,
          0.63,
          1.09,
          '#ed7f86',
          0,
          0,
          0,
          7
        );
      }
      oval(x, d * 0.83 + 1.1, y, 0.86, 0.77, 0.86, gold, 0, 0, 0, 7);
    }
  } else {
    const edge = i === 2 ? '#411848' : i === 3 ? '#173464' : '#855938';
    oval(0, d - 0.94, 17.6, 5, 2.43, 6, i === 2 ? tan : white);
    for (const a of [-1, 1]) {
      rod(a * 5.96, d - 0.84, 22, a * 2.17, d + 1.13, 14, 2.64, edge, 0.32, 9);
      box(a * 5.27, d - 0.19, 10.31, 5.4, 1.29, 4.6, c, 0.56, 0.38 * a);
      box(a * 5.27, d + 0.32, 12.6, 5.81, 1.1, 1.09, edge, 0.33, 0.38 * a);
      if (i === 2) rod(a * 5, d + 0.54, 21, 0, d + 1.94, 11.82, 0.68, gold);
    }
    for (let j = 0; j < 3; j++) oval(0, d + 0.72, 4.68 + j * 3.28, 0.68, 0.68, 0.72, gold);
    if (i === 2) oval(0, d + 2.09, 11.49, 1.69, 0.89, 1.9, gold);
    if (i === 3) {
      box(6.8, d + 0.03, 13, 4.93, 2.31, 7, '#143159', 0.52, 0.57);
      box(6.8, d + 1.22, 13, 3.9, 0.46, 2.84, '#e7ad40', 0, 0.57);
    }
    if (i === 5)
      for (const a of [-1, 1]) {
        rod(8 * a, -4, 21.6, 8 * a, 4.34, 21.6, 1.09, '#b0804b');
      }
  }
}

function makeArm(T, kit, body, i, side) {
  const r = i === 1 ? 4.25 : i === 3 ? 3.93 : 3.22;
  const length = 12.15;
  const pivot = group(T, body, 'shoulder', side * (shoulder[i] + 0.24), 0, 19.1);
  const upper = kit.batch(pivot, 'sleeve');
  const sleeve = i === 1 ? skin[i] : cloth[i];
  const cuff = i === 1 ? skin[i] : trousers[i];
  upper.oval(0, 0, 0, r + 0.41, r + 0.49, r + 0.68, sleeve);
  upper.drum(0, 0, -5.78, r, 11.98, sleeve, r + 0.39, 11);
  if (i === 1) upper.oval(0, 1, -6.68, 4.29, 4.77, 5.79, skin[i]);
  else upper.drum(0, 0, -10.2, r + 0.19, 1.39, cuff, r + 0.18, 11);
  upper.finish();
  const joint = group(T, pivot, 'elbow', 0, 0, -length);
  const lower = kit.batch(joint, 'forearm');
  const c = [1, 3, 5].includes(i) ? skin[i] : cloth[i];
  lower.oval(0, 0, 0, r - 0.19, r - 0.23, r - 0.37, c);
  lower.drum(0, 0, -4.1, r - 0.57, 9.65, c, r - 0.17, 11);
  if (i !== 1) lower.drum(0, 0, -8, r, 1.5, i === 3 ? ink : gold, r, 10);
  lower.oval(0, 0.09, -11, 3.06, 3.36, 3.76, skin[i]);
  lower.oval(-side * 1.95, 1.89, -10.21, 1.67, 2.03, 2.3, skin[i]);
  if (side === -1) {
    if (i === 0) {
      lower.local(
        -0.22,
        1.63,
        -11.71,
        0.06,
        () => {
          lower.box(0, 0, 2.48, 6.81, 2.78, 9.43, cream, 0.66);
          lower.box(0, 1.42, 2.48, 3.8, 0.42, 3.89, jade, 0.18, 0, 0, 0.82);
          lower.oval(0, 1.72, 2.48, 1.25, 0.67, 1.29, red);
          lower.oval(-2, 1.61, -0.14, 1.21, 1, 1.91, skin[i]);
        },
        1.18
      );
    } else if (i === 3) {
      lower.local(
        -0.39,
        1.04,
        -12.69,
        -0.24,
        () => {
          lower.box(0, 0, 3.1, 6.9, 4.15, 13.8, ink, 0.83);
          lower.box(0, 2.18, 6.4, 4.9, 0.44, 2.69, '#73bba2');
          for (let j = 0; j < 3; j++) lower.box(0, 2.31, 2 + j * 0.9, 4.29, 0.42, 0.4, '#575363');
          lower.drum(-2, 0, 15, 0.72, 12.4, ink, 0.57, 8);
          lower.drum(1, 0, 10, 1.12, 2.29, brass);
          lower.oval(-2.63, 1.83, -0.33, 1.51, 1.49, 2.1, skin[i]);
        },
        1.45
      );
    } else if (i === 4) {
      lower.local(
        0.1,
        1.72,
        -13.57,
        -0.27,
        () => {
          lower.hoop(0, 0, -1.6, 3.69, 0.63, gold, 0, 0, 13);
          for (let j = -1; j <= 1; j++) {
            const x = j * 3.43,
              y = -14.37 + j;
            lower.hoop(2.44 * j, 0, -5.6, 1.45, 0.62, brass, 0, 0, 9);
            lower.rod(2.44 * j, 0, -6.8, x, 0, y, 0.73, brass);
            for (let k of [y, y + 1.5]) lower.box(x + 0.67, 0, k, 2.44, 1.28, 0.92, gold);
          }
        },
        0.57
      );
    }
  }
  lower.finish();
  return { pivot, joint, side };
}

function makeLeg(T, kit, parent, i, side) {
  const pants = i === 0 ? skin[i] : trousers[i];
  const r = i === 0 ? 3.23 : i === 3 ? 4.8 : 4.36;
  const thigh = group(T, parent, 'thigh');
  const upper = kit.batch(thigh, 'trousers');
  if (i === 0) {
    upper.drum(0, 0, -3.2, r + 0.21, 6.65, wine, r + 0.53, 11);
    upper.drum(0, 0, -10.75, r - 0.51, 10.1, pants, r, 11);
  } else upper.drum(0, 0, -limbLength / 2, r - 0.51, limbLength, pants, r + 0.43, 11);
  upper.oval(0, 0, 0, r + 0.3, r + 0.6, 4.52, trousers[i]);
  upper.oval(0, 0, -limbLength, r - 0.46, r - 0.4, r - 0.39, pants);
  upper.finish();
  const shin = group(T, parent, 'shin');
  const lower = kit.batch(shin, 'calf');
  lower.drum(0, 0, -limbLength / 2, r - 0.37, limbLength, pants, r - 0.63, 11);
  if (i === 0) lower.oval(0, -0.48, -5.2, 2.91, 3, 5.29, pants);
  else lower.drum(0, 0, -13.5, r, 2.4, i === 1 ? '#4c7764' : pants, r, 11);
  lower.finish();
  const shoe = group(T, parent, 'shoe');
  const leather = kit.batch(shoe, 'leather');
  leather.form(
    [
      [0, 0, 0],
      [0, 3.7, 6.28, 0.45],
      [0.39, 4.19, 6.83, 0.49],
      [1.65, 4.21, 6.89, 0.48],
      [2, 3.87, 6.61, 0.43],
      [2, 0, 0],
    ],
    ink,
    14
  );
  leather.oval(0, 1.25, 3.12, 4.23, 6.72, 2.38, boot[i], 0, 0, 0, 12);
  leather.oval(0, -0.89, 4.5, 4.03, 4.89, 3.33, boot[i]);
  if (i === 0 || i === 4) leather.box(0, 4.92, 5.49, 3.52, 1.82, 1.19, gold, 0.33);
  if (i === 1)
    leather.form(
      [
        [0.67, 4.23, 6.95, 0.5],
        [1.9, 4.28, 6.89, 0.46],
        [2.31, 3.9, 6.5, 0.4],
      ],
      cream,
      14
    );
  leather.finish();
  return { thigh, shin, shoe, side };
}

// Two equal links with a forward knee pole. Solve after transforming
// each planted foot back from the world, never by translating a walk cycle.
function articulate(T, root, body, head, arms, legs, i) {
  const down = new T.Vector3(0, -1, 0),
    delta = new T.Vector3(),
    bend = new T.Vector3();
  // Leave a slight bend when stepping down. The straight-knee limit
  // makes a very small change of height look like a snap.
  const maxLength = 2 * limbLength - 0.31;
  return (pose, scale = 1) => {
    const { x, z, h, yaw, feet, rise, sway, swing, drive, look, action = 0 } = pose;
    root.position.set(x, h, z);
    root.rotation.y = yaw;
    root.scale.setScalar(scale);
    const cos = Math.cos(yaw),
      sin = Math.sin(yaw);
    const hipX = sway * 0.38;
    let hips = 35.22 - 3.22 * drive + rise;
    legs.forEach(({ thigh, shoe, side }, j) => {
      const foot = feet[j];
      const u = foot.x - x,
        v = foot.z - z;
      shoe.position.set((cos * u - sin * v) / scale, (foot.h - h) / scale, (sin * u + cos * v) / scale);
      shoe.rotation.y = foot.yaw - yaw + side * 0.062;
      thigh.position.set(side * 4.99 + hipX, 0, side * swing * 1.02);
      const dx = shoe.position.x - thigh.position.x,
        dz = shoe.position.z - thigh.position.z;
      const reach = Math.sqrt(Math.max(0, maxLength ** 2 - dx * dx - dz * dz));
      const limit = shoe.position.y + ankle + reach;
      const softness = Math.max(0, 1 - Math.abs(limit - hips) / 2);
      hips = Math.min(hips, limit) - 0.5 * softness ** 2 * drive;
    });
    for (const { thigh, shin, shoe } of legs) {
      thigh.position.y = hips;
      delta.copy(shoe.position);
      delta.y += ankle;
      delta.sub(thigh.position);
      const l = delta.length();
      shin.position.copy(thigh.position).addScaledVector(delta, 0.5);
      delta.normalize();
      bend.set(0, 0, 1).addScaledVector(delta, -delta.z).normalize();
      shin.position.addScaledVector(bend, Math.sqrt(Math.max(0, limbLength ** 2 - (l * l) / 4)));
      delta.subVectors(shin.position, thigh.position).normalize();
      thigh.quaternion.setFromUnitVectors(down, delta);
      delta.copy(shoe.position);
      delta.y += ankle;
      delta.sub(shin.position).normalize();
      shin.quaternion.setFromUnitVectors(down, delta);
    }
    body.position.set(hipX, hips, 0.18);
    body.rotation.set(0.024 + drive * 0.087, 0.13 * swing, 0.036 * sway, 'YXZ');
    const tilt = [-0.142, -0.22, -0.08, -0.173, -0.15, -0.164][i];
    const expression = [-0.097, 0.063, -0.061, 0.093, 0, -0.089][i];
    head.rotation.set(
      tilt - drive * 0.055 - 0.105 * action,
      look - swing * 0.123 + expression * action,
      -sway * 0.047 + (1 - drive) * expression,
      'YXZ'
    );
    for (const { pivot, joint, side } of arms) {
      const holding = side === -1 && (i === 0 || i === 3 || i === 4);
      const curl = i === 1 ? 0.23 : i === 3 ? 0.13 : 0;
      pivot.rotation.set(
        (holding ? 0.29 : 0.535) * side * swing + 0.09,
        0,
        side * (0.17 + drive * 0.048 + curl * 0.52),
        'ZXY'
      );
      joint.rotation.x = (holding ? (i === 4 ? -0.74 : -1.43) : -0.37 - curl) - drive * 0.17;
      if (holding) {
        pivot.rotation.x -= (i === 4 ? 0.27 : 0.53) * action;
        joint.rotation.x += 0.31 * action;
      } else if (i === 1) {
        pivot.rotation.z += side * 0.67 * action;
        joint.rotation.x -= 1.36 * action;
      }
    }
  };
}

export function makeCast(T, parent, roles = seatColors.keys()) {
  const kit = workshop(T);
  return Array.from(roles, i => {
    const root = group(T, parent, 'actor-' + i);
    const body = group(T, root, 'torso');
    body.scale.y = [1, 1.09, 1.04, 0.99, 0.93, 0.97][i];
    const chest = kit.batch(body, 'costume');
    costume(chest, i);
    chest.finish();
    const head = group(T, body, 'head', 0, 0.53, 35.61);
    head.scale.y = 1 / body.scale.y;
    const bust = kit.batch(head, 'face');
    sculptFace(bust, i);
    hairstyle(bust, i);
    bust.finish();
    const arms = [-1, 1].map(side => makeArm(T, kit, body, i, side));
    const legs = [-1, 1].map(side => makeLeg(T, kit, root, i, side));
    const pose = articulate(T, root, body, head, arms, legs, i);
    return { root, pose };
  });
}
