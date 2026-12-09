// Baseline timing probe for dex search lag (v1.3.4 work).
// Measures, in jsdom (relative numbers; real-phone feel is judged by the user):
//  - T1/T2: suggestion latency after typing "冰" / "冰雪" on the generations directory view.
//  - T3: grid re-render count + per-keystroke dispatch cost while typing in a generation grid.
//  - T4: background dex-artwork prefetch fetch volume during a typing window.
//  - fetch counts by URL class (seed / pokeapi / jsdelivr) per suggestion run.
// External fetches are mocked fast (pokeapi species list built from the bundled
// species.json; jsDelivr/Pikalytics return empty 200s) so timings reflect app
// logic, not network. Usage: node verify/dex-search-timing.mjs
import * as esbuild from '/home/hatch/workspace/pokemon-champions-app/node_modules/esbuild/lib/main.js';

const ROOT = '/home/hatch/workspace/pokemon-champions-app';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';

const urlPlugin = {
  name: 'url-assets',
  setup(build) {
    build.onResolve({ filter: /\?url$/ }, (args) => {
      const clean = args.path.replace(/\?url$/, '');
      const abs = clean.startsWith('.')
        ? new URL(clean, `file://${args.resolveDir}/`).pathname
        : clean;
      return { path: abs, namespace: 'url-asset' };
    });
    build.onLoad({ filter: /.*/, namespace: 'url-asset' }, (args) => {
      const base = args.path.split('/').pop();
      return { contents: `export default "/seed/${base}";`, loader: 'js' };
    });
  },
};

await esbuild.build({
  entryPoints: [`${ROOT}/src/main.ts`],
  bundle: true,
  format: 'iife',
  outfile: '/tmp/jsdom-verify/app-v134-timing.iife.js',
  loader: { '.css': 'empty' },
  plugins: [urlPlugin],
  logLevel: 'silent',
});
console.log('bundled ok');

const speciesSeed = JSON.parse(readFileSync(`${ROOT}/src/data/seed/species.json`, 'utf8'));
const speciesList = speciesSeed.species ?? [];

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  try {
    const url = decodeURIComponent(req.url.split('?')[0]);
    let file;
    if (url.startsWith('/seed/')) file = join(ROOT, 'src/data/seed', url.slice(6));
    else if (url === '/' || url === '/index.html') file = join(ROOT, 'dist/index.html');
    else file = join(ROOT, 'dist', url);
    if (!existsSync(file)) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
    res.end(await readFile(file));
  } catch (e) {
    res.writeHead(500); res.end(String(e));
  }
});
await new Promise((r) => server.listen(4200, '127.0.0.1', r));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { JSDOM, VirtualConsole } = await import('jsdom');
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => console.log('JSDOMERROR:', String(e.message || e).slice(0, 300)));

const dom = new JSDOM('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div></body></html>', {
  url: 'http://127.0.0.1:4200/#/teams',
  resources: 'usable',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  virtualConsole: vc,
});
const { window } = dom;
const nodeFetch = fetch;

// --- fetch instrumentation + mocks ---
const fetchCounts = new Map();
const countFetch = (u) => {
  let key = u;
  if (u.includes('pokeapi.co')) key = 'pokeapi:' + u.split('pokeapi.co')[1].slice(0, 60);
  else if (u.includes('cdn.jsdelivr.net')) key = 'jsdelivr';
  else if (u.includes('pikalytics')) key = 'pikalytics';
  else if (u.startsWith('/seed/') || u.includes('/seed/')) key = 'seed:' + u.split('/seed/')[1];
  else if (u.startsWith('http://127.0.0.1:4200')) key = 'local:' + u.slice('http://127.0.0.1:4200'.length);
  fetchCounts.set(key, (fetchCounts.get(key) ?? 0) + 1);
};
const snapshotCounts = () => Object.fromEntries([...fetchCounts.entries()].sort());
window.fetch = (input, ...rest) => {
  const u = typeof input === 'string' && input.startsWith('/') ? `http://127.0.0.1:4200${input}` : input;
  const url = String(u);
  countFetch(url);
  if (url.includes('pokeapi.co/api/v2/pokemon-species?limit=2000')) {
    const body = JSON.stringify({
      count: speciesList.length,
      results: speciesList.map((s) => ({ name: s.slug, url: `https://pokeapi.co/api/v2/pokemon-species/${s.id}/` })),
    });
    // 用 Node 的 Response（jsdom 的 window.Response 的 .json() 在此不可用）。
    return Promise.resolve(new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } }));
  }
  if (url.includes('pokeapi.co')) {
    return Promise.resolve(new Response(JSON.stringify({}), { status: 404, headers: { 'Content-Type': 'application/json' } }));
  }
  if (url.includes('cdn.jsdelivr.net') || url.includes('raw.githubusercontent.com') || url.includes('cdn.pikalytics.com')) {
    return Promise.resolve(new Response('', { status: 200 }));
  }
  const init = rest[0] && typeof rest[0] === 'object' ? { ...rest[0], signal: undefined } : rest[0];
  return nodeFetch(u, init);
};

