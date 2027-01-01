import { $, escape, icon, t } from './ui.js';
import { cardName } from './cards.js';
import { artwork } from './evidence.js';
import { releaseMovie, startMovie } from './movies.js';

// A turn advances on a failed accusation. Presence broadcasts can carry
// the same last log entry for some time. Never replay that entry on rejoin.
export function newMiss(previous, next) {
  if (!previous?.gameId || previous.gameId !== next?.gameId || next.phase !== 'roll' ||
      previous.turnNumber + 1 !== next.turnNumber) return;
  const event = next.log.at(-1);
  if (event?.type === 'solve' && event.correct === false && event.turnNumber === previous.turnNumber &&
      previous.turn === event.player) return next.players.find(p => p.id === event.player);
}

// A last detective can win on another person's mistake. The public turn
// immediately before the terminal message belongs to the accuser in that case.
export function finalAccuser(state, result) {
  if (!state?.players) return;
  return state.players.find(p => result.reason === 'solved' ? p.name === result.winner : p.id === state.turn);
}

// The movie contains only the envelope and face-down backs. The actor is
// composited locally. No private hand, choice or result goes into a media URL.
export function playAccusation(actor, me, correct, onDone) {
  const stage = $('#accusation-film');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const still = reduce || window.navigator.connection?.saveData;
  const self = actor.id === me;
  const who = self ? t('You', '你') : escape(actor.name);
  const character = cardName(actor.character);
  const title = t('Final accusation', '最後指控');
  const verdict = correct ? t('Case solved', '成功破案') : t('Wrong accusation', '指控錯誤');
  let timer, closed = false, revealed = false;
  stage.innerHTML = `<div class="case-shot">
    <video muted playsinline aria-hidden="true" preload="none"></video>
    <div class="case-mask"></div>
    <div class="accuser p${actor.character}">
      <h2 id="charge-title">${title}</h2>
      <span class="portrait">${artwork(actor.character)}</span>
      <h3><bdi>${who}</bdi></h3>
      <span class="charge-role">${character}</span>
    </div>
    <div class="case-stamp" role="status" aria-live="polite"></div>
    <button class="skip-accusation">${t('Skip', '跳過')} ${icon('arrow')}</button>
  </div>`;
  const video = stage.querySelector('video');
  const request = new AbortController();
  const skip = stage.querySelector('button');
  const stamp = stage.querySelector('.case-stamp');
  function finish(cancel = false) {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    stage.oncancel = stage.onclose = null;
    video.onended = video.onerror = video.onplaying = null;
    request.abort();
    releaseMovie(video);
    stage.close();
    stage.replaceChildren();
    if (!cancel) onDone(revealed);
  }
  function showResult() {
    if (closed || revealed) return;
    revealed = true;
    request.abort();
    clearTimeout(timer);
    video.pause();
    stamp.classList.add(correct ? 'solved' : 'missed');
    stamp.innerHTML = `${icon(correct ? 'check' : 'close')} ${verdict}`;
    skip.innerHTML = `${t('Continue', '繼續')} ${icon('arrow')}`;
    timer = setTimeout(() => finish(), correct ? 820 : 1300);
  }
  function fallback() {
    if (closed || revealed) return;
    video.onerror = video.onplaying = null;
    clearTimeout(timer);
    timer = setTimeout(showResult, 900);
  }
  stage.oncancel = event => { event.preventDefault(); finish(); };
  stage.onclose = () => { if (!stage.open) finish(); };
  skip.onclick = () => finish();
  stage.showModal();
  if (still) {
    showResult();
  } else {
    video.onended = showResult;
    video.onerror = fallback;
    video.onplaying = () => {
      video.onplaying = null;
      if (closed || revealed) return;
      video.classList.add('running');
      clearTimeout(timer);
      timer = setTimeout(showResult, 3000);
    };
    timer = setTimeout(showResult, 3200);
    startMovie(video, './accusation.mp4', request.signal).catch(fallback);
  }
  return { cancel: () => finish(true) };
}
