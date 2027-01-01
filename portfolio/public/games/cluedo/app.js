import { $, clearCase, dialog, escape, gem, icon, notify, read, refreshDialog, save, settingsButton, t, title } from './ui.js';
import { configure, gameSettings, preferences, showSettings, soloSetup } from './settings.js';
import { lobby, lobbyClick } from './lobby.js';
import { canPlay, connection, gameOrigin, invite } from './connection.js';
import { requestTicket } from './room-check.js';
import { enablePan, placeMoveControl, gameView, gameClick, gameChange, renderJournal, resetTable, revealCentre } from './game.js';
import { TURN_FOCUS_MS, walkDuration } from './map.js';
import { effects } from './score.js';
import { singlePlayer, SOLO_KEY } from './solo.js';
import { finalAccuser, newMiss, playAccusation } from './accusation.js';
import { opening, shouldOpen } from './opening.js';
import { cardStrip, forgetLog } from './cards.js';
import { artwork } from './evidence.js';
import { boardPicker, boardHeading, poster } from './scenes.js';
import { playableHere } from './availability.js';

if (['#grid', '#rounds'].includes(location.hash)) location.replace('./notes.html' + location.hash);
document.documentElement.lang = read('lang', 'localStorage') ||
  (navigator.language.startsWith('zh') ? 'zh-HK' : 'en');

const app = $('#app');
enablePan(app);
// Keep the zoom control off the small kitchen. Move the same button when an
// iPad changes split view so its state and accessible label remain in sync.
const phoneLayout = matchMedia('(max-width:719px), (max-width:969px) and (max-height:560px) and (orientation:landscape)');
function placeZoomControl() {
  const button = $('.magnify');
  if (!button) return;
  if (phoneLayout.matches) $('#header').prepend(button);
  else if (button.parentElement === $('#header')) $('.board-frame')?.append(button);
}
phoneLayout.addEventListener?.('change', placeZoomControl);
matchMedia('(min-width:970px) and (min-aspect-ratio:6/5)').addEventListener?.('change', placeMoveControl);
// The portfolio can link to an empty guest form before a code is entered.
const roomParam = new URL(location.href).searchParams.get('room');
const codeFromURL = roomParam?.toUpperCase() || '';
const production = location.origin === gameOrigin;
let hostKey = production && new URLSearchParams(location.hash.slice(1)).get('host');
let privateAccess = false;
let verifying = false;
if (hostKey) history.replaceState(null, '', location.pathname + location.search);
const entry = {
  scene: null,
  friends: roomParam !== null || !!hostKey, join: roomParam !== null, size: 3, name: '',
  code: /^[A-Z]{6}$/.test(codeFromURL) ? codeFromURL : ''
};
let state = null;
let busy = false;
let botStep, boardModule, intro, accusationFilm, openingMiss;
let flatOnly = false;
const solo = singlePlayer(update, finished);
let pendingSolo;
function syncSolo() {
  if (state?.solo && state.phase !== 'finished') solo.current();
  else if (!state && !entry.friends && !busy) draw();
}
window.addEventListener('storage', event => {
  if (!event.key || event.key === SOLO_KEY) syncSolo();
});
window.addEventListener('pageshow', event => {
  if (event.persisted) syncSolo();
});
const send = action => {
  if (state?.phase !== 'finished') (state?.solo ? solo : room).send(action);
};
const room = connection(update, (value, rejoining) => {
  busy = value;
  app.inert = value;
  const back = $('#header .station-back');
  if (back) back.disabled = value;
  const notice = $('#reconnecting');
  notice.hidden = !value || !rejoining;
  if (!notice.hidden) notice.innerHTML = `<span>${t('Reconnecting to your seat…', '正在重新連線，返回你的座位…')}</span>
    <button data-action="retry">${t('Retry now', '立即重試')}</button>`;
  const submit = $('#entry button[type=submit]');
  if (submit) {
    submit.disabled = busy;
    submit.innerHTML = submitLabel();
  }
}, finished);
if (canPlay) {
  const saved = room.returnCode();
  if (!entry.code || entry.code === saved) entry.returnTo = saved;
}

// The server has closed the room by the time it sends the verdict. Keep
// only what this seat could already see, plus the public final accusation.
// Completed rounds dropped from long server snapshots live in this tab only.
let earlierRounds = [];
function finished(result, notes = read('notebook')) {
  const actor = finalAccuser(state, result);
  const victor = state?.players.find(p => p.name === result.winner)?.character;
  const me = state?.me;
  const local = state?.solo;
  const host = state?.host === me;
  const solved = result.reason === 'solved';
  const outcome = { ...result, local, host, victor };
  const review = state?.gameId && actor && {
    gameId: state.gameId, scene: state.scene, me, solo: local, size: state.size,
    phase: 'finished', host: null, code: '', turn: null, pending: null, choices: [],
    round: state.round, turnNumber: state.turnNumber, settings: state.settings,
    players: state.players.map(p => p.id === actor.id && !solved ? { ...p, out: true } : p),
    hand: state.hand, result: outcome, solution: result.solution,
    finalNotes: notes?.game === state.gameId && notes.seat === me ? notes : null,
    log: [...earlierRounds, ...state.log, {
      type: 'solve', player: actor.id, correct: solved, round: state.round,
      turnNumber: state.turnNumber, cards: solved ? result.solution : result.lastGuess ?? []
    }]
  };
  // Drop the live seat, room link and persistent notes before the film.
  update(null);
  entry.name = '';
  entry.code = '';
  entry.returnTo = null;
  const showCards = () => {
    accusationFilm = null;
    if (review) update(review);
    dialog(() => resultView(outcome));
  };
  if (actor) accusationFilm = playAccusation(actor, me, solved, showCards);
  else showCards();
}