window.eval(await readFile('/tmp/jsdom-verify/app-v134-timing.iife.js', 'utf8'));
const doc = window.document;
const q = (sel) => doc.querySelector(sel);
const qa = (sel) => [...doc.querySelectorAll(sel)];
async function waitFor(fn, timeoutMs = 15000, stepMs = 50) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = fn();
    if (v) return v;
    await sleep(stepMs);
  }
  return fn();
}
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const now = () => window.performance.now();

// mount + go to dex tab
for (let i = 0; i < 40; i++) {
  await sleep(500);
  const tab = q('[data-tab="dex"]');
  if (tab) { click(tab); break; }
}
await waitFor(() => q('#dexSearch'), 15000, 100);
console.log('dex tab mounted');
await sleep(500);

const suggestBox = () => q('#dexSuggest');
const suggestCount = () => qa('#dexSuggest button').length;

async function typeAndMeasure(text, label) {
  const input = q('#dexSearch');
  const before = snapshotCounts();
  const t0 = now();
  input.value = text;
  const d0 = now();
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  const dispatchMs = now() - d0;
  // wait for suggestions to populate (debounce 200ms + work)
  let populatedAt = null;
  for (let i = 0; i < 100; i++) {
    await sleep(25);
    if (suggestCount() > 0) { populatedAt = now(); break; }
  }
  const latency = populatedAt !== null ? Math.round(populatedAt - t0) : -1;
  const after = snapshotCounts();
  const delta = {};
  for (const [k, v] of Object.entries(after)) {
    const d = v - (before[k] ?? 0);
    if (d > 0) delta[k] = d;
  }
  console.log(`${label}: dispatch=${dispatchMs.toFixed(1)}ms suggestLatency=${latency}ms suggestButtons=${suggestCount()} fetchesDelta=${JSON.stringify(delta)}`);
  return { dispatchMs, latency, delta };
}

// T1: first query "冰" (cold suggestion path)
await typeAndMeasure('冰', 'T1 cold 冰');
// T2: warm query "冰雪"
await typeAndMeasure('冰雪', 'T2 warm 冰雪');
// T2b: warm query "妙蛙"
await typeAndMeasure('妙蛙', 'T2b warm 妙蛙');

// T3: enter generation 1 grid, then type fast char-by-char.
// Clear the search first: the previous query would filter the grid to 3 cells.
{
  const input0 = q('#dexSearch');
  input0.value = '';
  input0.dispatchEvent(new window.Event('input', { bubbles: true }));
  await sleep(400);
}
const genRow = qa('#dexBody button').find((b) => b.textContent.includes('151'));
if (genRow) {
  click(genRow);
  await waitFor(() => qa('.dex-cell').length > 100, 15000, 100);
  console.log(`gen1 grid mounted: ${qa('.dex-cell').length} cells`);
  // count grid rebuilds via MutationObserver on #dexBody
  let rebuilds = 0;
  const obs = new window.MutationObserver((muts) => {
    for (const m of muts) {
      for (const n of m.addedNodes) {
        if (n.nodeType === 1 && (n.classList?.contains('dex-grid') || n.querySelector?.('.dex-grid'))) rebuilds++;
      }
    }
  });
  obs.observe(q('#dexBody'), { childList: true, subtree: true });
  const input = q('#dexSearch');
  const seq = ['妙', '妙蛙', '妙蛙种', '妙蛙种子'];
  const dispatches = [];
  for (const text of seq) {
    input.value = text;
    const d0 = now();
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    dispatches.push(Math.round((now() - d0) * 10) / 10);
    await sleep(40);
  }
  await sleep(600); // let debounce + suggestions settle
  obs.disconnect();
  console.log(`T3 grid typing: keystrokes=${seq.length} gridRebuilds=${rebuilds} dispatchMs=${JSON.stringify(dispatches)} cellsNow=${qa('.dex-cell').length} suggestButtons=${suggestCount()}`);
} else {
  console.log('T3 SKIP: gen1 row not found');
}

// T4: prefetch fetch volume during a typing window (pump should be running by now)
const beforeP = snapshotCounts();
const input = q('#dexSearch');
for (const text of ['冰', '冰雪', '冰雪龙']) {
  input.value = text;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  await sleep(700);
}
await sleep(300);
const afterP = snapshotCounts();
const deltaP = {};
for (const [k, v] of Object.entries(afterP)) {
  const d = v - (beforeP[k] ?? 0);
  if (d > 0) deltaP[k] = d;
}
console.log(`T4 typing-window fetches (2.4s): ${JSON.stringify(deltaP)}`);
// T5: stop typing for 2.5s — prefetch must resume after the 1.5s idle window.
const beforeR = snapshotCounts();
await sleep(2500);
const afterR = snapshotCounts();
const deltaR = {};
for (const [k, v] of Object.entries(afterR)) {
  const d = v - (beforeR[k] ?? 0);
  if (d > 0) deltaR[k] = d;
}
console.log(`T5 idle-2.5s fetches (resume check): ${JSON.stringify(deltaR)}`);
console.log('ALL fetch counts:', JSON.stringify(snapshotCounts()));

server.close();
process.exit(0);
