import { $, dialog, escape, gem, icon, t, title } from './ui.js';
import { artwork } from './evidence.js';
import { cardName } from './cards.js';
import { freeChoices } from './engine.js';
import { gameSettings } from './settings.js';

const who = (s, id) => s.players.find(p => p.id === id);
const name = p => `<bdi>${escape(p.name)}</bdi>`;
const chairName = n => t(`Seat ${n + 1}`, `${n + 1} 號座位`);
const choiceName = (type, value) => type === 'seat' ? chairName(value) : cardName(value);

function randomButton(s, type) {
  const text = type === 'seat' ? t('Random seat', '隨機座位') : t('Random character', '隨機角色');
  if (!freeChoices(s, type).length) return '';
  return `<button class="shuffle" data-action="random-${type}">${icon('shuffle')} ${text}</button>`;
}

function cast(s, id, changed) {
  const p = s.players.find(p => p.character === id);
  const mine = p?.id === s.me;
  const swap = p && !mine && p.online;
  const label = !p ? t('Available', '可選') : mine ? t('You', '你') : name(p);
  const action = p && !p.online ? t('Offline', '離線') : swap ?
    p.bot ? t('Swap with computer', '與電腦交換') : t('Ask to swap', '提出交換') :
    mine ? t('Your character', '你的角色') : t('Choose', '選擇');
  return `<button class="cast-choice p${id} ${!p ? 'vacant' : mine ? 'mine' : 'taken'}${changed && mine ? ' dealt' : ''}"
    data-action="character" data-id="${id}" aria-pressed="${mine}" title="${action} · ${cardName(id)}"
    ${mine || (p && !p.online) ? 'disabled' : ''}>
    <span class="painting">${artwork(id)}
      ${mine ? `<span class="selected">${icon('check')}</span>` : ''}
      <strong>${cardName(id)}</strong>
    </span>
    <span class="played-by">${swap ? icon('swap') : ''}${label}</span>
  </button>`;
}

function seat(s, n) {
  const p = s.players.find(p => p.chair === n);
  const mine = p?.id === s.me;
  const role = !p ? t('Open seat', '空位') : !p.online ? t('Offline', '離線') :
    p.bot ? t('Computer', '電腦') : p.id === s.host ? t('Host', '房主') : t('Online', '在線');
  const canRemove = p && (!p.online || p.bot) && s.me === s.host;
  const movable = !p || (!mine && p.online);
  const text = !p ? t('Sit here', '入座') : p.bot ? t('Swap', '交換') : t('Ask to swap', '提出交換');
  return `<li class="${p ? 'p' + p.character : 'empty'}${mine ? ' your-seat' : ''}" data-chair="${n}">
    <span class="seat-number" aria-label="${chairName(n)}">${n + 1}</span>
    <span class="seat-face">${p ? artwork(p.character) : icon('name')}</span>
    <div class="identity">
      ${p ? `<b title="${escape(p.name)}">${name(p)}${mine ? `<em>${t('You', '你')}</em>` : ''}</b>
        <small>${p.id === s.host ? icon('crown') : ''}${role} · ${cardName(p.character)}</small>` : `<b>${role}</b>`}
    </div>
    ${movable ? `<button data-action="seat" data-id="${n}" aria-label="${text} · ${chairName(n)}" title="${text}">
      ${p ? icon('swap') : text}</button>` : ''}
    ${canRemove ? `<button class="remove" data-action="remove" data-id="${p.id}" aria-label="${t('Remove', '移除')} ${escape(p.name)}">${icon('close')}</button>` : ''}
  </li>`;
}

function requests(s) {
  return s.players.filter(p => p.offer).map(p => {
    const { type, give, want, to } = p.offer;
    const outgoing = p.id === s.me;
    const person = name(outgoing ? who(s, to) : p);
    const mine = choiceName(type, outgoing ? give : want);
    const theirs = choiceName(type, outgoing ? want : give);
    const message = outgoing ?
      t(`Waiting for ${person} to trade ${theirs} for ${mine}.`, `正在等候 ${person} 同意以${theirs}交換你的${mine}。`) :
      t(`${person} offers ${theirs} for your ${mine}.`, `${person} 希望以${theirs}交換你的${mine}。`);
    return `<div class="trade" role="status"><span>${message}</span>
      ${outgoing ? '' : `<button data-action="accept-swap" data-kind="${type}" data-id="${give}" data-player="${p.id}">${t('Accept', '接受')}</button>`}
      <button data-action="decline" data-id="${p.id}">${outgoing ? t('Cancel', '取消') : t('Decline', '拒絕')}</button>
    </div>`;
  }).join('');
}

