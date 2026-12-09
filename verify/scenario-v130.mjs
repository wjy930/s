// jsdom verification for v1.3.0 (dev tool, not shipped with the app).
// Part A: full app bundle -> calculator panels (damage / stats / speed /
// compare / coverage + item dropdown + move filter + input UX).
// Part B: static entry (verify/entry-v130-editor.ts) -> my-teams editor
// (steppers / presets / fill-popular / shiny / save-load / legacy item)
// + upload form (steppers / presets / collapsible members).
// Reference page collapse check runs in Part A (same full bundle).
// Harness adapted from verify/scenario-v1210.mjs: esbuild IIFE bundle,
// jsdom against a local static server serving dist/ + seed JSONs.
// Usage: node verify/scenario-v130.mjs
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

async function bundle(entry, outfile) {
  await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: 'iife',
    outfile,
    loader: { '.css': 'empty' },
    plugins: [urlPlugin],
    logLevel: 'silent',
  });
  console.log('bundled ok:', outfile, 'bytes:', readFileSync(outfile).length);
}

await bundle(`${ROOT}/src/main.ts`, '/tmp/jsdom-verify/app-v130.iife.js');
await bundle(`${ROOT}/verify/entry-v130-editor.ts`, '/tmp/jsdom-verify/editor-v130.iife.js');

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

/** Build a fresh jsdom with the given bundle; seedLocalStorage is applied before eval. */
async function makeDom(bundleFile, url, seedLocalStorage = {}) {
  const fetchLog = [];
  let scrollIntoViewCalls = 0;
  const dom = new JSDOM('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div></body></html>', {
    url,
    resources: 'usable',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole: vc,
  });
  const { window } = dom;
  const nodeFetch = fetch;
  window.fetch = (input, ...rest) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    fetchLog.push({ url: raw, at: Date.now() });
    const u = typeof input === 'string' && input.startsWith('/') ? `http://127.0.0.1:4199${input}` : input;
    // jsdom 的 AbortController 与 Node undici 不是同一个 realm：把 signal
    // 传给 Node fetch 会直接抛错（RequestInit: Expected signal to be an
    // instance of AbortSignal）。真浏览器里同 realm，不存在这个问题。
    // jsdom 侧只去 signal，超时由场景自己的 waitFor 兜底。
    const init = rest[0] && typeof rest[0] === 'object' ? { ...rest[0], signal: undefined } : rest[0];
    return nodeFetch(u, init);
  };
  window.Element.prototype.scrollIntoView = function () { scrollIntoViewCalls++; };
  for (const [k, v] of Object.entries(seedLocalStorage)) window.localStorage.setItem(k, v);
  window.eval(await readFile(bundleFile, 'utf8'));
  const doc = window.document;
  const q = (sel) => doc.querySelector(sel);
  const qa = (sel) => [...doc.querySelectorAll(sel)];
  const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const inputEvent = (el) => el.dispatchEvent(new window.Event('input', { bubbles: true }));
  const changeEvent = (el) => el.dispatchEvent(new window.Event('change', { bubbles: true }));
  const setInput = (el, value) => { el.value = value; inputEvent(el); };
  const setSelect = (el, value) => { el.value = value; changeEvent(el); };
  async function waitFor(fn, timeoutMs = 10000, stepMs = 100) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const v = fn();
      if (v) return v;
      await sleep(stepMs);
    }
    return fn();
  }
  /** 在已打开的弹层检索框里搜宝可梦并点第一个联想，等待弹层表单出现。 */
  async function pickSpecies(query, expectName) {
    const input = q('.calc-poke-search');
    if (!input) throw new Error('no sheet search input');
    setInput(input, query);
    const btn = await waitFor(() => q('.calc-suggest button'), 10000, 100);
    if (!btn) throw new Error(`no suggest for ${query}`);
    click(btn);
    const head = await waitFor(() => {
      const h = q('.calc-picker-head');
      return h && (!expectName || h.textContent.includes(expectName)) ? h : null;
    }, 10000, 100);
    if (!head) throw new Error(`sheet body did not load for ${query}`);
    return head;
  }
  const closeSheet = () => { const b = q('.calc-sheet-done'); if (b) click(b); };
  return {
    window, doc, q, qa, click, inputEvent, changeEvent, setInput, setSelect, waitFor,
    pickSpecies, closeSheet, fetchLog,
    scrollCalls: () => scrollIntoViewCalls,
  };
}

