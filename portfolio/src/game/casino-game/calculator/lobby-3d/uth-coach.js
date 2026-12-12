import { lessons, spotNames, delta } from './uth-lesson.js';

// Aim the camera at the training station without moving the visitor. A
// narrow panel or a tablet rotation can change the canvas aspect mid-hand.
function trainingCamera(table) {
  const eye = new THREE.Vector3(), aim = new THREE.Vector3();
  let lens = 'Table', previousAspect;
  function camera(cam) {
    if (cam.aspect !== previousAspect) {
      previousAspect = cam.aspect;
      const narrow = Math.max(1, 1.37 / cam.aspect);
      if (lens === 'Hands') {
        eye.set(0, 0.82 + 1.22 * narrow, 0.97 * narrow);
        aim.set(0, 0.82, 0.025);
      } else if (lens === 'Overhead') {
        eye.set(0, 0.82 + 1.71 * narrow, 0.04);
        aim.set(0, 0.82, 0);
      } else {
        eye.set(0, 1 + 1.12 * narrow, 1.47 * narrow);
        aim.set(0, 0.96, -0.14);
      }
      table.localToWorld(eye);
      table.localToWorld(aim);
    }
    cam.position.copy(eye);
    cam.lookAt(aim);
  }
  return { camera, set(name) { lens = name; previousAspect = null; } };
}

function miniCards(cards, zone, heading, best) {
  const print = cards[zone].map(value => {
    if (!value) return '<i class="uth-back" aria-label="Face down"></i>';
    const colour = /[♥♦]/.test(value) ? 'uth-red' : '';
    return '<i class="' + colour + (best.includes(value) ? ' uth-best' : '') + '">' + value + '</i>';
  }).join('');
  return '<div><span>' + heading + '</span><div>' + print + '</div></div>';
}

