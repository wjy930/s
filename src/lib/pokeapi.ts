/**
 * PokeAPI 客户端 — 图鉴 / 计算器共用，直接浏览器 fetch（CORS *）。
 * 依据：docs/data-sources.md（2026-12-04 实测）。
 *
 * - 基础 URL https://pokeapi.co/api/v2/，无需 key，只 GET。
 * - 积极缓存：内存 + localStorage，TTL 24 小时；并发上限 4（PokeAPI
 *   要求缓存与低并发，违规可能被封 IP）。
 * - 中文名取自各资源的 names[]，语言码是小写的 'zh-hans'（不是 'zh-Hans'）。
 * - 习得表是主系列游戏的习得表（PokeAPI 没有 Champions 版本组），
 *   绝不能说成“可在宝冠军学会”——调用方必须在界面标注。
 */

import { CHAMPIONS_CORE_MOVE_ZH, TYPE_ZH } from './reference-data'
import { bestNameTier } from './search'
import dexSpritesUrl from '../data/seed/dex-sprites.json?url'
import moveDetailsUrl from '../data/seed/move-details.json?url'
import abilityDetailsUrl from '../data/seed/ability-details.json?url'

const BASE = 'https://pokeapi.co/api/v2'
const CACHE_TTL_MS = 24 * 60 * 60 * 1000
const CACHE_KEY = 'pca:pokeapi-cache:v1'
const ZH_NAMES_KEY = 'pca:zh-names:v1'
const MAX_CONCURRENT = 4

/* ------------------------------------------------------------------ */
/* 并发限制 + 缓存                                                       */
/* ------------------------------------------------------------------ */

let active = 0
/** 等待队列：priority 越小越优先（0=前台交互，1=后台补名）。 */
const queue: Array<{ run: () => void; priority: number }> = []

function acquire(priority = 0): Promise<void> {
  if (active < MAX_CONCURRENT) {
    active++
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    queue.push({
      run: () => {
        active++
        resolve()
      },
      priority,
    })
  })
}

function release(): void {
  active--
  // 前台请求优先：取优先级最小的等待者；同优先级按先进先出。
  let idx = 0
  for (let i = 1; i < queue.length; i++) {
    if (queue[i].priority < queue[idx].priority) idx = i
  }
  const next = queue.splice(idx, 1)[0]
  if (next) next.run()
}

interface CacheEntry {
  t: number
  data: unknown
}

const memoryCache = new Map<string, CacheEntry>()

function readDiskCache(): Record<string, CacheEntry> {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, CacheEntry>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

let diskCache: Record<string, CacheEntry> | null = null

function writeDiskCache(url: string, entry: CacheEntry): void {
  // 只持久化小响应（种族 / 招式 / 世代 / 特性）；宝可梦本体只放内存。
  if (
    !url.includes('/pokemon-species/') &&
    !url.includes('/move/') &&
    !url.includes('/generation') &&
    !url.includes('/ability/')
  ) {
    return
  }
  try {
    if (!diskCache) diskCache = readDiskCache()
    diskCache[url] = entry
    localStorage.setItem(CACHE_KEY, JSON.stringify(diskCache))
  } catch {
    // 配额满：清掉磁盘缓存后重试一次，仍失败就只用内存。
    try {
      localStorage.removeItem(CACHE_KEY)
      diskCache = { [url]: entry }
      localStorage.setItem(CACHE_KEY, JSON.stringify(diskCache))
    } catch {
      diskCache = {}
    }
  }
}

async function fetchJson<T>(url: string, opts?: { background?: boolean }): Promise<T> {
  const now = Date.now()
  const mem = memoryCache.get(url)
  if (mem && now - mem.t < CACHE_TTL_MS) return mem.data as T
  if (!diskCache) diskCache = readDiskCache()
  const disk = diskCache[url]
  if (disk && now - disk.t < CACHE_TTL_MS) {
    memoryCache.set(url, disk)
    return disk.data as T
  }
  // 后台补名用低优先级：前台交互（开详情、联想搜索）的请求插队先行，
  // 避免后台上百个补名请求把前台请求堵在队列后。
  await acquire(opts?.background ? 1 : 0)
  try {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`PokeAPI ${res.status}: ${url}`)
    const data = (await res.json()) as T
    const entry: CacheEntry = { t: now, data }
    memoryCache.set(url, entry)
    writeDiskCache(url, entry)
    return data
  } finally {
    release()
  }
}

/* ------------------------------------------------------------------ */
/* 中文名映射（持久化）                                                   */
/* ------------------------------------------------------------------ */

let zhMap: Record<string, string> | null = null

function getZhMap(): Record<string, string> {
  if (!zhMap) {
    try {
      zhMap = (JSON.parse(localStorage.getItem(ZH_NAMES_KEY) ?? '{}') ?? {}) as Record<
        string,
        string
      >
    } catch {
      zhMap = {}
    }
  }
  return zhMap
}

export function rememberZhName(nameEn: string, nameZh: string): void {
  const map = getZhMap()
  if (map[nameEn] === nameZh) return
  map[nameEn] = nameZh
  try {
    localStorage.setItem(ZH_NAMES_KEY, JSON.stringify(map))
  } catch {
    // 静默失败
  }
}

export function knownZhName(nameEn: string): string | undefined {
  return getZhMap()[nameEn] ?? CHAMPIONS_CORE_MOVE_ZH[nameEn]
}