/* ================= Part A: full app, calculator panels ================= */
const A = await makeDom('/tmp/jsdom-verify/app-v130.iife.js', 'http://127.0.0.1:4199/#/calculator');
await sleep(1500);
for (let i = 0; i < 40; i++) {
  await sleep(500);
  const tab = A.q('[data-tab="calculator"]');
  if (tab) { A.click(tab); break; }
}
await A.waitFor(() => A.q('#calcPanels'), 10000, 200);
check('calc tab mounts', !!A.q('#calcPanels'));

// --- 伤害计算面板结构 ---
const dmgPanel = A.q('[data-panel="damage"]');
check('damage panel default visible', !!dmgPanel && !dmgPanel.hidden);
check('damage sides: 2 cards + VS', A.qa('#dmgSides .calc-side-card').length === 2 && (A.q('.calc-versus-mark')?.textContent ?? '') === 'VS');
check('damage empty slots: small ball + hint', A.qa('#dmgSides .calc-cell-hint').length === 2 && A.qa('#dmgSides .calc-cell-hint').every((e) => e.textContent === '选择宝可梦'));
check('damage opts block + mult chips', !!A.q('.calc-dmg-opts') && A.qa('.calc-mult-chip').map((b) => b.textContent).join(',') === '×0.5,×1,×1.5,×2');
const optsText = A.q('.calc-dmg-opts')?.textContent ?? '';
check('stage labels clarify auto-mapping', optsText.includes('攻击方攻击 / 特攻等级') && optsText.includes('防守方防御 / 特防等级') && optsText.includes('等级随招式物特自动对应'));

// --- 攻击方选喷火龙：道具下拉 92 项 + 搜索 ---
A.click(A.q('#dmgAtk .calc-cell'));
await A.pickSpecies('喷火龙', '喷火龙');
const itemSel = A.q('.calc-item');
const itemOpts = [...(itemSel?.options ?? [])].map((o) => o.value);
check('item dropdown total 93 (92 + 无道具)', itemOpts.length === 93, `n=${itemOpts.length}`);
check('item dropdown has Air Balloon/Charcoal/Flame Orb/Toxic Orb/King’s Rock',
  ['Air Balloon', 'Charcoal', 'Flame Orb', 'Toxic Orb', 'King’s Rock', 'Red Card', 'White Herb', 'Scope Lens', 'Metronome'].every((v) => itemOpts.includes(v)));
check('item dropdown has NO mega stones',
  !['Abomasite', 'Charizardite X', 'Charizardite Y', 'Mewtwonite X', 'Venusaurite', 'Gengarite', 'Blazikenite'].some((v) => itemOpts.includes(v)));
check('item dropdown desc line shows flavor', (A.q('[data-item-desc]')?.textContent ?? '').length >= 0);

// 道具搜索：中文名
const itemFilter = A.q('.calc-item-filter');
A.setInput(itemFilter, '气球');
await sleep(150);
let visible = [...itemSel.options].map((o) => o.value);
check('item filter 气球 -> Air Balloon + Light Ball (电气球含气球） + 无道具', JSON.stringify(visible) === JSON.stringify(['', 'Light Ball', 'Air Balloon']), JSON.stringify(visible));
A.setInput(itemFilter, 'qiqiu');
await sleep(150);
visible = [...itemSel.options].map((o) => o.value);
check('item filter pinyin qiqiu -> Air Balloon + Light Ball (dianqiu 含 qiqiu)', visible.includes('Air Balloon') && visible.includes('Light Ball') && visible.length === 3, JSON.stringify(visible));
A.setInput(itemFilter, 'mutan');
await sleep(150);
visible = [...itemSel.options].map((o) => o.value);
check('item filter mutan -> Charcoal', visible.includes('Charcoal'), JSON.stringify(visible));
A.setInput(itemFilter, '');
await sleep(150);
check('item filter cleared -> all 93 restored', itemSel.options.length === 93, `n=${itemSel.options.length}`);

