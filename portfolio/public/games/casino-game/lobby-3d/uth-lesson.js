// Scripted one-seat teaching hands. Use the same card encoding, evaluator
// and per-wager results as the local UTH game. No wallet or table writes.
import { RANKS, SUITS, CAT, cardLabel, cardRank, cardSuit, evaluate5, evaluate7, settleSeat } from '../ultimate-texas-holdem/js/core/engine.js';

export { BLIND_PAYS, TRIPS_PAYS, CAT_NAMES } from '../ultimate-texas-holdem/js/core/engine.js';

export const lessons = [
  { name: 'Opening raise', player: 'A♠ A♥', dealer: 'K♣ Q♦', board: 'K♥ 9♠ 4♦ 3♣ 7♥', play: 4, trips: 25 },
  { name: 'Flop raise', player: 'A♥ 8♥', dealer: 'K♠ 9♦', board: 'K♥ 7♥ 3♥ 4♣ J♠', play: 2, trips: 25 },
  { name: 'River call', player: 'Q♠ 9♦', dealer: 'A♣ 5♠', board: '9♣ 4♦ J♥ 2♠ 7♣', play: 1, trips: 0 },
  { name: 'Trips on a loss', player: '8♠ 8♦', dealer: '9♣ T♠', board: '8♥ Q♦ 2♠ J♣ 5♥', play: 3, trips: 25 },
  { name: 'Playing the board', player: 'A♦ 4♥', dealer: 'K♠ 2♣', board: '5♣ 6♦ 7♠ 8♣ 9♥', play: 1, trips: 25 },
  { name: 'River fold', player: '3♠ 7♦', dealer: 'A♥ A♣', board: 'Q♠ 9♥ 6♣ 4♥ J♦', play: 0, trips: 0 },
];

function parse(str) {
  return str.split(' ').map(([rank, suit]) => RANKS.indexOf(rank) + 13 * SUITS.indexOf(suit));
}

export const spotNames = { ante: 'Ante', blind: 'Blind', play: 'Play', trips: 'Trips' };
export const delta = n => n === 0 ? 'Push' : n > 0 ? '+' + n : '−' + Math.abs(n);
const answer = (prompt, options, correct, why) => ({ prompt, options, correct, why });
const label = card => cardLabel(card).replace('T', '10');

// The game evaluator returns a score. Recover a matching five for the
// teaching overlay, preferring a shared board to equivalent hole cards.
function bestFive(hole, board, score) {
  const cards = [...hole, ...board];
  for (let a = 0; a < 6; a++) for (let b = a + 1; b < 7; b++) {
    const five = cards.filter((_, i) => i !== a && i !== b);
    if (evaluate5(five).value === score) return five.map(label);
  }
  throw new Error('Could not reconstruct the winning five');
}

