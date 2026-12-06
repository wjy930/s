/**
 * 数据层 API。
 * 队伍：打包进应用的种子 src/data/seed/teams.json（构建时同步脚本生成）+
 * 玩家上传（CloudBase 云端 + 本机，见 src/lib/user-teams.ts）。
 * 使用率：浏览器直接拉 championsbattledata.com API（CORS *，官方 Pokémon HOME
 * 排位数据；榜单只有名次，没有每只宝可梦的使用率百分比，绝不编造）。
 */

import teamsUrl from '../data/seed/teams.json?url'
import spritesUrl from '../data/seed/sprites.json?url'
import usageSeedUrl from '../data/seed/usage.json?url'
import { getRankedName } from './names'
import { getBundledSyncStatus, loadRemoteTeams, loadRemoteUsage } from './remote-data'
import type { DexEntry, Team, UsageEntry } from './types'
import { isTeam } from './types'
import { getAllUserTeams } from './user-teams'

export interface DataStatus {
  source: 'live' | 'seed' | 'unavailable'
  fetchedAt?: string
}

/** 判断错误是否为跨域 / 网络被拦截类错误（用于给用户友好提示）。 */
export function isCorsError(e: unknown): boolean {
  if (e instanceof TypeError) {
    // fetch 在 CORS / 离线 / DNS 失败时抛 TypeError
    return true
  }
  const message = e instanceof Error ? e.message : String(e)
  return /cors|network|failed to fetch|load failed/i.test(message)
}

// ---------------------------------------------------------------------------
// 队伍配置
// ---------------------------------------------------------------------------

let bundledTeamsPromise: Promise<Team[]> | null = null

/** sprites.json 的键：`物种英文|形态中文标签`；上传队伍的超级进化没存
 * form 标签时用 isMega 补“超级进化”。 */
export function spriteMapKey(speciesEn: string, form?: string, isMega?: boolean): string {
  return `${speciesEn}|${form ?? (isMega ? '超级进化' : '')}`
}

/** 构建时解析的成员精灵图（scripts/resolve-sprites.mjs 生成；缺失时为空对象，UI 回落纯文字）。 */
let spriteMapPromise: Promise<Record<string, string>> | null = null

async function loadSpriteMap(): Promise<Record<string, string>> {
  if (!spriteMapPromise) {
    spriteMapPromise = (async () => {
      try {
        const res = await fetch(spritesUrl)
        if (!res.ok) return {}
        const data: unknown = await res.json()
        return data && typeof data === 'object' ? (data as Record<string, string>) : {}
      } catch {
        return {}
      }
    })()
  }
  return spriteMapPromise
}

/** 种子立绘地址（Pikalytics 3D）；没有返回 null，由调用方回落原画/像素图。 */
export async function getSeedSpriteUrl(
  speciesEn: string,
  form?: string,
  isMega?: boolean,
): Promise<string | null> {
  const map = await loadSpriteMap()
  return map[spriteMapKey(speciesEn, form, isMega)] ?? null
}

/** 打包进应用的种子队伍（只拉一次，失败时返回空数组并由调用方提示）。 */
async function loadBundledTeams(): Promise<Team[]> {
  if (!bundledTeamsPromise) {
    bundledTeamsPromise = (async () => {
      try {
        const res = await fetch(teamsUrl)
        if (!res.ok) return []
        const data: unknown = await res.json()
        if (!Array.isArray(data)) return []
        return data.filter(isTeam)
      } catch {
        return []
      }
    })()
  }
  return bundledTeamsPromise
}

/**
 * 种子队伍（v1.1.10）：优先用启动时后台拉到的远端新数据（见 remote-data.ts），
 * 没有（离线/还没拉到/拉取失败）就用包里带的种子兜底。两种来源都要过
 * isTeam 校验、都要套精灵图。fetchedAt 取数据的 generatedAt（远端优先）。
 */
