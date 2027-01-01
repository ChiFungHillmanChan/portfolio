import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { finalAccuser, newMiss, playAccusation } from '../../../portfolio/public/games/cluedo/accusation.js';
import { act, addPlayer, createRoom, verdict, view } from './game.mjs';
import { routes } from '../../../portfolio/public/games/cluedo/map.js';

const { JSDOM } = createRequire(new URL('../../../portfolio/package.json', import.meta.url))('jsdom');
const $ = selector => document.querySelector(selector);
const actor = { id: 9, character: 4, name: '<Iris> & Rosa' };

function stage(t, reduced = false, vendor = 'Google Inc.') {
  const { window } = new JSDOM('<dialog id="accusation-film"></dialog>');
  Object.assign(globalThis, { window, document: window.document, matchMedia: () => ({ matches: reduced }) });
  Object.defineProperty(window.navigator, 'vendor', { value: vendor });
  const dialog = $('#accusation-film');
  dialog.showModal = () => dialog.setAttribute('open', '');
  dialog.close = () => dialog.removeAttribute('open');
  const media = window.HTMLMediaElement.prototype;
  media.play = t.mock.fn(async () => {});
  media.pause = media.load = () => {};
  t.mock.timers.enable({ apis: ['setTimeout'] });
  return { dialog, media };
}

test('all viewers identify one miss, first survivor and correct accuser from real game messages', () => {
  const room = createRoom('DEMOAA', 4);
  const seats = ['Iris', 'Eve', 'Noah', 'River'].map(name => addPlayer(room, name));
  const online = new Set(seats.map(p => p.id));
  act(room, seats[0], { type:'start' }, online);
  const viewers = () => seats.map(p => view(room, p, online));
  const accuse = correct => {
    const p = room.players.find(player => player.id === room.turn);
    const move = action => act(room, p, action, online);
    move({ type:'roll' });
    const blocked = room.players.filter(other => other !== p).map(x => x.pos);
    const to = [...routes(p.pos, room.die, blocked).keys()].find(pos => pos >= 9);
    move({ type:'move', to });
    const before = viewers();
    const cards = [...room.solution];
    if (!correct) cards[0] = (cards[0]+1)%6;
    move({ type:'solve', cards });
    return { before, actor: p.id };
  };
  for (const correct of [false, false, false]) {
    const { before, actor } = accuse(correct);
    for (const [i, next] of viewers().entries()) {
      if (room.phase === 'finished') {
        const result = verdict(room, seats[i]);
        assert.equal(result.reason, 'last');
        assert.notEqual(actor, room.winner);
        assert.equal(finalAccuser(before[i], result).id, actor);
      } else {
        assert.equal(newMiss(before[i], next).id, actor);
        assert.equal(newMiss(next, structuredClone(next)), undefined);
        assert.equal(newMiss(null, next), undefined);
        assert.equal(newMiss({ ...before[i], gameId: 'previous' }, next), undefined);
      }
    }
  }
  const survivor = room.players.find(p => p.id === room.winner);
  const state = viewers()[0];
  assert.equal(finalAccuser(state, { winner: survivor.name, reason: 'solved' }).id, survivor.id);
});

test('the actor and character appear first, the stamp follows the movie and the result fires once', t => {
  const { dialog } = stage(t);
  const done = t.mock.fn();
  const film = playAccusation(actor, 4, true, done);
  const media = $('video');
  assert.equal($('.accuser h3').textContent, actor.name);
  assert.equal($('.charge-role').textContent, 'Adèle');
  assert.equal($('iris'), null);
  assert.ok($('.accuser .art-people'));
  assert.ok(media.muted && media.hasAttribute('playsinline'));
  assert.equal(media.getAttribute('src'), './accusation.mp4');
  assert.equal($('.case-stamp').textContent, '');
  assert.equal($('.clue,.unseal'), null);
  media.onplaying();
  t.mock.timers.tick(2100);
  assert.equal(done.mock.callCount(), 0);
  assert.equal($('.case-stamp').textContent, '');
  media.onended();
  assert.match($('.case-stamp.solved').textContent, /Case solved/);
  t.mock.timers.tick(819);
  assert.equal(done.mock.callCount(), 0);
  t.mock.timers.tick(1);
  assert.equal(done.mock.callCount(), 1);
  assert.equal(done.mock.calls[0].arguments[0], true);
  assert.ok(!dialog.hasAttribute('open'));
  assert.equal(dialog.childElementCount, 0);
  assert.ok(!media.hasAttribute('src'));
  film.cancel();
  t.mock.timers.tick(10000);
  assert.equal(done.mock.callCount(), 1);
});

