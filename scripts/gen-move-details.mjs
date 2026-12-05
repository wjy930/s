#!/usr/bin/env node
/**
 * 全量招式详情表生成（v1.0.13 数据层）。
 *
 * 从 PokeAPI 拉全部招式（/move?limit=2000），逐个取详情，提取：
 *  - zh：names[] 里 zh-hans（无则回落 zh-hant，无则 null）；
 *  - en：names[] 里 en 的显示名（Title Case，如 "Water Pledge"）；
 *  - type：招式属性 slug；category：damage_class（physical|special|status）；
 *  - power / accuracy / pp：数字或 null；priority：数字；
 *  - statChanges：结构化能力变化（PokeAPI move.stat_changes），
 *    [{ stat, change }]，如剑舞 [{ stat: 'attack', change: 2 }]；
 *    无变化为空数组。详情卡据此算倍率（+1 级 ×1.5、+2 级 ×2、
 *    -1 级 ×2/3……），不靠猜、不解析说明文字。
 *  - effect：优先 effect_entries 里 zh-hans 的 short_effect，无则同条 effect；
 *    再无则取 flavor_text_entries 里最新的 zh-hans（优先 scarlet-violet，
 *    否则取数组里最后一条）；中文全无则取英文 short_effect（effectLang 'en'）。
 *  - effectLang: 'zh' | 'en' | null；effectSource: 'effect' | 'flavor' | null。
 *  - flavors：flavor_text_entries 按版本组全量分组（与 src/lib/pokeapi.ts
 *    的 groupFlavorTexts 同一套逻辑：由新到旧、每组中文优先、无中文取英文、
 *    相邻相同文案合并版本名），[{ versions, text, lang }]；无风味文本的
 *    招式不写该字段。详情卡按版本展示介绍，不再只显示最新一条。
 *    第六世代及以前的版本组没有官方中文版，PokeAPI 只有英文——
 *    英文 flavor 在此查 scripts/flavor-translations.json 翻译表，
 *    翻成中文并把 lang 置为 'zh'（changelog 注明是翻译、非官方文本）；
 *    查不到翻译的条目保持英文原样（lang 仍为 'en'，UI 标“（英文）”），
 *    绝不留空、绝不瞎编。翻译表是生成流程的一部分，下次同步重跑时
 *    同样生效，不会被覆盖。
 *  - pinyin：zh 名的全拼（无声调、连写，如 水之誓约 -> shuizhishiyue），无 zh 名则 null。
 * 效果文本归一化：换行 / 换页符 / 连续空白折成单个空格并 trim（与
 * gen-ability-details.mjs 同一套 normalize，含中文标点去空格）。
 *
 * 与 src/data/seed/_zh-name-cache.json 的 move 一节逐条比对 zh 名；
 * PokeAPI 为准，如有差异在日志里列出（不写回缓存）。
 *
 * 输出：src/data/seed/move-details.json（扁平对象，键按字母序）
 *   { "<slug>": { zh, en, type, category, power, accuracy, pp, priority,
 *                  effect, effectLang, effectSource, flavors, pinyin, statChanges } }
 *
 * 用法：node scripts/gen-move-details.mjs
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pinyin as pinyinPro } from 'pinyin-pro'

const BASE = 'https://pokeapi.co/api/v2'
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'src', 'data', 'seed', 'move-details.json')
const CACHE_FILE = join(ROOT, 'src', 'data', 'seed', '_zh-name-cache.json')
const FLAVOR_TRANSLATIONS_FILE = join(ROOT, 'scripts', 'flavor-translations.json')

/** 英文 flavor → 中文翻译表（第六世代及以前版本组无官方中文版时用）。
 * 表缺失时不翻译（保持英文原样），不让生成流程崩掉。 */