async function loadSeedTeams(): Promise<{ teams: Team[]; ok: boolean; generatedAt: string }> {
  const [remote, bundled, sprites, bundledStatus] = await Promise.all([
    loadRemoteTeams(),
    loadBundledTeams(),
    loadSpriteMap(),
    getBundledSyncStatus(),
  ])
  const raw = remote?.teams ?? bundled
  const generatedAt = remote?.generatedAt || bundledStatus?.generatedAt || ''
  const teams = raw.map((t) => ({
    ...t,
    members: t.members.map((m) => {
      const sprite = sprites[spriteMapKey(m.speciesEn, m.form, m.isMega)]
      return sprite ? { ...m, sprite } : m
    }) as Team['members'],
  }))
  return { teams, ok: teams.length > 0, generatedAt }
}

/** 拉取高手队伍配置：种子（MetaPulse / poch.ms / pokemonchamp.club）+
 * 玩家上传（云端 + 本机）。种子不可用时仍返回玩家上传的队伍。 */
export async function fetchTeams(): Promise<{ teams: Team[]; status: DataStatus }> {
  const [{ teams: seedTeams, ok, generatedAt }, userResult] = await Promise.all([
    loadSeedTeams(),
    getAllUserTeams(),
  ])
  const userTeams = userResult.teams
  const seen = new Set(userTeams.map((t) => t.id))
  // 玩家上传的队伍入库时没存图（v1.2.0 前）：渲染前同样套一次种子立绘，
  // 已存的无图队伍在主列表也能显示成员图；上传校验与其它逻辑不动。
  const sprites = await loadSpriteMap()
  const userTeamsWithSprites = userTeams.map((t) => ({
    ...t,
    members: t.members.map((m) => {
      if (m.sprite) return m
      const sprite = sprites[spriteMapKey(m.speciesEn, m.form, m.isMega)]
      return sprite ? { ...m, sprite } : m
    }) as Team['members'],
  }))
  const teams: Team[] = [
    ...userTeamsWithSprites,
    ...seedTeams.filter((t) => !seen.has(t.id)),
  ]
  return {
    teams,
    status: ok
      ? { source: 'seed', fetchedAt: generatedAt || new Date().toISOString() }
      : { source: 'unavailable' },
  }
}

// ---------------------------------------------------------------------------
// 使用率（championsbattledata.com，官方 Pokémon HOME 排位数据）
// ---------------------------------------------------------------------------

const BATTLE_DATA_BASE = 'https://championsbattledata.com/api'

type UsageFormat = 'double' | 'single'

function apiFormat(format: UsageFormat): 'Doubles' | 'Singles' {
  return format === 'single' ? 'Singles' : 'Doubles'
}

interface RankingsResponse {
  season?: string
  /** 接口自带的完整赛季列表，如 ["Current","M9","M8",…]，第一项非 Current 的即当前赛季。 */
  seasons?: string[]
  format?: string
  total?: number
  rankings?: Array<{
    position: number
    name: string
    battleName?: string
    slug: string
    showdownId?: string
  }>
}

/** 赛季/赛制维度的榜单缓存（数据是每日快照，会话内积极缓存）。 */
const rankingsCache = new Map<string, { entries: UsageEntry[]; fetchedAt: string }>()

/**
 * 拉取使用率榜单。
 * @param season 赛季，如 'Current' / 'M9' / 'M8' … 'M1'
 * @param format 'double' 双打 / 'single' 单打
 * 榜单只有名次，没有每只宝可梦的使用率百分比——绝不编造百分比。
 * 中文名与图鉴编号来自种子 names.json，种子未覆盖时显示英文名。
 * 种子优先（v1.1.3）：当前赛季先用打包进 App 的种子数据即时渲染
 * （离线/不挂梯子也能看），后台再拉新的覆盖缓存；网络不通时直接用
 * 种子，不报错、不空白。往届赛季没有种子，走原有联网逻辑。
 */
export async function fetchUsage(
  season: string,
  format: 'double' | 'single',
  force = false,
): Promise<{ entries: UsageEntry[]; status: DataStatus }> {
  const cacheKey = `${season}|${format}`
  const cached = rankingsCache.get(cacheKey)
  if (!force && cached) {
    return { entries: cached.entries, status: { source: 'live', fetchedAt: cached.fetchedAt } }
  }
  if (!force && season === 'Current') {
    const seed = await loadUsageSeed()
    const seedRankings = seed?.rankings[format]
    if (seedRankings && seedRankings.length > 0) {
      // 后台拉新：成功则更新缓存（下次打开即为新数据），失败静默留种子。
      void refreshUsageLive(season, format)
      const entries: UsageEntry[] = seedRankings.map((r) => ({
        rank: r.rank,
        nameZh: r.nameZh,
        nameEn: r.nameEn,
        id: r.id,
        slug: r.slug,
      }))
      return { entries, status: { source: 'seed', fetchedAt: seed.generatedAt } }
    }
  }
  return fetchUsageLive(season, format)
}

