import { caseStorage, dialog, escape, icon, isStudio, t } from './ui.js';
import { artwork } from './evidence.js';

const deck = [
  ['Vera', '薇拉'], ['Hugo', '曉高'], ['Ivy', '艾薇'],
  ['Felix', '菲力斯'], ['Adèle', '雅黛兒'], ['Jules', '朱爾斯'],
  ['Candlestick', '燭台'], ['Dagger', '匕首'], ['Lead pipe', '鉛管'],
  ['Revolver', '手槍'], ['Rope', '繩索'], ['Spanner', '扳手'],
  ['Kitchen', '廚房'], ['Ballroom', '舞廳'], ['Conservatory', '溫室'],
  ['Dining room', '飯廳'], ['Billiard room', '桌球室'], ['Library', '圖書館'],
  ['Lounge', '客廳'], ['Hall', '大堂'], ['Study', '書房']
];

// The slots are shared with the engine. The studio has its own cast, props
// and locations in board order, including the film lobby in the centre.
const studioDeck = [
  ['Auntie 13', '十三姨'], ['Big Keung', '大隻強'], ['Mad Biu', '喪標'],
  ['Bald Wong', '光頭王'], ['Landlady', '收租婆'], ['Taxi Chan', '的士陳'],
  ['Doom 3000', '攞你命三千'], ['Folding Chair', '摺凳'], ['Slipper', '拖鞋'],
  ['Flying Hood', '血滴子'], ['Imperial Sword', '尚方寶劍'], ['Giggling Pill', '含笑半步癲'],
  ['Mahjong Den', '麻雀館'], ['Tea Café', '茶餐廳'], ['Karaoke', '卡拉OK'],
  ['Period Inn', '古裝客棧'], ['Studio Lobby', '電影廠大堂'], ['Nightclub', '夜總會'],
  ['Fish Stall', '海鮮檔'], ['Kung Fu Hall', '武館'], ['Rooftop', '唐樓天台']
];

export const categories = [
  ['Suspect', '疑犯'], ['Weapon', '武器'], ['Room', '房間']
];
export const cardName = id => t(...(isStudio() ? studioDeck : deck)[id]);
// Give narrow card faces a word break without changing the plain-text
// name used by native pickers, accessibility labels and the case log.
export const cardLabel = id => cardName(id)
  .replace('Candlestick', 'Candle<wbr>stick');
export const group = id => id < 6 ? 0 : id < 12 ? 1 : 2;

function face(id, action, shown = false, owned = false, selected = null, footer = '') {
  const tag = action ? 'button' : 'span';
  const pressed = selected === null ? '' : ` aria-pressed="${selected === id}"`;
  const button = action ? `type="button" data-action="${action}" data-id="${id}"${pressed}` : '';
  return `<${tag} class="clue c${group(id)} evidence-${id}${shown ? ' revealed' : ''}" ${button}>
    <span class="illustration">${artwork(id)}</span>
    <span class="card-name">${cardLabel(id)}</span>
    ${footer}
    ${shown ? `<span class="seen-mark" aria-label="${t('Shown', '已出示')}">${icon('check')}</span>` : ''}
    ${owned ? `<span class="owned">${t('In hand', '手牌')}</span>` : ''}
    ${selected === id ? `<span class="choice-check">${icon('check')}</span>` : ''}
  </${tag}>`;
}

export function cardStrip(ids, shown) {
  return `<div class="cards">${ids.map(id => face(id, null, id === shown)).join('')}</div>`;
}

// Keep all three proposed cards in order. Only matches in the private
// hand have an action and a history of previous recipients.
export function answerStrip(ids, choices, reminder) {
  return `<div class="cards answer-strip">${ids.map(id => {
    const match = choices.includes(id);
    const label = match ? t('Show card', '出示此牌') : t('Not in hand', '未持有');
    const footer = `<span class="offer">${match ? icon('card') : ''}${label}</span>
      ${match ? reminder(id) : ''}`;
    return face(id, match ? 'show' : null, false, false, null, footer);
  }).join('')}</div>`;
}

