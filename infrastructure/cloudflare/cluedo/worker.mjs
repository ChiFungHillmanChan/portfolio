import { act, addPlayer, boardAvailable, check, createRoom, restoreBoard, roomCode, RoomError, transferHost, verdict, view } from './game.mjs';

const IDLE_LIMIT = 60 * 60 * 1000;
// An interrupted connection or a page refresh can briefly remove the last
// socket. An explicit last exit closes the room immediately.
const RECONNECT_LIMIT = 15 * 1000;
const MAX_ROOMS = 5;
const HANDSHAKE_LIMIT = 30 * 1000;
// Recheck an early wake against each room's real expiry. A short run of rolls
// and suggestions can then share an alarm instead of rewriting it every step.
const ALARM_SLACK = 15 * 60 * 1000;
const GAME_ORIGIN = 'https://cluedo.hillmanchan.com';
const LOCAL_ORIGINS = ['http://127.0.0.1:8787', 'http://127.0.0.1:8794', 'http://cluedo.hillmanchan.com'];
const isLocal = env => env.LOCAL_TEST === 1 || env.LOCAL_TEST === '1';

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    const match = /^\/api\/rooms\/(new|[A-Z]{6})$/.exec(url.pathname);
    if (!match) return new Response('Not found', { status: 404 });
    if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket required', { status: 426 });
    }
    // Local Wrangler can rewrite both loopback origins to the HTTP custom domain.
    const allowed = isLocal(env) ? LOCAL_ORIGINS.includes(url.origin) : url.origin === GAME_ORIGIN;
    if (!allowed || request.headers.get('Origin') !== url.origin) {
      return new Response('Forbidden', { status: 403 });
    }

    // Only this router may choose a new room code. Do not forward cookies to the room.
    const creating = match[1] === 'new';
    const code = creating ? roomCode() : match[1];
    const endpoint = 'https://room/' + code + (creating ? '/new' : '');
    // Every code must share the same admission decision, even across edge locations.
    return env.ROOMS.getByName('station').fetch(endpoint, { headers: { Upgrade: 'websocket' } });
  },
};

function send(ws, message) {
  if (ws.readyState === 1) ws.send(JSON.stringify(message));
}

function reject(ws, error, close) {
  send(ws, { type: 'error', reason: error.reason, error: error.message });
  if (close) ws.close(4003, error.reason);
}

function parse(message) {
  check(typeof message === 'string' && message.length <= 1024);
  let action;
  try {
    action = JSON.parse(message);
  } catch {
    throw new RoomError('invalid');
  }
  check(typeof action?.type === 'string');
  return action;
}

export class TrainRoom {
  constructor(ctx, env = {}) {
    this.ctx = ctx;
    this.env = env;
    // Liveness probes must not wake a hibernating room, write a record or
    // extend the game clock. All game actions still go through act().
    ctx.setWebSocketAutoResponse?.(new WebSocketRequestResponsePair('ping', 'pong'));
    // One SQLite record per code, at most five. No separate counter to drift.
    this.rooms = new Map(ctx.storage.kv.list());
    this.due = this.nextExpiry();
    for (const room of this.rooms.values()) {
      if (room.phase === 'finished') {
        this.release(room);
        continue;
      }
      let changed = restoreBoard(room);
      if (!Number.isFinite(room.idleAt)) {
        // A running legacy game gets at most one more hour under the new policy.
        room.idleAt = Math.min(room.expiresAt, Date.now() + IDLE_LIMIT);
        room.expiresAt = room.idleAt;
        changed = true;
      }
      if (changed) ctx.storage.kv.put(room.code, room);
    }
    this.scheduleAlarm();
  }

