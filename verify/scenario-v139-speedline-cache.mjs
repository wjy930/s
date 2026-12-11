// jsdom verification for the v1.3.9 speedline cache (dev tool, not shipped).
// 速度线 366 行首次加载完存 localStorage（pca:speedTiers:v2），退出重进直接恢复：
//   - Phase 1（冷启动，空 localStorage）：首次进速度线走网络逐只拉 PokeAPI，
//     出现“正在加载…（x / 366）”进度，完成后缓存写入；行数据快照留作对照。
//   - Phase 2（模拟退出重进：全新 JSDOM + 全新模块状态，localStorage 原样搬过去）：
//     重进速度线必须零 PokeAPI 请求、不出现加载进度、表秒开、行数据与 Phase 1 一致，
//     “我的速度”标记与自动填正常。
//   - Phase 3（脏缓存回落）：缓存 regulation 被篡改后必须丢缓存走网络重拉、
//     表仍完整、缓存被重写回 M-D。
// Harness adapted from verify/scenario-v136-speedline.mjs (esbuild bundle of
// src/main.ts into JSDOM; local server serves seed JSON; do NOT use the 8931
// vite + drive setup — another drive is running there).
// 注意：2026-12-11 Handy 原图版式重做后表结构变了（按种族速度分档、
// 每只一格四数、含 85 只超级进化共 366 只，缓存升 v2），快照与
// “我的速度”标记断言已按新 DOM 改过。
// Usage: node verify/scenario-v139-speedline-cache.mjs
import * as esbuild from '/home/hatch/workspace/pokemon-champions-app/node_modules/esbuild/lib/main.js';

const ROOT = '/home/hatch/workspace/pokemon-champions-app';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';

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
  outfile: '/tmp/jsdom-verify/app-v139-speedcache.iife.js',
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
await new Promise((r) => server.listen(4216, '127.0.0.1', r));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const results = [];
const check = (name, ok, detail = '') => {
  if (ok) passed++; else failed++;
  results.push({ name, ok, detail: String(detail).slice(0, 300) });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${String(detail).slice(0, 300)}`);
};

const { JSDOM, VirtualConsole } = await import('jsdom');
const bundleJs = await readFile('/tmp/jsdom-verify/app-v139-speedcache.iife.js', 'utf8');
const nodeFetch = fetch;

/** Build one fresh app instance (fresh JS context = 退出重进后的新进程）. */
async function bootApp({ copyStorageFrom = null } = {}) {
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => console.log('JSDOMERROR:', String(e.message || e).slice(0, 300)));
  const dom = new JSDOM('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div></body></html>', {
    url: 'http://127.0.0.1:4216/#/calculator',
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole: vc,
  });
  const { window } = dom;
  if (copyStorageFrom) {
    const src = copyStorageFrom.window.localStorage;
    for (let i = 0; i < src.length; i++) {
      const k = src.key(i);
      window.localStorage.setItem(k, src.getItem(k));
    }
  }
  let pokeapiCalls = 0;
  window.fetch = (input, ...rest) => {
    const raw = typeof input === 'string' ? input : input.url;
    if (raw.includes('pokeapi.co')) pokeapiCalls++;
    const u = typeof input === 'string' && input.startsWith('/') ? `http://127.0.0.1:4216${input}` : input;
    const init = rest[0] && typeof rest[0] === 'object' ? { ...rest[0], signal: undefined } : rest[0];
    return nodeFetch(u, init);
  };
  window.eval(bundleJs);
  const doc = window.document;
  const api = {
    window, doc,
    q: (sel) => doc.querySelector(sel),
    qa: (sel) => [...doc.querySelectorAll(sel)],
    pokeapiCalls: () => pokeapiCalls,
    click: (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true })),
  };
  return api;
}

async function waitFor(fn, timeoutMs = 30000, stepMs = 150) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = fn();
    if (v) return v;
    await sleep(stepMs);
  }
  return fn();
}

