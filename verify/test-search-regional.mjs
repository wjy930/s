// 地区形态搜索验证：搜「洗/洗翠/xicui」等地区前缀应命中地区形态，
// 基础形态不误伤。Usage: node verify/test-search-regional.mjs
import * as esbuild from '/home/hatch/workspace/pokemon-champions-app/node_modules/esbuild/lib/main.js';
import { readFileSync } from 'node:fs';

const ROOT = '/home/hatch/workspace/pokemon-champions-app';
const bundle = await esbuild.build({
  entryPoints: [`${ROOT}/src/lib/search.ts`],
  bundle: true, format: 'esm', write: false, outdir: '/tmp',
});
const search = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`
);
const names = JSON.parse(readFileSync(`${ROOT}/src/data/seed/all-species-names.json`, 'utf8')).names;

const REGIONS = [
  { suffix: 'hisui', zh: '洗翠', pinyin: 'xicui' },
  { suffix: 'alola', zh: '阿罗拉', pinyin: 'aluola' },
  { suffix: 'galar', zh: '伽勒尔', pinyin: 'jialeer' },
  { suffix: 'paldea', zh: '帕底亚', pinyin: 'padiya' },
];
let pass = 0, fail = 0;
const check = (label, cond) => { cond ? pass++ : (fail++, console.log('FAIL', label)); };

let regionalCount = 0;
for (const [slug, n] of Object.entries(names)) {
  const region = REGIONS.find((r) => slug.endsWith(`-${r.suffix}`));
  if (!region) continue;
  regionalCount++;
  for (const q of [region.zh[0], region.zh, region.pinyin, region.zh + n.zh]) {
    check(`${slug} q=${q}`, search.bestNameTier(q, n.zh, slug, n.pinyin) >= 0);
  }
  // 基础形态搜地区首字不应因别名误伤（基础名本身含该字除外）
  const baseSlug = slug.slice(0, -(region.suffix.length + 1));
  const base = names[baseSlug];
  if (base && !base.zh.includes(region.zh[0])) {
    check(`${baseSlug} not-hit q=${region.zh}`, search.bestNameTier(region.zh, base.zh, baseSlug, base.pinyin) === -1);
  }
}
console.log(`regional forms: ${regionalCount}`);
console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
