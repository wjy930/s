/**
 * 中文名解析：种子优先，缺失时懒加载 PokeAPI。
 *
 * 种子：
 *  - src/data/seed/names.json（同步脚本生成）：上榜宝可梦 {slug, nameEn, nameZh, id}
 *  - src/data/seed/_zh-name-cache.json（同步脚本生成）：物种/道具/特性/性格/招式
 *    的中文名映射（slug → 中文名或 null），构建时已查过 PokeAPI。
 *  - src/data/seed/all-species-names.json（scripts/gen-all-species-names.mjs 生成）：
 *    全量宝可梦中文名 + 拼音（1025 个物种及全部形态 slug -> {zh, pinyin}），
 *    联想搜索的中文名与拼音都以它为准；日常同步脚本不写这个文件。
 * 三者都以 ?url 方式打包为静态资源，离线可用。
 * 种子里没有的名字才走 PokeAPI 实时查询，结果缓存在 localStorage。
 */

import namesUrl from '../data/seed/names.json?url'
import zhCacheUrl from '../data/seed/_zh-name-cache.json?url'
import allSpeciesNamesUrl from '../data/seed/all-species-names.json?url'
import { displayMoveName, getAllSpecies, importPinyin, importZhNames, rememberZhName } from './pokeapi'
import { DEX_MOVE_ZH, MOVE_ZH_CORRECTIONS } from './reference-data'

export interface RankedName {
  slug: string
  nameEn: string
  nameZh: string | null
  /** 全国图鉴编号。 */
  id: number
}

export type NameKind = 'species' | 'item' | 'ability' | 'nature' | 'move'

const LAZY_CACHE_KEY = 'pca:lazyNames'

let namesPromise: Promise<Map<string, RankedName>> | null = null
let dictPromise: Promise<Record<NameKind, Record<string, string | null>>> | null = null

async function loadRankedNames(): Promise<Map<string, RankedName>> {
  if (!namesPromise) {
    namesPromise = (async () => {
      const map = new Map<string, RankedName>()
      try {
        const res = await fetch(namesUrl)
        if (!res.ok) return map
        const data: unknown = await res.json()
        const list = (data as { pokemon?: unknown[] }).pokemon
        if (Array.isArray(list)) {
          for (const item of list) {
            const p = item as Partial<RankedName>
            if (typeof p.slug === 'string' && typeof p.id === 'number') {
              map.set(p.slug, {
                slug: p.slug,
                nameEn: typeof p.nameEn === 'string' ? p.nameEn : p.slug,
                nameZh: typeof p.nameZh === 'string' ? p.nameZh : null,
                id: p.id,
              })
            }
          }
        }
      } catch {
        // 种子不可用时返回空表，调用方用英文名兜底
      }
      return map
    })()
  }
  return namesPromise
}

/** 上榜宝可梦的中文名与图鉴编号（种子未覆盖时返回 undefined）。 */
export async function getRankedName(slug: string): Promise<RankedName | undefined> {
  const map = await loadRankedNames()
  return map.get(slug)
}

/** 种子字典的 key 是 slug（water-pledge），持久化映射的 key 是展示名
 * （Water Pledge）：并入前先转一道，查不到的展示名就永远对不上。 */
function toDisplayNames(map: Record<string, string | null>): Record<string, string | null> {
  const out: Record<string, string | null> = {}
  for (const [slug, zh] of Object.entries(map)) {
    if (typeof zh === 'string' && zh) out[displayMoveName(slug)] = zh
  }
  return out
}

/** 全量中文名 + 拼音表（all-species-names.json）：覆盖全部 1025 个物种及形态，
 * 联想搜索从此不再有只剩英文的宝可梦。只补缺失项，不覆盖已有值。
 * 拉一次并缓存：loadSeedNames 每次调用都重新拉取是 v1.3.4 之前联想卡顿的
 * 原因之一（见 loadAllSpeciesNamesOnce 注释）。 */
