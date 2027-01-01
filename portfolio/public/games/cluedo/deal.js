import { cardLabel, cardStrip, categories } from './cards.js';
import { artwork } from './evidence.js';
import { escape, gem, icon, seatsFromMe, t } from './ui.js';

// Show category emblems only. The solution and other hands are never
// inputs to this sequence, even in an offline game.
const emblems = [
  '<circle cx="32" cy="22" r="12"/><path d="M9 54c1-11 7-16 15-17l8 10 8-10c8 1 14 6 15 17ZM29 38h6l-3 4Z"/>',
  '<path d="M52 8 45 27 29 43l-8-8L37 19ZM15 31l18 18M12 49l9-9 3 3-9 9ZM8 48l8 8M29 34l14-14"/>',
  '<path d="M9 54h46M15 54V26a17 17 0 0 1 34 0v28M21 54V26a11 11 0 0 1 22 0v28M21 27h22M32 27v27M27 40v3m10-3v3"/>'
];
const reverse = `<span class="deal-back">${gem}</span>`;
const flight = 320, interval = 66;
const phases = {
  seal: ['Sealing the solution', '密封案件答案'],
  shuffle: ['Shuffling the deck', '洗牌中'],
  deal: ['Dealing the cards', '發牌中'],
  hand: ['Your hand', '你的手牌'],
  close: ['Hand collected', '已收好手牌']
};

function envelope() {
  return `<div class="case-packet" aria-hidden="true">
    <div class="packet-lining"></div>
    ${emblems.map((path, i) => `<div class="category-back" style="--i:${i - 1}">
      <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.6"
        stroke-linecap="round" stroke-linejoin="round">${path}</svg><b></b></div>`).join('')}
    <div class="packet-pocket"></div><div class="packet-flap"></div>
    <div class="wax">${gem}</div>
  </div>`;
}

// The live roster is laid out underneath the modal. Use those precise
// medallion centres, including a phone's leftmost seat. Short landscape
// screens without a visible roster get a temporary pair of side rails.
function destinations(panel, seats) {
  const { clientWidth: w, clientHeight: h } = panel;
  const real = seats.map(p => document.querySelector(
    `#app .roster [data-seat="${p.id}"] .player-medallion .portrait`
  )?.getBoundingClientRect());
  if (real.every(r => r?.width && r.height)) {
    return real.map(r => ({ x: r.left + r.width / 2, y: r.top + r.height / 2, d: r.width }));
  }
  // Some compact layouts hide the whole roster. Keep the first seat
  // on the left and leave enough room for legible cards underneath.
  if (h > w) {
    const gap = w / seats.length;
    const d = Math.min(50, gap * .66, h * .075);
    const y = (panel.parentElement.querySelector('.opening-actions')?.getBoundingClientRect().bottom || 48) + d / 2 + 12;
    return seats.map((_, i) => ({ x: (i + .5) * gap, y, d }));
  }
  const rows = seats.length - 1;
  const d = Math.min(w * .12, 76, (h - 62) / rows * .65);
  return seats.map((_, i) => ({
    x: i ? w - d * .8 - 12 : d * .8 + 12,
    y: i ? 60 + (i - .5) * (h - 60) / rows : h / 2, d
  }));
}

const pixels = (node, name, value) => node.style.setProperty('--' + name, value + 'px');

