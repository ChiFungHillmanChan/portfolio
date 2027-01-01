export const CARD_IDS = Object.freeze(Array.from({ length: 21 }, (_, i) => i));
export const markKey = (card, id) => card + '-' + id;

// Work only from the same private view a player can read. Tentative pencil marks
// never become evidence. A public refutation means "at least one", not which one.
export function deduce(s, automatic = true) {
  const marks = new Map();
  const owners = new Map();
  function record(card, id) {
    owners.set(card, id);
    for (const p of s.players) {
      if (p.id === id || automatic) marks.set(markKey(card, p.id), p.id === id ? '✓' : '×');
    }
  }
  for (const card of s.hand) record(card, s.me);
  if (!automatic) return { marks, owners };
  for (const card of CARD_IDS) {
    if (!owners.has(card)) marks.set(markKey(card, s.me), '×');
  }
  const replies = [];
  const observe = entry => {
    for (const id of entry.passed || []) {
      for (const card of entry.cards) marks.set(markKey(card, id), '×');
    }
    if (entry.by == null) return;
    if ((entry.player === s.me || entry.by === s.me) && Number.isInteger(entry.seen)) {
      record(entry.seen, entry.by);
    } else {
      replies.push(entry);
    }
  };
  for (const entry of s.log) if (entry.type === 'ask') observe(entry);
  if (s.pending) observe(s.pending);
  // A discovery can disambiguate an earlier answer. Each pass either discovers
  // another owner or stops. A reply already explained proves nothing further.
  let added;
  do {
    added = false;
    for (const { cards, by } of replies) {
      if (cards.some(card => owners.get(card) === by)) continue;
      const possible = cards.filter(card => !marks.has(markKey(card, by)));
      if (possible.length === 1) {
        record(possible[0], by);
        added = true;
      }
    }
  } while (added);
  for (const { cards, by } of replies) {
    if (cards.some(card => owners.get(card) === by)) continue;
    for (const card of cards) {
      if (!marks.has(markKey(card, by))) marks.set(markKey(card, by), '?');
    }
  }
  return { marks, owners };
}