export function createCoach(C, table, controls) {
  const root = document.createElement('section');
  const view = trainingCamera(table);
  root.id = 'uthCoach';
  root.setAttribute('aria-label', 'Ultimate Texas Hold’em dealer training');
  root.innerHTML = `
    <div class="uth-scene">
      <div class="uth-toolbar">
        <button type="button" data-exit><span aria-hidden="true">‹</span> Exit</button>
        <div role="group" aria-label="Camera" class="uth-lenses">
          ${['Table', 'Hands', 'Overhead'].map(name => '<button type="button" data-lens="' + name +
            '" aria-pressed="' + (name === 'Table') + '">' + name + '</button>').join('')}
        </div>
      </div>
      <div class="uth-readout" hidden></div>
    </div>
    <aside class="uth-desk">
      <header>
        <div class="uth-brand">
          <svg width="41" height="45" viewBox="0 0 46 50" aria-hidden="true">
            <path d="M23 2 43 13v24L23 48 3 37V13Z M23 6l16 9v20l-16 9-16-9V15Z" fill="none" stroke="currentColor"/>
            <path d="M23 13C20 18 13 21 13 27c0 5 6 7 9 2q0 5-4 7h10q-4-2-4-7c3 5 9 3 9-2 0-6-7-9-10-14Z" fill="currentColor"/>
          </svg>
          <div><strong>Dealer training</strong><span>Ultimate Texas Hold’em</span></div>
        </div>
        <div class="uth-select">
          <select aria-label="Practice hand">${lessons.map((lesson, i) =>
            '<option value="' + i + '">' + (i + 1) + '. ' + lesson.name + '</option>').join('')}</select>
          <button type="button" data-replay aria-label="Restart hand" title="Restart hand">
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11a9 9 0 1 1 3 8M3 4v7h7"/></svg>
          </button>
        </div>
      </header>
      <div class="uth-content">
        <div class="uth-copy">
          <div class="uth-track"></div>
          <p class="uth-position"></p>
          <h2 tabindex="-1"></h2>
          <p class="uth-brief"></p>
        </div>
        <div class="uth-ledger"></div>
        <div class="uth-log"></div>
      </div>
      <footer>
        <div class="uth-guidance" aria-live="polite"></div>
        <button type="button" data-auto aria-pressed="false">Watch automatically</button>
      </footer>
    </aside>`;
  const $ = query => root.querySelector(query);
  const select = $('select'), answers = $('.uth-guidance'), readout = $('.uth-readout');
  const toggle = $('[data-auto]'), replay = $('[data-replay]');
  $('[data-exit]').onclick = () => controls.close();
  select.onchange = () => controls.select(Number(select.value));
  replay.onclick = () => controls.select(Number(select.value));
  toggle.onclick = controls.toggle;
  for (const button of root.querySelectorAll('[data-lens]')) {
    button.onclick = () => {
      view.set(button.dataset.lens);
      for (const other of root.querySelectorAll('[data-lens]')) other.setAttribute('aria-pressed', String(button === other));
    };
  }
  answers.onclick = e => {
    const button = e.target.closest('button');
    if (!button || button.disabled) return;
    if (button.hasAttribute('data-choice')) controls.answer(Number(button.dataset.choice));
    else if (button.hasAttribute('data-next')) controls.next();
  };
  function escape(e) {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.stopPropagation();
      controls.close();
    }
  }
  document.addEventListener('keydown', escape, true);
  document.body.classList.add('uth-training');
  document.body.append(root);
  $('[data-exit]').focus();

  let lastStep;
  function update(h, automatic) {
    const { lesson, index, busy, missed, solved, skipped, failed } = h;
    const step = lesson.steps[index];
    const done = step && !step.next && !busy && !failed;
    select.value = String(h.id);
    toggle.hidden = !!done || failed;
    toggle.textContent = automatic ? 'Switch to guided mode' : 'Watch automatically';
    toggle.setAttribute('aria-pressed', String(automatic));
    if (!step) {
      $('.uth-position').textContent = 'Preparing the deck…';
      answers.textContent = '';
      return;
    }
    if (lastStep !== step) {
      lastStep = step;
      $('.uth-track').innerHTML = lesson.steps.map((_, i) => '<i class="' + (i <= index ? 'lit' : '') + '"></i>').join('');
      $('h2').textContent = step.title;
      $('.uth-brief').textContent = step.brief;
      $('.uth-desk').scrollTop = 0;
    }
    $('.uth-position').textContent = 'Step ' + (index + 1) + ' of ' + lesson.steps.length +
      (automatic ? ' · Demonstration' : ' · Guided hand');
    const lines = lesson.steps.slice(0, index + 1).filter(s => s.decision);
    $('.uth-log').innerHTML = lines.length
      ? '<p>Player decisions</p>' + lines.map(s => '<div><span>' + s.decision[0] + '</span><strong>' +
        s.decision[1] + '</strong></div>').join('') : '';
    const settlement = Object.keys(h.deltas).length > 0;
    const ledger = Object.keys(spotNames).map(spot => {
      const n = h.deltas[spot];
      const printed = n == null ? '–' : delta(n);
      const ink = n > 0 ? 'win' : n < 0 ? 'loss' : '';
      return '<div><span>' + spotNames[spot] + '</span><strong>' + (h.stakes[spot] || '–') +
        '</strong>' + (settlement ? '<b class="' + ink + '">' + printed + '</b>' : '') + '</div>';
    }).join('');
    $('.uth-ledger').innerHTML = '<p>Practice chips' + (settlement ? ' · Stake and net' : '') + '</p><section>' + ledger + '</section>';
    const c = h.cards;
    const showNames = c.player[1] && c.dealer[1] && (solved || skipped || step.comparison);
    const best = step.comparison ? lesson.winningCards : [];
    const verdict = lesson.winner === 'Tie' ? 'Tie' : lesson.winner + ' wins';
    readout.hidden = !c.player.length;
    if (!readout.hidden) readout.innerHTML = miniCards(c, 'dealer', 'Dealer' + (showNames ? ' · ' + lesson.dealer : ''), best) +
      miniCards(c, 'board', best.length ? verdict : 'Board', best) +
      miniCards(c, 'player', 'Player' + (showNames ? ' · ' + lesson.player : ''), best);

    const q = step.quiz;
    root.classList.toggle('uth-retry', !!missed.size && !solved && !skipped);
    const next = text => '<button type="button" class="uth-next" data-next>' + text + '<span aria-hidden="true"> →</span></button>';
    const keyboard = answers.contains(document.activeElement);
    if (failed) {
      answers.innerHTML = '<p>The demonstration stopped. Restart this practice hand.</p>' + next('Restart');
    } else if (busy) {
      answers.innerHTML = '<p class="uth-working">' + (h.cue || step.title) + '</p>';
    } else if (q && !solved && !skipped) {
      answers.innerHTML = '<p>' + q.prompt + '</p><div class="uth-choices">' +
        q.options.map((opt, i) => '<button type="button" data-choice="' + i + '"' +
          (missed.has(i) ? ' disabled' : '') + '>' + opt + '</button>').join('') +
        '</div>' + (missed.size ? '<p class="uth-corrective">Try again. ' + q.why + '</p>' : '');
    } else {
      const note = q ? (solved ? '<b>Correct. </b>' : '') + q.why : step.note;
      const score = done && h.answered ? '<p class="uth-score">' + h.score + ' of ' + h.answered + ' correct on the first try</p>' : '';
      answers.innerHTML = '<p>' + note + '</p>' + score + (automatic && !done ? '' : next(step.next || 'Next hand'));
    }
    if (keyboard) {
      const target = answers.querySelector('button:enabled') || $('h2');
      target.focus({ preventScroll: true });
    }
  }

  return { update, camera: view.camera, remove() {
    document.removeEventListener('keydown', escape, true);
    document.body.classList.remove('uth-training');
    root.remove();
  } };
}
