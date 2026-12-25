/* Complete pieces of casino work for frame-by-frame review, built from the
   same tables and actions as the floor. Shared by frame-review.html and the
   node audit, so a defect found in one can be looked at in the other. */
import { planPlayerCard, planDealerCard, planInitialDeal } from '../blackjack-live.js';
import { cutRemaining } from '../blackjack-rules.js';
import { buildLesson } from '../uth-lesson.js';
import { betSpots, settlementSpots } from '../roulette-map.js';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export const GAMES = {
  blackjack: ['deal', 'hits', 'split', 'bust', 'wagers', 'collect', 'cutcard', 'shuffle'],
  baccarat: ['deal', 'wagers', 'collect', 'shuffle'],
  uth: ['shuffle', 'deal', 'board', 'showdown', 'settle', 'collect', 'losses', 'fold'],
  roulette: ['clockwise', 'counter', 'farRow'],
  gestures: ['talk', 'nod', 'headShake', 'wave', 'clearHands', 'noMoreBets', 'walk', 'look'],
  cashier: ['buyIn', 'cashOut'],
  bar: ['old-fashioned', 'martini', 'highball'],
};

// Everything on the floor is added to one scene and torn down with it.
export function mount(C, app, game, seed) {
  const T = globalThis.THREE ?? C.THREE;
  let root, dealer;
  if (game === 'gestures') {
    root = new T.Group();
    dealer = C.assets.makeDealer({ seed });
    root.add(dealer);
    dealer.userData.idle(app);
  } else if (game === 'cashier' || game === 'bar') {
    root = game === 'bar' ? C.floor.buildBarStation({ app, standalone: true }) : C.floor.buildCashierStation({ app, standalone: true });
  } else {
    root = C.floor.tables[game]({ withDealer: true, dealerSeed: seed, accent: '#cfb781' });
  }
  app.scene.add(root);
  root.updateMatrixWorld(true);
  if (!dealer) root.traverse(o => { if (!dealer && o.userData.rig) dealer = o; });
  return { root, dealer, rig: dealer?.userData.rig };
}

