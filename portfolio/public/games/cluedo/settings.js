import { $, icon, read, save, t, zh } from './ui.js';
import { DEFAULT_SETTINGS, SOLO_DIFFICULTIES } from './engine.js';
import { listenForPlayback, music, effects } from './score.js';

const keys = { autoMarks: 'auto-marks', showHistory: 'show-history' };

export function preferences() {
  return {
    ...DEFAULT_SETTINGS,
    autoMarks: read(keys.autoMarks, 'localStorage') !== false,
    showHistory: read(keys.showHistory, 'localStorage') !== false
  };
}

function toggle(id, title, checked, key, hint) {
  return `<label class="setting"><span>${title}${hint ? `<small id="${id}-hint">${hint}</small>` : ''}</span>
    <input type="checkbox" role="switch" id="${id}" ${key ? `data-rule="${key}"` : ''} ${checked ? 'checked' : ''}
      ${hint ? `aria-label="${title}" aria-describedby="${id}-hint"` : ''}>
  </label>`;
}

const soloSizes = [3, 4, 5, 6];
const difficultyName = level => ({
  easy: t('Easy', '簡單'), normal: t('Normal', '普通'), hard: t('Hard', '困難')
})[level];
const difficultyHint = level => ({
  easy: t('AI may repeat clues and show different cards.', '電腦玩家有時會重複提問，也可能出示不同的卡牌。'),
  normal: t('AI follows clues from its own questions.', '電腦玩家會根據自己提問所得的線索推理。'),
  hard: t('AI also learns from other players’ answers.', '電腦玩家還會參考其他玩家的回答。')
})[level];
const opponents = size => t(`You + ${size - 1} AI`, `你與 ${size - 1} 位電腦玩家`);

// Keep solo difficulty separate from the Normal-only room preference.
function soloDifficulty() {
  const level = read('solo-difficulty', 'localStorage');
  return SOLO_DIFFICULTIES.includes(level) ? level : DEFAULT_SETTINGS.difficulty;
}

export function soloSetup() {
  const previous = read('solo-size', 'localStorage');
  const size = soloSizes.includes(previous) ? previous : 3;
  const level = soloDifficulty();
  const { autoMarks, showHistory } = preferences();
  const choices = (items, name, selected, label) => `<div class="numbers">
    ${items.map(value => `<label><input type="radio" name="${name}" value="${value}"
      ${value === selected ? 'checked' : ''}><span>${label(value)}</span></label>`).join('')}
    </div>`;
  return [t('Single player', '單人遊戲'), `<div id="solo-setup">
    <div class="solo-choices">
      <fieldset>
        <legend>${t('Players', '玩家人數')}<output id="solo-count">${opponents(size)}</output></legend>
        ${choices(soloSizes, 'solo-size', size, String)}
      </fieldset>
      <fieldset class="solo-level" aria-describedby="solo-hint">
        <legend>${t('AI difficulty', '電腦難度')}</legend>
        ${choices(SOLO_DIFFICULTIES, 'solo-difficulty', level, difficultyName)}
        <small id="solo-hint" aria-live="polite">${difficultyHint(level)}</small>
      </fieldset>
    </div>
    <div class="solo-aids">
      ${toggle('solo-auto-marks', t('Automatic marks', '自動標記'), autoMarks, 'autoMarks',
        t('Mark passes and cards you see.', '標記沒有相符卡牌的玩家及你看過的卡牌。'))}
      ${toggle('solo-show-history', t('Shown-card reminders', '出示卡牌提示'), showHistory, 'showHistory',
        t('Track who saw each of your cards.', '記錄你曾向哪些玩家出示每張手牌。'))}
      <button class="primary" data-action="solo-start">${t('Start game', '開始遊戲')} ${icon('arrow')}</button>
    </div>
  </div>`];
}

// The lobby is shared. Preferences are personal defaults for a new game, never
// an override of the host's choices when joining or reconnecting.
export function gameSettings(state, prefix = 'room-') {
  const locked = state && state.host !== state.me;
  const selected = state?.settings ?? preferences();
  const solo = !state && !prefix && !$('#entry');
  const level = solo ? soloDifficulty() : selected.difficulty;
  const title = solo ? t('Solo difficulty', '單人難度') : t('Difficulty', '難度');
  return `<fieldset class="game-settings" ${locked ? 'disabled' : ''}>
    <legend>${t('Game settings', '遊戲設定')}</legend>
    <label class="setting difficulty">
      <span>${title}</span>
      <select id="${prefix}difficulty" aria-label="${title}" ${solo ? 'name="solo-difficulty"' : ''}>
        ${SOLO_DIFFICULTIES.map(value => {
          const soon = !solo && value !== 'normal';
          return `<option value="${value}" ${value === level ? 'selected' : ''} ${soon ? 'disabled' : ''}>
            ${difficultyName(value)}${soon ? t(' · Coming soon', ' · 即將推出') : ''}</option>`;
        }).join('')}
      </select>
    </label>
    ${solo ? '' : `<small>${t('Easy and Hard coming soon', '簡單及困難模式即將推出')}</small>`}
    ${toggle(prefix + keys.autoMarks, t('Automatic marks', '自動標記'), selected.autoMarks, 'autoMarks')}
    ${toggle(prefix + keys.showHistory, t('Shown-card reminders', '出示卡牌提示'), selected.showHistory, 'showHistory')}
    <small>${t('Remember who has seen each card in your hand.', '記錄你曾向哪些玩家出示每張手牌。')}</small>
    ${locked ? `<p class="host-only">${t('Only the host can change these settings.', '只有房主可以更改這些設定。')}</p>` : ''}
  </fieldset>`;
}

