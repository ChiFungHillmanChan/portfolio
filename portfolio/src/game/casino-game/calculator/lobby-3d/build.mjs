#!/usr/bin/env node
// Inlines vendor + css + src into index.html. No dependencies.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));

export const SRC_ORDER = [
  'src/engine/tween.js',
  'src/engine/sound.js',
  'src/engine/music.js',
  'src/engine/render-budget.js',
  'src/engine/batch.js',
  'src/engine/app.js',
  'src/engine/assets.js',
  'src/engine/cards.js',
  'src/engine/chips3d.js',
  'src/engine/shoe-motion.js',
  'src/engine/table-motion.js',
  'src/engine/rig.js',
  'src/engine/face.js',
  'src/engine/character.js',
  'src/logic/layouts.js',
  'src/logic/gestures.js',
  'src/logic/ik.js',
  'src/logic/humanize.js',
  'src/logic/hand-paths.js',
  'src/engine/service-motion.js',
  'src/logic/roulette-physics.js',
  'src/logic/music-plan.js',
  'src/logic/roulette-cover.js',
  'src/logic/baccarat-roads.js',
  'src/floor/layout.js',
  'src/floor/tables/roulette-table.js',
  'src/floor/tables/blackjack-table.js',
  'src/floor/tables/baccarat-table.js',
  'src/floor/tables/uth-table.js',
  'src/floor/baccarat-motion.js',
  'src/floor/baccarat-show.js',
  'src/floor/uth-actions.js',
  'src/floor/shell.js',
  'src/floor/vestibule.js',
  'src/floor/maintenance.js',
  'src/floor/sections.js',
  'src/floor/bar.js',
  'src/floor/cashier.js',
  'src/floor/decor.js',
  'src/boot.js',
];

const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const guard = (name, code) => {
  if (code.includes('</script')) throw new Error(`${name} contains "</script" — not inlinable`);
  return code;
};

export function build() {
  const vendor = guard('vendor', read('vendor/three-0.149.0.min.js'))
    + '\n' + guard('three-addons', read('vendor/three-addons-0.149.js'));
  const css = read('src/style.css') + '\n' + read('src/uth.css');
  const cues = JSON.parse(read('audio/roulette-dealer.json'));
  const voice = guard('roulette voice', `(globalThis.CASINO ??= {}).rouletteVoice = ${JSON.stringify(cues)};\n`);
  const app = voice + SRC_ORDER.map((p) => `\n// ===== ${p} =====\n` + guard(p, read(p))).join('\n');
  let html = read('template.html');
  // Replacer functions avoid `$`-pattern substitution bugs with minified code.
  html = html.replace('/*__CSS__*/', () => css);
  html = html.replace('//__VENDOR__', () => vendor);
  html = html.replace('//__APP__', () => app);
  writeFileSync(join(ROOT, 'index.html'), html);
  return html.length;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const bytes = build();
  console.log(`built index.html (${(bytes / 1024).toFixed(0)} KB)`);
}
