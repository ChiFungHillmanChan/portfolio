import { $, caseStorage, dialog, escape, handSize, icon, refreshDialog, seatsFromMe, t } from './ui.js';
import { artwork } from './evidence.js';
import { cardName, group } from './cards.js';
import { CARD_IDS, deduce, markKey } from './deduction.js';

export { deduce };
const cycle = ['', '×', '?', '✓', '!'];
const tentative = mark => mark === '?' || mark === '!';
const strokes = {
  '×': 'M5 5Q11 12 19 18M18 4Q9 13 5 19',
  '✓': 'M3 12L9 19Q14 9 21 4',
  '?': 'M6 8C6 1 19 1 18 8C17 12 11 11 11 15M11 20L11.2 20',
  '!': 'M14 3Q12 9 11 14M10 19L10.2 19',
  '1': 'M7 9L14 4L11 20',
  '2': 'M6 8C9 1 20 2 17 8Q16 11 5 20Q12 18 18 19',
  '3': 'M6 6Q19 0 17 6Q16 9 10 11C22 8 17 23 5 19',
  '4': 'M12 3L5 14L19 13M16 6L13 20',
  '5': 'M19 4L9 5L6 12C21 4 19 24 5 19'
};

function pencil(mark, draw = false) {
  if (!mark) return '';
  return `<i class="pencil-text">${mark}</i><svg class="pencil${draw ? ' sketch' : ''}" aria-hidden="true"
    viewBox="0 0 24 24"><path pathLength="1" d="${strokes[mark]}"/></svg>`;
}

// The same pen digits as the picker, compressed horizontally only when a
// six-player cell is narrow. Keep the complete annotation as accessible text.
function seatNumbers(selected, group) {
  if (!selected.length) return '';
  const width = selected.length * 22 + 14;
  const strokesForSeats = selected.map((value, i) =>
    `<path transform="translate(${5 + 22 * i},0)" d="${strokes[value]}${i < selected.length - 1 ? 'M21 17l-2 5' : ''}"/>`
  ).join('');
  return `<span class="guess-numbers" data-size="${selected.length}" style="--units:${width}"><i class="pencil-text">${group}</i><svg aria-hidden="true" viewBox="0 0 ${width} 24" preserveAspectRatio="none"><path d="M8 2Q-2 12 6 22M${width - 7} 2q9 10 -1 20"/>${strokesForSeats}</svg></span>`;
}

function meaning(mark) {
  return {
    '✓': t('Has card', '持有'), '×': t('No card', '未持有'), '?': t('Maybe', '可能持有'),
    '!': t('Strong suspicion', '非常可疑'), '': t('Blank', '空白')
  }[mark];
}

// A number identifies the seat on the right, never the server's player ID.
// Older single-digit guesses remain tentative when a saved case is reopened.
function annotation(raw, numbers, players) {
  const legacy = typeof raw === 'string' && /^[1-5]$/.test(raw);
  const mark = legacy ? '?' : cycle.includes(raw) ? raw : '';
  const values = legacy ? [Number(raw)] : Array.isArray(numbers) ? numbers : [];
  const selected = tentative(mark) ? players.map((_, i) => i).filter(i => i && values.includes(i)) : [];
  return { mark, selected };
}

function seatIcon(p, index) {
  return `<span class="note-player"><span class="portrait">${artwork(p.character)}</span>${index ?
    `<span class="seat-index" aria-hidden="true">${index}</span>` : ''}</span>`;
}

