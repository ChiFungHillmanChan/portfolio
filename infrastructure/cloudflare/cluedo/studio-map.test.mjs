import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { act, addPlayer, createRoom, view } from './game.mjs';
import { gameClick, gameView, placeMoveControl } from '../../../portfolio/public/games/cluedo/game.js';
import { mapFor, routes, STARTS, PASSAGE } from '../../../portfolio/public/games/cluedo/map.js';

const { JSDOM } = createRequire(new URL('../../../portfolio/package.json', import.meta.url))('jsdom');
const studio = mapFor('studio');

test('the studio follows two hillside lanes past nine staggered sets without crossing room targets', () => {
  assert.equal(mapFor().routes, routes);
  assert.equal(mapFor('manor').STARTS, STARTS);
  assert.notDeepEqual(studio.STARTS, STARTS);
  assert.equal(studio.BOUNDS.length, 9);
  for (const [room, [x, y, right, bottom]] of studio.BOUNDS.entries()) {
    const [px, py] = studio.coordinates(room);
    assert.ok(px * 1072 > x && px * 1072 < right && py * 1080 > y && py * 1080 < bottom);
    assert.ok(right > x && bottom > y);
    if (room === 4) assert.ok(x < 536 && right > 536 && y < 432 && bottom > 432);
    for (const pos of studio.TILES) {
      const [tx, ty] = studio.coordinates(pos);
      assert.ok(tx * 1072 < x || tx * 1072 > right || ty * 1080 < y || ty * 1080 > bottom);
    }
  }
  assert.equal(studio.DOORS[4].length, 4);
  assert.equal(new Set(studio.BOUNDS.map(rect => rect[1])).size, 9);
  assert.equal(new Set(studio.TILES.map(studio.lane)).size, 5);
  for (const id of studio.TILES) {
    const [x, y] = studio.coordinates(id);
    for (const next of studio.routes(id, 1).keys()) {
      if (next < 9) continue;
      const [tx, ty] = studio.coordinates(next);
      const length = Math.hypot(tx-x, ty-y);
      assert.ok(length > .04 && length < .08, `uneven step ${id} to ${next}`);
    }
  }
});

test('all six starts can access every set, avoid blocked streets and use only the two diagonal shortcuts', () => {
  assert.equal(new Set(studio.STARTS).size, 6);
  for (const start of studio.STARTS) {
    assert.ok(studio.TILES.includes(start));
    const paths = studio.routes(start, Infinity, studio.STARTS);
    for (const room of studio.ROOMS.keys()) {
      const path = paths.get(room);
      assert.equal(path.at(-1), room);
      assert.ok(studio.ENTRANCES.has(path.at(-2)));
      let previous = start;
      for (const tile of path.slice(0, -1)) {
        assert.ok(!studio.STARTS.includes(tile));
        assert.ok(studio.routes(previous, 1).has(tile));
        assert.ok(studio.routes(tile, 1).has(previous));
        previous = tile;
      }
    }
  }
  for (const [room, shortcut] of PASSAGE.entries()) {
    const exits = [...studio.routes(room, 1).keys()];
    assert.deepEqual(exits.filter(id => id < 9), shortcut == null ? [] : [shortcut]);
    assert.deepEqual([...studio.routes(room, 1, [...studio.ENTRANCES]).keys()], exits.filter(id => id < 9));
  }
});

