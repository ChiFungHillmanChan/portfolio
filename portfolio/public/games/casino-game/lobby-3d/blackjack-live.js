// 3D card-table session and blackjack procedure. Baccarat uses the same
// stake controls, wallet, dealer, and settlement lifecycle.
//
// Native 3D round (unlike roulette-live's iframe mirror): this module owns the
// betting board (DOM), the round state machine and the wallet round, and uses
// the engine (globalThis.CASINO) for cards, chips and camera. European deal:
// player, dealer up-card, player — no hole card; dealer draws after actions.
import {
  makeShoe, cutRemaining, handValue, isBlackjack, naturalAction, canSplit, validateSeats,
  settleMain, perfectPairReturn, twentyOnePlus3Return, validateBets, chipRack, defaultChip,
} from './blackjack-rules.js';
import { getTable } from '../js/wallet/table-config.js';
import { bindFelt } from './felt-input.js';
import { baccaratSession, baccaratSpots, validateBaccarat, baccaratHit } from './baccarat-live.js';

// European shoe procedure: occupied seats in dealer order, up-card, then
// the second pass through the same seats. Dealer completes only after play.
export function planInitialDeal(occupiedSeats) {
  // Seat 5 is on +X (the dealer's left); indices decrease clockwise.
  const seats = [...occupiedSeats].sort((a, b) => b - a);
  return [
    ...seats.map((seat) => ({ seat, card: 0, faceDown: false })),
    { seat: null, card: 0, faceDown: false },
    ...seats.map((seat) => ({ seat, card: 1, faceDown: false })),
  ];
}

// ---------- pure layout planners (node-tested) ----------
// Player cards stack TOWARD the dealer (radius shrinks per card) with the
// newest physically on top; split hands sit at ±splitDx along the tangent.
export function planPlayerCard(seat, { hand = 0, hands = 1, card = 0, count = card + 1, sideways = false } = {}) {
  const tangent = hands === 1 ? 0 : (hand === 0 ? seat.splitDx : -seat.splitDx);
  // Compress a long fan evenly before it reaches the dealer's equipment
  // or another player's split. Keep the newest card fully exposed.
  const depth = hands === 1 ? seat.fanDepth : seat.splitFanDepth;
  const step = Math.min(seat.stackDr, (depth ?? Infinity) / Math.max(1, count - 1));
  const radius = seat.cardsR - card * step;
  const a = seat.angle;
  const x = Math.cos(a) * radius - Math.sin(a) * tangent;
  const z = Math.sin(a) * radius + Math.cos(a) * tangent;
  const spin = Math.PI / 2 - a + (sideways ? Math.PI / 2 : 0);
  return { pos: [x, seat.feltY + 0.003 + card * 0.0015, z], spin };
}

// The two painted boxes, then a horizontal fan. Tighten unusually long
// dealer rows before they reach the shoe.
export function planDealerCard(L, i) {
  const s = L.dealerSlots;
  const extra = i - s.length + 1;
  const dx = Math.min(extra, 2) * L.fanDx + Math.max(0, extra - 2) * L.fanDx * 0.24;
  const base = i < s.length
    ? s[i]
    : [s[s.length - 1][0] + dx, s[1][1], s[1][2]];
  return { pos: [base[0], base[1] + i * 0.0012, base[2]], spin: 0 };
}

// Round banner headline (node-tested). BUST only when EVERY hand busted — a
// split with one busted hand can still be a net win or push, and the title
// must agree with the money the settle pays.
export function settleTitle(hands, rets, dealerCards) {
  const stakeSum = hands.reduce((a, h) => a + h.stake, 0);
  const retSum = rets.reduce((a, b) => a + b, 0);
  if (hands.length === 1 && hands[0].evenMoney) return 'EVEN MONEY';
  if (hands.length === 1 && isBlackjack(hands[0].cards) && !hands[0].isSplit && retSum > stakeSum) return 'BLACKJACK!';
  if (hands.every((h) => handValue(h.cards).total > 21)) return 'BUST';
  if (retSum > stakeSum) return 'YOU WIN';
  if (retSum === stakeSum && retSum > 0) return 'PUSH';
  return `DEALER ${handValue(dealerCards).total > 21 ? 'BUSTS' : 'WINS'}`;
}

export function blackjackHit(bj, seatIdx, x, z) {
  return ['main', 'perfectPair', 'twentyOnePlus3'].find(key => {
    const [sx, , sz] = bj.spotLocal(seatIdx, key);
    return Math.hypot(x - sx, z - sz) <= (key === 'main' ? bj.seat.mainRadius : bj.seat.sideRadius);
  }) || null;
}

// Gold inlays indicate which seat the betting controls currently target.
// They follow the same local coordinates as the ink and the pointer hits.
function markSeat(table, layout, seat) {
  const guide = new THREE.Group();
  const gold = new THREE.MeshBasicMaterial({ color: '#ffdb84' });
  function addInlay(geometry, x, z) {
    const line = new THREE.Mesh(geometry, gold);
    line.rotation.x = -Math.PI / 2;
    line.position.set(x, layout.feltY + 0.0015, z);
    guide.add(line);
    return line;
  }
  const bj = table.userData.bj;
  if (bj) {
    for (const id of ['main', 'perfectPair', 'twentyOnePlus3']) {
      const [x, , z] = bj.spotLocal(seat, id);
      const radius = id === 'main' ? bj.seat.mainRadius : bj.seat.sideRadius;
      addInlay(new THREE.RingGeometry(radius - 0.002, radius + 0.0035, 56), x, z);
    }
  } else {
    const half = layout.betHalfAngle * Math.PI / 180;
    const angle = layout.seatAngles[seat] * Math.PI / 180;
    for (const r of Object.values(layout.betBands).flat()) {
      const line = addInlay(new THREE.RingGeometry(r - 0.0028, r + 0.0028, 40, 1, -angle - half, 2 * half), 0, 0);
      line.scale.set(layout.feltRx, layout.feltRz, 1);
    }
    for (const a of [angle - half, angle + half]) {
      const x = layout.feltRx * Math.cos(a), z = layout.feltRz * Math.sin(a);
      const start = layout.betBands.tie[0], end = layout.betBands.player[1];
      const mid = (start + end) / 2;
      const line = addInlay(new THREE.PlaneGeometry(Math.hypot(x, z) * (end - start), 0.006), mid * x, mid * z);
      line.rotation.z = -Math.atan2(z, x);
    }
  }
  table.add(guide);
  return {
    select(i) { if (bj) guide.rotation.y = bj.seatAngle(seat) - bj.seatAngle(i); },
    show(on) { guide.visible = on; },
    dispose() {
      guide.removeFromParent();
      guide.children.forEach(o => o.geometry.dispose());
      gold.dispose();
    },
  };
}

