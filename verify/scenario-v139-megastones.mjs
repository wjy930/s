// jsdom verification for v1.3.9: Mega Stones back in the Champions-carriable
// item table (Mark 2026-12-11: 加). gen-champions-items.mjs no longer excludes
// category 'mega-stones'; CHAMPIONS_ITEMS is 92 -> 177 (85 Mega Stones).
// Checks: (1) item dropdown has 178 options (无道具 + 177) incl. Tyranitarite /
// Floettite / Charizardite X / Absolite Z / Chesnaughtite; (2) attacker auto-fill
// Tyranitar -> Tyranitarite (Adamant, [18,16,0,0,0,32]); (3) defender auto-fill
// Floette-Eternal -> Floettite (Modest, [2,0,0,32,0,32]); (4) non-Mega auto-fill
// still works (Heatran -> Modest + Shuca Berry, still its top usage item at
// 47.5%); (5) M-D new Mega Stones auto-fill: Latias -> Latiasite, Latios ->
// Latiosite, Tatsugiri -> Tatsugirinite (all Timid, [2,0,0,32,0,32]).
// Seed fix (this change): Heatranite / Latiasite / Latiosite / Tatsugirinite
// were champions=false in the seed (Serebii list predates M-D); the 4 were
// hand-added to scripts/champions-items.json and item-details.json was
// regenerated (diff: only those 4 flags), so the table is 173 -> 177.
// Floettite is REAL, not dirty data: Mega Floette exists in Champions
// (Eternal Flower Floette + Floettite, Fairy Aura, 651 BST).
// Harness adapted from verify/scenario-ag-calc.mjs.
// Usage: node verify/scenario-v139-megastones.mjs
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
  outfile: '/tmp/jsdom-verify/app-v139-megastones.iife.js',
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
await new Promise((r) => server.listen(4207, '127.0.0.1', r));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${String(detail).slice(0, 300)}`);
};

const { JSDOM, VirtualConsole } = await import('jsdom');
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => console.log('JSDOMERROR:', String(e.message || e).slice(0, 300)));

const dom = new JSDOM('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div></body></html>', {
  url: 'http://127.0.0.1:4207/#/calculator',
  resources: 'usable',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  virtualConsole: vc,
});
const { window } = dom;
const nodeFetch = fetch;
window.fetch = (input, ...rest) => {
  const u = typeof input === 'string' && input.startsWith('/') ? `http://127.0.0.1:4207${input}` : input;
  const init = rest[0] && typeof rest[0] === 'object' ? { ...rest[0], signal: undefined } : rest[0];
  return nodeFetch(u, init);
};
window.eval(await readFile('/tmp/jsdom-verify/app-v139-megastones.iife.js', 'utf8'));
const doc = window.document;
const q = (sel) => doc.querySelector(sel);
const qa = (sel) => [...doc.querySelectorAll(sel)];
async function waitFor(fn, timeoutMs = 30000, stepMs = 150) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = fn();
    if (v) return v;
    await sleep(stepMs);
  }
  return fn();
}
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

/* --- setup: open the calculator tab, damage panel is the default --- */
for (let i = 0; i < 40; i++) {
  await sleep(500);
  const tab = q('[data-tab="calculator"]');
  if (tab) { click(tab); break; }
}
await waitFor(() => q('#dmgAtk'), 15000, 100);
check('calculator damage panel mounts (#dmgAtk/#dmgDef)', !!q('#dmgAtk') && !!q('#dmgDef'));

const typeSheetSearch = async (text, expect) => {
  const input = q('.calc-poke-search');
  input.value = text;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  return waitFor(() => {
    const btns = qa('.calc-suggest button');
    return btns.length > 0 && btns.some((b) => b.textContent.includes(expect))
      ? btns.length
      : null;
  }, 15000, 100);
};
const readPoints = () => Object.fromEntries(
  ['hp', 'atk', 'def', 'spa', 'spd', 'spe'].map((k) => [
    k, q(`.calc-sheet-body [data-point="${k}"]`)?.value ?? null,
  ]),
);