/** 把种子中文名映射并入持久化映射（只补缺失项，一次持久化）。 */
export function importZhNames(map: Record<string, string | null>): void {
  const zhMap = getZhMap()
  let changed = false
  for (const [k, v] of Object.entries(map)) {
    if (typeof v === 'string' && v && !zhMap[k]) {
      zhMap[k] = v
      changed = true
    }
  }
  if (changed) {
    try {
      localStorage.setItem(ZH_NAMES_KEY, JSON.stringify(zhMap))
    } catch {
      /* 静默失败 */
    }
  }
}

/** 中文名拼音映射（slug -> 全拼，如 米立龙 -> mililong），仅内存，不持久化。 */
let pinyinMap: Record<string, string> | null = null

function getPinyinMap(): Record<string, string> {
  if (!pinyinMap) pinyinMap = {}
  return pinyinMap
}

/** 把种子拼音表并入内存映射（只补缺失项）。 */
export function importPinyin(map: Record<string, string>): void {
  const m = getPinyinMap()
  for (const [k, v] of Object.entries(map)) {
    if (typeof v === 'string' && v && !m[k]) m[k] = v
  }
}

export function knownPinyin(slug: string): string | undefined {
  return getPinyinMap()[slug]
}

/** 从 names[] 取中文名（优先 zh-hans，其次 zh-hant）。 */
export function pickZhName(
  names: Array<{ name: string; language: { name: string } }> | undefined,
): string | undefined {
  if (!names) return undefined
  return (
    names.find((n) => n.language.name === 'zh-hans')?.name ??
    names.find((n) => n.language.name === 'zh-hant')?.name
  )
}

