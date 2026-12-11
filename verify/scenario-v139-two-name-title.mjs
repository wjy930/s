// jsdom verification for the v1.3.9 two-name card titles (dev tool, not shipped).
// 卡片标题从 v1.3.8 的“{类型}队 · 围绕{核心名}”改成“{发动机} + {受益打手}队”
// （空间 > 天气 > 顺风 > 天气招式受益 > 场地 > 屏障+强化；受益打手排除发动机本身；
// 定不出核心用前两只队员兜底，六只名标题不再出现；
// 来源标题本身已是干净中文两只名时原样保留；超级进化沿用 memberTitle 的“超级”前缀）。
// Harness adapted from verify/scenario-v138-team-summary.mjs (esbuild bundle of
// src/main.ts into JSDOM; local server serves seed JSON).
// Expected titles computed from the local seed (src/data/seed/teams.json) with
// the same rules, NOT hand-guessed (see /tmp/scan-v139.mjs + /tmp/scan3-v139.mjs):
//   空间：metapulse-camerupt-... 奇麒麟戏法空间 + 炽焰咆哮虎慎重
//   雨天：metapulse-archaludon-... 大嘴鸥降雨 + 幽尾玄鱼悠游自如
//   沙暴：pokefeed-arenas 超级班基拉斯扬沙 + 龙头地鼠拨沙（超级前缀）
//   顺风：pokefeed-the-new-big-6 风妖精顺风 + 拉帝欧斯胆小
//   雪天：pokefeed-ice-ice-baby 九尾降雪 + 冻原熊拨雪（唯一雪天队，M-C）
//   扩宽（v1.3.9 修复 #17）：场地 / 屏障+强化 / 天气（招式受益），如
//     #17 metapulse-froslass-... 雪妖女极光幕 + 拉帝亚斯冥想
//   兜底：metapulse-basculegion-floette-eternal-... 无体系证据 → 前两只队员
//     轰擂金刚猩 + 幽尾玄鱼队；六只名标题不再出现（全量 1089 支皆两只名）
//   赛事：pikalytics-london-corviknights-...-cptauroog 大嘴鸥 + 幽尾玄鱼
// 本地种子里没有干净中文两只名来源标题（如“千针鱼 + 肯泰罗队”，
// 只在新远端种子里出现），这类边界用第二 bundle 直接调 teamSummaryTitle
// 做单元检查（见文末 UNIT 部分），不用假数据污染种子。
// Usage: node verify/scenario-v139-two-name-title.mjs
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
  outfile: '/tmp/jsdom-verify/app-v139-two-name.iife.js',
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
await new Promise((r) => server.listen(4212, '127.0.0.1', r));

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
  url: 'http://127.0.0.1:4212/#/teams',
  resources: 'usable',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  virtualConsole: vc,
});
const { window } = dom;
const nodeFetch = fetch;
window.fetch = (input, ...rest) => {
  const u = typeof input === 'string' && input.startsWith('/') ? `http://127.0.0.1:4212${input}` : input;
  const init = rest[0] && typeof rest[0] === 'object' ? { ...rest[0], signal: undefined } : rest[0];
  return nodeFetch(u, init);
};
window.eval(await readFile('/tmp/jsdom-verify/app-v139-two-name.iife.js', 'utf8'));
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
const typeSearch = async (text) => {
  const input = q('.teams-search');
  input.value = text;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  await sleep(600); // 200ms 防抖 + 重绘
};
// 搜完点“显示更多”直到目标卡片出现（或没按钮了）。
const revealCard = async (teamId, maxClicks = 5) => {
  for (let i = 0; i < maxClicks; i++) {
    if (q(`[data-team-id="${teamId}"]`)) return true;
    const more = q('[data-show-more]');
    if (!more) return false;
    click(more);
    await sleep(300);
  }
  return !!q(`[data-team-id="${teamId}"]`);
};

await waitFor(() => qa('.team-card').length > 0, 60000, 200);
check('主列表卡片已加载', qa('.team-card').length > 0, `${qa('.team-card').length} cards`);