// Measure the resting card boxes, ignoring their animated transforms.
// This also handles the second row and a centred last pair on phones.
function layout(panel, seats) {
  const w = panel.clientWidth, h = panel.clientHeight;
  if (!w || !h) return;
  const targets = destinations(panel, seats);
  const [mine, ...others] = targets;
  const oneLine = targets.every(p => Math.abs(p.y - mine.y) < mine.d / 2);
  const row = oneLine || targets.every(p => p.y < h * .35);
  const left = row ? 10 : mine.x + mine.d / 2 + 14;
  const right = row ? w - 10 : Math.min(...others.map(p => p.x - p.d / 2)) - 14;
  const width = Math.max(1, right - left);
  const top = row ? Math.max(...targets.map(p => p.y + p.d / 2)) + 36 : Math.max(12, h * .07);
  const space = h - top;
  const packY = top + space * .3;
  const cards = panel.querySelectorAll('.dealt-hand .clue');
  const narrow = width < 600 && space > width * .88;
  const columns = narrow && cards.length > 3 ? (cards.length === 4 ? 2 : 3) : cards.length;
  const rows = Math.ceil(cards.length / columns);
  const gap = Math.min(width * .02, 14);
  const card = Math.min(181, (width - (columns - 1) * gap) / columns,
    space * (rows === 1 ? .27 : .158));
  // Centred where possible, inset only as far as the actual seat rail.
  const span = card * columns + gap * (columns - 1);
  const centre = Math.min(w / 2, right - span / 2);
  const height = card * 4 / 3 * rows + gap * (rows - 1);
  const handTop = Math.max(top + space * .46, top + space * .63 - height / 2);
  panel.style.setProperty('--columns', columns);
  pixels(panel, 'card', card);
  pixels(panel, 'spacing', gap);
  pixels(panel, 'centre', centre);
  const firstSeatTop = Math.min(...others.map(p => p.y - p.d / 2));
  const above = firstSeatTop - panel.querySelector('h2').offsetHeight - 10;
  pixels(panel, 'heading', row ? top : Math.max(10, Math.min(above, top)));
  pixels(panel, 'origin', packY);
  pixels(panel, 'hand-width', span);
  pixels(panel, 'hand-top', handTop);
  panel.classList.toggle('paired-seats', row && !oneLine);
  panel.classList.toggle('two-rows', rows === 2);

  panel.querySelectorAll('[data-recipient]').forEach(node => {
    const { x, y, d } = targets[Number(node.dataset.recipient)];
    pixels(node, 'seat-x', x);
    pixels(node, 'seat-y', y);
    pixels(node, 'diameter', d);
  });
  const positions = Array.from(cards, card => {
    let x = card.offsetWidth / 2, y = card.offsetHeight / 2;
    for (let node = card; node && node !== panel; node = node.offsetParent) {
      x += node.offsetLeft;
      y += node.offsetTop;
    }
    return { card, x, y };
  });
  for (const { card, x, y } of positions) {
    pixels(card, 'start-x', w / 2 - x);
    pixels(card, 'start-y', packY - y);
    pixels(card, 'home-x', mine.x - x);
    pixels(card, 'home-y', mine.y - y);
  }
}

export function dealCards(stage, state, reduced, done) {
  const hand = [...state.hand].sort((a, b) => a - b);
  const seats = seatsFromMe(state);
  const flights = [], timings = [];
  const counts = seats.map(() => 0);
  const last = seats.map(() => 0);
  // Round-robin order is public. Other hands are represented only by backs.
  for (let i = 0; i < 18; i++) {
    const seat = seats.indexOf(state.players[i % seats.length]);
    const delay = i * interval;
    counts[seat]++;
    last[seat] = delay + flight;
    if (seat === 0) timings.push(delay);
    else flights.push(`<i class="to-seat" data-recipient="${seat}" style="--delay:${delay}ms">${reverse}</i>`);
  }

  const panel = document.createElement('section');
  panel.className = 'deal-stage';
  panel.innerHTML = `<h2 aria-live="polite"></h2>
    ${envelope()}
    <div class="deal-table" style="--flight:${flight}ms">
      <div class="deal-seats" aria-hidden="true">
        ${seats.map((p, i) => `<div class="deal-seat p${p.character}${i ? '' : ' mine'}" data-recipient="${i}"
            style="--arrive:${last[i]}ms">
          <span class="portrait">${artwork(p.character)}</span>
          <span class="deal-count">${icon('card')}${counts[i]}</span>
          <bdi>${i ? escape(p.name) : ''}</bdi>
        </div>`).join('')}
      </div>
      <div class="pack" aria-hidden="true">${reverse.repeat(8)}</div>
      <div class="flights" aria-hidden="true">${flights.join('')}</div>
      <div class="dealt-hand" data-size="${hand.length}">
        ${cardStrip(hand)}
      </div>
    </div>`;
  const cards = panel.querySelectorAll('.dealt-hand .clue');
  cards.forEach((card, i) => {
    card.style.setProperty('--delay', timings[i] + 'ms');
    card.style.setProperty('--return', i * 34 + 'ms');
    card.insertAdjacentHTML('beforeend', reverse);
  });

  let timer;
  const position = () => layout(panel, seats);
  function translate() {
    panel.querySelector('h2').textContent = t(...phases[panel.dataset.phase]);
    panel.querySelector('.mine bdi').textContent = t('You', '你');
    panel.querySelectorAll('.category-back b').forEach((label, i) => { label.textContent = t(...categories[i]); });
    cards.forEach((card, i) => { card.querySelector('.card-name').innerHTML = cardLabel(hand[i]); });
    position();
  }
  function phase(name, duration, next) {
    panel.dataset.phase = name;
    translate();
    timer = setTimeout(next, duration);
  }
  function hold() {
    phase('hand', 2000, reduced ? done : () => phase('close', 1320, done));
  }
  stage.append(panel);
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(position) : null;
  observer?.observe(panel);
  window.addEventListener('resize', position);
  if (reduced) hold();
  else phase('seal', 1660, () => phase('shuffle', 800, () =>
    phase('deal', flight + 17 * interval, hold)));
  return {
    translate,
    stop() {
      clearTimeout(timer);
      observer?.disconnect();
      window.removeEventListener('resize', position);
      panel.remove();
    }
  };
}