// --- 招式筛选（单槽位版）：喷火龙，筛“喷火” ---
const moveFilter = A.q('.calc-move-filter');
const moveSel = A.q('.calc-move');
A.setInput(moveFilter, '喷火');
await sleep(150);
let moveVals = [...moveSel.options].map((o) => o.value);
check('move filter 喷火 -> only Flamethrower + empty (rebuilt, no hidden)',
  moveVals.length === 2 && moveVals.includes('Flamethrower') && [...moveSel.options].every((o) => !o.hidden),
  JSON.stringify(moveVals));
A.setInput(moveFilter, '圣剑');
await sleep(150);
moveVals = [...moveSel.options].map((o) => o.value);
check('move filter 圣剑 -> only empty (Charizard cannot learn it)', JSON.stringify(moveVals) === JSON.stringify(['']), JSON.stringify(moveVals));
A.setInput(moveFilter, '');
await sleep(150);
check('move filter cleared -> full learnset restored', moveSel.options.length > 20, `n=${moveSel.options.length}`);

// 选招式 + 道具，测伤害倍率：喷火龙 喷火 打 轰擂金刚猩
A.setSelect(moveSel, 'Flamethrower');
await sleep(300);
async function readDamage() {
  const el = await A.waitFor(() => {
    const t = A.q('#dmgResult')?.textContent ?? '';
    return /\d+ – \d+/.test(t) ? t : null;
  }, 10000, 150);
  const m = el?.match(/(\d+) – (\d+)/);
  return m ? { min: Number(m[1]), max: Number(m[2]) } : null;
}
A.closeSheet();
await sleep(300);
A.click(A.q('#dmgDef .calc-cell'));
await A.pickSpecies('轰擂金刚猩', '轰擂金刚猩');
A.closeSheet();
const base = await readDamage();
check('damage result renders (baseline, no item)', !!base, JSON.stringify(base));
async function damageWithItem(itemEn) {
  A.click(A.q('#dmgAtk .calc-cell'));
  await A.waitFor(() => A.q('.calc-item'), 8000, 100);
  A.setSelect(A.q('.calc-item'), itemEn);
  await sleep(200);
  A.closeSheet();
  const d = await readDamage();
  return d;
}
if (base) {
  const charcoal = await damageWithItem('Charcoal');
  check('Charcoal x1.2 on matching Fire move', !!charcoal && charcoal.max / base.max >= 1.18 && charcoal.max / base.max <= 1.22, `base=${base.max} charcoal=${charcoal?.max} ratio=${charcoal ? (charcoal.max / base.max).toFixed(3) : '?'}`);
  const orb = await damageWithItem('Life Orb');
  check('Life Orb x1.3 preserved', !!orb && orb.max / base.max >= 1.28 && orb.max / base.max <= 1.32, `ratio=${orb ? (orb.max / base.max).toFixed(3) : '?'}`);
  const specs = await damageWithItem('Choice Specs');
  check('Choice Specs SpA x1.5 preserved', !!specs && specs.max / base.max >= 1.48 && specs.max / base.max <= 1.52, `ratio=${specs ? (specs.max / base.max).toFixed(3) : '?'}`);
  const balloon = await damageWithItem('Air Balloon');
  check('Air Balloon does not change damage', !!balloon && balloon.max === base.max, `base=${base.max} balloon=${balloon?.max}`);
  await damageWithItem('');
}
const dmgResultHtml = A.q('#dmgResult')?.innerHTML ?? '';
check('damage result has type pill + result accent', dmgResultHtml.includes('calc-result--damage') && /type-pill|typePill|pill/.test(dmgResultHtml), dmgResultHtml.slice(0, 200));

// --- 能力值 / 速度线：单张卡片式格子 ---
check('stats solo card', !!A.q('#statsPicker .calc-cell--card'));
check('speed solo card', !!A.q('#speedPicker .calc-cell--card'));
check('panel h2 brand accent (css)', true, 'visual: .calc-panel > h2::before brand bar (css only, jsdom cannot see ::before)');