// v1.3.8 同款：点三次“显示更多”到 90 支，覆盖雨天/空间/沙暴/回落四支。
for (let i = 0; i < 3; i++) {
  const more = q('[data-show-more]');
  if (!more) break;
  click(more);
  await sleep(300);
}

const EXPECTED = [
  ['metapulse-camerupt-farigiraf-incineroar-primarina-raichu-rillaboom', '奇麒麟 + 炽焰咆哮虎队'],
  ['metapulse-archaludon-basculegion-f-golisopod-pelipper-raichu-sneasler', '大嘴鸥 + 幽尾玄鱼队'],
  ['pokefeed-arenas', '超级班基拉斯 + 龙头地鼠队'],
  ['metapulse-basculegion-floette-eternal-incineroar-raichu-regirock-rillaboom', '轰擂金刚猩 + 幽尾玄鱼队'],
  ['metapulse-froslass-heatran-latias-regieleki-rillaboom-sneasler', '超级雪妖女 + 超级拉帝亚斯队'],
];
for (const [id, title] of EXPECTED) {
  check(`标题精确匹配 ${title}`, cardTitle(id) === title, `got=${JSON.stringify(cardTitle(id))}`);
}

// 全部已加载主列表卡片标题非空；旧格式“围绕”必须消失；总结卡的六只名仍在队员行里。
const allTitles = qa('.team-card h3').map((h) => h.textContent.replace(/[★☆]/g, '').trim());
check('全部主列表卡片标题非空', allTitles.length > 0 && allTitles.every((t) => t.length > 0), `${allTitles.length} titles`);
check('旧格式“围绕”已消失', allTitles.every((t) => !t.includes('围绕')), `${allTitles.filter((t) => t.includes('围绕')).length} left`);
check('全部主列表卡片标题都是两只名（六只名回落为 0）', allTitles.length > 0 && allTitles.every((t) => / \+ .*队$/.test(t)), `${allTitles.filter((t) => / \+ .*队$/.test(t)).length}/${allTitles.length}`);
check('六只名标题已消失', allTitles.every((t) => !t.includes('、')), `${allTitles.filter((t) => t.includes('、')).length} left`);
const rainMembers = cardMemberNames('metapulse-archaludon-basculegion-f-golisopod-pelipper-raichu-sneasler');
check('雨天队队员行仍有六只名（含大嘴鸥、幽尾玄鱼）', rainMembers.length === 6 && rainMembers.includes('大嘴鸥') && rainMembers.includes('幽尾玄鱼'), rainMembers.join('、'));

// 搜索：搜“雨天”仍命中雨天队（teamSummary 仍在搜索词库里）；搜队员名仍命中原队。
await typeSearch('雨天');
check('搜“雨天”命中雨天队', !!q('[data-team-id="metapulse-archaludon-basculegion-f-golisopod-pelipper-raichu-sneasler"]'), `${qa('.team-card').length} cards`);
check('搜“雨天”命中不止一支雨天队', qa('.team-card').length > 1, `${qa('.team-card').length} cards`);
await typeSearch('雷吉洛克');
check('搜队员名“雷吉洛克”仍命中兜底队', !!q('[data-team-id="metapulse-basculegion-floette-eternal-incineroar-raichu-regirock-rillaboom"]'), `${qa('.team-card').length} cards`);

// 顺风队：搜受益打手“拉帝欧斯”，翻页找到 pokefeed-the-new-big-6。
await typeSearch('拉帝欧斯');
check('顺风队翻页后出现', await revealCard('pokefeed-the-new-big-6'), `title=${JSON.stringify(cardTitle('pokefeed-the-new-big-6'))}`);
check('顺风标题精确匹配 风妖精 + 拉帝欧斯队', cardTitle('pokefeed-the-new-big-6') === '风妖精 + 拉帝欧斯队', `got=${JSON.stringify(cardTitle('pokefeed-the-new-big-6'))}`);
await typeSearch('');

