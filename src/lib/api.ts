/**
 * 数据层 API。
 * 队伍：打包进应用的种子 src/data/seed/teams.json（构建时同步脚本生成）+
 * 玩家上传（CloudBase 云端 + 本机，见 src/lib/user-teams.ts）。
 * 使用率：浏览器直接拉 championsbattledata.com API（CORS *，官方 Pokémon HOME
 * 排位数据；榜单只有名次，没有每只宝可梦的使用率百分比，绝不编造）。
 */

import teamsUrl from '../data/seed/teams.json?url'
import spritesUrl from '../data/seed/sprites.json?url'
import { getRankedName } from './names'
import type { DexEntry, Team, UsageEntry } from './types'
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

function isTeam(value: unknown): value is Team {
  if (!value || typeof value !== 'object') return false
  const t = value as Record<string, unknown>
  return (
    typeof t.id === 'string' &&
    typeof t.title === 'string' &&
    (t.format === 'double' || t.format === 'single') &&
    typeof t.source === 'string' &&
    Array.isArray(t.members) &&
    t.members.length === 6 &&
    typeof t.updatedAt === 'string'
  )
}

let seedTeamsPromise: Promise<Team[]> | null = null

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

/** 打包进应用的种子队伍（只拉一次，失败时返回空数组并由调用方提示）。 */
async function loadSeedTeams(): Promise<{ teams: Team[]; ok: boolean }> {
  if (!seedTeamsPromise) {
    seedTeamsPromise = (async () => {
      try {
        const [res, sprites] = await Promise.all([fetch(teamsUrl), loadSpriteMap()])
        if (!res.ok) return []
        const data: unknown = await res.json()
        if (!Array.isArray(data)) return []
        return data.filter(isTeam).map((t) => ({
          ...t,
          members: t.members.map((m) => {
            const sprite = sprites[`${m.speciesEn}|${m.form ?? ''}`]
            return sprite ? { ...m, sprite } : m
          }) as Team['members'],
        }))
      } catch {
        return []
      }
    })()
  }
  const teams = await seedTeamsPromise
  return { teams, ok: teams.length > 0 }
}

/** 拉取高手队伍配置：种子（MetaPulse / poch.ms / pokemonchamp.club）+
 * 玩家上传（云端 + 本机）。种子不可用时仍返回玩家上传的队伍。 */
export async function fetchTeams(): Promise<{ teams: Team[]; status: DataStatus }> {
  const [{ teams: seedTeams, ok }, userResult] = await Promise.all([
    loadSeedTeams(),
    getAllUserTeams(),
  ])
  const userTeams = userResult.teams
  const seen = new Set(userTeams.map((t) => t.id))
  const teams: Team[] = [
    ...userTeams,
    ...seedTeams.filter((t) => !seen.has(t.id)),
  ]
  return {
    teams,
    status: ok ? { source: 'seed', fetchedAt: new Date().toISOString() } : { source: 'unavailable' },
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
        return []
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
 */
export async function fetchUsageDetail(
  season: string,
  format: 'double' | 'single',
  slug: string,
): Promise<UsageEntry> {
  const cacheKey = `${season}|${format}|${slug}`
  const cached = battleCache.get(cacheKey)
  if (cached) return cached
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