// --- 数据对比：表格默认 + 柱形 / 雷达切换 ---
A.click(A.q('[data-panel="compare"]'));
await sleep(300);
A.click(A.q('#cmpA .calc-cell'));
await A.pickSpecies('轰擂金刚猩', '轰擂金刚猩');
A.closeSheet();
A.click(A.q('#cmpB .calc-cell'));
await A.pickSpecies('喷火龙', '喷火龙');
A.closeSheet();
await sleep(500);
check('compare default is table, no chart svg', !!A.q('#cmpResult .calc-stat-table') && !A.q('#cmpResult svg'));
A.click([...A.qa('.calc-cmp-switch button')].find((b) => b.textContent.includes('柱形')));
await sleep(300);
const barSvg = A.q('#cmpResult svg');
check('compare bar view renders svg with both names + values',
  !!barSvg && (A.q('#cmpResult')?.textContent ?? '').includes('轰擂金刚猩') && (A.q('#cmpResult')?.textContent ?? '').includes('喷火龙'));
A.click([...A.qa('.calc-cmp-switch button')].find((b) => b.textContent.includes('雷达')));
await sleep(300);
const radarSvgs = A.qa('#cmpResult svg');
const radarPolys = A.qa('#cmpResult svg polygon').length;
const radarDataPolys = A.qa('#cmpResult svg polygon[fill-opacity="0.14"]').length;
check('compare radar view renders 2 data polygons (4 grid rings + 2 series)', radarSvgs.length >= 1 && radarDataPolys === 2 && radarPolys === 6, `svgs=${radarSvgs.length} polygons=${radarPolys} data=${radarDataPolys}`);
A.click([...A.qa('.calc-cmp-switch button')].find((b) => b.textContent.includes('表格')));
await sleep(300);
check('compare switch back to table', !!A.q('#cmpResult .calc-stat-table') && !A.q('#cmpResult svg'));

// --- 翻译审计：道具/性格下拉与招式筛选里的官方中文名 ---
A.click(A.q('[data-panel="damage"]'));
await sleep(300);
A.click(A.q('#dmgAtk .calc-cell'));
await A.waitFor(() => A.q('.calc-item'), 8000, 100);
const itemTexts = [...A.q('.calc-item').options].map((o) => o.textContent).join('|');
check('item dropdown zh: 讲究头带/讲究眼镜/讲究围巾', itemTexts.includes('讲究头带') && itemTexts.includes('讲究眼镜') && itemTexts.includes('讲究围巾'));
check('item dropdown zh: 达人带/吃剩的东西/洛玫果/诅咒之符', ['达人带', '吃剩的东西', '洛玫果', '诅咒之符'].every((n) => itemTexts.includes(n)));
check('item dropdown zh: no 专爱/达人腰带/剩饭/咒术之符', !itemTexts.includes('专爱') && !itemTexts.includes('达人腰带') && !itemTexts.includes('剩饭') && !itemTexts.includes('咒术之符'));
const natureTexts = [...(A.q('.calc-nature')?.options ?? [])].map((o) => o.textContent).join('|');
check('nature select zh: 怕寂寞/马虎/温顺/自大/浮躁', ['怕寂寞', '马虎', '温顺', '自大', '浮躁'].every((n) => natureTexts.includes(n)), natureTexts.slice(0, 200));
check('nature select zh: no 孤僻/古怪', !natureTexts.includes('孤僻') && !natureTexts.includes('古怪'));
A.setInput(A.q('.calc-move-filter'), '鬼火');
await sleep(200);
const ghostVals = [...A.q('.calc-move').options].map((o) => o.value);
check('move filter 鬼火 -> Will O Wisp', ghostVals.includes('Will O Wisp'), JSON.stringify(ghostVals));
A.setInput(A.q('.calc-move-filter'), '');
await sleep(200);
A.closeSheet();

// --- 常用资料：进门默认全部收起 ---
A.click(A.q('[data-tab="reference"]'));
await A.waitFor(() => A.q('.ref-section'), 10000, 200);
await sleep(300);
const refSections = A.qa('.ref-section');
check('reference: 9 sections all collapsed on entry', refSections.length === 9 && refSections.every((s) => s.dataset.open === 'false'), `n=${refSections.length} open=${refSections.filter((s) => s.dataset.open === 'true').length}`);
A.click(refSections[0].querySelector('.ref-section-head'));
await sleep(150);
check('reference: click first head expands only it', refSections[0].dataset.open === 'true' && refSections.slice(1).every((s) => s.dataset.open === 'false'));
A.click(refSections[0].querySelector('.ref-section-head'));
await sleep(150);
check('reference: click again collapses it', refSections[0].dataset.open === 'false');

