/**
 * 蛋群图鉴种子生成器（v1.1.3）。
 *
 * 数据源：PokeAPI /egg-group（15 个蛋群）+ 每个蛋群的 pokemon_species。
 * 中文名：PokeAPI zh-hans（没有时用 EGG_GROUP_ZH 手写官方译名兜底）；
 * 成员中文名：本地 src/data/seed/species.json（1025 物种全有中文名）。
 *
 * 用法：npm run sync-eggs   （或 node scripts/gen-egg-groups.mjs）
 * 输出：src/data/seed/egg-groups.json
 *   { generatedAt, count, groups: [{ slug, en, zh, pinyin, count,
 *     members: [{ id, slug, zh }] }] }
 */
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pinyin as pinyinPro } from 'pinyin-pro'

const BASE = 'https://pokeapi.co/api/v2'
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'src', 'data', 'seed', 'egg-groups.json')

/** 蛋群官方中文名（PokeAPI zh-hans 为准；此处仅作 API 缺失时的兜底）。 */
export const EGG_GROUP_ZH = {
  monster: '怪兽群',
  water1: '水中1群',
  bug: '昆虫群',
  flying: '飞行群',
  ground: '陆上群',
  fairy: '妖精群',
  plant: '植物群',
  humanshape: '人形群',
  water3: '水中3群',
  mineral: '矿物群',
  indeterminate: '不定形群',
  water2: '水中2群',
  ditto: '百变怪群',
  dragon: '龙群',
  'no-eggs': '孵化未发现群',
}

/**
 * 蛋群展示名：游戏内官方叫法（带“群”字）。
 * 与 PokeAPI zh-hans 原文的差别：PokeAPI 给的是简称（怪兽 / 虫 / 人型 /
 * 未发现 / 水中３全角数字），展示时按游戏内叫法补全；搜索时两个名字都能命中
 * （aliases 里补 PokeAPI 简称与用户常用的别名）。
 */
const EGG_GROUP_DISPLAY = {
  monster: { zh: '怪兽群', aliases: ['怪兽'] },
  water1: { zh: '水中1群', aliases: ['水中1'] },
  bug: { zh: '虫群', aliases: ['昆虫群', '虫'] },
  flying: { zh: '飞行群', aliases: ['飞行'] },
  ground: { zh: '陆上群', aliases: ['陆上'] },
  fairy: { zh: '妖精群', aliases: ['妖精'] },
  plant: { zh: '植物群', aliases: ['植物'] },
  humanshape: { zh: '人形群', aliases: ['人型'] },
  water3: { zh: '水中3群', aliases: ['水中3', '水中３'] },
  mineral: { zh: '矿物群', aliases: ['矿物'] },
  indeterminate: { zh: '不定形群', aliases: ['不定形'] },
  water2: { zh: '水中2群', aliases: ['水中2'] },
  ditto: { zh: '百变怪群', aliases: ['百变怪'] },
  dragon: { zh: '龙群', aliases: ['龙'] },
  'no-eggs': { zh: '未发现群', aliases: ['孵化未发现群', '未发现'] },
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
const toPinyin = (zh) => (zh ? pinyinPro(zh, { toneType: 'none', type: 'array' }).join(' ') : null)

const speciesSeed = JSON.parse(
  (await import('node:fs')).readFileSync(join(ROOT, 'src', 'data', 'seed', 'species.json'), 'utf8'),
)
const zhBySlug = new Map(speciesSeed.species.map((s) => [s.slug, s.zh]))

const list = await fetchJson(`${BASE}/egg-group/`)
console.log(`egg groups: ${list.count}`)
const groups = []
for (const g of list.results) {
  const d = await fetchJson(g.url)
  const zhApi = pickLang(d.names, 'zh-hans')?.name ?? null
  const display = EGG_GROUP_DISPLAY[d.name] ?? { zh: EGG_GROUP_ZH[d.name] ?? zhApi, aliases: [] }
  const zh = display.zh
  const aliases = [...new Set([...(display.aliases ?? []), ...(zhApi && zhApi !== zh ? [zhApi] : [])])]
  const members = d.pokemon_species
    .map((p) => {
      const id = Number(p.url.split('/').filter(Boolean).pop())
      return { id, slug: p.name, zh: zhBySlug.get(p.name) ?? null }
    })
    .sort((a, b) => a.id - b.id)
  const noZh = members.filter((m) => !m.zh)
  if (noZh.length) console.log(`WARN ${d.name}: ${noZh.length} members without zh:`, noZh.map((m) => m.slug).join(', '))
  groups.push({
    slug: d.name,
    en: pickLang(d.names, 'en')?.name ?? d.name,
    zh,
    zhApi,
    aliases,
    pinyin: toPinyin(zh),
    count: members.length,
    members,
  })
}
const out = { generatedAt: new Date().toISOString(), count: groups.length, groups }
writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n')
console.log(`wrote ${OUT}`)
groups.forEach((g) => console.log(` ${g.slug}: ${g.zh} ${g.count}只`))
console.log('total memberships:', groups.reduce((s, g) => s + g.count, 0))
