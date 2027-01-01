import { $, dialog, escape, handSize, icon, read, seatsFromMe, settingsButton, t } from './ui.js';
import { canAccuse } from './engine.js';
import { artwork } from './evidence.js';
import { cardName, cardLabel, categories, group, hand, activity, inspect, cardStrip, answerStrip, gallery, shownTo } from './cards.js';
import { closePalette, notebook, noteClick } from './notebook.js';
import { mapFor, pawnOffset, PASSAGE } from './map.js';
import { hatch, projected, passageEnds } from './studio-layout.js';

const cards = Array.from({ length: 21 }, (_, i) => i);
const inGroup = g => cards.filter(id => group(id) === g);
const player = (s, id) => s.players.find(p => p.id === id);
const name = (s, id) => escape(player(s, id).name);
const dieFace = die => String.fromCodePoint(0x267f + die);
const roomName = pos => cardName(pos + 12);
const blocked = s => s.players.filter(p => p.id !== s.me).map(p => p.pos);
const streets = {
  west: ['Lantern Steps', '燈籠石級'], east: ['Harbour Steps', '海景石級'],
  terrace: ['Garden Terrace', '花台小徑'], carpet: ['Red Carpet', '紅地氈'],
  pier: ['Waterfront', '海旁棧道']
};
function where(s, pos) {
  if (pos < 9) return roomName(pos);
  const map = mapFor(s.scene);
  if (map.STARTS.includes(pos)) return t('Start', '起點');
  return s.scene === 'studio' ? t(...streets[map.lane(pos)]) : t('Corridor', '走廊');
}

function passageName(s, room) {
  if (s.scene !== 'studio') return t('Passage', '密道');
  return room === 0 || room === 8 ? t('Fire stairs', '走火梯') : t('Goods lift', '貨運升降機');
}

let game, turn, destination, goal, picks, accusation, zoomed, sceneHidden, pickStep, phase;
let notesOpen = false, noteGroup = 0, lastTap;

export function resetTable() {
  closePalette();
  game = turn = phase = goal = destination = picks = accusation = null;
  zoomed = sceneHidden = false;
  notesOpen = false;
  noteGroup = 0;
  const journal = $('#journal');
  if (journal?.open) journal.close();
  journal?.replaceChildren();
}

function prepare(s) {
  if (game !== s.gameId) {
    resetTable();
    game = s.gameId;
  }
  if (phase !== s.phase) {
    phase = s.phase;
    sceneHidden = false;
  }
  if (turn !== s.turnNumber) {
    turn = s.turnNumber;
    sceneHidden = false;
    destination = goal = lastTap = null;
    picks = [null, null];
    pickStep = 0;
    accusation = null;
  }
}

// Only an explicit pass rules out all three cards. Seats after the first
// refutation haven't been asked and must never be labelled as a pass.
function response(s, entry, id) {
  if (!entry) return null;
  if (entry.player === id) return ['asking', '…', t('Asking', '提問')];
  if (entry.passed?.includes(id)) return ['passed', '×', t('No match', '無相符卡牌')];
  if (entry.by !== id) return null;
  return s.phase === 'show' ? ['deciding', '?', t('Choosing', '選牌中')] :
    ['showed', '✓', t('Showed', '已出示')];
}

const showLog = () => read('case-log', 'localStorage') !== false;

function roster(s, detailed = false) {
  const entry = lastSuggestion(s);
  const seats = seatsFromMe(s);
  return `<ol class="${detailed ? 'guest-roster' : 'roster'}" style="--opponents:${seats.length - 1}">${seats.map((p, number) => {
    const status = response(s, entry, p.id);
    const self = p.id === s.me;
    const tag = self ? 'button' : 'span';
    const size = handSize(p.count);
    const openHand = self ? `data-action="hand" aria-haspopup="dialog" aria-label="${t('View your hand', '查看手牌')} · ${size}"` : '';
    const place = !p.online ? t('Offline', '離線') : p.out ? t('Out', '出局') : where(s, p.pos);
    const label = status ? status[2] : place;
    const title = [escape(p.name), cardName(p.character), size, place, status?.[2]].filter(Boolean).join(' · ');
    return `<li class="p${p.character} ${self ? 'local-seat' : ''} ${p.id === s.turn ? 'active' : ''} ${p.out ? 'out' : ''} ${!p.online ? 'offline' : ''}"
        title="${title}" data-seat="${p.id}" data-response="${status?.[0] ?? ''}">
      <${tag} class="player-token" ${openHand}>
        <span class="player-medallion">
          <span class="portrait">${artwork(p.character)}</span>
          ${!self ? `<span class="seat-index" aria-label="${t('Player', '玩家')} ${number}">${number}</span>` : ''}
          ${status ? `<span class="response-mark" role="img" aria-label="${label}">${status[1]}</span>` : ''}
          <span class="card-total" role="img" aria-label="${size}" title="${size}">${icon('card')}${p.count}</span>
        </span>
      </${tag}>
      <div data-place="${label}">
        <b${p.id === s.me ? ` data-self="${t('You', '你')}"` : ''}>${p.id === s.me && s.solo ? t('You', '你') :
          escape(p.name) + (p.id === s.me ? t(' (you)', '（你）') : '')}</b>
        <small>${status ? label : cardName(p.character)}<span> · ${place}</span></small>
      </div>
      ${self && !detailed && showLog() ? `<button class="seat-log" data-action="log" aria-haspopup="dialog">
        ${icon('book')}<span>${t('Case log', '調查紀錄')}</span></button>` : ''}
    </li>`;
  }).join('')}</ol>`;
}