let FLAVOR_TRANSLATIONS = {}
try {
  FLAVOR_TRANSLATIONS = JSON.parse(await readFile(FLAVOR_TRANSLATIONS_FILE, 'utf8'))
  console.log(`[gen-move-details] flavor translations: ${Object.keys(FLAVOR_TRANSLATIONS).length} entries`)
} catch {
  console.log('[gen-move-details] flavor translations: none (file missing, English flavors stay English)')
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function fetchJson(url, attempt = 0) {
  const res = await fetch(url, { headers: { 'User-Agent': 'pokemon-champions-app/1.0 (seed generation)' } })
  if (res.status === 429 || res.status >= 500) {
    if (attempt >= 5) throw new Error(`HTTP ${res.status}: ${url}`)
    await sleep(1000 * 2 ** attempt)
    return fetchJson(url, attempt + 1)
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`)
  return res.json()
}

function pickZhName(names) {
  return (
    names?.find((n) => n.language?.name === 'zh-hans')?.name ??
    names?.find((n) => n.language?.name === 'zh-hant')?.name ??
    null
  )
}

function pickEnName(names, slug) {
  const en = names?.find((n) => n.language?.name === 'en')?.name
  if (en) return en
  // 回落：slug 转 Title Case，如 water-pledge -> Water Pledge
  return slug
    .split('-')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ')
}

function normalize(text) {
  if (typeof text !== 'string') return null
  const t = text
    .replace(/[\s\u00a0]+/g, ' ')
    .replace(/([，。、；：！？]) /g, '$1')
    .replace(/ ([，。、；：！？])/g, '$1')
    .replace(/([\u4e00-\u9fff]) ([\u4e00-\u9fff])/g, '$1$2')
    .trim()
  return t || null
}

/** 版本组顺序（由新到旧）与中文名（与 src/lib/pokeapi.ts 的
 * VERSION_GROUP_ORDER / VERSION_GROUP_ZH 一致，改一处要同步另一处）。 */
const VERSION_GROUP_ORDER = [
  'legends-za',
  'scarlet-violet',
  'legends-arceus',
  'brilliant-diamond-shining-pearl',
  'sword-shield',
  'lets-go-pikachu-lets-go-eevee',
  'ultra-sun-ultra-moon',
  'sun-moon',
  'omega-ruby-alpha-sapphire',
  'x-y',
  'black-2-white-2',
  'black-white',
  'heartgold-soulsilver',
  'platinum',
  'diamond-pearl',
  'emerald',
  'firered-leafgreen',
  'ruby-sapphire',
  'crystal',
  'gold-silver',
  'yellow',
  'red-blue',
]

const VERSION_GROUP_ZH = {
  'legends-za': '传说 Z-A',
  'scarlet-violet': '朱 / 紫',
  'legends-arceus': '传说 阿尔宙斯',
  'brilliant-diamond-shining-pearl': '晶灿钻石 / 明亮珍珠',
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
}

/** 风味文本按版本组全量分组（与 src/lib/pokeapi.ts 的 groupFlavorTexts
 * 同一套逻辑）：由新到旧，每组取中文（zh-hans 优先、zh-hant 兜底），无中文
 * 取英文（lang 'en'）；相邻相同文案合并版本名，只列一条。
 * 英文 flavor 查翻译表：有译文时替换为中文并把 lang 置为 'zh'（翻译
 * 发生在合并之前，同义英文翻成同一中文时版本名正常合并）；查不到时
 * 保持英文原样。 */
function groupFlavors(entries) {
  const rows = []
  for (const group of VERSION_GROUP_ORDER) {
    const inGroup = (entries ?? []).filter((e) => e.version_group?.name === group)
    if (!inGroup.length) continue
    const pick =
      inGroup.find((e) => e.language?.name === 'zh-hans') ??
      inGroup.find((e) => e.language?.name === 'zh-hant')
    let lang = pick ? 'zh' : 'en'
    const raw = pick ?? inGroup.find((e) => e.language?.name === 'en')
    if (!raw) continue
    let text = normalize(raw.flavor_text)
    if (!text) continue
    if (lang === 'en' && FLAVOR_TRANSLATIONS[text]) {
      text = FLAVOR_TRANSLATIONS[text]
      lang = 'zh'
    }
    const label = VERSION_GROUP_ZH[group] ?? group
    const last = rows[rows.length - 1]
    if (last && last.text === text && last.lang === lang) {
      last.versions = `${last.versions} · ${label}`
    } else {
      rows.push({ versions: label, text, lang })
    }
  }
  return rows
}

function pickEffect(d) {
  const zhEffects = (d.effect_entries ?? []).filter((e) => e.language?.name === 'zh-hans')
  const zhEffect = zhEffects[0]
  if (zhEffect?.short_effect) {
    return { effect: normalize(zhEffect.short_effect), effectLang: 'zh', effectSource: 'effect' }
  }
  if (zhEffect?.effect) {
    return { effect: normalize(zhEffect.effect), effectLang: 'zh', effectSource: 'effect' }
  }
  const zhFlavors = (d.flavor_text_entries ?? []).filter((e) => e.language?.name === 'zh-hans')
  if (zhFlavors.length) {
    const sv = zhFlavors.find((e) => e.version_group?.name === 'scarlet-violet')
    const pick = sv ?? zhFlavors[zhFlavors.length - 1]
    return { effect: normalize(pick.flavor_text), effectLang: 'zh', effectSource: 'flavor' }
  }
  const enEffect = (d.effect_entries ?? []).find((e) => e.language?.name === 'en')
  if (enEffect?.short_effect) {
    return { effect: normalize(enEffect.short_effect), effectLang: 'en', effectSource: 'effect' }
  }
  if (enEffect?.effect) {
    return { effect: normalize(enEffect.effect), effectLang: 'en', effectSource: 'effect' }
  }
  return { effect: null, effectLang: null, effectSource: null }
}

function toPinyin(zh) {
  if (!zh) return null
  // 全拼、无声调、连写（如 米立龙 -> mililong）
  return pinyinPro(zh, { toneType: 'none', type: 'array' }).join('')
}

async function main() {
  const cache = JSON.parse(await readFile(CACHE_FILE, 'utf8'))
  const cacheMove = cache.move ?? {}
  console.log(`[gen-move-details] cache move entries: ${Object.keys(cacheMove).length}`)

  console.log('[gen-move-details] fetching move list…')
  const list = await fetchJson(`${BASE}/move?limit=2000`)
  const moves = list.results
  console.log(`[gen-move-details] ${moves.length} moves on PokeAPI`)

  const out = {}
  const failed = []
  let done = 0
  const CONCURRENCY = 8
  let idx = 0
  async function worker() {
    while (idx < moves.length) {
      const m = moves[idx++]
      try {
        const d = await fetchJson(m.url)
        const zh = pickZhName(d.names)
        const flavors = groupFlavors(d.flavor_text_entries)
        out[m.name] = {
          zh,
          en: pickEnName(d.names, m.name),
          type: d.type?.name ?? null,
          category: d.damage_class?.name ?? null,
          power: d.power ?? null,
          accuracy: d.accuracy ?? null,
          pp: d.pp ?? null,
          priority: d.priority ?? 0,
          ...pickEffect(d),
          ...(flavors.length ? { flavors } : {}),
          pinyin: toPinyin(zh),
          statChanges: (d.stat_changes ?? []).map((s) => ({ stat: s.stat?.name, change: s.change })),
        }
      } catch (e) {
        failed.push(`${m.name}: ${e.message}`)
      }
      done++
      if (done % 200 === 0) console.log(`[gen-move-details] ${done}/${moves.length}`)
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))

  // 与缓存逐条比对 zh 名（PokeAPI 为准）
  const mismatches = []
  const missingInCache = []
  const noZh = []
  for (const [slug, entry] of Object.entries(out)) {
    if (!entry.zh) noZh.push(slug)
    if (!(slug in cacheMove)) missingInCache.push(slug)
    else if (cacheMove[slug] !== entry.zh) {
      mismatches.push({ slug, cache: cacheMove[slug], pokeapi: entry.zh })
    }
  }
  const staleInCache = Object.keys(cacheMove).filter((slug) => !(slug in out))

  const sorted = {}
  for (const slug of Object.keys(out).sort()) sorted[slug] = out[slug]
  await writeFile(OUT, JSON.stringify(sorted, null, 2) + '\n', 'utf8')

  const slugs = Object.keys(sorted)
  const withZh = slugs.filter((s) => sorted[s].zh)
  const withZhEffect = slugs.filter((s) => sorted[s].effectLang === 'zh')
  const withEnEffect = slugs.filter((s) => sorted[s].effectLang === 'en')
  const noEffect = slugs.filter((s) => !sorted[s].effect)
  const flavorSrc = slugs.filter((s) => sorted[s].effectSource === 'flavor')
  const effectSrc = slugs.filter((s) => sorted[s].effectSource === 'effect')
  const withStatChanges = slugs.filter((s) => (sorted[s].statChanges ?? []).length > 0)
  const withFlavors = slugs.filter((s) => (sorted[s].flavors ?? []).length > 0)
  const multiFlavor = slugs.filter((s) => (sorted[s].flavors ?? []).length > 1)
  const flavorRows = withFlavors.reduce((n, s) => n + sorted[s].flavors.length, 0)
  const flavorEnRows = withFlavors.reduce(
    (n, s) => n + sorted[s].flavors.filter((f) => f.lang === 'en').length,
    0,
  )

  console.log(`[gen-move-details] wrote ${OUT}`)
  console.log(`[gen-move-details] total=${slugs.length} withZhName=${withZh.length} withZhEffect=${withZhEffect.length} withEnFallback=${withEnEffect.length} effectSource=${effectSrc.length} flavorSource=${flavorSrc.length} noEffect=${noEffect.length} noZhName=${noZh.length} withStatChanges=${withStatChanges.length} failed=${failed.length}`)
  console.log(`[gen-move-details] withFlavors=${withFlavors.length} multiFlavorRows=${multiFlavor.length} flavorRows=${flavorRows} flavorEnRows=${flavorEnRows}`)
  console.log(`[gen-move-details] zhMismatchVsCache=${mismatches.length} missingInCache=${missingInCache.length} staleInCache=${staleInCache.length}`)
  console.log('[gen-move-details] EN_FALLBACK:', JSON.stringify(withEnEffect))
  console.log('[gen-move-details] NO_EFFECT:', JSON.stringify(noEffect))
  console.log('[gen-move-details] NO_ZH_NAME:', JSON.stringify(noZh))
  console.log('[gen-move-details] ZH_MISMATCH:', JSON.stringify(mismatches))
  console.log('[gen-move-details] MISSING_IN_CACHE:', JSON.stringify(missingInCache))
  console.log('[gen-move-details] STALE_IN_CACHE:', JSON.stringify(staleInCache))
  console.log('[gen-move-details] FAILED:', JSON.stringify(failed))
  if (failed.length) process.exitCode = 1
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
