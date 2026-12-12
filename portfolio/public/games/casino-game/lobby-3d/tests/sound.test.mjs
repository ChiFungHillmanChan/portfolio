import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { NO_MORE_BETS, resultSpeech } from '../roulette-call.js';

// sound.js is an inlined engine module (IIFE on globalThis.CASINO). In node
// there is no AudioContext / speechSynthesis / localStorage — importing it
// must not throw, and every API must safely no-op before unlock().
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
await import('../src/engine/sound.js');
const sound = globalThis.CASINO.sound;

test('the shipped recording covers every real dealer announcement exactly once', () => {
  const cues = JSON.parse(readFileSync(new URL('../audio/roulette-dealer.json', import.meta.url)));
  const expected = [NO_MORE_BETS, 'Not enough money.', ...Array.from({ length: 37 }, (_, n) => resultSpeech(n))];
  assert.deepEqual(Object.keys(cues), expected);
  let end = 0;
  for (const [start, duration] of Object.values(cues)) {
    assert.ok(Math.abs(start - end) < 0.00001 && duration > 0.5 && duration < 4);
    end = start + duration;
  }
  // 96 kbit/s CBR, including a short encoder delay and seek header.
  const mp3 = readFileSync(new URL('../audio/roulette-dealer.mp3', import.meta.url));
  assert.ok(Math.abs(mp3.length / 12000 - end) < 0.2);
});

test('module loads headless and exposes the full API surface', () => {
  for (const fn of ['unlock', 'play', 'say', 'sayResult', 'sayNoMoreBets', 'preloadDealer', 'stopVoice', 'ballSpin', 'ambience', 'setMuted'])
    assert.equal(typeof sound[fn], 'function', fn);
  assert.equal(typeof sound.muted, 'boolean');
});

test('every call is a safe no-op before unlock (no AudioContext in node)', () => {
  assert.doesNotThrow(() => {
    sound.play('chip');
    sound.preloadDealer();
    sound.say('hello');
    sound.stopVoice();
    sound.sayResult(32, 'red', 'even');
    sound.sayNoMoreBets();
    sound.ambience(true);
    const spin = sound.ballSpin(4000);
    spin.stop();
    sound.unlock();       // no AudioContext available — must degrade silently
    sound.play('card');
  });
});

test('mute preference persists via localStorage', () => {
  sound.setMuted(true);
  assert.equal(sound.muted, true);
  assert.equal(store.get('cg3d.soundMuted'), '1');
  sound.setMuted(false);
  assert.equal(sound.muted, false);
  assert.equal(store.get('cg3d.soundMuted'), '0');
});

const engine = readFileSync(new URL('../src/engine/sound.js', import.meta.url), 'utf8');
const calls = { 'No more bets': [0, 1.1], 'zero, green': [1.25, 2] };

function studio({ pack = calls, missing = false, decode = async () => ({ duration: 3.5 }) } = {}) {
  const requests = [], sources = [], utterances = [];
  let cancels = 0;
  const sandbox = {
    CASINO: { rouletteVoice: pack },
    setTimeout, clearTimeout,
    fetch: async url => {
      requests.push(url);
      return { ok: !missing, arrayBuffer: async () => new ArrayBuffer(16) };
    },
    speechSynthesis: {
      getVoices() {
        return [
          { name: 'US Natural', lang: 'en-US', localService: true },
          { name: 'UK', lang: 'en-GB', localService: true },
          { name: 'UK Enhanced', lang: 'en-GB', localService: true },
        ];
      },
      speak(u) { utterances.push(u); }, cancel() { cancels++; },
    },
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    AudioContext: class {
      currentTime = 10;
      decodeAudioData = decode;
      createGain() {
        return {
          connect: next => next,
          gain: {
            events: [],
            setValueAtTime(v, t) { this.events.push(['set', v, t]); },
            linearRampToValueAtTime(v, t) { this.events.push(['ramp', v, t]); },
            cancelScheduledValues(t) { this.events.push(['cancel', t]); },
          },
        };
      }
      createBufferSource() {
        const src = {
          connect(g) { this.gain = g.gain; return g; },
          start(...args) { this.startArgs = args; },
          stop(t) { this.stopAt = t; },
        };
        sources.push(src);
        return src;
      }
    },
  };
  vm.runInNewContext(engine, sandbox);
  const audio = sandbox.CASINO.sound;
  audio.unlock();
  return { audio, requests, sources, utterances, get cancels() { return cancels; } };
}