let allSpeciesNamesPromise: Promise<void> | null = null
function loadAllSpeciesNamesOnce(): Promise<void> {
  if (!allSpeciesNamesPromise) {
    allSpeciesNamesPromise = (async () => {
      try {
        const res = await fetch(allSpeciesNamesUrl)
        if (res.ok) {
          const data = (await res.json()) as {
            names?: Record<string, { zh?: string; pinyin?: string }>
          }
          const zhPart: Record<string, string | null> = {}
          const pyPart: Record<string, string> = {}
          for (const [slug, v] of Object.entries(data.names ?? {})) {
            if (v?.zh) zhPart[slug] = v.zh
            if (v?.pinyin) pyPart[slug] = v.pinyin
          }
          importZhNames(zhPart)
          importPinyin(pyPart)
        }
      } catch {
        // 种子不可用时联想回落到原有映射
      }
    })()
  }
  return allSpeciesNamesPromise
}

/** 预热种子中文名与中文名字典（页签挂载时调用一次）。 */
export async function loadSeedNames(): Promise<void> {
  const ranked = await loadRankedNames()
  const dict = await loadDict()
  // 种子字典并入图鉴的持久化中文名映射，世代网格不用再逐个请求 PokeAPI 补名。
  importZhNames(dict.species)
  // 招式 / 特性中文名也并入同一张映射（v1.0.13 根因修复）：
  // 之前只并入了 species，习得表列表行用的 knownZhName() 只能命中写死的
  // 202 招核心表 + 52 条 DEX_MOVE_ZH 补丁，种子字典 move 一节（938 条）
  // 从来没进过映射；详情卡走实时 PokeAPI 查询所以中文是对的，列表行就
  // 显示英文——两边用的根本不是同一份映射。补齐后列表行与详情卡同源。
  // DEX_MOVE_ZH 先并入：Inferno 在 PokeAPI 里错写成“烈火深渊”，官方译名
  // 是“炼狱”，补丁优先（importZhNames 只补缺失项，不覆盖已有值）。
  importZhNames(DEX_MOVE_ZH)
  importZhNames(toDisplayNames(dict.move))
  importZhNames(toDisplayNames(dict.ability))
  // 上榜宝可梦中文名（names.json）同样并入：搜索联想与快捷 chips 用同一张
  // 映射——字典（_zh-name-cache.json）只覆盖同步时遇到过的物种，吃吼霸 /
  // 米立龙这类只在 names.json 里的名字否则搜不到。只补缺失项，不覆盖字典值。
  const rankedZh: Record<string, string | null> = {}
  for (const [slug, entry] of ranked) {
    if (entry.nameZh) rankedZh[slug] = entry.nameZh
  }
  importZhNames(rankedZh)
  // 全量中文名 + 拼音表只拉一次并入（v1.3.4）：之前 loadSeedNames 每次调用
  // 都重新拉 all-species-names.json（116KB）再解析、再并入 1400 多条，
  // 联想搜索每敲一个字就重复跑一遍；现在第一次拉完缓存，后面只等同一个 promise。
  await loadAllSpeciesNamesOnce()
  // 官方名纠错（MOVE_ZH_CORRECTIONS，v1.3.0）：种子/PokeAPI zh-hans 里个别招式
  // 中文名错用台版旧名（如 Will-O-Wisp“磷火”），早年版本已持久化进映射；
  // importZhNames 只补缺失项，覆盖不掉旧值，这里强制写回，修好老用户本地映射。
  // rememberZhName 值相等时不写盘，修好后不再重复写入。
  for (const [slug, zh] of Object.entries(MOVE_ZH_CORRECTIONS)) {
    rememberZhName(displayMoveName(slug), zh)
  }
}

async function loadDict(): Promise<Record<NameKind, Record<string, string | null>>> {
  if (!dictPromise) {
    dictPromise = (async () => {
      const empty: Record<NameKind, Record<string, string | null>> = {
        species: {},
        item: {},
        ability: {},
        nature: {},
        move: {},
      }
      try {
        const res = await fetch(zhCacheUrl)
        if (!res.ok) return empty
        const data: unknown = await res.json()
        if (data && typeof data === 'object') {
          const d = data as Record<string, Record<string, string | null>>
          for (const k of Object.keys(empty) as NameKind[]) {
            if (d[k] && typeof d[k] === 'object') empty[k] = d[k]
          }
        }
      } catch {
        // 字典不可用时返回空表
      }
      return empty
    })()
  }
  return dictPromise
}