/** Open calculator tab -> speed panel; returns the timestamp just before the speed-tab click. */
async function openSpeedPanel(app) {
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    const tab = app.q('[data-tab="calculator"]');
    if (tab) { app.click(tab); break; }
  }
  await waitFor(() => app.q('#speedPicker'), 15000, 100);
  const speedTab = app.q('.calc-subnav button[data-panel="speed"]');
  if (!speedTab) return -1;
  const t0 = Date.now();
  app.click(speedTab);
  return t0;
}

// Handy 原图版式（v1.3.9 重做）快照：主表按种族速度分档，每只一格
// （立绘 alt 名 + 种族值/无努力/满速/极速四数 + 黄底标记；格内不写名字），共 366 只
// （281 基础 + 85 超级进化）；顶部一节不进快照。三阶段对照用。
const snapshotRows = (app) => {
  const out = {};
  for (const cell of app.qa('.calc-speed-band:not(.calc-speed-band--top) .calc-speed-cell')) {
    out[cell.getAttribute('data-key')] = [
      cell.querySelector('img')?.alt ?? '',
      [...cell.querySelectorAll('.calc-speed-num')].map((n) => n.textContent).join('/'),
      cell.classList.contains('is-same') ? 'same' : '',
    ].join('|');
  }
  return out;
};
const distinctMons = (snap) => Object.keys(snap).length;

const typeSheetSearch = async (app, text, expect) => {
  const input = app.q('.calc-poke-search');
  input.value = text;
  input.dispatchEvent(new app.window.Event('input', { bubbles: true }));
  return waitFor(() => {
    const btns = app.qa('.calc-suggest button');
    return btns.length > 0 && btns.some((b) => b.textContent.includes(expect)) ? btns.length : null;
  }, 15000, 100);
};

/* ================= Phase 1: cold start, empty localStorage ================= */
console.log('\n--- Phase 1: cold start (no cache) ---');
const app1 = await bootApp();
check('Phase 1: localStorage starts without the speed-tier cache', app1.window.localStorage.getItem('pca:speedTiers:v2') === null);
await openSpeedPanel(app1);
check('Phase 1: speed panel shown', app1.q('.calc-panel[data-panel="speed"]')?.hidden === false);

// Poll the loading progress while the 366 per-mon fetches run.
let maxLoadedSeen = -1;
let progressSeen = false;
const tLoad0 = Date.now();
const tiersDone1 = await waitFor(() => {
  const prog = app1.q('[data-speed-tiers-progress]');
  if (prog) {
    progressSeen = true;
    const m = prog.textContent.match(/[（(](\d+)\s*\/\s*(\d+)[）)]/);
    if (m) maxLoadedSeen = Math.max(maxLoadedSeen, Number(m[1]));
  }
  const box = app1.q('[data-speed-tiers]');
  if (!box) return null;
  return box.getAttribute('data-total') === '366' && box.getAttribute('data-loaded') === '366'
    ? { total: box.getAttribute('data-total'), loaded: box.getAttribute('data-loaded'), failed: box.getAttribute('data-failed') }
    : null;
}, 300000, 500);
const loadSecs1 = Math.round((Date.now() - tLoad0) / 1000);
console.log(`PERF phase 1 cold load: ${loadSecs1}s, pokeapi calls: ${app1.pokeapiCalls()}`);
check('Phase 1: first load shows the loading progress counting up', progressSeen && maxLoadedSeen > 0, `progressSeen=${progressSeen} maxLoaded=${maxLoadedSeen}`);
check('Phase 1: cheat sheet loads all 366 M-D species', !!tiersDone1, JSON.stringify(tiersDone1));
check('Phase 1: first load fetched PokeAPI per mon (366+ calls)', app1.pokeapiCalls() >= 366, `${app1.pokeapiCalls()} calls`);
const snap1 = snapshotRows(app1);
check('Phase 1: Handy 表里 366 只宝可梦（281 + 85 mega）', distinctMons(snap1) === 366, `${distinctMons(snap1)} mons`);
check('Phase 1: 速度格不写名字、只保留立绘 alt', app1.qa('.calc-speed-cell-name').length === 0 && app1.qa('.calc-speed-cell img[alt]').length >= 366, `${app1.qa('.calc-speed-cell-name').length} name els`);
const legendLabels = app1.qa('[data-speed-legend] .calc-speed-legend-grid span').map((el) => el.textContent);
check('Phase 1: 四数图例按 2×2 标明种族值/无努力/满速/极速', JSON.stringify(legendLabels) === JSON.stringify(['种族值', '无努力', '满速', '极速']), legendLabels.join('/'));
const topHeads = app1.qa('.calc-speed-band--top .calc-speed-band-head').map((el) => el.textContent.replace(/\s+/g, ''));
check('Phase 1: 顶部节标明特性后三数×2、围巾左右数', topHeads.some((t) => t.includes('后三数已×2')) && topHeads.some((t) => t.includes('左满速·右极速（已乘围巾）')), topHeads.join(' | '));
const cacheRaw1 = app1.window.localStorage.getItem('pca:speedTiers:v2');
check('Phase 1: cache written to localStorage after full load', !!cacheRaw1, `${(cacheRaw1 ?? '').length} bytes`);
let cache1 = null;
try { cache1 = JSON.parse(cacheRaw1 ?? 'null'); } catch { /* ignore */ }
check('Phase 1: cache is v3 / M-D with 366 rows + 366 expectedKeys', !!cache1 && cache1.v === 3 && cache1.regulation === 'M-D' && cache1.rows?.length === 366 && cache1.expectedKeys?.length === 366, cache1 ? `v=${cache1.v} reg=${cache1.regulation} rows=${cache1.rows?.length}` : 'unparseable');

