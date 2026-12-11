// 搜索混合输入（汉字+未上屏拼音）单元验证（dev tool, not shipped）。
// 背景：图鉴框输入「拉帝ya」（已提交「拉帝」+ 组字中「ya」），联想曾只按
// ya 出鸭嘴火兽等——组字绑定只把 e.data 当查询、丢了已提交汉字。
// 本测试覆盖：组字查询串拼回（iOS/安卓/部分上屏）、混合组合匹配排序
// （用真实种子名表 all-species-names.json + 与 searchSpeciesCandidates
// 相同的档位排序，仅同档 tiebreak 用图鉴号代替使用率名次）、
// 纯汉字/纯拼音/首字母/英文 slug 不回归。
// Usage: node verify/test-search-mixed.mjs
import * as esbuild from '/home/hatch/workspace/pokemon-champions-app/node_modules/esbuild/lib/main.js';
import { readFileSync } from 'node:fs';

const ROOT = '/home/hatch/workspace/pokemon-champions-app';
const bundle = await esbuild.build({
  entryPoints: [`${ROOT}/src/lib/search.ts`, `${ROOT}/src/lib/composition.ts`],
  bundle: true,
  format: 'esm',
  write: false,
  outdir: '/tmp',
});
const load = async (name) => {
  const file = bundle.outputFiles.find((f) => f.path.endsWith(name));
  return import(`data:text/javascript;base64,${Buffer.from(file.text).toString('base64')}`);
};
const search = await load('search.js');
const composition = await load('composition.js');

let pass = 0;
let fail = 0;
const check = (label, cond, extra = '') => {
  if (cond) pass++;
  else {
    fail++;
    console.log(`FAIL ${label} ${extra}`);
  }
};

/* ---- 组字查询串拼回 ---- */
const cq = composition.composingQuery;
const inp = (value, selectionStart) => ({ value, selectionStart });
// iOS：已提交「拉帝」+ 组字段进 value，e.data 只有「ya」
check('iOS 拉帝+ya', cq(inp('拉帝ya', 4), 'ya', '拉帝', 2) === '拉帝ya');
// iOS 部分上屏：打 ladiya 先选「拉帝」，组字没断、base 还是空串
check('iOS 部分上屏', cq(inp('拉帝ya', 4), 'ya', '', 0) === '拉帝ya');
// iOS 首段组字
check('iOS 首段 ya', cq(inp('ya', 2), 'ya', '', 0) === 'ya');
// 安卓：value 只有已提交汉字，组字段不在 value 里
check('安卓 拉帝+ya', cq(inp('拉帝', 2), 'ya', '拉帝', 2) === '拉帝ya');
// 安卓首段：value 空
check('安卓 首段 lei', cq(inp('', 0), 'lei', '', 0) === 'lei');
// 安卓部分上屏：value 已更新为已提交部分，组字段仍不在 value 里
check('安卓 部分上屏', cq(inp('拉帝', 2), 'ya', '', 0) === '拉帝ya');
// 中间插入：光标在中间组字
check('中间插入', cq(inp('拉斯', 1), 'di', '拉斯', 1) === '拉di斯');
// e.data 为空（删光组字段）
check('data 空', cq(inp('拉帝', 2), '', '拉帝', 2) === '拉帝');
// iOS 组字显示带音节空格、e.data 不带（或反过来）：不能拼成「la diladi」
check('iOS la di + data ladi', cq(inp('la di', 5), 'ladi', '', 0) === 'la di');
check('iOS ladi + data la di', cq(inp('ladi', 4), 'la di', '', 0) === 'ladi');
check('iOS la di ya + data ladiya', cq(inp('la di ya', 8), 'ladiya', '', 0) === 'la di ya');
check("iOS la'di + data ladi", cq(inp("la'di", 5), 'ladi', '', 0) === "la'di");
// 安卓组字段带空格、value 空：原样拼回，匹配层去空格
check('安卓 data la di', cq(inp('', 0), 'la di', '', 0) === 'la di');

