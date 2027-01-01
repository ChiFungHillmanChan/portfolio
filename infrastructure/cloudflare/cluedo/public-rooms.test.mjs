import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import worker from './worker.mjs';

const origin = 'https://cluedo.hillmanchan.com';
const ip = '192.0.2.1';
const allow = { limit: async () => ({ success: true }) };
const deny = { limit: async () => ({ success: false }) };
const environment = () => ({
  SOCKET_LIMIT: allow, CREATE_LIMIT: allow,
  PUBLIC_ROOMS: '1', TURNSTILE_SITE_KEY: 'demo-site', TURNSTILE_SECRET: 'demo-server',
  ROOMS: { getByName() { throw Error('Unexpected access to station'); } }
});
const ticket = (env, body = 'challenge', from = origin) => worker.fetch(new Request(origin + '/api/rooms/ticket', {
  method: 'POST', headers: { Origin: from, 'CF-Connecting-IP': ip }, body
}), env);

test('config only advertises a fully configured public challenge and never caches secrets', async () => {
  const env = environment();
  assert.equal((await worker.fetch(new Request(origin + '/missing'), env)).status, 404);
  const config = () => worker.fetch(new Request(origin + '/api/rooms/config'), env);
  const open = await config();
  assert.equal(open.status, 200);
  assert.match(open.headers.get('Cache-Control'), /no-store/);
  assert.deepEqual(await open.json(), { siteKey: 'demo-site' });
  delete env.TURNSTILE_SECRET;
  assert.deepEqual(await (await config()).json(), { siteKey: null });
  assert.equal((await ticket(env)).status, 403);
  env.TURNSTILE_SECRET = 'demo-server';
  env.PUBLIC_ROOMS = '0';
  assert.equal((await ticket(env)).status, 403);
});

test('creation needs a same-origin, bounded challenge verified for this hostname and action', async t => {
  const env = environment();
  t.mock.method(globalThis, 'fetch', async () => { throw Error('verifier unavailable'); });
  assert.equal((await ticket(env, 'x', 'https://example.org')).status, 403);
  for (const bad of ['', 'x'.repeat(2049)]) assert.equal((await ticket(env, bad)).status, 400);
  assert.equal((await ticket(env)).status, 503);
  const valid = { success: true, hostname: 'cluedo.hillmanchan.com', action: 'create_room' };
  for (const delta of [{ success: false }, { hostname: 'example.org' }, { action: 'join' }]) {
    fetch.mock.mockImplementation(async () => Response.json({ ...valid, ...delta }));
    assert.equal((await ticket(env)).status, 403);
  }
  let sent;
  fetch.mock.mockImplementation(async (url, options) => {
    sent = { url, body: JSON.parse(options.body) };
    return Response.json(valid);
  });
  env.ROOMS.getByName = key => ({ fetch(url, options) {
    assert.equal(key, 'station');
    assert.equal(url, 'https://room/public-ticket');
    assert.equal(options.method, 'POST');
    return Response.json({ ticket: new Headers(options.headers).get('X-Room-Ticket') });
  } });
  const res = await ticket(env);
  assert.deepEqual(sent, { url: 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    body: { secret: 'demo-server', response: 'challenge', remoteip: ip } });
  assert.match((await res.json()).ticket, /^[a-f0-9-]{36}$/);
  assert.match(res.headers.get('Cache-Control'), /no-store/);
});

test('edge admission limits apply to create attempts and joins before reaching the room service', async () => {
  const env = environment();
  const upgrade = route => worker.fetch(new Request(origin + '/api/rooms/' + route, {
    headers: { Origin: origin, 'CF-Connecting-IP': ip, Upgrade: 'websocket' }
  }), env);
  env.CREATE_LIMIT = deny;
  assert.equal((await ticket(env)).status, 429);
  assert.equal((await upgrade('new')).status, 429);
  env.SOCKET_LIMIT = deny;
  assert.equal((await upgrade('ABCDEF')).status, 429);
  env.SOCKET_LIMIT = undefined;
  assert.equal((await upgrade('ABCDEF')).status, 503);
  env.SOCKET_LIMIT = allow;
  env.ROOMS.getByName = () => ({ fetch: () => new Response('joined') });
  assert.equal(await (await upgrade('ABCDEF')).text(), 'joined');
});