// `mark(name)` labels the frames that follow.
export async function perform(C, app, game, part, stage, mark = () => {}) {
  const T = globalThis.THREE ?? C.THREE;
  const { root: table, rig } = stage;
  const world = p => table.localToWorld(new T.Vector3(...p)).toArray();
  const state = (stage.state ??= { cards: [] });
  const layout = C.layouts[game];
  const collect = async () => {
    if (!state.cards.length) return;
    mark(part + ':collect');
    await C.tableMotion.collect(app, table, state.cards, layout);
    if (game === 'baccarat') await C.baccaratMotion.rest(app, rig);
    state.cards.splice(0).forEach(C.cards.disposeProp);
  };

  if (game === 'blackjack') {
    const pitch = async (seat, plan, card) => {
      const mesh = C.cards.makeCard(card, 'red');
      mesh.userData.seat = seat;
      mesh.name = 'card s' + seat + '#' + state.cards.length;
      state.cards.push(mesh);
      await C.tableMotion.pitch(app, table, mesh, plan.pos, { spin: plan.spin });
      return mesh;
    };
    const player = (seat, options) => planPlayerCard({ ...layout.seat, angle: table.userData.bj.seatAngle(seat), feltY: layout.feltY }, options);
    const rest = () => rig.play(app, 'blackjackRest', {});
    if (part === 'deal') {
      for (const { seat, card } of planInitialDeal([0, 1, 2, 3, 4, 5])) {
        mark('deal:' + (seat === null ? 'dealer' : 'seat ' + (seat + 1)));
        await pitch(seat, seat === null ? planDealerCard(layout, card) : player(seat, { card }), { r: 2 + (seat ?? 6) + card, s: card });
      }
      mark('deal:rest');
      return rest();
    }
    if (part === 'hits') {
      for (const seat of [5, 2, 0]) for (const card of [2, 3]) {
        mark('hit:seat ' + (seat + 1));
        await pitch(seat, player(seat, { card, sideways: seat === 2 && card === 3 }), { r: 3 + card, s: 1 });
      }
      for (const i of [1, 2, 3]) { mark('dealer draw ' + i); await pitch(null, planDealerCard(layout, i), { r: 3 + i, s: 3 }); }
      mark('hit:rest');
      return rest();
    }
    if (part === 'collect') return collect();
    if (part === 'split' || part === 'bust') await collect();
    if (part === 'split') {
      for (const seat of [5, 3, 0]) {
        const pair = [];
        for (const card of [0, 1]) { mark('split:deal'); pair.push(await pitch(seat, player(seat, { card }), { r: 8, s: card })); }
        await rest();
        mark('split:seat ' + (seat + 1));
        await C.tableMotion.split(app, table, pair.map((mesh, hand) => ({ mesh, pos: player(seat, { hand, hands: 2 }).pos })));
      }
      return collect();
    }
    if (part === 'bust') {
      for (const seat of [4, 1]) {
        for (const card of [0, 1, 2]) { mark('bust:deal'); await pitch(seat, player(seat, { card }), { r: 9, s: card }); }
        await rest();
        await collect();
      }
      return;
    }
    if (part === 'cutcard') {
      const shoe = table.userData.shoe.userData;
      const left = shoe.remaining;
      shoe.setCutRemaining(left);
      mark('cut card');
      await C.shoeMotion.removeCutCard(app, table);
      return rest();
    }
  }
  if (game === 'baccarat' && part === 'deal') {
    const shoe = [{ r: 4, s: 0 }, { r: 3, s: 1 }, { r: 14, s: 2 }, { r: 14, s: 3 }, { r: 2, s: 1 }, { r: 4, s: 2 }];
    const round = C.baccaratRoads.playRound(() => shoe.shift());
    for (const step of layout.dealSequence(round)) {
      const mesh = C.cards.makeCard(step.card, 'red');
      mesh.name = step.hand + ' ' + (step.index + 1);
      state.cards.push(mesh);
      mark('deal:' + mesh.name);
      await C.baccaratMotion.deal(app, table, mesh, step);
    }
    mark('deal:rest');
    return C.baccaratMotion.rest(app, rig);
  }
  if (game === 'baccarat' && part === 'collect') return collect();
  if ((game === 'blackjack' || game === 'baccarat') && part === 'shuffle') {
    return C.tableMotion.shuffle(app, table, layout, {
      cutRemaining: game === 'blackjack' ? cutRemaining(table.userData.shoe.userData.capacity) : null,
      status: text => mark('shuffle:' + text.replace(/ · .*/, '').replace(/ \d of.*/, '')),
    });
  }
  if ((game === 'blackjack' || game === 'baccarat') && part === 'wagers') {
    const bj = table.userData.bj;
    for (const seat of [0, 2, 5]) {
      const spot = id => {
        if (bj) return world(bj.spotLocal(seat, id));
        const [x, z] = layout.seatSpot(seat, id);
        return world([x, layout.feltY + 0.004, z]);
      };
      const stacks = C.chips.createBetStacks(app, { table, layout, getSpotPos: spot, dealerPos: world(layout.rackPos),
        source: world(bj ? [-0.4, 0.92, 1.69] : [0, 0.92, 0.94]) });
      const losing = bj ? 'perfectPair' : 'player', winning = bj ? 'main' : 'banker';
      mark('bets placed');
      for (const chip of [50, 100, 50]) stacks.add(losing, chip);
      for (const chip of [100, 50, 25]) stacks.add(winning, chip);
      await wait(650);
      mark('take losing bet, seat ' + (seat + 1));
      await stacks.settle(losing, 'lose');
      mark('pay winner, seat ' + (seat + 1));
      await stacks.settle(winning, 'win', bj ? 175 : 190);
      await wait(200);
      stacks.disposeAll();
    }
    return;
  }

  if (game === 'uth') {
    const actions = (state.actions ??= C.uthActions.create(app, table));
    // One hand the player loses to the end, one given up after the board.
    const lesson = { losses: 3, fold: 5 }[part] ?? 0;
    const steps = buildLesson(lesson).steps.flatMap(s => s.actions);
    const run = async types => {
      for (const action of steps.filter(types)) {
        mark(action.type + (action.zone ? ' ' + action.zone + ' ' + (action.index + 1) : action.spot ? ' ' + action.spot : ''));
        await actions.perform(action);
      }
    };
    if (part === 'shuffle') { await run(a => a.type === 'bet' && a.spot !== 'play'); return run(a => a.type === 'shuffle'); }
    if (part === 'deal') return run(a => a.type === 'deal');
    if (part === 'board') { await run(a => a.type === 'bet' && a.spot === 'play'); return run(a => a.type === 'reveal' && a.zone === 'board'); }
    if (part === 'showdown') return run(a => a.type === 'reveal' && a.zone !== 'board');
    if (part === 'settle') return run(a => a.type === 'settle');
    if (part === 'collect') return run(a => a.type === 'collect');
    if (part === 'losses' || part === 'fold') {
      await run(a => a.type === 'bet');
      if (part === 'losses') return run(a => a.type === 'settle');
      await run(a => a.type === 'deal');
      return run(a => a.type === 'collect');
    }
  }

  if (game === 'roulette') {
    const wheel = table.userData, felt = C.floor.ROULETTE_FELT;
    const n = { clockwise: 17, counter: 32, farRow: 1 }[part];
    const wagers = { straight: { [n]: 100, 1: 25, 7: 10, 16: 10, 22: 25, 27: 10, 36: 60 }, split: { '17-20': 10 }, corner: { '13-14-16-17': 25 } };
    wheel.setBets(betSpots(wagers, felt));
    mark('launch');
    await wheel.spinTo(n, { onLaunch() { mark('ball running'); } });
    mark('place marker');
    await wheel.placeDolly(n);
    mark('settle');
    await wheel.settleBets({ ...settlementSpots(C.rouletteCover.splitByOutcome(wagers, n), felt),
      onSort() { mark('sort chips'); }, onBank() { mark('count payout'); }, onPush() { mark('push payout'); } });
    mark('lift marker');
    await wheel.liftDolly();
    return;
  }

  if (game === 'gestures') {
    mark(part);
    if (part === 'talk') return rig.say(app, 'Welcome to Grand Casino!', { ms: 2600 });
    if (part === 'walk') {
      await rig.walkTo(app, [1.9, 0, 0.9]);
      await wait(700);
      await rig.walkTo(app, [0, 0, 0]);
      return wait(900);
    }
    if (part === 'look') {
      for (const x of [2.5, -2.5]) { rig.lookAt(app, [x, 1.2, 2]); await wait(1200); }
      return;
    }
    await rig.play(app, part, {});
    return wait(500);
  }

  if (game === 'cashier' || game === 'bar') {
    mark(part);
    await table.userData.service.demo(part, 1000);
    return wait(400);
  }
  throw new Error('Unknown scenario ' + game + ' ' + part);
}