export function buildLesson(id) {
  const hand = lessons[id];
  const player = parse(hand.player), dealer = parse(hand.dealer), board = parse(hand.board);
  const cards = { player, dealer, board };
  const p = evaluate7([...player, ...board]), d = evaluate7([...dealer, ...board]);
  const open = d.cat >= CAT.PAIR, fold = hand.play === 0;
  const winner = fold ? 'Fold' : p.value > d.value ? 'Player' : p.value < d.value ? 'Dealer' : 'Tie';
  const winningCards = fold ? [] : winner === 'Dealer'
    ? bestFive(dealer, board, d.value) : bestFive(player, board, p.value);
  const ante = 50, playBet = ante * hand.play;
  const bets = { ante, blind: ante, trips: hand.trips, holeCard: 0, badBeat: 0 };
  const net = settleSeat({ bets, playBet, folded: fold }, p, d, player, dealer, board.slice(0, 3));
  const stake = 2 * ante + playBet + hand.trips;
  const bet = (spot, amount) => ({ type: 'bet', spot, amount, cue: spotNames[spot] + ' · ' + amount });
  const play = hand.play ? [bet('play', playBet)] : [];
  const deal = (zone, index) => {
    const c = cards[zone][index];
    return { type: 'deal', zone, index, card: { r: cardRank(c) + 2, s: cardSuit(c) },
      cue: 'Deal face down · ' + zone + ' ' + (index + 1) };
  };
  const reveal = (zone, ...indices) => indices.map(index => ({
    type: 'reveal', zone, index, label: label(cards[zone][index]),
    cue: 'Turn over ' + zone + ' card ' + (index + 1),
  }));
  const rows = ['play', 'ante', 'blind', 'trips']
    .filter(spot => spot === 'play' ? playBet : bets[spot])
    .map(spot => {
      const n = net[spot], name = spotNames[spot];
      const amount = spot === 'play' ? playBet : bets[spot];
      const cue = n === 0 ? 'Push ' + name + ' · Return ' + amount : n < 0 ? 'Collect ' + -n + ' · ' + name
        : name + ' · ' + amount + ' × ' + n / amount + ' = ' + n + ' profit';
      return { type: 'settle', spot, net: n, cue };
    });
  const early = hand.play >= 3, onFlop = hand.play === 2;
  const steps = [
    {
      title: 'Check the bets', next: 'Shuffle and deal',
      brief: 'You’re the dealer. Check the bets, answer the supervisor and lead this seat through one practice hand.',
      actions: [bet('ante', ante), bet('blind', ante), ...(hand.trips ? [bet('trips', hand.trips)] : [])],
      quiz: answer('Which two wagers must match?', ['Ante & Play', 'Ante & Blind', 'Blind & Trips'], 1,
        'Ante and Blind must be equal. Trips is optional. Leave Play empty until the player commits.'),
    },
    {
      title: 'Deal face down', next: 'Take the decision',
      brief: 'Shuffle one deck of 52. Deal one to the player, one to yourself and repeat. Lay five board cards face down.',
      actions: [{ type: 'shuffle', cue: 'Shuffle, square and cut' },
        deal('player', 0), deal('dealer', 0), deal('player', 1), deal('dealer', 1),
        ...board.map((_, i) => deal('board', i))],
      quiz: answer('The player looks at their cards. Which Play bets can you accept now?', ['50 or 100', '100 only', '150 or 200'], 2,
        'With an Ante of 50, accept 3× (150) or 4× (200) before the flop. A check keeps Play open.'),
    },
    {
      title: 'Expose the flop', next: 'Turn and river',
      decision: ['Before the flop', early ? 'Play ' + playBet + ' (' + hand.play + '×)' : 'Check'],
      brief: (early ? 'The player bets ' + playBet + ' on Play. Close that spot.' : 'The player checks. Leave Play open.') +
        ' Reveal the first three board cards.',
      actions: [...(early ? play : []), ...reveal('board', 0, 1, 2)],
      quiz: early
        ? answer('The player asks to add 100 to Play. Accept it?', ['No', 'Yes'], 0,
          'Only one Play bet is allowed per hand. Finish the board without offering another raise.')
        : answer('After a check, how much can the player bet on this flop?', ['50', '100', '200'], 1,
          'The flop allows a 2× Play bet or another check. Take the decision before exposing the last two cards.'),
    },
    {
      title: 'Turn and river', next: fold ? 'Accept the fold' : 'Open the hands',
      decision: early ? null : ['Flop', onFlop ? 'Play 100 (2×)' : 'Check'],
      brief: (early ? 'Play is already locked.' : onFlop ? 'The player bets 100 on the flop.' : 'The player checks again.') +
        ' Reveal the last two cards together, with no decision between them.',
      actions: [...(onFlop ? play : []), ...reveal('board', 3, 4)],
      quiz: early || onFlop
        ? answer('Play is already down. Whose hand do you expose first?', ['Player', 'Dealer'], 1,
          'Open your two cards first. Read your best five out of seven, then turn over the live player hand.')
        : answer('Play is still empty. What are the final options?', ['Check or fold', 'Bet 100 or fold', 'Bet 50 or fold'], 2,
          'The player must bet 1× the Ante or fold. No further check is allowed.'),
    },
    fold ? {
      title: 'Take the fold', next: 'Collect wagers',
      decision: ['River', 'Fold'],
      brief: 'The player folds. Keep both sets of hole cards face down. This seat has no side bet.',
      actions: [],
      quiz: answer('How much goes back to the rack?', ['100', '50', '150'], 0,
        'Collect both 50-chip wagers. No Play wager was made, so there is nothing to take from that spot.'),
    } : {
      title: 'Read the hands', next: 'Check the payout',
      decision: hand.play === 1 ? ['River', 'Play 50 (1×)'] : null,
      brief: (hand.play === 1 ? 'The player calls for 50. ' : '') +
        'Expose the dealer hand, then the player hand. Compare each side’s best five, including kickers.',
      actions: [...(hand.play === 1 ? play : []), ...reveal('dealer', 0, 1), ...reveal('player', 0, 1)],
      quiz: answer('Does the dealer qualify?', ['Yes', 'No'], open ? 0 : 1,
        open ? 'A pair or better qualifies. The Ante now follows the hand comparison.'
          : 'High card does not qualify. Return the Ante. Play and Blind still depend on the result.'),
    },
  ];
  if (!fold) {
    const blindRule = net.blind > 0 ? 'A winning flush pays 3 to 2 on Blind. Pay 75 beside the original 50.'
      : 'A winning hand below a straight pushes the Blind. Return the original 50.';
    steps.push({
      title: 'Calculate the payout', next: 'Settle the bets', actions: [], comparison: true,
      brief: winner === 'Tie' ? 'The board makes the same straight for both hands. Neither side can improve it.'
        : winner === 'Dealer' ? 'A straight beats three of a kind. Collect the losing main bets.'
          : p.cat === d.cat ? 'Both hands have one pair. The player’s aces beat the dealer’s kings.'
            : 'The player wins. Pay Play at even money. ' + (open ? 'Pay Ante at even money too.' : 'Return the Ante.'),
      quiz: winner === 'Dealer' || winner === 'Tie'
        ? answer('What is the profit on 25 in Trips?', ['0', '75', '100'], winner === 'Tie' ? 2 : 1,
          winner === 'Tie' ? 'The main bets push. A straight pays 4 to 1 on Trips, even on a tie.'
            : 'Trips uses the player’s hand independently. Three of a kind pays 3 to 1 even when the dealer wins.')
        : answer('How much profit do you pay on the 50 Blind?', ['0', '50', '75'], net.blind ? 2 : 0, blindRule),
    });
  }
  steps.push({
    title: 'Settle the bets', next: 'Clear the table', actions: rows, comparison: !fold,
    brief: 'Resolve each occupied spot in order. Pay profit beside the stake, return pushes and rack losing chips.',
    note: 'Staked ' + stake + ' · Returned ' + (stake + net.net) + ' · Net ' + delta(net.net),
  }, {
    title: 'Clear the table', actions: [{ type: 'collect', cue: 'Gather and square the cards' }],
    brief: 'Move the cards to the discard area. Check the board, both hands and every betting spot before the next deal.',
    note: 'All nine cards accounted for. The next hand starts with a full deck.',
  });
  return { name: hand.name, steps, stake, net: net.net, winner, winningCards, dealer: d.name, player: p.name };
}
