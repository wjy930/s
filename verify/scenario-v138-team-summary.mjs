// jsdom verification for the v1.3.9 two-name card titles (dev tool, not shipped).
// 主列表 / 赛事卡片标题从 v1.3.8 的配队总结“{类型}队 · 围绕{核心名}”改成
// 只写两只宝可梦“{发动机} + {受益打手}队”（空间 > 天气 > 顺风，v1.3.9 扩宽到
// 场地 / 屏障+强化 / 天气招式受益；定不出核心用前两只队员兜底，不再回落六只名）；
// 六只名仍在队员行里。总结词仍进搜索词库，搜“雨天”能命中雨天队。
// Harness adapted from verify/scenario-v138-tm-label.mjs (esbuild bundle of
// src/main.ts into JSDOM; local server serves seed JSON; do NOT use the 8931
// vite + drive setup — another drive is running there).
// Expected titles computed from the local seed (src/data/seed/teams.json) with
// the same rules, NOT hand-guessed (see /tmp/scan2.mjs run on 2026-12-11):
//   雨天：metapulse-archaludon-... 大嘴鸥降雨 + 幽尾玄鱼悠游自如
//   空间：metapulse-camerupt-... 奇麒麟戏法空间 + 悠闲/冷静/慎重队员
//   顺风：metapulse-heatran-... 暴飞龙顺风
//   沙暴：pokefeed-arenas 班基拉斯扬沙 + 龙头地鼠拨沙
//   回落：metapulse-basculegion-floette-eternal-... 无天气/空间/顺风证据
//     → v1.3.9 前两只兜底：轰擂金刚猩 + 幽尾玄鱼队
// Usage: node verify/scenario-v138-team-summary.mjs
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
  outfile: '/tmp/jsdom-verify/app-v138-summary.iife.js',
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
await new Promise((r) => server.listen(4211, '127.0.0.1', r));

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
  url: 'http://127.0.0.1:4211/#/teams',
  resources: 'usable',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  virtualConsole: vc,
});
const { window } = dom;
const nodeFetch = fetch;
window.fetch = (input, ...rest) => {
  const u = typeof input === 'string' && input.startsWith('/') ? `http://127.0.0.1:4211${input}` : input;
  const init = rest[0] && typeof rest[0] === 'object' ? { ...rest[0], signal: undefined } : rest[0];
  return nodeFetch(u, init);
};
window.eval(await readFile('/tmp/jsdom-verify/app-v138-summary.iife.js', 'utf8'));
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
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const cardTitle = (teamId) => {
  const h3 = q(`[data-team-id="${teamId}"] h3`);
  if (!h3) return null;
  return h3.textContent.replace(/[★☆]/g, '').trim();
};
const cardMemberNames = (teamId) => {
  const card = q(`[data-team-id="${teamId}"]`);
  if (!card) return [];
  return [...card.querySelectorAll('.member-name')].map((el) => el.textContent.trim());
};

await waitFor(() => qa('.team-card').length > 0, 60000, 200);
check('主列表卡片已加载', qa('.team-card').length > 0, `${qa('.team-card').length} cards`);

// 沙暴队在主列表 M-D 第 34 支（0-based 33），点两次“显示更多”到 90 支。
for (let i = 0; i < 3; i++) {
  const more = q('[data-show-more]');
  if (!more) break;
  click(more);
  await sleep(300);
}

const EXPECTED = [
  // 2026-12-11 v1.3.9：总结标题改成只写两只宝可梦名（item 1），期望值同步改。
  ['metapulse-archaludon-basculegion-f-golisopod-pelipper-raichu-sneasler', '大嘴鸥 + 幽尾玄鱼队'],
  ['metapulse-camerupt-farigiraf-incineroar-primarina-raichu-rillaboom', '奇麒麟 + 炽焰咆哮虎队'],
  ['metapulse-heatran-primarina-raichu-rillaboom-salamence-sneasler', '超级暴飞龙 + 超级雷丘队'],
  ['pokefeed-arenas', '超级班基拉斯 + 龙头地鼠队'],
  ['metapulse-basculegion-floette-eternal-incineroar-raichu-regirock-rillaboom', '轰擂金刚猩 + 幽尾玄鱼队'],
];
for (const [id, title] of EXPECTED) {
  check(`标题精确匹配 ${title}`, cardTitle(id) === title, `got=${JSON.stringify(cardTitle(id))}`);
}

// 全部已加载主列表卡片标题非空；总结卡的六只名仍在队员行里。
const allTitles = qa('.team-card h3').map((h) => h.textContent.replace(/[★☆]/g, '').trim());
check('全部主列表卡片标题非空', allTitles.length > 0 && allTitles.every((t) => t.length > 0), `${allTitles.length} titles`);
const rainMembers = cardMemberNames('metapulse-archaludon-basculegion-f-golisopod-pelipper-raichu-sneasler');
check('雨天队队员行仍有六只名（含大嘴鸥、幽尾玄鱼）', rainMembers.length === 6 && rainMembers.includes('大嘴鸥') && rainMembers.includes('幽尾玄鱼'), rainMembers.join('、'));

// 搜索：搜“雨天”命中雨天队；搜队员名仍命中原队。
const typeSearch = async (text) => {
  const input = q('.teams-search');
  input.value = text;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  await sleep(600); // 200ms 防抖 + 重绘
};
await typeSearch('雨天');
check('搜“雨天”命中雨天队', !!q('[data-team-id="metapulse-archaludon-basculegion-f-golisopod-pelipper-raichu-sneasler"]'), `${qa('.team-card').length} cards`);
check('搜“雨天”命中不止一支雨天队', qa('.team-card').length > 1, `${qa('.team-card').length} cards`);
await typeSearch('雷吉洛克');
check('搜队员名“雷吉洛克”仍命中兜底队', !!q('[data-team-id="metapulse-basculegion-floette-eternal-incineroar-raichu-regirock-rillaboom"]'), `${qa('.team-card').length} cards`);
await typeSearch('');
await waitFor(() => qa('.team-card').length > 0, 15000, 200);

// 赛事入口：同一 teamCardHtml，标题同样走总结、选手+赛事行保留。
const tourneyBtn = q('[data-view="tournament"]');
check('赛事入口切换按钮存在', !!tourneyBtn);
if (tourneyBtn) {
  click(tourneyBtn);
  await waitFor(() => qa('.team-card').length > 0, 15000, 200);
  const tTitles = qa('.team-card h3').map((h) => h.textContent.replace(/[★☆]/g, '').trim());
  check('赛事卡片标题全部非空', tTitles.length > 0 && tTitles.every((t) => t.length > 0), `${tTitles.length} titles, e.g. ${tTitles[0] ?? ''}`);
  check('赛事卡片选手+赛事行仍在', qa('[data-tourney-line]').length > 0, `${qa('[data-tourney-line]').length} lines`);
}

console.log(`\n${passed} passed, ${failed} failed`);
server.close();
process.exit(failed ? 1 : 0);