export function gallery(ids, held, selected = null) {
  const action = selected === null ? 'choose' : 'accuse-card';
  return `<div class="pick gallery cards">
    ${ids.map(id => face(id, action, false, held.includes(id), selected)).join('')}
  </div>`;
}

export function hand(s) {
  const ids = [...s.hand].sort((a, b) => a - b);
  const card = id => {
    const seen = shownTo(s, id);
    if (!seen.length) return face(id, 'inspect');
    const recipients = seen.map(pid => escape(s.players.find(p => p.id === pid).name)).join(t(', ', '、'));
    const label = t(`Shown to ${recipients}`, `已向 ${recipients} 出示`);
    const hint = `<span class="hand-history" title="${label}" aria-label="${label}">
      ${icon('check')}<bdi>${recipients}</bdi>${seen.length > 1 ? `<small>×${seen.length}</small>` : ''}
    </span>`;
    return face(id, 'inspect', false, false, null, hint);
  };
  return `<section class="hand"><div class="cards">${ids.map(card).join('')}</div></section>`;
}

function person(s, id) {
  const p = s.players.find(p => p.id === id);
  const me = id === s.me && !s.solo ? t(' (you)', '（你）') : '';
  const name = s.solo && s.me === id ? t('You', '你') : escape(p.name);
  return `<b class="participant"><i class="dot p${p.character}"></i><bdi>${name}</bdi>${me}</b>`;
}

function outcome(s, entry, seen) {
  if (entry.type === 'solve') {
    return entry.correct ? t('Case solved!', '成功破案！') : t('Wrong solution. Eliminated.', '指控錯誤，已出局。');
  }
  if (entry.by == null) return t('Nobody could show a card.', '無人能出示相符的卡牌。');
  const from = person(s, entry.by);
  const to = person(s, entry.player);
  const card = seen == null ? t('a card', '一張卡牌') : `<strong>${cardName(seen)}</strong>`;
  return t(`${from} showed ${to} ${card}.`, `${from} 向 ${to} 出示了${card}。`);
}

function eventText(s, entry) {
  if (entry.type === 'skip') return t('Skipped', '已跳過');
  if (entry.type === 'blocked') return t('All exits blocked. Turn passed.', '所有出口均受阻，本回合已跳過。');
  if (entry.type === 'move') {
    const where = entry.to < 9 ? cardName(12 + entry.to) : t('the corridor', '走廊');
    if (entry.passage && s.scene === 'studio') {
      return entry.to === 0 || entry.to === 8 ? t(`Took the fire stairs to ${where}`, `經走火梯前往${where}`) :
        t(`Took the goods lift to ${where}`, `乘貨運升降機前往${where}`);
    }
    if (entry.passage) return t(`Took the secret passage to ${where}`, `經密道前往${where}`);
    return entry.from === entry.to ? t(`Stayed in ${where}`, `留在${where}`) :
      t(`Moved to ${where}`, `移至${where}`);
  }
  const verb = entry.type === 'ask' ? t('Asked about', '查問') : t('Accusation', '指控');
  const seen = (entry.by === s.me && s.settings?.showHistory !== false) || entry.player === s.me ? entry.seen : null;
  // Only the people asked before the first refutation ruled out all three.
  const passed = entry.passed?.map(id => person(s, id)).join(t(', ', '、'));
  return `${verb}
    <div class="cards">${entry.cards.map(id => face(id, 'inspect', id === seen)).join('')}</div>
    <div class="answer">${outcome(s, entry, seen)}</div>
    ${passed ? `<div class="passes">${t(`${passed} had none of these cards.`, `${passed} 沒有上述任何一張卡牌。`)}</div>` : ''}`;
}