function sheet(s, previous) {
  const stored = s.phase === 'finished' ? s.finalNotes : caseStorage(s).read('notebook');
  const sameGame = stored?.game === s.gameId && (stored.seat == null || stored.seat === s.me);
  const manual = sameGame ? stored.marks || {} : {};
  const names = sameGame ? stored.names || {} : {};
  const suspects = sameGame ? stored.suspects || {} : {};
  const automatic = s.settings?.autoMarks !== false;
  const { marks } = deduce(s, automatic);
  const players = seatsFromMe(s);
  const label = p => p.id === s.me ? t('You', '你') : escape(p.name);
  const value = (card, p) => {
    const id = markKey(card, p.id);
    const fact = marks.get(id);
    const fixed = fact === '✓' || fact === '×';
    const note = annotation(manual[id], suspects[id], players);
    const mark = fixed ? fact : note.mark || fact || '';
    const source = fixed || (!note.mark && fact) ? 'auto' : 'manual';
    return { id, mark, fixed, source, selected: fixed ? [] : note.selected };
  };
  const cell = (card, p, draw = false) => {
    const { id, mark, fixed, source, selected } = value(card, p);
    const group = selected.length ? ` (${selected.join(',')})` : '';
    const names = selected.map(number => label(players[number])).join(t(' or ', ' 或 '));
    const text = `${cardName(card)}, ${label(p)}, ${meaning(mark)}${group}${names ? ' · ' + names : ''}`;
    const hint = s.phase === 'finished' ? t('Final notes', '完場筆記') :
      fixed ? t('Confirmed', '已確定') : t('Edit mark', '編輯標記');
    const tags = seatNumbers(selected, group);
    const trace = draw || (fixed && previous?.has(id) && previous.get(id) !== mark);
    return `<button data-action="mark" data-id="${id}" class="${source}" data-mark="${mark}"
      aria-label="${text}" title="${text} · ${hint}" ${fixed || s.phase === 'finished' ? 'disabled' : ''}>${pencil(mark, trace)}${tags}</button>`;
  };
  // Use only marks visible on this sheet. A pencil mark can change the
  // circled clue but cannot become automatic evidence for other cells.
  const summary = index => {
    const held = new Set();
    const excluded = [];
    for (const card of sections[index]) {
      const row = players.map(p => value(card, p).mark);
      if (row.includes('✓')) held.add(card);
      else if (row.every(mark => mark === '×')) excluded.push(card);
    }
    const left = sections[index].filter(card => !held.has(card));
    const conflict = excluded.length > 1 || !left.length;
    const lead = conflict ? null : excluded[0] ?? (left.length === 1 ? left[0] : null);
    const count = lead == null ? left.length : 1;
    const status = conflict ? t('Check marks', '請核對標記') : t(`${count} left`, `剩 ${count} 張`);
    const explain = excluded.length ? t('Every player is marked ×', '所有玩家均標有 ×') :
      t('Only card left in this section', '此類別只剩下這張卡牌');
    return { held, lead, status, explain, names };
  };
  return { players, label, cell, summary, automatic, manual, names, suspects, value };
}

const sections = [0, 1, 2].map(i => CARD_IDS.filter(card => group(card) === i));
function rowLabel(card, { held, lead, explain, names }) {
  // The name is an independent annotation. If a deduction takes priority,
  // allow the player to erase their hidden annotation without changing a fact.
  const known = held.has(card) || card === lead;
  const note = names[card];
  const selected = card === lead || (!known && note === 'circle');
  const style = known ? (selected ? 'highlight' : 'ruled-out') :
    note === 'circle' ? 'highlight personal' : note === 'strike' ? 'ruled-out personal' : '';
  const next = known ? '' : !note ? 'strike' : note === 'strike' ? 'circle' : '';
  const reason = card === lead ? explain : held.has(card) ? t('Marked as held', '已標記為有人持有') :
    note === 'strike' ? t('Crossed out', '已劃去') : selected ? t('Circled', '已圈起') : '';
  const action = next === 'strike' ? t('Cross out', '劃去') : next === 'circle' ? t('Circle', '圈起') :
    note ? t('Erase my mark', '清除我的標記') : '';
  const text = [cardName(card), reason, action].filter(Boolean).join(' · ');
  return { style, text, selected, next, locked: known && !note };
}

// One continuous pen stroke with a small overlap at the top. Fit it to the
// words rather than the cell so a short name and a long room read alike.
function circle(draw = false) {
  return `<svg class="lead-circle${draw ? ' sketch' : ''}" aria-hidden="true" focusable="false"
    viewBox="0 0 160 40" preserveAspectRatio="none"><path pathLength="1" vector-effect="non-scaling-stroke"
    d="M125 5.6C96 1 42 2 16 6C5 7.8 1.5 13.6 2 22C2.5 31.3 11.5 35 30 36.4C58 38.6 119 36.6 143 33.1C155 31.3 159 24.6 157.7 17C156 7.3 146 4.4 130 3.5C119 2.7 109 3 99 4.2"/></svg>`;
}

function updateCircle(label, selected) {
  const previous = label.querySelector('.lead-circle');
  if (selected && !previous) label.insertAdjacentHTML('beforeend', circle(true));
  if (!selected) previous?.remove();
}

