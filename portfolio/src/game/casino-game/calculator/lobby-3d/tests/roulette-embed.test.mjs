import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const flush = () => new Promise(resolve => setImmediate(resolve));
const read = file => readFileSync(new URL('../../roulette/' + file, import.meta.url), 'utf8');

// Load the actual classic game scripts in their HTML order. The parent
// frame and wallet are local fixtures. No auth, network, or real debit.
function child(t, embed = true) {
  const dom = new JSDOM(read('index.html'), {
    url: 'https://casino.test/roulette/index.html?stake=low' + (embed ? '&embed=3d' : ''), runScripts: 'outside-only',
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
  const ready = (balance = 5000) => {
    window.rouletteWallet = { getBalance: () => balance };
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

test('3D racetrack calls place the full combination directly and undo together', async t => {
  const { window, messages, send, ready, release } = child(t);
  ready(); release();
  await flush();
  send('layout', { compact: true });
  for (const [name, chips, type, key, amount] of [
    ['tiers', 6, 'split', '33-36', 100],
    ['orphelins', 5, 'straight', '1', 100],
    ['voisins', 9, 'corner', '25-26-28-29', 200],
  ]) {
    send('felt-bet', { betType: 'call', betValue: name, amount: 1 });
    const placed = messages.at(-1);
    assert.equal(placed.type, 'bets');
    assert.equal(placed.total, chips * 100);
    assert.equal(placed.bets[type][key], amount);
    assert.equal(window.isRacetrackModeActive(), false);
    window.handleUndo();
    assert.equal(window.getTotalWagered(), 0);
  }
});

test('neighbours wrap around zero and share the same range in both layouts', async t => {
  const { window, document, messages, send, ready, release } = child(t);
  ready(); release();
  await flush();
  send('layout', { compact: true });
  assert.deepEqual([...messages.at(-1).ranges], [2, 3, 4, 5, 6, 7]);
  assert.equal(messages.at(-1).range, 2);
  send('neighbour-range', { range: 3 });
  for (const range of [0, 8, 2.5, '2']) send('neighbour-range', { range });
  assert.equal(window.getNeighbourRange(), 3);
  send('felt-bet', { betType: 'neighbour', betValue: '0', range: 1 });
  assert.deepEqual({ ...messages.at(-1).bets.straight }, { 35: 100, 3: 100, 26: 100, 0: 100, 32: 100, 15: 100, 19: 100 });
  window.handleUndo();
  assert.equal(window.getTotalWagered(), 0);
  send('layout', { compact: false, track: true });
  assert.equal(document.querySelector('.neighbour-btn.active').dataset.neighbourRange, '3');
  document.querySelector('[data-neighbour-range="4"]').click();
  send('felt-bet', { betType: 'call', betValue: 'tiers' });
  assert.equal(window.getTotalWagered(), 0, 'the full picker blocks stale clicks');
  send('layout', { compact: true });
  assert.equal(messages.at(-1).range, 4);
  send('felt-bet', { betType: 'neighbour', betValue: '17' });
  assert.equal(window.getTotalWagered(), 900);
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
    ['call', 'toString'], ['call', 'jeuZero'], ['neighbour', 32], ['neighbour', '00'], ['neighbour', '37'],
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

test('tapping an unaffordable chip prompts the dealer without changing the selected denomination', async t => {
  const { window, document, messages, ready, release } = child(t);
  ready(200); release(); await flush();
  window.handleChipSelect(500);
  assert.equal(window.getSelectedChip(), 100);
  assert.equal(messages.at(-1).insufficient, true);
  assert.match(messages.at(-1).message, /500 chips needed.*200 available/);
  assert.ok(!document.querySelector('#chipRack [data-value="500"]').disabled);
});

test('3D bets reject the whole request and tell the dealer what remains, even if a smaller chip fits', async t => {
  const { window, document, messages, send, ready, release } = child(t);
  ready(600); release(); await flush();
  send('layout', { compact: true });
  const place = (betType, betValue) => send('felt-bet', { betType, betValue });
  window.handleChipSelect(500);
  place('straight', '17');
  place('straight', '2');
  assert.equal(window.getSelectedChip(), 500);
  assert.equal(window.getTotalWagered(), 500);
  document.getElementById('doubleBtn').click();
  window.handleChipSelect(100);
  place('call', 'voisins');
  place('neighbour', '0');
  const errors = messages.filter(m => m.type === 'bet-error');
  assert.equal(errors.length, 4);
  assert.ok(errors.every(m => m.insufficient && m.message.includes('100 available')));
  assert.deepEqual(errors.map(m => parseInt(m.message, 10)), [500, 500, 900, 500]);
  assert.equal(messages.filter(m => m.type === 'bets').length, 1);
  window.handleUndo();
  assert.equal(window.getTotalWagered(), 0, 'no partial wagers or extra undo entries');
  window.storeLastBets({ red: 1000 });
  window.updateButtonStates();
  document.getElementById('repeatBtn').click();
  assert.ok(messages.at(-1).insufficient);
  assert.match(messages.at(-1).message, /600 available/);
  assert.equal(window.getTotalWagered(), 0);
  place('straight', '17');
  window.syncBankrollFromWallet(0);
  let commits = 0;
  window.rouletteWallet.commitBet = async () => { commits++; };
  await window.handleSpinClick();
  assert.equal(commits, 0, 'a wallet refresh can invalidate an existing bet');
  assert.match(messages.at(-1).message, /100 chips needed.*0 available/);
});

test('table limits and wallet rejections are distinct, and a debit alone never triggers a bust warning', async t => {
  const { window, messages, send, ready, release } = child(t);
  ready(); release(); await flush();
  send('layout', { compact: true });
  window.handleChipSelect(500);
  send('felt-bet', { betType: 'call', betValue: 'voisins' });
  assert.match(messages.at(-1).message, /per spot/);
  assert.equal(messages.at(-1).insufficient, false);
  send('felt-bet', { betType: 'neighbour', betValue: '17' });
  assert.match(messages.at(-1).message, /Table max/);
  assert.equal(window.getTotalWagered(), 0);
  send('felt-bet', { betType: 'straight', betValue: '17' });
  window.rouletteWallet.commitBet = async () => { throw { code: 'insufficient-balance' }; };
  await window.handleSpinClick();
  assert.equal(messages.at(-1).insufficient, true);
  assert.equal(window.isSpinning(), false);
  assert.equal(window.getTotalWagered(), 500);
  window.syncBankrollFromWallet(500);
  window.generateSpinData = () => ({ result: 16 });
  window.rouletteWallet.commitBet = async () => ({ balance: 0 });
  window.rouletteWallet.hasOpenRound = () => true;
  window.rouletteWallet.settle = async () => ({ balance: 0 });
  await window.handleSpinClick();
  assert.equal(messages.at(-1).type, 'spin');
  assert.equal(messages.filter(m => m.insufficient).length, 1);
  send('reveal');
  await flush();
  const errors = messages.filter(m => m.insufficient);
  assert.equal(errors.length, 2);
  assert.match(errors.at(-1).message, /100 chips needed.*0 available/);
  assert.equal(window.getTotalWagered(), 0);
});

test('standalone roulette retains its existing smaller-chip fallback', async t => {
  const { window, messages, ready, release } = child(t, false);
  ready(600); release(); await flush();
  window.handleChipSelect(500);
  window.handleBetPlacement('straight', '17');
  window.handleBetPlacement('straight', '2');
  assert.equal(window.getTotalWagered(), 600);
  assert.equal(window.getSelectedChip(), 100);
  assert.equal(messages.length, 0);
});