// The wallet resolves payouts against the current stored round. Recheck
// both identities immediately before each attempt, including timer retries.
export function cardPayouts(wallet, gameId, getUserId, storage = () => localStorage) {
  const user = getUserId();
  const key = user && `cg3d:pendingPayout:${gameId}:${user}`;
  const currentUser = () => getUserId() === user;
  const owns = id => {
    if (!id || !currentUser()) return false;
    const round = wallet.openRound(gameId);
    return round?.roundId === id && !round.pending;
  };
  const read = () => {
    try {
      const record = key && JSON.parse(storage().getItem(key));
      if (record && Number.isSafeInteger(record.gross) && record.gross >= 0) return record;
    } catch { /* storage unavailable */ }
    return null;
  };
  function remember(roundId, gross) {
    if (!key || !owns(roundId)) return;
    try { storage().setItem(key, JSON.stringify({ roundId, gross })); }
    catch { /* In-session retries also work without persistent storage. */ }
  }
  async function pay(roundId, gross) {
    if (!owns(roundId)) throw new Error('round-changed');
    await wallet.payout(gameId, gross);
    if (read()?.roundId === roundId) {
      try { storage().removeItem(key); } catch { /* already paid */ }
    }
  }
  function pending() {
    const record = read();
    return record && owns(record.roundId) ? record : null;
  }
  return { currentUser, owns, remember, pay, pending };
}

let active = null;
export const cardLiveActive = () => !!active;
export const cardRoundInFlight = () => !!(active && active.roundInFlight());
export function closeCardLive() { active?.close(); }