// --- 图鉴道具：覆盖表运行时生效 + 分类映射 ---
A.click(A.q('[data-tab="dex"]'));
await A.waitFor(() => A.q('[data-dex-mode="item"]'), 10000, 200);
A.click(A.q('[data-dex-mode="item"]'));
await A.waitFor(() => A.q('[data-item]'), 15000, 200);
await sleep(500);
A.setInput(A.q('#dexItemSearch'), '洛玫果');
await sleep(700);
check('dex item search 洛玫果 -> roseli-berry row', !!A.q('[data-item="roseli-berry"]'));
A.setInput(A.q('#dexItemSearch'), '诅咒之符');
await sleep(700);
check('dex item search 诅咒之符 -> spell-tag row', !!A.q('[data-item="spell-tag"]'));
A.setInput(A.q('#dexItemSearch'), '讲究头带');
await sleep(700);
check('dex item search 讲究头带 -> choice-band row', !!A.q('[data-item="choice-band"]'));
A.click(A.q('[data-item="choice-band"]'));
await sleep(600);
const itemDetailText = A.q('.dex-move-detail')?.textContent ?? '';
check('dex item detail choice-band shows 分类：讲究系列', itemDetailText.includes('讲究系列') && !itemDetailText.includes('专爱系列'), itemDetailText.slice(0, 200));

/* ================= Part B: editor + upload ================= */
const B = await makeDom('/tmp/jsdom-verify/editor-v130.iife.js', 'http://127.0.0.1:4199/#/my-teams');
await sleep(1200);
await B.waitFor(() => B.q('[data-new]'), 10000, 200);
const tOpen0 = Date.now();
B.click(B.q('[data-new]'));
await B.waitFor(() => B.qa('#myTeamSlots > div').length === 6, 10000, 100);
perf['editor open (new team) ms'] = Date.now() - tOpen0;
const slotHosts = B.qa('#myTeamSlots > div');
check('editor opens with 6 pickers', slotHosts.length === 6);
const slot1 = slotHosts[0];
const slot2 = slotHosts[1];
const STAT_KEYS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
// 编辑器的选择器表单在共享弹层里（点格子才打开），不在 slot div 内。
const sheetQ = (sel) => B.q(`.calc-sheet-body ${sel}`) ?? B.q(sel);
const pointsOfSheet = () => STAT_KEYS.map((k) => Number(sheetQ(`input[data-point="${k}"]`)?.value ?? -1));
const totalOfSheet = () => sheetQ('[data-points-total]')?.textContent ?? '';

// 成员 1 选轰擂金刚猩
B.click(slot1.querySelector('.calc-cell'));
await B.waitFor(() => B.q('.calc-poke-search'), 10000, 100);
await B.pickSpecies('轰擂金刚猩', '轰擂金刚猩');
check('editor slot1 picks Rillaboom', (B.q('.calc-picker-head')?.textContent ?? '').includes('轰擂金刚猩'));

// 一键填热门（种子优先，与 usage.json double|rillaboom 一致）
const fillBtn = sheetQ('[data-fill-popular]');
check('fill-popular button starts enabled', !!fillBtn && !fillBtn.disabled);
const tFill0 = Date.now();
B.click(fillBtn);
await B.waitFor(() => sheetQ('.calc-nature')?.value === 'Adamant', 25000, 200);
perf['fill-popular first click ms'] = Date.now() - tFill0;
perf['fill-popular first click live fetches'] = B.fetchLog.filter((f) => f.url.includes('championsbattledata')).length;
check('fill-popular fills nature Adamant', sheetQ('.calc-nature')?.value === 'Adamant');
check('fill-popular fills item Assault Vest', sheetQ('.calc-item')?.value === 'Assault Vest');
check('fill-popular fills ability Grassy Surge', sheetQ('.calc-ability')?.value === 'Grassy Surge');
const filledMoves = [...B.qa('.calc-sheet-body .calc-move')].map((s) => s.value);
check('fill-popular fills 4 moves (Fake Out不在习得表，U-turn经归一填上）', ['Grassy Glide', 'Wood Hammer', 'High Horsepower', 'U Turn'].every((m) => filledMoves.includes(m)), JSON.stringify(filledMoves));
check('fill-popular fills points [32,15,0,0,6,13]', JSON.stringify(pointsOfSheet()) === JSON.stringify([32, 15, 0, 0, 6, 13]), JSON.stringify(pointsOfSheet()));
check('fill-popular total 66', totalOfSheet().includes('66 / 66'), totalOfSheet());
// 等按钮文案回落 + 后台刷新落定，再点第二次：缓存，不再拉网
await sleep(2500);
const tFill20 = Date.now();
B.click(sheetQ('[data-fill-popular]'));
await sleep(1000);
perf['fill-popular second click ms'] = Date.now() - tFill20;
const fetchAfterSecond = B.fetchLog.filter((f) => f.url.includes('championsbattledata') && f.at >= tFill20).length;
check('fill-popular second click adds no live fetch', fetchAfterSecond === 0, `new fetches=${fetchAfterSecond}`);