/** 联网拉取榜单（原 fetchUsage 的网络部分；失败时抛错，由调用方决定兜底）。 */
async function fetchUsageLive(
  season: string,
  format: 'double' | 'single',
): Promise<{ entries: UsageEntry[]; status: DataStatus }> {
  const cacheKey = `${season}|${format}`
  const url = `${BATTLE_DATA_BASE}/rankings?format=${apiFormat(format)}&season=${encodeURIComponent(season)}`
  let res: Response
  try {
    res = await fetch(url)
  } catch (e) {
    throw new Error(
      isCorsError(e)
        ? '网络连接失败：请检查网络后重试（使用率数据需联网获取）'
        : `使用率数据加载失败：${e instanceof Error ? e.message : String(e)}`,
    )
  }
  if (!res.ok) {
    throw new Error(`使用率数据加载失败（HTTP ${res.status}），请稍后重试`)
  }
  const data = (await res.json()) as RankingsResponse
  const rankings = Array.isArray(data.rankings) ? data.rankings : []
  const entries: UsageEntry[] = []
  for (const r of rankings) {
    if (typeof r.position !== 'number' || typeof r.name !== 'string' || typeof r.slug !== 'string') {
      continue
    }
    const ranked = await getRankedName(r.slug)
    entries.push({
      rank: r.position,
      nameZh: ranked?.nameZh ?? r.name,
      nameEn: r.name,
      id: ranked?.id ?? 0,
      slug: r.slug,
    })
  }
  entries.sort((a, b) => a.rank - b.rank)
  const fetchedAt = new Date().toISOString()
  rankingsCache.set(cacheKey, { entries, fetchedAt })
  return { entries, status: { source: 'live', fetchedAt } }
}

/** 后台拉取最新榜单并更新缓存（种子渲染后调用；失败返回 null，不抛错）。 */
const liveRefreshPromises = new Map<
  string,
  Promise<{ entries: UsageEntry[]; status: DataStatus } | null>
>()
export function refreshUsageLive(
  season: string,
  format: 'double' | 'single',
): Promise<{ entries: UsageEntry[]; status: DataStatus } | null> {
  const key = `${season}|${format}`
  // 已是联网新数据时不用再拉。
  if (rankingsCache.has(key)) return Promise.resolve(null)
  const existing = liveRefreshPromises.get(key)
  if (existing) return existing
  const p = (async () => {
    try {
      return await fetchUsageLive(season, format)
    } catch {
      return null
    }
  })()
  liveRefreshPromises.set(key, p)
  void p.finally(() => {
    if (liveRefreshPromises.get(key) === p) liveRefreshPromises.delete(key)
  })
  return p
}

/** 使用率种子（构建/同步时拉好的官方数据，随 App 一起发；见 scripts/gen-usage-seed.mjs）。 */
export interface UsageSeed {
  generatedAt: string
  seasons: string[]
  currentSeason: number
  rankings: Record<
    'double' | 'single',
    Array<{ rank: number; nameZh: string; nameEn: string; id: number; slug: string }>
  >
  details: Record<
    string,
    {
      moves?: Array<{ name: string; share: number }>
      items?: Array<{ name: string; share: number }>
      abilities?: Array<{ name: string; share: number }>
      natures?: Array<{ name: string; share: number }>
      pointsDist?: number[]
      teammates?: string[]
    }
  >
}

let usageSeedPromise: Promise<UsageSeed | null> | null = null

/**
 * 使用率种子（v1.1.10）：优先用启动时后台拉到的远端新数据，没有就用
 * 包里带的（构建/同步时拉好的官方数据，随 App 一起发）。
 */
