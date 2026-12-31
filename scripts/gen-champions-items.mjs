// 由 src/data/seed/item-details.json 生成 src/lib/champions-items.ts：
// 宝冠军可带道具（champions=true，含 Mega 石 85 个，共 178 个）+
// 属性增强道具的类型映射（由种子 effect 文本解析，解析失败直接报错）。
// 种子纠错（2026-12-27 数据层审计，不改种子文件）：胆怯球种子
// champions=false（生成种子时漏收 Serebii Miscellaneous 区）在此补收；
// 妖精之羽种子分类为携带道具且无 effect，在此补妖精属性映射（×1.2）。
// 运行时同口径覆盖见 src/lib/pokeapi.ts loadSeedItemDetails。
// 中文名覆盖：src/data/seed/item-zh-override.json（种子里错写或缺失的官方名，
// 如 Roseli Berry 种子 zh 为 null、Spell Tag 种子错写“咒术之符”官方为“诅咒之符”）。
// 覆盖表只改显示用的中文名与拼音，不改种子文件本身；覆盖的 slug 必须在种子里。
// 用法：node scripts/gen-champions-items.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.dirname(fileURLToPath(import.meta.url)) + '/..'
const seed = JSON.parse(readFileSync(path.join(root, 'src/data/seed/item-details.json'), 'utf8'))
const overrides = JSON.parse(readFileSync(path.join(root, 'src/data/seed/item-zh-override.json'), 'utf8'))
for (const slug of Object.keys(overrides)) {
  if (!seed[slug]) throw new Error(`中文名覆盖表里的 ${slug} 不在种子里`)
  if (typeof overrides[slug].zh !== 'string' || !overrides[slug].zh) throw new Error(`中文名覆盖表里的 ${slug} 缺少 zh`)
}
const SUPPLEMENT_CHAMPIONS = new Set(['adrenaline-orb'])
const items = Object.entries(seed)
  // v1.3.9：Mega 石加回可带表（M-D 超级进化是核心玩法；85 个 Mega 石
  // 全部是种子里 champions=true 的合法道具，花叶蒂进化石等热门也在内；
  // 其中席多蓝恩/拉帝亚斯/拉帝欧斯/米立龙 4 个是 M-D 新增，Serebii 源头
  // 表 2026-12-09 抓时还没有，已手工补进 scripts/champions-items.json）。
  .filter(([slug, v]) => v.champions || SUPPLEMENT_CHAMPIONS.has(slug))
  .map(([slug, v]) => {
    const o = overrides[slug] ?? {}
    return { en: v.en, zh: o.zh ?? v.zh ?? v.en, pinyin: o.pinyin ?? v.pinyin ?? '', category: v.category, flavor: v.flavor ?? '' }
  })
  .sort((a, b) => (a.pinyin || a.en).localeCompare(b.pinyin || b.en, 'en'))

const KNOWN_TYPES = new Set(['normal','fire','water','electric','grass','ice','fighting','poison','ground','flying','psychic','bug','rock','ghost','dragon','dark','steel','fairy'])
const boost = {}
for (const it of items.filter((x) => x.category === 'type-enhancement')) {
  const src = seed[Object.keys(seed).find((k) => seed[k].en === it.en)]
  const m = /([A-Za-z]+)-Type moves/.exec(src.effect ?? '')
  if (!m || !KNOWN_TYPES.has(m[1].toLowerCase())) {
    throw new Error(`属性增强道具解析失败：${it.en} effect=${src.effect}`)
  }
  boost[it.en] = m[1].toLowerCase()
}
boost['Fairy Feather'] = 'fairy'
if (items.length !== 178) throw new Error(`可带道具数应为 178，实际 ${items.length}`)
if (Object.keys(boost).length !== 18) throw new Error(`属性增强道具应为 18，实际 ${Object.keys(boost).length}`)

const j = (v) => JSON.stringify(v)
const overrideNote = `// 中文名覆盖（src/data/seed/item-zh-override.json）：${Object.keys(overrides).join('、')}。`
const out = `// 由 src/data/seed/item-details.json 生成：宝冠军可带道具（champions=true，
// 含 Mega 石 85 个，共 178 个；胆怯球种子标记漏收，由生成脚本补收）+
// 属性增强道具的类型映射（18 件，含妖精之羽）。
// 不要手改本文件；种子更新后重新运行：node scripts/gen-champions-items.mjs
${overrideNote}
// 属性增强映射由种子 effect 文本 "...-Type moves do 20% more damage" 解析得到，
// 生成时逐项核对，解析失败会直接报错退出。
// @generated
export interface ChampionsItem {
  /** 英文名（与使用率数据、队伍数据里的道具名一致） */
  en: string
  /** 中文名 */
  zh: string
  /** 拼音（无空格，供搜索用） */
  pinyin: string
  /** 种子里的分类，如 held-items / type-enhancement / choice */
  category: string
  /** 中文风味说明（图鉴种子 flavor） */
  flavor: string
}

/** 宝冠军可带道具（含 Mega 石），按拼音排序。 */
export const CHAMPIONS_ITEMS: ChampionsItem[] = [
${items.map((it) => `  { en: ${j(it.en)}, zh: ${j(it.zh)}, pinyin: ${j(it.pinyin)}, category: ${j(it.category)}, flavor: ${j(it.flavor)} },`).join('\n')}
]

/** 属性增强道具：英文名 → 提升的属性（小写英文属性名）。招式属性对得上时威力 ×1.2。 */
export const TYPE_BOOST_ITEMS: Record<string, string> = {
${Object.entries(boost).map(([en, t]) => `  ${j(en)}: ${j(t)},`).join('\n')}
}
`
writeFileSync(path.join(root, 'src/lib/champions-items.ts'), out)
console.log(`wrote src/lib/champions-items.ts: ${items.length} items, ${Object.keys(boost).length} type-boost`)
