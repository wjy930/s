// jsdom verification for v1.2.10 item dex (dev tool, not shipped with the app).
// Bundles src/main.ts to an IIFE with esbuild, runs it in jsdom against a local
// static server serving dist/ + seed JSONs from src/data/seed.
// Prereq: jsdom — `npm i -g jsdom` won't work here; use the copy at
// /tmp/jsdom-verify/node_modules (installed for v1.2.8) or any importable jsdom.
// Usage: node verify/scenario-v129.mjs
import * as esbuild from '/home/hatch/workspace/pokemon-champions-app/node_modules/esbuild/lib/main.js';

const ROOT = '/home/hatch/workspace/pokemon-champions-app';
import { readFileSync, existsSync as existsSyncFs } from 'node:fs';

const urlPlugin = {
  name: 'url-assets',
  setup(build) {
    build.onResolve({ filter: /\?url$/ }, (args) => {
      const clean = args.path.replace(/\?url$/, '');
      const abs = clean.startsWith('.')
        ? new URL(clean, `file://${args.resolveDir}/`).pathname
        : clean;
      if (!existsSyncFs(abs)) throw new Error(`url asset not found: ${args.path} -> ${abs}`);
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
  outfile: '/tmp/jsdom-verify/app.iife.js',
  loader: { '.css': 'empty' },
  plugins: [urlPlugin],
  logLevel: 'silent',
});
console.log('bundled ok, bytes:', readFileSync('/tmp/jsdom-verify/app.iife.js').length);

let JSDOM, VirtualConsole;
try {
  ({ JSDOM, VirtualConsole } = await import('jsdom'));
} catch {
  ({ JSDOM, VirtualConsole } = await import('/tmp/jsdom-verify/node_modules/jsdom/lib/api.js'));
}
import http from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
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
await new Promise((r) => server.listen(4199, '127.0.0.1', r));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = {};
const perf = {};
const check = (name, ok, detail = '') => {
  results[name] = !!ok;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${String(detail).slice(0, 300)}`);
};

const vc = new VirtualConsole();
vc.on('jsdomError', (e) => console.log('JSDOMERROR:', String(e.message || e).slice(0, 300)));

const dom = new JSDOM('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div></body></html>', {
  url: 'http://127.0.0.1:4199/#/dex',
  resources: 'usable',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  virtualConsole: vc,
});
const { window } = dom;

const bundle = await readFile('/tmp/jsdom-verify/app.iife.js', 'utf8');
window.Element.prototype.scrollIntoView = function () {};
const nodeFetch = fetch;
const fetchLog = [];
window.fetch = (input, ...rest) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  fetchLog.push({ url: raw, at: Date.now() });
  const url = typeof input === 'string' && input.startsWith('/') ? `http://127.0.0.1:4199${input}` : input;
  return nodeFetch(url, ...rest);
};
window.eval(bundle);

const q = (sel) => window.document.querySelector(sel);
const qa = (sel) => [...window.document.querySelectorAll(sel)];
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

for (let i = 0; i < 40; i++) {
  await sleep(500);
  const tab = q('[data-tab="dex"]');
  if (tab) { click(tab); break; }
}
await sleep(1500);

let modes = null;
for (let i = 0; i < 40; i++) {
  await sleep(500);
  modes = [...window.document.querySelectorAll('[data-dex-mode]')].map((b) => b.textContent);
  if (modes.length) break;
}
check('subtabs', JSON.stringify(modes) === JSON.stringify(['宝可梦', '招式', '特性', '道具', '精灵球', '蛋群']), JSON.stringify(modes));

// 性能 1：种子懒加载——进图鉴页（宝可梦页）后、点道具之前，不应拉 item-details。
const itemSeedBefore = fetchLog.filter((f) => f.url.includes('item-details'));
check('lazy seed: no item-details fetch before item tab', itemSeedBefore.length === 0, `fetches=${itemSeedBefore.length}`);

const t0 = Date.now();
click(q('[data-dex-mode="item"]'));
let rows0 = 0;
for (let i = 0; i < 40; i++) {
  await sleep(250);
  rows0 = qa('[data-item]').length;
  if (rows0 > 0) break;
}
perf.itemTabToRowsMs = Date.now() - t0;
check('item rows first page = 30', rows0 === 30, `rows=${rows0} in ${perf.itemTabToRowsMs}ms`);
const itemSeedAfter = fetchLog.filter((f) => f.url.includes('item-details'));
check('lazy seed: item-details fetched only after entering item tab', itemSeedAfter.length >= 1, `fetches=${itemSeedAfter.length}`);

const chips = qa('#dexItemGroupFilter .dex-filter-chip').map((b) => b.textContent);
check('group chips 4 groups + all', chips.length === 5 && chips[0].includes('全部（551）') && chips.some((c) => c.includes('携带道具（199）')) && chips.some((c) => c.includes('进化道具（179）')) && chips.some((c) => c.includes('树果（68）')) && chips.some((c) => c.includes('恢复药品（105）')) && !chips.some((c) => c.includes('贵重物品和剧情道具')) && !chips.some((c) => c.includes('招式学习')), JSON.stringify(chips));
const champChip = q('#dexItemChampFilter .dex-filter-chip')?.textContent;
check('champ chip', (champChip || '').includes('只看宝冠军可带（173）'), champChip);

// 图标：首屏 30 行的 img src 都是相对路径 icons/items/xxx.png，且文件在 dist 里存在。
const firstImgs = qa('[data-item] .dex-item-icon');
const badSrc = firstImgs.filter((img) => !img.getAttribute('src')?.startsWith('icons/items/') || img.getAttribute('src')?.startsWith('/'));
const missingFiles = firstImgs.filter((img) => !existsSync(join(ROOT, 'dist', img.getAttribute('src'))));
check('icons relative local src', firstImgs.length === 30 && badSrc.length === 0 && missingFiles.length === 0, `imgs=${firstImgs.length} badSrc=${badSrc.length} missingFiles=${missingFiles.length} sample=${firstImgs[0]?.getAttribute('src')}`);

// CSS：道具图标平滑渲染。
const cssFiles = await readdir(join(ROOT, 'dist/assets'));
const cssFile = cssFiles.find((f) => f.endsWith('.css') && f.startsWith('index-'));
const css = await readFile(join(ROOT, 'dist/assets', cssFile), 'utf8');
const iconRule = css.match(/\.dex-item-icon\{[^}]*\}/)?.[0] ?? '';
check('css smooth rendering', iconRule.includes('image-rendering:auto') && !iconRule.includes('pixelated'), iconRule);

async function setSearch(text) {
  const input = q('#dexItemSearch');
  input.value = text;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

// 性能 2：防抖——输入后 80ms 内列表不应变，180ms 防抖后才出结果；量输入到结果呈现耗时。
const tSearch0 = Date.now();
await setSearch('水之石');
await sleep(80);
const rowsAt80 = qa('[data-item]').length;
check('debounce: no rerender within 80ms', rowsAt80 === 30, `rows=${rowsAt80}`);
let rowsAfter = 0;
let searchMs = -1;
for (let i = 0; i < 40; i++) {
  await sleep(25);
  rowsAfter = qa('[data-item]').length;
  if (rowsAfter !== 30) { searchMs = Date.now() - tSearch0; break; }
}
perf.searchInputToResultMs = searchMs;
check('debounce: result after ~180ms', searchMs >= 150 && searchMs < 800, `ms=${searchMs} rows=${rowsAfter}`);

let r = qa('[data-item]');
const wsRow = r.find((x) => x.dataset.item === 'water-stone');
check('search 水之石', r.length === 2 && !!wsRow && wsRow.querySelector('.dex-dex-meta').textContent.includes('进化道具') && !wsRow.querySelector('.dex-champ-badge'), `n=${r.length} items=${r.map((x) => x.dataset.item).join(',')}`);
check('icon src water-stone', wsRow?.querySelector('.dex-item-icon')?.getAttribute('src') === 'icons/items/water-stone.png', wsRow?.querySelector('.dex-item-icon')?.getAttribute('src'));
check('icon file exists water-stone 40px', existsSync(join(ROOT, 'public/icons/items/water-stone.png')), '');

await setSearch('生命宝珠');
await sleep(800);
r = qa('[data-item]');
check('search 生命宝珠', r.length === 1 && r[0].dataset.item === 'life-orb' && !!r[0].querySelector('.dex-champ-badge'), `n=${r.length} first=${r[0]?.dataset.item}`);

await setSearch('shuizhishi');
await sleep(800);
r = qa('[data-item]').map((x) => x.dataset.item);
check('pinyin search shuizhishi', r.includes('water-stone'), JSON.stringify(r.slice(0, 5)));

await setSearch('秘传学习器');
await sleep(800);
r = qa('[data-item]');
check('machine removed: search 秘传学习器 = 0', r.length === 0, `n=${r.length}`);
await setSearch('tm01');
await sleep(800);
r = qa('[data-item]');
check('machine removed: search tm01 = 0', r.length === 0, `n=${r.length}`);
await setSearch('aipom-hair');
await sleep(800);
r = qa('[data-item]');
check('materials removed: search aipom-hair = 0', r.length === 0, `n=${r.length}`);

// “金珠”没有对应的贵重物品（PokeAPI 里没有叫金珠的道具）；子序列搜到
// 的是金刚宝珠/白金宝珠（Adamant Orb / Griseous Orb），都是正经携带道具。
await setSearch('金珠');
await sleep(800);
r = qa('[data-item]').map((x) => x.dataset.item);
check('search 金珠 = 仅两颗宝珠（非贵重物品）', r.length === 2 && r.includes('adamant-orb') && r.includes('griseous-orb'), JSON.stringify(r));
for (const term of ['珍珠', '星星碎片', '彗星碎片']) {
  await setSearch(term);
  await sleep(800);
  r = qa('[data-item]');
  check(`valuables removed: search ${term} = 0`, r.length === 0, `n=${r.length}`);
}

await setSearch('水之石');
await sleep(800);
click(q('[data-item="water-stone"]'));
await sleep(1200);
const detail = q('#dexItemDexDetail')?.textContent ?? '';
check('detail card water-stone', detail.includes('水之石') && detail.includes('能让某些特定宝可梦进化的神奇石头') && detail.includes('Evolves an Eevee'), detail.slice(0, 200));

// 分页：显示更多后 60 行；切分组回到第一页 30 行。
await setSearch('');
await sleep(800);
click(q('#dexItemMore'));
await sleep(800);
check('show more -> 60 rows', qa('[data-item]').length === 60, `rows=${qa('[data-item]').length}`);
click(qa('#dexItemGroupFilter .dex-filter-chip').find((b) => b.dataset.group === 'berry'));
await sleep(800);
r = qa('[data-item]');
check('group switch resets to 30 rows', r.length === 30 && r.every((x) => x.querySelector('.dex-dex-meta').textContent.includes('树果')) && !!q('#dexItemMore'), `n=${r.length} more=${!!q('#dexItemMore')}`);

await setSearch('');
await sleep(800);
// 先回到“全部”分组（上一步还停在树果组），再开宝冠军筛选。
click(qa('#dexItemGroupFilter .dex-filter-chip').find((b) => b.dataset.group === ''));
await sleep(800);
click(q('#dexItemChampFilter .dex-filter-chip'));
await sleep(800);
r = qa('[data-item]');
const badges = qa('.dex-champ-badge').length;
const more = q('#dexItemMore')?.textContent ?? '';
check('champions-only filter', r.length === 30 && badges === 30 && more.includes('还剩 143 条'), `rows=${r.length} badges=${badges} more=${more}`);
click(q('#dexItemChampFilter .dex-filter-chip'));
await sleep(800);

click(q('[data-dex-mode="move"]'));
await sleep(2000);
check('regression move dex', qa('[data-move]').length === 60, `rows=${qa('[data-move]').length}`);
click(q('[data-dex-mode="ability"]'));
await sleep(2000);
check('regression ability dex', qa('[data-ability]').length === 60, `rows=${qa('[data-ability]').length}`);
click(q('[data-dex-mode="species"]'));
await sleep(2000);
check('regression species grid', (q('#dexBody')?.textContent?.length ?? 0) > 100, `chars=${q('#dexBody')?.textContent?.length}`);

console.log('\nPERF:', JSON.stringify(perf));
const failed = Object.entries(results).filter(([, v]) => !v);
console.log(`\n${Object.keys(results).length - failed.length}/${Object.keys(results).length} checks passed`);
window.close();
server.close();
process.exit(failed.length ? 1 : 0);