// A page restored from the back-forward cache must not revive a past deal.
window.addEventListener('pagehide', () => {
  if (state?.phase === 'finished') update(null);
  else if (!state && accusationFilm) {
    accusationFilm.cancel();
    accusationFilm = null;
  }
});

function resultView({ won, winner, reason, solution, local, host, victor }) {
  const heading = won ? t('You win!', '你勝出了！') : winner ?
    t(`${escape(winner)} wins!`, `${escape(winner)} 勝出了！`) : t('Wrong accusation', '指控錯誤');
  const note = reason === 'last' ? t('Last detective standing', '最後一位偵探') :
    entry.scene === 'studio' ? t('Inside the lucky envelope', '開工利是中的三張底牌') : t('The three hidden cards', '三張底牌');
  const again = local ? t('Play again', '再玩一局') :
    host ? t('Create a new room', '建立新房間') : t('Join another room', '加入其他房間');
  const badge = Number.isInteger(victor) ?
    `<span class="victor p${victor}" aria-hidden="true">${artwork(victor)}${icon('crown')}</span>` : '';
  return [badge + heading, `<p class="result-label">${note}</p><div class="unseal">${cardStrip(solution)}</div>
    ${state?.phase === 'finished' ? `<p class="review-hint">${read('case-log', 'localStorage') === false ?
      t('Review the board until you leave or refresh this tab.', '你可以在此分頁重溫棋盤，直至離開或重新整理。') : t(
      'Review the board and case log in this tab. Leaving or refreshing clears them.',
      '你可以在此分頁重溫棋盤及調查紀錄。離開或重新整理後，這些資料便會清除。')}</p>
      <div class="review-actions">
        <button class="primary" data-action="return-board">${icon('board')} ${t('Review board', '重溫棋盤')}</button>
        <button class="secondary" data-action="${local ? 'solo' : host ? 'create' : 'join'}">${again}</button>
      </div>` : `<button class="primary" data-action="close">${t('Close', '關閉')}</button>`}`];
}

function soloPaused() {
  return state?.solo && (document.hidden || $('#settings').open || $('#modal').open || $('#journal').open);
}

function planBot(skipWalk = false) {
  clearTimeout(botStep);
  if (intro || accusationFilm || !state || state.phase === 'finished' || soloPaused() || state.me !== state.host) return;
  const actor = state.players.find(p => p.id === (state.pending?.by ?? state.turn));
  if (!actor?.bot) return;
  const delays = { roll: 800, turn: 1150, suggest: 1250, show: 1250, review: 1550 };
  if (state.solo && state.size > 3) {
    // Five computers may act in a row. Trim idle pauses, leaving time for
    // the dice, each step, and the human's own private card reveal.
    if (state.turnNumber > 1) delays.roll = 300;
    delays.suggest = 620;
    if (state.turn !== state.me) delays.show = 900;
    delays.review = state.log.at(-1)?.type === 'ask' ? 1650 : 570;
  }
  if (state.phase === 'roll' && !matchMedia('(prefers-reduced-motion: reduce)').matches) delays.roll = TURN_FOCUS_MS + 100;
  // During a private response the latest public log item can still be
  // the preceding move. The walk is over by then.
  if (!skipWalk && !state.pending && state.move && state.log.at(-1)?.type === 'move' && !flatOnly &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    delays[state.phase] = Math.max(delays[state.phase], walkDuration(state.move, state) + 360);
  }
  botStep = setTimeout(() => {
    if (!soloPaused()) send({ type: 'advance' });
  }, delays[state.phase]);
}

// A solo detective can read the rules or put an iPad to sleep without missing
// the next question. A multiplayer host's own dialogs never pause the room.
function resumeSolo() {
  if (state?.solo) planBot();
}
document.addEventListener('visibilitychange', resumeSolo);
$('#settings').addEventListener('close', resumeSolo);
$('#journal').addEventListener('close', resumeSolo);
$('#modal').addEventListener('close', resumeSolo);

// Check the current private view after playback and when reconnecting.
// The marker prevents a repeated popup and never contains the cards.
function revealAfterMiss() {
  if (!state?.solution || state.solo || !state.gameId || state.phase === 'finished' ||
      !state.players.some(p => p.id === state.me && p.out) || accusationFilm || intro) return;
  if (state.pending?.by === state.me) {
    // Respond before showing or reopening the private solution.
    if ($('#modal[open] .private-solution')) {
      $('#modal').close();
      gameClick(state, { action: 'top' }, send, draw);
    }
    return;
  }
  const shown = read('private-reveal');
  if (shown?.game === state.gameId && shown.me === state.me) return;
  revealCentre(state);
  save('private-reveal', { game: state.gameId, me: state.me });
}

