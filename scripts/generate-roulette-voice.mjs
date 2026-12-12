// Offline asset preparation only. Run with kokoro-js@1.2.1 on NODE_PATH
// and lame on PATH. The first run downloads the public model weights.
// Rebuild lobby-3d/index.html after changing the recordings.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { NO_MORE_BETS, resultSpeech } from '../portfolio/src/game/casino-game/calculator/lobby-3d/roulette-call.js';

const { KokoroTTS } = createRequire(import.meta.url)('kokoro-js');
const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
  dtype: 'fp32', device: 'cpu',
});
const lines = [NO_MORE_BETS, 'Not enough money.', ...Array.from({ length: 37 }, (_, n) => resultSpeech(n))];
const rate = 24000;
const pad = Math.round(rate * 0.090);
const cues = {};
const chunks = [];
let frames = 0;

for (const line of lines) {
  const text = line[0].toUpperCase() + line.slice(1).replace(/\.?$/, '.');
  const { audio, sampling_rate: hz } = await tts.generate(text, { voice: 'bm_george', speed: 1.06 });
  if (hz !== rate || !audio.length) throw new Error('Unexpected recording format');
  let first = 0, end = audio.length;
  while (first < end && Math.abs(audio[first]) < 0.002) first++;
  while (end > first && Math.abs(audio[end - 1]) < 0.002) end--;
  if (end - first < 0.4 * rate) throw new Error('Incomplete call for ' + line);
  first = Math.max(0, first - pad);
  end = Math.min(audio.length, end + pad);
  const samples = audio.subarray(first, end);
  // Level the calls, retain at least 3 dB of headroom before encoding,
  // and leave quiet margins on both sides of every seek point.
  let peak = 0, energy = 0;
  for (const x of samples) { peak = Math.max(peak, Math.abs(x)); energy += x * x; }
  const gain = Math.min(0.69 / peak, 0.115 / Math.sqrt(energy / samples.length));
  if (!Number.isFinite(gain)) throw new Error('Invalid audio for ' + line);
  const length = samples.length + 2 * pad;
  const pcm = Buffer.alloc(length * 2);
  samples.forEach((x, i) => {
    const fade = Math.min(1, i / 240, (samples.length - i - 1) / 240);
    pcm.writeInt16LE(Math.round(x * gain * fade * 32767), (pad + i) * 2);
  });
  cues[line] = [frames, length].map(n => Number((n / rate).toFixed(6)));
  frames += length;
  chunks.push(pcm);
}

const root = join(import.meta.dirname, '..', 'portfolio');
const name = 'roulette-dealer';
const audioDir = tree => join(root, tree, 'lobby-3d', 'audio');
const source = audioDir('src/game/casino-game/calculator');
const published = audioDir('public/games/casino-game');
for (const dir of [source, published]) {
  mkdirSync(dir, { recursive: true });
  execFileSync('lame', ['--silent', '-r', '-s', '24', '-m', 'm', '-b', '96', '-q', '2',
    '--little-endian', '--bitwidth', '16', '-', join(dir, name + '.mp3')], { input: Buffer.concat(chunks) });
  writeFileSync(join(dir, name + '.json'), JSON.stringify(cues, null, 2) + '\n');
}
console.log(`Rendered ${lines.length} roulette calls (${(frames / rate).toFixed(2)} seconds)`);
