import { buildLesson, lessons } from './uth-lesson.js';
import { createCoach } from './uth-coach.js';

// One dealer and one pack, shared by the demonstration at the rail and
// the guided camera. Only the current hand can advance its own script.
export function mountTraining(C, onExit, makeCoach = createCoach) {
  const { app } = C;
  const { table, mentor, barriers } = C.floor.uthStation;
  const gen = app.roomGen;
  let hand = null, coach = null, automatic = false, ambientId = 0;
  let check = 0, delay = 0, disposed = false;
  const active = () => !!coach;
  const valid = h => hand === h && app.roomGen === gen && !disposed;
  const ready = () => C.character.ready !== 'loading' || app.REDUCED;

  function cancel() {
    const previous = hand;
    hand = null;
    delay = 0;
    previous?.actions.dispose();
    mentor.stop('mouth');
    mentor.stop('head');
  }

  function render() {
    if (coach && hand) coach.update(hand, automatic);
  }

  async function advance() {
    const h = hand;
    if (!h || h.busy || h.failed || !ready()) return;
    const step = h.lesson.steps[h.index + 1];
    if (!step) return;
    delay = 0;
    h.index++;
    h.busy = true;
    h.solved = false;
    h.skipped = false;
    h.missed = new Set();
    h.cue = '';
    render();
    const head = [table.position.x, 1.55, table.position.z + 0.97];
    const felt = [table.position.x, 0.82, table.position.z];
    mentor.lookAt(app, step.actions.length ? felt : head);
    if (!coach) mentor.say(app, step.title, { ms: 2100 });
    try {
      for (const action of step.actions) {
        h.cue = action.cue;
        render();
        await h.actions.perform(action);
        if (!valid(h)) return;
        if (action.type === 'bet') h.stakes[action.spot] = action.amount;
        if (action.type === 'settle') h.deltas[action.spot] = action.net;
        if (action.type === 'deal') h.cards[action.zone][action.index] = '';
        if (action.type === 'reveal') h.cards[action.zone][action.index] = action.label;
        if (action.type === 'collect') h.cards = { dealer: [], player: [], board: [] };
      }
    } catch (err) {
      if (!valid(h)) return;
      console.error('UTH training interrupted', err);
      h.actions.dispose();
      h.failed = true;
    }
    if (!valid(h)) return;
    h.busy = false;
    h.cue = '';
    if (automatic && step.quiz) h.skipped = true;
    if (coach && !step.next) automatic = false;
    mentor.lookAt(app, head);
    if (!coach) {
      if (step.note) mentor.play(app, 'nod');
      if (step.quiz) mentor.say(app, step.quiz.why.split('.')[0], { ms: 2400 });
    }
    render();
  }

  function start(id) {
    // A completed hand has 43 cards in the pack and nine in the muck.
    // The next shuffle must bring those two packets back together.
    const complete = hand && !hand.busy && !hand.failed && hand.index === hand.lesson.steps.length - 1;
    if (!complete) cancel();
    delay = 0;
    hand = {
      id, lesson: buildLesson(id), index: -1, missed: new Set(), score: 0, answered: 0,
      actions: complete ? hand.actions : C.uthActions.create(app, table),
      cards: { dealer: [], player: [], board: [] }, stakes: {}, deltas: {},
    };
    render();
    advance();
  }

  function answer(choice) {
    const h = hand;
    if (!coach || !h || h.busy || h.solved || h.skipped || h.failed) return;
    const quiz = h.lesson.steps[h.index]?.quiz;
    if (!quiz || h.missed.has(choice)) return;
    if (choice === quiz.correct) {
      h.solved = true;
      h.answered++;
      if (!h.missed.size) h.score++;
    } else h.missed.add(choice);
    if (!app.REDUCED) mentor.play(app, h.solved ? 'nod' : 'headShake');
    render();
  }

  function open() {
    if (coach || disposed || app.inputLocked) return;
    cancel();
    automatic = false;
    app.inputLocked = true;
    app.tableBusy = () => !!hand?.busy;
    barriers.visible = false;
    table.userData.setSeated(true);
    coach = makeCoach(C, table, {
      close, answer, select: start,
      next() {
        if (!hand || hand.busy) return;
        if (hand.failed) return start(hand.id);
        const step = hand.lesson.steps[hand.index];
        if (!step || (step.quiz && !hand.solved && !hand.skipped)) return;
        if (!step.next) start((hand.id + 1) % lessons.length);
        else advance();
      },
      toggle() {
        automatic = !automatic;
        delay = 0;
        if (automatic && !hand.busy && hand.lesson.steps[hand.index]?.quiz && !hand.solved) hand.skipped = true;
        render();
      },
    });
    app.setTrainingView(coach.camera);
    start(0);
  }

  function close(restore = true) {
    if (!coach) return;
    cancel();
    coach.remove();
    coach = null;
    app.setTrainingView(null);
    app.tableBusy = null;
    app.inputLocked = false;
    table.userData.setSeated(false);
    barriers.visible = true;
    automatic = false;
    if (restore) onExit();
  }

  function tick(dt) {
    if (app.roomGen !== gen) return tick.cancel();
    if (!coach) {
      check += dt;
      if (check >= 0.4) {
        check = 0;
        const near = !app.REDUCED && !app.inputLocked && table.visible &&
          Math.hypot(app.player.x - table.position.x, app.player.z - table.position.z) < 6;
        if (!near && hand) cancel();
        if (near && !hand && ready()) start(ambientId);
      }
    }
    if (!hand || hand.busy || hand.failed) return;
    if (hand.index < 0) { if (ready()) advance(); return; }
    if (coach && !automatic) return;
    // Count visible frame time only. No timers advance a lesson under a
    // hidden tab, a phone rotation prompt or a suspended rendering loop.
    delay += dt;
    if (delay < (coach ? 5 : 2.6)) return;
    if (hand.index + 1 < hand.lesson.steps.length) advance();
    else if (!coach) {
      ambientId = (ambientId + 1) % lessons.length;
      start(ambientId);
    } else {
      automatic = false;
      render();
    }
  }
  tick.cancel = () => {
    disposed = true;
    app.offFrame(tick);
    if (coach) close(false);
    else cancel();
  };
  app.onFrame(tick);
  return { active, open, close, dispose: tick.cancel };
}