test('preload one local pack for all calls, play exact slices with headroom and soft edges', async () => {
  const { audio, sources, requests, utterances } = studio();
  await audio.preloadDealer();
  assert.equal(sources.length, 0);
  await audio.sayNoMoreBets();
  await audio.sayNoMoreBets();
  assert.equal(sources.length, 1);
  const first = sources[0];
  assert.deepEqual(first.startArgs.slice(1), calls['No more bets']);
  const [attack, peak, hold, release] = first.gain.events;
  assert.equal(attack[1], 0);
  assert.ok(peak[1] > 0 && peak[1] < 1 && peak[2] > attack[2]);
  assert.equal(hold[1], peak[1]);
  assert.equal(release[1], 0);
  assert.ok(release[2] > hold[2]);
  await audio.say('zero, green');
  assert.deepEqual(sources[1].startArgs.slice(1), calls['zero, green']);
  assert.equal(first.buffer, sources[1].buffer);
  assert.ok(first.stopAt > 10 && first.stopAt < 10.05);
  assert.deepEqual(first.gain.events.at(-2), ['set', 0, 10], 'interrupted before attack stays silent');
  assert.deepEqual(first.gain.events.at(-1), ['ramp', 0, first.stopAt]);
  first.onended();
  audio.bus().ctx.currentTime = 10.5;
  sources[1].gain.value = 0.72;
  audio.setMuted(true);
  assert.deepEqual(sources[1].gain.events.at(-2), ['set', 0.72, 10.5], 'mute starts at current level');
  assert.ok(sources[1].stopAt > 10.5, 'an old completion cannot release the new cue');
  await audio.sayNoMoreBets();
  assert.equal(sources.length, 2);
  assert.deepEqual(requests, ['./audio/roulette-dealer.mp3']);
  assert.deepEqual(utterances, []);
});

test('leaving, muting or replacing a pending call prevents stale speech after decode', async () => {
  for (const action of ['close', 'mute', 'replace']) {
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const { audio, sources, utterances } = studio({ decode: () => pending });
    const first = audio.sayNoMoreBets();
    if (action === 'close') audio.stopVoice();
    if (action === 'mute') { audio.setMuted(true); audio.setMuted(false); }
    const second = action === 'replace' && audio.say('zero, green');
    finish({ duration: 3.5 });
    await Promise.all([first, second]);
    assert.deepEqual(sources.map(s => s.startArgs.slice(1)), action === 'replace' ? [[1.25, 2]] : []);
    assert.deepEqual(utterances, []);
  }
});

test('missing pack, failed decoding and unknown calls fall back once without cancelling idle speech', async () => {
  for (const options of [{ missing: true }, { decode: async () => { throw Error('bad data'); } }, {}]) {
    const fixture = studio(options);
    const line = options.missing || options.decode ? 'No more bets' : 'Not enough money.';
    await fixture.audio.say(line);
    await fixture.audio.say(line);
    assert.deepEqual(fixture.utterances.map(u => u.text), [line]);
    assert.equal(fixture.cancels, 0);
    fixture.audio.stopVoice();
    assert.equal(fixture.cancels, 1);
  }
});

test('without an installed pack, queue natural UK announcements with no broken requests or mid-sentence cuts', async () => {
  const fixture = studio({ pack: null });
  const { audio, requests, utterances } = fixture;
  await audio.preloadDealer();
  await audio.say('Not enough money.');
  await audio.sayNoMoreBets();
  assert.deepEqual(requests, []);
  assert.deepEqual(utterances.map(u => u.text), ['Not enough money.', 'No more bets']);
  assert.equal(utterances[0].voice.name, 'UK Enhanced');
  assert.equal(utterances[0].lang, 'en-GB');
  assert.equal(fixture.cancels, 0);
  utterances[0].onend();
  audio.setMuted(true);
  assert.equal(fixture.cancels, 1);
});