export function loadUsageSeed(): Promise<UsageSeed | null> {
  return (async () => {
    const remote = await loadRemoteUsage()
    if (remote) return remote
    if (!usageSeedPromise) {
      usageSeedPromise = (async () => {
        try {
          const res = await fetch(usageSeedUrl)
          if (!res.ok) return null
          const data: unknown = await res.json()
          if (!data || typeof data !== 'object') return null
          const seed = data as UsageSeed
          if (!seed.rankings || !seed.details) return null
          return seed
        } catch {
          return null
        }
      })()
    }
    return usageSeedPromise
  })()
}

/** 种子里的赛季列表（联网失败时的兜底，供 season.ts 用）。 */
export async function getSeedSeasons(): Promise<string[]> {
  const seed = await loadUsageSeed()
  return seed?.seasons ?? []
}

function seedDetailToEntry(
  seed: UsageSeed,
  format: 'double' | 'single',
  slug: string,
): UsageEntry | null {
  const detail = seed.details[`${format}|${slug}`]
  if (!detail) return null
  const ranked = seed.rankings[format]?.find((r) => r.slug === slug)
  const toShare = (
    rows: Array<{ name: string; share: number }> | undefined,
  ): { nameZh: string; share: number }[] =>
    (rows ?? []).map((r) => ({ nameZh: r.name, share: r.share }))
  return {
    rank: ranked?.rank ?? 0,
    nameZh: ranked?.nameZh ?? slug,
    nameEn: ranked?.nameEn ?? slug,
    id: ranked?.id ?? 0,
    slug,
    moves: toShare(detail.moves),
    items: toShare(detail.items),
    abilities: toShare(detail.abilities),
    natures: toShare(detail.natures),
    pointsDist: detail.pointsDist,
    teammates: detail.teammates,
  }
}

/** 赛季列表：榜单响应自带的 seasons 数组（如 ["Current","M9","M8",…]）。会话内只拉一次，失败返回空数组由调用方兜底。 */
let seasonsPromise: Promise<string[]> | null = null
export function fetchSeasons(): Promise<string[]> {
  if (!seasonsPromise) {
    seasonsPromise = (async () => {
      try {
        const res = await fetch(`${BATTLE_DATA_BASE}/rankings?format=Doubles&season=Current`)
        if (!res.ok) return []
        const data = (await res.json()) as RankingsResponse
        return Array.isArray(data.seasons) ? data.seasons : []
      } catch {
        // 联网失败时用种子里的赛季列表兜底（离线也能切赛季）。
        return getSeedSeasons()
      }
    })()
  }
  return seasonsPromise
}

interface BattleRow {  category?: string
  rank?: number
  name?: string
  percentage?: string
  percentage_value?: number | null
  stat_up?: string
  stat_down?: string
  hp_points?: string
  attack_points?: string
  defense_points?: string
  sp_atk_points?: string
  sp_def_points?: string
  speed_points?: string
}

interface BattleResponse {
  pokemon?: string
  showdownId?: string
  format?: string
  season?: string
  date?: string
  error?: string
  rows?: BattleRow[]
}

/** 单只宝可梦详情缓存（每日快照，会话内积极缓存）。 */
const battleCache = new Map<string, UsageEntry>()

function shareItems(rows: BattleRow[], category: string): { nameZh: string; share: number }[] {
  return rows
    .filter((r) => r.category === category && typeof r.name === 'string')
    .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))
    .map((r) => ({
      nameZh: r.name as string,
      share: typeof r.percentage_value === 'number' ? r.percentage_value : 0,
    }))
}

function toPoints(value: string | undefined): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

/**
 * 拉取单只宝可梦的使用详情：招式/道具/特性/性格（带占比）、最常见能力点数
 * 分配、队友（只有名次，无占比）。
 * @param slug 榜单 slug，如 'rillaboom' / 'indeedee-f'
 * 种子优先（v1.1.3）：当前赛季先用种子详情即时渲染，后台再拉新的覆盖缓存。
 */
export async function fetchUsageDetail(
  season: string,
  format: 'double' | 'single',
  slug: string,
): Promise<UsageEntry> {
  const cacheKey = `${season}|${format}|${slug}`
  const cached = battleCache.get(cacheKey)
  if (cached) return cached
  if (season === 'Current') {
    const seed = await loadUsageSeed()
    const entry = seed ? seedDetailToEntry(seed, format, slug) : null
    if (entry) {
      void refreshUsageDetailLive(season, format, slug)
      return entry
    }
  }
  return fetchUsageDetailLive(season, format, slug)
}

