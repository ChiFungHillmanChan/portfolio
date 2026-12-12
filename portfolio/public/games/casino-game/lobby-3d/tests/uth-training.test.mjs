import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLesson, lessons } from '../uth-lesson.js';
import { mountTraining } from '../uth-training.js';

const outcomes = [
  ['Player', 325, { play: 200, ante: 50, blind: 0, trips: -25 }],
  ['Player', 225, { play: 100, ante: 50, blind: 75, trips: 175 }],
  ['Player', 150, { play: 50, ante: 0, blind: 0 }],
  ['Dealer', 275, { play: -150, ante: -50, blind: -50, trips: 75 }],
  ['Tie', 175, { play: 0, ante: 0, blind: 0, trips: 100 }],
  ['Fold', 100, { ante: -50, blind: -50 }],
];

for (const id of lessons.keys()) test(lessons[id].name + ' follows a single-deck UTH deal and settles every occupied spot', () => {
  const lesson = buildLesson(id);
  const [winner, stake, expected] = outcomes[id];
  const actions = lesson.steps.flatMap(s => s.actions);
  const by = type => actions.filter(a => a.type === type);
  const deals = by('deal'), bets = by('bet'), settle = by('settle');
  assert.equal(by('shuffle').length, 1);
  assert.equal(by('collect').length, 1);
  assert.equal(actions.at(-1).type, 'collect');
  assert.deepEqual(deals.map(a => a.zone), ['player', 'dealer', 'player', 'dealer', ...Array(5).fill('board')]);
  assert.equal(new Set(deals.map(({ card }) => card.r + '-' + card.s)).size, 9);
  assert.ok(deals.every(({ card }) => card.r >= 2 && card.r <= 14 && card.s >= 0 && card.s <= 3));
  assert.equal(bets[0].amount, bets[1].amount);
  assert.equal(bets.reduce((n, a) => n + a.amount, 0), stake);
  assert.equal(lesson.stake, stake);
  assert.equal(lesson.winner, winner);
  assert.equal(new Set(lesson.winningCards).size, winner === 'Fold' ? 0 : 5);
  if (winner === 'Tie') assert.deepEqual(lesson.winningCards, ['5♣', '6♦', '7♠', '8♣', '9♥']);
  if (winner === 'Dealer') assert.ok(lesson.winningCards.includes('10♠'));
  assert.deepEqual(settle.map(a => a.spot), Object.keys(expected));
  assert.deepEqual(Object.fromEntries(settle.map(a => [a.spot, a.net])), expected);
  assert.equal(lesson.net, Object.values(expected).reduce((a, b) => a + b, 0));
  assert.equal(bets.filter(a => a.spot === 'play').length, winner === 'Fold' ? 0 : 1);
  let exposed = 0;
  for (const step of lesson.steps) {
    if (step.quiz) assert.ok(step.quiz.options[step.quiz.correct]);
    const flips = step.actions.filter(a => a.type === 'reveal' && a.zone === 'board');
    if (flips.length) assert.deepEqual(flips.map(a => a.index), exposed === 0 ? [0, 1, 2] : [3, 4]);
    for (const action of step.actions) {
      if (action.type === 'bet' && action.spot === 'play') {
        assert.equal(exposed, action.amount > 100 ? 0 : action.amount === 100 ? 3 : 5);
      }
      if (action.type === 'reveal') {
        if (action.zone === 'board') exposed++;
        else assert.equal(exposed, 5);
      }
    }
  }
  assert.deepEqual(by('reveal').slice(5).map(a => a.zone),
    winner === 'Fold' ? [] : ['dealer', 'dealer', 'player', 'player']);
});

const flush = () => new Promise(resolve => setImmediate(resolve));