/* ---- 真实事件序列（每步打印拼出的查询串） ---- */
// iOS 从空框组字：compositionstart value="" 光标 0，随后
// compositionupdate 的 e.data 依次 l→la→la d→la di，value 同步
// 就是 e.data；但 selectionStart 可能还停在组字开始处（0）——
// 旧写法按光标前比对失败，拼成「la dila di」联想一条都不出。
for (const [label, caretOf] of [
  ['iOS 空框 光标同步', (d) => d.length],
  ['iOS 空框 光标滞后在0', () => 0],
]) {
  for (const d of ['l', 'la', 'la d', 'la di']) {
    const q = cq(inp(d, caretOf(d)), d, '', 0);
    console.log(`${label} data=${JSON.stringify(d)} -> ${JSON.stringify(q)}`);
    check(`${label} ${d}`, q === d, `got ${q}`);
  }
}
// iOS value 比 e.data 滞后一步
for (const [v, d] of [['', 'l'], ['l', 'la'], ['la', 'la d'], ['la d', 'la di']]) {
  const q = cq(inp(v, v.length), d, '', 0);
  console.log(`iOS 空框 value滞后 value=${JSON.stringify(v)} data=${JSON.stringify(d)} -> ${JSON.stringify(q)}`);
  check(`iOS value滞后 ${d}`, q === d, `got ${q}`);
}
// iOS 已有汉字后组字：base「拉帝」光标 2，value「拉帝y/ya」，
/// 光标同步或滞后在 2 都应拼回完整串
for (const caret of [2, 3, 4]) {
  const q = cq(inp('拉帝ya', caret), 'ya', '拉帝', 2);
  console.log(`iOS 拉帝+ya caret=${caret} -> ${JSON.stringify(q)}`);
  check(`iOS 拉帝+ya caret${caret}`, q === '拉帝ya', `got ${q}`);
}
// 安卓从空框组字：value 始终只有已提交文字（空），组字段只在 e.data
for (const d of ['l', 'la', 'la d', 'la di']) {
  const q = cq(inp('', 0), d, '', 0);
  console.log(`安卓 空框 data=${JSON.stringify(d)} -> ${JSON.stringify(q)}`);
  check(`安卓 空框 ${d}`, q === d, `got ${q}`);
}
// 安卓已有汉字后组字 + 部分上屏（光标跟上 / 没跟上）
check('安卓 拉帝+ya 光标同步', cq(inp('拉帝', 2), 'ya', '拉帝', 2) === '拉帝ya');
check('安卓 部分上屏 光标没跟上', cq(inp('拉帝', 0), 'ya', '', 0) === '拉帝ya');
// 删字：value 还没跟上 e.data 变短
check('iOS 删字 value滞后', cq(inp('la di', 5), 'la', '', 0) === 'la');
// Mark beta.4 真机：已提交「拉」+ 组字 di，value「拉di」光标滞后在 1，
// 旧写法拼成「拉didi」掉到汉字兜底（大狃拉第一、拉帝亚斯第 4）
for (const caret of [1, 2, 3]) {
  const q = cq(inp('拉di', caret), 'di', '拉', 1);
  console.log(`iOS 拉+di caret=${caret} -> ${JSON.stringify(q)}`);
  check(`iOS 拉+di caret${caret}`, q === '拉di', `got ${q}`);
}

/* ---- 联想排序（真实种子名表） ---- */
const names = JSON.parse(readFileSync(`${ROOT}/src/data/seed/all-species-names.json`, 'utf8')).names;
const species = JSON.parse(readFileSync(`${ROOT}/src/data/seed/species.json`, 'utf8'));
const idOf = new Map((species.species ?? species).map((s) => [s.slug, s.id]));
const all = Object.entries(names)
  .filter(([slug]) => idOf.has(slug))
  .map(([slug, v]) => ({ slug, zh: v.zh, pinyin: v.pinyin, id: idOf.get(slug) }));