// 雪天队是唯一雪天队、规则 M-C：切 M-C 芯片再搜“冻原熊”（全库仅 2 支队有冻原熊）。
const mcChip = q('[data-regulation="M-C"]');
check('M-C 规则芯片存在', !!mcChip);
if (mcChip) {
  click(mcChip);
  await waitFor(() => qa('.team-card').length > 0, 15000, 200);
  await typeSearch('冻原熊');
  check('雪天队出现', !!q('[data-team-id="pokefeed-ice-ice-baby"]'), `${qa('.team-card').length} cards`);
  check('雪天标题精确匹配 九尾 + 冻原熊队', cardTitle('pokefeed-ice-ice-baby') === '九尾 + 冻原熊队', `got=${JSON.stringify(cardTitle('pokefeed-ice-ice-baby'))}`);
  await typeSearch('');
  const latestChip = q('[data-regulation="latest"]');
  if (latestChip) {
    click(latestChip);
    await waitFor(() => qa('.team-card').length > 0, 15000, 200);
  }
}

// 赛事入口：同一 teamCardHtml，标题同样走两只名、选手+赛事行保留。
const tourneyBtn = q('[data-view="tournament"]');
check('赛事入口切换按钮存在', !!tourneyBtn);
if (tourneyBtn) {
  click(tourneyBtn);
  await waitFor(() => qa('.team-card').length > 0, 15000, 200);
  const tTitles = qa('.team-card h3').map((h) => h.textContent.replace(/[★☆]/g, '').trim());
  check('赛事卡片标题全部非空', tTitles.length > 0 && tTitles.every((t) => t.length > 0), `${tTitles.length} titles, e.g. ${tTitles[0] ?? ''}`);
  check('赛事卡片旧格式“围绕”已消失', tTitles.every((t) => !t.includes('围绕')), `${tTitles.filter((t) => t.includes('围绕')).length} left`);
  check('赛事卡片选手+赛事行仍在', qa('[data-tourney-line]').length > 0, `${qa('[data-tourney-line]').length} lines`);
  await typeSearch('幽尾玄鱼');
  check('赛事雨天队翻页后出现', await revealCard('pikalytics-london-corviknights-vgc-weekly-tour-25-reg-m-d-04b1c9-cptauroog'), `title=${JSON.stringify(cardTitle('pikalytics-london-corviknights-vgc-weekly-tour-25-reg-m-d-04b1c9-cptauroog'))}`);
  check('赛事雨天标题精确匹配 大嘴鸥 + 幽尾玄鱼队', cardTitle('pikalytics-london-corviknights-vgc-weekly-tour-25-reg-m-d-04b1c9-cptauroog') === '大嘴鸥 + 幽尾玄鱼队', `got=${JSON.stringify(cardTitle('pikalytics-london-corviknights-vgc-weekly-tour-25-reg-m-d-04b1c9-cptauroog'))}`);
  await typeSearch('');
}