export function showSettings(state) {
  const panel = $('#settings');
  const playing = !!state?.gameId;
  panel.innerHTML = `<div class="row">
    <h2 id="settings-title">${t('Settings', '設定')}</h2>
    <button class="plain" data-action="dismiss-settings" aria-label="${t('Close settings', '關閉設定')}">${icon('close')}</button>
  </div>
  <div class="setting">
    <label for="language">${t('Language', '語言')}</label>
    <select id="language">
      <option value="en" lang="en" ${zh() ? '' : 'selected'}>English</option>
      <option value="zh-HK" lang="zh-HK" ${zh() ? 'selected' : ''}>繁體中文</option>
    </select>
  </div>
  ${toggle('music', t('Music', '背景音樂'), music.enabled())}
  <label class="setting volume">
    <span>${t('Music volume', '音樂音量')}</span>
    <input type="range" id="volume" min="0" max="100" step="1" value="${music.level()}" ${music.enabled() ? '' : 'disabled'}>
    <output for="volume">${music.level()}%</output>
  </label>
  ${toggle('effects', t('Sound effects', '遊戲音效'), effects.enabled(), null, t('Pencil strokes, footsteps and dice', '書寫聲、腳步聲及擲骰聲'))}
  <label class="setting volume">
    <span>${t('Effects volume', '音效音量')}</span>
    <input type="range" id="effects-volume" min="0" max="100" step="1" value="${effects.level()}" ${effects.enabled() ? '' : 'disabled'}>
    <output for="effects-volume">${effects.level()}%</output>
  </label>
  ${toggle('intro', t('Show opening film', '播放片頭'), read('intro', 'localStorage') !== false, null,
    t('When off, a 1-second board preview leads to the deal and wheel.', '關閉後會先顯示棋盤 1 秒，再發牌及轉動轉盤。'))}
  ${toggle('case-log', t('Show case log', '顯示調查紀錄'), read('case-log', 'localStorage') !== false, null,
    t('Only affects your view on this device.', '只影響你在此裝置上的畫面。'))}
  ${playing ? '' : gameSettings(state, '')}
  <div class="setting-links">
    <button class="plain" data-action="rules">${icon('help')} ${t('How to play', '玩法')}</button>
    ${playing ? `<button class="plain leave" data-action="exit">${state.phase === 'finished' ? t('Leave review', '離開重溫') : t('Exit game', '離開遊戲')}</button>` : ''}
  </div>`;
  if (!panel.open) panel.showModal();
}

// Native dialog backdrops retarget a tap to the dialog. Check the rectangle so
// padding, disabled options and empty areas inside the sheet stay interactive.
function outsideClick(event) {
  const panel = event.target;
  if (!panel.matches('dialog[open]:not(#opening)')) return;
  const box = panel.getBoundingClientRect();
  if (event.clientX < box.left || event.clientX > box.right ||
      event.clientY < box.top || event.clientY > box.bottom) panel.close();
}

export function configure(draw, getState, send) {
  listenForPlayback();
  document.addEventListener('click', outsideClick);
  const panel = $('#settings');
  panel.addEventListener('input', ({ target }) => {
    const channel = target.id === 'volume' ? music : target.id === 'effects-volume' ? effects : null;
    if (!channel) return;
    channel.setLevel(target.value);
    panel.querySelector(`output[for="${target.id}"]`).textContent = channel.level() + '%';
  });
  panel.addEventListener('change', ({ target }) => {
    const { id, checked, value } = target;
    if (id === 'music') {
      music.toggle(checked);
      $('#volume').disabled = !checked;
    } else if (id === 'effects') {
      effects.toggle(checked);
      $('#effects-volume').disabled = !checked;
    } else if (id === 'language') {
      document.documentElement.lang = value;
      save('lang', value, 'localStorage');
      draw();
      showSettings(getState());
      $('#language').focus({ preventScroll: true });
    } else if (id === 'case-log') {
      save(id, checked, 'localStorage');
      if (!checked && $('#journal').open) $('#journal').close();
      if (getState()?.gameId) draw();
    } else if (id === 'intro') {
      save(id, checked, 'localStorage');
      if ($('#opening').open) draw();
    }
  });
  document.addEventListener('change', ({ target }) => {
    if (target.name === 'solo-size') {
      const size = Number(target.value);
      save('solo-size', size, 'localStorage');
      $('#solo-count').textContent = opponents(size);
      return;
    }
    if (target.name === 'solo-difficulty') {
      const level = target.value;
      save('solo-difficulty', level, 'localStorage');
      for (const input of document.querySelectorAll('#solo-setup [name=solo-difficulty]')) {
        input.checked = input.value === level;
      }
      if ($('#solo-hint')) $('#solo-hint').textContent = difficultyHint(level);
      return;
    }
    const key = target.dataset.rule;
    if (!Object.hasOwn(keys, key)) return;
    const state = getState();
    if (state && (state.gameId || state.host !== state.me)) return;
    save(keys[key], target.checked, 'localStorage');
    if (state) send({ type: 'configure', settings: { [key]: target.checked } });
    for (const other of document.querySelectorAll(`[data-rule="${key}"]`)) other.checked = target.checked;
  });
}
