/**
 * 共享类型 — 各页签 / 数据层 / 存储层的公共契约。
 * 其他 agent 按这些类型编码；改动类型前请先同步相关页签。
 */

/** 能力点数：宝冠军 50 级规则，每项 0–32，六项合计 66。 */
export interface EffortPoints {
  hp: number
  atk: number
  def: number
  spa: number
  spd: number
  spe: number
}

export interface TeamMember {
  speciesZh: string
  speciesEn: string
  /** 形态，如 "超级进化" / "洗翠的样子"；无形态时省略。 */
  form?: string
  itemZh?: string
  itemEn?: string
  abilityZh?: string
  abilityEn?: string
  natureZh?: string
  natureEn?: string
  points: EffortPoints
  movesZh: string[]
  movesEn: string[]
  /** 构建时解析的精灵图地址（scripts/resolve-sprites.mjs）；解析不到时省略，UI 回落纯文字。 */
  sprite?: string
  /** 构建期预解析的回落地址（scripts/resolve-sprites.mjs 生成 sprite-fallbacks.json）：
   * 官方原画（与图鉴预取同源）与 96px 像素图；渲染时主图失败直接走这两级，不现网查图鉴。 */
  spriteArtwork?: string
  spritePixel?: string
  /** 超级进化位（队伍中至多一只）。 */
  isMega?: boolean
  /** 来源未公布能力点数时为 true，此时 points 为全 0 占位，UI 显示“未公布”。 */
  pointsUnknown?: boolean
  /** 未找到中文译名的英文名列表（物种/道具/特性/性格/招式），UI 显示英文原文。 */
  zhUnmapped?: string[]
}

export type TeamFormat = 'double' | 'single'

export type TeamSource = 'metapulse' | 'poch' | 'pikalytics' | 'limitless' | 'victoryroad' | 'pokemonchamp' | 'pokefeed' | 'user'

export interface Team {
  id: string
  title: string
  format: TeamFormat
  source: TeamSource
  /** 来源内的排名（如 MetaPulse 榜单名次），无则省略。 */
  rank?: number
  /** 胜率（0–100 的百分比数字，如 62.5）。 */
  winRate?: number
  battles?: number
  players?: number
  /** poch 天梯评分（如 1920），排行榜原始记录里有才带；赛事队伍没有。 */
  rating?: number
  /** 游戏内租借队伍码。 */
  rentalCode?: string
  /** 规则版本，如 "M-D" / "M-C"，来源公布时才有。 */
  regulation?: string
  /** 赛事入口选手名（Pikalytics / poch 种子标题里有；老种子缺字段时 UI 从 title 回落解析）。 */
  player?: string
  /** 赛事名（同上；poch 天梯队没有赛事名，只有段位，见 record）。 */
  tournament?: string
  /** 战绩原文：Pikalytics 如 "9-1"；poch 赛事名次如 "第1名"、天梯段位如 "Master Ball单打"。 */
  record?: string
  members: [TeamMember, TeamMember, TeamMember, TeamMember, TeamMember, TeamMember]
  /** ISO 8601 时间戳。 */
  updatedAt: string
}

/** 玩家上传的队伍：与 Team 同形，但来源固定为 'user'。 */
export type UserTeam = Omit<Team, 'source'> & { source: 'user' }

/** 队伍形状守卫（种子 JSON / 远端拉取的数据都先过它，不合格绝不进列表）。 */
export function isTeam(value: unknown): value is Team {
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

export interface ShareItem {
  nameZh: string
  /** 占比（0–100 的百分比数字）。 */
  share: number
}

export interface UsageEntry {
  rank: number
  nameZh: string
  nameEn: string
  /** 全国图鉴编号。 */
  id: number
  /** 榜单 slug（如 'rillaboom' / 'indeedee-f'），详情接口用。 */
  slug?: string
  winRate?: number
  moves?: ShareItem[]
  items?: ShareItem[]
  abilities?: ShareItem[]
  natures?: ShareItem[]
  /** 能力点数分布（按 hp/atk/def/spa/spd/spe 六项的占比数组）。 */
  pointsDist?: number[]
  teammates?: string[]
}

export interface BaseStats {
  hp: number
  atk: number
  def: number
  spa: number
  spd: number
  spe: number
}

export interface DexForm {
  key: string
  nameZh: string
  types: string[]
  baseStats: BaseStats
  sprite: string
  shinySprite: string
}

export interface LearnsetEntry {
  moveZh: string
  moveEn: string
  /** 习得方式，如 "升级" / "招式学习器" / "蛋招式" / "教授招式"。 */
  method: string
}

export interface DexEntry {
  id: number
  nameZh: string
  nameEn: string
  types: string[]
  baseStats: BaseStats
  abilities: string[]
  forms?: DexForm[]
  sprite: string
  shinySprite: string
  learnset?: LearnsetEntry[]
}
