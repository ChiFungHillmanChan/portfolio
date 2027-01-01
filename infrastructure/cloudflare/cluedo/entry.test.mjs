import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const { JSDOM } = createRequire(new URL('../../../portfolio/package.json', import.meta.url))('jsdom');
const html = readFileSync(new URL('../../../portfolio/public/games/cluedo/index.html', import.meta.url), 'utf8');

test('production invitations only join, then explicit board selection enables a shared host and guest ticket', async t => {
  // An empty in-memory DOM at the public origin exercises the password form.
  // No scripts, resources or connections are loaded from the network.
  const { window } = new JSDOM(html, { url: 'https://cluedo.hillmanchan.com/?room=GARDEN' });
  t.after(() => window.close());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [];
  class TestSocket {
    constructor(url) { this.url = url; calls.push(this); }
    send(data) { this.request = JSON.parse(data); }
    close() {}
    reject(reason) {
      this.onmessage({ data: JSON.stringify({ type: 'error', error: reason, reason }) });
    }
  }
  Object.assign(globalThis, {
    window, location: window.location, history: window.history, document: window.document,
    WebSocket: TestSocket, addEventListener: window.addEventListener.bind(window),
    matchMedia: () => ({ matches: false }), scrollTo() {}
  });
  window.HTMLDialogElement.prototype.close = function() { this.removeAttribute('open'); };
  window.localStorage.setItem('midnight:music', 'false');
  window.localStorage.setItem('midnight:lang', '"zh-HK"');
  await import('../../../portfolio/public/games/cluedo/app.js');
  const $ = selector => document.querySelector(selector);
  const enter = (id, value) => {
    $(id).value = value;
    $(id).dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  const guestOnly = () => {
    assert.equal(document.documentElement.dataset.scene, undefined);
    assert.ok($('#entry[data-mode=join] #code'));
    assert.match($('#header [data-action=boards]').textContent, /選擇棋盤/);
    assert.match($('#entry h2').textContent, /加入房間/);
    assert.equal($('#entry .tabs, [data-action=create], .host-details, #host-key'), null);
    assert.match($('#entry [type=submit]').textContent, /加入房間/);
  };
  guestOnly();
  assert.equal($('#code').value, 'GARDEN');
  enter('#name', 'Guest');
  $('#entry [type=submit]').click();
  assert.equal(calls.length, 1);
  const invitation = calls.shift();
  invitation.onopen();
  assert.equal(invitation.url, 'wss://cluedo.hillmanchan.com/api/rooms/GARDEN');
  assert.deepEqual(invitation.request, { type: 'join', name: 'Guest' });
  invitation.reject('missing');
  guestOnly();
  assert.equal($('#code').value, 'GARDEN');
  $('#header [data-action=boards]').click();
  assert.equal(location.search, '');
  assert.ok($('.board-box[data-id=studio]').disabled);
  const joinRoom = $('.picker-links [data-action=join]');
  assert.equal(joinRoom.textContent.trim(), '加入房間');
  joinRoom.click();
  guestOnly();
  assert.equal($('#code').value, '');
  $('#header [data-action=boards]').click();
  $('.board-box[data-id=manor]').click();
  assert.match($('#header [data-action=boards]').textContent, /選擇棋盤/);
  $('.modes [data-action=friends]').click();
  assert.ok($('#header [data-action=modes]'));
  assert.equal($('[data-action=boards]'), null);
  const form = $('#entry');
  const who = $('#name');
  const submit = $('#entry [type=submit]');
  const create = $('#entry [data-action=create]');
  const join = $('#entry [data-action=join]');
  const draft = 'A <friend>';
  const sample = 'example-only';
  assert.ok(form);
  enter('#code', 'GARDEN');
  assert.equal($('#host-key'), null);
  enter('#name', draft);
  create.focus();
  create.click();
  assert.equal(document.activeElement, create);
  assert.equal($('#code'), null);
  $('#entry [data-action=host-access]').click();
  assert.equal($('#host-key').type, 'password');
  assert.equal(form.checkValidity(), false);
  enter('#host-key', sample);
  assert.equal(form.checkValidity(), true);
  $('.room-count input[value="5"]').click();
  create.click();
  assert.equal($('#host-key').value, sample, 'reselecting the active tab preserves a typed key');
  join.click();
  assert.equal($('#host-key'), null);
  assert.equal($('#code').value, 'GARDEN');
  enter('#code', 'la-kE3');
  assert.equal($('#code').value, 'LAKE');
  assert.equal(form.checkValidity(), false);
  create.click();
  assert.equal($('#host-key').value, '');
  assert.equal($('.room-count input:checked').value, '5');
  join.click();
  assert.equal($('#code').value, 'LAKE');
  enter('#code', 'garden');
  assert.equal(form.checkValidity(), true);
  assert.equal($('#entry'), form);
  assert.equal($('#name'), who);
  assert.equal(who.value, draft);
  assert.equal($('#entry [type=submit]'), submit);
  assert.ok(submit.textContent.includes('加入房間'));
  assert.equal(calls.length, 0);
  submit.click();
  assert.equal(calls.length, 1);
  calls[0].onopen();
  assert.equal(calls[0].url, 'wss://cluedo.hillmanchan.com/api/rooms/GARDEN');
  assert.deepEqual(calls[0].request, { type: 'join', name: draft });
  calls[0].reject('missing');
  assert.equal($('#name').value, draft);
  assert.equal($('#code').value, 'GARDEN');
  $('#entry [data-action=create]').click();
  enter('#host-key', sample);
  $('#entry [type=submit]').click();
  assert.equal(calls.length, 2);
  calls[1].onopen();
  assert.equal(calls[1].url, 'wss://cluedo.hillmanchan.com/api/rooms/new');
  const request = calls[1].request;
  assert.equal(request.type, 'create');
  assert.equal(request.scene, 'manor');
  assert.equal(request.size, 5);
  assert.equal(request.hostKey, sample);
  assert.equal(request.name, draft);
  assert.ok(!('code' in request));
  calls[1].reject('hostKey');
  assert.equal($('#host-key').value, '');
  assert.ok(!location.href.includes(sample));
  assert.ok(!document.body.textContent.includes(sample));
  assert.ok(!JSON.stringify(window.localStorage).includes(sample));
  assert.ok(!JSON.stringify(window.sessionStorage).includes(sample));
});