// Each server/solo view is a new object. Use a single search for map highlights,
// distant room previews, the accessible room picker and the confirm button.
const plans = new WeakMap();
function movementPlan(s) {
  if (plans.has(s)) return plans.get(s);
  const plan = { paths: new Map(), options: new Map() };
  plans.set(s, plan);
  if (s.turn !== s.me || s.phase !== 'turn') return plan;
  const from = player(s, s.me).pos;
  plan.paths = mapFor(s.scene).routes(from, Infinity, blocked(s));
  for (const [pos, path] of plan.paths) {
    if (path.length <= s.die) plan.options.set(pos, path);
  }
  return plan;
}

function roomArea([x, y, right, bottom]) {
  return `left:${x/10.72}%;top:${y/10.8}%;width:${(right-x)/10.72}%;height:${(bottom-y)/10.8}%`;
}

function centre(s) {
  // Keep the answer off the board. An eliminated player can reopen the
  // private verdict after closing it or answering another detective.
  const cards = '<i></i><i></i><i></i>';
  const finished = s.phase === 'finished';
  const label = finished ? t('Results', '賽果') :
    s.solution ? t('View solution', '查看答案') : t('Three cards face down', '三張暗牌');
  return `<div class="vault">
    <button class="sealed" data-action="${finished ? 'results' : 'reveal'}" aria-label="${label}" ${s.solution ? '' : 'disabled'}>${cards}</button>
    ${finished ? '' : `<span class="flat-dice">${(s.dice || [1, 1]).map(dieFace).join(' ')}</span>`}
    <span class="roll-caption">${finished ? label : s.solution ? t('Reveal', '查看答案') :
      s.die ? t(`Roll · ${s.die}`, `擲出 ${s.die}`) :
      t('Sealed', '密封')}</span>
  </div>`;
}

function distanceLabel(steps, onMap = false) {
  const unit = t(steps === 1 ? 'step' : 'steps', '步');
  return `${steps} ${onMap ? `<i>${unit}</i>` : unit}`;
}

function roomRange(s, pos) {
  const steps = movementPlan(s).paths.get(pos)?.length;
  if (pos === player(s, s.me).pos) return { kind: 'here', badge: t('You’re here', '你的位置') };
  if (!steps) return { kind: 'blocked', badge: t('Blocked', '受阻') };
  if (steps <= s.die) return { kind: 'near', steps, badge: '✓ ' + distanceLabel(steps) };
  return { kind: 'far', steps, badge: distanceLabel(steps), short: steps - s.die };
}

// The two faces on the invitation are decorative. Only the game engine
// decides the rolled values. Passage arrows and the magnifier stay above it.
function rollTarget(enabled) {
  const prompt = t('Roll dice', '擲骰');
  return `<button type="button" class="die-target board-roll" aria-label="${prompt}"
      data-action="roll" ${enabled ? '' : 'hidden'}>
    <span class="roll-invitation" data-label="${prompt}" aria-hidden="true">
      <span class="dice-pair"><i class="ivory-die"><i></i></i><i class="ivory-die"><i></i></i></span>
    </span>
  </button>`;
}

