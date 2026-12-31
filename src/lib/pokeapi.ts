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

import { CHAMPIONS_CORE_MOVE_ZH, MOVE_ZH_CORRECTIONS, TYPE_ZH } from './reference-data'
import { isLatinQuery, matchSourceTiers, type NameMatchTiers } from './search'
import dexSpritesUrl from '../data/seed/dex-sprites.json?url'
import speciesSeedUrl from '../data/seed/species.json?url'
import moveDetailsUrl from '../data/seed/move-details.json?url'
import abilityDetailsUrl from '../data/seed/ability-details.json?url'
import itemDetailsUrl from '../data/seed/item-details.json?url'
import itemZhOverrideUrl from '../data/seed/item-zh-override.json?url'
import ballDetailsUrl from '../data/seed/ball-details.json?url'
import eggGroupsUrl from '../data/seed/egg-groups.json?url'
import gameDexesUrl from '../data/seed/game-dexes.json?url'
import subFormsUrl from '../data/seed/sub-forms.json?url'
import usageSeedUrl from '../data/seed/usage.json?url'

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
  // PokeAPI 在国内直连可能很慢、无响应时不能无限挂起：20 秒超时，
  // 超时后调用方走失败态（详情页显示“加载失败 + 重试”，不一直转圈）。
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 20000)
  try {
    const res = await fetch(url, { signal: ctrl.signal })
    if (!res.ok) throw new Error(`PokeAPI ${res.status}: ${url}`)
    const data = (await res.json()) as T
    const entry: CacheEntry = { t: now, data }
    memoryCache.set(url, entry)
    writeDiskCache(url, entry)
    return data
  } finally {
    clearTimeout(timer)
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
    // 横线原样保留，只把非字母数字且非横线的字符段换成 '-'：
    // PokeAPI 里究极巨龙震天地这类通用 Z 招式是 '--physical' / '--special'
    // 两个独立招式（devastating-drake--physical / --special），旧正则
    // [^a-z0-9]+ 会把 '--' 压成 '-'，种子查不到、PokeAPI 也 404（v1.2.7）。
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-|-$/g, '')
}

/**
 * 形态 slug → 基础物种 + 形态 key（v1.2.6）：
 * 这些 slug 在 PokeAPI 里不是独立物种（/pokemon-species/ 404），
 * 队伍/使用率数据却拿它们当物种名用，详情页直接查物种就会 404。
 * - A 组：形态是独立宝可梦条目（/pokemon/ 200），如米立龙三种形态、
 *   洛托姆五种形态、代欧奇希斯攻击形态等——只收种子数据里实际出现
 *   的 10 个，其余同类（如 shaymin-sky、charizard-mega-x）走
 *   getPokemonDetail 里的 pokemon.species 通用回落；
 * - B 组：App/队伍数据自用的简写（/pokemon/ 也 404），只能静态映射，
 *   如 indeedee-f → indeedee-female、sirfetch-d → sirfetchd。
 * 地区形态在 PokeAPI 里是基础物种的 variety，走 getPokemonDetail
 * 的 pokemon.species 通用回落，不在这里。
 */
const FORM_SLUG_ALIASES: Record<string, { species: string; form: string }> = {
  // A 组：种子数据里实际出现的形态 slug
  'tatsugiri-curly': { species: 'tatsugiri', form: 'tatsugiri-curly' },
  'tatsugiri-droopy': { species: 'tatsugiri', form: 'tatsugiri-droopy' },
  'tatsugiri-stretchy': { species: 'tatsugiri', form: 'tatsugiri-stretchy' },
  'rotom-heat': { species: 'rotom', form: 'rotom-heat' },
  'rotom-wash': { species: 'rotom', form: 'rotom-wash' },
  'toxtricity-low-key': { species: 'toxtricity', form: 'toxtricity-low-key' },
  'deoxys-attack': { species: 'deoxys', form: 'deoxys-attack' },
  'giratina-origin': { species: 'giratina', form: 'giratina-origin' },
  'floette-eternal': { species: 'floette', form: 'floette-eternal' },
  'lycanroc-dusk': { species: 'lycanroc', form: 'lycanroc-dusk' },
  'gourgeist-large': { species: 'gourgeist', form: 'gourgeist-large' },
  // B 组：App 侧简写（pokemon/ 与 pokemon-species/ 都 404）
  'basculegion-f': { species: 'basculegion', form: 'basculegion-female' },
  'farfetch-d': { species: 'farfetchd', form: 'farfetchd' },
  'greninja-bond': { species: 'greninja', form: 'greninja-battle-bond' },
  'indeedee-f': { species: 'indeedee', form: 'indeedee-female' },
  'maushold-four': { species: 'maushold', form: 'maushold-family-of-four' },
  'maushold-three': { species: 'maushold', form: 'maushold-family-of-three' },
  'meowstic-f': { species: 'meowstic', form: 'meowstic-female' },
  'sirfetch-d': { species: 'sirfetchd', form: 'sirfetchd' },
  'squawkabilly-yellow': { species: 'squawkabilly', form: 'squawkabilly-yellow-plumage' },
  'squawkabilly-green': { species: 'squawkabilly', form: 'squawkabilly-green-plumage' },
  'squawkabilly-blue': { species: 'squawkabilly', form: 'squawkabilly-blue-plumage' },
  'squawkabilly-white': { species: 'squawkabilly', form: 'squawkabilly-white-plumage' },
  'tauros-paldea-aqua': { species: 'tauros', form: 'tauros-paldea-aqua-breed' },
  'tauros-paldea-blaze': { species: 'tauros', form: 'tauros-paldea-blaze-breed' },
  'tauros-paldea-combat': { species: 'tauros', form: 'tauros-paldea-combat-breed' },
  'vivillon-fancy': { species: 'vivillon', form: 'vivillon-fancy' },
}

/**
 * 详情目标解析：形态 slug → 基础物种 + 形态 key。
 * 表里没有的原样返回（物种 404 时 getPokemonDetail 再用宝可梦条目
 * 的 species 字段兜底）。数字 id 原样返回。
 */
