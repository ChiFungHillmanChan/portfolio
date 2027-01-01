import { gem, icon, t } from './ui.js';
import { playableHere } from './availability.js';

export const boardHeading = () => t('Choose a board', '選擇棋盤');

export function boardPicker(resume) {
  const studio = playableHere('studio');
  const studioAction = studio ? 'data-action="choose-board"' : 'disabled';
  const studioLabel = t(studio ? 'Lucky Break · Hong Kong Film Studio' : 'Lucky Break', '香港電影廠');
  const status = studio ? icon('arrow') :
    `<span class="coming-soon">${icon('lock')}${t('Coming soon', '即將推出')}</span>`;
  return `<section class="board-picker" aria-labelledby="board-heading">
    <h1 id="board-heading">${boardHeading()}</h1>
    <div class="board-boxes">
      <button class="board-box" data-action="choose-board" data-id="manor">
        <span class="box-cover"><img src="./midnight.webp" alt="">
          <span class="manor-logo">${gem}${t('Midnight<br>Express', '午夜特快')}</span>
        </span>
        <span class="box-spine"><span>${t('Ashwick Manor', '艾士域大宅')}</span>${icon('arrow')}</span>
      </button>
      <button class="board-box featured-studio" data-id="studio" ${studioAction}>
        <span class="box-cover"><img src="./studio/poster.webp" alt="">
          <img class="studio-logo" src="./studio/title.webp" alt="大吉利是">
        </span>
        <span class="box-spine"><span>${studioLabel}</span>${status}</span>
      </button>
    </div>
    <div class="picker-links">
      ${resume}
      <button class="plain" data-action="join">${icon('users')}${t('Join with a code', '輸入房間編號加入')}</button>
      <p class="tabletop-notes">
        ${t('Playing on a physical board and need notes?', '使用實體棋盤時，需要記錄線索嗎？')}
        <a href="./notes.html">${icon('book')} ${t('Tabletop note sheet', '實體棋盤紀錄表')}</a>
      </p>
    </div>
  </section>`;
}

export function poster(scene) {
  if (scene === 'studio') {
    return `<div class="poster studio-poster">
      <h1><img class="studio-logo" src="./studio/title.webp" alt="大吉利是"></h1>
      <p>${t('Lucky Break · Hong Kong, 1996<br>The lights went out on the last take.<br>Who killed the producer?',
        '煞科當晚，電影廠突然停電。<br>誰殺害了監製？')}</p>
    </div>`;
  }
  if (!scene) return `<div class="poster"><h1>${t('Join a room', '加入房間')}</h1>
    <p>${t('You’ll play on the host’s board.', '加入房間後，將使用房主選擇的棋盤。')}</p></div>`;
  return `<div class="poster">
    <div class="emblem">${gem}</div>
    <h1>${t('Midnight <br>Express', '午夜特快')}</h1>
    <p>${t('A crime at the manor. Find the culprit, <br>the weapon and the room.', '大宅發生了一宗命案。<br>請找出兇手、兇器及案發房間。')}</p>
  </div>`;
}