export function toSlug(nameEn: string): string {
  return nameEn
    .toLowerCase()
    .replace(/['’.]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

/* ------------------------------------------------------------------ */
/* 原始 API 形状（只取用到的字段）                                         */
/* ------------------------------------------------------------------ */

interface ApiNamed {
  name: string
  url: string
}

interface ApiNameEntry {
  name: string
  language: ApiNamed
}

interface ApiSprites {
  front_default: string | null
  front_shiny: string | null
  other?: {
    'official-artwork'?: {
      front_default: string | null
      front_shiny: string | null
    }
  }
}

interface ApiPokemon {
  id: number
  name: string
  height: number
  weight: number
  types: Array<{ type: ApiNamed }>
  stats: Array<{ base_stat: number; stat: ApiNamed }>
  abilities: Array<{ ability: ApiNamed; is_hidden: boolean }>
  sprites: ApiSprites
  moves: Array<{
    move: ApiNamed
    version_group_details: Array<{
      level_learned_at: number
      move_learn_method: ApiNamed
      version_group: ApiNamed
    }>
  }>
}

interface ApiSpecies {
  id: number
  name: string
  names: ApiNameEntry[]
  genera?: Array<{ genus: string; language: ApiNamed }>
  varieties: Array<{ is_default: boolean; pokemon: ApiNamed }>
}

interface ApiMove {
  name: string
  names: ApiNameEntry[]
  power: number | null
  accuracy: number | null
  pp: number | null
  priority: number
  type: ApiNamed
  damage_class: ApiNamed
  stat_changes: Array<{ change: number; stat: ApiNamed }>
  effect_entries: Array<{ effect: string; language: ApiNamed }>
  flavor_text_entries: Array<{
    flavor_text: string
    language: ApiNamed
    version_group: ApiNamed
  }>
}

interface ApiAbility {
  name: string
  names: ApiNameEntry[]
  effect_entries: Array<{ effect: string; language: ApiNamed }>
  flavor_text_entries: Array<{
    flavor_text: string
    language: ApiNamed
    version_group: ApiNamed
  }>
}

interface ApiGeneration {
  id: number
  name: string
  main_region: ApiNamed
  pokemon_species: ApiNamed[]
}

/* ------------------------------------------------------------------ */
/* 世代                                                                  */
/* ------------------------------------------------------------------ */

export interface GenerationInfo {
  id: number
  nameEn: string
  labelZh: string
  regionEn: string
  count: number
}

export const GENERATION_LABELS: Record<number, string> = {
  1: '第一世代 · 关都',
  2: '第二世代 · 城都',
  3: '第三世代 · 丰缘',
  4: '第四世代 · 神奥',
  5: '第五世代 · 合众',
  6: '第六世代 · 卡洛斯',
  7: '第七世代 · 阿罗拉',
  8: '第八世代 · 伽勒尔 / 洗翠',
  9: '第九世代 · 帕底亚',
}

export async function getGenerations(): Promise<GenerationInfo[]> {
  const list = await fetchJson<{ results: ApiNamed[] }>(`${BASE}/generation/`)
  const gens = await Promise.all(
    list.results.map(async (g) => {
      const detail = await fetchJson<ApiGeneration>(g.url)
      const id = detail.id
      return {
        id,
        nameEn: detail.name,
        labelZh: GENERATION_LABELS[id] ?? detail.name,
        regionEn: detail.main_region.name,
        count: detail.pokemon_species.length,
      }
    }),
  )
  return gens.sort((a, b) => a.id - b.id)
}

export interface SpeciesListItem {
  id: number
  nameEn: string
  nameZh?: string
  sprite: string
  /** 网格缩略图加载失败时的全尺寸官方原画（无官方原画时为空）。 */
  spriteFull?: string
}

function idFromUrl(url: string): number {
  const parts = url.split('/').filter(Boolean)
  return Number(parts[parts.length - 1])
}

/**
 * 把 PokeAPI 返回的 raw.githubusercontent.com 精灵图地址改写到 jsDelivr CDN。
 * 同一份文件，jsDelivr 在国内访问更稳、更快；改写失败时原样返回。
 */
export function toJsDelivr(url: string): string {
  return url.replace(
    'https://raw.githubusercontent.com/PokeAPI/sprites/master/',
    'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/',
  )
}

export function spriteUrl(id: number): string {
  return `https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/${id}.png`
}

/** 图鉴网格官方原画（other/official-artwork，475px，与详情页大图同种）。 */
export function dexArtworkUrl(id: number): string {
  return `https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/other/official-artwork/${id}.png`
}

/**
 * 网格缩略图：PokeAPI 官方原画 475px（other/official-artwork，jsDelivr CDN，
 * 与详情页大图同种）。用户明确要官方原画 look，宁愿慢点也不要 96px 像素图
 * （v1.0.10 的像素图提速已回退）。原画单张约 118KB，151 只一页冷加载要
 * 几秒；第二次打开走 Service Worker 图片缓存（public/sw.js，cache-first），
 * 基本秒出。加载失败时网格 onerror 回落到 96px 经典精灵图。
 * （曾试过 weserv 下采样 96px 官方原画：冷缓存要现算，首屏反而更慢且超时，
 *  已弃用；见 dex-perf-after / after2 实测。）
 */

let dexArtworkIdsPromise: Promise<Set<number>> | null = null

/** 有官方原画的图鉴编号集合（构建时逐个验证 200 才收录，见 scripts/resolve-dex-sprites.mjs）。
 * 加载失败时返回空集，网格全回落像素图，绝不凭空拼地址。 */
function loadDexArtworkIds(): Promise<Set<number>> {
  if (!dexArtworkIdsPromise) {
    dexArtworkIdsPromise = (async () => {
      try {
        const res = await fetch(dexSpritesUrl)
        if (!res.ok) return new Set<number>()
        const data: unknown = await res.json()
        const ids = (data as { artworkIds?: unknown }).artworkIds
        return new Set(
          Array.isArray(ids) ? ids.filter((n): n is number => typeof n === 'number') : [],
        )
      } catch {
        return new Set<number>()
      }
    })()
  }
  return dexArtworkIdsPromise
}

/**
 * 取某一世代的宝可梦列表（只 1 次请求；中文名取自本地映射，缺失的留空、后台再补）。
 * 网格先渲染，再用 fillSpeciesZhNames 在后台逐个补名，避免冷启动时 ~150 个
 * /pokemon-species/ 请求把开世代拖到 20 秒。
 */
export async function getGenerationSpeciesList(genId: number): Promise<SpeciesListItem[]> {
  const [gen, artwork] = await Promise.all([
    fetchJson<ApiGeneration>(`${BASE}/generation/${genId}/`),
    loadDexArtworkIds(),
  ])
  const map = getZhMap()
  return gen.pokemon_species
    .map((s) => {
      const id = idFromUrl(s.url)
      const hasArtwork = artwork.has(id)
      return {
        id,
        nameEn: s.name,
        nameZh: map[s.name],
        // 网格用官方原画 475px（约 118KB）；无原画的回落 96px 经典精灵图。
        // 失败时网格 onerror 再回落一级（见 dex.ts __dexImgFallback）。
        sprite: hasArtwork ? dexArtworkUrl(id) : spriteUrl(id),
        spriteFull: hasArtwork ? spriteUrl(id) : '',
      }
    })
    .sort((a, b) => a.id - b.id)
}

/** 后台补齐列表里缺失的中文名（每补一个调一次 onFilled；并发走 fetchJson 的限流器）。 */
export async function fillSpeciesZhNames(
  items: SpeciesListItem[],
  onFilled?: (item: SpeciesListItem) => void,
): Promise<void> {
  const missing = items.filter((i) => !i.nameZh)
  if (missing.length === 0) return
  await Promise.all(
    missing.map(async (item) => {
      try {
        const species = await fetchJson<ApiSpecies>(`${BASE}/pokemon-species/${item.id}/`, {
          background: true,
        })
        const zh = pickZhName(species.names)
        if (zh) {
          item.nameZh = zh
          rememberZhName(item.nameEn, zh)
          onFilled?.(item)
        }
      } catch {
        /* 缺失的名字保持英文兜底 */
      }
    }),
  )
}

/* ------------------------------------------------------------------ */
/* 全量宝可梦索引（单字联想用）                                           */
/* ------------------------------------------------------------------ */

let allSpeciesCache: SpeciesListItem[] | null = null

export async function getAllSpecies(): Promise<SpeciesListItem[]> {
  if (allSpeciesCache) return allSpeciesCache
  const list = await fetchJson<{ count: number; results: ApiNamed[] }>(
    `${BASE}/pokemon-species?limit=2000`,
  )
  allSpeciesCache = list.results.map((s) => ({
    id: idFromUrl(s.url),
    nameEn: s.name,
    nameZh: getZhMap()[s.name],
    sprite: spriteUrl(idFromUrl(s.url)),
  }))
  return allSpeciesCache
}

/**
 * 单字联想：前缀 > 连续包含 > 跳字子序列（见 src/lib/search.ts）。
 * 中文名只在已加载过（浏览过对应世代或查过详情）时才有，
 * 未加载的以英文名匹配。
 */
export async function searchSpeciesCandidates(
  query: string,
  limit = 8,
): Promise<SpeciesListItem[]> {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const all = await getAllSpecies()
  const map = getZhMap()
  const starts: SpeciesListItem[] = []
  const contains: SpeciesListItem[] = []
  const subseq: SpeciesListItem[] = []
  for (const item of all) {
    const zh = map[item.nameEn]
    const tier = bestNameTier(q, zh, item.nameEn, knownPinyin(item.nameEn))
    if (tier < 0) continue
    const entry = { ...item, nameZh: zh }
    if (tier === 0) starts.push(entry)
    else if (tier === 1) contains.push(entry)
    else subseq.push(entry)
  }
  return [...starts, ...contains, ...subseq].slice(0, limit)
}

/* ------------------------------------------------------------------ */
/* 宝可梦详情（含形态）                                                   */
/* ------------------------------------------------------------------ */

export interface DexAbility {
  /** PokeAPI slug（intimidate），查特性详情种子表 / 实时接口都用它。 */
  slug: string
  nameEn: string
  nameZh?: string
  isHidden: boolean
}

export interface LearnsetGroup {
  methodZh: string
  methodEn: string
  entries: Array<{ moveEn: string; moveZh?: string; level?: number }>
}

export interface DexFormData {
  key: string
  /** 形态中文标签：通常 / 超级进化 / 超级进化 X / 超级进化 Y / 超级进化 Z / 极巨化 … */
  labelZh: string
  isMega: boolean
  pokemonId: number
  /** 身高（米）、体重（千克），PokeAPI 原值分别为分米 / 百克。 */
  heightM: number
  weightKg: number
  types: string[]
  baseStats: { hp: number; atk: number; def: number; spa: number; spd: number; spe: number }
  abilities: DexAbility[]
  sprite: string
  shinySprite: string
  hasShiny: boolean
  /** 该形态的习得表（主系列；调用方必须标注来源）。 */
  learnset: LearnsetGroup[]
  versionGroupZh: string
}

export interface DexDetail {
  id: number
  nameEn: string
  nameZh?: string
  genusZh?: string
  forms: DexFormData[]
  defaultFormKey: string
}

const METHOD_ZH: Record<string, string> = {
  'level-up': '升级',
  machine: '招式学习器',
  egg: '蛋招式',
  tutor: '教授招式',
  'form-change': '形态变化',
  'light-ball-egg': '蛋招式',
  'stadium-surfing-pikachu': '特殊',
  'unique': '特殊',
}

/** 版本组由新到旧；取宝可梦出现过的最新一组作为“最新登场作品”。 */
const VERSION_GROUP_ORDER = [
  'scarlet-violet',
  'sword-shield',
  'ultra-sun-ultra-moon',
  'sun-moon',
  'lets-go-pikachu-lets-go-eevee',
  'x-y',
  'omega-ruby-alpha-sapphire',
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

const VERSION_GROUP_ZH: Record<string, string> = {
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
}

function buildLearnset(
  moves: ApiPokemon['moves'],
): { groups: LearnsetGroup[]; versionGroupZh: string } {
  // 找出该宝可梦出现过的最新版本组
  let bestIdx = Number.POSITIVE_INFINITY
  let bestGroup = ''
  for (const m of moves) {
    for (const d of m.version_group_details) {
      const idx = VERSION_GROUP_ORDER.indexOf(d.version_group.name)
      if (idx !== -1 && idx < bestIdx) {
        bestIdx = idx
        bestGroup = d.version_group.name
      }
    }
  }
  const groupsMap = new Map<string, LearnsetGroup>()
  for (const m of moves) {
    const details = m.version_group_details.filter(
      (d) => d.version_group.name === bestGroup,
    )
    if (details.length === 0) continue
    // 同一招式在同一版本组可能有多个习得方式，全部保留
    for (const d of details) {
      const methodEn = d.move_learn_method.name
      const methodZh = METHOD_ZH[methodEn] ?? methodEn
      let group = groupsMap.get(methodEn)
      if (!group) {
        group = { methodZh, methodEn, entries: [] }
        groupsMap.set(methodEn, group)
      }
      const moveZh = knownZhName(displayMoveName(m.move.name))
      group.entries.push({
        moveEn: displayMoveName(m.move.name),
        moveZh,
        level: methodEn === 'level-up' ? d.level_learned_at : undefined,
      })
    }
  }
  const groups = [...groupsMap.values()].map((g) => {
    // 同一招式只留一条：取最早学会的级别（Lv.0 为进化时学会）。
    // 同一版本组内同一招式可能出现多个级别（如究极日月里火花 Lv.1 和 Lv.7），
    // 跨版本绝不合并——版本已在上面按 bestGroup 过滤过。
    const byMove = new Map<string, (typeof g.entries)[number]>()
    for (const e of g.entries) {
      const prev = byMove.get(e.moveEn)
      if (!prev) {
        byMove.set(e.moveEn, e)
        continue
      }
      const lv = e.level ?? Number.POSITIVE_INFINITY
      const prevLv = prev.level ?? Number.POSITIVE_INFINITY
      if (lv < prevLv) byMove.set(e.moveEn, e)
    }
    const entries = [...byMove.values()].sort(
      (a, b) => (a.level ?? 999) - (b.level ?? 999) || a.moveEn.localeCompare(b.moveEn),
    )
    return { ...g, entries }
  })
  // 升级排最前，其次招式学习器
  const order = ['level-up', 'machine', 'tutor', 'egg']
  groups.sort(
    (a, b) => (order.indexOf(a.methodEn) + 100) % 100 - ((order.indexOf(b.methodEn) + 100) % 100),
  )
  return { groups, versionGroupZh: VERSION_GROUP_ZH[bestGroup] ?? bestGroup }
}

/** PokeAPI 招式 slug 转展示英文名（wood-hammer → Wood Hammer 近似；详情以 move 接口为准）。 */
export function displayMoveName(slug: string): string {
  return slug
    .split('-')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ')
}

function formLabelZh(varietyName: string, baseName: string): { labelZh: string; isMega: boolean } {
  const suffix = varietyName.slice(baseName.length)
  if (suffix === '') return { labelZh: '通常', isMega: false }
  if (suffix === '-mega') return { labelZh: '超级进化', isMega: true }
  if (suffix === '-mega-x') return { labelZh: '超级进化 X', isMega: true }
  if (suffix === '-mega-y') return { labelZh: '超级进化 Y', isMega: true }
  if (suffix === '-mega-z') return { labelZh: '超级进化 Z', isMega: true }
  if (suffix === '-gmax') return { labelZh: '极巨化', isMega: false }
  const key = suffix.replace(/^-/, '')
  // 超级进化组合：curly-mega -> 卷缩的样子（超级进化）
  if (key.endsWith('-mega')) {
    const base = key.slice(0, -'-mega'.length)
    const baseZh = translateFormSuffix(base, baseName)
    if (baseZh) return { labelZh: `${baseZh}（超级进化）`, isMega: true }
    return { labelZh: `${base.replace(/-/g, ' ')}（超级进化）`, isMega: true }
  }
  const zh = translateFormSuffix(key, baseName)
  if (zh) return { labelZh: zh, isMega: false }
  return { labelZh: key.replace(/-/g, ' '), isMega: false }
}

/**
 * 形态后缀 → 中文（官方译名）。PokeAPI 的形态名只有英文，中文须按官方译名手填；
 * 未覆盖到的后缀回落成英文 slug（与旧行为一致），不要编造。
 * 注：谜拟丘 busted = 现形的样子、disguised = 化形的样子（神奇宝贝百科 / PokéPC 核实）。
 */
const FORM_SUFFIX_ZH: Record<string, string> = {
  // 米立龙
  curly: '卷缩的样子',
  droopy: '低垂的样子',
  stretchy: '挺直的样子',
  // 虫宝包蓑衣
  plant: '草木蓑衣',
  sandy: '砂土蓑衣',
  trash: '垃圾蓑衣',
  // 飘浮泡泡
  sunny: '太阳的样子',
  rainy: '雨水的样子',
  snowy: '雪云的样子',
  // 代欧奇希斯
  attack: '攻击形态',
  defense: '防御形态',
  speed: '速度形态',
  // 灵兽 / 化身
  therian: '灵兽形态',
  incarnate: '化身形态',
  // 凯路迪欧
  ordinary: '平时样子',
  resolute: '觉悟的样子',
  // 美洛耶塔
  aria: '声乐形态',
  pirouette: '舞步形态',
  // 坚盾剑怪
  shield: '盾形态',
  blade: '剑形态',
  // 花舞鸟
  baile: '热辣热辣风格',
  'pom-pom': '啪滋啪滋风格',
  pau: '呼拉呼拉风格',
  sensu: '呣呣风格',
  // 鬃岩狼人
  midday: '白昼的样子',
  midnight: '黑夜的样子',
  dusk: '黄昏的样子',
  // 弱丁鱼
  school: '鱼群的样子',
  solo: '单独的样子',
  // 谜拟丘
  disguised: '化形的样子',
  busted: '现形的样子',
  // 莫鲁贝可
  hangry: '空腹花纹',
  'full-belly': '满腹花纹',
  // 颤弦蝾螈
  amped: '高调的样子',
  'low-key': '低调的样子',
  // 起源 / 别种
  origin: '起源形态',
  altered: '别种形态',
  // 谢米
  land: '陆上形态',
  sky: '天空形态',
  // 花叶蒂 / 无极汰那
  eternal: '永恒之花',
  eternamax: '无极巨那',
  // 胡帕
  unbound: '解放胡帕',
  // 武道熊师
  'single-strike': '一击流',
  'rapid-strike': '连击流',
  // 土龙节节
  'two-segment': '二节形态',
  'three-segment': '三节形态',
  // 一家鼠
  'family-of-three': '三只家庭',
  'family-of-four': '四只家庭',
  // 怒鹦哥
  'green-plumage': '绿羽',
  'blue-plumage': '蓝羽',
  'yellow-plumage': '黄羽',
  'white-plumage': '白羽',
  // 南瓜怪人 / 南瓜精
  small: '小尺寸',
  large: '大尺寸',
  super: '特大尺寸',
  // 地区形态
  galar: '伽勒尔的样子',
  alola: '阿罗拉的样子',
  hisui: '洗翠的样子',
  paldea: '帕底亚的样子',
  'paldea-combat': '帕底亚的样子（格斗种）',
  'paldea-blaze': '帕底亚的样子（火种）',
  'paldea-aqua': '帕底亚的样子（水种）',
  // 雌雄
  male: '雄性',
  female: '雌性',
  // 羁绊变身
  bond: '羁绊变身',
  // 皮卡丘帽子
  'original-cap': '初始帽子',
  'hoenn-cap': '丰缘帽子',
  'sinnoh-cap': '神奥帽子',
  'unova-cap': '合众帽子',
  'kalos-cap': '卡洛斯帽子',
  'alola-cap': '阿罗拉帽子',
  'partner-cap': '搭档帽子',
  'world-cap': '世界帽子',
  // 兜底：百战勇者（苍响 / 藏玛然特默认形态无后缀，此处仅作非常用兜底）
  hero: '百战勇者',
}

/** 同名后缀在不同宝可梦上意思不同时，按物种覆盖（优先于通用表与属性回落）。 */
const FORM_LABEL_BY_SPECIES: Record<string, Record<string, string>> = {
  palafin: { zero: '平时形态', hero: '全能形态' },
  zacian: { crowned: '剑之王' },
  zamazenta: { crowned: '盾之王' },
  deoxys: { normal: '普通形态' },
  calyrex: { ice: '骑白马的样子', shadow: '骑黑马的样子' },
}

function translateFormSuffix(key: string, species: string): string | undefined {
  const bySpecies = FORM_LABEL_BY_SPECIES[species]?.[key]
  if (bySpecies) return bySpecies
  if (FORM_SUFFIX_ZH[key]) return FORM_SUFFIX_ZH[key]
  // 属性后缀（阿尔宙斯 / 银伴战兽等按属性分形态）：fire -> 火
  if (TYPE_ZH[key]) return TYPE_ZH[key]
  return undefined
}

async function fetchAbilityZh(nameEn: string): Promise<string | undefined> {
  // 先查内置种子表（315 个官方特性全有中文名，瞬时、离线可用）；
  // 种子里没有才实时请求 PokeAPI——原来每只特性都要单独请求一次，
  // 图鉴详情打开要多等 2–3 个来回，是点开详情卡顿的主因之一（v1.1.2）。
  const seedZh = getSeedAbilityDetail(nameEn)?.zh
  if (seedZh) return seedZh
  try {
    const ability = await fetchJson<ApiAbility>(`${BASE}/ability/${nameEn}/`)
    const zh = pickZhName(ability.names)
    if (zh) rememberZhName(nameEn, zh)
    return zh
  } catch {
    return knownZhName(nameEn)
  }
}

/** 图鉴详情内存缓存：同一只宝可梦来回点开不再重新请求（会话内有效）。 */
const detailCache = new Map<string, DexDetail>()

export async function getPokemonDetail(
  nameOrId: string | number,
): Promise<DexDetail> {
  const key =
    typeof nameOrId === 'number' ? String(nameOrId) : toSlug(String(nameOrId))
  const cached = detailCache.get(key)
  if (cached) return cached
  // 特性中文名种子表与种族请求并行预热：fetchAbilityZh 先查种子，
  // 表没加载好时它会回落网络请求，所以这里先并行拉一次。
  const [species] = await Promise.all([
    fetchJson<ApiSpecies>(`${BASE}/pokemon-species/${key}/`),
    loadSeedAbilityDetails().catch(() => ({})),
  ])
  const nameZh = pickZhName(species.names)
  if (nameZh) rememberZhName(species.name, nameZh)
  // 属：优先简体中文（zh-hans），没有再回落繁体（zh-hant）。
  // PokeAPI 的 genera 数组里 zh-hant 常排在 zh-hans 前面，直接 find 会取到繁体。
  const genusZh =
    species.genera?.find((g) => g.language.name === 'zh-hans')?.genus ??
    species.genera?.find((g) => g.language.name === 'zh-hant')?.genus

  const forms: DexFormData[] = await Promise.all(
    species.varieties.map(async (variety) => {
      const mon = await fetchJson<ApiPokemon>(variety.pokemon.url)
      const { labelZh, isMega } = formLabelZh(mon.name, species.name)
      const statsMap: Record<string, number> = {}
      for (const s of mon.stats) statsMap[s.stat.name] = s.base_stat
      const baseStats = {
        hp: statsMap['hp'] ?? 0,
        atk: statsMap['attack'] ?? 0,
        def: statsMap['defense'] ?? 0,
        spa: statsMap['special-attack'] ?? 0,
        spd: statsMap['special-defense'] ?? 0,
        spe: statsMap['speed'] ?? 0,
      }
      const abilities: DexAbility[] = await Promise.all(
        mon.abilities.map(async (a) => ({
          slug: a.ability.name,
          nameEn: displayAbilityName(a.ability.name),
          nameZh: (await fetchAbilityZh(a.ability.name)) ?? undefined,
          isHidden: a.is_hidden,
        })),
      )
      const oa = mon.sprites.other?.['official-artwork']
      const sprite = toJsDelivr(oa?.front_default ?? mon.sprites.front_default ?? '')
      const shinySprite = toJsDelivr(oa?.front_shiny ?? mon.sprites.front_shiny ?? '')
      const hasShiny = Boolean(oa?.front_shiny ?? mon.sprites.front_shiny)
      const { groups, versionGroupZh } = buildLearnset(mon.moves)
      return {
        key: mon.name,
        labelZh,
        isMega,
        pokemonId: mon.id,
        heightM: mon.height / 10,
        weightKg: mon.weight / 10,
        types: mon.types.map((t) => t.type.name),
        baseStats,
        abilities,
        sprite,
        shinySprite,
        hasShiny,
        learnset: groups,
        versionGroupZh,
      }
    }),
  )

  const defaultFormKey =
    species.varieties.find((v) => v.is_default)?.pokemon.name ?? forms[0]?.key ?? key
  const detail: DexDetail = {
    id: species.id,
    nameEn: displaySpeciesName(species.name),
    nameZh,
    genusZh,
    forms,
    defaultFormKey,
  }
  detailCache.set(key, detail)
  detailCache.set(String(species.id), detail)
  return detail
}

export function displayAbilityName(slug: string): string {
  return displayMoveName(slug)
}

function displaySpeciesName(slug: string): string {
  return displayMoveName(slug)
}

/* ------------------------------------------------------------------ */
/* 招式详情                                                              */
/* ------------------------------------------------------------------ */

export interface MoveDetail {
  nameEn: string
  nameZh?: string
  type: string
  category: 'physical' | 'special' | 'status'
  power: number | null
  accuracy: number | null
  pp: number | null
  priority: number
  effectZh?: string
  effectEn?: string
  /** 结构化能力变化（PokeAPI move.stat_changes），如剑舞 [{ stat: 'attack', change: 2 }]；无变化为空数组。 */
  statChanges?: Array<{ stat: string; change: number }>
}

/* ------------------------------------------------------------------ */
/* 内置招式 / 特性详情种子表（v1.0.13）                                  */
/* ------------------------------------------------------------------ */

export interface SeedMoveDetail {
  zh?: string | null
  en: string
  type: string
  category: string
  power: number | null
  accuracy: number | null
  pp: number | null
  priority: number
  effect?: string | null
  effectLang?: string | null
  effectSource?: string | null
  pinyin?: string | null
  statChanges?: Array<{ stat: string; change: number }>
}

export interface SeedAbilityOwner {
  pokemon: string
  species: string
  zh?: string | null
  hidden: boolean
}

export interface SeedAbilityDetail {
  zh?: string | null
  effect?: string | null
  effectLang?: string | null
  effectSource?: string | null
  pinyin?: string | null
  owners?: SeedAbilityOwner[]
}

let seedMoveDetails: Record<string, SeedMoveDetail> | null = null
let seedMoveDetailsPromise: Promise<Record<string, SeedMoveDetail>> | null = null

/** 加载内置招式详情表（938 招，单例；失败返回空对象，调用方回落实时接口）。 */
export function loadSeedMoveDetails(): Promise<Record<string, SeedMoveDetail>> {
  if (!seedMoveDetailsPromise) {
    seedMoveDetailsPromise = (async () => {
      try {
        const res = await fetch(moveDetailsUrl)
        if (!res.ok) return {}
        const json = (await res.json()) as Record<string, SeedMoveDetail>
        seedMoveDetails = json
        return json
      } catch {
        return {}
      }
    })()
  }
  return seedMoveDetailsPromise
}

/** 同步取已加载的种子招式详情（未加载返回 undefined；先调 loadSeedMoveDetails）。 */
export function getSeedMoveDetail(slug: string): SeedMoveDetail | undefined {
  return seedMoveDetails?.[toSlug(slug)]
}

let seedAbilityDetails: Record<string, SeedAbilityDetail> | null = null
let seedAbilityDetailsPromise: Promise<Record<string, SeedAbilityDetail>> | null = null

/** 加载内置特性详情表（375 个，含拥有者；单例；失败返回空对象）。 */
export function loadSeedAbilityDetails(): Promise<Record<string, SeedAbilityDetail>> {
  if (!seedAbilityDetailsPromise) {
    seedAbilityDetailsPromise = (async () => {
      try {
        const res = await fetch(abilityDetailsUrl)
        if (!res.ok) return {}
        const json = (await res.json()) as Record<string, SeedAbilityDetail>
        seedAbilityDetails = json
        return json
      } catch {
        return {}
      }
    })()
  }
  return seedAbilityDetailsPromise
}

/** 同步取已加载的种子特性详情（未加载返回 undefined；先调 loadSeedAbilityDetails）。 */
export function getSeedAbilityDetail(slug: string): SeedAbilityDetail | undefined {
  return seedAbilityDetails?.[toSlug(slug)]
}

export interface AbilityDetail {
  slug: string
  nameEn: string
  nameZh?: string
  effectZh?: string
  effectEn?: string
  owners?: SeedAbilityOwner[]
}

/** 特性详情：优先内置种子表（瞬时、离线可用），没有才实时取 PokeAPI。 */
export async function getAbilityDetail(slug: string): Promise<AbilityDetail> {
  const key = toSlug(slug)
  const seed = await loadSeedAbilityDetails()
  const entry = seed[key]
  if (entry) {
    return {
      slug: key,
      nameEn: displayAbilityName(key),
      nameZh: entry.zh ?? undefined,
      effectZh: entry.effectLang === 'zh' ? entry.effect ?? undefined : undefined,
      effectEn: entry.effectLang === 'en' ? entry.effect ?? undefined : undefined,
      owners: entry.owners,
    }
  }
  try {
    const ability = await fetchJson<ApiAbility>(`${BASE}/ability/${key}/`)
    const nameZh = pickZhName(ability.names)
    const effectZh =
      ability.effect_entries.find(
        (e) => e.language.name === 'zh-hans' || e.language.name === 'zh-hant',
      )?.effect ?? pickLatestZhFlavor(ability.flavor_text_entries)
    const effectEn = ability.effect_entries.find((e) => e.language.name === 'en')?.effect
    return { slug: key, nameEn: displayAbilityName(key), nameZh, effectZh, effectEn }
  } catch {
    return { slug: key, nameEn: displayAbilityName(key) }
  }
}

/** 取最新的中文风味文本：PokeAPI 的 effect_entries 没有 zh-Hans，
 * 中文说明只能从 flavor_text_entries 里找，优先朱紫版本。 */
function pickLatestZhFlavor(
  entries: Array<{ flavor_text: string; language: ApiNamed; version_group?: ApiNamed }>,
): string | undefined {
  const zh = entries.filter((e) => e.language.name === 'zh-hans' || e.language.name === 'zh-hant')
  if (zh.length === 0) return undefined
  const sv = zh.find((e) => e.version_group?.name === 'scarlet-violet')
  const text = (sv ?? zh[zh.length - 1]).flavor_text.replace(/\s+/g, ' ').trim()
  return text || undefined
}

/** 招式详情在途去重：同一招式并发调用只发一次请求（结算后由 fetchJson 的缓存接管）。 */
const moveDetailInflight = new Map<string, Promise<MoveDetail>>()

export async function getMoveDetail(moveEn: string): Promise<MoveDetail> {
  const slug = toSlug(moveEn)
  const inflight = moveDetailInflight.get(slug)
  if (inflight) return inflight
  const p = (async (): Promise<MoveDetail> => {
    // 优先内置种子表：938 招全量中文名 + 中文说明，瞬时、离线可用。
    const seed = await loadSeedMoveDetails()
    const entry = seed[slug]
    if (entry) {
      return {
        nameEn: displayMoveName(slug),
        nameZh: entry.zh ?? undefined,
        type: entry.type,
        category: entry.category as MoveDetail['category'],
        power: entry.power,
        accuracy: entry.accuracy,
        pp: entry.pp,
        priority: entry.priority,
        effectZh: entry.effectLang === 'zh' ? entry.effect ?? undefined : undefined,
        effectEn: entry.effectLang === 'en' ? entry.effect ?? undefined : undefined,
        statChanges: entry.statChanges ?? [],
      }
    }
    const move = await fetchJson<ApiMove>(`${BASE}/move/${slug}/`)
    const nameZh = pickZhName(move.names)
    if (nameZh) rememberZhName(displayMoveName(move.name), nameZh)
    // effect_entries 没有中文：回落到最新的中文风味文本（优先朱紫），
    // 仍没有才显示英文原文（调用方标注）。
    const effectZh =
      move.effect_entries.find(
        (e) => e.language.name === 'zh-hans' || e.language.name === 'zh-hant',
      )?.effect ?? pickLatestZhFlavor(move.flavor_text_entries)
    const effectEn = move.effect_entries.find((e) => e.language.name === 'en')?.effect
    return {
      nameEn: displayMoveName(move.name),
      nameZh,
      type: move.type.name,
      category: move.damage_class.name as MoveDetail['category'],
      power: move.power,
      accuracy: move.accuracy,
      pp: move.pp,
      priority: move.priority,
      effectZh,
      effectEn,
      statChanges: (move.stat_changes ?? []).map((s) => ({ stat: s.stat.name, change: s.change })),
    }
  })()
  moveDetailInflight.set(slug, p)
  // 结算后即清掉，只去重“同时在途”的调用；跨时间复用走 fetchJson 的 24h 缓存。
  void p.then(
    () => moveDetailInflight.delete(slug),
    () => moveDetailInflight.delete(slug),
  )
  return p
}

/* ------------------------------------------------------------------ */
/* 宝冠军当前赛季实战招式（championsbattledata，CORS *）                 */
/* ------------------------------------------------------------------ */

export interface ChampionsMovesResult {
  ok: boolean
  /** 该宝可梦当前赛季双打前 10 招式的英文名（小写集合）。 */
  moves: Set<string>
}

const championsMovesCache = new Map<string, ChampionsMovesResult>()

export async function fetchChampionsMoves(
  speciesSlug: string,
): Promise<ChampionsMovesResult> {
  const key = toSlug(speciesSlug)
  const cached = championsMovesCache.get(key)
  if (cached) return cached
  const fallback: ChampionsMovesResult = { ok: false, moves: new Set() }
  try {
    const res = await fetch(
      `https://championsbattledata.com/api/battle/Doubles/${key}?season=Current`,
    )
    if (!res.ok) throw new Error(`championsbattledata ${res.status}`)
    const data = (await res.json()) as {
      rows?: Array<{ category?: string; name?: string }>
    }
    const moves = new Set<string>()
    for (const row of data.rows ?? []) {
      if (row.category === 'move' && row.name) moves.add(row.name.toLowerCase())
    }
    const result: ChampionsMovesResult = { ok: moves.size > 0, moves }
    championsMovesCache.set(key, result)
    return result
  } catch {
    championsMovesCache.set(key, fallback)
    return fallback
  }
}

/* ------------------------------------------------------------------ */
/* 图片预加载                                                            */
/* ------------------------------------------------------------------ */

export function preloadImage(src: string): Promise<void> {
  return new Promise((resolve) => {
    if (!src) return resolve()
    const img = new Image()
    img.onload = () => resolve()
    img.onerror = () => resolve()
    img.src = src
  })
}
