import { act, addPlayer, boardAvailable, check, createRoom, restoreBoard, roomCode, RoomError, transferHost, verdict, view } from './game.mjs';
import { StationLedger } from './station.mjs';
import { issueTicket, publicConfig, throttle } from './admission.mjs';

const IDLE_LIMIT = 60 * 60 * 1000;
// An interrupted connection or a page refresh can briefly remove the last
// socket. An explicit last exit closes the room immediately.
const RECONNECT_LIMIT = 2 * 60 * 1000;
const MAX_ROOMS = 5;
const HANDSHAKE_LIMIT = 30 * 1000;
const MESSAGE_BURST = 32;
const REFILL_MS = 500;
// Recheck an early wake against each room's real expiry. A short run of rolls
// and suggestions can then share an alarm instead of rewriting it every step.
const ALARM_SLACK = 15 * 60 * 1000;
const GAME_ORIGIN = 'https://cluedo.hillmanchan.com';
const LOCAL_ORIGINS = ['http://127.0.0.1:8787', 'http://127.0.0.1:8794', 'http://cluedo.hillmanchan.com'];
const isLocal = env => env.LOCAL_TEST === 1 || env.LOCAL_TEST === '1';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Local Wrangler can rewrite both loopback origins to the HTTP custom domain.
    const allowed = isLocal(env) ? LOCAL_ORIGINS.includes(url.origin) : url.origin === GAME_ORIGIN;
    if (url.pathname === '/api/rooms/config' && request.method === 'GET' && allowed) {
      return publicConfig(env);
    }
    const match = /^\/api\/rooms\/(new|[A-Z]{6})$/.exec(url.pathname);
    if (!match && url.pathname !== '/api/rooms/ticket') return new Response('Not found', { status: 404 });
    if (!allowed || request.headers.get('Origin') !== url.origin) {
      return new Response('Forbidden', { status: 403 });
    }
    if (url.pathname === '/api/rooms/ticket') return issueTicket(request, env);
    if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket required', { status: 426 });
    }

    // Only this router may choose a new room code. Do not forward cookies to the room.
    const creating = match[1] === 'new';
    if (!isLocal(env)) {
      const limited = await throttle(request, env.SOCKET_LIMIT, 'socket') ||
        (creating && await throttle(request, env.CREATE_LIMIT, 'open'));
      if (limited) return limited;
    }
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

function idleLimit(room) {
  if (room.phase !== 'lobby') return IDLE_LIMIT;
  const hasGuest = room.players.some(p => !p.bot && p.id !== room.host);
  return (hasGuest ? 15 : 10) * 60 * 1000;
}

// A burst of 32 actions, replenished at two per second. The attachment
// survives hibernation. A successful move also carries the rate state into
// the existing room write so a new socket cannot bypass the limit.
function takeMessage(ws, seat) {
  const now = Date.now();
  const next = Math.max(seat.refillAt ?? now, now) + REFILL_MS;
  if (next > now + MESSAGE_BURST * REFILL_MS) return false;
  seat.refillAt = next;
  ws.serializeAttachment(seat);
  return true;
}

export class TrainRoom {
  constructor(ctx, env = {}) {
    this.ctx = ctx;
    this.env = env;
    // Liveness probes must not wake a hibernating room, write a record or
    // extend the game clock. All game actions still go through act().
    ctx.setWebSocketAutoResponse?.(new WebSocketRequestResponsePair('ping', 'pong'));
    // One station row and one row per live room. Count rooms directly.
    this.rooms = new Map(ctx.storage.kv.list());
    this.ledger = new StationLedger(ctx.storage.kv, this.rooms);
    this.due = this.nextExpiry();
    for (const room of this.rooms.values()) {
      if (room.phase === 'finished') {
        this.release(room);
        continue;
      }
      let changed = restoreBoard(room);
      const limit = Date.now() + idleLimit(room);
      if (!Number.isFinite(room.idleAt) || room.idleAt > limit) {
        // Cap legacy lobbies without extending an existing reconnect deadline.
        room.idleAt = Math.min(room.idleAt ?? room.expiresAt, limit);
        room.expiresAt = Math.min(room.expiresAt, room.idleAt);
        changed = true;
      }
      if (changed) this.ledger.save(room);
    }
    this.scheduleAlarm();
  }

  fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === '/public-ticket') return this.issueTicket(request);
    const [, code, mode] = pathname.split('/');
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

  checkCapacity() {
    this.ledger.checkBudget();
    check(this.rooms.size < MAX_ROOMS, 'capacity');
  }

  // The outer Worker alone can call this internal endpoint, after verifying
  // Turnstile. Tickets grant a single admission attempt, never a reserved room.
  async issueTicket(request) {
    const headers = { 'Cache-Control': 'no-store' };
    if (this.env.PUBLIC_ROOMS !== '1' || request.method !== 'POST') {
      return Response.json({ reason: 'verification' }, { status: 403, headers });
    }
    const ticket = request.headers.get('X-Room-Ticket');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(ticket)) {
      return Response.json({ reason: 'invalid' }, { status: 400, headers });
    }
    this.expireRooms();
    try {
      this.checkCapacity();
      this.ledger.issue(ticket);
    } catch (error) {
      if (!(error instanceof RoomError)) throw error;
      await this.scheduleAlarm();
      return Response.json({ reason: error.reason }, { status: 429, headers });
    }
    await this.scheduleAlarm();
    return Response.json({ ticket }, { headers });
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
    if (activity) room.idleAt = now + idleLimit(room);
    room.expiresAt = connected.size ? room.idleAt :
      Math.min(room.idleAt, expiresAt ?? Infinity, now + RECONNECT_LIMIT);
    if (activity || lostOffer || room.host !== host || room.expiresAt !== expiresAt) {
      this.ledger.save(room);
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
      const privateHost = typeof HOST_KEY === 'string' && HOST_KEY.length > 0 && action.hostKey === HOST_KEY;
      const publicHost = this.env.PUBLIC_ROOMS === '1' && this.ledger.consume(action.ticket);
      const needsTicket = this.env.PUBLIC_ROOMS === '1' && !action.hostKey;
      check(isLocal(this.env) || privateHost || publicHost, needsTicket ? 'verification' : 'hostKey');
      // No await between consuming a ticket, checking capacity and claiming
      // the slot. A failed attempt still consumes the ticket but no room.
      try {
        this.checkCapacity();
        check(!room, 'busy');
        room = createRoom(code, action.size, action.settings, action.scene);
        this.requireBoard(room);
        player = addPlayer(room, action.name);
      } catch (error) {
        if (publicHost) this.ledger.checkpoint();
        throw error;
      }
      this.ledger.admit();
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
            player.refillAt = old.deserializeAttachment().refillAt ?? player.refillAt;
            old.serializeAttachment(null);
            old.close(4001, 'Reconnected elsewhere');
          }
        }
      }
    }
    ws.serializeAttachment({ code, token: player.token, refillAt: player.refillAt });
    send(ws, { type: 'session', code, token: player.token });
    return room;
  }

  webSocketMessage(ws, message) {
    this.expireRooms();
    const attachment = ws.deserializeAttachment();
    if (!attachment || ws.readyState !== 1) return this.scheduleAlarm();
    try {
      const allowed = !attachment.token || takeMessage(ws, attachment);
      const action = parse(message);
      check(allowed || action.type === 'leave' || action.type === 'close', 'rateLimited');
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
        player.refillAt = attachment.refillAt;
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
    this.ledger.remove(room);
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
    this.ledger.expireTickets(now);
    for (const room of this.rooms.values()) {
      if (room.expiresAt <= now) this.release(room, true);
    }
  }

  nextExpiry() {
    return Math.min(...this.ledger.tickets.values(), ...Array.from(this.rooms.values(), room => room.expiresAt));
  }

  scheduleAlarm() {
    const next = this.nextExpiry();
    if (this.due === next || (next > this.due && next - this.due < ALARM_SLACK)) return;
    this.due = next;
    this.ledger.checkpoint(1); // Include the alarm, conservatively counting cancellation too.
    return next === Infinity ? this.ctx.storage.deleteAlarm() : this.ctx.storage.setAlarm(next);
  }

  alarm() {
    this.due = Infinity;
    this.expireRooms();
    return this.scheduleAlarm();
  }
}
