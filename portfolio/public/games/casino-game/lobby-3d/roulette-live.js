// roulette-live.js — in-place roulette play at a 3D floor table.
//
// Flow: the sit-down card's "Play at this table" opens a bottom-sheet iframe
// running the REAL 2D roulette game in embed mode (?embed=3d — see
// roulette/js/embed-3d.js). The game keeps full authority over bets, RNG and
// the shared server wallet; this module only mirrors it into the 3D scene:
//   bets message  → chip stacks on the printed felt (roulette-map.js)
//   spin message  → camera turns to the wheel, the real 3D wheel spins and
//                   the ball lands on the game's pre-decided result
//   ball landed   → result appended to the board, then the dealer collects,
//                   sorts and pays before the game reopens betting.
import { bindFelt } from './felt-input.js';
import { betSpots, boardStats, EU_WHEEL, rouletteHit, settlementSpots } from './roulette-map.js';
import { bannerSub, resultSpeech } from './roulette-call.js';

let active = null;
const NO_FUNDS = 'Not enough money.';

export function rouletteShortfall(tableId) {
  const C = globalThis.CASINO;
  const rig = C.floor.rouletteRigs?.get(tableId);
  if (!C.app.REDUCED) rig?.userData.dealerRig?.play?.(C.app, 'headShake');
  C.sound?.say?.(NO_FUNDS);
}

export const rouletteLiveActive = () => !!active;
export const rouletteSpinning = () => !!(active && active.spinning());

export function closeRouletteLive() {
  active?.close();
}

// The iframe has its own wallet client. A purchase in the lobby must ask it
// to reread the shared server wallet without reopening the table.
export function refreshRouletteWallet() {
  if (!active) return false;
  active.refreshWallet();
  return true;
}