function candidates(query, limit = 8) {
  const q = query.trim().toLowerCase();
  const latin = search.isLatinQuery(q);
  const scored = [];
  let hasPinyinMatch = false;
  for (const item of all) {
    const tiers = search.matchSourceTiers(q, item.zh, item.slug, item.pinyin);
    if (tiers.zh < 0 && tiers.en < 0 && tiers.py < 0) continue;
    if (tiers.py >= 0) hasPinyinMatch = true;
    scored.push({ item, tiers });
  }
  const pinyinFirst = latin && hasPinyinMatch;
  const groupOf = (t) => (pinyinFirst && t.py >= 0 ? 0 : 1);
  const tierOf = (t) => {
    if (pinyinFirst && t.py >= 0) return t.py;
    const hit = [t.zh, t.en, t.py].filter((x) => x >= 0);
    return hit.length ? Math.min(...hit) : 99;
  };
  scored.sort(
    (a, b) =>
      groupOf(a.tiers) - groupOf(b.tiers) ||
      tierOf(a.tiers) - tierOf(b.tiers) ||
      a.item.id - b.item.id,
  );
  return scored.slice(0, limit).map((s) => s.item.zh);
}

const cases = [
  // [查询, 期望第一, 期望包含（可空）, 期望不含（可空）]
  ['拉帝ya', '拉帝亚斯', '拉帝欧斯', '鸭嘴火兽'],
  ['拉帝y', '拉帝亚斯', null, '鸭嘴火兽'],
  ['拉diya', '拉帝亚斯', null, null],
  ['拉di', '拉帝亚斯', '拉帝欧斯', null],
  ['拉帝ys', '拉帝亚斯', null, null],
  ['皮卡qiu', '皮卡丘', null, null],
  ['拉帝', '拉帝亚斯', '拉帝欧斯', null],
  ['ladiya', '拉帝亚斯', null, null],
  ['ldys', '拉帝亚斯', null, null],
  ['pikaqiu', '皮卡丘', null, null],
  ['latias', '拉帝亚斯', null, null],
  ['大niu', '大狃拉', null, null],
  ['布拨', '布拨', '巴布土拨', null],
  // iOS 输入法组字时在音节间加空格（显示「la di」）：归一化去空格/撇号后照常匹配
  ['la di', '拉帝亚斯', null, null],
  ['la di ya', '拉帝亚斯', null, null],
  ['拉帝 ya', '拉帝亚斯', '拉帝欧斯', '鸭嘴火兽'],
  ["la'di", '拉帝亚斯', null, null],
  ['la’di ya', '拉帝亚斯', null, null],
];
for (const [q, first, includes, excludes] of cases) {
  const got = candidates(q);
  console.log(`${q} -> ${got.join('、')}`);
  check(`${q} 第一`, got[0] === first, `got ${got[0]}`);
  if (includes) check(`${q} 包含 ${includes}`, got.includes(includes));
  if (excludes) check(`${q} 不含 ${excludes}`, !got.includes(excludes));
}

// 混合查询里拉帝欧斯只能以汉字兜底 tier 3 排在拉帝亚斯之后
const tLatias = search.matchSourceTiers('拉帝ya', '拉帝亚斯', 'latias', 'la di ya si');
const tLatios = search.matchSourceTiers('拉帝ya', '拉帝欧斯', 'latios', 'la di ou si');
const tMagmar = search.matchSourceTiers('拉帝ya', '鸭嘴火兽', 'magmar', 'ya zui huo shou');
check('拉帝亚斯 py tier0', tLatias.py === 0, JSON.stringify(tLatias));
check('拉帝欧斯兜底 tier3', tLatios.zh === 3 && tLatios.py === -1, JSON.stringify(tLatios));
check('鸭嘴火兽不匹配', tMagmar.zh < 0 && tMagmar.en < 0 && tMagmar.py < 0, JSON.stringify(tMagmar));
// 无拼音表时混合查询靠汉字兜底保留（计算器招式筛选）
check('无拼音兜底', search.bestNameTier('击掌qi', '击掌奇袭', 'Fake Out') === 3);

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
