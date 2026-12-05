/**
 * 按游戏图鉴种子生成器（v1.1.3）。
 *
 * 数据源：PokeAPI /pokedex（全国图鉴 + 各地区图鉴，共 30 余个）。
 * 每个图鉴：中文名（PokeAPI zh-hans，没有时用 GAME_DEX_ZH 兜底）、
 * 所属游戏（version_groups → 版本组中文名，复用 pokeapi.ts 的
 * VERSION_GROUP_ZH 叫法）、条目（该游戏图鉴的编号顺序 + 物种，
 * 中文名取本地 species.json；某游戏图鉴里没有的宝可梦不列入）。
 *
 * 用法：npm run sync-games   （或 node scripts/gen-game-dexes.mjs）
 * 输出：src/data/seed/game-dexes.json
 *   { generatedAt, count, dexes: [{ slug, en, zh, gameZh, gameSlug,
 *     count, entries: [{ no, id, slug, zh }] }] }
 */
import { writeFileSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const BASE = 'https://pokeapi.co/api/v2'
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'src', 'data', 'seed', 'game-dexes.json')

/** 图鉴中文名兜底（PokeAPI 没有 zh-hans 时用；官方叫法）。 */
const GAME_DEX_ZH = {
  national: '全国图鉴',
  kanto: '关都图鉴',
  'original-johto': '城都图鉴',
  hoenn: '丰缘图鉴',
  'original-sinnoh': '神奥图鉴',
  'extended-sinnoh': '神奥图鉴（扩展）',
  'updated-johto': '城都图鉴（新版）',
  'original-unova': '合众图鉴',
  'updated-unova': '合众图鉴（新版）',
  'conquest-gallery': '信长图鉴',
  'kalos-central': '卡洛斯图鉴（中央）',
  'kalos-coastal': '卡洛斯图鉴（沿岸）',
  'kalos-mountain': '卡洛斯图鉴（山岳）',
  'updated-hoenn': '丰缘图鉴（新版）',
  'original-alola': '阿罗拉图鉴',
  'original-melemele': '美乐美乐图鉴',
  'original-akala': '阿卡拉图鉴',
  'original-ulaula': '乌拉乌拉图鉴',
  'original-poni': '波尼图鉴',
  'updated-alola': '阿罗拉图鉴（新版）',
  'updated-melemele': '美乐美乐图鉴（新版）',
  'updated-akala': '阿卡拉图鉴（新版）',
  'updated-ulaula': '乌拉乌拉图鉴（新版）',
  'updated-poni': '波尼图鉴（新版）',
  'letsgo-kanto': '关都图鉴（去吧）',
  galar: '伽勒尔图鉴',
  'isle-of-armor': '铠之孤岛图鉴',
  'crown-tundra': '王冠雪原图鉴',
  hisui: '洗翠图鉴',
  paldea: '帕底亚图鉴',
  kitakami: '北上图鉴',
  blueberry: '蓝莓图鉴',
  'lumiose-city': '密阿雷图鉴',
  hyperspace: '异次元图鉴',
  champions: '宝冠军图鉴',
}

/** 版本组中文名（与 src/lib/pokeapi.ts 的 VERSION_GROUP_ZH 一致）。 */
const VERSION_GROUP_ZH = {
  'scarlet-violet': '朱 / 紫',
  'sword-shield': '剑 / 盾',
  'ultra-sun-ultra-moon': '究极之日 / 究极之月',
  'sun-moon': '太阳 / 月亮',
  'lets-go-pikachu-lets-go-eevee': '去吧皮卡丘 / 伊布',
  'x-y': 'X / Y',
  'omega-ruby-alpha-sapphire': '欧米伽红宝石 / 阿尔法蓝宝石',
  'black-2-white-2': '黑 2 / 白 2',
  'black-white': '黑 / 白',
  'heartgold-soulsilver': '心金 / 魂银',
  platinum: '白金',
  'diamond-pearl': '钻石 / 珍珠',
  emerald: '绿宝石',
  'firered-leafgreen': '火红 / 叶绿',
  'ruby-sapphire': '红宝石 / 蓝宝石',
  crystal: '水晶',
  'gold-silver': '金 / 银',
  yellow: '皮卡丘',
  'red-blue': '红 / 绿',
  'legends-arceus': '传说 阿尔宙斯',
  'brilliant-diamond-and-shining-pearl': '晶灿钻石 / 明亮珍珠',
  'the-teal-mask': '碧之假面',
  'the-indigo-disk': '蓝之圆盘',
  'the-hidden-treasure-of-area-zero': '零之秘宝',
  'legends-za': '传说 Z-A',
  'mega-dimension': '传说 Z-A（百万维度）',
  champions: '宝可梦 Champions',
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function fetchJson(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'pokemon-champions-app/1.1.3 (seed generator)' } })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      return await r.json()
    } catch (e) {
      if (i === tries - 1) throw e
      await sleep(800 * (i + 1))
    }
  }
}
const pickLang = (arr, lang) => arr?.find((x) => x.language?.name?.toLowerCase() === lang.toLowerCase())

const speciesSeed = JSON.parse(readFileSync(join(ROOT, 'src', 'data', 'seed', 'species.json'), 'utf8'))
const zhBySlug = new Map(speciesSeed.species.map((s) => [s.slug, s.zh]))

const list = await fetchJson(`${BASE}/pokedex/?limit=100`)
console.log(`pokedexes: ${list.count}`)
const dexes = []
for (const p of list.results) {
  const d = await fetchJson(p.url)
  const zh = pickLang(d.names, 'zh-hans')?.name ?? GAME_DEX_ZH[d.name] ?? d.name
  if (!pickLang(d.names, 'zh-hans')) console.log(`WARN ${d.name}: 无 PokeAPI 中文名，用兜底 ${zh}`)
  const vg = d.version_groups?.[0]?.name ?? ''
  const entries = d.pokemon_entries
    .map((e) => {
      const id = Number(e.pokemon_species.url.split('/').filter(Boolean).pop())
      return { no: e.entry_number, id, slug: e.pokemon_species.name, zh: zhBySlug.get(e.pokemon_species.name) ?? null }
    })
    .sort((a, b) => a.no - b.no)
  const noZh = entries.filter((e) => !e.zh)
  if (noZh.length) console.log(`WARN ${d.name}: ${noZh.length} entries without zh`)
  dexes.push({
    slug: d.name,
    en: pickLang(d.names, 'en')?.name ?? d.name,
    zh,
    gameZh: VERSION_GROUP_ZH[vg] ?? (vg || null),
    gameSlug: vg || null,
    count: entries.length,
    entries,
  })
}
// 全国图鉴放最前面，其余按 PokeAPI 顺序（即年代顺序）。
dexes.sort((a, b) => (a.slug === 'national' ? -1 : b.slug === 'national' ? 1 : 0))
const out = { generatedAt: new Date().toISOString(), count: dexes.length, dexes }
writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n')
console.log(`wrote ${OUT}`)
dexes.forEach((d) => console.log(` ${d.slug}: ${d.zh}（${d.gameZh ?? '—'}）${d.count}只`))
console.log('total entries:', dexes.reduce((s, d) => s + d.count, 0))
