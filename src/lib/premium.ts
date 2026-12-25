/**
 * 精品与每日推荐（规则只写这里和汇报，不写界面上）。
 *
 * 精品规则（与空间统一，2026-12-04 定；2026-12-09 补）：
 * 门槛：配置完整——六只齐全，每只都有特性 + 四个招式。
 * 再命中任一战绩信号：
 *   1. MetaPulse 胜率 ≥50% 且对局 ≥50 场
 *   2. poch 赛事名次前三（rank ≤ 3）
 *   3. poch 天梯评分 ≥1900（team.rating；rating 由同步脚本从 poch 排行榜原始记录里抓，见 scripts/sync-data.mjs）
 *      注：2026-12-09 用户放宽规则后 poch 队已进种子（能力点未公布），信号 2、3 现在会命中；
 *      但 poch / pikalytics 是无能力点的赛事来源队，不进精品池与每日推荐（见 TOURNAMENT_SOURCES），
 *      信号本身照常算（premiumSignals 只描述一支队伍打出了什么战绩），池子在 premiumTeams 里按来源排除。
 *   4. pokemonchamp.club 带租借码且标题写明 1800+ 分 / 大师球 / 赛事冠军
 *      （标题含 "1800"、"大师球"、"赛事冠军"，或 "Public Score ≥1800"）
 *   5. PokeFeed 当前规则 M-D
 * （App 里已没有玩家上传，v1.0.4 随服务器去掉；空间那边玩家上传仍不入选。）
 *
 * 赛事来源队（TOURNAMENT_SOURCES）：poch.ms / Pikalytics / Limitless 官方大赛的锦标赛队伍，能力点未公布，
 * 只进队伍配置页的赛事入口，不进主列表、不进精品池、不进每日推荐。
 * 以后再有同类来源（无能力点、只赛事/天梯数据）加进 TOURNAMENT_SOURCES 即可，结构不用改。
 *
 * 每日推荐：每天按日期种子从精品池抽 20 支，同一天所有人同一批，
 * 第二天换一批；「换一批」在当天内用盐值重抽。
 */

import type { Team, TeamSource } from './types'

/** 无能力点的赛事来源队：能力点未公布，只进赛事入口。 */
export const TOURNAMENT_SOURCES: TeamSource[] = ['poch', 'pikalytics', 'limitless', 'victoryroad']

/** 是不是赛事来源队（能力点未公布的那类）。 */
export function isTournamentTeam(team: Team): boolean {
  return (TOURNAMENT_SOURCES as string[]).includes(team.source)
}

/** 战绩信号键（仅内部统计与注释用，不展示）。 */
export type PremiumSignal =
  | 'metapulse'
  | 'poch-tourney'
  | 'poch-ladder'
  | 'champclub'
  | 'pokefeed'

/** 配置完整：六只齐全，每只都有特性 + 四个招式。 */
export function isCompleteTeam(team: Team): boolean {
  const members = team.members
  if (!Array.isArray(members) || members.length !== 6) return false
  return members.every(
    (m) =>
      Boolean(m.abilityEn || m.abilityZh) &&
      Array.isArray(m.movesEn) &&
      m.movesEn.length === 4 &&
      m.movesEn.every((x) => typeof x === 'string' && x.length > 0),
  )
}

/** 命中的战绩信号（空数组 = 不是精品）。 */
export function premiumSignals(team: Team): PremiumSignal[] {
  if (!isCompleteTeam(team)) return []
  const hits: PremiumSignal[] = []
  if (
    team.source === 'metapulse' &&
    typeof team.winRate === 'number' &&
    typeof team.battles === 'number' &&
    team.winRate >= 50 &&
    team.battles >= 50
  ) {
    hits.push('metapulse')
  }
  if (team.source === 'poch' && typeof team.rank === 'number' && team.rank <= 3) {
    hits.push('poch-tourney')
  }
  if (
    team.source === 'poch' &&
    typeof team.rating === 'number' &&
    team.rating >= 1900
  ) {
    hits.push('poch-ladder')
  }
  if (team.source === 'pokemonchamp' && team.rentalCode) {
    const title = team.title ?? ''
    const scoreMatch = title.match(/Public Score\s*(\d+)/i)
    if (
      title.includes('1800') ||
      title.includes('大师球') ||
      title.includes('赛事冠军') ||
      (scoreMatch && Number(scoreMatch[1]) >= 1800)
    ) {
      hits.push('champclub')
    }
  }
  if (team.source === 'pokefeed' && team.regulation === 'M-D') {
    hits.push('pokefeed')
  }
  return hits
}

export function isPremium(team: Team): boolean {
  return premiumSignals(team).length > 0
}

/** 精品池（保持输入顺序，即 M-D 在前、同规则内从新到旧）。
 * 赛事来源队（poch / pikalytics）即使命中信号也不进池：它们能力点
 * 未公布，只在赛事入口里看，绝不混进主列表的精品与每日推荐。 */
export function premiumTeams(teams: Team[]): Team[] {
  return teams.filter((t) => !isTournamentTeam(t) && isPremium(t))
}

/** 各信号命中数与去重后总数（核对用）。 */
export function premiumBreakdown(teams: Team[]): {
  total: number
  bySignal: Record<PremiumSignal, number>
} {
  const bySignal: Record<PremiumSignal, number> = {
    metapulse: 0,
    'poch-tourney': 0,
    'poch-ladder': 0,
    champclub: 0,
    pokefeed: 0,
  }
  let total = 0
  for (const t of teams) {
    const hits = premiumSignals(t)
    if (hits.length === 0) continue
    total++
    for (const h of hits) bySignal[h]++
  }
  return { total, bySignal }
}

// ---------------------------------------------------------------------------
// 每日推荐：日期种子抽签
// ---------------------------------------------------------------------------

/** 当日日期键（本地时区），如 "2026-12-04"。 */
export function dailyDateKey(date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** 日期键转展示文本，如 "12月4日"。 */
export function dailyDateLabel(dateKey: string): string {
  const [, m, d] = dateKey.split('-')
  return `${Number(m)}月${Number(d)}日`
}

/** 字符串种子 → 32 位整数（FNV-1a）。 */
function hashSeed(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** mulberry32 伪随机数（给定种子可复现）。 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * 从精品池按日期种子抽 count 支（默认 20）。
 * 同一天 + 同一盐值结果完全一致；盐值用于「换一批」。
 */
export function pickDaily(
  premium: Team[],
  dateKey: string,
  salt = 0,
  count = 20,
): Team[] {
  if (premium.length === 0) return []
  const rng = mulberry32(hashSeed(`${dateKey}:${salt}`))
  const pool = [...premium]
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
  }
  return pool.slice(0, Math.min(count, pool.length))
}
