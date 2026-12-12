// =====================================================
// EMBED-3D BRIDGE — 3D lobby integration (?embed=3d)
// =====================================================
// When the game runs inside the 3D lobby's bottom-sheet iframe
// (calculator/lobby-3d/roulette-live.js), this bridge mirrors the game into
// the 3D scene over same-origin postMessage. The game keeps FULL authority
// over bets, RNG and the shared server wallet; the lobby only visualizes:
//
//   out: { source:'cg-roulette', type:'bets', bets, total }  — after every bet change
//   out: { source:'cg-roulette', type:'spin', result }       — spin locked, result pre-decided
//   in:  { source:'cg-lobby',    type:'reveal' }             — 3D ball landed → settle round
//
// The `embed-3d` class on <html> (set by the inline head snippet before
// first paint) scopes css/embed-3d.css, which strips the page down to the
// betting surface: the 3D scene provides the wheel, stats and history.

(function () {
    if (!document.documentElement.classList.contains('embed-3d')) return;

    const ORIGIN = window.location.origin;
    const post = (msg) => window.parent.postMessage({ source: 'cg-roulette', ...msg }, ORIGIN);

    // The compact iframe can be shorter than a single popup. Let the dealer
    // present rejections above the 3D felt, in either betting layout.
    window.showBetError = (message, code) => {
        post({ type: 'bet-error', message, insufficient: code === 'insufficient-balance' });
    };

    // Every bet mutation (place/remove/clear/undo/double/repeat/call bets,
    // and the post-settlement clear) funnels through renderPlacedChips.
    const origRenderPlacedChips = window.renderPlacedChips;
    window.renderPlacedChips = function (...args) {
        const out = origRenderPlacedChips.apply(this, args);
        try {
            post({ type: 'bets', bets: getAllBets(), total: getTotalWagered() });
        } catch (err) {
            console.warn('[embed-3d] bets bridge failed:', err);
        }
        return out;
    };

    // The 3D wheel replaces the 2D wheel animation: report the (pre-decided)
    // result, hold the game in SPINNING until the lobby's ball lands, then
    // run the normal settlement callback.
    window.animateWheelSpin = function (spinData, onComplete) {
        let done = false, timer;
        const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            window.removeEventListener('message', onMsg);
            onComplete();
        };
        const onMsg = (ev) => {
            if (ev.origin !== ORIGIN || ev.source !== window.parent) return;
            const d = ev.data;
            if (!d || d.source !== 'cg-lobby') return;
            if (d.type === 'reveal') finish();
            if (d.type === 'presenting') {
                clearTimeout(timer);
                timer = setTimeout(finish, 20000);
            }
        };
        window.addEventListener('message', onMsg);
        post({ type: 'spin', result: spinData.result });
        // An interrupted lobby must not strand the round.
        timer = setTimeout(finish, 20000);
    };

    // Skip-100 ("simulate casino history") records spins via recordSpinOnly —
    // forward each one so the 3D tote board carries the same real records as
    // the 2D stats panel. Real bet spins are NOT forwarded here: they reach
    // the board when the 3D ball lands (the 'spin' message above).
    const origRecordSpinOnly = window.recordSpinOnly;
    window.recordSpinOnly = function (result) {
        const out = origRecordSpinOnly.apply(this, arguments);
        try {
            post({ type: 'stat-spin', result });
        } catch (err) {
            console.warn('[embed-3d] stat bridge failed:', err);
        }
        return out;
    };

    // Both racetracks use one range, owned by the game like the selected chip.
    const { minNeighbours, maxNeighbours } = NEIGHBOUR_BET_CONFIG;
    const ranges = Array.from({ length: maxNeighbours - minNeighbours + 1 }, (_, i) => i + minNeighbours);

    // Accept only a cell the current European grid or racetrack exposes.
    // The game remains the sole owner of the selected chip, limits and debit.
    window.addEventListener('message', ev => {
        if (ev.origin !== ORIGIN || ev.source !== window.parent || !window.rouletteWallet) return;
        const d = ev.data;
        if (!d || d.source !== 'cg-lobby') return;
        if (d.type === 'layout') {
            document.documentElement.classList.toggle('felt-mode', !!d.compact);
            if (d.compact) post({ type: 'neighbour-range', range: getNeighbourRange(), ranges });
            if (!d.compact && d.track && !isRacetrackModeActive()) handleViewToggle();
            if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
            return;
        }
        if (!document.documentElement.classList.contains('felt-mode')) return;
        if (d.type === 'neighbour-range' && ranges.includes(d.range)) {
            setNeighbourRange(d.range);
            return;
        }
        if (d.type !== 'felt-bet' || isRouletteWalletBusy() || window.rouletteWalletRefreshing
            || getGamePhase() !== GAME_PHASES.BETTING) return;
        if (d.betType === 'call') {
            if (['tiers', 'orphelins', 'voisins'].includes(d.betValue)) handleCallBetClick(d.betValue);
            return;
        }
        if (d.betType === 'neighbour') {
            const number = getRouletteConfig().wheelSequence.find(n => String(n) === d.betValue);
            if (Number.isInteger(number)) handleNeighbourBetClick(number);
            return;
        }
        const cells = document.querySelectorAll('#bettingTable [data-bet-type]');
        const match = Array.from(cells).find(cell => cell.dataset.betType === d.betType && cell.dataset.betValue === d.betValue);
        if (match) handleBetPlacement(d.betType, d.betValue);
    });

    document.addEventListener('roulette:ready', () => post({ type: 'ready' }));
    post({ type: 'hello' });
})();