function logTurn(s, events) {
  const first = events[0];
  const roll = first.dice?.join(' + ') || first.die;
  return `<li>
    <div class="question">${person(s, first.player)}
      ${roll ? `<small>${t('Roll', '擲骰')} ${roll}</small>` : ''}</div>
    ${events.map(entry => `<div class="log-event">${eventText(s, entry)}</div>`).join('')}
  </li>`;
}

// Store only user overrides. A default-open section should close automatically
// when the next lap starts, even though opening it fires a native toggle event.
let sections, logStore;
export function forgetLog() {
  document.removeEventListener('toggle', rememberSection, true);
  sections = logStore = null;
}
function rememberSection({ target }) {
  if (!target.matches('details[data-log-round]')) return;
  const round = target.dataset.logRound;
  const defaultOpen = target.hasAttribute('data-current');
  if ((sections.open[round] ?? defaultOpen) === target.open) return;
  if (target.open === defaultOpen) delete sections.open[round];
  else sections.open[round] = target.open;
  if (!sections.temporary) logStore.save('log-sections', sections);
}

export function activity(s) {
  if (!sections || sections.game !== s.gameId) {
    const temporary = s.phase === 'finished';
    logStore = caseStorage(s);
    const stored = temporary ? null : logStore.read('log-sections');
    sections = stored?.game === s.gameId && stored?.open ? stored : { game: s.gameId, open: {}, temporary };
  }
  // Native toggle events do not bubble. The same capture listener is reused.
  document.addEventListener('toggle', rememberSection, true);
  const rounds = new Map([[s.round, new Map()]]);
  for (let i = s.log.length - 1; i >= 0; i--) {
    const entry = s.log[i];
    const round = entry.round ?? s.round;
    const turn = entry.turnNumber ?? i;
    if (!rounds.has(round)) rounds.set(round, new Map());
    const turns = rounds.get(round);
    if (!turns.has(turn)) turns.set(turn, []);
    turns.get(turn).unshift(entry);
  }
  return [...rounds].map(([round, turns]) => {
    const current = round === s.round;
    const open = sections.open[round] ?? current;
    const count = turns.size;
    const label = t(`${count} ${count === 1 ? 'player' : 'players'}`, `${count} 人`);
    return `<details class="log-round" data-log-round="${round}" ${current ? 'data-current' : ''} ${open ? 'open' : ''}>
      <summary>${t(`Turn ${round}`, `第 ${round} 輪`)}
        <small>${current && s.phase !== 'finished' ? t('In progress', '進行中') : label}</small>
      </summary>
      ${count ? `<ol class="log">${[...turns.values()].map(events => logTurn(s, events)).join('')}</ol>` :
        `<p>${t('Moves and investigations will appear here.', '此處會顯示移動及調查紀錄。')}</p>`}
    </details>`;
  }).join('');
}

export function inspect(s, id) {
  dialog(() => cardDetail(s, Number(id)));
}

export function shownTo(s, card) {
  if (s.settings?.showHistory === false) return [];
  return [...new Set(s.log.filter(e => e.type === 'ask' && e.by === s.me && e.seen === card)
    .map(e => e.player))];
}

function cardDetail(s, card) {
  const own = s.hand.includes(card);
  const people = own ? shownTo(s, card) : [...new Set(s.log
    .filter(e => e.type === 'ask' && e.player === s.me && e.seen === card).map(e => e.by))];
  let history = own && s.settings?.showHistory !== false ? t('You haven’t shown this card yet.', '你尚未出示過這張卡牌。') : '';
  if (people.length) {
    const label = own ? t('You showed this to', '你曾向以下玩家出示此牌') : t('Shown to you by', '曾向你出示此牌的玩家');
    history = `${label} ${people.map(id => person(s, id)).join(t(', ', '、'))}`;
  }
  return [t(...categories[group(card)]), `<div class="inspect">${face(card)}</div>
    ${history ? `<p class="card-history">${history}</p>` : ''}`];
}