/* --- 1. attacker: pick Tyranitar, auto-fill -> Tyranitarite --- */
const atkCellBtn = q('#dmgAtk button');
check('attacker cell has an open button', !!atkCellBtn);
click(atkCellBtn);
await waitFor(() => q('.calc-poke-search'), 10000, 100);
await typeSheetSearch('班基拉斯', '班基拉斯');
const tyranitarBtn = qa('.calc-suggest button').find((b) => b.textContent.includes('班基拉斯'));
check('search finds 班基拉斯', !!tyranitarBtn);
click(tyranitarBtn);
const tFill0 = window.performance.now();
const filled = await waitFor(() => {
  const nat = q('.calc-sheet-body .calc-nature');
  const item = q('.calc-sheet-body .calc-item');
  if (!nat || !item) return null;
  return nat.value === 'Adamant' && item.value === 'Tyranitarite'
    ? { nat: nat.value, item: item.value }
    : null;
}, 30000, 200);
console.log(`PERF attacker auto-fill Tyranitar (select -> filled): ${Math.round(window.performance.now() - tFill0)} ms`);
check('attacker auto-fill: nature 固执 (Adamant) + item 班基拉斯进化石 (Tyranitarite)', !!filled, JSON.stringify(filled));
check('attacker auto-fill: points match usage seed [18,16,0,0,0,32]', JSON.stringify(readPoints()) === JSON.stringify({ hp: '18', atk: '16', def: '0', spa: '0', spd: '0', spe: '32' }), JSON.stringify(readPoints()));
const atkMoves = qa('.calc-sheet-body .calc-move').map((s) => s.value);
check('attacker auto-fill: four move slots filled', atkMoves.length === 4 && atkMoves.every((v) => !!v), JSON.stringify(atkMoves));

/* --- 2. item dropdown: 178 options incl. Mega Stones, incl. the 4 M-D new stones --- */
const itemSel = q('.calc-sheet-body .calc-item');
const optValues = itemSel ? [...itemSel.options].map((o) => o.value) : [];
check('item dropdown has 178 options (无道具 + 177)', optValues.length === 178, `${optValues.length} options`);
for (const en of ['Tyranitarite', 'Floettite', 'Charizardite X', 'Charizardite Y', 'Absolite Z', 'Chesnaughtite', 'Garchompite', 'Metagrossite']) {
  check(`item dropdown contains ${en}`, optValues.includes(en));
}
for (const en of ['Heatranite', 'Latiasite', 'Latiosite', 'Tatsugirinite']) {
  check(`item dropdown contains M-D new Mega Stone ${en}`, optValues.includes(en));
}

/* --- 3. defender: pick base Floette (no usage entry, no fill), then switch
 * to Eternal Flower form -> auto-fill fills Floettite (v1.3.9 form-switch fill).
 * Species suggestions are dex-numbered (No.670 floette); forms are picked with
 * the [data-form] buttons in the sheet after selecting the species. --- */
click(q('.calc-sheet-done'));
await sleep(300);
const defCellBtn = q('#dmgDef button');
check('defender cell has an open button', !!defCellBtn);
click(defCellBtn);
await waitFor(() => q('.calc-poke-search'), 10000, 100);
await typeSheetSearch('花叶蒂', '花叶蒂');
const floetteBtn = qa('.calc-suggest button').find((b) => b.textContent.includes('花叶蒂'));
check('search finds 花叶蒂 (No.670)', !!floetteBtn, qa('.calc-suggest button').map((b) => b.textContent.trim()).join(' | ').slice(0, 200));
click(floetteBtn);
await sleep(1500);
// Base Floette has no usage entry in the seed ('double|floette' missing), so
// seed-only fill does nothing; but the live battle-data API normalizes slug
// 'floette' -> Floette-Eternal data, so online the item may already be
// Floettite here. To isolate the v1.3.9 form-switch fill, clear the item
// first: switching to Eternal must re-fill it from the seed alone.
const itemBeforeSwitch = q('.calc-sheet-body .calc-item')?.value ?? '';
const itemSelDef = q('.calc-sheet-body .calc-item');
if (itemSelDef) {
  itemSelDef.value = '';
  itemSelDef.dispatchEvent(new window.Event('change', { bubbles: true }));
}
await sleep(300);
check('item cleared before the form switch (isolates the form-switch fill)', q('.calc-sheet-body .calc-item')?.value === '', `was ${itemBeforeSwitch}, now ${q('.calc-sheet-body .calc-item')?.value ?? ''}`);
const formBtns = qa('.calc-sheet-body [data-form]');
check('form row offers the Eternal Flower form', formBtns.some((b) => (b.dataset.form ?? '').includes('eternal') || b.textContent.includes('永恒')), formBtns.map((b) => `${b.dataset.form}:${b.textContent.trim()}`).join(' | ').slice(0, 300));
const eternalBtn = formBtns.find((b) => (b.dataset.form ?? '').includes('eternal') || b.textContent.includes('永恒'));
click(eternalBtn);
const tDef0 = window.performance.now();
const defFilled = await waitFor(() => {
  const nat = q('.calc-sheet-body .calc-nature');
  const item = q('.calc-sheet-body .calc-item');
  if (!nat || !item) return null;
  return nat.value === 'Modest' && item.value === 'Floettite'
    ? { nat: nat.value, item: item.value }
    : null;
}, 30000, 200);
console.log(`PERF defender auto-fill Floette-Eternal (select -> filled): ${Math.round(window.performance.now() - tDef0)} ms`);
check('defender auto-fill: nature 内敛 (Modest) + item 花叶蒂进化石 (Floettite)', !!defFilled, JSON.stringify(defFilled));
check('defender auto-fill: points match usage seed [2,0,0,32,0,32]', JSON.stringify(readPoints()) === JSON.stringify({ hp: '2', atk: '0', def: '0', spa: '32', spd: '0', spe: '32' }), JSON.stringify(readPoints()));
click(q('.calc-sheet-done'));
await sleep(300);

