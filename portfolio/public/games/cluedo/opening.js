import { dealCards } from './deal.js';
import { $, caseStorage, escape, gem, read, settingsButton, t, title } from './ui.js';
import { cardName } from './cards.js';
import { artwork } from './evidence.js';
import { localPlayback, releaseMovie, startMovie } from './movies.js';
import { mapFor } from './map.js';

// Keep cellular and phone playback light, including a phone turned sideways.
// The HD master has its index at the front for immediate native playback.
export function preferHD() {
  const network = window.navigator.connection;
  const limited = network?.saveData || ['slow-2g', '2g', '3g'].includes(network?.effectiveType) ||
    (network?.downlink > 0 && network.downlink < 5);
  return !limited && matchMedia('(min-width:720px) and (min-height:561px), (min-width:970px)').matches;
}

const manorShades = ['#942d3b', '#986120', '#907b62', '#12634c', '#244e8b', '#664082'];
const studioShades = ['#b42f32', '#087b60', '#713a89', '#254e96', '#bf9228', '#c55b22'];

// The film ends on the same 1072 × 1080 projection as the playable house.
// Draw the nine nameplates in the selected language, and use this deal's
// actual starting squares. No opening animation makes a gameplay decision.
function floorPlan({ players, scene }) {
  const { BOUNDS, coordinates, STARTS } = mapFor(scene);
  const studio = scene === 'studio';
  const shades = studio ? studioShades : manorShades;
  const rooms = BOUNDS.map(([x, y, right, bottom], i) => {
    const width = right - x;
    const delay = Math.round(360 * (1 - bottom / 1080));
    if (studio) return `<g class="ink-room" style="--stagger:${delay}ms">
      <g transform="translate(${x + width / 2} ${bottom - 28})">
        <rect y="-20" height="40" rx="7" />
        <text text-anchor="middle" y="9"></text>
      </g>
    </g>`;
    return `<g class="ink-room" style="--stagger:${delay}ms">
      <rect x="${x}" y="${y}" width="${width}" height="${bottom-y}" rx="10" pathLength="1"/>
      <g transform="translate(${x + width / 2} ${bottom - 31})">
        <rect x="${-width/2+6}" y="-24" width="${width-12}" height="48" rx="11"/>
        <text text-anchor="middle" y="10">${cardName(12 + i)}</text>
      </g>
    </g>`;
  });
  const pins = players.map(({ character }) => {
    const [x, y] = coordinates(STARTS[character]);
    return `<circle cx="${x*1072}" cy="${y*1080}" r="15" fill="${shades[character]}"/>`;
  });
  return `<div class="floor-plan" aria-hidden="true" hidden>
    ${studio ? '<img src="./studio/sets.webp" class="harbour-map" alt="">' : ''}
    <svg viewBox="0 0 1072 1080" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
      ${rooms.join('')}
      <g class="ink-pins" stroke="#ffeeab" stroke-width="5">${pins.join('')}</g>
    </svg>
    ${studio ? '' : `<div class="case-seal">${gem}</div>`}
  </div>`;
}

export function wheel(s) {
  const studio = s.scene === 'studio';
  const shades = studio ? studioShades : manorShades;
  const arc = 360 / s.players.length;
  const index = s.players.findIndex(p => p.id === s.first);
  const finish = 4 * 360 - index * arc;
  const sectors = s.players.map((p, i) =>
    `${shades[p.character]} ${i * arc}deg ${(i + 1) * arc - .55}deg, #f7d897 0 ${(i + 1) * arc}deg`
  ).join(',');
  return `<div class="wheel" aria-hidden="true" style="--finish:${finish}deg">
    <div class="rotor" style="background:conic-gradient(from ${-arc/2}deg,${sectors})">
      ${s.players.map((p, i) => {
        const a = i * arc * Math.PI / 180;
        const style = `left:${50 + Math.sin(a) * 32}%;top:${50 - Math.cos(a) * 32}%`;
        return `<div class="slot p${p.character}" style="${style}">
          <div class="medal"><span class="portrait">${artwork(p.character)}</span>
            <bdi>${p.id === s.me ? t('You', '你') : escape(p.name)}</bdi></div>
        </div>`;
      }).join('')}
    </div><div class="hub">${studio ? '吉' : gem}</div>
  </div>`;
}