function slugifyEnglish(name: string): string {
  return name
    .toLowerCase()
    .replace(/[’']/g, '')
    // 与 pokeapi.ts 的 toSlug 同理：横线原样保留，Z 招式 '--physical' /
    // '--special' 这类双横线 slug 不能压成单横线（v1.2.7）。
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function readLazyCache(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LAZY_CACHE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
  } catch {
    return {}
  }
}

function writeLazyCache(key: string, zh: string): void {
  try {
    const cache = readLazyCache()
    cache[key] = zh
    localStorage.setItem(LAZY_CACHE_KEY, JSON.stringify(cache))
  } catch {
    // 存储满 / 隐私模式：静默失败
  }
}

const POKEAPI_KIND_PATH: Record<NameKind, string> = {
  species: 'pokemon-species',
  item: 'item',
  ability: 'ability',
  nature: 'nature',
  move: 'move',
}

/**
 * 查一个英文名的中文名：种子字典 → localStorage 懒缓存 → PokeAPI。
 * 查不到返回英文原文。PokeAPI 查询失败不缓存、不抛错。
 */
export async function zhFor(kind: NameKind, enName: string): Promise<string> {
  const slug = slugifyEnglish(enName)
  if (!slug) return enName
  const dict = await loadDict()
  if (slug in dict[kind]) {
    const hit = dict[kind][slug]
    if (hit) return hit
    // 种子已确认无中文名：直接返回原文，不再请求
    return enName
  }
  const lazyKey = `${kind}:${slug}`
  const lazy = readLazyCache()
  if (lazy[lazyKey]) return lazy[lazyKey]
  try {
    const res = await fetch(`https://pokeapi.co/api/v2/${POKEAPI_KIND_PATH[kind]}/${slug}`)
    if (!res.ok) return enName
    const data: unknown = await res.json()
    const names = (data as { names?: Array<{ name: string; language: { name: string } }> }).names
    const hit = Array.isArray(names)
      ? names.find((n) => n.language?.name.toLowerCase() === 'zh-hans')
      : undefined
    if (hit) {
      writeLazyCache(lazyKey, hit.name)
      return hit.name
    }
  } catch {
    // 离线 / CORS 失败：返回原文
  }
  return enName
}

/**
 * 批量解析中文名（并发 4），按输入顺序返回结果。
 * 用于详情面板一次性解析多个招式/道具/特性名。
 */
export async function zhForMany(
  items: Array<{ kind: NameKind; en: string }>,
): Promise<string[]> {
  const results: string[] = new Array(items.length)
  let index = 0
  const workers = Array.from({ length: Math.min(4, items.length) }, async () => {
    while (index < items.length) {
      const i = index++
      results[i] = await zhFor(items[i].kind, items[i].en)
    }
  })
  await Promise.all(workers)
  return results
}

/* ------------------------------------------------------------------ */
/* 队员名 → 图鉴目标（v1.1.2：队伍页点队员跳图鉴详情）                     */
/* ------------------------------------------------------------------ */

/** 队伍配置里的形态中文名 → PokeAPI 形态后缀。 */
const FORM_SUFFIX: Record<string, string> = {
  '超级进化': '-mega',
  '超级进化X': '-mega-x',
  '超级进化Y': '-mega-y',
  '超级进化Z': '-mega-z',
  '洗翠的样子': '-hisui',
  '雄性': '-male',
  '雌性': '-female',
}

/**
 * 地区形态后缀：PokeAPI 里地区形态是基础物种的 variety（不是独立物种，
 * 如 pokemon-species/arcanine-hisui 404、宝可梦条目的 species 是 arcanine），
 * 解析时保留全名、由详情层回落处理；剥掉后缀最终也指向同一物种，
 * 这里不剥是为了让跳转携带完整的形态信息。
 */
const REGIONAL_SUFFIXES = new Set(['hisui', 'galar', 'alola', 'paldea'])

/**
 * 展示名里带的形态后缀（按长度降序，免得 '-mega' 先截断 '-mega-x'）。
 * 如 "Arcanine Hisui" → arcanine-hisui，"Basculegion Female" → basculegion-female。
 */
const VARIETY_SUFFIXES = [
  'paldea-aqua-breed',
  'paldea-blaze-breed',
  'paldea-combat-breed',
  'rapid-strike',
  'single-strike',
  'white-striped',
  'blue-striped',
  'red-striped',
  'low-key',
  'amped',
  'stretchy',
  'curly',
  'droopy',
  'dawn-wings',
  'dusk-mane',
  'battle-bond',
  'hisui',
  'galar',
  'alola',
  'paldea',
  'female',
  'male',
  'dusk',
  'midnight',
  'frost',
  'heat',
  'wash',
  'fan',
  'mow',
  'therian',
  'incarnate',
  'mega-z',
  'mega-x',
  'mega-y',
  'mega',
  'gmax',
  'origin',
  'altered',
  'sky',
  'land',
  'zen',
  'school',
  'solo',
  'attack',
  'defense',
  'speed',
  'hero',
  'totem',
  'unbound',
  'confined',
  'aria',
  'pirouette',
  'ash',
  'eternal',
  'crowned',
]

export interface DexTarget {
  /** PokeAPI 种族 slug（如 arcanine）。 */
  speciesSlug: string
  /** 形态 key（宝可梦名，如 arcanine-hisui）；无形态时省略，详情页用默认形态。 */
  formKey?: string
}

/**
 * 队员展示名 + 形态中文名 → 图鉴目标。
 * 种子上榜表（离线，覆盖 98% 队员）优先；种子里没有的走全量物种表
 * （一次网络请求、内存缓存；精确匹配，或种族名是最长前缀匹配）。
 * 解析不到返回 null（调用方不跳转，不显示坏链接）。
 */
export async function resolveDexTarget(
  speciesEn: string,
  formZh?: string,
): Promise<DexTarget | null> {
  const slug = slugifyEnglish(speciesEn)
  if (!slug) return null
  const formSuffix = formZh ? FORM_SUFFIX[formZh] : undefined
  // 1) 展示名本身就是种族（如 Rillaboom、Charizard）。
  if (await getRankedName(slug)) {
    // 但形态 slug 也进了上榜表（如 tatsugiri-stretchy）：它是形态不是物种，
    // 物种取剥掉后缀的 base，形态 key 仍是展示名本身（+ 形态中文名后缀）。
    // 地区形态保留全名（见 REGIONAL_SUFFIXES 说明）。
    for (const suf of VARIETY_SUFFIXES) {
      if (REGIONAL_SUFFIXES.has(suf)) continue
      if (slug.endsWith(`-${suf}`)) {
        const base = slug.slice(0, slug.length - suf.length - 1)
        if (base && (await getRankedName(base))) {
          return { speciesSlug: base, formKey: formSuffix ? slug + formSuffix : slug }
        }
      }
    }
    return {
      speciesSlug: slug,
      formKey: formSuffix ? slug + formSuffix : undefined,
    }
  }
  // 2) 展示名带形态后缀：剥掉后缀再查种子，形态 key 就是展示名本身。
  // 地区后缀不剥（保留全名走详情层回落）。
  for (const suf of VARIETY_SUFFIXES) {
    if (REGIONAL_SUFFIXES.has(suf)) continue
    if (slug.endsWith(`-${suf}`)) {
      const base = slug.slice(0, slug.length - suf.length - 1)
      if (base && (await getRankedName(base))) {
        return { speciesSlug: base, formKey: formSuffix ? base + formSuffix : slug }
      }
    }
  }
  // 3) 全量物种表兜底（Sirfetch'd、Vivillon、Maushold 等未上榜的）。
  try {
    const all = await getAllSpecies()
    const exact = all.find((s) => s.nameEn === slug)
    if (exact) {
      return {
        speciesSlug: slug,
        formKey: formSuffix ? slug + formSuffix : undefined,
      }
    }
    let best: string | null = null
    for (const s of all) {
      if (slug.startsWith(`${s.nameEn}-`) && (!best || s.nameEn.length > best.length)) {
        best = s.nameEn
      }
    }
    if (best) {
      return { speciesSlug: best, formKey: formSuffix ? best + formSuffix : slug }
    }
  } catch {
    // 网络失败：解析不到就不跳
  }
  return null
}