/* --- UNIT: 本地种子覆盖不到的边界，直接调 teamSummaryTitle --- */
// 另打一个小 bundle，只导出 teamSummaryTitle，在干净 JSDOM 里跑合成队伍。
await esbuild.build({
  entryPoints: [`${ROOT}/src/tabs/teams.ts`],
  bundle: true,
  format: 'iife',
  globalName: '__v139unit',
  outfile: '/tmp/jsdom-verify/app-v139-unit.iife.js',
  loader: { '.css': 'empty' },
  plugins: [urlPlugin],
  logLevel: 'silent',
  footer: { js: 'globalThis.__v139unitExports = __v139unit;' },
});
const udom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
  url: 'http://127.0.0.1:4212/',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
});
udom.window.eval(await readFile('/tmp/jsdom-verify/app-v139-unit.iife.js', 'utf8'));
const unitTitle = udom.window.__v139unitExports?.teamSummaryTitle;
check('单元 bundle 导出 teamSummaryTitle', typeof unitTitle === 'function');
if (typeof unitTitle === 'function') {
  const M = (speciesZh, o = {}) => ({
    speciesZh,
    speciesEn: speciesZh,
    abilityZh: o.abilityZh,
    abilityEn: o.abilityEn,
    natureZh: o.natureZh,
    natureEn: o.natureEn,
    points: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
    movesZh: o.movesZh ?? [],
    movesEn: o.movesEn ?? [],
    ...(o.isMega ? { isMega: true } : {}),
  });
  const SIX = '奇麒麟、炽焰咆哮虎、西狮海壬、雷丘、轰擂金刚猩、喷火驼';
  const filler = (n) => M(n, { natureZh: '固执', natureEn: 'Adamant' });
  // 1. 干净中文两只名来源标题原样保留，即使队伍能配出对子。
  check(
    '单元：干净来源标题“千针鱼 + 肯泰罗队”不被新逻辑盖掉',
    unitTitle({
      title: '千针鱼 + 肯泰罗队', members: [
        M('奇麒麟', { natureZh: '悠闲', natureEn: 'Relaxed', movesZh: ['戏法空间'], movesEn: ['Trick Room'] }),
        M('炽焰咆哮虎', { natureZh: '慎重', natureEn: 'Sassy' }),
        filler('西狮海壬'), filler('雷丘'), filler('轰擂金刚猩'), filler('喷火驼'),
      ],
    }) === '千针鱼 + 肯泰罗队',
  );
  // 1b. 全角加号的干净两只名来源标题同样保留。
  check(
    '单元：全角加号“千针鱼＋肯泰罗队”原样保留',
    unitTitle({
      title: '千针鱼＋肯泰罗队', members: [
        M('奇麒麟', { natureZh: '悠闲', natureEn: 'Relaxed', movesZh: ['戏法空间'], movesEn: ['Trick Room'] }),
        M('炽焰咆哮虎', { natureZh: '慎重', natureEn: 'Sassy' }),
        filler('西狮海壬'), filler('雷丘'), filler('轰擂金刚猩'), filler('喷火驼'),
      ],
    }) === '千针鱼＋肯泰罗队',
  );
  // 2. 戏法空间手是唯一降速性格队员（核心一与核心二是同一只）→ 前两只兜底。
  check(
    '单元：空间手是唯一降速队员 → 前两只兜底',
    unitTitle({
      title: SIX, members: [
        M('奇麒麟', { natureZh: '悠闲', natureEn: 'Relaxed', movesZh: ['戏法空间'], movesEn: ['Trick Room'] }),
        M('炽焰咆哮虎', { natureZh: '胆小', natureEn: 'Timid' }),
        M('西狮海壬', { natureZh: '胆小', natureEn: 'Timid' }),
        M('雷丘', { natureZh: '胆小', natureEn: 'Timid' }),
        M('轰擂金刚猩', { natureZh: '胆小', natureEn: 'Timid' }),
        M('喷火驼', { natureZh: '胆小', natureEn: 'Timid' }),
      ],
    }) === '奇麒麟 + 炽焰咆哮虎队',
  );
  // 3. 开天气者自身就是唯一受益者（求雨的悠游自如手）→ 前两只兜底。
  check(
    '单元：开天气者是唯一受益者 → 前两只兜底',
    unitTitle({
      title: SIX, members: [
        M('幽尾玄鱼', { abilityZh: '悠游自如', abilityEn: 'Swift Swim', natureZh: '内敛', natureEn: 'Modest', movesZh: ['求雨'], movesEn: ['Rain Dance'] }),
        filler('炽焰咆哮虎'), filler('西狮海壬'), filler('雷丘'), filler('轰擂金刚猩'), filler('喷火驼'),
      ],
    }) === '幽尾玄鱼 + 炽焰咆哮虎队',
  );
  // 4. 顺风手是唯一加速性格队员 → 前两只兜底。
  check(
    '单元：顺风手是唯一加速性格队员 → 前两只兜底',
    unitTitle({
      title: SIX, members: [
        M('风妖精', { natureZh: '胆小', natureEn: 'Timid', movesZh: ['顺风'], movesEn: ['Tailwind'] }),
        filler('炽焰咆哮虎'), filler('西狮海壬'), filler('雷丘'), filler('轰擂金刚猩'), filler('喷火驼'),
      ],
    }) === '风妖精 + 炽焰咆哮虎队',
  );
  // 5. 英文垃圾标题 + 空间对子 → 两只名标题（超级前缀照 memberTitle 规则）。
  check(
    '单元：英文标题回落到两只名，超级前缀正常',
    unitTitle({
      title: 'Some Random Team xyz', members: [
        M('暴飞龙', { isMega: true, natureZh: '内敛', natureEn: 'Modest', movesZh: ['顺风'], movesEn: ['Tailwind'] }),
        M('雷丘', { isMega: true, natureZh: '胆小', natureEn: 'Timid' }),
        filler('炽焰咆哮虎'), filler('西狮海壬'), filler('轰擂金刚猩'), filler('喷火驼'),
      ],
    }) === '超级暴飞龙 + 超级雷丘队',
  );
  // 6. 正常空间对子（无来源标题干扰）→ 两只名。
  check(
    '单元：空间对子正常出两只名',
    unitTitle({
      title: 'Trick Room Team', members: [
        M('奇麒麟', { natureZh: '悠闲', natureEn: 'Relaxed', movesZh: ['戏法空间'], movesEn: ['Trick Room'] }),
        M('炽焰咆哮虎', { natureZh: '慎重', natureEn: 'Sassy' }),
        filler('西狮海壬'), filler('雷丘'), filler('轰擂金刚猩'), filler('喷火驼'),
      ],
    }) === '奇麒麟 + 炽焰咆哮虎队',
  );
  // 7. 屏障 + 强化手（#17 模型：超级雪妖女极光幕 + 超级拉帝亚斯冥想）。
  check(
    '单元：屏障+强化手出两只名（#17 模型）',
    unitTitle({
      title: '轰擂金刚猩、大狃拉、席多蓝恩、雪妖女、雷吉艾勒奇、拉帝亚斯', members: [
        M('轰擂金刚猩', { abilityZh: '青草制造者', abilityEn: 'Grassy Surge', natureZh: '固执', natureEn: 'Adamant', movesZh: ['击掌奇袭', '青草滑梯'], movesEn: ['Fake Out', 'Grassy Glide'] }),
        M('大狃拉', { natureZh: '固执', natureEn: 'Adamant', movesZh: ['近身战'], movesEn: ['Close Combat'] }),
        M('席多蓝恩', { natureZh: '内敛', natureEn: 'Modest', movesZh: ['热风'], movesEn: ['Heat Wave'] }),
        M('雪妖女', { isMega: true, natureZh: '胆小', natureEn: 'Timid', movesZh: ['极光幕'], movesEn: ['Aurora Veil'] }),
        M('雷吉艾勒奇', { natureZh: '固执', natureEn: 'Adamant', movesZh: ['十万伏特'], movesEn: ['Thunderbolt'] }),
        M('拉帝亚斯', { isMega: true, natureZh: '内敛', natureEn: 'Modest', movesZh: ['冥想'], movesEn: ['Calm Mind'] }),
      ],
    }) === '超级雪妖女 + 超级拉帝亚斯队',
  );
  // 8. 场地：青草场地轰擂金刚猩 + 能量球西狮海壬。
  check(
    '单元：场地对子正常出两只名',
    unitTitle({
      title: 'Grassy Terrain Team', members: [
        M('轰擂金刚猩', { abilityZh: '青草制造者', abilityEn: 'Grassy Surge', natureZh: '固执', natureEn: 'Adamant', movesZh: ['青草滑梯'], movesEn: ['Grassy Glide'] }),
        M('西狮海壬', { natureZh: '内敛', natureEn: 'Modest', movesZh: ['能量球'], movesEn: ['Energy Ball'] }),
        filler('炽焰咆哮虎'), filler('雷丘'), filler('喷火驼'), filler('奇麒麟'),
      ],
    }) === '轰擂金刚猩 + 西狮海壬队',
  );
  // 9. 全无体系证据 → 前两只队员兜底，绝不出现六只名。
  check(
    '单元：无体系证据 → 前两只兜底',
    unitTitle({
      title: SIX, members: [
        filler('奇麒麟'), filler('炽焰咆哮虎'), filler('西狮海壬'), filler('雷丘'), filler('喷火驼'), filler('席多蓝恩'),
      ],
    }) === '奇麒麟 + 炽焰咆哮虎队',
  );
}

console.log(`\n${passed} passed, ${failed} failed`);
server.close();
process.exit(failed ? 1 : 0);
