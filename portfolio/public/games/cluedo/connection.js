import { clearCase, notify, read, save, t } from './ui.js';
import { playableHere } from './availability.js';
import { RoomError } from './engine.js';

// Only the room code travels in a link. Each tab keeps its own seat.
export const invite = code => new URL('?room=' + code, location.href).href;
export const gameOrigin = 'https://cluedo.hillmanchan.com';
// Keep the isolated room-test Worker separate from the developer's active games.
export const canPlay = [gameOrigin, 'http://127.0.0.1:8787', 'http://127.0.0.1:8794'].includes(location.origin);

const reasons = {
  capacity: '五個房間均在使用中。請加入現有房間或稍後再試。',
  dailyLimit: '今日開房名額已滿。你仍可加入房間或玩單人遊戲，香港時間早上 8 時重設。',
  verification: '驗證失敗或已過期，請再試。',
  rateLimited: '操作太頻密，請稍候再試。',
  hostKey: '房主密碼有誤。請使用房主專用連結或重新輸入密碼。',
  invalid: '請檢查名稱、人數及設定。',
  missing: '找不到房間，請核對房間編號。',
  comingSoon: '此棋盤即將推出。',
  expired: '此座位已失效。',
  duplicate: '此名稱已有人使用，請改用其他名稱。',
  full: '房間已滿。',
  taken: '此選項已失效，請重新選擇。',
  started: '遊戲已開始。',
  host: '只有房主可以執行此操作。',
  waiting: '請等候所有玩家上線。',
  turn: '目前無法執行此操作。',
  range: '請選擇棋盤上可以到達的位置。',
  offline: '只可略過或移除離線玩家。',
  busy: '請稍後再試。',
  failed: '房間暫時未能連線，請稍後再試。'
};

export function roomError(reason) {
  if (!Object.hasOwn(reasons, reason)) reason = 'failed';
  return t(new RoomError(reason).message || 'Unable to connect. Please try again.', reasons[reason]);
}

const WATCH_MS = 30000;
const RESPONSE_MS = 9000;
const passName = location.protocol === 'https:' ? '__Host-midnight-seat' : 'midnight-seat';

// A single time-limited pass lets the same browser reopen a closed tab. It
// contains no name, hand, notes, host key or solution. Links contain only a code.
// A different tab must explicitly choose Return to use this pass.
function returnPass() {
  if (!canPlay) return;
  try {
    const raw = document.cookie.split('; ').find(item => item.startsWith(passName + '='));
    const [code, token] = raw?.slice(passName.length + 1).split('.') || [];
    if (/^[A-Z]{6}$/.test(code) && /^[0-9a-f-]{36}$/.test(token)) return { code, token };
  } catch { /* A session-only seat still works with cookies disabled. */ }
}

function keepPass(seat, idleAt) {
  if (!seat || !Number.isFinite(idleAt)) return;
  const seconds = Math.max(0, Math.min(3600, Math.ceil((idleAt - Date.now()) / 1000)));
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  try {
    document.cookie = `${passName}=${seat.code}.${seat.token}; Max-Age=${seconds}; Path=/; SameSite=Strict${secure}`;
  } catch { /* Storage is optional. */ }
}