function showMiss(actor) {
  const own = actor.id === state.me;
  accusationFilm = playAccusation(actor, state.me, false, seen => {
    accusationFilm = null;
    if (!seen && !(own && state.solution)) notify(own ?
      t('Your accusation was wrong. Keep showing cards when asked.', '你的指控有誤，已出局。其他玩家提問時，請繼續出示相符的卡牌。') :
      t(`${actor.name} made a wrong accusation.`, `${actor.name} 指控錯誤，已出局。`));
    revealAfterMiss();
    mountBoard();
    planBot();
  });
}

function update(next) {
  // An invite carries only the room code. The room overrides any board
  // chosen locally, also on reload, before we paint the wheel or the lobby.
  if (next) selectScene(next.scene ?? 'manor');
  const changedCharacter = next?.phase === 'lobby' && (!state ||
    state.players.find(p => p.id === state.me)?.character !== next.players.find(p => p.id === next.me)?.character);
  const newGame = state?.gameId !== next?.gameId;
  if (!next || newGame) earlierRounds = [];
  else if (state?.log?.length && next.log?.[0]?.round > state.log[0].round) {
    earlierRounds.push(...state.log.filter(event => event.round < next.log[0].round));
  }
  // The flat board and reduced-motion mode have no animated footfalls.
  if (!newGame && !intro && next?.move && next.log?.at(-1)?.type === 'move' &&
      next.move.path?.length && (flatOnly || matchMedia('(prefers-reduced-motion: reduce)').matches) &&
      state?.players.some(p => p.id === next.move.player && p.pos !== next.move.to)) effects.step(1);
  if (!newGame && !intro && state?.phase === 'roll' && next?.phase === 'turn' && next.dice) effects.roll();
  const changed = newGame || state?.phase !== next?.phase || state?.turn !== next?.turn;
  const miss = newMiss(state, next);
  // A quick roll on another device must not cut off the public verdict.
  // A new case or accusation replaces the clip. A private reply takes priority.
  if (newGame || !next) openingMiss = null;
  if (accusationFilm && (!next || newGame || miss || next.pending?.by === next.me)) {
    accusationFilm.cancel();
    accusationFilm = null;
  }
  if (!next && state) {
    history.replaceState(null, '', location.pathname);
    entry.friends = entry.join = false;
    entry.code = '';
    if (!entry.returnTo) clearCase(state.gameId);
    resetTable();
    forgetLog();
    $('#settings').close();
    boardModule?.then(board => board?.unmount());
  }
  if (next && !next.solo && next.phase !== 'finished') entry.name = next.players.find(p => p.id === next.me).name;
  if (!next && !state) hostKey = '';
  if (next || !state) entry.returnTo = null;
  state = next;
  if (newGame && next?.gameId) {
    $('#settings').close();
    $('#settings').replaceChildren();
  } else if (next?.phase === 'lobby' && $('#settings').open) {
    showSettings(next);
  }
  // Friends skip the film independently. If our turn or a card request
  // arrives early, go straight to the mandatory draw. Keep the request.
  if (intro && newGame) intro.finish();
  else if (intro && (next.pending?.by === next.me ||
      (next.turnNumber > 1 && next.turn === next.me))) intro.spin();
  if (newGame && shouldOpen(next)) {
    intro = opening(next, () => {
      intro = null;
      if (openingMiss && state?.pending?.by !== state?.me) showMiss(openingMiss);
      openingMiss = null;
      mountBoard();
      planBot();
    });
  }
  if (miss) {
    if (intro) {
      openingMiss = miss;
      intro.spin();
    } else showMiss(miss);
  }
  planBot();
  const modal = $('#modal');
  if (!next || newGame || (next.phase === 'lobby' && modal.querySelector('[data-action="offer-swap"]')) ||
      (changed && modal.querySelector('.pick, [data-action="confirm-solve"], [data-action="confirm-passage"]'))) {
    modal.close();
    modal.contentBuilder = null;
    modal.replaceChildren();
  }
  draw(changedCharacter);
  revealAfterMiss();
  if (changed && (!next?.gameId || next.phase === 'finished' || next.turn === next.me ||
    next.pending?.by === next.me)) scrollTo(0, 0);
}

function selectScene(scene) {
  entry.scene = scene;
  if (scene) document.documentElement.dataset.scene = scene;
  else delete document.documentElement.dataset.scene;
}

function stationBack() {
  const backToModes = entry.friends && !!entry.scene;
  return `<button class="station-back" data-action="${backToModes ? 'modes' : 'boards'}" ${busy ? 'disabled' : ''}>
    <span aria-hidden="true">‹</span> ${backToModes ? t('Back to game modes', '返回遊戲模式') : boardHeading()}
  </button>`;
}

function continueSolo() {
  if (state || entry.friends) return '';
  const saved = solo.saved();
  if (!saved || (entry.scene && saved.scene !== entry.scene)) return '';
  const name = saved.scene === 'studio' ? t('Lucky Break', '大吉利是') : t('Midnight Express', '午夜特快');
  const round = Number(saved.round) || 1;
  return `<button class="resume-room resume-solo" data-action="resume-solo">${icon('record')}
    <span>${t('Continue solo game', '繼續單人遊戲')}
      <small>${name} · ${t(`Turn ${round}`, `第 ${round} 回合`)}</small></span>${icon('arrow')}</button>`;
}

