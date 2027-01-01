import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { boardAvailable, playableHere } from '../../../portfolio/public/games/cluedo/availability.js';
import { boardPicker } from '../../../portfolio/public/games/cluedo/scenes.js';
import { singlePlayer } from '../../../portfolio/public/games/cluedo/solo.js';
import { act, addPlayer, createRoom } from './game.mjs';

const { JSDOM } = createRequire(new URL('../../../portfolio/package.json', import.meta.url))('jsdom');
const html = readFileSync(new URL('../../../portfolio/public/games/cluedo/index.html', import.meta.url), 'utf8');

test('the studio is local only, including the portfolio copy and direct links', () => {
  assert.ok(boardAvailable());
  assert.ok(boardAvailable('manor'));
  assert.equal(boardAvailable('studio'), false);
  assert.equal(boardAvailable('studio', '1'), false);
  assert.equal(boardAvailable('unknown', true), false);
  for (const [host, enabled] of [['127.0.0.1', true], ['localhost', true], ['[::1]', true],
    ['cluedo.hillmanchan.com', false], ['hillmanchan.com', false], ['localhost.example', false]]) {
    const { window } = new JSDOM(html, { url: 'https://' + host + '/?studio=1&preview=1#studio' });
    Object.assign(globalThis, { window, location: window.location, document: window.document });
    assert.equal(playableHere('studio'), enabled, host);
    for (const [lang, text] of [['en', 'Coming soon'], ['zh-HK', '即將推出']]) {
      document.documentElement.lang = lang;
      document.querySelector('#app').innerHTML = boardPicker('');
      const studio = document.querySelector('.board-box[data-id=studio]');
      assert.equal(studio.disabled, !enabled);
      assert.equal(studio.hasAttribute('data-action'), enabled);
      assert.equal(studio.querySelector('.coming-soon')?.textContent, enabled ? undefined : text);
      assert.equal(document.querySelector('.board-box[data-id=manor]').disabled, false);
    }
    window.close();
  }
});

test('the live app cannot open the studio from a saved deal or a stale selection, but the manor still works', async t => {
  const { window } = new JSDOM(html, { url: 'https://cluedo.hillmanchan.com/?solo&scene=studio&preview=1' });
  t.after(() => window.close());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  Object.assign(globalThis, {
    window, location: window.location, history: window.history, document: window.document,
    addEventListener: window.addEventListener.bind(window), matchMedia: () => ({ matches: false }), scrollTo() {}
  });
  window.HTMLDialogElement.prototype.close = function() { this.removeAttribute('open'); };
  window.HTMLDialogElement.prototype.showModal = function() { this.setAttribute('open', ''); };
  window.localStorage.setItem('midnight:music', 'false');
  window.localStorage.setItem('midnight:effects', 'false');
  const game = createRoom('', 3, undefined, 'studio');
  const host = addPlayer(game, 'You');
  for (const type of ['bot', 'bot', 'start']) act(game, host, { type }, new Set([0]));
  const saved = JSON.stringify(game);
  window.sessionStorage.setItem('midnight:solo', saved);
  const solo = singlePlayer(() => assert.fail('no private studio state should be published'));
  assert.equal(solo.resume(), false);
  solo.start(3, undefined, 'studio');
  assert.equal(window.sessionStorage.getItem('midnight:solo'), saved);
  await import('../../../portfolio/public/games/cluedo/app.js');
  const $ = query => document.querySelector(query);
  const cover = $('.board-box[data-id=studio]');
  assert.ok(cover.disabled);
  cover.click();
  assert.equal($('#table'), null);
  assert.equal($('.modes'), null);
  cover.disabled = false;
  cover.dataset.action = 'choose-board';
  cover.click();
  assert.equal($('.modes'), null);
  assert.equal(document.documentElement.dataset.scene, undefined);
  $('.board-box[data-id=manor]').click();
  assert.equal(document.documentElement.dataset.scene, 'manor');
  assert.ok($('.modes [data-action=solo]'));
});
