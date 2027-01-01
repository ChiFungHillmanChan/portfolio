// Local lettering keeps the type crisp even as the camera passes the signs.
const brush = '"Weibei TC","Kaiti TC",KaiTi,"Songti TC","Noto Serif CJK HK",serif';

function surface(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const c = canvas.getContext('2d');
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineJoin = 'round';
  c.lineCap = 'round';
  return c;
}

function wash(c, y, h, ...colors) {
  const gradient = c.createLinearGradient(0, y, 0, y + h);
  colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
  return gradient;
}

function gold(c, y, h) {
  return wash(c, y, h, '#ffdc83', '#fffbd2', '#ffce5d', '#c57122', '#ffda72');
}

function panel(c, x, y, w, h, fill, edge, weight = 3) {
  c.fillStyle = fill;
  c.fillRect(x, y, w, h);
  c.lineWidth = weight;
  c.strokeStyle = edge;
  c.strokeRect(x, y, w, h);
}

function disc(c, x, y, r, fill) {
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fillStyle = fill;
  c.fill();
}

function embossed(c, text, x, y, size) {
  c.font = `bold ${size}px ${brush}`;
  c.strokeStyle = '#380b08';
  c.lineWidth = 12;
  c.strokeText(text, x, y + 9);
  c.strokeStyle = '#b85c1b';
  c.lineWidth = 7;
  c.strokeText(text, x, y + 4);
  c.fillStyle = gold(c, y - size / 2, size);
  c.fillText(text, x, y);
}

export function marquee() {
  const c = surface(1536, 384);
  const trim = gold(c, 0, 384);
  panel(c, 0, 0, 1536, 384, '#34121a', trim, 15);
  panel(c, 45, 45, 1446, 294, wash(c, 45, 294, '#580e15', '#be201c', '#7d0914', '#410617'), trim, 6);
  panel(c, 55, 55, 1426, 274, 'transparent', '#ffa236');
  for (const side of [1, -1]) {
    c.save();
    if (side < 0) c.translate(1536, 0);
    c.scale(side, 1);
    c.fillStyle = trim;
    for (let i = -2; i <= 2; i++) c.fillRect(78, 166 + 20 * i, 106 - 28 * Math.abs(i), 9);
    c.fillRect(142, 301, 303, 3);
    c.fillRect(266, 310, 179, 2);
    c.restore();
  }
  [...'鴻運電影廠'].forEach((letter, i) => embossed(c, letter, 768 + 225 * (i - 2), 167, 211));
  c.fillStyle = '#ffe7a0';
  c.font = 'bold 32px Georgia,serif';
  const caption = 'FORTUNE FILM STUDIOS';
  [...caption].forEach((letter, i) => c.fillText(letter, 768 + 30 * (i - (caption.length - 1) / 2), 302));

  function lamp(x, y) {
    const bloom = c.createRadialGradient(x, y, 4, x, y, 38);
    bloom.addColorStop(0, '#ffcd43');
    bloom.addColorStop(.35, '#ff802690');
    bloom.addColorStop(1, '#ff660000');
    disc(c, x, y, 38, bloom);
    disc(c, x, y, 9, '#ffbf41');
    disc(c, x, y, 7, '#fffdd6');
  }
  for (const y of [25, 359]) for (let i = 0; i <= 32; i++) lamp(25 + i * 1486 / 32, y);
  for (const x of [25, 1511]) for (let i = 1; i < 8; i++) lamp(x, 25 + i * 334 / 8);
  return c.canvas;
}

// A single painting with its centre at u=.5, shared by both sliding leaves.
export function gate() {
  const c = surface(1536, 1024);
  const brass = gold(c, 0, 1024);
  const lacquer = wash(c, 0, 1024, '#3a0e0d', '#a82519', '#68110e', '#340918');
  for (const side of [1, -1]) {
    c.save();
    if (side < 0) c.translate(1536, 0);
    c.scale(side, 1);
    panel(c, 0, 0, 768, 1024, lacquer, '#260810', 14);
    for (const [y, h] of [[54, 172], [268, 488], [798, 172]]) {
      panel(c, 64, y, 640, h, '#260c13', brass, 5);
      const enamel = wash(c, y, h, '#081c24', '#165052', '#041b22');
      panel(c, 76, y + 12, 616, h - 24, h > 200 ? lacquer : enamel, '#cc863e');
      panel(c, 89, y + 25, 590, h - 50, 'transparent', '#da8233', 2);
      if (h > 200) {
        for (let x = 130; x < 670; x += 63) {
          panel(c, x, y + 36, 8, h - 72, '#400c0a55', '#f682421c', 2);
        }
      } else {
        for (let x = 144; x <= 624; x += 80) {
          c.save();
          c.translate(x, y + h / 2);
          c.rotate(Math.PI / 4);
          panel(c, -31, -31, 62, 62, 'transparent', '#cf843c', 4);
          panel(c, -16, -16, 32, 32, '#33101a', '#e9b05d', 3);
          c.restore();
        }
      }
    }
    for (const x of [32, 736]) for (let y = 62; y < 1000; y += 100) {
      disc(c, x, y + 4, 14, '#290e11');
      disc(c, x, y, 12, gold(c, y - 12, 24));
    }
    // Ring pulls with a recessed centre and an offset shadow on the wood.
    disc(c, 366, 514, 75, '#2a0811');
    disc(c, 366, 507, 72, gold(c, 435, 144));
    disc(c, 366, 507, 62, '#183636');
    disc(c, 366, 507, 27, gold(c, 480, 54));
    for (const [y, color] of [[580, '#280c09'], [572, gold(c, 505, 134)]]) {
      c.beginPath();
      c.arc(366, y, 65, 0, Math.PI * 2);
      c.lineWidth = 15;
      c.strokeStyle = color;
      c.stroke();
    }
    c.restore();
  }
  const rim = gold(c, 224, 576);
  for (const [radius, color] of [[296, '#2d0a09'], [286, rim], [268, '#122c30'], [223, rim], [214, lacquer]]) {
    disc(c, 768, 512, radius, color);
  }
  c.save();
  c.translate(768, 512);
  for (let i = 0; i < 48; i++) {
    c.rotate(Math.PI / 24);
    panel(c, -11, -256, 22, 21, 'transparent', '#edb558', 4);
  }
  c.restore();
  embossed(c, '吉', 768, 514, 316);
  c.fillStyle = '#19060af0';
  c.fillRect(764, 0, 8, 1024);
  return c.canvas;
}

export function neon(text, color) {
  const c = surface(256, 1024);
  panel(c, 0, 0, 256, 1024, wash(c, 0, 1024, '#192b39', '#120c1b', '#152630'), '#030810', 12);
  c.shadowColor = color;
  const letters = [...text].slice(0, 4);
  const spacing = Math.min(222, 820 / letters.length);
  c.font = `bold 168px ${brush}`;
  for (const [width, blur, paint] of [[11, 24, color], [7, 9, color], [2.5, 3, '#fffce9']]) {
    c.strokeStyle = paint;
    c.lineWidth = width;
    c.shadowBlur = blur;
    c.strokeRect(19, 20, 218, 984);
    for (const y of [62, 962]) {
      c.beginPath();
      c.moveTo(60, y);
      c.lineTo(196, y);
      c.stroke();
    }
    letters.forEach((letter, i) => c.strokeText(letter, 128, 512 + (i - (letters.length - 1) / 2) * spacing));
  }
  return c.canvas;
}