/** 后台拉取最新使用详情并更新缓存（种子渲染后调用；失败返回 null，不抛错）。 */
const detailRefreshPromises = new Map<string, Promise<UsageEntry | null>>()
export function refreshUsageDetailLive(
  season: string,
  format: 'double' | 'single',
  slug: string,
): Promise<UsageEntry | null> {
  const key = `${season}|${format}|${slug}`
  // 已是联网新数据时不用再拉（调用方已渲染的就是这份）。
  if (battleCache.has(key)) return Promise.resolve(null)
  const existing = detailRefreshPromises.get(key)
  if (existing) return existing
  const p = (async () => {
    try {
      return await fetchUsageDetailLive(season, format, slug)
    } catch {
      return null
    }
  })()
  detailRefreshPromises.set(key, p)
  void p.finally(() => {
    if (detailRefreshPromises.get(key) === p) detailRefreshPromises.delete(key)
  })
  return p
}

/** 联网拉取单只使用详情（原 fetchUsageDetail 的网络部分）。 */
async function fetchUsageDetailLive(
  season: string,
  format: 'double' | 'single',
  slug: string,
): Promise<UsageEntry> {
  const cacheKey = `${season}|${format}|${slug}`
  const url = `${BATTLE_DATA_BASE}/battle/${apiFormat(format)}/${encodeURIComponent(slug)}?season=${encodeURIComponent(season)}`
  let res: Response
  try {
    res = await fetch(url)
  } catch (e) {
    throw new Error(
      isCorsError(e)
        ? '网络连接失败：请检查网络后重试（使用详情需联网获取）'
        : `使用详情加载失败：${e instanceof Error ? e.message : String(e)}`,
    )
  }
  if (!res.ok) {
    throw new Error(`使用详情加载失败（HTTP ${res.status}），请稍后重试`)
  }
  const data = (await res.json()) as BattleResponse
  if (data.error || !Array.isArray(data.rows)) {
    throw new Error(`未找到该宝可梦的使用数据（${slug}）`)
  }
  const rows = data.rows
  const ranked = await getRankedName(slug)
  // 最常见能力点数分配（stat_points 第 1 名）：六项 0–32 点数。
  const topSpread = rows
    .filter((r) => r.category === 'stat_points')
    .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))[0]
  const pointsDist = topSpread
    ? [
        toPoints(topSpread.hp_points),
        toPoints(topSpread.attack_points),
        toPoints(topSpread.defense_points),
        toPoints(topSpread.sp_atk_points),
        toPoints(topSpread.sp_def_points),
        toPoints(topSpread.speed_points),
      ]
    : undefined
  const teammates = rows
    .filter((r) => r.category === 'teammate' && typeof r.name === 'string')
    .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))
    .map((r) => r.name as string)
  const entry: UsageEntry = {
    rank: 0,
    nameZh: ranked?.nameZh ?? data.pokemon ?? slug,
    nameEn: data.pokemon ?? slug,
    id: ranked?.id ?? 0,
    slug,
    moves: shareItems(rows, 'move'),
    items: shareItems(rows, 'held_item'),
    abilities: shareItems(rows, 'ability'),
    natures: shareItems(rows, 'stat_alignment'),
    pointsDist,
    teammates,
  }
  battleCache.set(cacheKey, entry)
  return entry
}

/**
 * TODO(数据 agent)：按图鉴编号或中/英文名取图鉴条目。
 * 来源：PokeAPI（图鉴/种族值/招式习得表），中文名需映射表。
 */
export async function fetchDexEntry(idOrName: string): Promise<DexEntry> {
  void idOrName
  throw new Error('not implemented yet')
}

/**
 * TODO(数据 agent)：按招式名取招式详情（威力/命中/属性/类别/效果）。
 * 招式详情类型由数据 agent 与图鉴页签协商后补到 types.ts。
 */
export async function fetchMove(name: string): Promise<unknown> {
  void name
  throw new Error('not implemented yet')
}

/**
 * TODO(数据 agent)：图鉴搜索（中/英文名、图鉴编号前缀匹配）。
 */
export async function searchPokemon(query: string): Promise<DexEntry[]> {
  void query
  throw new Error('not implemented yet')
}