function board(s, options) {
  const { BOUNDS, coordinates, ENTRANCES, ROOMS, STARTS, TILES } = mapFor(s.scene);
  const studio = s.scene === 'studio';
  const interior = !sceneHidden && (lastSuggestion(s) || s.phase === 'suggest');
  const spot = (pos, dx = 0) => {
    const [x, y] = coordinates(pos);
    return `left:${100 * (x + dx)}%;top:${100 * y}%`;
  };
  const mine = s.me === s.turn;
  const path = options.get(destination) || [];
  const moving = options.size > 0;
  const from = player(s, s.me).pos;
  const grid = TILES.map(pos => `<span class="grid-cell${ENTRANCES.has(pos) ? ' entrance' : ''}" style="${spot(pos)}"></span>`).join('');
  const corners = studio ? passageEnds.map((id, i) =>
    [id, ...projected(hatch(id)).map(n => n * 100), ['↘','↙','↗','↖'][i]]) :
    [[0, 24, 10, '↘'], [2, 90.5, 8.4, '↙'], [6, 7.4, 75.6, '↗'], [8, 91, 83, '↖']];
  const portals = corners.map(([room, x, y, arrow]) => `<button class="portal" style="left:${x}%;top:${y}%"
      data-action="passage" data-id="${PASSAGE[room]}"
      ${mine && from === room && moving ? '' : 'disabled'}
      aria-label="${passageName(s, room)}${t(' to ', '前往')}${roomName(PASSAGE[room])}">${arrow}</button>`).join('');
  const rooms = ROOMS.map((_, pos) => {
    const open = options.has(pos);
    const range = moving ? roomRange(s, pos) : null;
    const reachable = !!range?.steps;
    const badge = reachable ? (open ? '✓ ' : '') + distanceLabel(range.steps, true) : range?.badge;
    const arrived = s.move?.to === pos && s.move.player === s.turn;
    const area = roomArea(BOUNDS[pos]);
    return `<button class="room-label ${studio ? 'studio-set ' : ''}${open ? 'open' : ''}" style="${area}" data-action="target"
      data-id="${pos}" aria-pressed="${moving && pos === (goal ?? destination)}"
      ${range ? `data-range="${range.kind}" aria-label="${roomName(pos)} · ${range.badge}${range.short ?
        t(` · ${range.short} short`, ` · 尚欠 ${range.short} 步`) : ''}"` : ''}
      ${arrived ? 'aria-current="location"' : ''} ${reachable ? '' : 'disabled'}>
      ${range ? `<small class="route-tag">${badge}</small>` : ''}
      <span>${cardLabel(pos + 12)}</span></button>`;
  });
  const tiles = TILES.filter(pos => options.has(pos)).map(pos => {
    const steps = options.get(pos).length;
    const [x, y] = coordinates(pos);
    const label = studio ? `${where(s, pos)} ${TILES.indexOf(pos) + 1}` :
      `${t('Corridor', '走廊')} ${Math.floor((pos - 9) / 24) + 1}, ${(pos - 9) % 24 + 1}`;
    return `<button class="square ${path.includes(pos) ? 'trail' : ''}" data-action="target"
      data-flag="${y < .16 ? 'below' : x < .13 ? 'left' : x > .87 ? 'right' : 'above'}" data-stop="${t('Stop here', '停在此處')}"
      aria-label="${label} · ${steps}"
      data-id="${pos}" style="${spot(pos)}" aria-pressed="${pos === destination}"></button>`;
  });
  const pieces = s.players.map(p => {
    const together = s.players.filter(other => other.pos === p.pos);
    const offset = pawnOffset(together.indexOf(p), together.length);
    return `<span class="piece p${p.character} ${p.id === s.turn ? 'current' : ''}" style="${spot(p.pos, offset)}"
      title="${escape(p.name)} · ${cardName(p.character)}">${artwork(p.character)}</span>`;
  });
  return `<div class="board-frame" ${interior ? 'inert' : ''}>
    <div class="pan${zoomed ? ' enlarged' : ''}">
    <div id="table" class="flat" ${studio && interior ? 'data-interior' : ''} role="group" aria-label="${studio ? t('Film studio board', '電影廠棋盤') : t('Mansion board', '大宅棋盤')}">
    ${studio ? '<div class="estate studio-estate" aria-hidden="true"></div>' : '<img src="./manor.webp" alt="" class="estate" draggable="false">'}
    ${studio ? '' : grid + STARTS.map((pos, id) => `<span class="start p${id}" style="${spot(pos)}"></span>`).join('')}
    ${studio ? '' : centre(s)}
    ${tiles.join('')}${rooms.join('')}${portals}${pieces.join('')}
    ${s.phase === 'finished' ? '' : rollTarget(mine && s.phase === 'roll')}
    </div></div>
    <button class="magnify" data-action="zoom" aria-pressed="${zoomed}" aria-label="${t('Zoom board', '放大棋盤')}">
      ${icon('search')}<span>${zoomed ? '−' : '+'}</span>
    </button>
  </div>`;
}


function result(s, entry) {
  if (entry.by == null) return t('Nobody could show a card.', '無人能出示相符的卡牌。');
  const who = name(s, entry.by);
  if (s.me === entry.by) return t(`You showed ${cardName(entry.seen)}.`, `你出示了${cardName(entry.seen)}。`);
  if (s.me === entry.player) {
    return t(`${who} showed you <b>${cardName(entry.seen)}</b>.`, `${who} 向你出示了<b>${cardName(entry.seen)}</b>。`);
  }
  return t(`${who} showed a card.`, `${who} 出示了一張卡牌。`);
}

function movement(s, options) {
  const current = player(s, s.me).pos;
  const path = options.get(destination);
  const rooms = mapFor(s.scene).ROOMS.map((_, pos) => ({ pos, ...roomRange(s, pos) }))
    .sort((a, b) => (a.steps ?? Infinity) - (b.steps ?? Infinity));
  const near = rooms.filter(room => room.kind === 'near');
  const closest = rooms.filter(room => room.steps).slice(0, 3);
  const target = rooms.find(room => room.pos === goal);
  const short = target?.short;
  const approaching = path && short;
  let text;
  if (!path) {
    if (!near.length) {
      text = t('No room in range. Pick a room to move closer.', '步數不足以進入房間。請選擇要靠近的房間。');
    } else {
      const list = near.map(({ pos }) => roomName(pos)).join(t(', ', '、'));
      text = near.length <= 3 ? t(`✓ In reach · ${list}`, `✓ 可進入${list}`) :
        t(`✓ ${near.length} rooms in reach. Choose a gold room.`, `✓ 可進入 ${near.length} 個房間。請選擇金色房間。`);
    }
  } else if (PASSAGE[current] === destination) {
    const route = s.scene === 'studio' ? passageName(s, current) : t('Secret passage', '密道');
    text = t(`${route} to ${roomName(destination)}.`, `經${route}前往${roomName(destination)}。`);
  } else if (approaching) {
    text = t(`${roomName(goal)} · ${target.steps} steps · ${short} short`,
      `前往${roomName(goal)}需要 ${target.steps} 步，尚欠 ${short} 步。`);
  } else {
    text = t(`${path.length} / ${s.die} steps · ${where(s, destination)}`, `移動 ${path.length} / ${s.die} 步 · ${where(s, destination)}`);
  }
  const confirm = !path ? t('Choose a destination', '選擇目的地') : destination < 9 ?
    t(`Enter ${roomName(destination)}`, `進入${roomName(destination)}`) :
    s.scene === 'studio' ? t(`Stop at ${where(s, destination)} · ${path.length}`, `停在${where(s, destination)} · ${path.length} 步`) :
    t(`Stop in corridor · ${path.length}`, `停在走廊 · ${path.length} 步`);
  return `<p id="path-info" class="${approaching ? 'too-far' : target?.kind === 'near' || (!path && near.length) ? 'in-range' : ''}" aria-live="polite">${text}</p>
    <label class="room-control">
    <span aria-hidden="true">${t('Rooms', '房間')} ${icon('down')}</span>
    <select class="route-picker" aria-label="${t('Choose a room', '選擇目的地')}">
      <option value="">${t('Choose a room on the map…', '選擇棋盤上的目的地…')}</option>
      ${rooms.map(({ pos, steps, badge, short }) => `<option value="${pos}" ${pos === goal ? 'selected' : ''} ${steps ? '' : 'disabled'}>
          ${roomName(pos)} · ${badge}${short ? t(` (${short} short)`, `（尚欠 ${short} 步）`) : ''}
        </option>`).join('')}
    </select>
    </label>
    <div class="quick-rooms" role="group" aria-label="${t('Closest rooms', '最近的房間')}">
      ${closest.map(({ pos, kind, short, badge }) => `<button data-action="target" data-id="${pos}"
        data-range="${kind}" aria-pressed="${pos === goal}">
        <span>${roomName(pos)}</span>
        <small>${short ? t(`${short} short`, `尚欠 ${short} 步`) : badge}</small>
      </button>`).join('')}
    </div>
    <span class="route-hint">${t('Double-click a destination to move', '連按兩次目的地即可移動')}</span>
    <div class="actions move-slot"><button class="primary ${approaching ? 'partial-move' : ''}"
        data-action="move" ${path ? '' : 'disabled'}>
        ${icon('arrow')}<span>${confirm}</span>
      </button></div>`;
}

// The studio's centre is playable, so keep its confirmation out of the lobby.
export function placeMoveControl() {
  const slot = $('.move-slot');
  const button = $('.game [data-action=move]');
  if (!slot || !button) return;
  const wide = typeof matchMedia !== 'undefined' &&
    matchMedia('(min-width:970px) and (min-aspect-ratio:6/5)').matches;
  const target = wide && !button.disabled ? (!zoomed && $('.vault')) || $('.board-frame') : slot;
  if (target && button.parentElement !== target) target.append(button);
}

function lastSuggestion(s) {
  if (s.phase === 'show') return s.pending;
  if (s.phase !== 'review') return;
  const last = s.log.at(-1);
  if (last?.type === 'ask' && last.player === s.turn && last.turnNumber === s.turnNumber) return last;
}

function suggestionTitle(s) {
  const current = name(s, s.turn);
  return s.turn === s.me ? t('Your suggestion', '你的推理') : t(`${current} suggests`, `${current} 提出推理`);
}

// Only the current room's triptych is fetched. A private draft stays in
// this tab until all three cards have been checked and explicitly submitted.
function roomBackdrop(s, room) {
  if (s.scene === 'studio') return `<div class="room-art studio-backdrop" aria-hidden="true">${artwork(12 + room)}</div>`;
  const wing = ['north', 'centre', 'south'][Math.floor(room / 3)];
  return `<div class="room-art wing-${wing}" style="--slice:${(room % 3) * 50}%" aria-hidden="true"></div>`;
}

function figure(id) {
  return `<div class="figure" aria-hidden="true" style="background-position:${id % 3 * 50}% ${id < 3 ? 0 : 100}%"></div>`;
}

function draft(s, room) {
  const prompts = [t('Choose a suspect', '選擇疑犯'), t('Choose a weapon', '選擇武器'),
    t('Review your suggestion', '核對推理')];
  const reviewing = pickStep === 2;
  const previous = pickStep ? `<button class="go-back" data-action="pick" data-id="${pickStep - 1}">
    ${icon('arrow')}${t('Back', '上一步')}</button>` : '';
  return `<div class="draft" data-step="${pickStep}">
    <div class="draft-heading"><span>${roomName(room)} · ${pickStep + 1} / 3</span>
      <h2 tabindex="-1" aria-live="polite">${prompts[pickStep]}</h2></div>
    ${reviewing ? cardStrip([...picks, room + 12]) : gallery(inGroup(pickStep), s.hand)}
    <div class="draft-actions">${previous}
      ${reviewing ? `<button class="primary" data-action="ask">${t('Confirm suggestion', '確認提問')} ${icon('check')}</button>` :
        pickStep ? `<span>${cardName(picks[0])}</span>` : ''}
    </div>
  </div>`;
}

function receipt(s, entry, seen, message) {
  if (s.phase !== 'review' || entry?.by == null) return `<p class="reply">${message}</p>`;
  const from = player(s, entry.by);
  const card = seen == null ? `<span class="receipt-back" aria-hidden="true">${icon('card')}</span>` :
    `<button class="receipt-card evidence-${seen}" data-action="inspect" data-id="${seen}"
      aria-label="${t('Inspect', '查看')} ${cardName(seen)}">${artwork(seen)}<span aria-hidden="true">${cardName(seen)}</span></button>`;
  return `<div class="receipt">
    <span class="receipt-player portrait p${from.character}">${artwork(from.character)}</span>
    <p class="reply">${message}</p>${card}
  </div>`;
}

function answer(s, entry) {
  const asker = name(s, entry.player);
  return `<div class="answer-dialog" role="group" aria-labelledby="answer-prompt">
    <div class="answer-heading">
      <span>${t(`${asker} suggests`, `${asker} 提出推理`)}</span>
      <h3 id="answer-prompt">${t('Choose a card to show', '選一張卡牌出示')}</h3>
    </div>
    ${answerStrip(entry.cards, s.choices, id => cardReminder(s, id))}
    <p>${icon('lock')} ${t(`Only ${asker} will see this card.`, `只有 ${asker} 能看到這張卡牌。`)}</p>
  </div>`;
}

function scene(s, entry) {
  const room = entry ? entry.cards[2] - 12 : player(s, s.turn).pos;
  const mine = s.turn === s.me;
  const picking = !entry && mine;
  const answering = s.phase === 'show' && entry.by === s.me;
  const title = suggestionTitle(s);
  const privateReply = entry && (entry.player === s.me || entry.by === s.me);
  const seen = privateReply && s.phase === 'review' ? entry.seen : null;
  const passed = (entry?.passed || []).map(id => id === s.me ? t('You', '你') : name(s, id));
  const message = !entry ? t('Choosing a suspect and weapon…', '正在選擇疑犯和武器…') :
    s.phase === 'review' ? result(s, entry) :
    entry.by === s.me ? t('Choose a card to show privately.', '請選一張卡牌私下出示。') :
      t(`${name(s, entry.by)} is choosing a card…`, `${name(s, entry.by)} 正在選牌…`);
  return `<section class="inquiry${picking ? ' selecting' : ''}" ${sceneHidden ? 'hidden' : ''} aria-label="${title}">
    ${roomBackdrop(s, room)}
    <button class="view-board" data-action="scene" aria-label="${t('View board', '查看棋盤')}">
      <span>${t('Board', '棋盤')}</span> ${icon('close')}</button>
    ${picking ? draft(s, room) : answering ? `<div class="reconstruction answering">
      <h2>${roomName(room)}</h2>${answer(s, entry)}
    </div>` : `<div class="reconstruction" data-result="${!entry ? '' : entry.by == null ? 'none' : s.phase === 'show' ? 'waiting' : 'shown'}">
      <h2>${roomName(room)}</h2>
      ${entry ? cardStrip(entry.cards, seen) + (s.scene === 'studio' ? '' : figure(entry.cards[0])) : ''}
      <div class="testimony" role="status">
        ${s.phase === 'review' && entry.by != null ? '' : `<strong>${title}</strong>`}
        ${receipt(s, entry, seen, message)}
        ${passed.length ? `<p class="passed">× ${t('No match', '無相符卡牌')} · ${passed.join(t(', ', '、'))}</p>` : ''}
      </div>
    </div>`}
  </section>
  <button class="view-scene" data-action="scene" ${sceneHidden ? '' : 'hidden'}>
    ${icon('card')} ${picking ? t('Resume suggestion', '繼續提問') : answering ? t('Show a card', '出示卡牌') : t('View suggestion', '查看推理')}
  </button>`;
}

function finishTurn(s) {
  if (s.turn !== s.me || s.phase !== 'review') return '';
  const place = player(s, s.me).pos < 9 ? 'room' : 'corridor';
  return `<section class="finish-turn" data-place="${place}" aria-label="${t('Your decision', '回合選項')}">
    <button class="decision pass-dice" data-action="end">
      <span class="decision-symbol">${icon('dice')}</span>
      <span>${t('End turn', '結束回合')}<small>${t('Pass the dice', '交給下一位')}</small></span>
    </button>
    ${canAccuse(s, s.me) ? `<button class="decision accuse" data-action="solve">
      <span class="decision-symbol">${icon('seal')}</span>
      <span>${t('Final accusation', '最後指控')}<small>${t('One chance only', '只有一次機會')}</small></span>
    </button>` : ''}
  </section>`;
}

function cardReminder(s, card) {
  const ids = shownTo(s, card);
  if (!ids.length) return '';
  const names = ids.map(id => name(s, id)).join(t(', ', '、'));
  const full = t(`Shown to ${names}`, `已向 ${names} 出示`);
  if (names.length <= 10) return `<small>${full}</small>`;
  // If the asker has already seen this card, prioritise that name on phones.
  // The hand inspector retains every recipient, even with six long names.
  const recipient = ids.includes(s.turn) ? s.turn : ids[0];
  return `<small class="shown-all">${full}</small><small class="shown-brief" aria-label="${full}">
    ${t('Shown to', '已出示給')}<span><bdi>${name(s, recipient)}</bdi>${ids.length > 1 ? ' +' + (ids.length - 1) : ''}</span>
  </small>`;
}

function actionPanel(s, options) {
  if (s.phase === 'finished') {
    const winner = s.result.won ? t('You win!', '你勝出了！') :
      t(`${escape(s.result.winner)} wins!`, `${escape(s.result.winner)} 勝出了！`);
    return `<div class="review-summary">
      ${icon('crown')}<div><span>${t(`Final round · ${s.round}`, `完場 · 第 ${s.round} 輪`)}</span>
      <h2>${winner}</h2></div>
    </div>
    <div class="actions">
      <button class="primary" data-action="results">${icon('seal')} ${t('Results', '賽果')}</button>
      <button class="secondary" data-action="exit">${t('Exit', '離開')}</button>
    </div>`;
  }
  const mine = s.turn === s.me;
  const actor = player(s, s.pending?.by ?? s.turn);
  const current = name(s, s.turn);
  const self = player(s, s.me);
  let title = mine ? t('Your turn', '輪到你') : t(`${current}’s turn`, `輪到 ${current}`);
  let body = '';
  let controls = '';
  if (s.phase === 'show') {
    title = suggestionTitle(s);
    if (s.pending.by === s.me) {
      title = t('Your reply', '輪到你回應');
    } else {
      body += `<p>${t(`Waiting for ${escape(actor.name)} to show a card.`, `正在等候 ${escape(actor.name)} 出示卡牌。`)}</p>`;
    }
  } else if (s.phase === 'review') {
    const ask = lastSuggestion(s);
    if (ask) title = suggestionTitle(s);
    else if (self.pos < 9 && mine) body = `<p>${t('No suggestion made.', '本回合沒有提問。')}</p>`;
    else if (actor.pos >= 9 && s.scene === 'studio') {
      const street = where(s, actor.pos);
      body = `<p>${mine ? t(`You stopped at ${street}. Enter a set to ask a question.`, `你停在${street}。進入場景後才可提問。`) :
        t(`${current} stopped at ${street}.`, `${current} 停在${street}。`)}</p>`;
    } else if (actor.pos >= 9) body = `<p>${mine ?
      t('You stopped in the corridor. Enter a room to make a suggestion.', '你停在走廊。進入房間後才可提問。') :
      t(`${current} stopped in the corridor.`, `${current} 停在走廊。`)}</p>`;
  } else if (mine && s.phase === 'suggest') {
    title = t(`Suggest in ${roomName(self.pos)}`, `在${roomName(self.pos)}提問`);
    body = `<p>${t('Choose a suspect and a weapon, then confirm.', '請選擇疑犯和武器，再確認提問。')}</p>`;
  } else if (mine && s.phase === 'turn' && !options.size) {
    title = t('No route out', '無法移動');
    body = `<p>${t('Every exit is blocked. Pass this turn.', '所有出口均受阻。請跳過本回合。')}</p>`;
    controls = `<button class="primary" data-action="end">${t('Pass turn', '跳過回合')}</button>`;
  } else if (mine && s.phase === 'turn') {
    title = t(`Up to ${s.die} steps`, `最多可移動 ${s.die} 步`);
    body = movement(s, options);
  } else if (mine) {
    body = `<p class="turn-location">${cardName(self.character)} · ${where(s, self.pos)}</p>`;
  } else {
    body = `<p>${self.out ? t('You’re eliminated, but you still show cards.', '你已出局，但仍須按要求出示卡牌。') :
      s.phase === 'suggest' ? t(`Choosing a suspect and weapon in ${roomName(actor.pos)}.`, `正在${roomName(actor.pos)}選擇疑犯和武器。`) :
      s.die ? t('Choosing a destination…', '正在選擇目的地…') : t('Waiting for the roll…', '正在等候擲骰…')}</p>`;
  }
  if (s.scene === 'studio' && s.solution) {
    controls += `<button class="secondary" data-action="reveal">${t('View solution', '查看答案')}</button>`;
  }
  if (!actor.online) {
    controls += `<button class="primary" data-action="skip">${s.pending ?
      t('Show offline player’s card', '代離線玩家出示卡牌') : t('Skip offline player', '略過離線玩家')}</button>`;
  }
  if (mine && s.phase === 'suggest') {
    controls += `<button class="plain" data-action="skip-suggestion">${t('Skip suggestion', '略過提問')}</button>`;
  }
  return `<div class="row"><h2>${title}</h2><span>${t(`Turn ${s.round}`, `第 ${s.round} 回合`)}
    ${s.dice ? `<b class="face">${s.dice.map(dieFace).join('')}${s.scene === 'studio' ? ` <small>= ${s.die}</small>` : ''}</b>` : ''}</span></div>
    ${body}<div class="actions">${controls}</div>`;
}

export function renderJournal(s) {
  const panel = $('#journal');
  panel.innerHTML = `<div class="row"><h2 id="journal-title">${t('Case log', '調查紀錄')}</h2>${settingsButton()}
    <button class="plain" data-action="log" aria-label="${t('Close log', '關閉紀錄')}">${icon('close')}</button></div>
    <div class="records">${activity(s)}</div>`;
  panel.onclose = () => { if (!panel.open) panel.replaceChildren(); };
}

// A phone can show the notebook in place of the board. Keep the same table,
// pending destination and WebGL canvas mounted when a player changes pages.
function showPage(notes) {
  notesOpen = notes;
  $('.game').dataset.view = notes ? 'notes' : 'board';
  $('.shortcuts [data-action=top]').setAttribute('aria-pressed', String(!notes));
  $('.shortcuts [data-action=notes]').setAttribute('aria-pressed', String(notes));
}

export function gameView(s) {
  prepare(s);
  const { options } = movementPlan(s);
  const inquiry = lastSuggestion(s);
  const reply = s.phase === 'show' && s.pending.by === s.me;
  const myTurn = s.phase !== 'show' && s.turn === s.me;
  const notice = reply ? t('Show a card', '輪到你出示卡牌') : t('Your turn', '輪到你');
  const guests = $('#modal[open] .guest-roster');
  if (guests) guests.outerHTML = roster(s, true);
  return `<div class="game" data-view="${notesOpen ? 'notes' : 'board'}">
    <div class="rail">
      ${roster(s)}
      <section class="panel" data-phase="${s.phase}" aria-live="polite">${actionPanel(s, options)}</section>
    </div>
    <div class="board-space"><div class="surface">
      ${board(s, options)}
      ${inquiry || s.phase === 'suggest' ? scene(s, inquiry) : ''}
      ${finishTurn(s)}
      ${s.scene === 'studio' && s.move ? `<button type="button" class="skip-walk" data-action="skip-walk">
        ${t('Skip walk', '略過行棋')} ${icon('arrow')}</button>` : ''}
    </div></div>
    <aside class="notes">
      ${reply || myTurn ? `<button class="sheet-action" data-action="top">
        <strong>${notice}</strong> ${t('Back to board', '返回棋盤')} ${icon('arrow')}</button>` : ''}
      ${notebook(s, noteGroup)}
    </aside></div>
    <nav class="shortcuts" aria-label="${t('Game sections', '遊戲分頁')}">
      <button data-action="top" aria-pressed="${!notesOpen}">${icon('board')} ${t('Board', '棋盤')}</button>
      <button data-action="hand" aria-haspopup="dialog">${icon('card')} ${t('Hand', '手牌')}</button>
      ${showLog() ? `<button data-action="log" aria-haspopup="dialog">${icon('record')} ${t('Case log', '調查紀錄')}</button>` : ''}
      <button data-action="notes" aria-pressed="${notesOpen}">${icon('book')} ${t('Notes', '筆記')}</button>
    </nav>`;
}

function showAccusation(s, active = 0) {
  const pos = player(s, s.me).pos;
  accusation ??= [picks[0] ?? 0, picks[1] ?? 6, pos < 9 ? pos + 12 : 12];
  dialog(() => {
    const prompt = [t('Choose a suspect', '選擇疑犯'), t('Choose a weapon', '選擇武器'), t('Choose a room', '選擇房間')];
    return [t('Make an accusation', '提出指控'), `<div class="accusation" data-active="${active}">
      <div class="case-choices" role="group" aria-label="${t('Your accusation', '你的指控')}">
        ${accusation.map((id, i) => `<button class="case-choice" data-action="accuse-group"
          data-id="${i}" data-card="${id}" aria-pressed="${i === active}">
          ${artwork(id)}<span><small>${t(...categories[i])}</small>${cardLabel(id)}</span></button>`).join('')}
      </div>
      <div class="case-catalog">
        <h3 aria-live="polite">${prompt[active]}</h3>
        ${gallery(inGroup(active), s.hand, accusation[active])}
      </div>
      <div class="review-bar">
        <p>${t('A wrong accusation eliminates you.', '指控錯誤即會出局。')}</p>
        <button class="primary" data-action="review-solve">${t('Review accusation', '核對指控')} ${icon('arrow')}</button>
      </div>
    </div>`, { settings: false }];
  });
  $(`.case-choices [data-id="${active}"]`)?.focus({ preventScroll: true });
}

// Only this seat's private server projection can supply an answer during play.
export function revealCentre(s) {
  if (s.solo || !s.solution || !player(s, s.me)?.out) return;
  dialog(() => [t('Wrong accusation', '指控錯誤'),
    `<p class="result-label private-solution">${t('Private solution', '正確答案 · 僅供你查看')}</p>
    <div class="unseal">${cardStrip(s.solution)}</div>
    <p>${t('You’re out. Keep the answer private. You can still show a card when asked.',
      '你已出局，請勿透露答案。其他玩家將繼續遊戲，你只須在有人提問時出示相符的手牌。')}</p>
    <button class="primary" data-action="return-board">${t('Back to board', '返回棋盤')}</button>`,
    { settings: false }]);
}

function preview(s, pos) {
  const { paths, options } = movementPlan(s);
  const path = options.get(pos) || paths.get(pos)?.slice(0, s.die);
  if (!path?.length) return;
  goal = pos < 9 ? pos : null;
  destination = path.at(-1);
  // Do not replace a zoomed board, GL canvas or notebook on every tap.
  for (const square of document.querySelectorAll('.square')) {
    const id = Number(square.dataset.id);
    square.classList.toggle('trail', path.includes(id));
    square.setAttribute('aria-pressed', String(id === destination));
  }
  for (const room of document.querySelectorAll('.room-label')) {
    room.setAttribute('aria-pressed', String(Number(room.dataset.id) === goal));
  }
  const pickerFocused = document.activeElement === $('.route-picker');
  const quickChoice = document.activeElement?.matches('.quick-rooms button') ? pos : null;
  $('.surface [data-action=move]')?.remove();
  $('.panel').innerHTML = actionPanel(s, options);
  placeMoveControl();
  if (pickerFocused) $('.route-picker').focus({ preventScroll: true });
  if (quickChoice != null) $(`.quick-rooms [data-id="${quickChoice}"]`)?.focus({ preventScroll: true });
}

// Touch scrolling stays native on the iPad. A mouse can drag anywhere on the
// enlarged house, including over a destination, without committing that tap.
export function enablePan(root) {
  let drag;
  root.addEventListener('pointerdown', event => {
    const pan = event.target.closest('.pan.enlarged');
    if (!pan || event.pointerType !== 'mouse' || event.button !== 0) return;
    drag = { pan, id: event.pointerId, x: event.clientX, y: event.clientY, left: pan.scrollLeft, top: pan.scrollTop };
  });
  root.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.id) return;
    const { pan, id, x, y, left, top } = drag;
    if (!pan.isConnected || !(event.buttons & 1)) {
      drag = null;
      return;
    }
    if (!pan.hasPointerCapture(id)) {
      if (Math.hypot(event.clientX - x, event.clientY - y) < 5) return;
      pan.setPointerCapture(id);
    }
    pan.scrollLeft = left + x - event.clientX;
    pan.scrollTop = top + y - event.clientY;
  });
  const stop = event => { if (event.pointerId === drag?.id) drag = null; };
  root.addEventListener('pointerup', stop);
  root.addEventListener('pointercancel', stop);
  root.addEventListener('lostpointercapture', stop);
}

export function gameClick(s, { action, id }, send, draw, event) {
  if (action !== 'target' && action !== 'passage') lastTap = null;
  const me = player(s, s.me);
  switch (action) {
    case 'passage':
      if (s.phase === 'turn' && s.turn === s.me && PASSAGE[me.pos] === Number(id)) {
        return gameClick(s, { action: 'target', id }, send, draw, event);
      }
      break;
    case 'skip-suggestion':
      if (s.phase === 'suggest' && s.turn === s.me) send({ type: 'skip-suggestion' });
      break;
    case 'reveal': revealCentre(s); break;
    case 'zoom': {
      zoomed = !zoomed;
      const pan = $('.pan');
      pan.classList.toggle('enlarged', zoomed);
      placeMoveControl();
      const button = $('.magnify');
      button.setAttribute('aria-pressed', String(zoomed));
      button.querySelector('span').textContent = zoomed ? '−' : '+';
      const [x, y] = mapFor(s.scene).coordinates(player(s, s.turn ?? s.me).pos);
      pan.scrollLeft = x * $('#table').clientWidth - pan.clientWidth / 2;
      pan.scrollTop = y * $('#table').clientHeight - pan.clientHeight / 2;
      break;
    }
    case 'roll':
      if (s.phase === 'roll' && s.turn === s.me) send({ type: 'roll' });
      break;
    case 'pick':
    case 'choose': {
      if (s.phase !== 'suggest' || s.turn !== s.me) return;
      const selected = Number(id);
      if (action === 'pick') {
        if (selected !== pickStep - 1 || pickStep < 1) return;
        pickStep--;
      } else {
        if (pickStep >= 2 || !inGroup(pickStep).includes(selected)) return;
        picks[pickStep++] = selected;
      }
      $('.draft').outerHTML = draft(s, me.pos);
      $('.draft h2').focus({ preventScroll: true });
      break;
    }
    case 'scene': {
      sceneHidden = !sceneHidden;
      $('.inquiry').hidden = sceneHidden;
      $('.view-scene').hidden = !sceneHidden;
      $('.board-frame').inert = !sceneHidden;
      if (s.scene === 'studio') {
        const table = $('#table');
        table.toggleAttribute('data-interior', !sceneHidden);
        table.dispatchEvent(new window.Event('studio-view'));
      }
      $(sceneHidden ? '.view-scene' : '.view-board').focus({ preventScroll: true });
      break;
    }
    case 'show': send({ type: 'show', card: Number(id) }); break;
    case 'ask':
      if (s.turn === s.me && s.phase === 'suggest' && pickStep === 2 && picks.every(Number.isInteger)) {
        send({ type: 'ask', cards: [...picks, me.pos + 12] });
      }
      break;
    case 'target': {
      const pos = Number(id);
      const repeated = lastTap?.pos === pos && (goal ?? destination) === pos;
      // Safari can dispatch two clicks with detail 1 and no pointerType,
      // as can the quick-room buttons when the route preview replaces them.
      const elapsed = event?.timeStamp - lastTap?.at;
      const fastTap = event?.detail === 1 && elapsed > 0 && elapsed < (event.pointerType === 'touch' ? 420 : 330);
      if (repeated && (event?.detail === 2 || fastTap) && movementPlan(s).options.has(destination)) {
        lastTap = null;
        send({ type: 'move', to: destination });
      } else {
        preview(s, pos);
        lastTap = event?.detail ? { pos, at: event.timeStamp } : null;
      }
      break;
    }
    case 'move': if (movementPlan(s).options.has(destination)) send({ type: 'move', to: destination }); break;
    case 'solve':
      if (!canAccuse(s, s.me)) return;
      accusation = null;
      showAccusation(s);
      break;
    case 'edit-solve': showAccusation(s); break;
    case 'accuse-group':
      if (accusation && categories[Number(id)]) showAccusation(s, Number(id));
      break;
    case 'accuse-card': {
      const card = Number(id);
      const category = group(card);
      if (!accusation || !cards.includes(card) || category !== Number($('.accusation')?.dataset.active)) return;
      accusation[category] = card;
      showAccusation(s, Math.min(category + 1, 2));
      if (category === 2) $('[data-action="review-solve"]').focus({ preventScroll: true });
      break;
    }
    case 'review-solve':
      if (!accusation) return;
      dialog(() => [t('Confirm accusation?', '確認指控？'), `${cardStrip(accusation)}
        <p>${t('This is your only accusation. You can’t change it once confirmed.', '你只有一次指控機會，確認後無法更改。')}</p>
        <div class="actions">
          <button class="secondary" data-action="edit-solve">${t('Edit', '修改')}</button>
          <button class="primary" data-action="confirm-solve">${t('Confirm accusation', '確認指控')}</button>
        </div>`, { settings: false }]);
      break;
    case 'confirm-solve':
      $('#modal').close();
      if (accusation && canAccuse(s, s.me)) send({ type: 'solve', cards: accusation });
      accusation = null;
      break;
    case 'players':
      dialog(() => [t('Players', '玩家'), roster(s, true)]);
      break;
    case 'top': showPage(false); break;
    case 'hand':
      dialog(() => [t('Your hand', '你的手牌'), `<div class="pocket">${hand(s)}</div>`]);
      break;
    case 'log': {
      if (!showLog()) return;
      const panel = $('#journal');
      if (panel.open) return panel.close();
      renderJournal(s);
      panel.showModal();
      panel.querySelector('[data-action="log"]').focus({ preventScroll: true });
      break;
    }
    case 'notes': showPage(true); break;
    case 'note-group': {
      if (!['0', '1', '2'].includes(id)) return;
      noteGroup = Number(id);
      $('.sheet').dataset.page = id;
      $('.sheet').scrollTop = 0;
      for (const button of document.querySelectorAll('.book-tabs button')) {
        button.setAttribute('aria-pressed', String(button.dataset.id === id));
      }
      break;
    }
    case 'inspect': inspect(s, id); break;
    case 'note-zoom':
    case 'note-help':
    case 'note-row':
    case 'mark': noteClick(s, action, id, event); break;
  }
}

export function gameChange(s, target) {
  if (target.matches('.route-picker') && target.value !== '') {
    lastTap = null;
    preview(s, Number(target.value));
  }
}
