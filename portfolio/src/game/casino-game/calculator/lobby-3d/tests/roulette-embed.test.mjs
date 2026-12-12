import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const flush = () => new Promise(resolve => setImmediate(resolve));
const read = file => readFileSync(new URL('../../roulette/' + file, import.meta.url), 'utf8');

// Load the actual classic game scripts in their HTML order. The parent
// frame and wallet are local fixtures. No auth, network, or real debit.
function child(t) {
  const dom = new JSDOM(read('index.html'), {
    url: 'https://casino.test/roulette/index.html?stake=low&embed=3d', runScripts: 'outside-only',
  });
  const { window } = dom, { document } = window;
  t.after(() => window.close());
  const messages = [];
  const parent = { postMessage: (data, origin) => messages.push({ ...data, origin }) };
  Object.defineProperty(window, 'parent', { value: parent });
  window.console.log = () => {};
  window.rouletteTable = { min: 100, perSpotMax: 500, maxTotalBet: 1000 };
  window.rouletteWallet = null;
  let release;
  const stats = new Promise(resolve => { release = resolve; });
  window.fetch = async path => {
    if (path === 'html/stats-panel.html') await stats;
    return { text: () => read(path) };
  };
  const ctx = dom.getInternalVMContext();
  for (const tag of document.scripts) {
    if (tag.type === 'module') continue;
    const src = tag.getAttribute('src');
    vm.runInContext(src ? read(src) : tag.textContent, ctx, { filename: src || 'index.html' });
  }
  const ready = () => {
    window.rouletteWallet = { getBalance: () => 5000 };
    document.dispatchEvent(new window.CustomEvent('wallet:ready'));
  };
  const send = (type, data = {}, overrides = {}) => {
    window.dispatchEvent(new window.MessageEvent('message', {
      source: parent, origin: window.location.origin,
      data: { source: 'cg-lobby', type, ...data }, ...overrides,
    }));
  };
  return { window, document, messages, send, ready, release, ctx };
}

test('a fast wallet waits for both panels and an actionable betting grid before signalling ready', async t => {
  const { window, document, messages, ready, release } = child(t);
  ready();
  await flush();
  assert.ok(document.querySelector('#bettingTable'), 'game panel arrived first');
  assert.equal(document.querySelector('#statsPanel'), null);
  assert.deepEqual(messages.map(m => m.type), ['hello']);
  assert.equal(document.querySelector('#bettingTable [data-bet-type]'), null);
  release();
  await flush();
  assert.deepEqual(messages.map(m => m.type), ['hello', 'ready']);
  assert.equal(messages[1].origin, window.location.origin);
  assert.equal(messages[1].source, 'cg-roulette');
  assert.equal(document.querySelectorAll('#bettingTable [data-bet-type]').length, 157);
  assert.equal(document.querySelector('#chipRack .selected').dataset.value, '100');
  assert.equal(window.getCurrentBankroll(), 5000);
});

test('a signed out wallet cannot start a pending game, then a later wallet can open it', async t => {
  const { window, ready, release, messages } = child(t);
  ready();
  window.rouletteWallet = null;
  release();
  await flush();
  assert.deepEqual(messages.map(m => m.type), ['hello']);
  ready();
  assert.deepEqual(messages.map(m => m.type), ['hello', 'ready']);
});

test('opening the racetrack does not commit chips or toggle the picker off on a second visit', async t => {
  const { window, document, send, ready, release } = child(t);
  release();
  await flush();
  ready();
  for (let i = 0; i < 2; i++) {
    send('layout', { compact: true });
    send('layout', { compact: false, track: true });
    assert.equal(window.isRacetrackModeActive(), true);
    assert.equal(document.querySelectorAll('[data-racetrack-number]').length, 37);
    assert.equal(window.getTotalWagered(), 0);
  }
});

test('only the same-origin lobby can switch layouts and place bets on rendered European cells', async t => {
  const { window, document, messages, send, ready, release } = child(t);
  release();
  await flush();
  const layout = () => document.documentElement.classList.contains('felt-mode');
  const compact = { compact: true };
  const straight = { betType: 'straight', betValue: '17', amount: 900 };
  const rejected = [{ source: {} }, { origin: 'https://other.test' }];
  send('layout', compact);
  assert.equal(layout(), false, 'wallet gate still active');
  ready();
  for (const source of rejected) send('layout', compact, source);
  send('layout', { ...compact, source: 'cg-roulette' });
  assert.equal(layout(), false);
  send('felt-bet', straight);
  assert.equal(window.getTotalWagered(), 0, '3D clicks are ignored in full layout');
  send('layout', compact);
  assert.equal(layout(), true);
  for (const source of rejected) send('felt-bet', straight, source);
  send('felt-bet', { ...straight, source: 'other' });
  for (const [betType, betValue] of [
    ['straight', '00'], ['straight', '37'], ['straight', 17], ['split', '17-36'],
    ['corner', '1-2-3-4'], ['unknown', '17'], ['column', '4'],
  ]) send('felt-bet', { betType, betValue });
  assert.equal(window.getTotalWagered(), 0);
  send('felt-bet', straight);
  send('felt-bet', { betType: 'trio', betValue: '0-2-3' });
  send('felt-bet', { betType: 'red', betValue: 'red' });
  assert.equal(window.getTotalWagered(), 300, 'the selected chip controls value, not the incoming message');
  const placed = messages.filter(m => m.type === 'bets');
  assert.deepEqual(placed.map(m => m.total), [100, 200, 300]);
  assert.equal(placed[2].bets.straight['17'], 100);
  assert.equal(placed[2].bets.trio['0-2-3'], 100);
  assert.equal(placed[2].bets.red, 100);
  send('layout', { compact: false });
  send('felt-bet', straight);
  assert.equal(layout(), false);
  assert.equal(window.getTotalWagered(), 300, 'changing layout preserves existing bets');
});

test('commit, refresh, non-betting phase and sign-out each block new felt bets', async t => {
  const { window, ctx, send, ready, release } = child(t);
  ready(); release();
  await flush();
  send('layout', { compact: true });
  const place = () => send('felt-bet', { betType: 'straight', betValue: '0' });
  vm.runInContext('betCommitInFlight = true', ctx);
  place();
  vm.runInContext('betCommitInFlight = false', ctx);
  window.rouletteWalletRefreshing = true;
  place();
  window.rouletteWalletRefreshing = false;
  vm.runInContext('setGamePhase(GAME_PHASES.SETUP)', ctx);
  place();
  vm.runInContext('setGamePhase(GAME_PHASES.BETTING)', ctx);
  assert.equal(window.getTotalWagered(), 0);
  place();
  assert.equal(window.getTotalWagered(), 100);
  window.rouletteWallet = null;
  place();
  assert.equal(window.getTotalWagered(), 100);
});