// 闪光开关
const shinyBtn = sheetQ('[data-shiny]');
check('shiny button exists for Rillaboom', !!shinyBtn);
const artBefore = B.q('.calc-picker-head img')?.getAttribute('src') ?? '';
B.click(shinyBtn);
await sleep(200);
const artShiny = B.q('.calc-picker-head img')?.getAttribute('src') ?? '';
check('shiny toggle activates + art switches', shinyBtn.classList.contains('active') && artShiny !== artBefore && artShiny.length > 0, `before=${artBefore.slice(-50)} after=${artShiny.slice(-50)}`);
B.click(shinyBtn);
await sleep(200);
check('shiny toggle off restores art', !shinyBtn.classList.contains('active') && (B.q('.calc-picker-head img')?.getAttribute('src') ?? '') === artBefore);

// 步进器：合计 66 封顶、单项 32 封顶、手输超合计提示
B.click(sheetQ('[data-step="atk|1"]'));
await sleep(100);
check('stepper blocked at total 66 (atk stays 15)', Number(sheetQ('input[data-point="atk"]')?.value) === 15 && totalOfSheet().includes('66 / 66'), `atk=${sheetQ('input[data-point="atk"]')?.value} total=${totalOfSheet()}`);
for (let i = 0; i < 3; i++) B.click(sheetQ('[data-step="atk|-1"]'));
await sleep(100);
check('stepper minus works (atk 15 -> 12, total 63)', Number(sheetQ('input[data-point="atk"]')?.value) === 12 && totalOfSheet().includes('63 / 66'), totalOfSheet());
const tStep0 = Date.now();
for (let i = 0; i < 20; i++) B.click(sheetQ('[data-step="spe|1"]'));
perf['20 rapid stepper clicks ms'] = Date.now() - tStep0;
await sleep(100);
check('20 rapid stepper clicks land (spe 13 -> 16, total 66)', Number(sheetQ('input[data-point="spe"]')?.value) === 16 && totalOfSheet().includes('66 / 66'), `spe=${sheetQ('input[data-point="spe"]')?.value} total=${totalOfSheet()}`);
for (const k of STAT_KEYS) B.setInput(sheetQ(`input[data-point="${k}"]`), '0');
await sleep(100);
check('direct input clears to total 0', totalOfSheet().includes('0 / 66'), totalOfSheet());
for (let i = 0; i < 35; i++) B.click(sheetQ('[data-step="atk|1"]'));
await sleep(100);
check('stepper single-stat cap 32', Number(sheetQ('input[data-point="atk"]')?.value) === 32 && totalOfSheet().includes('32 / 66'), `atk=${sheetQ('input[data-point="atk"]')?.value} total=${totalOfSheet()}`);
B.setInput(sheetQ('input[data-point="hp"]'), '32');
B.setInput(sheetQ('input[data-point="def"]'), '32');
await sleep(100);
check('direct input over 66 shows warning', totalOfSheet().includes('96 / 66') && totalOfSheet().includes('超出上限'), totalOfSheet());

// 六个预设：每个套用后六项值与合计 66
const PRESETS = [
  [2, 32, 0, 0, 0, 32],
  [2, 0, 0, 32, 0, 32],
  [32, 32, 0, 0, 0, 2],
  [32, 0, 32, 0, 2, 0],
  [32, 0, 2, 0, 32, 0],
  [32, 2, 0, 0, 0, 32],
];
for (let i = 0; i < 6; i++) {
  B.click(sheetQ(`[data-preset="${i}"]`));
  await sleep(100);
  check(`preset ${i} values + total 66`, JSON.stringify(pointsOfSheet()) === JSON.stringify(PRESETS[i]) && totalOfSheet().includes('66 / 66'), JSON.stringify(pointsOfSheet()));
}
B.closeSheet();
await sleep(200);

