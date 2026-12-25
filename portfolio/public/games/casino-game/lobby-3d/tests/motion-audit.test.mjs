import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Plays real work with the lobby's own dealers and looks at every frame for
// limbs inside things, unreachable targets and jumps. The limits are a little
// above the worst that is left today. `node tools/motion-audit.mjs` lists all.
const TOOL = fileURLToPath(new URL('../tools/motion-audit.mjs', import.meta.url));
const audit = (game, seed, ...parts) => new Promise((resolve, reject) => {
  execFile(process.execPath, [TOOL, game, ...parts, '--seed=' + seed, '--json'], { maxBuffer: 1 << 26 }, (error, out) => {
    if (error) reject(error); else resolve(JSON.parse(out.split('\n').find(line => line.startsWith('{'))));
  });
});

// Metres. Fingers do go between the chips in the rack.
const LIMITS = { solid: 0.010, 'in a pack': 0.010, body: 0.014, hands: 0.009, 'card solid': 0.006, snap: 0.036 };
const allowed = ({ kind, detail }) => kind === 'solid' && /hand. in \S*rack/.test(detail);

// All at once, each in a process of its own.
const runs = [
  ['baccarat', 'baccarat:std', 'deal', 'collect', 'shuffle'],
  ['blackjack', 'blackjack:high', 'deal', 'collect', 'shuffle'],
  ['uth', 'uth:main', 'shuffle', 'deal', 'board', 'collect'],
  ['roulette', 'roulette:std', 'farRow'],
].map(([game, seed, ...parts]) => ({ seed, parts, report: audit(game, seed, ...parts) }));

for (const { seed, parts, report } of runs) test(`${seed} works through ${parts.join(', ')} without touching anything it should not`, async () => {
  const { frames, findings } = await report;
  assert.ok(frames > 300);
  const wrong = findings.filter(f => f.kind === 'out of reach' || (f.worst > LIMITS[f.kind] && !allowed(f)));
  assert.deepEqual(wrong.map(f => `${f.kind} ${(f.worst * 1000).toFixed(1)} mm, ${f.action}, ${f.detail}, frame ${f.frame}`), []);
});