export function resolveDetailTarget(key: string | number): {
  speciesKey: string
  formKey?: string
} {
  const slug = typeof key === 'number' ? String(key) : toSlug(String(key))
  const alias = FORM_SLUG_ALIASES[slug]
  if (alias) return { speciesKey: alias.species, formKey: alias.form }
  return { speciesKey: slug }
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
  /** 所属物种（形态 slug 回落到基础物种时用，如 tatsugiri-stretchy → tatsugiri）。 */
  species: ApiNamed
  height: number
  weight: number
  /** 基础经验值（击败后获得；不同形态可能不同）。 */
  base_experience: number | null
  types: Array<{ type: ApiNamed }>
  stats: Array<{ base_stat: number; stat: ApiNamed }>
  abilities: Array<{ ability: ApiNamed; is_hidden: boolean }>
  /** 该 variety 下的全部 form（多形态物种如彩粉蝶有 20 个；单形态只有 1 个）。 */
  forms?: Array<ApiNamed>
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
  /** 图鉴描述（按版本 + 语言；注意：物种接口里是 version，不是 version_group——
   * version_group 只在招式/特性接口里出现。写错成 version_group 会让
   * buildBasics 在 f.version_group.name 上抛错，整个详情页打不开。 */
  flavor_text_entries?: Array<{
    flavor_text: string
    language: ApiNamed
    version: ApiNamed
  }>
  /** 性别比例：-1 = 无性别；否则雌性占比 = gender_rate / 8。 */
  gender_rate?: number
  /** 孵化周期数；孵化步数 = hatch_counter × 256。 */
  hatch_counter?: number | null
  /** 捕获率（0–255）。 */
  capture_rate?: number | null
  egg_groups?: ApiNamed[]
  /** 初始亲密度。 */
  base_happiness?: number | null
  growth_rate?: ApiNamed | null
  is_legendary?: boolean
  is_mythical?: boolean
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

/** 世代目录是静态数据（9 个世代，标签与数量都不变）：直接返回本地表，
 * 不再拉 PokeAPI（原来 1 + 9 次请求，图鉴页“正在加载世代列表…”久转的主因，
 * v1.1.3）。保留 async 签名，调用方不用改。 */
export async function getGenerations(): Promise<GenerationInfo[]> {
  return GEN_RANGES_STATIC.map(([id, start, end]) => ({
    id,
    nameEn: `generation-${['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix'][id - 1]}`,
    labelZh: GENERATION_LABELS[id] ?? `第${id}世代`,
    regionEn: '',
    count: end - start + 1,
  }))
}

/** 世代编号范围（与 dex.ts 的 GEN_RANGES 同源；改动时两边一起改）。 */
const GEN_RANGES_STATIC: Array<[number, number, number]> = [
  [1, 1, 151],
  [2, 152, 251],
  [3, 252, 386],
  [4, 387, 493],
  [5, 494, 649],
  [6, 650, 721],
  [7, 722, 809],
  [8, 810, 905],
  [9, 906, 1025],
]

export interface SpeciesListItem {
  id: number
  nameEn: string
  nameZh?: string
  sprite: string
  /** 网格缩略图加载失败时的全尺寸官方原画（无官方原画时为空）。 */
  spriteFull?: string
  /** 列表里的显示编号（游戏图鉴用该游戏的图鉴编号；不填时用全国图鉴号）。 */
  displayNo?: number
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

/**
 * 道具小图：本地内置（public/icons/items/，v1.2.9 起全量打包，Serebii 40×40
 * 优先、缺失的回落 PokeAPI 30px；见 scripts/resolve-item-icons.mjs）。
 * 根因：v1.2.8 之前只有 27 张在本地，其余先走绝对路径 /icons/items/（本地
 * 404）再 onerror 回落 jsDelivr 远程图，首屏几十张一起现拉，国内慢/抖就
 * 先挂 iOS 蓝色“?”破图（用户真机反馈）；绝对路径在 GitHub Pages 子路径
 * /s/ 下也会 404。v1.2.9 起两点都修：图标全量打进包、路径改相对。
 *
 * 相对路径（Vite base './'）：CloudBase 根路径、GitHub Pages 子路径 /s/、
 * Capacitor file:// 三处都能找到本地图。远程 jsDelivr（种子里的 sprite
 * 字段，PokeAPI 30px）只留作第二级回落，最终失败仍藏掉只留文字，绝不破图。
 */
export function itemSpriteUrl(slug: string): string {
  return `icons/items/${slug}.png`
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
/**
 * 取某一世代的宝可梦列表：优先本地种子 species.json（1025 物种全有中文名，
 * 构建时生成，随 App 一起发；只 1 次本地请求，离线可用）。种子不可用时
 * 回落 PokeAPI 原逻辑（世代详情 + 原画集合）。
 * 网格只等本地种子就渲染，不再为每只逐个拉 /pokemon-species/。
 */
let speciesSeedPromise: Promise<Array<{ id: number; slug: string; zh: string }>> | null = null
function loadSpeciesSeed(): Promise<Array<{ id: number; slug: string; zh: string }>> {
  if (!speciesSeedPromise) {
    speciesSeedPromise = (async () => {
      try {
        const res = await fetch(speciesSeedUrl)
        if (!res.ok) return []
        const data: unknown = await res.json()
        const list = (data as { species?: unknown }).species
        return Array.isArray(list)
          ? list.filter(
              (s): s is { id: number; slug: string; zh: string } =>
                !!s &&
                typeof s === 'object' &&
                typeof (s as { id?: unknown }).id === 'number' &&
                typeof (s as { slug?: unknown }).slug === 'string',
            )
          : []
      } catch {
        return []
      }
    })()
  }
  return speciesSeedPromise
}

/**
 * 包内图鉴种子里的全部物种编号（v1.3.3）：构建期生成、随 App 一起发，
 * 离线可用。图鉴原画预取的队列用它建，不再现网调 PokeAPI 的物种列表
 * （之前 buildQueue 先调 getAllSpecies()，弱网下预取启动就卡住）。
 */
export async function getBundledSpeciesIds(): Promise<number[]> {
  const list = await loadSpeciesSeed()
  return list.map((s) => s.id).sort((a, b) => a - b)
}

/**
 * 包内图鉴种子里的物种 slug 表（id → 物种 slug；v1.3.5 形态判定用）。
 * 使用率榜单里形态条目的 slug 与物种 slug 不同（如 arcanine-hisui vs
 * arcanine），据此判定形态——不用硬编码后缀，Porygon-Z、Ho-Oh 这类
 * 自带连字符的物种也不会误判；Mega 也按形态处理。
 */
export async function getBundledSpeciesSlugs(): Promise<Map<number, string>> {
  const list = await loadSpeciesSeed()
  return new Map(list.map((s) => [s.id, s.slug]))
}

export async function getGenerationSpeciesList(genId: number): Promise<SpeciesListItem[]> {
  const range = GEN_RANGES_STATIC.find(([id]) => id === genId)
  const [seed, artwork] = await Promise.all([loadSpeciesSeed(), loadDexArtworkIds()])
  const map = getZhMap()
  if (seed.length > 0 && range) {
    const [, start, end] = range
    return seed
      .filter((s) => s.id >= start && s.id <= end)
      .map((s) => {
        const hasArtwork = artwork.has(s.id)
        return {
          id: s.id,
          nameEn: s.slug,
          nameZh: s.zh ?? map[s.slug],
          // 网格用官方原画 475px（约 118KB）；无原画的回落 96px 经典精灵图。
          // 失败时网格 onerror 再回落一级（见 dex.ts __dexImgFallback）。
          sprite: hasArtwork ? dexArtworkUrl(s.id) : spriteUrl(s.id),
          spriteFull: hasArtwork ? spriteUrl(s.id) : '',
        }
      })
      .sort((a, b) => a.id - b.id)
  }
  const gen = await fetchJson<ApiGeneration>(`${BASE}/generation/${genId}/`)
  return gen.pokemon_species
    .map((s) => {
      const id = idFromUrl(s.url)
      const hasArtwork = artwork.has(id)
      return {
        id,
        nameEn: s.name,
        nameZh: map[s.name],
        sprite: hasArtwork ? dexArtworkUrl(id) : spriteUrl(id),
        spriteFull: hasArtwork ? spriteUrl(id) : '',
      }
    })
    .sort((a, b) => a.id - b.id)
}

/** 某个游戏图鉴的宝可梦列表（按该游戏图鉴的编号顺序，种子数据，离线可用）。
 * 网格图与全国图鉴同种（有官方原画用 475px 原画，否则 96px 像素图）；
 * displayNo 为该游戏图鉴里的编号（网格显示 No.{displayNo}，排序也按它）。 */
export async function getGameDexSpeciesList(slug: string): Promise<SpeciesListItem[]> {
  const [dexes, artwork] = await Promise.all([loadSeedGameDexes(), loadDexArtworkIds()])
  const dex = dexes.find((d) => d.slug === slug)
  if (!dex) return []
  return dex.entries
    .map((e) => {
      const hasArtwork = artwork.has(e.id)
      return {
        id: e.id,
        nameEn: e.slug,
        nameZh: e.zh ?? undefined,
        sprite: hasArtwork ? dexArtworkUrl(e.id) : spriteUrl(e.id),
        spriteFull: hasArtwork ? spriteUrl(e.id) : '',
        displayNo: e.no,
      }
    })
    .sort((a, b) => (a.displayNo ?? a.id) - (b.displayNo ?? b.id))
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
  // v1.3.4：用包内 species.json 种子建表，不再现网调 PokeAPI 的物种列表。
  // 联想搜索每次都要等这个列表，国内 4G 下 pokeapi.co 慢/超时（20s）
  // 会直接卡住输入；种子是构建期从同一份 PokeAPI 数据生成的，slug、
  // 编号与中文名与现网列表一致，种子不可用时才回落现网。
  const seed = await loadSpeciesSeed()
  if (seed.length > 0) {
    allSpeciesCache = seed.map((s) => ({
      id: s.id,
      nameEn: s.slug,
      nameZh: s.zh || getZhMap()[s.slug],
      sprite: spriteUrl(s.id),
    }))
    return allSpeciesCache
  }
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
 * 同档内按官方双打使用率名次排（热门在前），未上榜的按图鉴编号；
 * 再也不按编号排热门后面。
 */
export async function searchSpeciesCandidates(
  query: string,
  limit = 8,
): Promise<SpeciesListItem[]> {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const [all, rankMap] = await Promise.all([getAllSpecies(), loadUsageRankMap()])
  const map = getZhMap()
  const latin = isLatinQuery(q)
  const scored: Array<{ item: SpeciesListItem; tiers: NameMatchTiers }> = []
  let hasPinyinMatch = false
  for (const item of all) {
    const zh = map[item.nameEn]
    const tiers = matchSourceTiers(q, zh, item.nameEn, knownPinyin(item.nameEn))
    if (tiers.zh < 0 && tiers.en < 0 && tiers.py < 0) continue
    if (tiers.py >= 0) hasPinyinMatch = true
    scored.push({ item: { ...item, nameZh: zh }, tiers })
  }
  // 拼音优先（v1.3.5）：拉丁字母查询且有拼音命中时，拼音匹配的排前面、
  // 英文匹配的排后面——之前同档内只按使用率排，热门英文名总把拼音
  // 匹配挤到后面。没有拼音命中时（纯英文输入）保持原有顺序。
  // 组内：先按该来源的档位（前缀 > 包含 > 跳字），再按使用率、编号。
  const pinyinFirst = latin && hasPinyinMatch
  const groupOf = (t: NameMatchTiers): number => (pinyinFirst && t.py >= 0 ? 0 : 1)
  const tierOf = (t: NameMatchTiers): number => {
    if (pinyinFirst && t.py >= 0) return t.py
    const hit = [t.zh, t.en, t.py].filter((x) => x >= 0)
    return hit.length ? Math.min(...hit) : 99
  }
  scored.sort(
    (a, b) =>
      groupOf(a.tiers) - groupOf(b.tiers) ||
      tierOf(a.tiers) - tierOf(b.tiers) ||
      (rankMap.get(a.item.nameEn) ?? Infinity) - (rankMap.get(b.item.nameEn) ?? Infinity) ||
      a.item.id - b.item.id,
  )
  return scored.map((s) => s.item).slice(0, limit)
}

/** 双打使用率名次（物种 slug → 名次）：联想排序用，包内种子快照，随每日同步更新；失败返回空表（退回编号排序）。 */
let usageRankPromise: Promise<Map<string, number>> | null = null
function loadUsageRankMap(): Promise<Map<string, number>> {
  if (!usageRankPromise) {
    usageRankPromise = (async () => {
      try {
        const res = await fetch(usageSeedUrl)
        if (!res.ok) return new Map<string, number>()
        const json = (await res.json()) as {
          rankings?: { double?: Array<{ slug: string; rank: number }> }
        }
        const m = new Map<string, number>()
        for (const r of json.rankings?.double ?? []) {
          if (r.slug && Number.isFinite(r.rank)) m.set(r.slug, r.rank)
        }
        return m
      } catch {
        return new Map<string, number>()
      }
    })()
  }
  return usageRankPromise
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
  /** 形态中文标签：通常 / 超级进化 / 超级进化 X / 超级进化 Y / 超级进化 Z / 超极巨化 … */
  labelZh: string
  isMega: boolean
  /** 亚形态（同一 variety 下的 form，如彩粉蝶花纹、未知图腾字母）：
   * 种族值/属性/特性/招式与主形态完全相同，只有立绘与标签不同。 */
  isSubForm?: boolean
  pokemonId: number
  /** 身高（米）、体重（千克），PokeAPI 原值分别为分米 / 百克。 */
  heightM: number
  weightKg: number
  types: string[]
  baseStats: { hp: number; atk: number; def: number; spa: number; spd: number; spe: number }
  abilities: DexAbility[]
  sprite: string
  shinySprite: string
  /** 96px 经典像素图（front_default / front_shiny）：详情大图原画加载
   * 失败时的回落目标（见 dex.ts __dexDetailImgFallback）；原画本身不
   * 存在时 sprite/shinySprite 就是它，此时不重复回落。 */
  spritePixel: string
  shinySpritePixel: string
  hasShiny: boolean
  /** 该形态的习得表（主系列；调用方必须标注来源）。 */
  learnset: LearnsetGroup[]
  /**
   * 全部版本组习得表的并集（v1.3.9：宝冠军分流的输入；见 buildLearnsetUnion）。
   * 只取最新组会漏掉老游戏才有的招式，分流后“宝冠军不可学”就不全。
   */
  learnsetUnion: LearnsetUnionEntry[]
  /**
   * 按版本组分的习得表（v1.3.5：图鉴招式区版本切换用；目前只建朱/紫与
   * 剑/盾两组）。数据与 learnset 同源（PokeAPI version_group_details），
   * 不多发请求；某组为空表示该宝可梦在该版本里没有习得表。
   */
  learnsetByGroup: Record<string, LearnsetGroup[]>
  versionGroupZh: string
  /** 该形态的基础经验值（PokeAPI pokemon.base_experience；无数据为 null）。 */
  baseExperience: number | null
}

/** 图鉴详情页“基本资料”板块（全部取自 pokemon-species / pokemon 响应，不多发请求）。 */
export interface DexBasics {
  /** 各版本图鉴描述（中文；连续版本描述相同时合并版本名，只列一条）。 */
  flavorTexts: Array<{ versions: string; text: string }>
  /** 性别比例：无性别 / 雌雄百分比。 */
  gender: { kind: 'none' } | { kind: 'ratio'; femalePct: number; malePct: number }
  /** 孵化周期数与步数（步数 = 周期 × 256）。 */
  hatchCycles: number | null
  hatchSteps: number | null
  /** 捕获率（0–255）与满血精灵球大致概率（0–1，标准公式算出）。 */
  captureRate: number | null
  captureChancePct: number | null
  /** 蛋群（与蛋群图鉴互链）。 */
  eggGroups: Array<{ slug: string; zh: string }>
  /** 初始亲密度。 */
  baseHappiness: number | null
  /** 成长速度中文名（如 中慢）。 */
  growthRateZh: string | null
  isLegendary: boolean
  isMythical: boolean
}

/** 蛋群中文名（游戏内官方叫法；与蛋群图鉴种子一致）。 */
export const EGG_GROUP_ZH: Record<string, string> = {
  monster: '怪兽群',
  water1: '水中1群',
  bug: '虫群',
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
  'no-eggs': '未发现群',
}

/** 成长速度中文名（官方译名）。 */
export const GROWTH_RATE_ZH: Record<string, string> = {
  'slow-then-very-fast': '非常快',
  fast: '快',
  'medium-fast': '中快',
  'medium-slow': '中慢',
  slow: '慢',
  'fast-then-very-slow': '非常慢',
}

/**
 * 满血精灵球大致捕获概率（第三世代起标准公式，不编造）：
 * a = 捕获率 / 3（满血、精灵球 ×1）；每次摇晃成功率 b / 65536，
 * 其中 b = 1048560 / sqrt(sqrt(16711680 / a))；三次摇晃都成功即捕获。
 * 如捕获率 45（妙蛙种子）→ 约 11.9%；捕获率 3（传说宝可梦）→ 约 1.6%。
 */
export function fullHpCatchChance(captureRate: number): number {
  const a = Math.max(1, Math.min(255, captureRate / 3))
  const b = 1048560 / Math.sqrt(Math.sqrt(16711680 / a))
  return Math.pow(Math.min(1, b / 65536), 3)
}

export interface DexDetail {
  id: number
  nameEn: string
  nameZh?: string
  genusZh?: string
  forms: DexFormData[]
  defaultFormKey: string
  basics: DexBasics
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
  // PokeAPI 新增的 champions 版本组里的习得方式（宝冠军里通过训练学招式）。
  train: '训练',
}

/** 版本组由新到旧；取宝可梦出现过的最新一组作为“最新登场作品”。 */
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

/** 版本 → 版本组（物种图鉴描述按版本给，需先归到组；招式习得表直接用 version_group，不走这里）。 */
const VERSION_TO_GROUP: Record<string, string> = {
  'legends-za': 'legends-za',
  scarlet: 'scarlet-violet',
  violet: 'scarlet-violet',
  'legends-arceus': 'legends-arceus',
  'brilliant-diamond': 'brilliant-diamond-shining-pearl',
  'shining-pearl': 'brilliant-diamond-shining-pearl',
  sword: 'sword-shield',
  shield: 'sword-shield',
  'lets-go-pikachu': 'lets-go-pikachu-lets-go-eevee',
  'lets-go-eevee': 'lets-go-pikachu-lets-go-eevee',
  'ultra-sun': 'ultra-sun-ultra-moon',
  'ultra-moon': 'ultra-sun-ultra-moon',
  sun: 'sun-moon',
  moon: 'sun-moon',
  'omega-ruby': 'omega-ruby-alpha-sapphire',
  'alpha-sapphire': 'omega-ruby-alpha-sapphire',
  x: 'x-y',
  y: 'x-y',
  'black-2': 'black-2-white-2',
  'white-2': 'black-2-white-2',
  black: 'black-white',
  white: 'black-white',
  heartgold: 'heartgold-soulsilver',
  soulsilver: 'heartgold-soulsilver',
  platinum: 'platinum',
  diamond: 'diamond-pearl',
  pearl: 'diamond-pearl',
  emerald: 'emerald',
  firered: 'firered-leafgreen',
  leafgreen: 'firered-leafgreen',
  ruby: 'ruby-sapphire',
  sapphire: 'ruby-sapphire',
  crystal: 'crystal',
  gold: 'gold-silver',
  silver: 'gold-silver',
  yellow: 'yellow',
  red: 'red-blue',
  blue: 'red-blue',
}

const VERSION_GROUP_ZH: Record<string, string> = {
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

/**
 * 按指定版本组建习得表（v1.3.5：图鉴招式区版本切换用；朱/紫、剑/盾各一份）。
 * 数据就是 PokeAPI pokemon 接口里现成的 version_group_details，不多发请求。
 * 同一招式在同一版本组可能有多个习得方式，全部保留；同一方式内同一招式
 * 只留一条（取最早学会的级别，Lv.0 为进化时学会）；分组顺序：升级、
 * 招式学习器、教授招式、蛋招式。
 */
export function buildLearnsetForGroup(
  moves: ApiPokemon['moves'],
  group: string,
): LearnsetGroup[] {
  const groupsMap = new Map<string, LearnsetGroup>()
  for (const m of moves) {
    const details = m.version_group_details.filter(
      (d) => d.version_group.name === group,
    )
    if (details.length === 0) continue
    // 同一招式在同一版本组可能有多个习得方式，全部保留
    for (const d of details) {
      const methodEn = d.move_learn_method.name
      const methodZh = METHOD_ZH[methodEn] ?? methodEn
      let g = groupsMap.get(methodEn)
      if (!g) {
        g = { methodZh, methodEn, entries: [] }
        groupsMap.set(methodEn, g)
      }
      const moveZh = knownZhName(displayMoveName(m.move.name))
      g.entries.push({
        moveEn: displayMoveName(m.move.name),
        moveZh,
        level: methodEn === 'level-up' ? d.level_learned_at : undefined,
      })
    }
  }
  const groups = [...groupsMap.values()].map((g) => {
    // 同一招式只留一条：取最早学会的级别（Lv.0 为进化时学会）。
    // 同一版本组内同一招式可能出现多个级别（如究极日月里火花 Lv.1 和 Lv.7），
    // 跨版本绝不合并——版本已在上面按 group 过滤过。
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
  return groups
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
  return { groups: buildLearnsetForGroup(moves, bestGroup), versionGroupZh: VERSION_GROUP_ZH[bestGroup] ?? bestGroup }
}

/** 全部版本组习得表并集里的一条（与 dex.ts 里宝冠军视图 flat 的元素同形）。 */
export interface LearnsetUnionEntry {
  moveEn: string
  moveZh?: string
  level?: number
  methodZh: string
}

/**
 * 全部版本组习得表的并集（v1.3.9：宝冠军分流的输入）。
 * 只取最新版本组会漏招：老游戏能学、新游戏学不了的招式根本进不了表，
 * “宝冠军不可学”就不全（伽勒尔泥巴鱼的捕兽夹只在剑/盾升级表里，
 * 最新组传说 Z-A 里没有）。并集按组由新到旧覆盖，同一招式只留一条，
 * 等级/方式取最新出现的那组；VERSION_GROUP_ORDER 里没有的组（如
 * PokeAPI 新增的 champions 组）视为最新，排在最前。
 */
export function buildLearnsetUnion(moves: ApiPokemon['moves']): LearnsetUnionEntry[] {
  const orderIdx = (g: string): number => {
    const i = VERSION_GROUP_ORDER.indexOf(g)
    return i === -1 ? -1 : i
  }
  const groups = [...new Set(moves.flatMap((m) => m.version_group_details.map((d) => d.version_group.name)))].sort(
    (a, b) => orderIdx(a) - orderIdx(b),
  )
  const byMove = new Map<string, LearnsetUnionEntry>()
  for (const g of groups) {
    for (const grp of buildLearnsetForGroup(moves, g)) {
      for (const e of grp.entries) {
        if (!byMove.has(e.moveEn)) {
          byMove.set(e.moveEn, { moveEn: e.moveEn, moveZh: e.moveZh, level: e.level, methodZh: grp.methodZh })
        }
      }
    }
  }
  return [...byMove.values()]
}

/** PokeAPI 招式 slug 转展示英文名（wood-hammer → Wood Hammer 近似；详情以 move 接口为准）。
 * 空段过滤掉：devastating-drake--special → Devastating Drake Special，
 * 不留双空格（v1.2.7）。 */
export function displayMoveName(slug: string): string {
  return slug
    .split('-')
    .filter((w) => w.length > 0)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ')
}

function formLabelZh(varietyName: string, baseName: string): { labelZh: string; isMega: boolean } {
  const suffix = varietyName.slice(baseName.length)
  if (suffix === '') return { labelZh: '通常', isMega: false }
  if (suffix === '-mega') return { labelZh: '超级进化', isMega: true }
  if (suffix === '-mega-x') return { labelZh: '超级进化 X', isMega: true }
  if (suffix === '-mega-y') return { labelZh: '超级进化 Y', isMega: true }
  if (suffix === '-mega-z') return { labelZh: '超级进化 Z', isMega: true }
  if (suffix === '-gmax') return { labelZh: '超极巨化', isMega: false }
  const key = suffix.replace(/^-/, '')
  // 超级进化组合：curly-mega -> 卷缩的样子（超级进化）
  if (key.endsWith('-mega')) {
    const base = key.slice(0, -'-mega'.length)
    const baseZh = translateFormSuffix(base, baseName)
    if (baseZh) return { labelZh: `${baseZh}（超级进化）`, isMega: true }
    return { labelZh: `${base.replace(/-/g, ' ')}（超级进化）`, isMega: true }
  }
  // 超极巨化组合：amped-gmax -> 高调的样子（超极巨化）
  if (key.endsWith('-gmax')) {
    const base = key.slice(0, -'-gmax'.length)
    const baseZh = translateFormSuffix(base, baseName)
    if (baseZh) return { labelZh: `${baseZh}（超极巨化）`, isMega: false }
    return { labelZh: `${base.replace(/-/g, ' ')}（超极巨化）`, isMega: false }
  }
  const zh = alcremieFormLabel(key) ?? translateFormSuffix(key, baseName)
  if (zh) return { labelZh: zh, isMega: false }
  return { labelZh: key.replace(/-/g, ' '), isMega: false }
}

/**
 * 形态中文名里的“超级进化”在窄处（图鉴形态按钮、队员详情名）显示成 Mega：
 * 超级进化 → Mega、超级进化 X / 超级进化X → Mega X、超级进化 Y / 超级进化Y → Mega Y；
 * 组合形态（卷缩的样子（超级进化））只换括号里那段，前面不动；其余标签原样返回。
 * 地区形态（洗翠的样子等）不在这里动。
 */
export function megaShortLabel(labelZh: string): string {
  return labelZh
    .replace('超级进化 Y', 'Mega Y')
    .replace('超级进化 X', 'Mega X')
    .replace('超级进化Y', 'Mega Y')
    .replace('超级进化X', 'Mega X')
    .replace('超级进化', 'Mega')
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
  // 帕底亚肯泰罗（三形态的真实后缀带 -breed，旧键 paldea-combat/blaze/aqua 无此后缀）
  'paldea-combat-breed': '帕底亚的样子（格斗种）',
  'paldea-blaze-breed': '帕底亚的样子（火种）',
  'paldea-aqua-breed': '帕底亚的样子（水种）',
  // 雌雄
  male: '雄性',
  female: '雌性',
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
  // 太乐巴戈斯
  terastal: '太晶形态',
  stellar: '星晶形态',
  // 彩粉蝶 / 粉蝶虫 / 粉蝶蛹花纹（20 种；三种虫共用同一套花纹名）
  meadow: '草原花纹',
  'icy-snow': '冰雪花纹',
  polar: '极地花纹',
  tundra: '冻原花纹',
  continental: '大陆花纹',
  garden: '庭园花纹',
  elegant: '高雅花纹',
  modern: '现代花纹',
  marine: '海洋花纹',
  archipelago: '群岛花纹',
  'high-plains': '高原花纹',
  sandstorm: '沙漠花纹',
  river: '河流花纹',
  monsoon: '季风花纹',
  savanna: '热带草原花纹',
  sun: '太阳花纹',
  ocean: '大洋花纹',
  jungle: '丛林花纹',
  fancy: '华丽花纹',
  'poke-ball': '精灵球花纹',
  // 布鲁皇发型（10 种）
  natural: '野生发型',
  heart: '爱心发型',
  star: '星星发型',
  diamond: '钻石发型',
  debutante: '淑女发型',
  matron: '贵妇发型',
  dandy: '绅士发型',
  'la-reine': '女王发型',
  kabuki: '歌舞伎发型',
  pharaoh: '法老发型',
  // 四季鹿 / 萌芽鹿
  spring: '春天的样子',
  summer: '夏天的样子',
  autumn: '秋天的样子',
  winter: '冬天的样子',
  // 无壳海兔 / 海兔兽（东海 / 西海）
  west: '西海',
  east: '东海',
  // 樱花宝
  overcast: '阴天形态',
  sunshine: '晴天形态',
  // 来悲茶 / 怖思壶（赝品 / 真品）
  phony: '赝品',
  antique: '真品',
  // 茶大师（平凡 / 杰作）
  unremarkable: '平凡形态',
  masterpiece: '杰作形态',
  // 奥利奴（赝品 / 真品）
  counterfeit: '赝品',
  artisan: '真品',
  // 刺耳皮丘
  'spiky-eared': '刺耳皮丘',
  // 哲尔尼亚斯
  active: '活跃模式',
  neutral: '休息模式',
  // 盖诺赛克特卡带
  douse: '水流卡带',
  shock: '闪电卡带',
  burn: '火焰卡带',
  chill: '冰冻卡带',
  // 未知图腾（字母直接当标签）
  a: 'A',
  b: 'B',
  c: 'C',
  d: 'D',
  e: 'E',
  f: 'F',
  g: 'G',
  h: 'H',
  i: 'I',
  j: 'J',
  k: 'K',
  l: 'L',
  m: 'M',
  n: 'N',
  o: 'O',
  p: 'P',
  q: 'Q',
  r: 'R',
  s: 'S',
  t: 'T',
  u: 'U',
  v: 'V',
  w: 'W',
  x: 'X',
  y: 'Y',
  z: 'Z',
  exclamation: '！',
  question: '？',
  // 阿尔宙斯 ??? 属性（已废弃的 ??? 系，仅 form 层保留）
  unknown: '？？？属性',
  // 基格尔德
  '10': '10%的样子',
  '50': '50%的样子',
  '10-power-construct': '10%的样子（群聚变形）',
  '50-power-construct': '50%的样子（群聚变形）',
  complete: '完全体',
  // 洛托姆
  heat: '加热形态',
  wash: '清洗形态',
  frost: '结冰形态',
  fan: '旋转形态',
  mow: '切割形态',
  // 换装皮卡丘
  'rock-star': '摇滚明星',
  belle: '贵妇',
  'pop-star': '流行偶像',
  phd: '博士',
  libre: '摔角手',
  cosplay: '换装',
  starter: '搭档',
  // 酋雷姆
  black: '暗黑酋雷姆',
  white: '焰白酋雷姆',
  // 奈克洛兹玛究极（拂晓之翼 / 黄昏之鬃走物种覆盖）
  ultra: '究极',
  // 固拉多 / 盖欧卡
  primal: '原始',
  // 小陨星（核心色 / 陨石）
  red: '红色核心',
  'red-meteor': '红色陨石',
  orange: '橙色核心',
  'orange-meteor': '橙色陨石',
  yellow: '黄色核心',
  'yellow-meteor': '黄色陨石',
  green: '绿色核心',
  'green-meteor': '绿色陨石',
  blue: '蓝色核心',
  'blue-meteor': '蓝色陨石',
  indigo: '靛蓝核心',
  'indigo-meteor': '靛蓝陨石',
  violet: '紫色核心',
  'violet-meteor': '紫色陨石',
  // 厄诡椪面具
  'wellspring-mask': '水井面具',
  'hearthflame-mask': '火灶面具',
  'cornerstone-mask': '础石面具',
  // 达摩狒狒
  standard: '普通形态',
  zen: '达摩模式',
  'galar-standard': '伽勒尔普通形态',
  'galar-zen': '伽勒尔达摩模式',
  // 南瓜精尺寸
  average: '普通尺寸',
  // 甲贺忍蛙
  ash: '小智版',
  'battle-bond': '牵绊变身',
  // 坐骑形态（故勒顿 / 密勒顿）
  'sprinting-build': '疾驰形态',
  'swimming-build': '游泳形态',
  'gliding-build': '滑翔形态',
  'limited-build': '受限形态',
  'apex-build': '完全形态',
  'drive-mode': '驾驶模式',
  'aquatic-mode': '水中模式',
  'glide-mode': '滑翔模式',
  'low-power-mode': '低电量模式',
  'ultimate-mode': '完全模式',
  // 萨戮德
  dada: '爸爸',
  // 血月月月熊
  bloodmoon: '血月',
  // 霸主宝可梦
  totem: '霸主',
  'totem-alola': '霸主（阿罗拉）',
  'totem-busted': '霸主（现形）',
  'totem-disguised': '霸主（化形）',
  // 岩狗狗
  'own-tempo': '我行我素',
  // 条纹鲈鱼
  'red-striped': '红条纹',
  'blue-striped': '蓝条纹',
  'white-striped': '白条纹',
  // 玛机雅娜原色
  original: '原色',
  // 铳嘴大鸟
  gorging: '大口吃的样子',
  gulping: '一口吞的样子',
  // 索财灵
  roaming: '徒步的样子',
  chest: '宝箱形态',
}

/** 同名后缀在不同宝可梦上意思不同时，按物种覆盖（优先于通用表与属性回落）。 */
const FORM_LABEL_BY_SPECIES: Record<string, Record<string, string>> = {
  palafin: { zero: '平时形态', hero: '全能形态' },
  zacian: { crowned: '剑之王' },
  zamazenta: { crowned: '盾之王' },
  deoxys: { normal: '普通形态' },
  calyrex: { ice: '骑白马的样子', shadow: '骑黑马的样子' },
  // 奈克洛兹玛：dusk 与鬃岩狼人的“黄昏的样子”同名，必须按物种区分
  necrozma: { dawn: '拂晓之翼', dusk: '黄昏之鬃', ultra: '究极' },
  // 冻头企鹅：ice/noice 与属性后缀同名，必须按物种区分
  eiscue: { ice: '冻头脸', noice: '化冻脸' },
  // 花蓓蓓 / 花叶蒂 / 花洁夫人：颜色后缀与小陨星核心色同名，必须按物种区分
  flabebe: { red: '红色花', yellow: '黄色花', orange: '橙色花', blue: '蓝色花', white: '白色花' },
  floette: { red: '红色花', yellow: '黄色花', orange: '橙色花', blue: '蓝色花', white: '白色花' },
  florges: { red: '红色花', yellow: '黄色花', orange: '橙色花', blue: '蓝色花', white: '白色花' },
}

function translateFormSuffix(key: string, species: string): string | undefined {
  const bySpecies = FORM_LABEL_BY_SPECIES[species]?.[key]
  if (bySpecies) return bySpecies
  if (FORM_SUFFIX_ZH[key]) return FORM_SUFFIX_ZH[key]
  // 阿尔宙斯 / 银伴战兽按属性分形态：fire -> 火属性（不要只剩一个“火”字）
  if ((species === 'arceus' || species === 'silvally') && TYPE_ZH[key]) return `${TYPE_ZH[key]}属性`
  // 属性后缀（阿尔宙斯 / 银伴战兽等按属性分形态）：fire -> 火
  if (TYPE_ZH[key]) return TYPE_ZH[key]
  return undefined
}

/** 霜奶仙奶油（9 种）与糖饰（7 种）：63 种亚形态按“奶油·糖饰”拼中文名。 */
const ALCREMIE_FLAVOR_ZH: Record<string, string> = {
  'vanilla-cream': '香草奶油',
  'ruby-cream': '红宝石奶油',
  'matcha-cream': '抹茶奶油',
  'mint-cream': '薄荷奶油',
  'lemon-cream': '柠檬奶油',
  'salted-cream': '咸味奶油',
  'ruby-swirl': '红宝石混合',
  'caramel-swirl': '焦糖混合',
  'rainbow-swirl': '彩虹混合',
}
const ALCREMIE_SWEET_ZH: Record<string, string> = {
  'strawberry-sweet': '草莓糖饰',
  'berry-sweet': '浆果糖饰',
  'love-sweet': '爱心糖饰',
  'star-sweet': '星星糖饰',
  'clover-sweet': '四叶草糖饰',
  'flower-sweet': '花朵糖饰',
  'ribbon-sweet': '蝴蝶结糖饰',
}
function alcremieFormLabel(key: string): string | undefined {
  for (const [flavor, flavorZh] of Object.entries(ALCREMIE_FLAVOR_ZH)) {
    if (!key.startsWith(`${flavor}-`)) continue
    const sweetZh = ALCREMIE_SWEET_ZH[key.slice(flavor.length + 1)]
    if (sweetZh) return `${flavorZh}·${sweetZh}`
  }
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

/** 按版本分组的风味文本行：版本名（中文）+ 文本 + 语言。 */
export interface FlavorTextRow {
  versions: string
  text: string
  lang: 'zh' | 'en'
}

type FlavorEntry = {
  flavor_text: string
  language: ApiNamed
  version_group?: ApiNamed
  version?: ApiNamed
}

/**
 * 风味文本按版本全量分组（招式介绍 / 物种图鉴描述共用）：
 * 按 VERSION_GROUP_ORDER 由新到旧，每组取中文（zh-hans 优先、zh-hant
 * 兜底）；该组无中文时取英文（lang 记 'en'，调用方标注），zhOnly 时
 * 直接跳过无中文的组。相邻版本描述完全相同时合并版本名，只列一条。
 * 物种接口按 version 给，先经 VERSION_TO_GROUP 归到组；招式/特性接口
 * 直接给 version_group。
 */
export function groupFlavorTexts(
  entries: FlavorEntry[],
  opts?: { zhOnly?: boolean },
): FlavorTextRow[] {
  const rows: FlavorTextRow[] = []
  for (const group of VERSION_GROUP_ORDER) {
    const inGroup = entries.filter(
      (f) => (f.version_group?.name ?? VERSION_TO_GROUP[f.version?.name ?? ''] ?? '') === group,
    )
    if (inGroup.length === 0) continue
    const pick =
      inGroup.find((f) => f.language.name.toLowerCase() === 'zh-hans') ??
      inGroup.find((f) => f.language.name.toLowerCase() === 'zh-hant')
    const lang: 'zh' | 'en' = pick ? 'zh' : 'en'
    if (!pick && opts?.zhOnly) continue
    const raw = pick ?? inGroup.find((f) => f.language.name.toLowerCase() === 'en')
    if (!raw) continue
    const text = raw.flavor_text.replace(/[\n\f\r]+/g, ' ').replace(/\s+/g, ' ').trim()
    if (!text) continue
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

/** 从 pokemon-species 响应拼“基本资料”（不另发请求）。 */
function buildBasics(species: ApiSpecies): DexBasics {
  // 各版本图鉴描述：按版本组由新到旧取中文（zh-hans 优先、zh-hant 兜底）；
  // 相邻版本描述完全相同时合并版本名，只列一条，避免十几行重复文本。
  // 无中文的版本组直接跳过（不显示英文）。
  const flavorTexts: DexBasics['flavorTexts'] = groupFlavorTexts(
    species.flavor_text_entries ?? [],
    { zhOnly: true },
  ).map(({ versions, text }) => ({ versions, text }))
  const genderRate = species.gender_rate
  const gender: DexBasics['gender'] =
    genderRate === -1 || genderRate == null
      ? { kind: 'none' }
      : {
          kind: 'ratio',
          femalePct: (genderRate / 8) * 100,
          malePct: 100 - (genderRate / 8) * 100,
        }
  const hatchCycles =
    typeof species.hatch_counter === 'number' ? species.hatch_counter : null
  const captureRate =
    typeof species.capture_rate === 'number' ? species.capture_rate : null
  return {
    flavorTexts,
    gender,
    hatchCycles,
    hatchSteps: hatchCycles == null ? null : hatchCycles * 256,
    captureRate,
    captureChancePct: captureRate == null ? null : fullHpCatchChance(captureRate) * 100,
    eggGroups: (species.egg_groups ?? []).map((g) => ({
      slug: g.name,
      zh: EGG_GROUP_ZH[g.name] ?? g.name,
    })),
    baseHappiness: typeof species.base_happiness === 'number' ? species.base_happiness : null,
    growthRateZh: species.growth_rate ? (GROWTH_RATE_ZH[species.growth_rate.name] ?? species.growth_rate.name) : null,
    isLegendary: species.is_legendary === true,
    isMythical: species.is_mythical === true,
  }
}

/** 图鉴详情内存缓存：同一只宝可梦来回点开不再重新请求（会话内有效）。 */
const detailCache = new Map<string, DexDetail>()
/** 已拉全形态的详情（WeakSet：同一对象多 key 共享，不会漏判）。 */
const detailComplete = new WeakSet<DexDetail>()
/** 在途的详情构建（同物种并发只建一次）。 */
const detailInflight = new Map<string, Promise<DexDetail>>()
/** 渐进回调订阅（同物种多处同时打开时都通知到）。 */
const detailProgressSubs = new Map<string, Set<(d: DexDetail, complete: boolean) => void>>()

function notifyDetailProgress(key: string, d: DexDetail, complete: boolean): void {
  const subs = detailProgressSubs.get(key)
  if (!subs) return
  for (const fn of [...subs]) {
    try {
      fn(d, complete)
    } catch {
      /* 回调异常不影响主流程 */
    }
  }
}

/* ------------------------------------------------------------------ */
/* 详情页磁盘缓存（v1.2.6）：建好的 DexDetail 直接存 localStorage，      */
/* 二次打开（跨会话）零请求直接渲染。宝可梦本体约 350KB 不适合进磁盘，   */
/* 建好的详情只有约 10–15KB。24h TTL，总量约 2MB、按时间淘汰最旧的。     */
/* v2：详情结构加了 learnsetByGroup（v1.3.5 招式区版本切换），旧缓存直接作废。 */
/* v3：详情结构加了 learnsetUnion（v1.3.9 宝冠军分流改全部版本组并集），旧缓存直接作废。 */
/* ------------------------------------------------------------------ */
const DETAIL_DISK_KEY = 'pca:dex-detail-cache:v3'
const DETAIL_DISK_BUDGET_BYTES = 2 * 1024 * 1024

interface DetailDiskEntry {
  t: number
  data: DexDetail
}

let detailDiskCache: Record<string, DetailDiskEntry> | null = null

function readDetailDiskCache(): Record<string, DetailDiskEntry> {
  try {
    const raw = localStorage.getItem(DETAIL_DISK_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, DetailDiskEntry>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

/** 磁盘里的详情（24h 内有效；数字 id 按全国图鉴号扫一遍）。 */
function getDetailDiskEntry(key: string): DexDetail | null {
  try {
    if (!detailDiskCache) detailDiskCache = readDetailDiskCache()
    const now = Date.now()
    const hit = detailDiskCache[key]
    if (hit && now - hit.t < CACHE_TTL_MS) return hit.data as DexDetail
    if (/^\d+$/.test(key)) {
      const id = Number(key)
      for (const e of Object.values(detailDiskCache)) {
        if (e?.data && e.data.id === id && now - e.t < CACHE_TTL_MS) return e.data as DexDetail
      }
    }
    return null
  } catch {
    return null
  }
}

function writeDetailDiskCache(key: string, detail: DexDetail): void {
  try {
    if (!detailDiskCache) detailDiskCache = readDetailDiskCache()
    detailDiskCache[key] = { t: Date.now(), data: detail }
    const raw = JSON.stringify(detailDiskCache)
    if (raw.length <= DETAIL_DISK_BUDGET_BYTES) {
      localStorage.setItem(DETAIL_DISK_KEY, raw)
      return
    }
    // 超预算：最新的优先保留，最旧的先淘汰；刚写进来的这一条一定保留。
    const entries = Object.entries(detailDiskCache).sort((a, b) => b[1].t - a[1].t)
    const kept: Record<string, DetailDiskEntry> = {}
    let size = 2 // {}
    for (const [k, v] of entries) {
      const s = JSON.stringify(v).length + k.length + 3
      if (size + s > DETAIL_DISK_BUDGET_BYTES) continue
      kept[k] = v
      size += s
    }
    if (!kept[key]) kept[key] = detailDiskCache[key]
    detailDiskCache = kept
    localStorage.setItem(DETAIL_DISK_KEY, JSON.stringify(detailDiskCache))
  } catch {
    // 配额满等：清掉磁盘详情缓存，下次再写（内存缓存不受影响）。
    try {
      localStorage.removeItem(DETAIL_DISK_KEY)
    } catch {
      /* 忽略 */
    }
    detailDiskCache = {}
  }
}

/**
 * 多形态物种的默认形态（即该 variety 立绘对应的 form；见 scripts/gen-sub-forms-seed.mjs）：
 * PokeAPI 里一个 variety 下挂多个 form 的共 28 个物种（彩粉蝶花纹、未知图腾字母、
 * 霜奶仙奶油×糖饰、阿尔宙斯/银伴战兽属性、盖诺赛克特卡带、花色、四季、蓑衣、
 * 东海/西海、雌雄、刺耳皮丘、哲尔尼亚斯模式、赝品/真品等），亚形态不是独立
 * variety，只列 varieties 会漏掉它们。默认形态本身就是 variety 入口，不重复列。
 */
const DEFAULT_FORM_BY_VARIETY: Record<string, string> = {
  alcremie: 'alcremie-vanilla-cream-strawberry-sweet',
  unown: 'unown-a',
  vivillon: 'vivillon-meadow',
  scatterbug: 'scatterbug-icy-snow',
  spewpa: 'spewpa-icy-snow',
  arceus: 'arceus-normal',
  silvally: 'silvally-normal',
  furfrou: 'furfrou-natural',
  floette: 'floette-red',
  florges: 'florges-red',
  genesect: 'genesect',
  flabebe: 'flabebe-red',
  sawsbuck: 'sawsbuck-spring',
  deerling: 'deerling-spring',
  burmy: 'burmy-plant',
  mothim: 'mothim-plant',
  pichu: 'pichu',
  gastrodon: 'gastrodon-west',
  cherrim: 'cherrim-overcast',
  shellos: 'shellos-west',
  'jellicent-male': 'jellicent-male',
  'pyroar-male': 'pyroar-male',
  'frillish-male': 'frillish-male',
  xerneas: 'xerneas-active',
  sinistea: 'sinistea-phony',
  polteageist: 'polteageist-phony',
  sinistcha: 'sinistcha-unremarkable',
  poltchageist: 'poltchageist-counterfeit',
}

/** 一个 variety 的全部形态（含亚形态）：种族值/属性/特性/招式只算一次。 */
async function buildVarietyForms(mon: ApiPokemon, species: ApiSpecies): Promise<DexFormData[]> {
  // 多形态物种：主入口的标签用默认形态的中文名（如彩粉蝶→草原花纹、
  // 阿尔宙斯→一般属性），而不是含糊的“通常”。
  // 另有 3 个单形态物种（索财灵/故勒顿/密勒顿），其唯一形态名与
  // variety 名不同（宝箱形态/完全形态/完全模式），主入口也用形态名，
  // 否则“通常”会把它和真正的无形态混淆。
  const defaultFormName = DEFAULT_FORM_BY_VARIETY[mon.name]
  const singleFormName =
    mon.forms && mon.forms.length === 1 && mon.forms[0].name !== mon.name
      ? mon.forms[0].name
      : undefined
  const { labelZh, isMega } =
    mon.forms && mon.forms.length > 1 && defaultFormName
      ? formLabelZh(defaultFormName, species.name)
      : singleFormName
        ? formLabelZh(singleFormName, species.name)
        : formLabelZh(mon.name, species.name)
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
  // 详情大图回落目标：96px 经典像素图（原画本身不存在时与 sprite 相同，
  // 调用方比对后不重复回落）。亚形态经 ...main 展开继承主形态的像素图，
  // 亚形态自己的种子立绘本身就是像素图，主形态像素是第二级回落。
  const spritePixel = toJsDelivr(mon.sprites.front_default ?? '')
  const shinySpritePixel = toJsDelivr(mon.sprites.front_shiny ?? '')
  const hasShiny = Boolean(oa?.front_shiny ?? mon.sprites.front_shiny)
  const { groups, versionGroupZh } = buildLearnset(mon.moves)
  // 宝冠军分流输入（v1.3.9）：全部版本组习得表的并集。
  const learnsetUnion = buildLearnsetUnion(mon.moves)
  // 图鉴招式区版本切换用（v1.3.5）：朱/紫、剑/盾各一份，同源数据、不多发请求。
  const learnsetByGroup: Record<string, LearnsetGroup[]> = {
    'scarlet-violet': buildLearnsetForGroup(mon.moves, 'scarlet-violet'),
    'sword-shield': buildLearnsetForGroup(mon.moves, 'sword-shield'),
  }
  const main: DexFormData = {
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
    spritePixel,
    shinySpritePixel,
    hasShiny,
    learnset: groups,
    learnsetUnion,
    learnsetByGroup,
    versionGroupZh,
    baseExperience: typeof mon.base_experience === 'number' ? mon.base_experience : null,
  }
  // 亚形态：与主形态共用种族值/属性/特性/招式，只换标签与立绘
  // （立绘取亚形态种子；PokeAPI 没有单独立绘的 40 个——粉蝶虫/粉蝶蛹花纹、
  // 结草儿蓑衣——用主形态立绘兜底，本来长得也一样）。
  const subs: DexFormData[] = []
  if (mon.forms && mon.forms.length > 1 && defaultFormName) {
    for (const f of mon.forms) {
      if (f.name === defaultFormName) continue
      const subLabel = formLabelZh(f.name, species.name).labelZh
      const seed = getSeedSubForm(f.name)
      subs.push({
        ...main,
        key: f.name,
        labelZh: subLabel,
        isMega: false,
        isSubForm: true,
        sprite: seed?.sprite ?? main.sprite,
        shinySprite: seed?.shiny ?? main.shinySprite,
        hasShiny: Boolean(seed?.shiny ?? main.shinySprite),
      })
    }
  }
  return [main, ...subs]
}

/** 第二阶段构建状态：物种 + 已建成形态（供补齐与重排用）。 */
interface DetailBuildState {
  species: ApiSpecies
  built: Set<string>
  formsByVariety: Map<string, DexFormData[]>
}

const detailBuildStates = new Map<string, DetailBuildState>()

/**
 * 补齐剩余形态并按物种 varieties 的顺序重排（首形态先出时顺序是打乱的）。
 * 单个形态失败只跳过它（下次打开再补），不拖垮整只宝可梦。
 * 返回是否已拉全。
 */
async function completeDetailForms(speciesKey: string, detail: DexDetail): Promise<boolean> {
  const state = detailBuildStates.get(speciesKey)
  if (!state) return false
  const remaining = state.species.varieties.filter((v) => !state.built.has(v.pokemon.name))
  if (remaining.length === 0) return true
  const results = await Promise.all(
    remaining.map(async (v) => {
      try {
        const mon = await fetchJson<ApiPokemon>(v.pokemon.url)
        return { name: v.pokemon.name, forms: await buildVarietyForms(mon, state.species) }
      } catch {
        return null
      }
    }),
  )
  for (const r of results) {
    if (!r) continue
    state.formsByVariety.set(r.name, r.forms)
    state.built.add(r.name)
  }
  detail.forms = state.species.varieties.flatMap((v) => state.formsByVariety.get(v.pokemon.name) ?? [])
  return state.built.size === state.species.varieties.length
}

/**
 * 详情构建（两阶段）：
 * - 第一阶段：物种 + 首选宝可梦条目并行拉，首形态一出就通知调用方先渲染；
 * - 第二阶段：剩余形态并行拉完，按序重排、写磁盘缓存、再通知一次。
 * 形态 slug 当物种名查会 404（如 tatsugiri-stretchy）：用宝可梦条目的
 * species 字段找回真正物种再拉一次；静态表里没有的同类形态（如
 * shaymin-sky、charizard-mega-x）都走这条通用回落。
 */
async function buildPokemonDetail(
  speciesKey: string,
  preferredFormKey?: string,
): Promise<DexDetail> {
  const preferredGuess = preferredFormKey ?? speciesKey
  const seedWarm = Promise.all([
    loadSeedAbilityDetails().catch(() => ({})),
    loadSeedSubForms().catch(() => ({})),
  ])
  const guessedMonP: Promise<ApiPokemon | null> = fetchJson<ApiPokemon>(
    `${BASE}/pokemon/${preferredGuess}/`,
  ).catch(() => null)
  let species: ApiSpecies
  try {
    species = await fetchJson<ApiSpecies>(`${BASE}/pokemon-species/${speciesKey}/`)
  } catch (e) {
    const guessed = await guessedMonP
    if (guessed?.species?.name) {
      species = await fetchJson<ApiSpecies>(`${BASE}/pokemon-species/${guessed.species.name}/`)
    } else {
      throw e
    }
  }
  const guessedMon = await guessedMonP
  await seedWarm
  const nameZh = pickZhName(species.names)
  if (nameZh) rememberZhName(species.name, nameZh)
  // 属：优先简体中文（zh-hans），没有再回落繁体（zh-hant）。
  // PokeAPI 的 genera 数组里 zh-hant 常排在 zh-hans 前面，直接 find 会取到繁体。
  const genusZh =
    species.genera?.find((g) => g.language.name === 'zh-hans')?.genus ??
    species.genera?.find((g) => g.language.name === 'zh-hant')?.genus
  const varieties = species.varieties
  // 首选形态：调用方指定的形态 > 猜中的宝可梦条目 > 默认形态
  let preferredVariety =
    preferredFormKey !== undefined
      ? varieties.find((v) => v.pokemon.name === preferredFormKey)
      : undefined
  if (!preferredVariety && guessedMon && guessedMon.species?.name === species.name) {
    preferredVariety = varieties.find((v) => v.pokemon.name === guessedMon.name)
  }
  if (!preferredVariety) {
    preferredVariety = varieties.find((v) => v.is_default) ?? varieties[0]
  }
  const state: DetailBuildState = { species, built: new Set(), formsByVariety: new Map() }
  detailBuildStates.set(speciesKey, state)
  const firstMon = await fetchJson<ApiPokemon>(preferredVariety.pokemon.url)
  const firstForms = await buildVarietyForms(firstMon, species)
  state.built.add(preferredVariety.pokemon.name)
  state.formsByVariety.set(preferredVariety.pokemon.name, firstForms)
  const defaultFormKey =
    varieties.find((v) => v.is_default)?.pokemon.name ?? firstForms[0]?.key ?? speciesKey
  const detail: DexDetail = {
    id: species.id,
    nameEn: displaySpeciesName(species.name),
    nameZh,
    genusZh,
    forms: firstForms,
    defaultFormKey,
    basics: buildBasics(species),
  }
  // 缓存双写：请求 key（可能是形态 slug）与物种名都指向同一份详情，
  // 下次任一入口打开都命中。
  detailCache.set(speciesKey, detail)
  if (species.name !== speciesKey) detailCache.set(species.name, detail)
  detailCache.set(String(species.id), detail)
  // 第一阶段完成：先通知调用方渲染首形态
  notifyDetailProgress(speciesKey, detail, false)
  // 第二阶段：剩余形态补齐（单个失败不抛错，下次打开再补）
  const complete = await completeDetailForms(speciesKey, detail)
  if (complete) {
    detailComplete.add(detail)
    writeDetailDiskCache(speciesKey, detail)
    if (species.name !== speciesKey) writeDetailDiskCache(species.name, detail)
  }
  notifyDetailProgress(speciesKey, detail, true)
  return detail
}

/** 内存里只有首形态的详情（上次第二阶段失败）：补齐剩余形态。 */
async function finishDetailBuild(speciesKey: string, detail: DexDetail): Promise<DexDetail> {
  const complete = await completeDetailForms(speciesKey, detail)
  if (complete) {
    detailComplete.add(detail)
    writeDetailDiskCache(speciesKey, detail)
    const resolved = detailBuildStates.get(speciesKey)?.species.name
    if (resolved && resolved !== speciesKey) writeDetailDiskCache(resolved, detail)
  }
  notifyDetailProgress(speciesKey, detail, true)
  return detail
}

export interface PokemonDetailOptions {
  /** 优先先出的形态 key（如米立龙的 tatsugiri-stretchy）；没有则用默认形态。 */
  preferredFormKey?: string
  /**
   * 渐进回调：首形态就绪时先调一次（complete=false，可先渲染），
   * 全部形态就绪后再调一次（complete=true，只刷新形态行）。
   */
  onDetail?: (detail: DexDetail, complete: boolean) => void
}

export async function getPokemonDetail(
  nameOrId: string | number,
  opts?: PokemonDetailOptions,
): Promise<DexDetail> {
  const { speciesKey, formKey: aliasFormKey } = resolveDetailTarget(nameOrId)
  const preferredFormKey = opts?.preferredFormKey ?? aliasFormKey
  if (opts?.onDetail) {
    let subs = detailProgressSubs.get(speciesKey)
    if (!subs) {
      subs = new Set()
      detailProgressSubs.set(speciesKey, subs)
    }
    subs.add(opts.onDetail)
  }
  try {
    // 1) 内存缓存：完整的直接返回；没拉全的先通知已有部分、后台补齐。
    const memHit = detailCache.get(speciesKey)
    if (memHit && detailComplete.has(memHit)) return memHit
    if (memHit) {
      if (opts?.onDetail) {
        try {
          opts.onDetail(memHit, false)
        } catch {
          /* 忽略 */
        }
      }
      const inflight = detailInflight.get(speciesKey)
      if (inflight) return inflight
      const p = finishDetailBuild(speciesKey, memHit)
      detailInflight.set(speciesKey, p)
      try {
        return await p
      } finally {
        detailInflight.delete(speciesKey)
      }
    }
    // 2) 磁盘缓存（跨会话）：建好的详情直接用，零请求。
    const diskHit = getDetailDiskEntry(speciesKey)
    if (diskHit) {
      detailCache.set(speciesKey, diskHit)
      detailCache.set(String(diskHit.id), diskHit)
      detailComplete.add(diskHit)
      return diskHit
    }
    // 3) 在途去重：同物种并发只建一次。
    const inflight = detailInflight.get(speciesKey)
    if (inflight) return inflight
    const p = buildPokemonDetail(speciesKey, preferredFormKey)
    detailInflight.set(speciesKey, p)
    try {
      return await p
    } finally {
      detailInflight.delete(speciesKey)
    }
  } finally {
    if (opts?.onDetail) detailProgressSubs.get(speciesKey)?.delete(opts.onDetail)
  }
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
  /** 按版本全量分组的介绍（groupFlavorTexts；种子里有则直接用，无则现算）。 */
  flavors?: FlavorTextRow[]
  /** 结构化能力变化（PokeAPI move.stat_changes），如剑舞 [{ stat: 'attack', change: 2 }]；无变化为空数组。 */
  statChanges?: Array<{ stat: string; change: number }>
  /** 追加效果概率（宝冠军口径，Showdown champions mod）；无追加效果为空/缺省。 */
  secondaryChances?: number[]
  /** 可变威力上限（捏碎 120 / 硬压 100，宝冠军口径）；power 为 null 时显示。 */
  powerCap?: number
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
  /** 按版本全量分组的介绍（groupFlavorTexts 的输出；无则该招式无风味文本）。 */
  flavors?: FlavorTextRow[] | null
  pinyin?: string | null
  statChanges?: Array<{ stat: string; change: number }>
  secondaryChances?: number[]
  powerCap?: number
}

export interface SeedAbilityOwner {
  pokemon: string
  species: string
  zh?: string | null
  hidden: boolean
}

/** Z 招式（v1.2.7）：招式图鉴「Z招式」筛选的依据。
 * 35 个 Z 招式在种子表里是 53 条：18 个属性 Z 招式各分物理/特殊两条
 * （PokeAPI 里就是两个独立招式，如 devastating-drake--physical /
 * --special），17 个专属 Z 招式各一条。全部 53 条已逐条核对：PokeAPI
 * 200、pp=1、第七世代，种子表里全有。注意 pp==1 不能当判定条件——
 * 复生祈祷、写生、挣扎也是 pp=1，但不是 Z 招式。 */
export const Z_MOVE_SLUGS: ReadonlySet<string> = new Set([
  '10-000-000-volt-thunderbolt',
  'acid-downpour--physical',
  'acid-downpour--special',
  'all-out-pummeling--physical',
  'all-out-pummeling--special',
  'black-hole-eclipse--physical',
  'black-hole-eclipse--special',
  'bloom-doom--physical',
  'bloom-doom--special',
  'breakneck-blitz--physical',
  'breakneck-blitz--special',
  'catastropika',
  'clangorous-soulblaze',
  'continental-crush--physical',
  'continental-crush--special',
  'corkscrew-crash--physical',
  'corkscrew-crash--special',
  'devastating-drake--physical',
  'devastating-drake--special',
  'extreme-evoboost',
  'genesis-supernova',
  'gigavolt-havoc--physical',
  'gigavolt-havoc--special',
  'guardian-of-alola',
  'hydro-vortex--physical',
  'hydro-vortex--special',
  'inferno-overdrive--physical',
  'inferno-overdrive--special',
  'lets-snuggle-forever',
  'light-that-burns-the-sky',
  'malicious-moonsault',
  'menacing-moonraze-maelstrom',
  'never-ending-nightmare--physical',
  'never-ending-nightmare--special',
  'oceanic-operetta',
  'pulverizing-pancake',
  'savage-spin-out--physical',
  'savage-spin-out--special',
  'searing-sunraze-smash',
  'shattered-psyche--physical',
  'shattered-psyche--special',
  'sinister-arrow-raid',
  'soul-stealing-7-star-strike',
  'splintered-stormshards',
  'stoked-sparksurfer',
  'subzero-slammer--physical',
  'subzero-slammer--special',
  'supersonic-skystrike--physical',
  'supersonic-skystrike--special',
  'tectonic-rage--physical',
  'tectonic-rage--special',
  'twinkle-tackle--physical',
  'twinkle-tackle--special',
])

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
        // 种子纠错（不改种子文件，加载时覆盖）：Special Order 官方中文名
        // “特级”（神奇宝贝百科 / Bulbapedia 一致，2026-12-27 核实），种子 zh
        // 为空、说明少“1阶”；315 个特性里唯一无中文名的一条。
        const specialOrder = json['special-order']
        if (specialOrder) {
          specialOrder.zh = '特级'
          specialOrder.pinyin = 'teji'
          specialOrder.effect = '出场时，特攻会提高1阶。'
          specialOrder.effectLang = 'zh'
        }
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

/* ------------------------------------------------------------------ */
/* 精灵球 / 蛋群 / 游戏图鉴种子（v1.1.3，与招式/特性种子同路：构建时生成、 */
/* 打包进 App、离线可用；自动同步每天刷新）                              */
/* ------------------------------------------------------------------ */

export interface SeedBallDetail {
  slug: string
  en: string
  zh: string
  pinyin?: string | null
  /** 球的图标（PokeAPI 物品图，jsDelivr）。 */
  sprite: string
  /** 价格（PokeAPI cost；全部精灵球都是 null，没有就留空、不编造）。 */
  cost: number | null
  /** 捕获率倍率/效果（具体数值，如“对水/虫 ×3”；没有数值时为文字说明）。 */
  rate: string | null
  desc: string | null
  descLang?: string | null
}

let seedBallsPromise: Promise<SeedBallDetail[]> | null = null

/** 加载内置精灵球表（38 只，单例；失败返回空数组）。 */
export function loadSeedBalls(): Promise<SeedBallDetail[]> {
  if (!seedBallsPromise) {
    seedBallsPromise = (async () => {
      try {
        const res = await fetch(ballDetailsUrl)
        if (!res.ok) return []
        const json = (await res.json()) as { balls?: SeedBallDetail[] }
        return Array.isArray(json.balls) ? json.balls : []
      } catch {
        return []
      }
    })()
  }
  return seedBallsPromise
}

/* ------------------------------------------------------------------ */
/* 内置全量道具详情种子表（v1.2.8，与招式/特性种子同路）                  */
/* ------------------------------------------------------------------ */

/**
 * 道具图鉴种子条目（scripts/gen-item-details.mjs 生成，551 条，v1.2.9 起
 * 招式学习组与掉落材料组整个排除，v1.2.10 起贵重物品和剧情道具组整个排除）。
 * group：四组主分组 held / evolution / berry / medicine；
 * champions：宝冠军可携带（Serebii 宝冠军道具页核对，173 个，跨组标记）；
 * flavor：PokeAPI 中文 flavor（zh-hans，无则 null，不翻译、不编造）；
 * effect：PokeAPI 英文 short effect（effect 只有英文，effectLang 'en'）。
 * 精灵球三类不收（精灵球图鉴已有了）。
 */
export interface SeedItemDetail {
  zh?: string | null
  en: string
  id: number | null
  category: string
  categoryZh: string
  group: 'held' | 'evolution' | 'berry' | 'medicine'
  champions: boolean
  flavor?: string | null
  effect?: string | null
  effectLang?: string | null
  pinyin?: string | null
  sprite: string
}

let seedItemDetails: Record<string, SeedItemDetail> | null = null
let seedItemDetailsPromise: Promise<Record<string, SeedItemDetail>> | null = null

/** 加载内置全量道具详情表（551 条，单例；失败返回空对象）。 */
export function loadSeedItemDetails(): Promise<Record<string, SeedItemDetail>> {
  if (!seedItemDetailsPromise) {
    seedItemDetailsPromise = (async () => {
      try {
        const res = await fetch(itemDetailsUrl)
        if (!res.ok) return {}
        const json = (await res.json()) as Record<string, SeedItemDetail>
        // 中文名覆盖表（item-zh-override.json）：种子里错写或缺失的官方名
        // （Roseli Berry 种子 zh 为 null、Spell Tag 种子错写“咒术之符”）。
        // 只改内存里的 zh/pinyin，不改种子文件；覆盖表加载失败时静默回落种子值。
        try {
          const oRes = await fetch(itemZhOverrideUrl)
          if (oRes.ok) {
            const overrides = (await oRes.json()) as Record<string, { zh?: string; pinyin?: string }>
            for (const [slug, o] of Object.entries(overrides)) {
              const it = json[slug]
              if (!it) continue
              if (typeof o.zh === 'string' && o.zh) it.zh = o.zh
              if (typeof o.pinyin === 'string' && o.pinyin) it.pinyin = o.pinyin
            }
          }
        } catch {
          // 回落种子值
        }
        // 种子纠错（不改种子文件，加载时覆盖；2026-12-27 数据层审计）：
        // - 胆怯球是宝冠军可带道具，种子 champions=false（生成时漏收
        //   Serebii Miscellaneous 区），可带总数应为 178；
        // - 妖精之羽是妖精属性强化道具（×1.2），种子分类写成携带道具、
        //   无 effect，计算器映射在 champions-items.ts 同步修正；
        // - 洛玫果种子无中文名/说明（中文名走 item-zh-override 覆盖表），
        //   说明按其它属性抗性树果的官方句式补；
        // - 一批 PokeAPI 英文 effect 是旧世代口径（一般宝石 ×1.5、节拍器
        //   10%、先制之爪 18.75%、光粉回避率等），按现行数值改正。
        const itemFixes: Record<string, Partial<SeedItemDetail>> = {
          'adrenaline-orb': {
            champions: true,
            effect: 'Held: When the holder is affected by Intimidate, its Speed is raised by one stage.',
          },
          'fairy-feather': {
            category: 'type-enhancement',
            categoryZh: '属性强化',
            effect: 'Held: Fairy-Type moves from holder do 20% more damage.',
            effectLang: 'en',
          },
          'roseli-berry': {
            flavor: '让宝可梦携带后，在受到效果绝佳的妖精属性招式攻击时，能令其威力减弱。',
            effect: 'Held: Consumed when struck by a super-effective Fairy-type attack to halve the damage.',
            effectLang: 'en',
          },
          'normal-gem': {
            effect: 'Held: When the holder uses a damaging Normal-type move, the move has 1.3× power and this item is consumed.',
          },
          metronome: {
            effect: 'Held: Consecutive uses of the same move gain a cumulative 20% damage boost each time, up to 100%.',
          },
          'quick-claw': {
            effect: 'Held: Holder has a 20% chance to move first in its priority bracket.',
          },
          'bright-powder': {
            effect: 'Held: The accuracy of attacks against the holder is 0.9×.',
          },
          // 大葱在种子里的 slug 是 stick（PokeAPI 旧名），不是 leek。
          stick: {
            effect: 'Held: Raises the critical hit ratio of Farfetch’d and Sirfetch’d by two stages.',
          },
          'light-clay': {
            effect: 'Held: Light Screen, Reflect, and Aurora Veil used by the holder last 8 rounds instead of 5.',
          },
          'icy-rock': {
            effect: 'Held: Snow set by the holder lasts 8 rounds instead of 5.',
          },
          'mental-herb': {
            effect: 'Held: Consumed to cure infatuation, Taunt, Encore, Torment, Disable, Heal Block, and Cursed Body.',
          },
          'binding-band': {
            effect: 'Held: Multi-turn trapping moves deal 1/6 of the target’s max HP per turn instead of 1/8.',
          },
          'white-herb': {
            effect: 'Held: Consumed when one of the holder’s stats is lowered, restoring it to normal.',
          },
          'kings-rock': {
            effect: 'Held: Damaging moves gain a 10% chance to make their target flinch.',
          },
          'light-ball': {
            effect: 'Held: Doubles Pikachu’s Attack and Special Attack.',
          },
          'iron-ball': {
            effect: 'Held: Holder’s Speed is halved and it becomes grounded: Ground-type moves, Spikes, Toxic Spikes, and Arena Trap affect it.',
          },
          'mirror-herb': {
            effect: 'Held: Consumed to copy an opponent’s stat increases once.',
            effectLang: 'en',
          },
        }
        for (const [slug, fix] of Object.entries(itemFixes)) {
          const it = json[slug]
          if (it) Object.assign(it, fix)
        }
        seedItemDetails = json
        return json
      } catch {
        return {}
      }
    })()
  }
  return seedItemDetailsPromise
}

/** 同步取已加载的种子道具详情（未加载返回 undefined；先调 loadSeedItemDetails）。 */
export function getSeedItemDetail(slug: string): SeedItemDetail | undefined {
  return seedItemDetails?.[toSlug(slug)]
}

export interface SeedEggMember {
  id: number
  slug: string
  zh: string | null
}

export interface SeedEggGroup {
  slug: string
  en: string
  zh: string
  /** PokeAPI 给的中文名（游戏内叫法不带“群”，如“虫群”对应 zhApi “昆虫”）。 */
  zhApi?: string | null
  aliases?: string[]
  pinyin?: string | null
  count: number
  members: SeedEggMember[]
}

let seedEggGroupsPromise: Promise<SeedEggGroup[]> | null = null

/** 加载内置蛋群表（15 群，含全部成员；单例；失败返回空数组）。 */
export function loadSeedEggGroups(): Promise<SeedEggGroup[]> {
  if (!seedEggGroupsPromise) {
    seedEggGroupsPromise = (async () => {
      try {
        const res = await fetch(eggGroupsUrl)
        if (!res.ok) return []
        const json = (await res.json()) as { groups?: SeedEggGroup[] }
        return Array.isArray(json.groups) ? json.groups : []
      } catch {
        return []
      }
    })()
  }
  return seedEggGroupsPromise
}

export interface SeedGameDexEntry {
  /** 该游戏图鉴里的编号（不是全国图鉴号）。 */
  no: number
  id: number
  slug: string
  zh: string | null
}

export interface SeedGameDex {
  slug: string
  en: string
  zh: string
  gameZh: string | null
  gameSlug: string | null
  count: number
  entries: SeedGameDexEntry[]
}

let seedGameDexesPromise: Promise<SeedGameDex[]> | null = null

/** 加载内置游戏图鉴表（全国 + 各地区图鉴；单例；失败返回空数组）。 */
export function loadSeedGameDexes(): Promise<SeedGameDex[]> {
  if (!seedGameDexesPromise) {
    seedGameDexesPromise = (async () => {
      try {
        const res = await fetch(gameDexesUrl)
        if (!res.ok) return []
        const json = (await res.json()) as { dexes?: SeedGameDex[] }
        return Array.isArray(json.dexes) ? json.dexes : []
      } catch {
        return []
      }
    })()
  }
  return seedGameDexesPromise
}

export interface SeedSubForm {
  /** 亚形态立绘（App 内置相对路径，如 sub-form-sprites/vivillon-polar.png；
   * 像素图——官方原画只有默认形态才有；没有单独立绘的为 null，用主形态兜底）。 */
  sprite: string | null
  shiny: string | null
}

let seedSubForms: Record<string, SeedSubForm> | null = null
let seedSubFormsPromise: Promise<Record<string, SeedSubForm>> | null = null

/** 加载内置亚形态立绘表（228 个，28 个多形态物种；单例；失败返回空对象）。 */
export function loadSeedSubForms(): Promise<Record<string, SeedSubForm>> {
  if (!seedSubFormsPromise) {
    seedSubFormsPromise = (async () => {
      try {
        const res = await fetch(subFormsUrl)
        if (!res.ok) return {}
        const json = (await res.json()) as { forms?: Record<string, SeedSubForm> }
        seedSubForms = json.forms ?? {}
        return seedSubForms
      } catch {
        return {}
      }
    })()
  }
  return seedSubFormsPromise
}

/** 同步取已加载的亚形态立绘（未加载返回 undefined；先调 loadSeedSubForms）。 */
export function getSeedSubForm(formName: string): SeedSubForm | undefined {
  return seedSubForms?.[toSlug(formName)]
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
        // 招式中文名纠错（MOVE_ZH_CORRECTIONS）：种子 zh-hans 里个别招式错用台版旧名。
        nameZh: MOVE_ZH_CORRECTIONS[slug] ?? entry.zh ?? undefined,
        type: entry.type,
        category: entry.category as MoveDetail['category'],
        power: entry.power,
        accuracy: entry.accuracy,
        pp: entry.pp,
        priority: entry.priority,
        effectZh: entry.effectLang === 'zh' ? entry.effect ?? undefined : undefined,
        effectEn: entry.effectLang === 'en' ? entry.effect ?? undefined : undefined,
        flavors: entry.flavors ?? undefined,
        statChanges: entry.statChanges ?? [],
        secondaryChances: entry.secondaryChances ?? [],
        powerCap: entry.powerCap,
      }
    }
    // 种子没有才实时取 PokeAPI。一次抖动不直接报错：等 800ms 再试一次，
    // 第二次还失败才抛给调用方显示加载失败（v1.2.7）。
    let move: ApiMove
    try {
      move = await fetchJson<ApiMove>(`${BASE}/move/${slug}/`)
    } catch {
      await new Promise((r) => setTimeout(r, 800))
      move = await fetchJson<ApiMove>(`${BASE}/move/${slug}/`)
    }
    const nameZh = MOVE_ZH_CORRECTIONS[slug] ?? pickZhName(move.names)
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
      flavors: groupFlavorTexts(move.flavor_text_entries),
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