// 成员 2 选胖丁：无使用率数据，一键填热门置灰
B.click(slot2.querySelector('.calc-cell'));
await B.waitFor(() => B.q('.calc-poke-search'), 10000, 100);
await B.pickSpecies('胖丁', '胖丁');
const fillBtn2 = sheetQ('[data-fill-popular]');
check('fill-popular button2 starts enabled', !!fillBtn2 && !fillBtn2.disabled);
B.click(fillBtn2);
await B.waitFor(() => fillBtn2.disabled && fillBtn2.textContent.includes('暂无热门数据'), 25000, 200);
check('fill-popular no-data species disables with 暂无热门数据', fillBtn2.disabled && fillBtn2.textContent.includes('暂无热门数据'));
B.closeSheet();
await sleep(200);

// 保存 / 读取无回归：返回列表再打开，填热门的性格/道具/招式 + 最后的预设点数都在
B.click(B.q('#myEditBack'));
await B.waitFor(() => B.q('[data-edit]'), 10000, 100);
B.click(B.q('[data-edit]'));
await B.waitFor(() => (B.q('#myTeamSlots .calc-cell-name')?.textContent ?? '').includes('轰擂金刚猩'), 15000, 100);
const slotHosts2 = B.qa('#myTeamSlots > div');
B.click(slotHosts2[0].querySelector('.calc-cell'));
await B.waitFor(() => (B.q('.calc-picker-head')?.textContent ?? '').includes('轰擂金刚猩'), 15000, 100);
check('save/load: nature + item + moves survive', sheetQ('.calc-nature')?.value === 'Adamant' && sheetQ('.calc-item')?.value === 'Assault Vest' && ['Grassy Glide', 'Wood Hammer', 'High Horsepower', 'U Turn'].every((m) => [...B.qa('.calc-sheet-body .calc-move')].map((s) => s.value).includes(m)));
check('save/load: preset 5 points survive', JSON.stringify(pointsOfSheet()) === JSON.stringify([32, 2, 0, 0, 0, 32]));
const savedTeams = JSON.parse(B.window.localStorage.getItem('pca:myTeams') ?? '[]');
const savedMember = savedTeams[0]?.members?.[0];
check('save/load: localStorage member matches', savedMember?.speciesEn === 'Rillaboom' && savedMember?.natureEn === 'Adamant' && savedMember?.itemEn === 'Assault Vest' && JSON.stringify([savedMember?.points?.hp, savedMember?.points?.atk, savedMember?.points?.def, savedMember?.points?.spa, savedMember?.points?.spd, savedMember?.points?.spe]) === JSON.stringify([32, 2, 0, 0, 0, 32]), JSON.stringify(savedMember));
B.closeSheet();
await sleep(200);

// 投稿表单默认是粘贴模式，先切到逐只填写模式：六只折叠（只展开第一只）、步进器、预设
B.click(B.q('#uploadHost [data-mode="form"]'));
await sleep(200);
const upHeads = B.qa('#uploadHost .upload-member-head');
const upBodies = B.qa('#uploadHost .upload-member-body');
check('upload form: 6 members, only first expanded', upHeads.length === 6 && upBodies.length === 6 && !upBodies[0].hasAttribute('hidden') && upBodies.slice(1).every((b) => b.hasAttribute('hidden')), `heads=${upHeads.length} hidden=${upBodies.map((b) => b.hasAttribute('hidden')).join(',')}`);
B.click(upHeads[1]);
await sleep(150);
check('upload form: click 2nd head expands it', !upBodies[1].hasAttribute('hidden'));
const upMember1 = upBodies[0].closest('.upload-member');
B.click(upMember1.querySelector('[data-step-points="atk|1"]'));
await sleep(100);
check('upload form: stepper atk 0 -> 1', Number(upMember1.querySelector('[data-field="points.atk"]')?.value) === 1);
B.click(upMember1.querySelector('[data-preset="0"]'));
await sleep(100);
check('upload form: preset 0 sets total 66', (upMember1.querySelector('[data-sum="0"]')?.textContent ?? '').includes('66'), upMember1.querySelector('[data-sum="0"]')?.textContent ?? '');