// “我的速度”标记 + 自动填（Phase 1 基线；F worker 在改自动填，此处只验与速度线行数据的联动）。
// 轰擂金刚猩当前 usage 种子（2026-12-11 同步）：double|rillaboom pointsDist [32,32,0,0,0,2]，
// 速度线只取性格 + 速度努力第 6 项 → 固执 + spe 2，当前速度 floor((85+20+2)*1)=107。
// v136 场景期望的 spe 13 是旧种子的数据，已漂移，不是回归。
app1.click(app1.q('#speedPicker button'));
await waitFor(() => app1.q('.calc-poke-search'), 10000, 100);
await typeSheetSearch(app1, '轰擂金刚猩', '轰擂金刚猩');
app1.click(app1.qa('.calc-suggest button').find((b) => b.textContent.includes('轰擂金刚猩')));
const rillaFill = await waitFor(() => {
  const nat = app1.q('.calc-sheet-body .calc-nature');
  const spe = app1.q('.calc-sheet-body [data-point="spe"]');
  if (!nat || !spe) return null;
  return nat.value === 'Adamant' && spe.value === '2' ? { nat: nat.value, spe: spe.value } : null;
}, 30000, 200);
check('Phase 1: auto-fill 轰擂金刚猩 固执 + spe 2（当前种子 pointsDist 第 6 项）', !!rillaFill, JSON.stringify(rillaFill));
const rillaSpeed = await waitFor(() => (app1.q('#speedResult')?.textContent ?? '').includes('当前速度：107') ? '107' : null, 15000, 200);
check('Phase 1: speed result 轰擂金刚猩 107', !!rillaSpeed, (app1.q('#speedResult')?.textContent ?? '').slice(0, 120));
app1.click(app1.q('.calc-sheet-done'));
await sleep(300);
const mine1 = app1.q('[data-speed-tiers-mine]')?.textContent ?? '';
check('Phase 1: my-speed summary shows 107', mine1.includes('我的速度 107'), mine1.slice(0, 120));
// “我的速度”标记：汇总行徽标“▲ 我的速度” + 主表里极速（第四数）等于
// 当前速度的格子描边（.calc-speed-cell--mine）。
const mineCells1 = app1.qa('.calc-speed-cell--mine');
// 107 没有极速正好等于它的宝可梦（汇总行“0 只极速和你相同”），
// 描边格数应与汇总的相同数一致（此处为 0），徽标必须在。
const equal1 = Number(mine1.match(/(\d+) 只极速和你相同/)?.[1] ?? -1);
check('Phase 1: my-speed marker badge + highlighted cells at 107', !!app1.q('[data-speed-mine-badge]') && mineCells1.length === equal1 && mineCells1.every((c) => c.querySelectorAll('.calc-speed-num')[3]?.textContent === '107'), `${mineCells1.length} cells, summary equal=${equal1}`);