function draw(changedCharacter = false) {
  const resume = entry.returnTo ? `<button class="resume-room" data-action="resume">${icon('ticket')}
    ${t('Return to room', '返回房間')} <b>${entry.returnTo}</b> ${icon('arrow')}</button>` : '';
  if (!state && !entry.scene && !entry.join) {
    document.body.className = 'choosing-board';
    document.title = boardHeading();
    $('#header').innerHTML = settingsButton();
    app.innerHTML = boardPicker(continueSolo() + resume);
    return;
  }
  const playing = state && state.phase !== 'lobby';
  const scroll = $('.records')?.scrollTop || 0;
  const notebook = $('.sheet')?.scrollTop || 0;
  const lobbyScroll = $('.lobby-pages')?.scrollTop || 0;
  const trades = $('.lobby-pages .trade')?.textContent;
  const pan = $('.pan');
  const x = pan?.scrollLeft || 0;
  const y = pan?.scrollTop || 0;
  document.body.className = playing ? 'playing' : state ? 'station waiting' :
    entry.friends && canPlay ? 'station room-entry' : 'station';
  document.title = (state?.code ? state.code + ' · ' : '') + (entry.scene ? title() : t('Join a room', '加入房間'));
  $('#header').innerHTML = `
    ${state ? '' : stationBack()}
    ${playing ? `<div class="brand">${gem} ${title()}</div>
      ${state.solo || state.phase === 'finished' ? '' : `<button class="plain code" data-action="copy">${state.code} ${icon('copy')}</button>`}
      <span class="round-phone">${t(`Turn ${state.round}`, `第 ${state.round} 回合`)}</span>
      <button class="plain table-people" data-action="players" aria-haspopup="dialog"
        aria-label="${t('View players', '查看玩家')}">${icon('users')} ${state.players.length}</button>` : ''}
    ${settingsButton()}`;
  app.innerHTML = playing ? gameView(state) : `
    ${entry.scene || !canPlay ? poster(entry.scene) : ''}
    <div class="boarding">
      ${continueSolo()}
      ${resume}
      ${state ? lobby(state, changedCharacter) : `<div class="ticket">${entry.friends ? entryForm() : modes()}</div>`}
      ${state ? `<div class="room-links"><button class="plain" data-action="leave">${t('Leave room', '離開房間')}</button>
        ${closeRoomButton()}</div>` : ''}
    </div>`;
  const pages = $('.lobby-pages');
  if (pages && trades === pages.querySelector('.trade')?.textContent) pages.scrollTop = lobbyScroll;
  if (playing) {
    placeZoomControl();
    placeMoveControl();
    if ($('#journal').open) renderJournal(state);
    updateTurnReminder();
    if ($('.records')) $('.records').scrollTop = scroll;
    $('.sheet').scrollTop = notebook;
    $('.pan').scrollLeft = x;
    $('.pan').scrollTop = y;
    mountBoard();
  }
}

// Another player can finish a turn or ask us to answer while we're reading.
// Keep the open sheet in place and offer a shortcut back without showing a card.
function updateTurnReminder() {
  const notice = !state.solo && ['roll', 'show'].includes(state.phase) && $('.notes .sheet-action');
  for (const panel of document.querySelectorAll('dialog[open]:not(#opening)')) {
    panel.querySelector('.return-board')?.remove();
    if (!notice || (panel.id === 'modal' && !panel.querySelector('.pocket,.inspect,.guest-roster,.note-detail,.legend'))) continue;
    const button = notice.cloneNode(true);
    button.className = 'return-board';
    button.dataset.action = 'return-board';
    button.setAttribute('aria-live', 'polite');
    panel.querySelector('.row')?.after(button);
  }
}

function mountBoard() {
  const target = $('#table');
  if (!target) return;
  function fallback(error) {
    // Do not try to create a fresh context on every turn on a device without GL.
    flatOnly = true;
    target.classList.add('flat');
    target.classList.remove('walking', 'inside-set', 'turn-focus');
    target.querySelector('canvas')?.remove();
    console.warn('Using the compact board because 3D rendering failed.', error);
  }
  // Preload during the opening, then mount once on the current, visible table.
  boardModule ??= import('./board.js').catch(fallback);
  if (intro || accusationFilm) return;
  boardModule.then(board => {
    if (!target.isConnected || !board || accusationFilm) return;
    if (flatOnly) return board.focusTurn(target, state);
    try {
      board.mount(target, state);
    } catch (error) {
      fallback(error);
      board.focusTurn(target, state);
    }
  });
}

function modes() {
  return `<div class="modes">
    <h2>${t('Choose how to play', '選擇遊戲模式')}</h2>
    <button class="primary" data-action="solo" aria-haspopup="dialog">${icon('name')} ${t('Single player', '單人遊戲')}</button>
    <p>${t('Play against 2–5 AI detectives.', '與 2 至 5 位電腦偵探較量。')}</p>
    <div class="perforation"></div>
    <button class="secondary" data-action="friends">${icon('users')} ${t('Play with friends', '與朋友同玩')}</button>
    <p>${t('Create a room or join with a code.', '建立房間，或用編號加入朋友的房間。')}</p>
  </div>`;
}