export function notebook(s, selected = 0) {
  dismissPalette?.();
  const detail = $('#modal[open] .note-detail');
  if (detail) {
    const card = Number(detail.dataset.card);
    $('#modal').contentBuilder = () => enlargedRow(s, card);
    refreshDialog();
  }
  const old = $('.notebook');
  const before = old ? new Map(Array.from(old.querySelectorAll('[data-action="mark"]'),
    button => [button.dataset.id, button.dataset.mark])) : null;
  const { players, label, cell, summary, automatic } = sheet(s, before);
  const headings = [t('People', '人物'), t('Weapons', '武器'), t('Rooms', '房間')];
  return `<div class="row book-head">
    <h2>${icon('book')} ${t('Notes', '筆記')}</h2>
    <span class="mark-mode">
      ${s.phase === 'finished' ? t('Final notes', '完場筆記') : automatic ? t('Auto marks on', '自動標記開啟') : t('Auto marks off', '自動標記關閉')}
    </span>
  </div>
  <nav class="book-tabs" aria-label="${t('Clue categories', '線索類別')}">
    ${headings.map((label, i) => `<button data-action="note-group" data-id="${i}"
      aria-pressed="${i === selected}">${label}</button>`).join('')}
  </nav>
  <div class="sheet" data-page="${selected}">
  <table class="notebook" style="--seats:${players.length}" aria-label="${t('Your private notes', '私人筆記')}">
    <thead><tr><th scope="col"><button data-action="note-help">${icon('help')} ${t('Marks', '標記')}</button></th>
      ${players.map((p, i) => `<th scope="col" data-seat="${p.id}"
          title="${label(p)} · ${handSize(p.count)}" aria-label="${i ? i + ' · ' : ''}${label(p)} · ${handSize(p.count)}"
          class="p${p.character}${p.id === s.turn ? ' active' : ''}">
        ${seatIcon(p, i)}
        <bdi>${label(p)}</bdi></th>`).join('')}</tr></thead>
    ${sections.map((list, i) => {
      const result = summary(i);
      return `<tbody data-group="${i}"><tr class="section"><th scope="rowgroup" colspan="${players.length + 1}">
          <span>${headings[i]}</span><small aria-live="polite">${result.status}</small></th></tr>
        ${list.map(card => {
          const { style, text, selected, locked } = rowLabel(card, result);
          const zoom = t(`Enlarge ${cardName(card)}`, `放大${cardName(card)}所在的一行`);
          // A turn redraws the whole table. Only trace a newly discovered lead.
          const ink = selected ? circle(!$(`.notebook tr.highlight[data-card="${card}"]`)) : '';
          return `<tr data-card="${card}" class="${style}">
            <th scope="row"><button data-action="note-row" data-id="${card}" aria-disabled="${locked || s.phase === 'finished'}" ${s.phase === 'finished' ? 'disabled' : ''} aria-label="${text}" title="${text}">
              <span>${cardName(card)}${ink}</span></button><button data-action="note-zoom" data-id="${card}"
                aria-haspopup="dialog" aria-label="${zoom}" title="${zoom}">${icon('search')}</button></th>
            ${players.map(p => `<td>${cell(card, p)}</td>`).join('')}</tr>`;
        }).join('')}
      </tbody>`;
    }).join('')}
  </table>
  <p class="sheet-tip">${s.phase === 'finished' ? '' : t('Tap a name to mark it.', '點按卡名即可標記。')} ${icon('search')} ${t('Enlarge row', '放大整行')}</p>
  </div>`;
}

function enlargedRow(s, card) {
  const { players, label, cell, summary } = sheet(s);
  const { style, text, selected } = rowLabel(card, summary(group(card)));
  return [`<span class="detail-name ${style}" title="${text}">${cardName(card)}${selected ? circle() : ''}</span>`,
    `<div class="note-detail" data-card="${card}">
    ${players.map((p, i) => `<div class="row p${p.character}">${seatIcon(p, i)}
      <bdi>${label(p)}</bdi>${cell(card, p)}</div>`).join('')}
  </div><p>${t('Use ? for a possibility, ! for a strong suspicion. Pick one or more player numbers.', '「?」代表可能持有，「!」代表非常可疑。可選擇一個或多個玩家編號。')}</p>`];
}

let dismissPalette;
export function closePalette() {
  dismissPalette?.();
}

