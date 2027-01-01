import { read, save } from './ui.js';

const level = () => Number(read('volume', 'localStorage') ?? 37);
const enabled = () => read('music', 'localStorage') !== false;
let context, gain, player, audio, load, pauseTimer;
let requested = false;
let effectGain, effectUntil = 0;
const samples = new Map();

function audioEngine() {
  if (context) return context;
  const WebAudio = window.AudioContext || window.webkitAudioContext;
  if (!WebAudio) return null;
  context = new WebAudio();
  gain = context.createGain();
  gain.gain.value = 0;
  gain.connect(context.destination);
  effectGain = context.createGain();
  effectGain.gain.value = effects.enabled() ? effects.level() / 100 : 0;
  effectGain.connect(context.destination);
  return context;
}

// Decode one short mono clip while entering the game. Every footfall or
// pencil stroke then uses a cached slice without a network round trip.
const cues = { write: [0, .18], left: [.18, .22], right: [.40, .22] };
let loading;
function prepareEffects() {
  if (!effects.enabled() || !effects.level()) return;
  try {
    if (!audioEngine()) return;
    if (context.state !== 'running') context.resume().catch(() => {});
    loading ??= fetch('./table-sounds.wav').then(response => {
      if (!response.ok) throw new Error('Missing table sounds');
      return response.arrayBuffer();
    }).then(bytes => context.decodeAudioData(bytes)).then(buffer => {
      for (const [name, [offset, duration]] of Object.entries(cues)) {
        const first = Math.round(offset * buffer.sampleRate);
        const length = Math.round(duration * buffer.sampleRate);
        const clip = context.createBuffer(1, length, buffer.sampleRate);
        clip.getChannelData(0).set(buffer.getChannelData(0).subarray(first, first + length));
        samples.set(name, clip);
      }
    }).catch(() => { /* A missing effect must never delay a turn. */ });
  } catch { /* Audio is optional. */ }
}

// Keep the instant pencil fallback for slow or offline connections.
function effectSample(kind) {
  if (samples.has(kind)) return samples.get(kind);
  if (kind !== 'roll' && kind !== 'write') return null;
  const hz = context.sampleRate;
  const pencil = kind === 'write';
  const clip = context.createBuffer(1, Math.floor(hz * (pencil ? .16 : .65)), hz);
  const wave = clip.getChannelData(0);
  let previous = 0;
  if (pencil) {
    for (let i = 0; i < wave.length; i++) {
      const t = i / hz;
      const stroke = Math.exp(-(((t - .036) / .019) ** 2)) + .82 * Math.exp(-(((t - .097) / .027) ** 2));
      const grain = Math.random() * 2 - 1;
      wave[i] = (grain - previous) * stroke * .08;
      previous = grain;
    }
  } else {
    for (const [delay, mass] of [[.02, 1], [.107, .88], [.26, .66], [.328, .56], [.428, .4], [.49, .3], [.54, .22]]) {
      const first = Math.floor(delay * hz);
      const resonance = 720 + 600 * mass;
      for (let i = first; i < wave.length; i++) {
        const t = (i - first) / hz;
        const impact = (Math.random() - .5) * .74 * Math.exp(-510 * t);
        const body = .32 * Math.sin(t * resonance * 6.28) * Math.exp(-138 * t);
        wave[i] += (impact + body) * mass;
      }
    }
  }
  samples.set(kind, clip);
  return clip;
}

function suspendWhenIdle() {
  clearTimeout(pauseTimer);
  const remaining = document.hidden ? 0 : effectUntil - performance.now();
  pauseTimer = setTimeout(() => {
    if (document.hidden || !enabled() || !requested) context.suspend().catch(() => {});
  }, Math.max(90, remaining + 30));
}

async function effect(kind) {
  if (document.hidden || !effects.enabled() || effects.level() === 0) return;
  try {
    if (!audioEngine()) return;
    if (!loading) prepareEffects();
    if (context.state !== 'running') await context.resume();
    if (document.hidden || !effects.enabled()) return;
    const buffer = effectSample(kind);
    if (!buffer) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(effectGain);
    source.start();
    effectUntil = Math.max(effectUntil, performance.now() + source.buffer.length / context.sampleRate * 1000);
    if (!enabled() || !requested) suspendWhenIdle();
  } catch {
    // Missing audio support never blocks writing or rolling.
  }
}

export const effects = {
  enabled: () => read('effects', 'localStorage') !== false,
  level: () => Number(read('effects-volume', 'localStorage') ?? 45),
  toggle(on) {
    save('effects', on, 'localStorage');
    if (effectGain) effectGain.gain.value = on ? this.level() / 100 : 0;
    if (on) {
      prepareEffects();
      effect('write');
    }
  },
  setLevel(value) {
    save('effects-volume', Math.max(0, Math.min(100, Number(value))), 'localStorage');
    if (+value && !loading) prepareEffects();
    if (effectGain && this.enabled()) effectGain.gain.value = this.level() / 100;
  },
  roll() { effect('roll'); },
  step(number) { effect(number % 2 ? 'left' : 'right'); }
};

// Safari requires the context to be unlocked by a tap. Decode just once and
// loop inside the audio engine so no timer, network request or new element is
// needed between the last and first samples.
async function play() {
  if (!enabled() || document.hidden || !requested) return;
  clearTimeout(pauseTimer);
  try {
    if (!audioEngine()) {
      audio ??= new Audio('./ashwick-hour.mp3');
      audio.loop = true;
      audio.volume = level() / 100;
      await audio.play();
      return;
    }
    if (context.state !== 'running') await context.resume();
    if (!player) {
      load ??= fetch('./ashwick-hour.mp3').then(response => {
        if (!response.ok) throw new Error('Missing soundtrack');
        return response.arrayBuffer();
      }).then(data => context.decodeAudioData(data));
      const buffer = await load;
      if (!enabled() || document.hidden || player) return;
      player = context.createBufferSource();
      player.buffer = buffer;
      player.loop = true;
      player.connect(gain);
      player.start();
    }
    gain.gain.setTargetAtTime(level() / 100, context.currentTime, .06);
  } catch {
    // A blocked autoplay or a failed download must never hold up a turn.
    load = null;
  }
}

function pause() {
  audio?.pause();
  if (context) {
    gain.gain.setTargetAtTime(0, context.currentTime, .015);
    suspendWhenIdle();
  }
}

export const music = {
  enabled, level,
  start() {
    requested = true;
    play();
  },
  toggle(on) {
    save('music', on, 'localStorage');
    if (on) this.start();
    else pause();
  },
  setLevel(value) {
    save('volume', Math.min(100, Math.max(0, Number(value))), 'localStorage');
    if (enabled()) this.start();
  }
};

export function listenForPlayback() {
  document.addEventListener('midnight:write', () => effect('write'));
  document.addEventListener('visibilitychange', () => document.hidden ? pause() : play());
  window.addEventListener('pagehide', pause);
  window.addEventListener('pageshow', play);
  document.addEventListener('click', event => {
    if (event.target.closest('[data-action="settings"], #settings')) return;
    if (event.target.closest('[data-action="solo"], [data-action="resume-solo"], [data-action="friends"], #entry [type="submit"], [data-action="start"]') ||
        (document.body.classList.contains('playing') && (!player || context?.state !== 'running'))) {
      if (!loading) prepareEffects();
      music.start();
    }
  }, true);
}