test('studio artwork and controls line up and the lobby accepts a move and suggestion', () => {
  const { window } = new JSDOM('<html lang="zh-HK" data-scene="studio"><main></main></html>', { url: 'http://localhost' });
  Object.assign(globalThis, { window, document: window.document, matchMedia: () => ({ matches: true }) });
  const room = createRoom('ABCDEF', 3, undefined, 'studio');
  const players = [0, 1, 2].map(i => addPlayer(room, 'Player ' + i));
  const online = new Set(players.map(p => p.id));
  const actAsHost = action => act(room, players[0], action, online);
  actAsHost({ type: 'start' });
  room.turn = room.first = 0;
  players[0].pos = [...studio.routes(4, 1).keys()][0];
  actAsHost({ type: 'roll' });
  const $ = selector => document.querySelector(selector);
  const state = () => view(room, players[0], online);
  const draw = () => { $('main').innerHTML = gameView(state()); };
  const tap = selector => {
    const button = $(selector);
    assert.ok(button && !button.disabled, selector);
    gameClick(state(), button.dataset, actAsHost, draw);
  };
  draw();
  assert.equal($('.vault, img.estate'), null);
  assert.equal($('.panel .face small').textContent, '= ' + room.die);
  assert.ok($('.studio-estate'));
  assert.equal($('.studio-estate .alleys,.studio-estate img'), null);
  assert.equal(document.querySelectorAll('.portal').length, 4);
  assert.equal(document.querySelectorAll('.studio-set').length, 9);
  for (const i of studio.ROOMS.keys()) {
    const target = $('.studio-set[data-id="' + i + '"]');
    const [x, y] = studio.BOUNDS[i];
    assert.ok(Math.abs(parseFloat(target.style.left) - x / 10.72) < .01);
    assert.ok(Math.abs(parseFloat(target.style.top) - y / 10.8) < .01);
  }
  assert.match($('.room-label[data-id="4"]').textContent, /電影廠大堂/);
  assert.match($('.portal[data-id="8"]').getAttribute('aria-label'), /走火梯/);
  assert.match($('.portal[data-id="6"]').getAttribute('aria-label'), /貨運升降機/);
  tap('.room-label[data-id="4"]');
  placeMoveControl();
  tap('.board-frame [data-action="move"]');
  assert.equal(players[0].pos, 4);
  assert.equal(room.phase, 'suggest');
  draw();
  assert.ok($('.studio-backdrop .art-locations'));
  assert.ok($('#table[data-interior]'));
  tap('.view-board');
  assert.equal($('#table[data-interior]'), null);
  tap('.view-scene');
  assert.ok($('#table[data-interior]'));
  tap('[data-action="choose"][data-id="4"]');
  tap('[data-action="choose"][data-id="10"]');
  assert.match($('.draft').textContent, /收租婆.*尚方寶劍.*電影廠大堂/s);
  tap('[data-action="ask"]');
  assert.deepEqual((room.pending || room.log.at(-1)).cards, [4, 10, 16]);
  window.close();
});

test('each studio doorway opens its own illustration and the same room card survives a suggestion', t => {
  const { window } = new JSDOM('<html lang="zh-HK" data-scene="studio"><main></main></html>', { url: 'http://localhost' });
  t.after(() => window.close());
  Object.assign(globalThis, { window, document: window.document, matchMedia: () => ({ matches: true }) });
  const $ = selector => document.querySelector(selector);
  const locations = new Set();
  for (const [to, doors] of studio.DOORS.entries()) {
    const room = createRoom('ABCDEF', 3, undefined, 'studio');
    const [host] = [0, 1, 2].map(i => addPlayer(room, 'Player ' + i));
    const online = new Set([0, 1, 2]);
    const send = action => act(room, host, action, online);
    const draw = () => { $('main').innerHTML = gameView(view(room, host, online)); };
    const tap = selector => gameClick(view(room, host, online), $(selector).dataset, send, draw);
    send({ type: 'start' });
    room.turn = room.first = host.id;
    host.pos = doors[0];
    send({ type: 'roll' });
    send({ type: 'move', to });
    draw();
    assert.equal(host.pos, to);
    const image = $('.inquiry .studio-backdrop .art-locations');
    assert.ok(image);
    locations.add(image.style.backgroundPosition);
    tap('.draft [data-id="4"]');
    tap('.draft [data-id="10"]');
    assert.ok($('.draft .evidence-' + (12 + to) + ' .art-locations').isEqualNode(image));
    tap('.draft [data-action="ask"]');
    draw();
    assert.ok($('.reconstruction .art-locations').isEqualNode(image));
    assert.ok($('.inquiry .studio-backdrop .art-locations').isEqualNode(image));
  }
  assert.equal(locations.size, 9);
});
