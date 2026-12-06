/**
 * 官方配信整理（v1.2.3）：各宝可梦游戏的官方配信（神秘礼物 / 序列码 / 游戏内活动）。
 * 数据是内置静态文件 src/data/seed/distributions.json，随版本走，不走服务器拉取。
 * 只收官方配信；日期均经 Serebii / Bulbapedia / 宝可梦官方渠道核实，
 * 查不到确切日期的不收（开始日期未知时 start 为 null，结束日期无截止时 end 为 null）。
 * 状态按当日日期实时算出，不写死在数据里。
 */
import raw from '../data/seed/distributions.json'

export interface Distribution {
  id: string
  game: string
  name: string
  method: string
  code: string | null
  /** 开始日期 ISO（YYYY-MM-DD），null = 未知。 */
  start: string | null
  /** 结束日期 ISO，null = 无截止。 */
  end: string | null
  note: string | null
}

export interface DistributionGame {
  key: string
  name: string
}

interface DistributionsFile {
  version: number
  updatedAt: string
  games: DistributionGame[]
  items: Distribution[]
}

const DATA = raw as unknown as DistributionsFile

export const DISTRIBUTION_GAMES: DistributionGame[] = DATA.games
export const DISTRIBUTIONS: Distribution[] = DATA.items

/** 当日日期（本地 YYYY-MM-DD）。ISO 日期字符串可直接按字典序比较。 */
export function todayStr(): string {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export type DistributionStatus = 'active' | 'upcoming' | 'expired'

/**
 * 状态：end < 当日 → 已结束；start > 当日 → 即将开始；其余 → 进行中。
 * 无截止（end 为 null）永远不过期。
 */
export function distributionStatus(d: Distribution, today: string = todayStr()): DistributionStatus {
  if (d.end && d.end < today) return 'expired'
  if (d.start && d.start > today) return 'upcoming'
  return 'active'
}

export function distributionStatusLabel(status: DistributionStatus): string {
  if (status === 'expired') return '已结束'
  if (status === 'upcoming') return '即将开始'
  return '进行中'
}

/** 日期显示：null 的开始日期显示“—”，null 的结束日期显示“无截止”。 */
export function formatDistDate(v: string | null, isEnd: boolean): string {
  if (!v) return isEnd ? '无截止' : '—'
  return v
}

/** 日期区间显示：起止都有 → “2026-11-01 ~ 2027-10-31”；只有结束 → “至 2027-03-31”；只有开始 → “2026-11-01 起 · 无截止”；都没有 → “无截止”。 */
export function formatDistRange(d: Distribution): string {
  if (d.start && d.end) return `${d.start} ~ ${d.end}`
  if (!d.start && d.end) return `至 ${d.end}`
  if (d.start && !d.end) return `${d.start} 起 · 无截止`
  return '无截止'
}

/**
 * 分组 + 组内排序：按游戏分组（顺序取数据文件里的 games 数组）；
 * 每组内先按状态分（进行中/即将开始在前、已结束在后），再在同状态内按开始
 * 日期倒序（最新的在前），开始日期未知的排最后。
 * 开始日期相同的保持数据文件里的顺序（稳定排序）。
 */
export interface DistributionGroup {
  game: DistributionGame
  items: Distribution[]
}

export function groupedDistributions(today: string = todayStr()): DistributionGroup[] {
  return DISTRIBUTION_GAMES.map((game) => {
    const items = DISTRIBUTIONS.filter((d) => d.game === game.key).sort((a, b) => {
      const aExpired = distributionStatus(a, today) === 'expired' ? 1 : 0
      const bExpired = distributionStatus(b, today) === 'expired' ? 1 : 0
      if (aExpired !== bExpired) return aExpired - bExpired
      if (a.start === b.start) return 0
      if (!a.start) return 1
      if (!b.start) return -1
      return a.start < b.start ? 1 : -1
    })
    return { game, items }
  }).filter((g) => g.items.length > 0)
}

/** 汇总：进行中（含即将开始）与已结束的数量。 */
export function distributionCounts(today: string = todayStr()): { active: number; expired: number } {
  let active = 0
  let expired = 0
  for (const d of DISTRIBUTIONS) {
    if (distributionStatus(d, today) === 'expired') expired++
    else active++
  }
  return { active, expired }
}