// The server (or local engine) has already chosen the opener. The pointer must
// land on that same player's sector, including after a host change.
export function opening(s, onDone) {
  const stage = $('#opening');
  const studio = s.scene === 'studio';
  const me = s.players.find(p => p.id === s.me);
  const first = s.players.find(p => p.id === s.first);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let timer, releaseStudio, started = false, closed = false, mapped = false, brief = false;
  let dealing;
  let request = new AbortController();
  stage.classList.toggle('studio-opening', studio);
  stage.innerHTML = `<div class="opening-map" aria-hidden="true" hidden></div>
  <div class="film">
    ${studio ? '' : '<video muted playsinline preload="auto" aria-hidden="true"></video>'}
    <div class="film-text">
      ${studio ? '<img src="./studio/title.webp" alt="大吉利是">' : ''}
      <h2 id="film-title"></h2><p></p>
    </div>
    ${floorPlan(s)}
  </div>
  <div class="draw-stage" hidden>
    <h2 aria-live="polite"></h2>
    ${wheel(s)}
    <div class="assignment p${me.character}">
      <span class="portrait">${artwork(me.character)}</span>
      <span class="role"></span>
    </div>
  </div>
  <div class="opening-actions">
    <button type="button" class="skip-film"></button>
    ${settingsButton()}
  </div>`;
  const video = stage.querySelector('video');
  const film = stage.querySelector('.film');
  const backdrop = stage.querySelector('.opening-map');
  const plan = stage.querySelector('.floor-plan');
  const button = stage.querySelector('.skip-film');
  const draw = stage.querySelector('.draw-stage');
  const rotor = draw.querySelector('.rotor');

  async function studioArrival() {
    // Only load the street if a film was requested. A slow device, failed
    // image or unavailable GPU still gets the title and the live map.
    timer = setTimeout(unfold, 3500);
    if (!window.WebGLRenderingContext && !window.WebGL2RenderingContext) return;
    const { signal } = request;
    const shops = new Image();
    shops.src = './studio/shophouses.webp';
    try {
      const [{ trackStudio, endTime }] = await Promise.all([
        import('./studio-flight.js'), shops.decode()
      ]);
      if (signal.aborted) return;
      releaseStudio = trackStudio(film, [shops], unfold, s.players);
      film.classList.add('cinematic');
      clearTimeout(timer);
      timer = setTimeout(unfold, (endTime + 3) * 1000);
    } catch {
      // Leave the static title timer running if GL could not initialise.
    }
  }
  function translate() {
    stage.setAttribute('aria-label', title());
    stage.querySelector('#film-title').textContent = studio ? t('The final shoot', '煞科夜') :
      t('Midnight at Ashwick Manor', '午夜的艾士域大宅');
    stage.querySelector('.film-text p').textContent = studio ?
      t('The studio went dark. When the lights came back on, the producer was dead.',
        '電影廠突然停電。燈光恢復時，監製已氣絕身亡。') :
      t('The lights went out. When they returned, the host was dead.', '大宅突然停電。燈光恢復時，主人已遇害。');
    plan.querySelectorAll('text').forEach((label, i) => {
      label.textContent = cardName(12 + i);
      if (!studio) return;
      const width = [...label.textContent].reduce((w, ch) => w + (ch.charCodeAt(0) > 255 ? 31 : 15), 27);
      const plaque = label.previousElementSibling;
      plaque.setAttribute('width', width);
      plaque.setAttribute('x', -width / 2);
    });
    const landed = draw.classList.contains('landed');
    const heading = draw.querySelector('h2');
    if (!landed) heading.textContent = t('Who goes first?', '誰先開始？');
    else if (first.id === s.me) heading.textContent = t('You go first', '你先開始');
    else {
      // Preserve the full name and result, including on small screens.
      const name = document.createElement('bdi');
      name.textContent = first.name;
      if ([...first.name].length > 8) name.className = 'long-name';
      heading.replaceChildren(name, t(' goes first', ' 先開始'));
    }
    draw.querySelectorAll('.medal bdi')[s.players.indexOf(me)].textContent = t('You', '你');
    if (landed) draw.querySelector('.role').innerHTML =
      `${t('You’re playing as', '你的角色是')} <b>${cardName(me.character)}</b>`;
    const settings = stage.querySelector('.open-settings');
    settings.querySelector('span').textContent = t('Settings', '設定');
    settings.setAttribute('aria-label', t('Settings', '設定'));
    dealing?.translate();
    button.hidden = !landed && (started || (brief && !dealing));
    button.textContent = landed ? t('Play', '開始') : dealing ? t('Skip deal ›', '略過發牌 ›') : t('Skip intro ›', '跳過片頭 ›');
  }
  function stopFilm(keepMap = false) {
    request.abort();
    if (keepMap) releaseStudio?.hold(backdrop);
    else {
      releaseStudio?.();
      releaseStudio = null;
    }
    if (!video) return;
    video.onended = null;
    video.ontimeupdate = null;
    video.onerror = null;
    releaseMovie(video);
  }
  function keepBoard() {
    if (!backdrop.hidden) return;
    // Keep the same stage, localised room names and starting positions
    // in place from the sealed envelope through the first-player draw.
    backdrop.hidden = false;
    plan.hidden = false;
    backdrop.append(plan);
    stopFilm(true);
    film.hidden = true;
  }
  function finish() {
    if (closed) return;
    closed = true;
    dealing?.stop();
    dealing = null;
    clearTimeout(timer);
    stage.oncancel = null;
    button.onclick = null;
    rotor.removeEventListener('animationend', stopped);
    stopFilm();
    stage.close();
    stage.replaceChildren();
    onDone();
  }
  function stopped(event) {
    if (event.target === rotor && event.animationName === 'spin-wheel') land();
  }
  function land() {
    if (closed || !started || draw.classList.contains('landed')) return;
    clearTimeout(timer);
    rotor.removeEventListener('animationend', stopped);
    // Only the final position may have a winner. This also means a reload
    // during the spin cannot silently bypass the first-player draw.
    caseStorage(s).save('opening', s.gameId);
    draw.querySelectorAll('.slot')[s.players.indexOf(first)].classList.add('winner');
    draw.classList.add('landed');
    translate();
    timer = setTimeout(finish, reduced ? 1700 : 1450);
  }
  function deal() {
    if (dealing || started || closed) return;
    if (!s.hand?.length) return spin();
    clearTimeout(timer);
    keepBoard();
    dealing = dealCards(stage, s, reduced, spin);
    translate();
  }
  function spin() {
    if (started || closed) return;
    started = true;
    dealing?.stop();
    dealing = null;
    clearTimeout(timer);
    keepBoard();
    rotor.addEventListener('animationend', stopped);
    draw.hidden = false;
    if (mapped) draw.classList.add('from-plan');
    translate();
    // Wait for CSS, including slow frames on a phone. On reduced motion,
    // keep a stationary wheel briefly before lining up the pointer. The
    // watchdog also settles an interrupted or disabled CSS animation.
    timer = setTimeout(land, reduced ? 1250 : 4000);
  }

  function unfold() {
    if (brief || mapped || started || closed || dealing) return;
    mapped = true;
    clearTimeout(timer);
    request.abort();
    video?.pause();
    film.classList.add('overhead', 'unfolding');
    plan.hidden = false;
    timer = setTimeout(deal, studio ? 2100 : 1650);
  }

  async function loadMovie(src, local = true) {
    const { signal } = request;
    await startMovie(video, src, signal, local);
    if (!signal.aborted) video.classList.add('running');
  }

  function quickReveal() {
    if (brief || started || closed || dealing) return;
    brief = true;
    clearTimeout(timer);
    stopFilm();
    request = new AbortController();
    video?.classList.remove('running');
    film.className = 'film overhead brief';
    plan.hidden = false;
    mapped = true;
    translate();
    // One second total, including download. The animated ink and board
    // underneath also work if Low Power Mode or the network blocks video.
    timer = setTimeout(deal, 1000);
    if (!studio && !reduced) loadMovie('./board-reveal.mp4').catch(() => {});
  }

  async function playFilm(hd = preferHD()) {
    const { signal } = request;
    const stopped = () => signal.aborted || mapped || started || closed || brief;
    // Only retry the small file if the HD decoder has not started yet.
    // Never restart a running movie or a film skipped from Settings.
    function useSmallFilm() {
      if (stopped()) return;
      clearTimeout(timer);
      stopFilm();
      request = new AbortController();
      playFilm(false);
    }
    const local = !hd || localPlayback(video);
    const startup = local ? 7500 : 3200;
    timer = setTimeout(hd ? useSmallFilm : unfold, startup);
    try {
      video.ontimeupdate = () => {
        if (video.currentTime >= 8.05) film.classList.add('overhead');
      };
      video.onended = unfold;
      video.onerror = hd ? useSmallFilm : unfold;
      await loadMovie(hd ? './arrival-hd.mp4' : './arrival.mp4', local);
      if (stopped()) return;
      clearTimeout(timer);
      video.onerror = unfold;
      timer = setTimeout(unfold, 12000);
    } catch {
      if (stopped()) return;
      if (hd) return useSmallFilm();
      clearTimeout(timer);
      timer = setTimeout(unfold, 1800);
    }
  }
  translate();
  function advance() {
    if (draw.classList.contains('landed')) finish();
    else if (dealing) spin();
    else if (!started) deal();
  }
  stage.oncancel = event => { event.preventDefault(); advance(); };
  button.onclick = advance;
  stage.showModal();
  if (read('intro', 'localStorage') === false) quickReveal();
  else if (reduced) deal();
  else if (studio) studioArrival();
  else playFilm();
  return { finish, translate, spin, quickReveal };
}

export function shouldOpen(s) {
  return s?.phase === 'roll' && s.turnNumber === 1 && s.first != null &&
    s.first === s.turn && caseStorage(s).read('opening') !== s.gameId;
}
