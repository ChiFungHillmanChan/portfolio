export const $ = selector => document.querySelector(selector);
const memory = new Map();

export function read(key, store = 'sessionStorage') {
  if (memory.has(store + key)) return memory.get(store + key);
  try {
    return JSON.parse(window[store].getItem('midnight:' + key));
  } catch {
    return null;
  }
}

export function save(key, value, store = 'sessionStorage') {
  try {
    if (value == null) window[store].removeItem('midnight:' + key);
    else window[store].setItem('midnight:' + key, JSON.stringify(value));
    memory.delete(store + key);
  } catch {
    memory.set(store + key, value);
    return false;
  }
  return true;
}

// Room notes belong to one tab. A solo view supplies a private store for
// its own notes, so opening a room cannot overwrite the saved investigation.
const tabCase = { read, save };
export const caseStorage = state => state.caseStore ?? tabCase;

// A tab can be offline when a room closes. An expired reconnect must also
// discard that case's notes without touching preferences or other games.
export function clearCase(gameId) {
  if (!gameId) return;
  if (read('opening') === gameId) save('opening', null);
  for (const key of ['notebook', 'log-sections', 'private-reveal']) {
    if (read(key)?.game === gameId) save(key, null);
  }
}

export const zh = () => document.documentElement.lang === 'zh-HK';
export const t = (en, hk) => zh() ? hk : en;
export const escape = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

// The viewer is always on the left. Number the other detectives clockwise
// from their seat, using the same order for the board, notebook and picker.
export function seatsFromMe({ players, me }) {
  const first = players.findIndex(p => p.id === me);
  return players.slice(first).concat(players.slice(0, first));
}

export function handSize(count) {
  return t(`${count} ${count === 1 ? 'card' : 'cards'}`, `${count} 張手牌`);
}

const paths = {
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
  dice: '<rect x="3" y="3" width="18" height="18" rx="4" transform="rotate(-10 12 12)"/><path stroke-width="3" d="M7 9v.1M15 7v.1M12 12v.1M9 17v.1M17 15v.1"/>',
  seal: '<circle cx="12" cy="9" r="6.5"/><path d="m7.3 14-2 7 5.2-1.6L12 16l1.5 3.4 5.2 1.6-2-7M12 6v3.5m0 2.4v.1"/>',
  board: '<path d="M3 3h18v18H3zM3 10h6V3m6 0v7h6M3 14h6v7m6 0v-7h6M12 8v8m-3-4h6"/>',
  record: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2M4 4l-2 3h4"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  shuffle: '<path d="M3 6h3c5 0 7 12 12 12h3m-3-3 3 3-3 3M3 18h3c1.4 0 2.6-.95 3.8-2.5M14.2 8.5C15.4 7 16.6 6 18 6h3m-3-3 3 3-3 3"/>',
  swap: '<path d="M3 8h17l-4-4M21 16H4l4 4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  crown: '<path d="m3 6 5 4 4-7 4 7 5-4-2 11H5ZM6 20h12"/>',
  settings: '<path d="m9 4 1-2h4l1 2 2 1 2-.4 2 3.5-1.6 1.7v4.4L21 16l-2 3.5-2-.5-2 1-1 2h-4l-1-2-2-1-2 .5L3 16l1.6-1.8V9.8L3 8l2-3.4 2 .4Z"/><circle cx="12" cy="12" r="3.3"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4m0 3v.2"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M16 5a3.5 3.5 0 0 1 0 6.5M18 14a5 5 0 0 1 4 5v1"/>',
  name: '<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2"/>',
  globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  book: '<rect x="5" y="3" width="15" height="18" rx="2"/><path d="M3 7h4m-4 5h4m-4 5h4m4-9h5m-5 4h4"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  arrow: '<path d="M3 12h18m-7-7 7 7-7 7"/>',
  search: '<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>',
  card: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="m12 8 3 4-3 4-3-4z"/>',
  ticket: '<path d="M2 5h20v4a3 3 0 0 0 0 6v4H2v-4a3 3 0 0 0 0-6ZM15 5v2m0 4v2m0 4v2"/>',
  key: '<circle cx="8" cy="15" r="5"/><path d="M11.5 11.5 21 2m-4 4 3 3m-.5-5.5L22 6"/>',
  check: '<path d="m4 13 5 5L20 6"/>',
  train: '<rect x="5" y="2" width="14" height="16" rx="3"/><path d="M5 11h14M5 6h14m-7 0v5M8 18l-3 4m11-4 3 4M8 14.5h.5m7 0h.5"/>'
};
export const icon = name => `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none"
  stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;

export const gem = '<img class="gem" src="./sapphire.svg" alt="">';
export const isStudio = () => document.documentElement.dataset.scene === 'studio';
export const title = () => isStudio() ? t('Lucky Break', '大吉利是') : t('Midnight Express', '午夜特快');
export const settingsButton = () => `<button class="plain open-settings" data-action="settings"
  aria-label="${t('Settings', '設定')}">${icon('settings')}<span>${t('Settings', '設定')}</span></button>`;

// Rebuild the open dialog in the current language without losing a pending
// accusation or moving focus out of the settings dialog layered above it.
function content([title, body, { settings = true } = {}]) {
  return `<div class="row"><h2 id="modal-title">${title}</h2>${settings ? settingsButton() : ''}
    <button class="plain" data-action="close" aria-label="${t('Close', '關閉')}">${icon('close')}</button></div>${body}`;
}

export function refreshDialog() {
  const modal = $('#modal');
  if (!modal.open || !modal.contentBuilder) return;
  const choices = Array.from(modal.querySelectorAll('select'), field => field.value);
  const scroll = modal.scrollTop;
  modal.innerHTML = content(modal.contentBuilder());
  modal.querySelectorAll('select').forEach((field, i) => { field.value = choices[i]; });
  modal.scrollTop = scroll;
}

export function dialog(build) {
  const modal = $('#modal');
  modal.innerHTML = content(build());
  modal.contentBuilder = build;
  modal.onclose = () => {
    if (modal.open) return;
    modal.contentBuilder = null;
    modal.replaceChildren();
  };
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
  modal.querySelector('[data-action="close"]')?.focus({ preventScroll: true });
}

let timer;
export function notify(message, persistent = false) {
  const status = $('#status');
  clearTimeout(timer);
  status.textContent = message;
  status.hidden = !message;
  if (!persistent) timer = setTimeout(() => { status.hidden = true; }, 4000);
}
