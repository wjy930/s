// Unit checks for src/lib/update.ts pure logic (dev tool, not shipped):
// parseCacheVersion, compareVersions, waitForNoOverlay (jsdom).
// Usage: node verify/test-update-check.mjs
import * as esbuild from '/home/hatch/workspace/pokemon-champions-app/node_modules/esbuild/lib/main.js';
import { mkdirSync } from 'node:fs';

const ROOT = '/home/hatch/workspace/pokemon-champions-app';
let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${String(detail).slice(0, 200)}`);
};

mkdirSync('/tmp/jsdom-verify', { recursive: true });
await esbuild.build({
  entryPoints: [`${ROOT}/src/lib/update.ts`],
  bundle: true, format: 'esm', outfile: '/tmp/jsdom-verify/update.mjs', logLevel: 'silent',
  alias: { '@capacitor/core': `${ROOT}/verify/stub-capacitor.mjs` },
  plugins: [{
    name: 'stub-more',
    setup(build) {
      build.onResolve({ filter: /\/more$/ }, () => ({ path: `${ROOT}/verify/stub-more.mjs` }));
    },
  }],
});
const { parseCacheVersion, compareVersions, waitForNoOverlay } = await import('/tmp/jsdom-verify/update.mjs');

/* parseCacheVersion */
check('parse v1.4.1', parseCacheVersion("const CACHE_VERSION = 'v1.4.1'") === '1.4.1');
check('parse no v, double quotes', parseCacheVersion('CACHE_VERSION="1.4.10"') === '1.4.10');
check('parse beta suffix ignored -> null or base', parseCacheVersion("CACHE_VERSION = 'v1.3.10-beta.5'") === null,
  parseCacheVersion("CACHE_VERSION = 'v1.3.10-beta.5'"));
check('parse missing -> null', parseCacheVersion('const X = 1') === null);
check('parse garbage -> null', parseCacheVersion('CACHE_VERSION = "abc"') === null);

/* compareVersions */
check('1.4.1 > 1.4.0', compareVersions('1.4.1', '1.4.0') === 1);
check('1.4.0 == v1.4.0', compareVersions('1.4.0', 'v1.4.0') === 0);
check('1.3.10 < 1.4.0', compareVersions('1.3.10', '1.4.0') === -1);
check('1.4.10 > 1.4.9', compareVersions('1.4.10', '1.4.9') === 1);

/* waitForNoOverlay with jsdom */
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><body></body>');
globalThis.window = dom.window;
globalThis.MutationObserver = dom.window.MutationObserver;
const doc = dom.window.document;

check('no overlay -> true immediately', (await waitForNoOverlay(doc, 1000)) === true);

const overlay = doc.createElement('div');
overlay.className = 'sheet-overlay';
doc.body.appendChild(overlay);
let resolved = null;
const p = waitForNoOverlay(doc, 5000).then((v) => { resolved = v; });
await new Promise((r) => setTimeout(r, 100));
check('overlay present -> still waiting', resolved === null);
overlay.remove();
await p;
check('overlay removed -> true', resolved === true);

const overlay2 = doc.createElement('div');
overlay2.className = 'sheet-overlay';
doc.body.appendChild(overlay2);
check('overlay never removed -> false on timeout', (await waitForNoOverlay(doc, 200)) === false);

console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