  fetch(request) {
    const [, code, mode] = new URL(request.url).pathname.split('/');
    const now = Date.now();
    let waiting = 0;
    // Bound abandoned handshakes without a timer keeping the room awake.
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment();
      if (socket.readyState !== 1 || !attachment?.deadline) continue;
      if (now > attachment.deadline) socket.close(4003, 'expired');
      else waiting++;
    }
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [code]);
    server.serializeAttachment({ code, creating: mode === 'new', deadline: now + HANDSHAKE_LIMIT });
    if (waiting >= 36) reject(server, new RoomError('busy'), true);
    return new Response(null, { status: 101, webSocket: client });
  }

  sessions(room, exclude) {
    const connected = new Map();
    for (const ws of this.ctx.getWebSockets(room.code)) {
      if (ws === exclude || ws.readyState !== 1) continue;
      const seat = ws.deserializeAttachment();
      if (!seat?.token || seat.code !== room.code) continue;
      const player = room.players.find(p => p.token === seat.token);
      if (player) connected.set(ws, player);
    }
    return connected;
  }

  broadcast(room, { disconnected, activity = false, cleanExit = false } = {}) {
    const connected = this.sessions(room, disconnected);
    if (!connected.size && cleanExit) return this.release(room);
    const online = new Set(Array.from(connected.values(), p => p.id));
    const { host, expiresAt } = room;
    const lostOffer = room.players.some(p => p.offer && (!online.has(p.id) || !online.has(p.offer.to)));
    transferHost(room, online);
    const now = Date.now();
    if (activity) room.idleAt = now + IDLE_LIMIT;
    room.expiresAt = connected.size ? room.idleAt :
      Math.min(room.idleAt, expiresAt ?? Infinity, now + RECONNECT_LIMIT);
    if (activity || lostOffer || room.host !== host || room.expiresAt !== expiresAt) {
      this.ctx.storage.kv.put(room.code, room);
    }
    for (const [ws, player] of connected) {
      send(ws, { ...view(room, player, online), idleAt: room.idleAt });
    }
  }

  requireBoard(room) {
    check(boardAvailable(room.scene, isLocal(this.env)), 'comingSoon');
  }

  handshake(ws, attachment, action) {
    check(Date.now() <= attachment.deadline, 'expired');
    const { code } = attachment;
    let room = this.rooms.get(code);
    let player;
    if (attachment.creating) {
      check(action.type === 'create');
      const { HOST_KEY } = this.env;
      check(isLocal(this.env) ||
        (typeof HOST_KEY === 'string' && HOST_KEY.length > 0 && action.hostKey === HOST_KEY), 'hostKey');
      check(this.rooms.size < MAX_ROOMS, 'capacity');
      check(!room, 'busy');
      room = createRoom(code, action.size, action.settings, action.scene);
      this.requireBoard(room);
      player = addPlayer(room, action.name);
      // No await between checking capacity, validating the host and claiming the slot.
      this.rooms.set(code, room);
    } else {
      check(room, 'missing');
      this.requireBoard(room);
      if (action.type === 'join') {
        player = addPlayer(room, action.name);
      } else {
        check(action.type === 'resume');
        player = room.players.find(p => !p.bot && p.token === action.token);
        check(player, 'expired');
        for (const [old, previous] of this.sessions(room)) {
          if (previous === player) {
            old.serializeAttachment(null);
            old.close(4001, 'Reconnected elsewhere');
          }
        }
      }
    }
    ws.serializeAttachment({ code, token: player.token });
    send(ws, { type: 'session', code, token: player.token });
    return room;
  }

  webSocketMessage(ws, message) {
    this.expireRooms();
    const attachment = ws.deserializeAttachment();
    if (!attachment || ws.readyState !== 1) return this.scheduleAlarm();
    try {
      const action = parse(message);
      let room;
      if (attachment.token) {
        room = this.rooms.get(attachment.code);
        check(room, 'expired');
        const connected = this.sessions(room);
        const player = connected.get(ws);
        check(player, 'expired');
        if (action.type === 'close') {
          check(player.id === room.host, 'host');
          this.release(room);
          return this.scheduleAlarm();
        }
        // An already-connected preview can still leave or close its room.
        if (action.type !== 'leave') this.requireBoard(room);
        act(room, player, action, new Set(Array.from(connected.values(), p => p.id)));
        if (action.type === 'leave') {
          ws.serializeAttachment(null);
          send(ws, { type: 'left' });
          ws.close(1000, 'Left room');
        }
      } else {
        room = this.handshake(ws, attachment, action);
      }
      // Never write a completed deal or reserve its slot for a replay.
      if (!room.players.length || room.phase === 'finished') this.release(room);
      else this.broadcast(room, { activity: action.type !== 'resume', cleanExit: action.type === 'leave' });
    } catch (error) {
      if (!(error instanceof RoomError)) throw error;
      reject(ws, error, !attachment.token || error.reason === 'expired');
    }
    return this.scheduleAlarm();
  }

  webSocketClose(ws, code) {
    const seat = ws.deserializeAttachment();
    // Some runtimes deliver the peer's Close while the socket still needs
    // its reply. Never echo a reserved status such as 1005 or 1006.
    if (ws.readyState !== 3 && code != null) {
      if (code === 1000 || (code >= 3000 && code <= 4999)) ws.close(code);
      else ws.close();
    }
    const room = this.rooms.get(seat?.code);
    if (!seat?.token || !room?.players.some(p => p.token === seat.token)) return;
    this.broadcast(room, { disconnected: ws, cleanExit: code === 1000 });
    return this.scheduleAlarm();
  }

  webSocketError(ws) {
    if (ws.readyState === 1) ws.close(4000, 'Connection lost');
    return this.webSocketClose(ws);
  }

  release(room, expired = false) {
    this.rooms.delete(room.code);
    this.ctx.storage.kv.delete(room.code);
    for (const [ws, player] of this.sessions(room)) {
      ws.serializeAttachment(null);
      if (room.phase === 'finished') {
        send(ws, verdict(room, player));
        ws.close(4005, 'Game finished');
      } else {
        if (!expired) send(ws, { type: 'closed' });
        ws.close(expired ? 4002 : 4004, expired ? 'Room expired' : 'Host closed room');
      }
    }
  }

  expireRooms() {
    const now = Date.now();
    for (const room of this.rooms.values()) {
      if (room.expiresAt <= now) this.release(room, true);
    }
  }

  nextExpiry() {
    return Math.min(...Array.from(this.rooms.values(), room => room.expiresAt));
  }

  scheduleAlarm() {
    const next = this.nextExpiry();
    if (this.due === next || (next > this.due && next - this.due < ALARM_SLACK)) return;
    this.due = next;
    return next === Infinity ? this.ctx.storage.deleteAlarm() : this.ctx.storage.setAlarm(next);
  }

  alarm() {
    this.due = Infinity;
    this.expireRooms();
    return this.scheduleAlarm();
  }
}