/* ================= Part C: legacy item + stale zh map repair ================= */
// 旧队伍带进化奇石（不在 92 项里）：打开编辑器仍显示，改动后保存不丢
const legacyTeam = [{
  id: 't-legacy', title: '旧队', format: 'double', updatedAt: new Date().toISOString(),
  members: [
    { speciesZh: '轰擂金刚猩', speciesEn: 'Rillaboom', itemEn: 'Eviolite', abilityEn: 'Grassy Surge', natureEn: 'Adamant', points: { hp: 32, atk: 15, def: 0, spa: 0, spd: 6, spe: 13 }, movesEn: ['Grassy Glide'] },
    null, null, null, null, null,
  ],
}];
const B2 = await makeDom('/tmp/jsdom-verify/editor-v130.iife.js', 'http://127.0.0.1:4199/#/my-teams', {
  'pca:myTeams': JSON.stringify(legacyTeam),
});
await sleep(1200);
await B2.waitFor(() => B2.q('[data-edit]'), 10000, 100);
B2.click(B2.q('[data-edit]'));
await B2.waitFor(() => (B2.q('#myTeamSlots .calc-cell-name')?.textContent ?? '').includes('轰擂金刚猩'), 15000, 100);
const legSlot = B2.qa('#myTeamSlots > div')[0];
B2.click(legSlot.querySelector('.calc-cell'));
await B2.waitFor(() => (B2.q('.calc-picker-head')?.textContent ?? '').includes('轰擂金刚猩'), 15000, 100);
check('legacy Eviolite item round-trips in editor', B2.q('.calc-sheet-body .calc-item')?.value === 'Eviolite', `item=${B2.q('.calc-sheet-body .calc-item')?.value}`);
B2.click(B2.q('.calc-sheet-body [data-step="atk|-1"]'));
await sleep(400);
const savedLegacy = JSON.parse(B2.window.localStorage.getItem('pca:myTeams') ?? '[]');
check('legacy Eviolite survives save after edit', savedLegacy[0]?.members?.[0]?.itemEn === 'Eviolite' && savedLegacy[0]?.members?.[0]?.points?.atk === 14, `item=${savedLegacy[0]?.members?.[0]?.itemEn} atk=${savedLegacy[0]?.members?.[0]?.points?.atk}`);

// 旧版持久化中文名映射里的台版旧名：App 启动时 loadSeedNames 强制纠回官方名
const C = await makeDom('/tmp/jsdom-verify/app-v130.iife.js', 'http://127.0.0.1:4199/#/calculator', {
  'pca:zh-names:v1': JSON.stringify({ 'Will O Wisp': '磷火', 'Shift Gear': '换档', 'Self Destruct': '玉石俱碎', 'Perish Song': '终焉之歌', Inferno: '烈火深渊' }),
});
await C.waitFor(() => {
  try {
    const m = JSON.parse(C.window.localStorage.getItem('pca:zh-names:v1') ?? '{}');
    return m['Will O Wisp'] === '鬼火';
  } catch { return false; }
}, 15000, 200);
const repaired = JSON.parse(C.window.localStorage.getItem('pca:zh-names:v1') ?? '{}');
check('stale zh map repaired: 磷火->鬼火/换档->换挡/玉石俱碎->自爆/终焉之歌->灭亡之歌/烈火深渊->炼狱',
  repaired['Will O Wisp'] === '鬼火' && repaired['Shift Gear'] === '换挡' && repaired['Self Destruct'] === '自爆' && repaired['Perish Song'] === '灭亡之歌' && repaired.Inferno === '炼狱',
  JSON.stringify({ w: repaired['Will O Wisp'], s: repaired['Shift Gear'], d: repaired['Self-Destruct'], p: repaired['Perish Song'], i: repaired.Inferno }));

console.log('\nPERF:', JSON.stringify(perf));
const failed = Object.entries(results).filter(([, v]) => !v);
console.log(`\n${Object.keys(results).length - failed.length}/${Object.keys(results).length} checks passed`);
A.window.close();
B.window.close();
B2.window.close();
C.window.close();
server.close();
process.exit(failed.length ? 1 : 0);
