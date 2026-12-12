// Native three-zone baccarat. The side bets remain available in the
// full-page game. Rules and roads use the floor's four-deck shoe.
export const baccaratSpots = { player: 'Player', tie: 'Tie', banker: 'Banker' };

export function validateBaccarat(bets, limits, balance, cap) {
  let total = 0;
  for (const [key, value] of Object.entries(bets)) {
    if (value === 0) continue;
    if (!Object.hasOwn(baccaratSpots, key) || !Number.isSafeInteger(value)
      || value < limits[key].min || value > limits[key].max) return { ok: false, reason: key + '-range' };
    total += value;
  }
  if (!total) return { ok: false, reason: 'empty' };
  if (total > cap) return { ok: false, reason: 'table-max' };
  if (total > balance) return { ok: false, reason: 'balance' };
  return { ok: true, total };
}

export function baccaratReturns(bets, outcome) {
  const winner = { P: 'player', T: 'tie', B: 'banker' }[outcome];
  const returns = [];
  for (const id of Object.keys(baccaratSpots)) {
    const stake = bets[id];
    if (!stake) continue;
    // Match game-mode's integer wallet rounding, including half-chip banker wins.
    const paid = id === winner ? Math.round(stake * { player: 200, tie: 900, banker: 195 }[id] / 100)
      : outcome === 'T' ? stake : 0;
    returns.push({ id, stake, paid });
  }
  return returns.sort((a, b) => a.paid - b.paid);
}

export function baccaratHit(L, seat, x, z) {
  const u = x / L.feltRx, v = z / L.feltRz;
  if (Math.abs(Math.atan2(v, u) * 180 / Math.PI - L.seatAngles[seat]) > L.betHalfAngle) return null;
  const f = Math.hypot(u, v);
  return Object.keys(L.betBands).find(key => {
    const [inner, outer] = L.betBands[key];
    return f >= inner && f <= outer;
  }) || null;
}

export function baccaratSession(C, table) {
  const L = C.layouts.baccarat, bac = table.userData.bac;
  const shoe = C.baccaratRoads.buildShoe(Math.random, L.decks);
  let index = 0;
  async function deal(bets, cards, alive, totals, onResult = () => {}) {
    const newShoe = shoe.length - index < 20;
    if (newShoe) {
      shoe.splice(0, shoe.length, ...C.baccaratRoads.buildShoe(Math.random, L.decks));
      index = 0;
    }
    // Baccarat has no player decisions. Record the complete return before
    // even the first animation so a reload during a shuffle can recover it.
    const round = C.baccaratRoads.playRound(() => shoe[index++]);
    const title = { P: 'Player wins', B: 'Banker wins', T: 'Tie' }[round.outcome];
    const result = { title, returns: baccaratReturns(bets, round.outcome) };
    onResult(result);
    if (newShoe) {
      bac.resetBoard();
      await C.tableMotion.shuffle(C.app, table, L, { status: totals, alive, sound: true });
      if (!alive()) return;
    }
    const running = { player: 0, banker: 0 };
    for (const step of L.dealSequence(round)) {
      const mesh = C.cards.makeCard(step.card, 'red');
      cards.push(mesh);
      await C.baccaratMotion.deal(C.app, table, mesh, step, { durationScale: 0.78, sound: true });
      if (!alive()) return;
      const r = step.card.r;
      running[step.hand] = (running[step.hand] + (r === 14 ? 1 : r < 10 ? r : 0)) % 10;
      totals('Player ' + running.player + '  ·  Banker ' + running.banker);
    }
    await C.baccaratMotion.rest(C.app, bac.dealerRig);
    if (!alive()) return;
    bac.pushRound(round);
    return result;
  }
  return { deal };
}