function closeRoomButton() {
  return !state?.solo && state?.me === state?.host ?
    `<button class="plain" data-action="close-room">${t('Close room', '關閉房間')}</button>` : '';
}

function entryForm() {
  const { name, code, join, size, scene } = entry;
  if (!canPlay) {
    const url = gameOrigin + '/' + (!scene || code ? '?room=' + code : '');
    if (!scene) return `<a class="primary" href="${url}">${t('Join room', '加入房間')} ${icon('arrow')}</a>`;
    return `<h2>${t('Play with 3–6 detectives', '3 至 6 人連線推理')}</h2>
      <p class="dedicated">${t('Open or join a game on cluedo.hillmanchan.com.', '請前往 cluedo.hillmanchan.com 建立或加入房間。')}</p>
      <a class="primary" href="${url}">${t('Play online', '連線遊戲')} ${icon('arrow')}</a>`;
  }
  return `<form id="entry" data-mode="${join ? 'join' : 'create'}">
    ${scene ? `<div class="tabs" role="group" aria-label="${t('Room', '房間')}">
      <button type="button" data-action="create" aria-pressed="${!join}">${t('Create room', '建立房間')}</button>
      <button type="button" data-action="join" aria-pressed="${join}">${t('Join room', '加入房間')}</button>
    </div>` : `<h2 class="join-heading">${t('Join room', '加入房間')}</h2>`}
    <div class="seat-form">
      <div class="room-field">
        <label for="name">${t('Your name', '你的名稱')}</label>
        <div class="input">${icon('name')}<input id="name" maxlength="20" required value="${escape(name)}"
          enterkeyhint="${nameKeyHint()}" placeholder="${t('Enter your name', '輸入你的名稱')}" autocomplete="nickname"></div>
      </div>
      <div class="room-field room-access">${roomAccess()}</div>
    </div>
    <div class="room-details">
      ${scene ? `<fieldset class="host-details" ${join ? 'disabled inert' : ''}>
        <fieldset class="room-count"><legend>${t('Number of players', '玩家人數')}</legend>
          <div class="numbers">${[3, 4, 5, 6].map(n => `<label><input type="radio" name="size" value="${n}"
            ${n === size ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div>
        </fieldset>
        ${gameSettings(null)}
        <button type="button" class="entry-options" data-action="settings">
          ${t('Game settings', '遊戲設定')} <span>${t('Normal', '普通')}</span> ${icon('arrow')}</button>
      </fieldset>` : ''}
      <div class="guest-details" ${join ? '' : 'inert'}>
        <b>${t('3–6 players', '3 至 6 人')}</b>
        <div class="guest-cast" aria-hidden="true">${Array.from({ length: 6 }, (_, i) =>
          `<span class="p${i}">${artwork(i)}</span>`).join('')}</div>
        <p>${scene ? t('Switch seats or characters in the lobby.', '加入房間後，可以更換座位或角色。') :
          t('You’ll play on the host’s board.', '加入房間後，將使用房主選擇的棋盤。')}</p>
      </div>
    </div>
    <div class="room-submit">
      <div class="perforation"></div>
      <button type="submit" class="primary" ${busy ? 'disabled' : ''}>${submitLabel()}</button>
    </div>
  </form>`;
}

function nameKeyHint() {
  return (entry.join ? !entry.code : privateAccess && !hostKey) ? 'next' : 'go';
}

function submitLabel() {
  const label = entry.join ? t('Join room', '加入房間') : t('Open room', '建立房間');
  return busy ? t('Connecting…', '連線中…') : `${label} ${icon('arrow')}`;
}

function roomAccess() {
  if (entry.join) return `<label for="code">${t('Room code', '房間編號')}</label>
    <div class="input">${icon('key')}<input id="code" required maxlength="6" pattern="[A-Za-z]{6}"
      autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" enterkeyhint="go"
      value="${entry.code}" placeholder="${t('6-letter code', '六個英文字母')}"></div>`;
  const switchAccess = production && !hostKey ? `<button class="host-switch" type="button" data-action="host-access">
    ${privateAccess ? t('Use verification', '改用驗證') : t('Use host key', '使用房主密碼')}</button>` : '';
  if (production && !hostKey && privateAccess) return `<span class="access-label"><label for="host-key">${t('Host key', '房主密碼')}</label>${switchAccess}</span>
    <div class="input">${icon('lock')}<input id="host-key" type="password" required maxlength="80"
      autocomplete="off" enterkeyhint="go" placeholder="${t('Private host key', '輸入私人房主密碼')}"></div>`;
  return `<span class="access-label">${t('Room code', '房間編號')}${switchAccess}</span><div class="room-issued">${icon('ticket')}
    ${t('Generated when you open', '建立房間後自動產生')}</div>`;
}

// Keep the ticket, name, tab focus and submit target in place. A credential
// stays in its own control and never becomes a guest code or a saved draft.
function switchRoomForm(form, join) {
  if (busy || !entry.scene || entry.join === join) return;
  entry.join = join;
  form.dataset.mode = join ? 'join' : 'create';
  for (const tab of form.querySelectorAll('.tabs button')) {
    tab.setAttribute('aria-pressed', String(tab.dataset.action === form.dataset.mode));
  }
  form.querySelector('#name').setAttribute('enterkeyhint', nameKeyHint());
  form.querySelector('.room-access').innerHTML = roomAccess();
  const controls = form.querySelector('.host-details');
  controls.disabled = join;
  controls.toggleAttribute('inert', join);
  form.querySelector('.guest-details').toggleAttribute('inert', !join);
  form.querySelector('[type=submit]').innerHTML = submitLabel();
}

function rules() {
  const steps = [
    t('Choose 3–6 players including yourself. In single player, pick the AI difficulty and the computers fill the other seats. With friends, share the six-letter room code or invite link. You can add computers too. Keep your host key private. The host starts once everyone is connected.',
      '每局有 3 至 6 位玩家，包括你在內。單人遊戲可自選難度，其餘座位由電腦玩家填補。與朋友同玩時，可分享由六個英文字母組成的房間編號或邀請連結，也可加入電腦玩家。請勿分享房主密碼。全員上線後，房主即可開始遊戲。'),
    t('You get a random character. When playing with friends, pick a portrait or seat to change it. Friends can accept a swap. Choose automatic marks and shown-card reminders before play. In a shared room the host chooses for everyone.',
      '角色由系統隨機分配。與朋友同玩時，可在開始前點選頭像或座位，更換角色或座位，也可向朋友提出交換。自動標記及出示卡牌提示須在開局前設定。多人遊戲由房主統一設定。'),
    t('One person, one weapon and one location are hidden. The remaining 18 cards are shuffled and dealt. You see your hand for two seconds before the wheel chooses who goes first. Play continues in seat order.',
      '從疑犯、武器及房間三類卡牌中各抽一張，密封作為答案。其餘 18 張洗勻後分發給所有玩家。發牌後，你的手牌會顯示兩秒，再由轉盤決定誰先開始，之後按座位順序輪流行動。'),
    t('Tap anywhere on the board to roll. Move up to the total. You can enter rooms marked ✓ this turn. Tap once to preview a route. Double-click the same destination or press the move button to confirm. If the room is too far, you’ll stop at the marked spot.',
      '點按棋盤任意位置擲骰。可移動的步數上限為兩顆骰子的總點數。標有 ✓ 的房間可在本回合進入。點選目的地即可預覽路線，連按兩次同一目的地或按移動按鈕即可確認。若步數不足，棋子會停在標示的位置。'),
    entry.scene === 'studio' ? t('Follow the dots along the steps and bridges. Diamonds mark entrances. Enter another set to ask a question. The fire stairs link the Mahjong Den and Rooftop. The freight lift links Karaoke and the Fish Stall. After rolling, a shortcut costs one step.',
      '沿着圓點上落樓梯、過橋，金色菱形代表入口。進入另一個場景後才可提問。麻雀館與唐樓天台由走火梯相連，卡拉OK與海鮮檔則由貨運升降機相連。擲骰後可用一步通過捷徑。') :
    t('Enter a different room to suggest. Secret passages link Kitchen to Study and Lounge to Conservatory. After rolling, you can take one for a single step.',
      '進入另一個房間後才可提問。廚房與書房之間、客廳與溫室之間各有一條密道，擲骰後可用一步通過。'),
    t('Choose a suspect, then a weapon. Check all three cards or go back before confirming. The suspect moves into the room. A × means no match, ? means choosing and ✓ means a card was shown privately.',
      '進入房間後，先選擇疑犯，再選擇武器。核對三張卡牌時可返回修改。確認後，疑犯會移至該房間。× 表示沒有相符的卡牌，? 表示正在選牌，✓ 表示已私下出示卡牌。'),
    t('Tap your portrait to check your hand. You can hide the case log in Settings. To answer a suggestion, tap one of the gold cards in the middle. Only you and the asker see the card. Tap its thumbnail to inspect it.',
      '點選自己的頭像即可查看手牌。你可以在「設定」中隱藏調查紀錄。回應提問時，請在畫面中央選一張金邊卡牌出示。只有你和提問者能看到牌面。點選縮圖即可放大。'),
    t('Notes are private. Red lines rule out cards in a hand. A red circle marks the only candidate left by your marks. Auto marks use passes and reveals. Choose ? or ! and tap one or more player numbers. On a phone tap a box to cycle marks. Tap a name to cross it out, circle it or clear it.',
      '只有你能查看筆記。紅線劃去已知有人持有的卡牌，紅圈標出同類中唯一可能的答案。自動標記會參考哪些玩家沒有相符的卡牌，以及你看過的卡牌。選擇「?」或「!」後，可選一個或多個玩家編號。在手機上重複點按方格可切換標記。點按卡名可依次劃去、圈起或清除標記。'),
    t('Roll and move first. At the end of your turn, choose End turn or Final accusation. A wrong accusation eliminates you. In a friends game, only you see the answer. You lose your turns and only show cards when asked. A correct accusation or being the last player wins. The room closes at the end. Review the board and log in this tab until you leave or refresh.',
      '擲骰並移動後，才可選擇「結束回合」或「最後指控」。指控錯誤即會出局，不能再移動或提問，但仍須按要求出示卡牌。多人遊戲只會向出局者公開答案。指控正確或成為最後一位未出局的玩家即可勝出。遊戲結束後房間會立即關閉，棋盤及紀錄只保留在此分頁，離開或重新整理後便會清除。'),
    t('Reopen in the same browser and choose Return to room. An idle lobby closes after 10 minutes with only the host or 15 minutes with guests. Games close after 60 minutes without play. If everyone disconnects, reconnect within 2 minutes.',
      '斷線後，使用同一個瀏覽器按「返回房間」。只有房主的等候室閒置 10 分鐘、有其他玩家時閒置 15 分鐘就會關閉。遊戲開始後，連續 60 分鐘無人行動便會關房。若全部人斷線，請在 2 分鐘內重新連線。')
  ];
  return [t('How to play', '玩法'), `<ol>${steps.map(step => `<li>${step}</li>`).join('')}</ol>`];
}

app.addEventListener('input', ({ target }) => {
  if (target.id === 'name') {
    target.setCustomValidity('');
    entry.name = target.value;
  }
  if (target.id === 'code') entry.code = target.value = target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 6);
  if (target.name === 'size') entry.size = Number(target.value);
});
app.addEventListener('change', ({ target }) => {
  if (state?.gameId) gameChange(state, target);
});
app.addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.isComposing || event.target.id !== 'name') return;
  const next = $('#host-key') || $('#code');
  if (event.target.value.trim() && next && !next.value) {
    event.preventDefault();
    next.focus();
  }
});
app.addEventListener('submit', async event => {
  if (event.target.id !== 'entry') return;
  event.preventDefault();
  if (busy || verifying) return;
  const { name, size, join, code } = entry;
  if (!join && (!entry.scene || !playableHere(entry.scene))) return;
  if (!name.trim()) {
    $('#name').setCustomValidity(t('Enter your name', '請輸入你的名稱'));
    $('#name').reportValidity();
    return;
  }
  if (join) {
    if (!room.resume(code)) room.open(code, { type: 'join', name });
    return;
  }
  const action = { type: 'create', name, size, settings: preferences(), scene: entry.scene };
  if (production && !hostKey && !privateAccess) {
    verifying = true;
    try {
      action.ticket = await requestTicket();
    } finally {
      verifying = false;
    }
    if (!action.ticket || !event.target.isConnected || entry.join) return;
  } else {
    action.hostKey = $('#host-key')?.value.trim() || hostKey;
  }
  room.open('new', action);
});

document.addEventListener('click', async event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  if (button.closest('#settings')) $('#settings').close();
  if (state?.phase === 'finished' && ['solo', 'create', 'join'].includes(action)) update(null);
  switch (action) {
    case 'skip-walk': {
      const table = $('#table.walking');
      if (!table || state?.scene !== 'studio') break;
      table.dispatchEvent(new window.CustomEvent('studio-view', { detail: { skip: true } }));
      if (state.solo) planBot(true);
      break;
    }
    case 'results':
      if (state?.phase === 'finished') dialog(() => resultView(state.result));
      break;
    case 'settings':
      showSettings(state);
      if (button.matches('.entry-options')) {
        $('#settings .game-settings')?.scrollIntoView?.({ block: 'nearest' });
      }
      break;
    case 'dismiss-settings': break;
    case 'return-board':
      $('#modal').close();
      $('#journal').close();
      if (state?.gameId) gameClick(state, { action: 'top' }, send, draw);
      break;
    case 'rules': dialog(rules); break;
    case 'close': $('#modal').close(); $('#modal').replaceChildren(); break;
    case 'choose-board':
      if (!playableHere(button.dataset.id)) break;
      selectScene(button.dataset.id);
      draw();
      ($('#name') || $('.modes button'))?.focus({ preventScroll: true });
      break;
    case 'boards': {
      const previous = entry.scene;
      selectScene(null);
      entry.friends = entry.join = false;
      entry.code = '';
      history.replaceState(null, '', location.pathname);
      draw();
      $(previous ? `.board-box[data-id="${previous}"]` : '.picker-links [data-action=join]')?.focus({ preventScroll: true });
      break;
    }
    case 'resume-solo':
      if (!state && !busy && !solo.resume()) {
        draw();
        notify(t('No saved solo game found.', '找不到單人遊戲存檔。'));
      }
      break;
    case 'solo': dialog(soloSetup); break;
    case 'solo-start': {
      const size = Number($('[name=solo-size]:checked').value);
      const settings = {
        difficulty: $('#solo-setup [name=solo-difficulty]:checked').value,
        autoMarks: $('#solo-auto-marks').checked,
        showHistory: $('#solo-show-history').checked
      };
      const saved = solo.saved();
      if (saved) {
        pendingSolo = { size, settings, scene: entry.scene, id: saved.id };
        dialog(() => [t('Replace your saved game?', '取代單人遊戲存檔？'),
          `<p>${t('Starting a new game will replace your unfinished solo game and its notes.',
            '開始新遊戲會取代尚未完成的單人遊戲及筆記。')}</p>
          <div class="review-actions">
            <button class="secondary" data-action="close">${t('Keep saved game', '保留存檔')}</button>
            <button class="primary" data-action="replace-solo">${t('Replace saved game', '取代存檔')}</button>
          </div>`, { settings: false }]);
      } else {
        $('#modal').close();
        solo.start(size, settings, entry.scene);
      }
      break;
    }
    case 'replace-solo': {
      if (!pendingSolo || state || busy) break;
      const { size, settings, scene, id } = pendingSolo;
      pendingSolo = null;
      $('#modal').close();
      if (!solo.start(size, settings, scene, id)) {
        draw();
        notify(t('Your saved game changed. Please check it before starting again.',
          '存檔已更新，請先查看再開始新遊戲。'));
      }
      break;
    }
    case 'modes':
      entry.friends = entry.join = false;
      history.replaceState(null, '', location.pathname);
      draw();
      $('.modes [data-action=friends]')?.focus({ preventScroll: true });
      break;
    case 'friends':
      entry.friends = true;
      entry.join = !hostKey;
      draw();
      break;
    case 'host-access':
      if (busy || verifying || entry.join) break;
      privateAccess = !privateAccess;
      $('.room-access').innerHTML = roomAccess();
      $('#name').setAttribute('enterkeyhint', nameKeyHint());
      ($('#host-key') || $('.host-switch')).focus();
      break;
    case 'retry': room.reconnect(); break;
    case 'resume':
      if (!room.resume(entry.returnTo, true)) {
        entry.returnTo = null;
        draw();
        notify(t('Your return pass has expired.', '返回房間的連結已過期。'));
      }
      break;
    case 'create':
    case 'join':
      if (action === 'create' && !entry.scene) break;
      if (button.closest('#entry')) {
        switchRoomForm(button.form, action === 'join');
        break;
      }
      $('#modal').close();
      $('#modal').replaceChildren();
      entry.friends = true;
      entry.join = action === 'join';
      draw();
      break;
    case 'copy': {
      const url = invite(state.code);
      try {
        await navigator.clipboard.writeText(url);
        notify(t('Invite link copied', '已複製邀請連結'));
      } catch {
        dialog(() => [t('Invite link', '邀請連結'), `<input readonly value="${escape(url)}">`]);
        $('#modal input').select();
      }
      break;
    }
    case 'start':
    case 'bot':
    case 'leave':
    case 'end':
    case 'skip':
    case 'remove':
      send(action === 'remove' ? { type: action, id: Number(button.dataset.id) } : { type: action });
      break;
    case 'exit':
      if (state.phase === 'finished') {
        dialog(() => [t('Leave the review?', '離開重溫畫面？'),
          `<p>${t('Your board and case log will be cleared from this tab.',
            '離開後，此分頁的棋盤及調查紀錄將會清除。')}</p>
          <div class="review-actions">
            <button class="secondary" data-action="close">${t('Stay', '留下')}</button>
            <button class="primary" data-action="confirm-exit">${t('Leave review', '離開重溫')}</button>
          </div>`, { settings: false }]);
        break;
      }
      if (state.solo) {
        dialog(() => [t('End this game?', '結束本局遊戲？'), `<p>${solo.savedHere ?
          t('Ending this game deletes its save and notes. To continue later, just close this tab.',
            '結束遊戲會清除本局存檔及筆記。想稍後繼續，只需直接關閉此分頁。') :
          t('This browser can’t save your progress. Keep this tab open to continue.',
            '此瀏覽器無法儲存進度。要繼續遊戲，請保持此分頁開啟。')}</p>
          <div class="review-actions">
            <button class="secondary" data-action="close">${t('Stay', '留下')}</button>
            <button class="primary" data-action="confirm-exit">${t('End game', '結束遊戲')}</button>
          </div>`, { settings: false }]);
        break;
      }
      dialog(() => [t('Exit this game?', '離開遊戲？'), `<p>${othersOnline() ?
        t('Your seat will be offline. Choose Return to room in the same browser to rejoin.', '你的座位將顯示為離線。使用同一個瀏覽器，按「返回房間」即可繼續遊戲。') :
        t('You’re the last person online. Exiting will close this room for everyone.', '你是最後一位在線玩家。離開後房間將會關閉，所有人都無法再加入。')}</p>
        <button class="primary" data-action="confirm-exit">${t('Exit game', '離開遊戲')}</button>
        ${closeRoomButton()}`]);
      break;
    case 'close-room':
      dialog(() => [t('Close this room?', '關閉房間？'), `<p>${t('This ends the game for everyone and frees one of the five rooms. You can’t undo this.', '關閉房間將結束所有人的遊戲，並騰出一個房間名額。此操作無法復原。')}</p>
        <button class="primary" data-action="confirm-close">${t('Close for everyone', '確認關閉房間')}</button>`]);
      break;
    case 'confirm-close':
      $('#modal').close();
      room.send({ type: 'close' });
      break;
    case 'confirm-exit':
      if (state.phase === 'finished') return update(null);
      if (state.solo) return solo.exit();
      entry.returnTo = othersOnline() ? state.code : null;
      room.exit(!!entry.returnTo);
      break;
    default:
      if (state?.gameId) gameClick(state, button.dataset, send, draw, event);
      else if (state?.phase === 'lobby') lobbyClick(state, button.dataset, send);
  }
});
function othersOnline() {
  return state?.players.some(p => !p.bot && p.online && p.id !== state.me);
}

configure(() => {
  refreshDialog();
  if (intro) {
    intro.translate();
    if (read('intro', 'localStorage') === false) intro.quickReveal();
  }
  draw();
}, () => state, send);
draw();
if (canPlay && entry.code) room.resume(entry.code);
else if (roomParam === null && !hostKey && new URL(location.href).searchParams.has('solo')) solo.resume();
