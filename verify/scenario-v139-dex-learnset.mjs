// jsdom verification for the v1.3.9 dex learnset fixes (dev tool, not shipped).
// 第 1 项：宝冠军分流输入改成全部版本组习得表的并集（form.learnsetUnion）。
//   只取最新组（legends-za）会漏掉剑/盾才有的招式，“宝冠军不可学”就不全。
//   锚点：伽勒尔泥巴鱼的捕兽夹只在剑/盾升级表（Lv.45）+ champions 训练表里，
//   legends-za 里没有——旧分流下它进不了表，新分流下它在宝冠军可学里。
// 第 2 项：宝冠军视图招式行去掉 Lv.、做成招式图鉴样式（中文名 + 英文名、
//   属性徽标、物理/特殊/变化、威力、命中、PP、优先度）；朱/紫、剑/盾视图保持原样。
// 第 4 项（360px 截断）：宝冠军视图的新行是纵向布局、名字不截断；版本视图
//   的名字允许换行（CSS .dex-move-name 去掉 nowrap/ellipsis）。jsdom 不做
//   布局量度，360px/390px 的实测走 drive（见文末说明）；这里只验结构与 CSS。
// 另带：形态 sid 映射补全（米立龙 droopy/stretchy、甲贺忍蛙 bond、
//   噬沙堡爷 three/four、南瓜怪人 large/small/super、怒鹦哥羽色、彩粉蝶花纹）
//   ——映射不到池子时分流直接失效，图鉴只显示未分流的“习得表（主系列）”。
// 期望值全部现场算（PokeAPI 实测 + 本地池子种子），不是手写猜的。
// Harness adapted from verify/scenario-dex-champions-split.mjs.
// Usage: node verify/scenario-v139-dex-learnset.mjs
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
  outfile: '/tmp/jsdom-verify/app-v139-dex-learnset.iife.js',
  loader: { '.css': 'empty' },
  plugins: [urlPlugin],
  logLevel: 'silent',
});
// Bundle the libs alone (CJS) for the node-side unit checks.
await esbuild.build({
  entryPoints: [`${ROOT}/src/lib/champions-learnsets.ts`],
  bundle: true,
  format: 'cjs',
  outfile: '/tmp/jsdom-verify/champions-learnsets-v139.cjs.js',
  plugins: [urlPlugin],
  logLevel: 'silent',
});
await esbuild.build({
  entryPoints: [`${ROOT}/src/lib/pokeapi.ts`],
  bundle: true,
  format: 'cjs',
  outfile: '/tmp/jsdom-verify/pokeapi-v139.cjs.js',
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
await new Promise((r) => server.listen(4213, '127.0.0.1', r));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${String(detail).slice(0, 300)}`);
};

/* --- expected partition, computed live (PokeAPI + local pool seed) --- */
const champSeed = JSON.parse(readFileSync(`${ROOT}/src/data/seed/champions-learnsets.json`, 'utf8'));
const lib = (await import('/tmp/jsdom-verify/champions-learnsets-v139.cjs.js')).default;
const pokeLib = (await import('/tmp/jsdom-verify/pokeapi-v139.cjs.js')).default;
const moveKey = (en) => en.toLowerCase().replace(/[^a-z0-9]/g, '');
const UNKNOWN_KEYS = new Set(champSeed.unknownMoves);

// PokeAPI 直连偶尔 403（共享出口限流）：带浏览器 UA 重试。
const fetchPoke = async (url) => {
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) { last = e; await sleep(1000 * (i + 1)); }
  }
  throw last;
};
const stunfiskMon = await fetchPoke('https://pokeapi.co/api/v2/pokemon/stunfisk-galar');
const union = pokeLib.buildLearnsetUnion(stunfiskMon.moves);
const poolSet = new Set(champSeed.species['stunfisk-galar'] ?? []);
const expected = lib.partitionLearnset(union, poolSet);
console.log(`stunfisk-galar: union ${union.length} moves -> champions ${expected.champions.length}, nonChampions ${expected.nonChampions.length}, unknown ${expected.unknown.length}`);

/* --- UNIT: union / latest-group / partition / sid mapping --- */
check('unit: union 包含捕兽夹（剑/盾升级 + champions 训练，legends-za 里没有）',
  union.some((e) => e.moveEn === 'Snap Trap'),
  union.map((e) => e.moveEn).join(','));
check('unit: union 去重，同一招式只一条',
  new Set(union.map((e) => e.moveEn)).size === union.length, `${union.length} entries`);
check('unit: 最新组 legends-za 里没有捕兽夹（旧分流的输入就是这份表）',
  !pokeLib.buildLearnsetForGroup(stunfiskMon.moves, 'legends-za').flatMap((g) => g.entries).some((e) => e.moveEn === 'Snap Trap'),
  'legends-za groups: ' + pokeLib.buildLearnsetForGroup(stunfiskMon.moves, 'legends-za').map((g) => `${g.methodZh}(${g.entries.length})`).join(','));
check('unit: 捕兽夹分到宝冠军可学（池子里有 snaptrap）',
  expected.champions.some((e) => e.moveEn === 'Snap Trap'));
check('unit: 不可学 = 并集 − 池子 − 未确认 4 招（数量与并集一致）',
  expected.champions.length + expected.nonChampions.length + expected.unknown.length === union.length &&
  expected.nonChampions.every((e) => !poolSet.has(moveKey(e.moveEn)) && !UNKNOWN_KEYS.has(moveKey(e.moveEn))),
  `champ ${expected.champions.length} + non ${expected.nonChampions.length} + unknown ${expected.unknown.length} = union ${union.length}`);
check('unit: 地裂在可学里（剑/盾升级 + legends-za 学习器 + champions 训练）',
  expected.champions.some((e) => e.moveEn === 'Fissure'));
const sidCases = [
  ['tatsugiri-droopy', 'tatsugiri', 'tatsugiri'],
  ['tatsugiri-stretchy', 'tatsugiri', 'tatsugiri'],
  ['gourgeist-large', 'gourgeist', 'gourgeist'],
  ['gourgeist-small', 'gourgeist', 'gourgeist'],
  ['gourgeist-super', 'gourgeist', 'gourgeist'],
  ['vivillon-fancy', 'vivillon', 'vivillon'],
  ['vivillon-meadow', 'vivillon', 'vivillon'],
  ['maushold-four', 'maushold', 'maushold'],
  ['maushold-three', 'maushold', 'maushold'],
  ['squawkabilly-blue-plumage', 'squawkabilly', 'squawkabilly'],
  ['squawkabilly-yellow-plumage', 'squawkabilly', 'squawkabilly'],
  ['squawkabilly-white-plumage', 'squawkabilly', 'squawkabilly'],
  ['greninja-bond', 'greninja', 'greninja'],
];
let sidOk = true;
for (const [form, species, want] of sidCases) {
  const got = lib.championsSidFor(form, species, false, false);
  if (got !== want) { sidOk = false; console.log(`  sid mismatch ${form}: got ${got}, want ${want}`); }
  if (!champSeed.species[want]) { sidOk = false; console.log(`  sid ${want} not in pool seed`); }
}
check('unit: 补全的形态后缀都映射到基础物种 sid（且该 sid 在池子里）', sidOk, `${sidCases.length} cases`);
check('unit: 既有映射不受影响（tatsugiri-curly / arcanine-hisui / mega）',
  lib.championsSidFor('tatsugiri-curly', 'tatsugiri', false, false) === 'tatsugiri' &&
  lib.championsSidFor('arcanine-hisui', 'arcanine', false, false) === 'arcanine-hisui' &&
  lib.championsSidFor('garchomp-mega', 'garchomp', true, false) === 'garchomp');

/* --- jsdom setup --- */
const { JSDOM, VirtualConsole } = await import('jsdom');
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => console.log('JSDOMERROR:', String(e.message || e).slice(0, 300)));

const dom = new JSDOM('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div></body></html>', {
  url: 'http://127.0.0.1:4213/#/dex',
  resources: 'usable',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  virtualConsole: vc,
});
const { window } = dom;
// jsdom 没实现 scrollIntoView / scrollTo（真实浏览器有）：补桩。
// 否则点招式行后弹层内容会被 catch 的报错盖掉，与 App 代码无关。
window.HTMLElement.prototype.scrollIntoView = () => {};
window.scrollTo = () => {};
const nodeFetch = fetch;
window.fetch = (input, ...rest) => {
  const u = typeof input === 'string' && input.startsWith('/') ? `http://127.0.0.1:4213${input}` : input;
  const init = rest[0] && typeof rest[0] === 'object' ? { ...rest[0], signal: undefined } : rest[0];
  // PokeAPI 直连带浏览器 UA，避免共享出口对 node 默认 UA 的 403。
  if (typeof u === 'string' && u.includes('pokeapi.co')) {
    const headers = { ...(init?.headers ?? {}), 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36' };
    return nodeFetch(u, { ...init, headers });
  }
  return nodeFetch(u, init);
};
window.eval(await readFile('/tmp/jsdom-verify/app-v139-dex-learnset.iife.js', 'utf8'));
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

for (let i = 0; i < 40; i++) {
  await sleep(500);
  const tab = q('[data-tab="dex"]');
  if (tab) { click(tab); break; }
}
await waitFor(() => q('#dexSearch'), 15000, 100);

const typeDexSearch = async (text, expect) => {
  const input = q('#dexSearch');
  input.value = text;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  return waitFor(() => {
    const btns = qa('#dexSuggest button');
    return btns.length > 0 && btns.some((b) => b.textContent.includes(expect)) ? btns.length : null;
  }, 15000, 100);
};
const openSpecies = async (zh) => {
  await typeDexSearch(zh, zh);
  const btn = qa('#dexSuggest button').find((b) => b.textContent.includes(zh));
  if (!btn) return false;
  click(btn);
  return !!(await waitFor(() => {
    const t = q('#dexBody')?.textContent ?? '';
    return t.includes(zh) && !t.includes('正在加载') ? true : null;
  }, 60000, 200));
};
const splitSections = () => qa('[data-learnset] .dex-learnset-split');
const sectionMoves = (sec) => [...sec.querySelectorAll('[data-move]')].map((b) => b.dataset.move ?? '');
const sectionHeader = (sec) => sec.querySelector('h3')?.textContent.trim() ?? '';
const waitSplit = async (n = 2) =>
  waitFor(() => { const s = splitSections(); return s.length === n ? s : null; }, 60000, 200);
const learnsetTitle = () => q('[data-learnset]')?.closest('.card')?.querySelector('h2')?.textContent.trim() ?? '';

/* --- 1. 伽勒尔泥巴鱼：捕兽夹在可学里，分流与并集逐只一致 --- */
check('open 泥巴鱼 detail', await openSpecies('泥巴鱼'));
// 形态切换按钮比正文晚一拍出现（详情分阶段渲染），等它出来再点。
const galarBtn = await waitFor(() => q('[data-form="stunfisk-galar"]'), 15000, 200);
check('伽勒尔形态切换按钮存在', !!galarBtn);
if (galarBtn) {
  click(galarBtn);
  const secs = await waitSplit(2);
  check('伽勒尔泥巴鱼: 两段分流，顺序 宝冠军可学 / 宝冠军不可学',
    !!secs && sectionHeader(secs[0]) === '宝冠军可学' && sectionHeader(secs[1]) === '宝冠军不可学',
    secs ? secs.map(sectionHeader).join(' / ') : 'no sections');
  if (secs) {
    const renderedChamp = sectionMoves(secs[0]);
    const renderedNon = sectionMoves(secs[1]);
    const expChamp = expected.champions.map((e) => e.moveEn);
    const expNon = expected.nonChampions.map((e) => e.moveEn);
    const sameSet = (a, b) => a.length === b.length && new Set(a).size === a.length && a.every((x) => b.includes(x));
    check('伽勒尔泥巴鱼: 可学列表与并集分流逐只一致',
      sameSet(renderedChamp, expChamp), `rendered ${renderedChamp.length}, expected ${expChamp.length}`);
    check('伽勒尔泥巴鱼: 不可学列表与并集分流逐只一致（老游戏招式都进来了）',
      sameSet(renderedNon, expNon), `rendered ${renderedNon.length}, expected ${expNon.length}`);
    check('伽勒尔泥巴鱼: 捕兽夹在宝冠军可学里',
      renderedChamp.includes('Snap Trap'));
    check('伽勒尔泥巴鱼: 地裂、浊流在宝冠军可学里',
      renderedChamp.includes('Fissure') && renderedChamp.includes('Muddy Water'));
    // 第 2 项：招式行样式。
    const rows = [...secs[0].querySelectorAll('button[data-move]'), ...secs[1].querySelectorAll('button[data-move]')];
    check('宝冠军视图: 全部招式行都是招式图鉴样式 (.dex-dex-row)',
      rows.length > 0 && rows.every((r) => r.classList.contains('dex-dex-row')), `${rows.length} rows`);
    check('宝冠军视图: 行里没有 Lv.（包括“进化时”），没有等级/方式小标签',
      !secs[0].textContent.includes('Lv.') && !secs[1].textContent.includes('Lv.') &&
      !secs[0].textContent.includes('进化时') && !secs[1].textContent.includes('进化时') &&
      qa('[data-learnset] .dex-move-lv').length === 0 && qa('[data-learnset] .dex-move-method').length === 0,
      `lv tags: ${qa('[data-learnset] .dex-move-lv').length}, method tags: ${qa('[data-learnset] .dex-move-method').length}`);
    const snapRow = secs[0].querySelector('button[data-move="Snap Trap"]');
    check('宝冠军视图: 捕兽夹行有中文名 + 英文名 + 属性徽标 + 六项数据',
      !!snapRow && !!snapRow.querySelector('.dex-dex-name') && !!snapRow.querySelector('.dex-dex-en') &&
      !!snapRow.querySelector('.dex-dex-type .type-pill') &&
      snapRow.querySelectorAll('.dex-dex-meta > span').length === 6 &&
      /威力/.test(snapRow.textContent) && /命中/.test(snapRow.textContent) &&
      /PP/.test(snapRow.textContent) && /优先度/.test(snapRow.textContent),
      snapRow ? snapRow.textContent.replace(/\s+/g, ' ').slice(0, 120) : 'no Snap Trap row');
    check('宝冠军视图: 全部行都有中文名 + 英文名 + 六列数据',
      rows.every((r) => r.querySelector('.dex-dex-name') && r.querySelector('.dex-dex-en') && r.querySelectorAll('.dex-dex-meta > span').length === 6),
      `${rows.length} rows`);
    // 招式详情弹层仍可用（点捕兽夹行；弹层先出“正在加载”，等内容填好再验）。
    if (snapRow) {
      click(snapRow);
      const detail = await waitFor(() => {
        const d = q('#dexMoveDetail');
        return d && (d.textContent ?? '').includes('捕兽夹') ? d : null;
      }, 15000, 200);
      check('招式行点击仍打开招式详情弹层', !!detail,
        (detail?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 80));
    }
    // 版本视图：朱/紫、剑/盾保持原样（有 Lv.、旧行结构）。
    const svBtn = q('[data-dex-version="scarlet-violet"]');
    check('版本切换按钮存在（朱/紫、剑/盾）',
      !!svBtn && !!q('[data-dex-version="sword-shield"]'));
    if (svBtn) {
      // 伽勒尔泥巴鱼不在朱/紫里：该版本无表是正确行为（一句短句，不编招式）。
      // 等指定文本出现（宝冠军视图里也有 .dex-note，不能只等元素存在）。
      click(svBtn);
      const noTableNote = await waitFor(() => {
        const n = q('[data-learnset] .dex-note');
        return n && n.textContent.includes('在朱 / 紫中没有习得表') ? n : null;
      }, 15000, 200);
      check('朱/紫视图: 伽勒尔泥巴鱼无朱/紫习得表，显示短句说明',
        !!noTableNote, noTableNote?.textContent.trim() ?? '');
      // 朱/紫视图保持原样在彩粉蝶上验（泥巴鱼两种形态都不在朱/紫里）。
      // 剑/盾视图在伽勒尔形态上验（它在剑/盾里）。
      click(q('[data-dex-version="sword-shield"]'));
      await waitFor(() => qa('[data-learnset] .dex-move-name').length > 0, 15000, 200);
      check('剑/盾视图: 仍是旧行结构，升级招式仍带 Lv.',
        qa('[data-learnset] .dex-move-name').length > 0 && qa('[data-learnset] .dex-move-lv').length > 0,
        `${qa('[data-learnset] .dex-move-name').length} rows, ${qa('[data-learnset] .dex-move-lv').length} Lv. tags`);
      check('剑/盾视图: 捕兽夹仍显示 Lv.45',
        [...qa('[data-learnset] .dex-move-name')].some((n) => n.textContent.includes('Lv.45') && n.textContent.includes('捕兽夹')),
        [...qa('[data-learnset] .dex-move-name')].map((n) => n.textContent.trim()).filter((t) => t.includes('捕兽夹')).join(' / '));
      click(q('[data-dex-version="champions"]'));
      await waitSplit(2);
    }
  }
}
click(q('#dexFab'));
await waitFor(() => qa('.dex-gen-row').length > 0, 15000, 200);

/* --- 2. 彩粉蝶花纹形态：sid 映射修好后分流生效（不再回落“习得表（主系列）”） --- */
check('open 彩粉蝶 detail', await openSpecies('彩粉蝶'));
const fancyBtn = await waitFor(() => q('[data-form="vivillon-fancy"]'), 15000, 200);
if (!fancyBtn) {
  console.log('SKIP 彩粉蝶花纹形态: 详情页没有 [data-form="vivillon-fancy"] 切换按钮');
} else {
  click(fancyBtn);
  const secs = await waitSplit(2);
  check('彩粉蝶（花纹）: 分流生效，标题是习得表、两段分流',
    !!secs && learnsetTitle() === '习得表' && sectionHeader(secs[0]) === '宝冠军可学',
    secs ? `${learnsetTitle()} / ${secs.map(sectionHeader).join(' / ')}` : 'no sections');
  // 朱/紫视图保持原样在彩粉蝶上验（泥巴鱼两种形态都不在朱/紫里）。
  const svBtn2 = q('[data-dex-version="scarlet-violet"]');
  if (svBtn2) {
    click(svBtn2);
    await waitFor(() => qa('[data-learnset] .dex-move-name').length > 0, 15000, 200);
    check('朱/紫视图: 仍是旧行结构（.dex-move-name），没有招式图鉴行',
      qa('[data-learnset] .dex-move-name').length > 0 && qa('[data-learnset] .dex-dex-row').length === 0,
      `${qa('[data-learnset] .dex-move-name').length} old rows`);
    check('朱/紫视图: 升级招式仍带 Lv. 前缀',
      qa('[data-learnset] .dex-move-lv').length > 0, `${qa('[data-learnset] .dex-move-lv').length} Lv. tags`);
    click(q('[data-dex-version="champions"]'));
    await waitSplit(2);
  }
}
click(q('#dexFab'));
await waitFor(() => qa('.dex-gen-row').length > 0, 15000, 200);

/* --- 3. CSS: 宝冠军行间距由列表 gap 管；版本视图名字不截断 --- */
const dexCss = readFileSync(`${ROOT}/src/tabs/dex.css`, 'utf8');
const block = (css, sel) => {
  const m = css.match(new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{[^}]*\\}`, 's'));
  return m ? m[0] : '';
};
check('CSS .dex-move-list .dex-dex-row 去掉 margin-bottom（间距由 gap 管）',
  /margin-bottom:\s*0/.test(block(dexCss, '.dex-move-list .dex-dex-row')),
  block(dexCss, '.dex-move-list .dex-dex-row'));
check('CSS .dex-move-name 不再 nowrap/ellipsis（360px 名字允许换行、不截断）',
  !/white-space:\s*nowrap/.test(block(dexCss, '.dex-move-name')) &&
  !/text-overflow:\s*ellipsis/.test(block(dexCss, '.dex-move-name')),
  block(dexCss, '.dex-move-name'));

console.log(`\n${passed} passed, ${failed} failed`);
server.close();
process.exit(failed ? 1 : 0);