/* --- 4. regression guard: non-Mega auto-fill still works (Heatran) --- */
click(q('#dmgAtk button'));
await waitFor(() => q('.calc-poke-search'), 10000, 100);
await typeSheetSearch('席多蓝恩', '席多蓝恩');
const heatranBtn = qa('.calc-suggest button').find((b) => b.textContent.includes('席多蓝恩'));
check('search finds 席多蓝恩', !!heatranBtn);
click(heatranBtn);
const heatranFilled = await waitFor(() => {
  const nat = q('.calc-sheet-body .calc-nature');
  const item = q('.calc-sheet-body .calc-item');
  if (!nat || !item) return null;
  return nat.value === 'Modest' && item.value === 'Shuca Berry'
    ? { nat: nat.value, item: item.value }
    : null;
}, 30000, 200);
check('attacker auto-fill (non-Mega guard): nature 内敛 (Modest) + item 腰木果 (Shuca Berry)', !!heatranFilled, JSON.stringify(heatranFilled));

/* --- 5. M-D new Mega Stones auto-fill (seed fix): Latias / Latios / Tatsugiri --- */
click(q('.calc-sheet-done'));
await sleep(300);
const megaFillCases = [
  { zh: '拉帝亚斯', stone: 'Latiasite' },
  { zh: '拉帝欧斯', stone: 'Latiosite' },
  { zh: '米立龙', stone: 'Tatsugirinite' },
];
for (const { zh, stone } of megaFillCases) {
  click(q('#dmgAtk button'));
  await waitFor(() => q('.calc-poke-search'), 10000, 100);
  await typeSheetSearch(zh, zh);
  const btn = qa('.calc-suggest button').find((b) => b.textContent.includes(zh));
  check(`search finds ${zh}`, !!btn);
  if (!btn) continue;
  click(btn);
  const f = await waitFor(() => {
    const nat = q('.calc-sheet-body .calc-nature');
    const item = q('.calc-sheet-body .calc-item');
    if (!nat || !item) return null;
    return nat.value === 'Timid' && item.value === stone
      ? { nat: nat.value, item: item.value }
      : null;
  }, 30000, 200);
  check(`attacker auto-fill: ${zh} -> 胆小 (Timid) + ${stone}`, !!f, JSON.stringify(f));
  check(`attacker auto-fill: ${zh} points match usage seed [2,0,0,32,0,32]`, JSON.stringify(readPoints()) === JSON.stringify({ hp: '2', atk: '0', def: '0', spa: '32', spd: '0', spe: '32' }), JSON.stringify(readPoints()));
  click(q('.calc-sheet-done'));
  await sleep(300);
}

console.log(`\n${passed} passed, ${failed} failed`);
server.close();
process.exit(failed ? 1 : 0);