/* ================= Phase 2: exit & re-enter (fresh JS, same storage) ================= */
console.log('\n--- Phase 2: re-enter with warm cache ---');
const app2 = await bootApp({ copyStorageFrom: app1 });
check('Phase 2: cache survived into the new session', !!app2.window.localStorage.getItem('pca:speedTiers:v2'));
const clickMs2 = await openSpeedPanel(app2);
const tiersDone2 = await waitFor(() => {
  const box = app2.q('[data-speed-tiers]');
  if (!box) return null;
  return box.getAttribute('data-total') === '366' && box.getAttribute('data-loaded') === '366'
    ? { total: box.getAttribute('data-total'), loaded: box.getAttribute('data-loaded'), failed: box.getAttribute('data-failed') }
    : null;
}, 10000, 25);
const readyMs2 = Date.now() - clickMs2;
// Poll hard for any flash of the loading UI during the first second after the table is up.
let progressFlashed = !!app2.q('[data-speed-tiers-progress]');
for (let i = 0; i < 20; i++) {
  await sleep(50);
  if (app2.q('[data-speed-tiers-progress]')) { progressFlashed = true; break; }
}
console.log(`PERF phase 2 re-enter: table ready ${readyMs2}ms after speed-tab click, pokeapi calls: ${app2.pokeapiCalls()}`);
check('Phase 2: table ready fast on re-enter (< 500ms from speed tab click)', !!tiersDone2 && readyMs2 < 500, `${readyMs2}ms ${JSON.stringify(tiersDone2)}`);
check('Phase 2: zero PokeAPI calls on re-enter', app2.pokeapiCalls() === 0, `${app2.pokeapiCalls()} calls`);
check('Phase 2: loading progress never appears on re-enter', !progressFlashed, progressFlashed ? 'progress flashed' : 'no progress element');
const snap2 = snapshotRows(app2);
check('Phase 2: Handy 表里 366 只宝可梦（从缓存恢复）', distinctMons(snap2) === 366, `${distinctMons(snap2)} mons`);
check('Phase 2: rows identical to the cold-load snapshot', JSON.stringify(snap2) === JSON.stringify(snap1), `diff keys: ${Object.keys(snap1).filter((k) => JSON.stringify(snap1[k]) !== JSON.stringify(snap2[k])).slice(0, 5).join(',') || 'none'}`);
check('Phase 2: no failed rows after restore', !app2.q('[data-speed-tiers-failed]'), app2.q('[data-speed-tiers-failed]')?.textContent.trim() ?? '');