test('public hosting challenges only the creator and sends only a ticket over the socket', async t => {
  const { JSDOM } = createRequire(new URL('../../../portfolio/package.json', import.meta.url))('jsdom');
  const html = readFileSync(new URL('../../../portfolio/public/games/cluedo/index.html', import.meta.url), 'utf8');
  const { window } = new JSDOM(html, { url: origin });
  const sockets = [];
  const calls = [];
  const tick = () => new Promise(resolve => setImmediate(resolve));
  class TestSocket {
    constructor(url) { this.url = url; sockets.push(this); }
    send(data) { this.hello = JSON.parse(data); }
    close() {}
  }
  Object.assign(globalThis, { window, document: window.document, history: window.history, location: window.location,
    WebSocket: TestSocket, addEventListener: window.addEventListener.bind(window), matchMedia: () => ({ matches: false }), scrollTo() {} });
  t.after(() => window.close());
  window.HTMLDialogElement.prototype.showModal = function() { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function() { this.removeAttribute('open'); this.dispatchEvent(new window.Event('close')); };
  window.localStorage.setItem('midnight:music', 'false');
  window.localStorage.setItem('midnight:lang', '"zh-HK"');
  let denied = true;
  window.fetch = async (path, opts) => {
    calls.push(path);
    if (path === '/api/rooms/config') return Response.json({ siteKey: 'public-key' });
    assert.equal(path, '/api/rooms/ticket');
    assert.equal(opts.body, 'answer');
    return denied ? Response.json({ reason: 'dailyLimit' }, { status: 429 }) : Response.json({ ticket: 'once' });
  };
  let challenge;
  window.turnstile = { render(box, options) { challenge = options; return 'widget'; }, remove() {} };
  await import('../../../portfolio/public/games/cluedo/app.js');
  const $ = s => document.querySelector(s);
  $('.board-box[data-id=manor]').click();
  $('[data-action=friends]').click();
  assert.deepEqual(calls, []);
  $('#entry [data-action=create]').click();
  await tick();
  assert.equal($('#host-key'), null);
  $('#name').value = 'Ada';
  $('#name').dispatchEvent(new window.Event('input', { bubbles: true }));
  $('#entry [data-action=host-access]').click();
  assert.ok($('#host-key').required);
  $('#entry [data-action=host-access]').click();
  assert.equal($('#host-key'), null);
  $('#entry [type=submit]').click();
  await tick();
  assert.equal(challenge.sitekey, 'public-key');
  assert.equal(challenge.action, 'create_room');
  assert.equal(sockets.length, 0);
  challenge.callback('answer');
  await tick();
  assert.equal(sockets.length, 0);
  assert.match($('#status').textContent, /今日/);
  denied = false;
  $('#entry [type=submit]').click();
  await tick();
  challenge.callback('answer');
  await tick();
  assert.equal(sockets.length, 1);
  sockets[0].onopen();
  assert.equal(sockets[0].hello.ticket, 'once');
  assert.equal(sockets[0].hello.name, 'Ada');
  assert.ok(!('hostKey' in sockets[0].hello));
  assert.equal(sockets[0].url, 'wss://cluedo.hillmanchan.com/api/rooms/new');
  assert.ok(!JSON.stringify(window.localStorage).includes('once'));
  sockets[0].onmessage({ data: JSON.stringify({ type: 'error', reason: 'capacity' }) });
  window.fetch = async () => Response.json({ siteKey: null });
  $('#entry [type=submit]').click();
  await tick();
  assert.match($('#status').textContent, /暫停公開開房/);
  assert.equal(sockets.length, 1);
});

test('cancel during widget download closes immediately and ignores a late script load', async t => {
  const { JSDOM } = createRequire(new URL('../../../portfolio/package.json', import.meta.url))('jsdom');
  const { window } = new JSDOM('<div id="status" hidden></div>', { url: origin });
  Object.assign(globalThis, { window, document: window.document, location: window.location });
  t.after(() => window.close());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  window.HTMLDialogElement.prototype.showModal = function() { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function() { this.removeAttribute('open'); };
  window.fetch = async () => Response.json({ siteKey: 'public-key' });
  const { requestTicket } = await import('../../../portfolio/public/games/cluedo/room-check.js');
  const pending = requestTicket();
  await new Promise(resolve => setImmediate(resolve));
  const script = document.querySelector('script');
  assert.ok(script);
  document.querySelector('dialog button').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(document.querySelector('dialog'), null);
  assert.equal(await pending, undefined);
  window.turnstile = { render() { assert.fail('cancelled check must not render'); } };
  script.onload();
  assert.ok(document.querySelector('#status').hidden);
});
