import { act, addPlayer, createRoom, restoreBoard, verdict, view } from './engine.js';
import { clearCase, notify, read, save, t } from './ui.js';
import { preferences } from './settings.js';
import { playableHere } from './availability.js';

export const SOLO_KEY = 'midnight:solo-v1';

function playable(game) {
  return typeof game?.gameId === 'string' && !!game.gameId && playableHere(game.scene) &&
    game.code === '' && [3, 4, 5, 6].includes(game.size) &&
    ['roll', 'turn', 'suggest', 'show', 'review'].includes(game.phase) &&
    Array.isArray(game.players) && game.players.length === game.size &&
    game.players.every((p, i) => p?.id === i && !!p.bot === (i !== 0) && Array.isArray(p.hand)) &&
    game.players.some(p => p.id === game.turn) && Array.isArray(game.log) &&
    Array.isArray(game.solution) && game.solution.length === 3 &&
    (game.phase !== 'show' || Array.isArray(game.pending?.cards));
}

// Read the shared value before writing. An in-memory fallback must
// never mask another tab taking over, replacing or completing this case.
function stored() {
  let raw;
  try { raw = window.localStorage.getItem(SOLO_KEY); }
  catch { return undefined; }
  try {
    const data = JSON.parse(raw);
    if (typeof data?.owner === 'string' && playable(data.game) &&
        Array.isArray(data.earlier) && data.details && typeof data.details === 'object') return data;
  } catch { /* A damaged save must not prevent opening the board picker. */ }
  return null;
}

function previousCase() {
  const data = stored();
  if (data) return data;
  // Upgrade a deal from the old tab-only build, including only its own notes.
  const game = read('solo');
  if (!playable(game)) return null;
  const details = {};
  if (read('opening') === game.gameId) details.opening = game.gameId;
  for (const key of ['notebook', 'log-sections']) {
    const value = read(key);
    if (value?.game === game.gameId) details[key] = value;
  }
  return { game, details, earlier: [] };
}

function retireLegacy() {
  const legacy = read('solo');
  if (!playable(legacy)) return;
  clearCase(legacy.gameId);
  save('solo', null);
}

// Nothing in this slot is sent to the room service. Only the human's view
// and the three notebook/display settings are exposed to the board.
export function singlePlayer(onState, onFinished) {
  const online = new Set([0]);
  let active, owner, lastLog, warned;

  function current() {
    if (!active) return false;
    const latest = stored();
    if (latest === undefined || latest?.owner === owner) return true;
    active = null;
    lastLog = [];
    warned = false;
    onState(null);
    notify(t('Your solo game changed in another tab.', '另一個分頁已更新單人遊戲。'));
    return false;
  }

  function persist() {
    if (!current()) return false;
    try {
      window.localStorage.setItem(SOLO_KEY, JSON.stringify(active));
      if (owner !== active.owner) retireLegacy();
      owner = active.owner;
      if (warned) notify('');
      warned = false;
    } catch {
      // Play remains possible in this tab even with browser storage disabled.
      if (!warned) notify(t('Can’t save progress. Keep this tab open to continue.',
        '無法儲存進度。要繼續遊戲，請保持此分頁開啟。'), true);
      warned = true;
    }
    return true;
  }

  function begin(data) {
    owner = data.owner;
    active = { ...data, owner: crypto.randomUUID() };
    lastLog = [];
    history.replaceState(null, '', location.pathname + '?solo');
  }

  function clear() {
    if (!current()) return false;
    if (warned) notify('');
    warned = false;
    try {
      // A failed replacement must not erase the previous, still valid deal.
      if (stored()?.game.gameId === active.game.gameId) window.localStorage.removeItem(SOLO_KEY);
    } catch {
      notify(t('Could not remove the saved game from this browser.', '無法移除此瀏覽器的遊戲存檔。'));
    }
    retireLegacy();
    active = null;
    lastLog = [];
    return true;
  }

  function publish() {
    const { game, details, earlier } = active;
    const human = game.players[0];
    // An eliminated detective still answers suggestions until the case ends.
    if (game.phase === 'finished') {
      const result = verdict(game, human);
      if (clear()) onFinished(result, details.notebook ?? null);
      return;
    }
    const state = view(game, human, online);
    // The shared engine keeps 256 events. Archive only the human's visible
    // events before old rounds roll off, without changing how bots reason.
    if (state.log[0]?.round > lastLog[0]?.round) {
      earlier.push(...lastLog.filter(event => event.round < state.log[0].round));
    }
    lastLog = state.log;
    if (!persist()) return;
    const caseStore = {
      read: key => details[key],
      save(key, value) {
        if (active?.details !== details) return;
        details[key] = value;
        persist();
      }
    };
    onState({ ...state, log: earlier.concat(lastLog), solo: true, solution: null, caseStore });
  }

  function send(action) {
    if (!current()) return;
    const { game } = active;
    try {
      act(game, game.players[0], action, online);
      publish();
    } catch (error) {
      if (!error.reason) throw error;
      notify(t(error.message, '未能執行，請再試。'));
    }
  }

  return {
    send, current,
    get savedHere() { return !!active && !warned; },
    saved() {
      const game = previousCase()?.game;
      if (!game) return null;
      return { id: game.gameId, scene: game.scene ?? 'manor', round: game.round ?? 1 };
    },
    start(size = 3, settings = preferences(), scene = 'manor', replaceId) {
      const previous = previousCase();
      if (!playableHere(scene) || previous?.game.gameId !== replaceId) return false;
      const game = createRoom('', size, settings, scene);
      const host = addPlayer(game, t('You', '你'));
      while (game.players.length < size) act(game, host, { type: 'bot' }, online);
      begin({ game, details: {}, earlier: [], owner: previous?.owner });
      send({ type: 'start' });
      return true;
    },
    resume() {
      const previous = previousCase();
      if (!previous) return false;
      restoreBoard(previous.game);
      begin(previous);
      publish();
      return true;
    },
    exit() {
      if (clear()) onState(null);
    }
  };
}