test('an interrupted film cannot dismiss the next one, and a player can skip immediately', t => {
  stage(t);
  const old = t.mock.fn(), next = t.mock.fn();
  const miss = playAccusation(actor, 5, false, old);
  const late = $('video').onended;
  miss.cancel();
  playAccusation(actor, 5, true, next);
  late();
  assert.equal($('.case-stamp').textContent, '');
  $('.skip-accusation').click();
  t.mock.timers.tick(9000);
  assert.equal(old.mock.callCount(), 0);
  assert.equal(next.mock.callCount(), 1);
  assert.equal(next.mock.calls[0].arguments[0], false);
});

test('reduced motion skips the transfer but still identifies a wrong accuser in Cantonese', t => {
  const { media } = stage(t, true);
  document.documentElement.lang = 'zh-HK';
  const done = t.mock.fn();
  playAccusation(actor, actor.id, false, done);
  assert.equal(media.play.mock.callCount(), 0);
  assert.equal($('video').hasAttribute('src'), false);
  assert.equal($('.accuser h3').textContent, '你');
  assert.equal($('.charge-role').textContent, '雅黛兒');
  assert.match($('.missed').textContent, /指控錯誤/);
  t.mock.timers.tick(1300);
  assert.equal(done.mock.callCount(), 1);
});

test('autoplay denial and a stalled decoder still return to the next detective', async t => {
  const { media } = stage(t);
  media.play = () => Promise.reject(new Error('Low Power Mode'));
  const done = t.mock.fn();
  playAccusation(actor, 2, false, done);
  await setImmediate();
  t.mock.timers.tick(900);
  assert.ok($('.case-stamp.missed'));
  t.mock.timers.tick(1300);
  assert.equal(done.mock.callCount(), 1);
  media.play = () => new Promise(() => {});
  playAccusation(actor, 2, false, done);
  t.mock.timers.tick(3200);
  assert.ok($('.case-stamp.missed'));
  t.mock.timers.tick(1300);
  assert.equal(done.mock.callCount(), 2);
});

test('iPad can play a response without range headers and a cancelled download never takes over', async t => {
  const { media } = stage(t, false, 'Apple Computer, Inc.');
  const revoke = t.mock.method(URL, 'revokeObjectURL');
  const download = t.mock.method(globalThis, 'fetch', async () => ({
    ok: true, blob: async () => new Blob(['film'], { type: 'video/mp4' })
  }));
  const done = t.mock.fn();
  const first = playAccusation(actor, 4, true, done);
  first.cancel();
  await setImmediate();
  assert.equal(media.play.mock.callCount(), 0);
  assert.equal(download.mock.calls[0].arguments[1].signal.aborted, true);
  playAccusation(actor, 4, true, done);
  await setImmediate();
  const movie = $('video');
  assert.ok(movie.src.startsWith('blob:'));
  assert.equal(download.mock.calls[1].arguments[0], './accusation.mp4');
  assert.equal(media.play.mock.callCount(), 1);
  movie.onplaying();
  movie.onended();
  t.mock.timers.tick(820);
  assert.equal(done.mock.callCount(), 1);
  assert.equal(revoke.mock.callCount(), 1);
  assert.equal(movie.hasAttribute('src'), false);
});
