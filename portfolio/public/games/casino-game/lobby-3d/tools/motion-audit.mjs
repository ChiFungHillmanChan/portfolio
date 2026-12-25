#!/usr/bin/env node
// Runs the casino's real tables, props and characters without a renderer
// and inspects every frame. See motion-audit.js for what is measured.
//
//   node tools/motion-audit.mjs                     every game
//   node tools/motion-audit.mjs blackjack           one game
//   node tools/motion-audit.mjs blackjack deal      one piece of work
//   options: --seed=name  --fps=60  --json
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SRC_ORDER } from '../build.mjs';
import { GAMES, mount, perform } from './motion-scenarios.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFileSync(join(ROOT, file));

// Canvas drawing is irrelevant here. Any call or property is accepted.
function blankCanvas() {
  const ctx = new Proxy(function () {}, {
    get: (_, key) => key === 'measureText' ? s => ({ width: String(s).length * 10 })
      : key === Symbol.toPrimitive ? () => 0 : key === 'data' ? new Uint8ClampedArray(4) : ctx,
    set: () => true, apply: () => ctx,
  });
  const canvas = { width: 1, height: 1, style: {}, getContext: () => ctx, addEventListener() {}, toDataURL: () => '' };
  return canvas;
}

export async function createStage({ fallback = false } = {}) {
  const sandbox = {
    console, crypto: { getRandomValues: a => a.fill(7) }, AbortController, TextDecoder, Blob, navigator: { userAgent: 'motion-audit' },
    setTimeout, clearTimeout, performance: { now: () => 0 },
    URL: { createObjectURL: () => 'blob:stub', revokeObjectURL() {} },
    createImageBitmap: async () => ({ width: 2, height: 2, close() {} }),
    document: { createElement: blankCanvas, createElementNS: blankCanvas, querySelector: () => null, getElementById: () => null },
    matchMedia: () => ({ matches: false, addEventListener() {} }), devicePixelRatio: 1, innerWidth: 1280, innerHeight: 800,
    Path2D: class {}, Image: class {},
    addEventListener() {}, removeEventListener() {},
  };
  sandbox.self = sandbox.window = sandbox;
  vm.createContext(sandbox);
  const load = file => vm.runInContext(read(file).toString(), sandbox, { filename: file });
  load('vendor/three-0.149.0.min.js');
  load('vendor/three-addons-0.149.js');
  for (const file of SRC_ORDER) if (!/engine\/app\.js|boot\.js/.test(file)) load(file);
  load('tools/motion-audit.js');
  const C = sandbox.CASINO;
  C.THREE = sandbox.THREE;
  sandbox.fetch = async url => {
    if (String(url).startsWith('blob:')) return { blob: async () => new Blob() };
    sandbox.bytes = read('assets/' + String(url).split('/').pop());
    const buffer = vm.runInContext('new Uint8Array(bytes).buffer', sandbox);
    return { ok: true, status: 200, arrayBuffer: async () => buffer };
  };
  if (!fallback) {
    await C.character.preload('./assets/');
    if (C.character.ready !== 'ready') throw new Error('Character files did not load');
  }
  const clock = C.motionAudit.installClock(sandbox);
  // The scenarios live in this realm but must wait on the casino's clock.
  globalThis.setTimeout = sandbox.setTimeout;
  return { C, THREE: sandbox.THREE, clock, realTimeout: clock.real.setTimeout };
}

export async function run(stage, game, { parts = GAMES[game], seed = 'review-' + game, fps = 60, limits, trace = false, listen, onFrame, maxSeconds = 240, prepare } = {}) {
  const { C, THREE, clock } = stage;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1.6, 0.05, 40);
  camera.position.set(0, 1.6, 2.4);
  const { app, hooks } = C.motionAudit.makeApp(scene, { camera });
  C.app = app;
  const set = mount(C, app, game, seed);
  const station = game === 'cashier' || game === 'bar' || game === 'gestures';
  const dt = 1000 / fps;
  // Reach the settled idle pose before measuring.
  for (let i = 0; i < 90; i++) await clock.step(dt, hooks);
  const audit = C.motionAudit.inspector({ scene, table: set.root, dealer: set.dealer, limits, solids: !station,
    skip: o => /stool|plaque|score|pad|shuffle|stock|edges|follower|marker|dolly|rake|cut-card|deck|wheel|rotor|ball/i.test(o.name) });
  Object.assign(audit.inspect, { trace, listen });
  await prepare?.(set, app);
  for (const part of parts) {
    audit.begin(part);
    let done = false, failure = null;
    perform(C, app, game, part, set, name => audit.label(name)).then(() => { done = true; }, error => { failure = error; done = true; });
    const limit = maxSeconds * fps;
    while (!done) {
      await clock.step(dt, hooks);
      audit.inspect(dt / 1000);
      onFrame?.({ set, app, audit, scene });
      if (audit.frame > limit) throw new Error(`${game} ${part} did not finish in ${maxSeconds} s`);
    }
    if (failure) throw failure;
  }
  app.roomGen++;
  for (const hook of [...hooks]) hook.cancel?.();
  hooks.clear();
  C.cards.disposeProp(set.root);
  return { game, seed, frames: audit.total, findings: audit.findings(), tracks: audit.tracks };
}

export function format({ game, seed, frames, findings }) {
  const unit = kind => /wrist|elbow|twist|turn/.test(kind) ? v => v.toFixed(0) + '°' : kind === 'speed' ? v => v.toFixed(1) + ' m/s' : /finger/.test(kind) ? () => '' : v => (v * 1000).toFixed(1) + ' mm';
  return [`\n${game} (${seed}) — ${frames} frames, ${findings.length} findings`,
    ...findings.map(f => `  ${f.kind.padEnd(20)} ${unit(f.kind)(f.worst).padStart(9)}  ×${String(f.frames).padEnd(4)} @${(f.part + ' ' + f.frame).padEnd(14)} ${f.action} — ${f.detail}`)].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), words = args.filter(a => !a.startsWith('--'));
  const option = name => args.find(a => a.startsWith('--' + name + '='))?.split('=')[1];
  const stage = await createStage();
  const games = words[0] ? [words[0]] : Object.keys(GAMES);
  let total = 0;
  for (const game of games) {
    const result = await run(stage, game, { parts: words[1] ? words.slice(1) : undefined,
      seed: option('seed'), fps: Number(option('fps')) || 60 });
    total += result.findings.length;
    console.log(args.includes('--json') ? JSON.stringify(result) : format(result));
  }
  console.log('\n' + total + ' findings');
  process.exit(0);
}
