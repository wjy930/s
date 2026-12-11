// jsdom verification for the v1.3.8 search-relax (item 2a): with a search term,
// the regulation filter relaxes to all regulations, so searching "vegas" under
// the default "latest (M-D)" regulation still finds the 8 Pre-Vegas Reg MC #2
// teams (all M-C, poch, updated 2026-12-04). Clearing the search restores M-D.
// Harness adapted from verify/scenario-v138-tm-label.mjs (esbuild bundle of
// src/main.ts into JSDOM, local seed server on 4210). The hung Chromium drive
// run of verify/drive-v138-tourney-line.mjs was killed (19 min, zero output);
// this covers its search-vegas-relaxed step instead.
// Usage: node verify/scenario-v138-search-relax.mjs
import * as esbuild from '/home/hatch/workspace/pokemon-champions-app/node_modules/esbuild/lib/main.js';

const ROOT = '/home/hatch/workspace/pokemon-champions-app';
import { readFileSync } from 'node:fs';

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
  outfile: '/tmp/jsdom-verify/app-v138-search-relax.iife.js',
  loader: { '.css': 'empty' },
  plugins: [urlPlugin],
  logLevel: 'silent',
});
console.log('bundled ok');

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';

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
await new Promise((r) => server.listen(4210, '127.0.0.1', r));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${String(detail).slice(0, 300)}`);
};

/* --- jsdom setup --- */
const { JSDOM, VirtualConsole } = await import('jsdom');
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => console.log('JSDOMERROR:', String(e.message || e).slice(0, 300)));

const dom = new JSDOM('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div></body></html>', {
  url: 'http://127.0.0.1:4210/#/teams',
  resources: 'usable',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  virtualConsole: vc,
});
const { window } = dom;
const nodeFetch = fetch;
window.fetch = (input, ...rest) => {
  const u = typeof input === 'string' && input.startsWith('/') ? `http://127.0.0.1:4210${input}` : input;
  const init = rest[0] && typeof rest[0] === 'object' ? { ...rest[0], signal: undefined } : rest[0];
  return nodeFetch(u, init);
};
window.eval(await readFile('/tmp/jsdom-verify/app-v138-search-relax.iife.js', 'utf8'));
const doc = window.document;
const q = (sel) => doc.querySelector(sel);
const qa = (sel) => [...doc.querySelectorAll(sel)];
async function waitFor(fn, timeoutMs = 60000, stepMs = 200) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = fn();
    if (v) return v;
    await sleep(stepMs);
  }
  return fn();
}
const click = (el) => el && el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const closeModals = () => qa('.modal-close').forEach((b) => click(b));
const cards = () => qa('.team-card');
const lineTexts = () => qa('[data-tourney-line]').map((el) => el.textContent.trim());
const setSearch = async (text) => {
  const input = q('.teams-search');
  if (!input) return false;
  input.value = text;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  await sleep(1200);
  return true;
};

for (let i = 0; i < 40; i++) {
  await sleep(500);
  const tab = q('[data-tab="teams"]');
  if (tab) { click(tab); break; }
}
await waitFor(() => cards().length > 0, 60000, 200);
closeModals();
await sleep(500);
check('teams page loads, main-list cards render', cards().length > 0, `${cards().length} cards`);

/* --- switch to tournament view --- */
click(q('[data-view="tournament"]'));
await waitFor(() => cards().length > 0 && qa('[data-tourney-line]').length > 0, 30000, 200);
check('tournament view renders cards with player+tournament lines', cards().length > 0 && qa('[data-tourney-line]').length > 0, `${cards().length} cards, ${qa('[data-tourney-line]').length} lines`);

/* --- 1. search "vegas" under default latest (M-D) regulation --- */
click(q('[data-regulation="latest"]'));
await sleep(900);
closeModals();
check('search box present in tournament view', await setSearch('vegas'));
const vegasCards = await waitFor(() => (cards().length === 8 ? 8 : null), 30000, 200);
const vegasLines = lineTexts();
check('搜 "vegas"：命中 8 支 Pre-Vegas 队（M-C，未被规则筛选挡掉）', vegasCards === 8, `${cards().length} cards`);
check('搜 "vegas"：所有赛事行都含 vegas', vegasLines.length > 0 && vegasLines.every((t) => t.toLowerCase().includes('vegas')), vegasLines.slice(0, 3).join(' | '));
check('搜 "vegas"：spudspud · Pre-Vegas Reg MC #2 · 第1名在', vegasLines.includes('spudspud · Pre-Vegas Reg MC #2 · 第1名'), vegasLines.slice(0, 3).join(' | '));

/* --- 2. clear search -> back to M-D, no Vegas lines --- */
await setSearch('');
await waitFor(() => !lineTexts().some((t) => t.toLowerCase().includes('vegas')), 30000, 200);
check('清空搜索后恢复 M-D：Pre-Vegas 行消失', !lineTexts().some((t) => t.toLowerCase().includes('vegas')), `${cards().length} cards after clear`);

/* --- 3. sanity: player-name search still works --- */
await setSearch('MagoVGC');
await waitFor(() => cards().length > 0, 30000, 200);
check('搜选手名 MagoVGC：命中且行正确', cards().length > 0 && lineTexts().includes('MagoVGC · HeroicTitan’s VGC Battle Arena · 7-3'), `${cards().length} cards, ${lineTexts().slice(0, 2).join(' | ')}`);

console.log(`\n${passed} passed, ${failed} failed`);
server.close();
process.exit(failed ? 1 : 0);