export function openCardLive({ table, walletClient, onClosed, game = 'blackjack', getUserId = () => null }) {
  if (active) return active;
  const C = globalThis.CASINO;
  const baccarat = game === 'baccarat';
  const rig = C.floor[game + 'Rigs']?.get(table.id);
  const L = C.layouts[game], bj = rig?.userData.bj, bac = rig?.userData.bac;
  if (!rig || !(baccarat ? bac : bj) || !walletClient) {
    window.location.href = table.href;
    return null;
  }
  const cfg = getTable(table.gameId);
  const payouts = cardPayouts(walletClient, table.gameId, getUserId);
  const openRound = () => walletClient.openRound(table.gameId);
  // Only this tab may close an abandoned blackjack hand. A different
  // table might still be playing the wallet's open round in another tab.
  const handKey = getUserId() && `cg3d:hand:${table.gameId}:${getUserId()}`;
  const allocationKey = !baccarat && handKey && handKey + ':seats';
  const paidKey = !baccarat && handKey && handKey + ':paid';
  let roundId = null;
  const spotNames = baccarat ? baccaratSpots : { twentyOnePlus3: '21 + 3', main: 'Main', perfectPair: 'Perfect Pair' };
  const rack = baccarat
    ? [10, 25, 50, 100, 500, 1000, 5000].filter(v => v >= cfg.betTypes.tie.min && v <= cfg.betTypes.player.max)
    : chipRack(cfg.betTypes);
  const validate = baccarat ? validateBaccarat : validateBets;
  const toWorld = p => rig.localToWorld(new THREE.Vector3(...p)).toArray();
  const seats = baccarat
    ? [rig.worldToLocal(new THREE.Vector3(C.app.player.x, 0, C.app.player.z)).x < 0 ? 3 : 2]
    : bj.freeSeats;
  const middle = seats[Math.floor((seats.length - 1) / 2)];
  let seatIdx = middle;
  const guide = markSeat(rig, L, middle);
  const stackId = (i, id) => baccarat ? id : i + ':' + id;
  const spotLocal = id => {
    if (!baccarat) {
      const [i, spot] = id.split(':');
      return bj.spotLocal(Number(i), spot);
    }
    const [x, z] = L.seatSpot(seatIdx, id);
    return [x, L.feltY + 0.004, z];
  };
  const seated = [0, 0, baccarat ? 1.81 : 2.41];
  const poses = {
    seated: { pos: toWorld(seated), look: toWorld(baccarat ? [0, 0.85, 0.13] : [0, 0.69, 0.67]) },
    dealer: { pos: toWorld([0, 0, 1.68]), look: toWorld([0, 0.75, 0.42]) },
  };
  const eyeY = baccarat ? 1.96 : 1.98;
  const createStacks = () => C.chips.createBetStacks(C.app, {
    getSpotPos: id => toWorld(spotLocal(id)), table: rig, layout: L,
    source: toWorld(baccarat ? [0, 0.92, 0.94] : [0, bj.feltY + 0.08, 1.72]),
    dealerPos: toWorld(L.rackPos),
  });
  let stacks = createStacks();
  const types = Object.keys(spotNames);
  const board = Object.fromEntries(seats.map(i => [i, Object.fromEntries(types.map(key => [key, 0]))]));
  const checkBoard = balance => baccarat
    ? { ...validateBaccarat(board[middle], cfg.betTypes, balance, cfg.maxTotalBet), amounts: board[middle] }
    : validateSeats(board, cfg, balance);
  const history = [];
  const bacSession = baccarat && baccaratSession(C, rig);
  let selectedDenom = baccarat ? rack.find(v => v >= cfg.betTypes.player.min) : defaultChip(cfg.betTypes);
  let roundInFlight = false;
  let ready = false;
  C.music?.duck(true);
  const wrap = document.createElement('div');
  wrap.id = 'bjLive';
  wrap.classList.add('bj3-preparing');
  if (!baccarat) wrap.classList.add('bj3-blackjack');
  wrap.innerHTML = `
    <div class="bj3-bar">
      <span class="bj3-table">${table.tierName} ${baccarat ? 'Baccarat · Seat ' + (middle + 1) : 'Blackjack'}</span>
      <span class="bj3-limits">${table.limitsText || ''}</span>
      ${baccarat ? '' : `<div class="bj3-seats" role="group" aria-label="Select a betting seat">
        Seat ${seats.map(i => `<button type="button" data-seat="${i}">${i + 1}</button>`).join('')}
      </div>`}
      <span class="bj3-status" aria-live="polite">Preparing the table…</span>
      <button type="button" class="bj3-leave">Leave table</button>
    </div>
    <div class="bj3-panel">
      <div class="bj3-rack" role="group" aria-label="Chip value"></div>
      <div class="bj3-circles">${Object.entries(spotNames).map(([id, name]) =>
        `<button type="button" class="bj3-spot" data-spot="${id}">${name}<strong>0</strong></button>`).join('')}</div>
      <div class="bj3-actionsrow">
        <button type="button" class="bj3-dim bj3-undo">Undo</button>
        <button type="button" class="bj3-dim bj3-clear">Clear</button>
        <button type="button" class="bj3-gold bj3-deal" disabled>Deal</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  const statusEl = wrap.querySelector('.bj3-status');
  const panel = wrap.querySelector('.bj3-panel');
  const dealBtn = wrap.querySelector('.bj3-deal');
  panel.inert = true;
  const REASON_COPY = {
    ...Object.fromEntries(Object.entries(spotNames).map(([key, label]) => {
      const { min, max } = cfg.betTypes[key];
      return [key + '-range', `${label} bet ${min.toLocaleString()} – ${max.toLocaleString()}`];
    })),
    'side-range': !baccarat && `Side bets ${cfg.betTypes.perfectPair.min.toLocaleString()} – ${cfg.betTypes.perfectPair.max.toLocaleString()}`,
    'table-max': `Table max ${cfg.maxTotalBet.toLocaleString()} total`,
    balance: 'Not enough chips',
    insufficient: 'Not enough chips',
    'insufficient-chips': 'Not enough chips — use Buy chips beside your wallet',
    'too-fast': 'One moment — dealing too fast',
    'network-error': 'Connection problem — try again',
    'round-in-progress': 'Previous hand still closing — one moment',
  };

  const unsubBalance = walletClient.subscribe(() => { if (ready && !roundInFlight) refreshBoard(); });

  const rackEl = wrap.querySelector('.bj3-rack');
  const circles = wrap.querySelector('.bj3-circles');
  const undoBtn = wrap.querySelector('.bj3-undo');
  const clearBtn = wrap.querySelector('.bj3-clear');
  rack.forEach((v) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'bj3-chipbtn' + (v === selectedDenom ? ' bj3-sel' : '');
    b.style.setProperty('--chip', C.chips.CHIP_COLORS[v]);
    b.setAttribute('aria-pressed', String(v === selectedDenom));
    b.setAttribute('aria-label', v + ' chips');
    b.textContent = v >= 1000 ? v / 1000 + 'K' : String(v);
    b.addEventListener('click', () => {
      selectedDenom = v;
      rackEl.querySelectorAll('.bj3-chipbtn').forEach(x => {
        x.classList.toggle('bj3-sel', x === b); x.setAttribute('aria-pressed', String(x === b));
      });
    });
    rackEl.appendChild(b);
  });

  const canEdit = () => ready && !roundInFlight && !panel.inert && !circles.inert && payouts.currentUser();
  const canReplay = round => round && (round.pending || savedAllocation(round))
    && Object.keys(round.bets).every(key => Object.hasOwn(spotNames, key))
    && validate(round.bets, cfg.betTypes, Infinity, cfg.maxTotalBet).ok;
  const sameAmounts = (a, b) => types.every(id => (a[id] ?? 0) === (b[id] ?? 0));
  const matchesBoard = amounts => {
    const v = checkBoard(Infinity);
    return v.ok && sameAmounts(v.amounts, amounts);
  };

  function clearBoard() {
    for (const i of seats) for (const id of types) board[i][id] = 0;
    history.length = 0;
  }

  // A wallet reload can confirm a previously pending debit. Resume only
  // this tab's undealt round with exactly the same per-type amounts.
  function savedAllocation(round) {
    if (!allocationKey || !round.roundId) return null;
    try {
      const saved = JSON.parse(sessionStorage.getItem(allocationKey));
      if (saved?.roundId !== round.roundId || sessionStorage.getItem(handKey) === round.roundId
        || !Object.keys(saved.board).every(i => Object.hasOwn(board, i))) return null;
      const check = validateSeats(saved.board, cfg, Infinity);
      if (check.ok && sameAmounts(check.amounts, round.bets)) return saved.board;
    } catch { /* Storage unavailable or corrupt. */ }
    return null;
  }

  function restoreBets(round) {
    if (matchesBoard(round.bets)) return;
    const allocation = savedAllocation(round) || { [middle]: round.bets };
    stacks.clear();
    clearBoard();
    for (const i of seats) for (const key of types) {
      board[i][key] = allocation[i]?.[key] ?? 0;
      for (const chip of C.layouts.chipBreakdown(board[i][key])) {
        history.push({ seat: i, id: key, chip });
        stacks.add(stackId(i, key), chip);
      }
    }
    seatIdx = history[0]?.seat ?? middle;
  }

  const seatButtons = wrap.querySelectorAll('[data-seat]');
  function refreshBoard() {
    panel.inert = !ready || roundInFlight;
    if (!ready || roundInFlight) return;
    const existing = openRound();
    const retry = payouts.currentUser() && canReplay(existing);
    if (retry) restoreBets(existing);
    rackEl.inert = circles.inert = !!existing;
    undoBtn.disabled = clearBtn.disabled = !!existing || !history.length;
    dealBtn.textContent = retry ? (existing.pending ? 'Retry' : 'Resume') : 'Deal';
    guide.show(true);
    guide.select(seatIdx);
    seatButtons.forEach(el => {
      const i = Number(el.dataset.seat);
      const amount = Object.values(board[i]).reduce((a, b) => a + b, 0);
      const label = 'Seat ' + (i + 1) + (amount ? ' · ' + amount.toLocaleString() + ' chips' : '');
      el.title = label;
      el.setAttribute('aria-label', label);
      el.setAttribute('aria-pressed', String(i === seatIdx));
      el.classList.toggle('has-stake', !!amount);
      el.disabled = !!existing;
    });
    if (!payouts.currentUser() || (existing && !retry)) {
      panel.inert = dealBtn.disabled = true;
      statusEl.textContent = payouts.pending() ? 'Waiting for payout confirmation…'
        : 'Another hand is open. Leave this table and finish that hand first.';
      return;
    }
    wrap.querySelectorAll('.bj3-spot').forEach(el => {
      const amt = board[seatIdx][el.dataset.spot];
      el.querySelector('strong').textContent = amt.toLocaleString();
      el.classList.toggle('has-stake', !!amt);
    });
    if (retry) {
      dealBtn.disabled = false;
      statusEl.textContent = existing.pending ? 'Retry the original wager to confirm it.' : 'Wager confirmed · Ready to deal';
      return;
    }
    const v = checkBoard(walletClient.getBalance() ?? 0);
    dealBtn.disabled = !v.ok;
    const prefix = v.seat != null ? 'Seat ' + (v.seat + 1) + ' · ' : '';
    const hands = v.count > 1 ? v.count + ' hands · ' : '';
    statusEl.textContent = !history.length ? (baccarat ? 'Tap the felt or choose a bet' : 'Bet on one or more seats') :
      v.ok ? hands + 'Total ' + v.total.toLocaleString() : prefix + REASON_COPY[v.reason];
    statusEl.classList.toggle('bj3-err', !!history.length && !v.ok);
  }

  function place(id, seat = seatIdx) {
    if (!canEdit()) return;
    const limit = cfg.betTypes[id].max;
    const sum = seats.reduce((total, i) => total + board[i][id], 0);
    if (sum + selectedDenom > limit) {
      statusEl.textContent = spotNames[id] + ' maximum ' + limit.toLocaleString() + (baccarat ? '' : ' across all seats');
      return;
    }
    seatIdx = seat;
    board[seat][id] += selectedDenom;
    history.push({ seat, id, chip: selectedDenom });
    stacks.add(stackId(seat, id), selectedDenom);
    refreshBoard();
  }
  seatButtons.forEach(el => el.addEventListener('click', () => {
    if (!canEdit()) return;
    seatIdx = Number(el.dataset.seat);
    refreshBoard();
  }));
  wrap.querySelectorAll('.bj3-spot').forEach(el => {
    el.addEventListener('click', () => place(el.dataset.spot));
  });
  const unbind = bindFelt(C.app, rig, L.feltY, (x, z) => {
    if (!canEdit()) return null;
    for (const seat of seats) {
      const id = baccarat ? baccaratHit(L, seat, x, z) : blackjackHit(bj, seat, x, z);
      const prefix = baccarat ? '' : 'Seat ' + (seat + 1) + ' · ';
      if (id) return { id, seat, label: prefix + spotNames[id] + '  + ' + selectedDenom.toLocaleString() };
    }
    return null;
  }, ({ id, seat }) => place(id, seat), wrap);
  undoBtn.addEventListener('click', () => {
    if (!canEdit() || !history.length) return;
    const { seat, id, chip } = history.pop();
    seatIdx = seat;
    board[seat][id] -= chip;
    stacks.removeTop(stackId(seat, id));
    refreshBoard();
  });
  clearBtn.addEventListener('click', () => {
    if (!canEdit()) return;
    stacks.clear();
    clearBoard();
    refreshBoard();
  });
  refreshBoard();

  // ---- session lifecycle ----
  let closed = false;
  let pendingHandResolve = null;
  let shoe, marker;
  const dealt = [];        // card meshes on the felt this round
  let handGuide;

  function clearTableMeshes() {
    dealt.forEach(C.cards.disposeProp);
    dealt.length = 0;
    if (handGuide) C.cards.disposeProp(handGuide);
    handGuide = null;
  }

  let payoutRetryTimer = null;
  function schedulePayoutRetry(id, gross, delay = 4000) {
    clearTimeout(payoutRetryTimer);
    payoutRetryTimer = setTimeout(async () => {
      if (closed || !payouts.owns(id)) return;
      try {
        await payouts.pay(id, gross);
        if (!closed && payouts.currentUser()) {
          C.app.banner('Payout received', `${gross.toLocaleString()} chips credited.`, 2200);
        }
      } catch {
        if (!closed && payouts.owns(id)) schedulePayoutRetry(id, gross, Math.min(delay * 2, 30000));
      }
    }, delay);
  }

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(payoutRetryTimer);
    pendingHandResolve?.();
    unsubBalance(); unbind(); guide.dispose();
    rig.userData.setSeated?.(false);
    C.shoeMotion.cancel(rig);
    if (ready || !baccarat) rig.userData.dealerRig?.stop('arms');
    bac?.release?.();
    wrap.remove();
    const quicknav = document.getElementById('quicknav');
    if (quicknav) quicknav.hidden = false;
    document.getElementById('bjActions')?.remove();
    stacks.disposeAll();
    clearTableMeshes();
    C.app.tableBusy = null;
    C.app.inputLocked = false;
    C.music?.duck(false);
    active = null;
    onClosed && onClosed();
    const a = C.world.anchorById(table.id);
    if (a) C.app.goToAnchor(a);
  }
  wrap.querySelector('.bj3-leave').addEventListener('click', () => {
    if (roundInFlight) { statusEl.innerHTML = '<span class="bj3-err">Finish the hand first</span>'; return; }
    close();
  });

  dealBtn.addEventListener('click', () => {
    if (dealBtn.disabled || roundInFlight || !ready || closed) return;
    dealBtn.disabled = true;
    startRound().catch((err) => {
      console.error('[card-table] round interrupted:', err);
      if (closed) return;
      document.getElementById('bjActions')?.remove();
      clearTableMeshes();
      stacks.disposeAll();
      stacks = createStacks();
      roundInFlight = false;
      wrap.classList.remove('bj3-away'); wrap.inert = false;
      clearBoard();
      refreshBoard();
    });
  });

  // ---- round flow ----
  const errCode = (err) => (err && (err.code || err.message)) || 'error';
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  function makeFlatCard(card, plan, seat) {
    const mesh = C.cards.makeCard(card, 'red');
    mesh.userData.seat = seat;
    mesh.rotation.set(-Math.PI / 2, 0, plan.spin);
    dealt.push(mesh);
    return mesh;
  }
  const dealTo = (mesh, plan) => C.tableMotion.pitch(C.app, rig, mesh, plan.pos, { spin: plan.spin });

  function actionBar() {
    let el = document.getElementById('bjActions');
    if (!el) {
      el = document.createElement('div');
      el.id = 'bjActions';
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    return el;
  }

  async function startRound() {
    const existing = openRound();
    if (!payouts.currentUser() || (existing && (!canReplay(existing) || !matchesBoard(existing.bets)))) {
      refreshBoard(); return;
    }
    const v = checkBoard(existing ? Infinity : walletClient.getBalance() ?? 0);
    if (!v.ok) { refreshBoard(); return; }
    // Freeze the stake and lock the board BEFORE the network round-trip —
    // spot/UNDO/CLEAR clicks during the await would make the played stake
    // differ from the debited one (free-chips race / lost-stake CLEAR).
    roundInFlight = true;
    guide.show(false);
    wrap.classList.add('bj3-away');
    wrap.inert = true;
    const roundBets = { ...v.amounts };
    let betRes = null;
    try {
      if (existing && !existing.pending) {
        betRes = existing;
      } else {
        const request = walletClient.bet(table.gameId, Object.fromEntries(
          Object.entries(roundBets).filter(([, amount]) => amount > 0)));
        // The wallet writes its pending id synchronously before posting.
        try {
          const pending = openRound();
          if (allocationKey && pending?.pending) {
            sessionStorage.setItem(allocationKey, JSON.stringify({ roundId: pending.roundId, board }));
          }
        } catch { /* The live board still supports an in-session retry. */ }
        betRes = await request;
      }
    } catch (err) {
      if (closed) return;
      roundInFlight = false;
      wrap.classList.remove('bj3-away'); wrap.inert = false;
      refreshBoard();
      if (!openRound()) statusEl.textContent = REASON_COPY[errCode(err)] || 'Bet failed — try again';
      return;
    }
    if (closed) return;
    roundId = betRes.roundId;
    if (!payouts.owns(roundId)) throw new Error('round-changed');
    if (betRes && betRes.forfeited) {
      C.app.banner('Previous wager forfeited',
        `${betRes.forfeited.toLocaleString()} chips from an abandoned round went to the house.`, 2400);
    }
    // A replayed retry may carry the round's ORIGINAL bets — the hand must
    // play the stake the server actually debited, not what's on the board.
    if (betRes?.bets) {
      if (Object.keys(betRes.bets).some(key => !Object.hasOwn(spotNames, key))) throw new Error('unsupported-wager');
      restoreBets(betRes);
      for (const key of Object.keys(roundBets)) roundBets[key] = betRes.bets[key] || 0;
    }
    if (baccarat) {
      let result;
      try {
        await bacSession.deal(roundBets, dealt, () => !closed,
          text => { actionBar().textContent = text; },
          outcome => {
            result = outcome;
            payouts.remember(roundId, outcome.returns.reduce((sum, item) => sum + item.paid, 0));
          });
      } catch (err) {
        if (!result) throw err;
        console.error('[card-table] visual deal', err);
      }
      if (!closed && result) await finishRound(result.title, result.returns, 0);
      return;
    }

    try {
      if (allocationKey) sessionStorage.removeItem(allocationKey);
      if (handKey) sessionStorage.setItem(handKey, roundId);
    } catch { /* private mode */ }
    const occupied = seats.filter(i => board[i].main).sort((a, b) => b - a);
    const hands = occupied.map(seat => ({
      seat, stake: board[seat].main, cards: [], meshes: [], isSplit: false, part: 0,
    }));
    const dealerCards = [];
    const dealDealer = async () => {
      const card = shoe.pop();
      const plan = planDealerCard(bj, dealerCards.length);
      dealerCards.push(card);
      await dealTo(makeFlatCard(card, plan, null), plan);
    };
    for (const step of planInitialDeal(occupied)) {
      if (step.seat === null) await dealDealer();
      else await dealPlayer(hands.find(h => h.seat === step.seat));
      if (closed) return;
    }

    // Price side bets before splitting or taking any hands off the felt.
    const sides = [];
    for (const hand of hands) {
      const { seat, cards } = hand;
      hand.natural = naturalAction(hand, dealerCards[0]);
      for (const id of ['perfectPair', 'twentyOnePlus3']) {
        const stake = board[seat][id];
        if (!stake) continue;
        const paid = id === 'perfectPair' ? perfectPairReturn(stake, cards)
          : twentyOnePlus3Return(stake, cards[0], cards[1], dealerCards[0]);
        sides.push({ id: stackId(seat, id), stake, paid });
      }
    }
    const sideRet = sides.reduce((sum, side) => sum + side.paid, 0);

    // One wallet payout closes every seat. Settle individual naturals at
    // the table and reserve their guaranteed returns in this tab while
    // other hands can still hit, double or split.
    const lockNaturals = naturals => {
      if (!naturals.length) return;
      // Lock every known result before the first chip animation so a
      // reload during its payout won't cost the other seats their wins.
      for (const hand of naturals) hand.paid = settleMain(hand, dealerCards);
      const gross = hands.reduce((sum, h) => sum + (h.paid ?? 0), sideRet);
      try {
        if (paidKey) sessionStorage.setItem(paidKey, JSON.stringify({ roundId, gross }));
      } catch { /* In-memory returns still work without session storage. */ }
    };
    const payNatural = async hand => {
      if (!hands.some(h => h.paid === undefined) && !sides.length) return;
      const bar = actionBar();
      const scores = bar.classList.contains('bj3-scores');
      if (!scores) {
        const result = hand.evenMoney ? 'Even money' : 'Blackjack';
        bar.textContent = handLabel(hand) + ' · ' + result + '  +' + (hand.paid - hand.stake).toLocaleString();
      }
      await showReturn(handStack(hand), hand.stake, hand.paid);
      hand.handled = true;
      if (!scores) bar.remove();
    };
    // Resolve naturals across the table before ordinary decisions, even
    // when the first seat dealt still needs to play.
    lockNaturals(hands.filter(h => h.natural === 'pay'));
    await restDealer();
    for (const hand of hands) {
      if (closed) return;
      if (hand.natural === 'offer') {
        await focusHand(hand, true);
        if (closed) return;
        hand.evenMoney = await chooseAction(hand, dealerCards, true) === 'EVEN MONEY';
        if (closed) return;
        if (hand.evenMoney) lockNaturals([hand]);
        handGuide.visible = false;
        await atSeat(350);
        if (closed) return;
      }
      if (hand.natural === 'pay' || hand.evenMoney) await payNatural(hand);
    }
    for (const { id, stake, paid } of sides) {
      if (closed) return;
      await showReturn(id, stake, paid);
    }

    for (let i = 0; i < hands.length && !closed; i++) {
      const hand = hands[i];
      if (hand.natural) continue;
      // The second split hand draws only when it becomes active.
      if (hand.cards.length === 1) {
        await dealPlayer(hand);
        if (!closed) await restDealer();
      }
      if (closed) return;
      await playHand(hands, i, dealerCards);
      if (closed) return;
      if (handGuide) handGuide.visible = false;
      const { total } = handValue(hand.cards);
      if (total > 21) {
        hand.paid = 0;
        actionBar().textContent = handLabel(hand) + ' · Bust · ' + total;
        atSeat(400);
        await showReturn(handStack(hand), hand.stake, 0);
        if (closed) return;
        hand.handled = true;
        await muck(hand.meshes);
        if (closed) return;
      }
      document.getElementById('bjActions')?.remove();
    }
    if (closed) return;
    const pending = hands.filter(h => h.paid === undefined);
    if (pending.length) {
      const dealerView = ms => C.app.glideTo(poses.dealer.pos, poses.dealer.look, ms, { eyeY: 1.77 });
      await dealerView(640);
      if (closed) return;
      bj.dealerRig?.lookAt(C.app, toWorld([0, 0.95, 0.16]));
      const scores = actionBar();
      scores.classList.add('bj3-scores');
      const display = [...pending].sort((a, b) => a.seat - b.seat || a.part - b.part);
      const renderScores = () => {
        scores.innerHTML = `<span><small>Dealer</small><strong>${handValue(dealerCards).total}</strong></span>`
          + display.filter(h => !h.handled).map(h =>
            `<span><small>${handLabel(h)}</small>${h.natural ? 'BJ' : handValue(h.cards).total}</span>`).join('');
      };
      renderScores();
      // One more card decides every possible blackjack push. Only
      // ordinary hands require the dealer to draw to 17.
      const playDealer = pending.some(h => !h.natural);
      const waiting = pending.filter(h => h.natural);
      while (dealerCards.length === 1 || (playDealer && handValue(dealerCards).total < 17)) {
        await dealDealer();
        if (closed) return;
        renderScores();
        if (dealerCards.length === 2 && waiting.length && playDealer && handValue(dealerCards).total < 17) {
          lockNaturals(waiting);
          await atSeat(380);
          if (closed) return;
          for (const hand of waiting) {
            await payNatural(hand);
            if (closed) return;
            renderScores();
          }
          await dealerView(380);
          if (closed) return;
        }
        await wait(135);
        if (closed) return;
      }
    }
    const rets = hands.map(h => h.paid ?? settleMain(h, dealerCards));
    const returns = hands.map((h, i) => ({ stake: h.stake, paid: rets[i], id: handStack(h), handled: h.handled }));
    // Show all the played seats again during the chip collection.
    atSeat(620);
    await finishRound(settleTitle(hands, rets, dealerCards), returns, sideRet,
      roundBets.perfectPair + roundBets.twentyOnePlus3);
  }

  const restDealer = () => bj.dealerRig?.play(C.app, 'blackjackRest');
  const handStack = h => stackId(h.seat, h.part ? 'main2' : 'main');
  const handLabel = h => 'Seat ' + (h.seat + 1) + (h.isSplit ? (h.part ? 'B' : 'A') : '');
  const cardPlan = (hand, card, sideways = false) => planPlayerCard(
    { ...bj.seat, angle: bj.seatAngle(hand.seat), feltY: bj.feltY },
    { hand: hand.part, hands: hand.isSplit ? 2 : 1, card, count: hand.cards.length, sideways },
  );

  async function dealPlayer(hand, sideways = false) {
    const card = shoe.pop();
    hand.cards.push(card);
    const plan = cardPlan(hand, hand.cards.length - 1, sideways);
    const depth = hand.isSplit ? bj.seat.splitFanDepth : bj.seat.fanDepth;
    if ((hand.cards.length - 1) * bj.seat.stackDr > depth) {
      hand.meshes.forEach((mesh, index) => {
        const [x, y, z] = toWorld(cardPlan(hand, index).pos);
        if (C.app.REDUCED) mesh.position.set(x, y, z);
        else C.tween.to(mesh.position, { x, y, z }, 260);
      });
    }
    const mesh = makeFlatCard(card, plan, hand.seat);
    hand.meshes.push(mesh);
    await dealTo(mesh, plan);
  }

  // Frame the fan on its own bearing, including the lateral split offset.
  // The card box follows the active hand without covering any indices.
  function focusHand(hand, moveCamera) {
    const { pos: [x, , z], spin } = cardPlan(hand, (hand.cards.length - 1) / 2);
    const along = distance => [x + Math.sin(spin) * distance, 0, z + Math.cos(spin) * distance];
    const look = along(-0.04);
    look[1] = bj.feltY - 0.06;
    if (!handGuide) {
      handGuide = C.cards.makeCardBoxDecal();
      rig.add(handGuide);
    }
    handGuide.visible = true;
    handGuide.position.set(x, bj.feltY + 0.0015, z);
    handGuide.rotation.z = spin;
    const [x0, , z0] = cardPlan(hand, 0).pos;
    handGuide.scale.y = 1 + 2 * Math.hypot(x0 - x, z0 - z) / (C.layouts.CARD_H + 0.024);
    if (!moveCamera) return;
    bj.dealerRig?.lookAt(C.app, toWorld([x, bj.feltY, z]));
    return C.app.glideTo(toWorld(along(0.61)), toWorld(look), 510, { eyeY: bj.feltY + 0.72 });
  }

  // Resolve and remove the entire row on the first click. Old buttons
  // cannot submit a second action while a card or top-up is in flight.
  function chooseAction(hand, dealerCards, offerEvenMoney = false) {
    return new Promise(resolve => {
      const el = actionBar();
      const finish = choice => {
        if (pendingHandResolve !== finish) return;
        pendingHandResolve = null;
        el.remove();
        resolve(choice);
      };
      pendingHandResolve = finish;
      function button(name, primary, disabled = false) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = primary ? 'bj3-gold' : 'bj3-dim';
        b.textContent = name;
        b.disabled = disabled;
        b.addEventListener('click', () => finish(name));
        el.appendChild(b);
        return b;
      }
      if (offerEvenMoney) {
        el.classList.add('bj3-offer');
        el.innerHTML = `<span class="bj3-total">${handLabel(hand)} · <strong>Blackjack</strong>
          <small>Dealer shows an ace · Bet ${hand.stake.toLocaleString()}</small></span>`;
        const guaranteed = button('EVEN MONEY', false);
        const compete = button('COMPETE', false);
        guaranteed.innerHTML = `Even money<small>Win ${hand.stake.toLocaleString()} now</small>`;
        compete.innerHTML = `Compete<small>Win ${Math.floor(hand.stake * 1.5).toLocaleString()} or push</small>`;
        return;
      }
      const { total, soft } = handValue(hand.cards);
      const stand = total > 17;
      el.innerHTML = `<span class="bj3-total">${handLabel(hand)} · <strong>${total}${soft ? ' soft' : ''}</strong>
        <small>Dealer ${handValue(dealerCards).total} · Bet ${hand.stake.toLocaleString()}</small></span>`;
      button('HIT', !stand);
      const stay = button('STAND', stand);
      if (stand) {
        const hint = document.createElement('small');
        hint.textContent = 'Suggested';
        stay.appendChild(hint);
      }
      if (!hand.isSplit && hand.cards.length === 2) {
        const short = (walletClient.getBalance() ?? 0) < hand.stake;
        button('DOUBLE', false, short);
        if (canSplit(hand.cards)) button('SPLIT', false, short);
      }
    });
  }

  async function playHand(hands, index, dealerCards) {
    const hand = hands[index];
    let focused = false;
    while (!closed) {
      const total = handValue(hand.cards).total;
      if (total > 21) return;
      if (total === 21) {
        actionBar().textContent = handLabel(hand) + ' · 21 · Auto stand';
        await wait(420);
        return;
      }
      await focusHand(hand, !focused);
      if (closed) return;
      focused = true;
      const choice = await chooseAction(hand, dealerCards);
      if (closed || choice === 'STAND') return;
      if (choice === 'HIT') {
        await dealPlayer(hand);
        if (closed) return;
        if (handValue(hand.cards).total <= 21) await restDealer();
        continue;
      }

      if (!payouts.owns(roundId)) throw new Error('round-changed');
      try {
        await walletClient.topUp(table.gameId, { main: hand.stake });
      } catch (err) {
        if (closed) return;
        C.app.banner(choice === 'DOUBLE' ? 'Double unavailable' : 'Split unavailable',
          REASON_COPY[errCode(err)] || 'Try hit or stand.', 2000);
        continue;
      }
      if (closed) return;
      if (!payouts.owns(roundId)) throw new Error('round-changed');
      const topUp = stackId(hand.seat, choice === 'DOUBLE' ? 'main' : 'main2');
      for (const chip of C.layouts.chipBreakdown(hand.stake)) stacks.add(topUp, chip);
      if (choice === 'DOUBLE') {
        hand.stake *= 2;
        await dealPlayer(hand, true);
        if (!closed && handValue(hand.cards).total <= 21) await restDealer();
        return;
      }

      // Insert the second hand immediately after this one, ahead of other
      // seats. A split never changes another seat's stakes or eligibility.
      hand.isSplit = true;
      const second = {
        seat: hand.seat, stake: hand.stake, isSplit: true, part: 1,
        cards: [hand.cards.pop()], meshes: [hand.meshes.pop()],
      };
      hands.splice(index + 1, 0, second);
      handGuide.visible = false;
      await C.tableMotion.split(C.app, rig, [hand, second].map(h => ({
        mesh: h.meshes[0], pos: cardPlan(h, 0).pos,
      })), () => !closed);
      if (closed) return;
      await dealPlayer(hand);
      if (closed) return;
      await restDealer();
      focused = false;
    }
  }

  async function showReturn(id, stake, paid) {
    const outcome = paid === 0 ? 'lose' : paid === stake ? 'push' : 'win';
    try {
      await stacks.settle(id, outcome, Math.max(0, paid - stake));
    } catch (error) {
      // A failed visual must not interrupt decisions or change the payout.
      console.error('[card-table] visual payout', error);
    }
  }

  async function muck(meshes) {
    try {
      await C.tableMotion.collect(C.app, rig, meshes, L, () => !closed);
    } catch (error) {
      console.error('[card-table] visual muck', error);
    }
    if (closed) return;
    for (const mesh of meshes) {
      const index = dealt.indexOf(mesh);
      if (index !== -1) dealt.splice(index, 1);
      C.cards.disposeProp(mesh);
    }
    meshes.length = 0;
  }

  async function finishRound(title, returns, sideRet, sideStake = 0) {
    const gross = returns.reduce((sum, item) => sum + item.paid, sideRet);
    payouts.remember(roundId, gross);
    try {
      if (handKey) sessionStorage.removeItem(handKey);
      if (paidKey) sessionStorage.removeItem(paidKey);
    } catch { /* private mode */ }
    let payoutFailed = false;
    try {
      await payouts.pay(roundId, gross);
    } catch (err1) {
      if (closed) return;
      if (!payouts.owns(roundId)) throw err1;
      try {
        await payouts.pay(roundId, gross);
      } catch (err2) {
        if (closed) return;
        if (!payouts.owns(roundId)) throw err2;
        payoutFailed = true;
        schedulePayoutRetry(roundId, gross);
        console.error('[bj-live] payout failed twice:', err2);
      }
    }
    if (closed) return;

    // Chip choreography: dealer pays from the tray / collects into it,
    // with a matching arm gesture (visual only — never awaited before pay).
    const payHands = async () => {
      for (const { id, stake, paid, handled } of returns) {
        if (closed) return;
        if (!handled) await showReturn(id, stake, paid);
      }
    };
    const settlement = payHands();
    document.getElementById('bjActions')?.remove();
    const stake = returns.reduce((total, item) => total + item.stake, sideStake);
    const summary = !baccarat && (returns.length > 1 || sideStake > 0);
    if (summary) {
      const net = Math.abs(gross - stake).toLocaleString();
      title = gross === stake ? 'Break even' : (gross > stake ? 'Won ' : 'Lost ') + net + ' chips';
    }
    const sub = payoutFailed ? 'Payout retry pending — it will be re-sent automatically.'
      : summary ? `Staked ${stake.toLocaleString()} · Returned ${gross.toLocaleString()}`
      : gross > 0 ? `Returned ${gross.toLocaleString()} chips` : 'No return';
    C.sound?.play(gross > stake ? 'win' : gross === stake ? 'push' : 'lose');
    await C.app.banner(title, sub, 2600);
    await settlement;
    if (closed) return;

    await wait(300);
    if (closed) return;
    document.getElementById('bjActions')?.remove();
    await C.tableMotion.collect(C.app, rig, dealt, L, () => !closed);
    if (closed) return;
    clearTableMeshes();
    if (baccarat) await atSeat(730);
    if (closed) return;
    roundInFlight = false;
    clearBoard();
    wrap.classList.remove('bj3-away'); wrap.inert = false;
    if (!baccarat && shoe.length <= marker) {
      statusEl.textContent = 'Cut card reached · New shoe';
      await prepare();
    } else refreshBoard();
  }

  C.app.tableBusy = () => !ready || roundInFlight;
  C.app.inputLocked = true;
  rig.userData.setSeated?.(true);
  // the quicknav overlays the felt from a seated camera — hide it while at
  // the table (Leave table on the board is the way out; close() restores it)
  const quicknavEl = document.getElementById('quicknav');
  if (quicknavEl) quicknavEl.hidden = true;
  // Frame the full working area from tray to shoe. Return to the chosen
  // seat before pointer hits or bet controls can be enabled.
  const focus = L.rackPos[2] + 0.24;
  const aspect = C.app.camera.aspect;
  const distance = Math.max(1.19, 1.79 / (2 * aspect * Math.tan(C.app.camera.fov * Math.PI / 360)));
  const closeUp = !C.app.REDUCED && distance < 2.28;
  const atSeat = ms => C.app.glideTo(poses.seated.pos, poses.seated.look, ms, { eyeY });
  async function prepare() {
    ready = false;
    wrap.classList.add('bj3-preparing');
    guide.show(false);
    const arrival = closeUp
      ? C.app.glideTo(toWorld([0.075, 0, focus + 0.76 * distance]), toWorld([0, 0.76, focus]), 1050,
        { eyeY: 0.93 + 0.65 * distance })
      : atSeat(1050);
    try {
      await Promise.all([arrival, bac?.claim?.()]);
      if (closed) return;
      if (!baccarat) {
        shoe = makeShoe(L.decks);
        marker = cutRemaining(shoe.length);
      }
      statusEl.textContent = 'Shuffling…';
      await C.tableMotion.shuffle(C.app, rig, L, {
        cutRemaining: marker, sound: true, alive: () => !closed, status: text => { statusEl.textContent = text; },
      });
    } catch (error) {
      console.error('[card-table] shuffle', error);
      statusEl.textContent = 'Could not prepare the shoe. Leave and rejoin the table.';
      return;
    }
    if (closed) return;
    if (closeUp) {
      statusEl.textContent = 'Taking your seat…';
      await atSeat(850);
    }
    if (!closed) { wrap.classList.remove('bj3-preparing'); ready = true; refreshBoard(); }
  }
  prepare();

  const existing = openRound();
  if (existing && !existing.pending) {
    const pending = payouts.pending();
    let abandoned = false;
    try {
      abandoned = !baccarat && handKey && sessionStorage.getItem(handKey) === existing.roundId;
    } catch { /* unknown open rounds stay locked */ }
    if (pending || abandoned) {
      let guaranteed = 0;
      try {
        const saved = abandoned && JSON.parse(sessionStorage.getItem(paidKey));
        if (saved?.roundId === existing.roundId && Number.isSafeInteger(saved.gross) && saved.gross > 0) {
          guaranteed = saved.gross;
        }
      } catch { /* Missing or corrupt storage cannot authorize a return. */ }
      const gross = pending?.gross ?? guaranteed;
      payouts.pay(existing.roundId, gross)
        .then(() => {
          if (closed || !payouts.currentUser()) return;
          if (pending || guaranteed) C.app.banner('Round settled', `Returned ${gross.toLocaleString()} chips.`, 2400);
          else C.app.banner('Previous hand forfeited', 'An unfinished hand was closed.', 2200);
        })
        .catch(() => {
          if (!closed && payouts.owns(existing.roundId)) schedulePayoutRetry(existing.roundId, gross);
        });
    }
  }

  active = { close, tableId: table.id, roundInFlight: () => roundInFlight };
  return active;
}