let lobbyCode, lobbyPage;

export function lobby(s, changed = false) {
  const { code, players, size, host, me } = s;
  if (code !== lobbyCode) {
    lobbyCode = code;
    lobbyPage = 'cast';
  }
  const missing = size - players.filter(p => p.online).length;
  const pages = [
    ['cast', t('Characters', '角色')],
    ['seats', t('Players', '玩家') + ` ${size - missing}/${size}`],
    ['rules', t('Options', '設定')]
  ];
  return `<section class="lobby" data-pane="${lobbyPage}">
    <header class="invite-block">
      <div class="waiting-title">${gem}<h1>${s.scene === 'studio' ? title() : t('The waiting room', '候車室')}</h1></div>
      <button data-action="copy" class="copy-ticket">
        <span><small>${t('Room code', '房間編號')}</small><strong class="room-code">${code}</strong></span>
        <span>${icon('copy')} ${t('Copy invite', '複製邀請')}</span>
      </button>
    </header>
    <nav class="lobby-tabs" aria-label="${t('Waiting room', '候車室')}">
      ${pages.map(([key, label]) => `<button data-action="lobby-page" data-id="${key}"
        aria-pressed="${key === lobbyPage}">${label}</button>`).join('')}
    </nav>
    <div class="lobby-pages">
    <div class="casting">
      <div class="row"><h2>${t('Choose your character', '選擇角色')}</h2>${randomButton(s, 'character')}</div>
      <div class="cast-list">${Array.from({ length: 6 }, (_, id) => cast(s, id, changed)).join('')}</div>
    </div>
    ${requests(s)}
    <div class="guest-book">
      <section class="seats">
        <div class="row"><h2>${t('Players', '玩家')} <span aria-live="polite">${size - missing} / ${size}</span></h2>
          ${randomButton(s, 'seat')}</div>
        <ol>${Array.from({ length: size }, (_, i) => seat(s, i)).join('')}</ol>
        ${me === host && players.length < size ? `<button class="add-bot" data-action="bot">
          ${icon('plus')} ${t('Add computer player', '加入電腦玩家')}</button>` : ''}
      </section>
      ${gameSettings(s)}
    </div>
    </div>
    <footer class="start-case">
      <span>${t('The wheel picks who goes first.', '由轉盤決定誰先開始。')}</span>
      ${me === host ? `<button class="primary" data-action="start" ${missing ? 'disabled' : ''}>
        ${missing ? t(`Waiting for ${missing} more`, `尚欠 ${missing} 人`) : t('Start game', '開始遊戲')} ${missing ? '' : icon('arrow')}</button>` :
        `<b>${t('Waiting for the host to start…', '正在等候房主開始遊戲…')}</b>`}
    </footer>
  </section>`;
}

export function lobbyClick(s, { action, id, kind, player }, send) {
  if (action === 'lobby-page' && ['cast', 'seats', 'rules'].includes(id)) {
    lobbyPage = id;
    $('.lobby').dataset.pane = id;
    for (const button of document.querySelectorAll('.lobby-tabs button')) {
      button.setAttribute('aria-pressed', String(button.dataset.id === id));
    }
    $('.lobby-pages').scrollTop = 0;
    return;
  }
  const to = Number(id);
  if (action === 'random-character' || action === 'random-seat') return send({ type: action.slice(7), to: 'random' });
  if (action === 'decline') return send({ type: 'decline', from: to });
  if (action === 'accept-swap') return send({ type: kind, to, accept: Number(player) });
  if (action === 'offer-swap') {
    $('#modal').close();
    return send({ type: kind, to, ask: Number(player) });
  }
  if (!['seat', 'character'].includes(action)) return;
  const key = action === 'seat' ? 'chair' : 'character';
  const other = s.players.find(p => p[key] === to);
  if (!other || other.bot) return send({ type: action, to });
  if (other.id === s.me || !other.online) return;
  dialog(() => {
    const target = name(other);
    const mine = choiceName(action, who(s, s.me)[key]);
    const theirs = choiceName(action, to);
    return [t('Ask to swap?', '提出交換？'), `<p>${t(`Offer ${target} your ${mine} for ${theirs}?`, `要用你的${mine}交換 ${target} 的${theirs}嗎？`)}</p>
      <button class="primary" data-action="offer-swap" data-kind="${action}" data-id="${to}" data-player="${other.id}">
        ${t('Send request', '提出要求')}</button>`];
  });
}
