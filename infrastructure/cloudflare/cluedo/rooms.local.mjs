// Run the socket suite against an ephemeral worker, even while the normal
// development ports are occupied. Reuse the tools shipped with Wrangler.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter } from 'node:path';
import { after } from 'node:test';

const require = createRequire(import.meta.url);
const fromWrangler = createRequire(require.resolve('wrangler/package.json', {
  paths: process.env.PATH.split(delimiter),
}));
const { Miniflare, convertV4MiniflareOptions } = fromWrangler('miniflare');
const config = JSON.parse(readFileSync(new URL('./wrangler.jsonc', import.meta.url), 'utf8'));
const { outputFiles } = fromWrangler('esbuild').buildSync({
  absWorkingDir: import.meta.dirname, entryPoints: [config.main], bundle: true, write: false, format: 'esm',
});

// Upstream rewrites the in-process request URL to an allowed test origin.
// Only the randomly assigned loopback port receives actual connections.
const options = {
  host: '127.0.0.1', port: 0, upstream: 'http://127.0.0.1:8794', cf: false,
  compatibilityDate: config.compatibility_date, script: outputFiles[0].text, modules: true,
  bindings: { LOCAL_TEST: '1' },
  durableObjects: { ROOMS: { className: 'TrainRoom', useSQLite: true } },
};
const worker = new Miniflare(convertV4MiniflareOptions ? convertV4MiniflareOptions(options) : options);
after(() => worker.dispose());
process.env.CLUEDO_TEST_PORT = (await worker.ready).port;
process.env.CLUEDO_TEST_ORIGIN = options.upstream;
await import('./rooms.smoke.mjs');
