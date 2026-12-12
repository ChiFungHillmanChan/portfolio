// 3D card-table session and blackjack procedure. Baccarat uses the same
// stake controls, wallet, dealer, and settlement lifecycle.
//
// Native 3D round (unlike roulette-live's iframe mirror): this module owns the
// betting board (DOM), the round state machine and the wallet round, and uses
// the engine (globalThis.CASINO) for cards, chips and camera. European deal:
// player, dealer up-card, player — no hole card; dealer draws after actions.
import {
  makeShoe, handValue, isBlackjack, canSplit,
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
export function planPlayerCard(seat, { hand = 0, hands = 1, card = 0, sideways = false } = {}) {
  const tangent = hands === 1 ? 0 : (hand === 0 ? seat.splitDx : -seat.splitDx);
  const radius = seat.cardsR - card * seat.stackDr;
  const a = seat.angle;
  const x = Math.cos(a) * radius - Math.sin(a) * tangent;
  const z = Math.sin(a) * radius + Math.cos(a) * tangent;
  const spin = Math.PI / 2 - a + (sideways ? Math.PI / 2 : 0);
  return { pos: [x, seat.feltY + 0.003 + card * 0.0015, z], spin };
}

// Dealer cards run HORIZONTALLY: the two painted boxes, then fanDx per card.
export function planDealerCard(L, i) {
  const s = L.dealerSlots;
  const base = i < s.length
    ? s[i]
    : [s[s.length - 1][0] + (i - s.length + 1) * L.fanDx, s[1][1], s[1][2]];
  return { pos: [base[0], base[1] + i * 0.0012, base[2]], spin: 0 };
}

// Round banner headline (node-tested). BUST only when EVERY hand busted — a
// split with one busted hand can still be a net win or push, and the title
// must agree with the money the settle pays.
export function settleTitle(hands, rets, dealerCards) {
  const stakeSum = hands.reduce((a, h) => a + h.stake, 0);
  const retSum = rets.reduce((a, b) => a + b, 0);
  if (hands.some((h) => isBlackjack(h.cards) && !h.isSplit) && rets[0] > hands[0].stake) return 'BLACKJACK!';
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

// Gold inlays mark just the three areas that belong to the seated player.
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
  return () => {
    guide.removeFromParent();
    guide.children.forEach(o => o.geometry.dispose());
    gold.dispose();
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
  let roundId = null;
  const spotNames = baccarat ? baccaratSpots : { twentyOnePlus3: '21 + 3', main: 'Main', perfectPair: 'Perfect Pair' };
  const rack = baccarat
    ? [10, 25, 50, 100, 500, 1000, 5000].filter(v => v >= cfg.betTypes.tie.min && v <= cfg.betTypes.player.max)
    : chipRack(cfg.betTypes);
  const validate = baccarat ? validateBaccarat : validateBets;
  const toWorld = p => rig.localToWorld(new THREE.Vector3(...p)).toArray();
  const player = rig.worldToLocal(new THREE.Vector3(C.app.player.x, 0, C.app.player.z));
  const seatIdx = baccarat ? (player.x < 0 ? 3 : 2) : bj.freeSeats
    .map(i => {
      const [x, z] = bj.seatPoint(bj.seatAngle(i), bj.seat.stoolR);
      return { i, d: Math.hypot(player.x - x, player.z - z) };
    }).sort((a, b) => a.d - b.d)[0].i;
  const angle = bj?.seatAngle(seatIdx);
  const removeSeatGuide = markSeat(rig, L, seatIdx);
  const seat = bj && { ...bj.seat, angle, feltY: bj.feltY };
  const seatLocal = (radius, tangent = 0, y = L.feltY) => {
    const [x, z] = bj.seatPoint(angle, radius, tangent);
    return [x, y, z];
  };
  const spotLocal = id => {
    if (!baccarat) return bj.spotLocal(seatIdx, id);
    const [x, z] = L.seatSpot(seatIdx, id);
    return [x, L.feltY + 0.004, z];
  };
  const seated = baccarat ? [0, 0, 1.81] : seatLocal(2.41);
  const poses = {
    seated: { pos: toWorld(seated), look: toWorld(baccarat ? [0, 0.85, 0.13] : seatLocal(0.67, 0, 0.69)) },
    dealer: { pos: toWorld(baccarat ? seated : seatLocal(2.18)), look: toWorld([0, 0.94, 0.29]) },
  };
  const eyeY = baccarat ? 1.96 : 1.98;
  const createStacks = () => C.chips.createBetStacks(C.app, {
    getSpotPos: id => toWorld(spotLocal(id)), table: rig, layout: L,
    source: toWorld(baccarat ? [0, 0.92, 0.94] : seatLocal(1.72, 0, bj.feltY + 0.08)),
    dealerPos: toWorld(L.rackPos),
  });
  let stacks = createStacks();
  const bets = Object.fromEntries(Object.keys(spotNames).map(key => [key, 0]));
  const placed = Object.fromEntries(Object.keys(spotNames).map(key => [key, []]));
  const history = [];
  const bacSession = baccarat && baccaratSession(C, rig);
  let selectedDenom = baccarat ? rack.find(v => v >= cfg.betTypes.player.min) : defaultChip(cfg.betTypes);
  let roundInFlight = false;
  let ready = false;
  C.music?.duck(true);
  const wrap = document.createElement('div');
  wrap.id = 'bjLive';
  wrap.classList.add('bj3-preparing');
  wrap.innerHTML = `
    <div class="bj3-bar">
      <span>${table.tierName} ${baccarat ? 'Baccarat' : 'Blackjack'} · Seat ${seatIdx + 1}</span>
      <span class="bj3-limits">${table.limitsText || ''}</span>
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
  const canReplay = round => round?.pending && Object.keys(round.bets).every(key => Object.hasOwn(bets, key))
    && validate(round.bets, cfg.betTypes, Infinity, cfg.maxTotalBet).ok;
  const matchesBoard = amounts => Object.keys(bets).every(id => bets[id] === (amounts[id] ?? 0));

  // A lost response replays the wallet's original stake. Restore that
  // selection on screen and on the cloth, with only Retry and Leave active.
  function restoreBets(amounts) {
    if (matchesBoard(amounts)) return;
    stacks.clear();
    history.length = 0;
    for (const id of Object.keys(bets)) {
      bets[id] = amounts[id] ?? 0;
      placed[id] = C.layouts.chipBreakdown(bets[id]);
      for (const chip of placed[id]) { history.push(id); stacks.add(id, chip); }
    }
  }

  function refreshBoard() {
    panel.inert = !ready || roundInFlight;
    if (!ready || roundInFlight) return;
    const existing = openRound();
    const retry = payouts.currentUser() && canReplay(existing);
    if (retry) restoreBets(existing.bets);
    rackEl.inert = circles.inert = !!existing;
    undoBtn.disabled = clearBtn.disabled = !!existing || !history.length;
    dealBtn.textContent = retry ? 'Retry' : 'Deal';
    if (!payouts.currentUser() || (existing && !retry)) {
      panel.inert = dealBtn.disabled = true;
      statusEl.textContent = payouts.pending() ? 'Waiting for payout confirmation…'
        : 'Another hand is open. Leave this table and finish that hand first.';
      return;
    }
    wrap.querySelectorAll('.bj3-spot').forEach(el => {
      const amt = bets[el.dataset.spot];
      el.querySelector('strong').textContent = amt.toLocaleString();
      el.classList.toggle('has-stake', !!amt);
    });
    if (retry) {
      dealBtn.disabled = false;
      statusEl.textContent = 'Retry the original wager to confirm it.';
      return;
    }
    const v = validate(bets, cfg.betTypes, walletClient.getBalance() ?? 0, cfg.maxTotalBet);
    dealBtn.disabled = !v.ok;
    statusEl.textContent = !history.length ? 'Tap the felt or choose a bet' :
      v.ok ? 'Total ' + v.total.toLocaleString() : REASON_COPY[v.reason];
    statusEl.classList.toggle('bj3-err', !!history.length && !v.ok);
  }

  function place(id) {
    if (!canEdit()) return;
    const limit = cfg.betTypes[id].max;
    if (bets[id] + selectedDenom > limit) {
      statusEl.textContent = spotNames[id] + ' maximum ' + limit.toLocaleString(); return;
    }
    bets[id] += selectedDenom;
    placed[id].push(selectedDenom);
    history.push(id);
    stacks.add(id, selectedDenom);
    refreshBoard();
  }
  wrap.querySelectorAll('.bj3-spot').forEach(el => {
    el.addEventListener('click', () => place(el.dataset.spot));
  });
  const unbind = bindFelt(C.app, rig, L.feltY, (x, z) => {
    if (!canEdit()) return null;
    const id = baccarat ? baccaratHit(L, seatIdx, x, z) : blackjackHit(bj, seatIdx, x, z);
    return id && { id, label: spotNames[id] + '  + ' + selectedDenom.toLocaleString() };
  }, ({ id }) => place(id), wrap);
  undoBtn.addEventListener('click', () => {
    if (!canEdit()) return;
    const id = history.pop();
    if (!id) return;
    bets[id] -= placed[id].pop();
    stacks.removeTop(id);
    refreshBoard();
  });
  clearBtn.addEventListener('click', () => {
    if (!canEdit()) return;
    for (const id of Object.keys(bets)) { bets[id] = 0; placed[id].length = 0; }
    history.length = 0;
    stacks.clear();
    refreshBoard();
  });
  const resetBetsAfterRound = () => {   // 3D stacks were consumed by settle()
    for (const id of Object.keys(bets)) { bets[id] = 0; placed[id].length = 0; }
    history.length = 0;
    refreshBoard();
  };
  refreshBoard();

  // ---- session lifecycle ----
  let closed = false;
  let pendingHandResolve = null;   // resolves the in-flight playOneHand promise, if any
  const dealt = [];        // card meshes on the felt this round
  const markers = [];      // split-hand highlight decals

  function clearTableMeshes() {
    [...dealt, ...markers].forEach(C.cards.disposeProp);
    dealt.length = 0;
    markers.length = 0;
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
    unsubBalance(); unbind(); removeSeatGuide();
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
      resetBetsAfterRound();
    });
  });

  // ---- round flow ----
  const errCode = (err) => (err && (err.code || err.message)) || 'error';
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  function makeFlatCard(card, plan) {
    const mesh = C.cards.makeCard(card, 'red');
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
      document.body.appendChild(el);
    }
    return el;
  }

  async function startRound() {
    const existing = openRound();
    if (!payouts.currentUser() || (existing && (!canReplay(existing) || !matchesBoard(existing.bets)))) {
      refreshBoard(); return;
    }
    const v = validate(bets, cfg.betTypes, existing ? Infinity : walletClient.getBalance() ?? 0, cfg.maxTotalBet);
    if (!v.ok) { refreshBoard(); return; }
    // Freeze the stake and lock the board BEFORE the network round-trip —
    // spot/UNDO/CLEAR clicks during the await would make the played stake
    // differ from the debited one (free-chips race / lost-stake CLEAR).
    roundInFlight = true;
    wrap.classList.add('bj3-away');
    wrap.inert = true;
    const roundBets = { ...bets };
    let betRes = null;
    try {
      betRes = await walletClient.bet(table.gameId, Object.fromEntries(
        Object.entries(roundBets).filter(([, amount]) => amount > 0)));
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
      if (Object.keys(betRes.bets).some(key => !Object.hasOwn(bets, key))) throw new Error('unsupported-wager');
      restoreBets(betRes.bets);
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

    try { if (handKey) sessionStorage.setItem(handKey, roundId); } catch { /* private mode */ }
    if (rig.userData.shoe?.userData.remaining < 40) {
      await C.tableMotion.shuffle(C.app, rig, L, {
        alive: () => !closed, sound: true, status: text => { actionBar().textContent = text; },
      });
      if (closed) return;
    }
    const shoe = makeShoe(L.decks);
    // hands: [{cards, stake, isSplit, doubled, meshes}]
    const hands = [{ cards: [], stake: roundBets.main, isSplit: false, doubled: false, meshes: [] }];
    const dealerCards = [];
    const dealerMeshes = [];

    const dealPlayer = async (hand, handIdx, handCount, { sideways = false } = {}) => {
      const card = shoe.pop();
      hand.cards.push(card);
      const plan = planPlayerCard(seat, { hand: handIdx, hands: handCount, card: hand.cards.length - 1, sideways });
      const mesh = makeFlatCard(card, plan);
      hand.meshes.push(mesh);
      await dealTo(mesh, plan);
      return card;
    };
    const dealDealer = async () => {
      const card = shoe.pop();
      dealerCards.push(card);
      const plan = planDealerCard({ dealerSlots: bj.dealerSlots, fanDx: bj.fanDx }, dealerCards.length - 1);
      const mesh = makeFlatCard(card, plan);
      dealerMeshes.push(mesh);
      await dealTo(mesh, plan);
      return card;
    };

    // One card per occupied seat on each pass; this session owns one seat.
    // Preserve the configured European no-hole-card rules and payout math.
    for (const step of planInitialDeal([seatIdx])) {
      if (step.seat === null) await dealDealer();
      else await dealPlayer(hands[0], 0, 1);
      if (closed) return;
    }

    // Side bets resolve off the initial deal, paid/taken immediately.
    let sideRet = 0;
    await bj.dealerRig?.play(C.app, 'baccaratRest', { ms: 340 });
    if (closed) return;
    if (roundBets.perfectPair) {
      const r = perfectPairReturn(roundBets.perfectPair, hands[0].cards);
      sideRet += r;
      await stacks.settle('perfectPair',
        r === 0 ? 'lose' : 'win', Math.max(0, r - roundBets.perfectPair));
    }
    if (roundBets.twentyOnePlus3) {
      const r = twentyOnePlus3Return(roundBets.twentyOnePlus3, hands[0].cards[0], hands[0].cards[1], dealerCards[0]);
      sideRet += r;
      await stacks.settle('twentyOnePlus3',
        r === 0 ? 'lose' : 'win', Math.max(0, r - roundBets.twentyOnePlus3));
    }
    if (closed) return;

    if (isBlackjack(hands[0].cards)) {
      await runDealerAndSettle(hands, dealerCards, dealDealer, roundBets, sideRet);
      return;
    }
    await playHands(hands, dealPlayer, roundBets, sideRet, dealerCards, dealDealer);
  }

  async function playHands(hands, dealPlayer, roundBets, sideRet, dealerCards, dealDealer) {
    for (let hi = 0; hi < hands.length; hi++) {
      // Complete the first split hand before dealing the next hand's second
      // card, so a player cannot act with advance knowledge of that draw.
      if (hands[hi].cards.length === 1) {
        await dealPlayer(hands[hi], hi, hands.length);
        if (closed) return;
      }
      await playOneHand(hands, hi, dealPlayer, roundBets, dealerCards);
      if (closed) return;
    }
    document.getElementById('bjActions')?.remove();
    const anyLive = hands.some((h) => handValue(h.cards).total <= 21);
    if (anyLive) await runDealerAndSettle(hands, dealerCards, dealDealer, roundBets, sideRet);
    else await settleRound(hands, dealerCards, roundBets, sideRet);
  }

  function playOneHand(hands, hi, dealPlayer, roundBets, dealerCards) {
    return new Promise((resolve, reject) => {
      const hand = hands[hi];
      const el = actionBar();
      let acting = false;
      // Retire controls synchronously. A second split hand can take over
      // a second to arrive and must never revive the preceding hand.
      const finish = error => {
        if (pendingHandResolve !== finish) return;
        pendingHandResolve = null;
        acting = true;
        el.remove();
        if (error) reject(error);
        else resolve();
      };
      pendingHandResolve = finish;
      const render = () => {
        if (closed || pendingHandResolve !== finish) return;
        acting = false;
        const hv = handValue(hand.cards);
        bj.dealerRig?.lookAt(C.app, toWorld(bj.spotLocal(seatIdx, hi === 0 ? 'main' : 'main2')));
        const label = hands.length > 1 ? `HAND ${hi + 1}/${hands.length}` : 'YOU';
        const dv = handValue(dealerCards).total;
        el.innerHTML = `<span class="bj3-total">${label}: ${hv.total}${hv.soft ? ' (soft)' : ''} · DEALER: ${dv}</span>`;
        const mk = (txt, cls, fn, disabled = false) => {
          const b = document.createElement('button');
          b.type = 'button'; b.className = cls; b.textContent = txt; b.disabled = disabled;
          b.addEventListener('click', async () => {
            if (acting || closed || pendingHandResolve !== finish || !b.isConnected) return;
            acting = true;
            try { await fn(); } catch (err) { finish(err); }
          });
          el.appendChild(b);
          return b;
        };
        mk('HIT', 'bj3-gold', onHit);
        mk('STAND', 'bj3-dim', finish);
        const bal = walletClient.getBalance() ?? 0;
        if (hand.cards.length === 2 && !hand.isSplit && !hand.doubled)
          mk('DOUBLE', 'bj3-dim', onDouble, bal < roundBets.main);
        if (hand.cards.length === 2 && !hand.isSplit && hands.length === 1 && canSplit(hand.cards))
          mk('SPLIT', 'bj3-dim', onSplit, bal < roundBets.main);
      };

      const onHit = async () => {
        await dealPlayer(hand, hi, hands.length);
        if (closed) return finish();
        if (handValue(hand.cards).total > 21) return finish();
        render();
      };

      const onDouble = async () => {
        if (!payouts.owns(roundId)) throw new Error('round-changed');
        try {
          await walletClient.topUp(table.gameId, { main: roundBets.main });
        } catch (err) {
          if (closed) return;
          C.app.banner('Double unavailable', REASON_COPY[errCode(err)] || 'Try hit or stand.', 2000);
          render();
          return;
        }
        if (closed) return finish();
        hand.doubled = true;
        hand.stake += roundBets.main;
        // double is only offered on the unsplit hand, so the spot is 'main';
        // board bet totals intentionally stay as-placed (wallet + 3D change)
        placed.main.forEach((v) => stacks.add('main', v));
        await dealPlayer(hand, hi, hands.length, { sideways: true });
        finish();                                               // double = exactly one card
      };

      const onSplit = async () => {
        if (!payouts.owns(roundId)) throw new Error('round-changed');
        try {
          await walletClient.topUp(table.gameId, { main: roundBets.main });
        } catch (err) {
          if (closed) return;
          C.app.banner('Split unavailable', REASON_COPY[errCode(err)] || 'Try hit or stand.', 2000);
          render();
          return;
        }
        if (closed) return finish();
        // second hand takes the second card; re-home both card meshes
        const moved = hand.cards.pop();
        const movedMesh = hand.meshes.pop();
        hands.push({ cards: [moved], stake: roundBets.main, isSplit: true, doubled: false, meshes: [movedMesh] });
        hand.isSplit = true;
        const p0 = planPlayerCard(seat, { hand: 0, hands: 2, card: 0 });
        const p1 = planPlayerCard(seat, { hand: 1, hands: 2, card: 0 });
        C.tween.to(hand.meshes[0].position, { x: toWorld(p0.pos)[0], z: toWorld(p0.pos)[2] }, 320, 'outCubic');
        C.tween.to(movedMesh.position, { x: toWorld(p1.pos)[0], z: toWorld(p1.pos)[2] }, 320, 'outCubic');
        placed.main.forEach((v) => stacks.add('main2', v));     // second hand's equal bet
        await wait(380);
        if (closed) return finish();
        // Deal and play this hand first; playHands supplies the next hand's
        // second card only after this hand stands or busts.
        await dealPlayer(hand, 0, 2);
        if (closed) return finish();
        render();
      };

      render();
    });
  }

  async function runDealerAndSettle(hands, dealerCards, dealDealer, roundBets, sideRet) {
    await C.app.glideTo(poses.dealer.pos, poses.dealer.look, 700);
    if (closed) return;
    bj.dealerRig?.lookAt(C.app, toWorld([0, 0.95, 0.16]));
    // live points readout while the dealer draws (no buttons)
    const yourTotals = hands.map(h => handValue(h.cards).total).join(' / ');
    const showTotals = () => {
      actionBar().innerHTML = `<span class="bj3-total">YOU: ${yourTotals} · DEALER: ${handValue(dealerCards).total}</span>`;
    };
    showTotals();
    // European: dealer completes the hand now (draws to 17, stands on all 17s)
    while (handValue(dealerCards).total < 17) {
      // eslint-disable-next-line no-await-in-loop
      await dealDealer();
      if (closed) return;
      showTotals();
      // eslint-disable-next-line no-await-in-loop
      await wait(260);
      if (closed) return;   // sign-out during the pause — don't deal onto a cleared felt
    }
    await settleRound(hands, dealerCards, roundBets, sideRet);
  }

  async function settleRound(hands, dealerCards, roundBets, sideRet) {
    const rets = hands.map((h) => settleMain(h, dealerCards));
    const returns = hands.map(({ stake }, index) => ({ stake, paid: rets[index], id: index ? 'main2' : 'main' }));
    return finishRound(settleTitle(hands, rets, dealerCards), returns, sideRet,
      roundBets.perfectPair + roundBets.twentyOnePlus3);
  }

  async function finishRound(title, returns, sideRet, sideStake = 0) {
    const gross = returns.reduce((sum, item) => sum + item.paid, sideRet);
    payouts.remember(roundId, gross);
    try { if (handKey) sessionStorage.removeItem(handKey); } catch { /* private mode */ }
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
      for (const { id, stake, paid } of returns) {
        if (closed) return;
        const outcome = paid === 0 ? 'lose' : paid === stake ? 'push' : 'win';
        await stacks.settle(id, outcome, Math.max(0, paid - stake));
      }
    };
    const settlement = payHands().catch(error => {
      console.error('[card-table] visual payout', error);
      if (!closed) { stacks.disposeAll(); stacks = createStacks(); }
    });
    document.getElementById('bjActions')?.remove();
    const sub = payoutFailed
      ? 'Payout retry pending — it will be re-sent automatically.'
      : gross > 0 ? `Returned ${gross.toLocaleString()} chips` : 'No return';
    const stake = returns.reduce((total, item) => total + item.stake, sideStake);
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
    await C.app.glideTo(poses.seated.pos, poses.seated.look, 730, { eyeY });
    if (closed) return;
    roundInFlight = false;
    resetBetsAfterRound();
    wrap.classList.remove('bj3-away'); wrap.inert = false;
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
  const arrival = closeUp
    ? C.app.glideTo(toWorld([0.075, 0, focus + 0.76 * distance]), toWorld([0, 0.76, focus]), 1050,
      { eyeY: 0.93 + 0.65 * distance })
    : atSeat(1050);
  const prepare = async () => {
    await Promise.all([arrival, bac?.claim?.()]);
    if (closed) return;
    statusEl.textContent = 'Shuffling…';
    await C.tableMotion.shuffle(C.app, rig, L, {
      sound: true, alive: () => !closed, status: text => { statusEl.textContent = text; },
    });
  };
  prepare().catch(error => console.error('[card-table] shuffle', error)).finally(async () => {
    if (closed) return;
    if (closeUp) {
      statusEl.textContent = 'Taking your seat…';
      await atSeat(850);
    }
    if (!closed) { wrap.classList.remove('bj3-preparing'); ready = true; refreshBoard(); }
  });

  const existing = openRound();
  if (existing && !existing.pending) {
    const pending = payouts.pending();
    let abandoned = false;
    try {
      abandoned = !baccarat && handKey && sessionStorage.getItem(handKey) === existing.roundId;
    } catch { /* unknown open rounds stay locked */ }
    if (pending || abandoned) {
      const gross = pending?.gross ?? 0;
      payouts.pay(existing.roundId, gross)
        .then(() => {
          if (closed || !payouts.currentUser()) return;
          if (pending) C.app.banner('Round settled', `Returned ${gross.toLocaleString()} chips.`, 2400);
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