// Marker + auto-fill still work on the restored table: 大狃拉 -> 172, band 160-179.
app2.click(app2.q('#speedPicker button'));
await waitFor(() => app2.q('.calc-poke-search'), 10000, 100);
await typeSheetSearch(app2, '大狃拉', '大狃拉');
app2.click(app2.qa('.calc-suggest button').find((b) => b.textContent.includes('大狃拉')));
const sneaslerFill = await waitFor(() => {
  const nat = app2.q('.calc-sheet-body .calc-nature');
  const spe = app2.q('.calc-sheet-body [data-point="spe"]');
  if (!nat || !spe) return null;
  return nat.value === 'Adamant' && spe.value === '32' ? { nat: nat.value, spe: spe.value } : null;
}, 30000, 200);
check('Phase 2: auto-fill 大狃拉 固执 + spe 32 after restore', !!sneaslerFill, JSON.stringify(sneaslerFill));
const sneaslerSpeed = await waitFor(() => (app2.q('#speedResult')?.textContent ?? '').includes('当前速度：172') ? '172' : null, 15000, 200);
check('Phase 2: speed result 大狃拉 172 after restore', !!sneaslerSpeed, (app2.q('#speedResult')?.textContent ?? '').slice(0, 120));
app2.click(app2.q('.calc-sheet-done'));
await sleep(300);
const badge2 = await waitFor(() => {
  const cells = app2.qa('.calc-speed-cell--mine');
  return app2.q('[data-speed-mine-badge]') && cells.length > 0 && cells.every((c) => c.querySelectorAll('.calc-speed-num')[3]?.textContent === '172') ? `▲ 我的速度 @172 (${cells.length} cells)` : null;
}, 15000, 200);
check('Phase 2: my-speed marker moves to 172 cells after re-selecting 大狃拉 (172)', !!badge2, badge2 ?? '');

/* ================= Phase 3: tampered cache falls back to network ================= */
console.log('\n--- Phase 3: tampered cache falls back to network ---');
const app3 = await bootApp({ copyStorageFrom: app1 });
const tampered = JSON.parse(app3.window.localStorage.getItem('pca:speedTiers:v2'));
tampered.regulation = 'M-X';
app3.window.localStorage.setItem('pca:speedTiers:v2', JSON.stringify(tampered));
await openSpeedPanel(app3);
const tiersDone3 = await waitFor(() => {
  const box = app3.q('[data-speed-tiers]');
  if (!box) return null;
  return box.getAttribute('data-total') === '366' && box.getAttribute('data-loaded') === '366'
    ? { total: box.getAttribute('data-total'), loaded: box.getAttribute('data-loaded'), failed: box.getAttribute('data-failed') }
    : null;
}, 300000, 500);
check('Phase 3: tampered cache falls back to network (PokeAPI calls > 0)', app3.pokeapiCalls() > 0, `${app3.pokeapiCalls()} calls`);
check('Phase 3: table still completes 366 rows after fallback', !!tiersDone3, JSON.stringify(tiersDone3));
const snap3 = snapshotRows(app3);
check('Phase 3: rows identical to the cold-load snapshot after fallback', JSON.stringify(snap3) === JSON.stringify(snap1), `diff keys: ${Object.keys(snap1).filter((k) => JSON.stringify(snap1[k]) !== JSON.stringify(snap3[k])).slice(0, 5).join(',') || 'none'}`);
let cache3 = null;
try { cache3 = JSON.parse(app3.window.localStorage.getItem('pca:speedTiers:v2') ?? 'null'); } catch { /* ignore */ }
check('Phase 3: cache rewritten with regulation M-D after fallback', !!cache3 && cache3.regulation === 'M-D' && cache3.rows?.length === 366, cache3 ? `reg=${cache3.regulation} rows=${cache3.rows?.length}` : 'unparseable');

/* --- write results --- */
mkdirSync(`${ROOT}/verify/out-v139-speedcache`, { recursive: true });
const summary = {
  passed,
  failed,
  total: passed + failed,
  phase1: { coldLoadSecs: loadSecs1, pokeapiCalls: app1.pokeapiCalls(), maxLoadedSeen, tiers: tiersDone1, cacheBytes: (cacheRaw1 ?? '').length },
  phase2: { readyMs: readyMs2, pokeapiCalls: app2.pokeapiCalls(), progressFlashed, tiers: tiersDone2 },
  phase3: { pokeapiCalls: app3.pokeapiCalls(), tiers: tiersDone3 },
  checks: results,
};
writeFileSync(`${ROOT}/verify/out-v139-speedcache/results.json`, JSON.stringify(summary, null, 2));
console.log(`\n${passed} passed, ${failed} failed`);
console.log('results written to verify/out-v139-speedcache/results.json');
server.close();
process.exit(failed ? 1 : 0);