function palette(anchor, players, current, write, compact) {
  dismissPalette?.();
  const panel = document.createElement('div');
  panel.className = 'mark-palette' + (compact ? ' quick-tags' : '');
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', anchor.getAttribute('aria-label'));
  const eraser = '<svg aria-hidden="true" class="pencil" viewBox="0 0 24 24"><path d="M10 20H8L2 14L14 2L21 9L10 20ZM7 9L14 16M9 20H22"/></svg>';
  panel.innerHTML = `${compact ? '' : ['×', '✓', '?', '!', ''].map(value => {
    const label = value ? meaning(value) : t('Erase', '清除');
    return `<button data-value="${value}" aria-label="${label}" title="${label}">${value ? pencil(value) : eraser}</button>`;
  }).join('')}
    <div class="guess-prompt"><span>${t('Who might have it?', '誰可能持有？')}</span>
      <button data-done>${t('Done', '完成')}${icon('check')}</button></div>
    <div class="guess-seats">${players.slice(1).map((p, i) => {
      const number = i + 1;
      const name = escape(p.name);
      return `<button class="p${p.character}" data-number="${number}" aria-label="${number} · ${name}" title="${name}">
        <span class="guess-option">${pencil(String(number))}${artwork(p.character)}</span><bdi>${name}</bdi>
      </button>`;
    }).join('')}</div>`;
  (anchor.closest('dialog,main') || document.body).append(panel);
  anchor.setAttribute('aria-expanded', 'true');
  const box = anchor.getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: h } = panel;
  const y = box.bottom + h + 12 <= window.innerHeight ? box.bottom + 6 : box.top - h - 6;
  panel.style.left = Math.max(6, Math.min(window.innerWidth - w - 6, box.left + (box.width - w) / 2)) + 'px';
  panel.style.top = Math.max(6, Math.min(window.innerHeight - h - 6, y)) + 'px';
  const events = ['click', 'focusin', 'keydown', 'scroll', 'close'];
  function refresh() {
    const { mark, selected } = current();
    for (const button of panel.querySelectorAll('[data-value],[data-number]')) {
      const active = button.hasAttribute('data-number') ? selected.includes(Number(button.dataset.number)) :
        mark === button.dataset.value;
      button.setAttribute('aria-pressed', String(active));
    }
    panel.querySelector('.guess-prompt span').textContent = mark === '!' ?
      t('Strong suspicion', '非常可疑') : t('Who might have it?', '誰可能持有？');
  }
  function close() {
    for (const type of events) document.removeEventListener(type, outside, true);
    window.removeEventListener('resize', close);
    panel.remove();
    anchor.removeAttribute('aria-expanded');
    dismissPalette = null;
  }
  function done() {
    close();
    anchor.focus({ preventScroll: true });
  }
  function outside(event) {
    if (event.type === 'keydown') {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      done();
    } else if (event.type === 'close') {
      if (event.target.contains(panel)) close();
    } else if (!panel.contains(event.target)) close();
  }
  panel.onclick = event => {
    const choice = event.target.closest('button');
    if (!choice || !anchor.isConnected) return;
    if (choice.hasAttribute('data-done')) return done();
    const { mark, selected } = current();
    const number = Number(choice.dataset.number);
    if (number) {
      const next = selected.includes(number) ? selected.filter(n => n !== number) : [...selected, number].sort();
      write(tentative(mark) ? mark : '?', next);
    } else {
      const value = choice.dataset.value;
      write(value, tentative(value) ? selected : []);
      if (!tentative(value)) return done();
    }
    refresh();
  };
  refresh();
  dismissPalette = close;
  for (const type of events) document.addEventListener(type, outside, true);
  window.addEventListener('resize', close);
  if (!compact) (panel.querySelector('[aria-pressed=true]') || panel.firstElementChild).focus({ preventScroll: true });
}

// Full-size tablet and desktop sheets share the picker. On a phone a tap
// cycles the symbol and only tentative marks need the smaller number tray.
function usePalette(event) {
  if (event?.pointerType === 'mouse' || (event?.isTrusted && !event.detail)) return true;
  if (!event?.pointerType && !event?.detail) return false;
  const touch = event.pointerType || event.sourceCapabilities?.firesTouchEvents ||
    window.matchMedia?.('(pointer:coarse)').matches || window.navigator.maxTouchPoints;
  return !touch || window.matchMedia?.('(min-width:720px) and (min-height:561px), (min-width:970px)').matches;
}