export function connection(onState, onBusy, onFinished) {
  let socket, seat, retry, timeout, probe;
  let retries = 0;
  const offline = () => window.navigator.onLine === false;

  function disconnect(code) {
    clearTimeout(retry);
    clearTimeout(timeout);
    clearTimeout(probe);
    const previous = socket;
    socket = null;
    if (previous) code ? previous.close(code) : previous.close();
  }

  function home(message = '', finished = null, preserve = false) {
    const notes = finished ? read('notebook') : null;
    disconnect(1000);
    if (seat && !preserve) {
      clearCase(seat.game);
      save(seat.code, null);
      if (returnPass()?.token === seat.token) keepPass(seat, 0);
    }
    seat = null;
    retries = 0;
    onBusy(false);
    if (finished) onFinished(finished, notes);
    else onState(null);
    notify(message);
  }

  function resume(code, allowReturn = false) {
    const saved = read(code);
    const ticket = saved?.code === code && saved.token ? saved : allowReturn ? returnPass() : null;
    if (!ticket || ticket.code !== code) return false;
    seat = ticket;
    reconnect();
    return true;
  }

  function reconnect() {
    if (!seat) return;
    if (offline()) return scheduleRetry();
    open(seat.code, { type: 'resume', token: seat.token });
  }

  // A locked iPad can be offline for minutes. Only an authoritative server
  // response can revoke a seat. Stop attempting upgrades while offline.
  function scheduleRetry() {
    disconnect(4007);
    if (!seat) return home(t('Could not connect. Check your network and try again.', '連線失敗，請檢查網絡再試。'));
    onBusy(true, true);
    const delay = Math.min(20000, 650 * 2 ** Math.min(retries, 5));
    retries++;
    if (!offline()) retry = setTimeout(reconnect, delay + Math.floor(Math.random() * 350));
  }

  function ping() {
    clearTimeout(probe);
    if (!seat || !socket?.ready) return;
    if (socket.readyState !== WebSocket.OPEN) return scheduleRetry();
    try {
      socket.send('ping');
      probe = setTimeout(scheduleRetry, RESPONSE_MS);
    } catch { scheduleRetry(); }
  }

  function watch() {
    clearTimeout(probe);
    if (!document.hidden) probe = setTimeout(ping, WATCH_MS);
  }

  function open(code, hello) {
    if (!canPlay) return;
    disconnect();
    onBusy(true, !!seat);
    const origin = location.origin.replace(/^http/, 'ws');
    let ws;
    try {
      ws = new WebSocket(`${origin}/api/rooms/${code}`);
    } catch { return scheduleRetry(); }
    socket = ws;
    timeout = setTimeout(scheduleRetry, 12000);
    ws.onopen = () => { if (socket === ws) ws.send(JSON.stringify(hello)); };
    ws.onmessage = event => {
      if (socket !== ws) return;
      if (event.data === 'pong') return watch();
      const data = JSON.parse(event.data);
      switch (data.type) {
        case 'session':
          seat = { code: data.code, token: data.token, ...(seat?.game && { game: seat.game }) };
          history.replaceState(null, '', invite(seat.code));
          save(seat.code, seat);
          break;
        case 'state':
          if (!playableHere(data.scene)) return home(t('This board is coming soon.', reasons.comingSoon));
          clearTimeout(timeout);
          if (seat && data.gameId && seat.game !== data.gameId) {
            seat.game = data.gameId;
            save(seat.code, seat);
          }
          keepPass(seat, data.idleAt);
          if (retries) notify(t('Reconnected', '已重新連線'));
          retries = 0;
          ws.ready = true;
          watch();
          onBusy(false);
          onState(data);
          break;
        case 'left':
          home();
          break;
        case 'finished':
          home('', data);
          break;
        case 'closed':
          home(t('The host closed the room.', '房主已關閉房間。'));
          break;
        case 'error': {
          const message = t(data.error, reasons[data.reason] || reasons.failed);
          if (!ws.ready && seat && data.reason === 'busy') scheduleRetry();
          else if (!ws.ready) home(message);
          else notify(message);
          break;
        }
      }
    };
    ws.onclose = event => {
      if (socket !== ws) return;
      if (event.code === 4001) {
        // The replacement tab now owns the pass. Stop this tab rejoining on
        // page focus or refreshing the old room URL.
        if (seat) {
          save(seat.code, null);
          clearCase(seat.game);
        }
        seat = null;
        home(t('This seat is active in another tab.', '你已在另一個分頁入座。'));
      } else if (event.code === 4005) {
        home(t('This game has ended.', '遊戲已結束。'));
      } else if (event.code === 4004) {
        home(t('The host closed the room.', '房主已關閉房間。'));
      } else if ([4002, 4003].includes(event.code)) {
        home(t('Your room or seat has expired.', '房間或座位已失效。'));
      } else {
        scheduleRetry();
      }
    };
  }

  function wake() {
    if (!seat || document.hidden || offline()) return;
    if (socket?.ready) ping();
    else if (!socket) reconnect();
  }

  addEventListener('pagehide', () => disconnect(4007));
  addEventListener('pageshow', event => { if (event.persisted) wake(); });
  addEventListener('online', wake);
  addEventListener('offline', () => { if (seat) scheduleRetry(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(probe);
    else wake();
  });

  return {
    open, resume, reconnect,
    returnCode: () => returnPass()?.code,
    exit(keep = true) { home('', null, keep); },
    send(action) {
      if (socket?.readyState === WebSocket.OPEN && socket.ready) socket.send(JSON.stringify(action));
      else notify(t('Waiting for connection…', '正在等候連線…'));
    }
  };
}