export function openRouletteLive({ table }) {
  if (active) return active;
  const C = globalThis.CASINO;
  const rig = C.floor.rouletteRigs && C.floor.rouletteRigs.get(table.id);
  const G = C.floor.ROULETTE_FELT;
  if (!rig || !G) {
    // no 3D rig for this table — fall back to the full game page
    window.location.href = table.href;
    return null;
  }

  C.music?.duck(true);   // live session: music sits back behind the dealer
  C.sound?.preloadDealer?.();

  const toWorld = (x, y, z) => rig.localToWorld(new THREE.Vector3(x, y, z)).toArray();
  // The westmost table's player side runs close to the wall — keep camera
  // poses inside the walkable floor rect.
  const floorRect = C.floorplan.WALK_RECTS.find((r) => r.id === 'floor');
  const clampWest = (p) => { p[0] = Math.max(p[0], floorRect.x0 + 0.3); return p; };
  // Keep the sorter and the matching stacks beside the wheel in the
  // same shot. Pull back on portrait screens to include the outer lanes.
  const bankRange = Math.max(1, 0.74 / (C.app.camera?.aspect || 1));
  const poses = {
    // player side of the printed layout, looking across the whole felt
    betting: { pos: clampWest(toWorld(0.12, 0, 1.87)), look: toWorld(0.12, 0.7, 0.18), eyeY: 2.27 },
    launch: { pos: clampWest(toWorld(-1.58, 0, 1.50)), look: toWorld(-2.22, 1.02, -0.23), eyeY: 1.93 },
    bank: { pos: clampWest(toWorld(-1.52 + 0.24 * bankRange, 0, -0.47 + 0.60 * bankRange)),
      look: toWorld(-1.52, 0.86, -0.47), eyeY: 0.86 + 0.69 * bankRange },
    settle: { pos: clampWest(toWorld(-0.1, 0, 2.1)), look: toWorld(-0.1, 0.94, 0.02), eyeY: 2.04 },
    // overhead wheel shot: the camera rises over the table edge beside the
    // bowl and looks steeply down at its centre, so the number ring and the
    // counter-rotating ball read clearly during the whole spin (the old
    // eye-height side pose showed the wheel edge-on)
    wheel: { pos: clampWest(toWorld(-2.21, 0, 0.66)), look: toWorld(-2.35, 0.92, 0.18), eyeY: 2.56 },
  };

  const frame = (pose, ms) => C.app.glideTo(pose.pos, pose.look, ms, { eyeY: pose.eyeY });
  const quicknav = document.getElementById('quicknav');
  if (quicknav) quicknav.hidden = true;
  const wrap = document.createElement('div');
  wrap.id = 'rouletteLive';
  wrap.innerHTML = `
    <div class="rl-bar">
      <span class="rl-title"><span>${(table.tierName || '').toUpperCase()} ROULETTE · </span>${table.limitsText || ''}</span>
      <span class="rl-status" aria-live="polite"></span>
      <label class="rl-neighbours" hidden><span>Neighbours</span>
        <select aria-label="Wheel neighbours on each side"></select>
      </label>
      <button type="button" class="rl-layout" hidden>All bets</button>
      <button type="button" class="rl-leave">Leave table</button>
    </div>
    <iframe class="rl-frame" title="Roulette betting table"
      src="../roulette/index.html?stake=${encodeURIComponent(table.key)}&embed=3d"></iframe>`;
  document.body.appendChild(wrap);
  const iframe = wrap.querySelector('iframe');
  const status = wrap.querySelector('.rl-status');
  const feltHint = 'Tap the grid or racetrack';
  const postToGame = (msg) => {
    iframe.contentWindow && iframe.contentWindow.postMessage({ source: 'cg-lobby', ...msg }, window.location.origin);
  };

  // A world-space speech bubble is cropped by the betting camera. Keep
  // one accessible caption in view without stealing the next tap.
  const notice = document.createElement('div');
  notice.className = 'rl-dealer';
  notice.setAttribute('role', 'alert');
  notice.hidden = true;
  notice.innerHTML = '<strong>Dealer</strong> <span></span>';
  document.body.appendChild(notice);
  let noticeTimer, speaking = false;
  function clearNotice() {
    clearTimeout(noticeTimer);
    notice.hidden = true;
    speaking = false;
  }
  function dealerNotice({ message, insufficient }) {
    if (typeof message !== 'string') return;
    notice.querySelector('span').textContent = insufficient ? `${NO_FUNDS} ${message}` : message;
    notice.hidden = false;
    if (insufficient && !speaking) {
      speaking = true;
      rouletteShortfall(table.id);
    }
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(clearNotice, 3500);
  }

  let lastBets = null;
  let spinning = false;
  let closed = false;
  let walletRefreshPending = false;
  const refreshWallet = () => {
    if (closed) return;
    walletRefreshPending = true;
    postToGame({ type: 'wallet-refresh' });
  };

  // REAL tote-board records: fresh (empty) on every session, fed by this
  // table's live spins AND the embedded game's Skip-100 simulations, with
  // the 2D game's own stats semantics (boardStats). The last session's
  // records stay on the board after leaving; sitting down again resets it.
  const sessionSpins = [];
  const pushSpin = (n) => {
    sessionSpins.push(n === '00' ? 0 : Number(n) || 0);
    rig.userData.setBoardStats(boardStats(sessionSpins, EU_WHEEL));
  };
  rig.userData.setBets([]);
  rig.userData.setBoardStats(null);   // fresh board on entry

  async function runSpin(result) {
    if (spinning || closed) return;
    clearNotice();
    spinning = true;
    status.textContent = 'No more bets — spinning…';
    wrap.classList.add('rl-hidden');
    await frame(poses.launch, 930);
    if (closed) return;
    await rig.userData.spinTo(result, {
      onLaunch: () => { if (!closed && !C.app.REDUCED) frame(poses.wheel, 1050); },
      // The dealer makes the call, and the hand signal with it, once the
      // ball is running.
      onClose: () => { if (!closed) C.sound?.sayNoMoreBets(); },
    });
    if (closed) return;
    pushSpin(result);
    C.app.banner(String(result), bannerSub(result), 2000);   // zero is neither even nor odd
    C.sound?.say(resultSpeech(result));
    rig.userData.dealerRig?.speak?.(C.app, resultSpeech(result));

    // dealer marks the number, sweeps losers, pays winners — camera on the felt
    await frame(poses.settle, 920);
    if (closed) return;
    await rig.userData.placeDolly(result);
    if (closed) return;
    if (lastBets) {
      let atBank = false;
      const showBank = message => {
        if (closed) return;
        status.textContent = message;
        if (atBank) return;
        atBank = true;
        frame(poses.bank, 580);
      };
      const showFelt = () => {
        if (closed || !atBank) return;
        atBank = false;
        frame(poses.settle, 740);
      };
      await rig.userData.settleBets({
        ...settlementSpots(C.rouletteCover.splitByOutcome(lastBets, result), G),
        onSort: () => showBank('Returning chips by colour…'),
        onBank: () => showBank('Counting the payout…'),
        onPush: showFelt,
      });
      if (closed) return;
      showFelt(); // With no winning bets, there was no payout to follow.
    }
    await rig.userData.liftDolly();
    if (closed) return;
  }

  // A long walk to settle several groups must not race the iframe's
  // disconnect fallback. Keep its watchdog alive only while presenting.
  async function present(result) {
    if (spinning || closed) return;
    const heartbeat = setInterval(() => { if (!closed) postToGame({ type: 'presenting' }); }, 5000);
    try {
      await runSpin(result);
    } catch (error) {
      console.error('[roulette] interrupted animation', error);
      rig.userData.cancelSpin?.();
    } finally {
      clearInterval(heartbeat);
      if (!closed) {
        postToGame({ type: 'reveal' });
        await frame(poses.betting, 720);
        wrap.classList.remove('rl-hidden');
        status.textContent = compact ? feltHint : '';
        spinning = false;
      }
    }
  }

  let compact = false, ready = false;
  const toggle = wrap.querySelector('.rl-layout');
  const neighbours = wrap.querySelector('.rl-neighbours');
  const range = neighbours.querySelector('select');
  range.onchange = () => postToGame({ type: 'neighbour-range', range: Number(range.value) });
  function setCompact(value) {
    compact = value;
    neighbours.hidden = true; // the full picker may have changed the range
    toggle.textContent = compact ? 'All bets' : 'Use 3D felt';
    toggle.setAttribute('aria-expanded', String(!compact));
    wrap.classList.toggle('rl-compact', compact);
    status.textContent = compact ? feltHint : '';
    postToGame({ type: 'layout', compact });
  }
  toggle.onclick = () => setCompact(!compact);
  const unbind = bindFelt(C.app, rig, 0.86, (x, z) => {
    if (!ready || !compact || spinning) return null;
    const spot = rouletteHit(x, z, G, Number(range.value));
    return spot?.type === 'neighbour' && neighbours.hidden ? null : spot;
  }, spot => {
    postToGame({ type: 'felt-bet', betType: spot.type, betValue: spot.value });
  }, wrap);

  let lastBetTotal = 0;
  const onMsg = (ev) => {
    if (ev.origin !== window.location.origin || ev.source !== iframe.contentWindow) return;
    const d = ev.data;
    if (!d || d.source !== 'cg-roulette') return;
    if (d.type === 'ready') {
      ready = true; toggle.hidden = false;
      setCompact(true);
    } else if (d.type === 'neighbour-range' && compact && Array.isArray(d.ranges)) {
      if (!range.options.length) {
        for (const n of d.ranges) {
          const option = document.createElement('option');
          option.value = n;
          option.textContent = '±' + n + ' · ' + (2 * n + 1) + ' chips';
          range.appendChild(option);
        }
      }
      range.value = d.range;
      neighbours.hidden = !range.value;
    } else if (d.type === 'wallet-refresh-ready') {
      // A purchase may complete while the iframe's module imports load.
      if (walletRefreshPending) postToGame({ type: 'wallet-refresh' });
    } else if (d.type === 'wallet-refreshed') {
      walletRefreshPending = false;
      if (d.ok) clearNotice();
    } else if (d.type === 'bet-error') {
      dealerNotice(d);
    } else if (d.type === 'bets') {
      lastBets = d.bets;
      rig.userData.setBets(betSpots(d.bets, G));
      if (typeof d.total === 'number') {
        if (d.total > 0) clearNotice();
        if (d.total > lastBetTotal) C.sound?.play('chip');
        else if (d.total === 0 && lastBetTotal > 0) C.sound?.play('chipSweep');
        lastBetTotal = d.total;
      }
    } else if (d.type === 'spin') present(d.result);
    else if (d.type === 'stat-spin') pushSpin(d.result);   // Skip-100 simulated history
  };
  window.addEventListener('message', onMsg);

  function close() {
    if (closed) return;
    closed = true;
    C.sound?.stopVoice?.();
    rig.userData.cancelSpin?.();
    window.removeEventListener('message', onMsg);
    unbind();
    rig.userData.setSeated?.(false);
    if (quicknav) quicknav.hidden = false;
    clearNotice();
    notice.remove();
    wrap.remove();
    rig.userData.setBets([]);
    C.app.tableBusy = null;
    C.app.inputLocked = false;
    C.music?.duck(false);
    active = null;
    const a = C.world.anchorById(table.id);
    if (a) C.app.goToAnchor(a);
  }
  wrap.querySelector('.rl-leave').addEventListener('click', () => { if (!spinning) close(); });

  C.app.tableBusy = () => spinning;
  C.app.inputLocked = true;
  rig.userData.setSeated?.(true);
  frame(poses.betting, 1100)
    .then(() => { if (!closed) rig.userData.buyIn(); });

  active = { close, tableId: table.id, spinning: () => spinning, refreshWallet };
  return active;
}