export function noteClick(s, action, id, event) {
  if (action === 'note-help') {
    return dialog(() => [t('Your private notes', '私人筆記'), `<ul class="legend">
      <li>${t('Select a box to mark it. On a phone, tap to cycle. Use the magnifier for larger boxes.', '點按方格選擇標記。使用手機時，重複點按即可切換標記。點按放大鏡可放大整行。')}</li>
      <li>${t('× no card · ✓ has card · ? maybe · ! strong suspicion', '× 未持有　✓ 持有　? 可能持有　! 非常可疑')}</li>
      <li>${t('Player numbers follow the portraits in turn order, starting after you. Pick any numbers under ? or !. Tap a number again to remove it.', '玩家編號由你的下一位玩家開始，按回合順序排列。選擇「?」或「!」後，再選擇玩家編號。再次點按編號即可取消。')}</li>
      <li>${t('? (1,3) means player 1 or 3 might have it. ! (1) means you strongly suspect player 1. Only you can see these guesses.', '? (1,3) 表示 1 號或 3 號可能持有此牌。! (1) 表示你非常懷疑 1 號持有此牌。只有你能看到這些推測。')}</li>
      <li>${t('Tap a name to cross it out in blue, circle it, then erase. This leaves player marks intact.', '重複點按卡名可依次用藍筆劃去、圈起及清除標記。玩家方格內的標記會保留。')}</li>
      <li>${t('Red lines rule cards out. Your own cards are always crossed out.', '紅線代表已排除的線索。你的手牌會自動劃去。')}</li>
      <li>${t('A red circle marks a possible answer. Every player has a × for that card, or every other card in that section has a ✓.', '紅圈標出可能的答案。若所有玩家在同一張牌上均標有 ×，或同類別的其他牌均有 ✓，這張牌便會被圈起。')}</li>
      <li>${t('Auto marks use passes, cards shown to you and answers that only one card can explain.', '自動標記會參考沒有相符卡牌的玩家及你看過的卡牌。若某次回應只可能對應一張卡牌，系統也會自動標記。')}</li>
    </ul>`]);
  }
  const [card, seat] = id.split('-').map(Number);
  if (!CARD_IDS.includes(card)) return;
  if (action === 'note-zoom') return dialog(() => enlargedRow(s, card));
  if (s.phase === 'finished') return;
  const { manual, names, suspects, players, cell, summary, value } = sheet(s);
  const player = players.find(p => p.id === seat);
  const selector = `button[data-action="mark"][data-id="${id}"]`;
  function record() {
    caseStorage(s).save('notebook', { game: s.gameId, seat: s.me, marks: manual, names, suspects });
    updateRows(card, summary(group(card)));
    document.dispatchEvent(new window.CustomEvent('midnight:write'));
  }
  if (action === 'note-row') {
    const { next, locked } = rowLabel(card, summary(group(card)));
    if (locked) return;
    if (next) names[card] = next;
    else delete names[card];
    record();
    return;
  }
  if (!player || id !== markKey(card, seat) || !$(`.notebook ${selector}:enabled`)) return;
  function write(mark, numbers = []) {
    if ((manual[id] || '') === mark && String(suspects[id] || '') === String(numbers)) return;
    if (mark) manual[id] = mark;
    else delete manual[id];
    if (numbers.length) suspects[id] = numbers;
    else delete suspects[id];
    updateCell(selector, cell(card, player, true));
    record();
  }
  const anchor = event?.target?.closest(selector);
  const current = () => value(card, player);
  if (anchor && usePalette(event)) return palette(anchor, players, current, write, false);
  const next = cycle[(cycle.indexOf(manual[id] || '') + 1) % cycle.length];
  write(next);
  if (anchor && tentative(next) && (event.pointerType || event.detail)) palette(anchor, players, current, write, true);
}

function updateCell(selector, html) {
  // Patch the same box in the ledger and enlarged row. Keep the user's finger,
  // focus and scroll position on that exact cell, even during repeated taps.
  const template = document.createElement('template');
  template.innerHTML = html;
  const updated = template.content.firstElementChild;
  for (const button of document.querySelectorAll(selector)) {
    button.innerHTML = updated.innerHTML;
    button.className = updated.className;
    button.dataset.mark = updated.dataset.mark;
    button.title = updated.title;
    button.setAttribute('aria-label', updated.getAttribute('aria-label'));
  }
}

function updateRows(card, result) {
  const section = $(`.notebook tbody[data-group="${group(card)}"]`);
  section.querySelector('.section small').textContent = result.status;
  for (const row of section.querySelectorAll('tr[data-card]')) {
    const { style, text, selected, locked } = rowLabel(Number(row.dataset.card), result);
    const strike = !row.classList.contains('ruled-out') && style.includes('ruled-out');
    row.className = style;
    if (strike) row.classList.add('sketch');
    const button = row.querySelector('[data-action="note-row"]');
    button.title = text;
    button.setAttribute('aria-label', text);
    button.setAttribute('aria-disabled', String(locked));
    updateCircle(button.querySelector('span'), selected);
  }
  const detail = $('#modal .detail-name');
  if (detail) {
    const { style, text, selected } = rowLabel(card, result);
    detail.className = 'detail-name ' + style;
    detail.title = text;
    updateCircle(detail, selected);
  }
}