function setup({ reduced = false, loading = false } = {}) {
  const calls = [], frames = new Set();
  const app = {
    REDUCED: reduced, roomGen: 2, player: { x: 0, z: 7 }, inputLocked: false,
    onFrame: fn => frames.add(fn), offFrame: fn => frames.delete(fn),
    setTrainingView(fn) { this.view = fn; },
  };
  const table = { visible: true, position: { x: 0, z: 6 }, userData: { setSeated(v) { this.seated = v; } } };
  const mentor = { stop() {}, say() {}, play() {}, lookAt() {} };
  const barriers = { visible: true };
  const env = {
    app, character: { ready: loading ? 'loading' : 'ready' }, floor: { uthStation: { table, mentor, barriers } },
    uthActions: { create() { return {
      perform(a) { calls.push(a.type); if (a.type === 'shuffle') return env.wait; },
      dispose() { calls.push('dispose'); },
    }; } },
  };
  const training = mountTraining(env, () => calls.push('restore'), (C, group, controls) => {
    env.controls = controls;
    return { camera() {}, update(h) { env.h = h; }, remove() { calls.push('remove'); } };
  });
  const tick = dt => frames.forEach(fn => fn(dt));
  return { env, calls, app, table, training, tick, frames, barriers };
}

test('guided checkpoints guard double taps, teach corrections and reset for another practice hand', async () => {
  const { env, calls, training, app, barriers, table } = setup({ reduced: true });
  training.open();
  training.open();
  await flush();
  assert.equal(barriers.visible, false);
  assert.ok(app.inputLocked && app.view && table.userData.seated);
  const c = env.controls;
  c.next();
  assert.equal(env.h.index, 0);
  c.answer(0);
  c.answer(1);
  c.answer(1);
  assert.equal(env.h.answered, 1);
  assert.equal(env.h.score, 0);
  c.next(); c.next();
  await flush();
  assert.equal(calls.filter(x => x === 'shuffle').length, 1);
  assert.deepEqual(env.h.cards.dealer, ['', '']);
  assert.deepEqual(env.h.cards.board, ['', '', '', '', '']);
  for (const correct of [2, 0, 1, 0, 0]) {
    c.answer(correct); c.next(); await flush();
  }
  assert.deepEqual(env.h.deltas, outcomes[0][2]);
  assert.equal(env.h.score, 5);
  c.next(); await flush();
  assert.equal(env.h.cards.board.length, 0);
  c.next(); await flush();
  assert.equal(env.h.id, 1);
  assert.equal(env.h.score, 0);
  assert.ok(!calls.includes('dispose'));
  c.close();
  assert.ok(!app.inputLocked && !app.view && !table.userData.seated && barriers.visible);
  assert.deepEqual(calls.slice(-3), ['dispose', 'remove', 'restore']);
});

test('automatic mode runs a complete demonstration, waiting for loaded characters and visible time', async () => {
  const { env, calls, training, tick } = setup({ loading: true });
  training.open();
  env.controls.toggle();
  tick(20);
  assert.equal(calls.length, 0);
  env.character.ready = 'ready';
  tick(0.1); await flush();
  assert.equal(env.h.index, 0);
  for (let i = 1; i < env.h.lesson.steps.length; i++) {
    tick(4.9); assert.equal(env.h.index, i - 1);
    tick(0.11); await flush();
    assert.equal(env.h.index, i);
  }
  tick(12);
  assert.equal(calls.at(-1), 'collect');
  assert.equal(env.h.answered, 0);
  training.close(false);
  assert.ok(!calls.includes('restore'));
});

test('an interrupted shuffle cannot deal into a new hand or continue after room teardown', async () => {
  const { env, training, calls, app, frames, tick } = setup();
  let unblock;
  env.wait = new Promise(resolve => { unblock = resolve; });
  training.open(); await flush();
  env.controls.answer(1);
  env.controls.next();
  assert.equal(calls.at(-1), 'shuffle');
  env.controls.select(5);
  unblock(); await flush();
  assert.equal(env.h.id, 5);
  assert.ok(!calls.includes('deal'));
  app.roomGen++;
  tick(1);
  assert.ok(!training.active() && !app.inputLocked);
  assert.equal(frames.size, 0);
  assert.ok(!calls.includes('restore'));
});

test('automatic practice at the rail stops out of sight and stays off in reduced motion', async () => {
  const { table, calls, tick } = setup();
  tick(1); await flush();
  assert.ok(calls.includes('bet'));
  table.visible = false;
  tick(1); await flush();
  assert.equal(calls.at(-1), 'dispose');
  const reduced = setup({ reduced: true });
  reduced.tick(5); await flush();
  assert.equal(reduced.calls.length, 0);
});
