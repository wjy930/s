/**
 * 「我的配队」本机队伍槽位（v1.1.10 任务 H）。
 * 只存本机 localStorage（与 getLocalUserTeams 同路），不进公开上传的
 * user_teams 集合；卸载 App 会丢，与收藏一致。
 *
 * 与「玩家上传」的区别（用户 2026-12-06 10:14 明确）：个人配队不做完整性
 * 校验——队伍可以只有 1–6 只，单只只选宝可梦就能保存；道具 / 特性 /
 * 性格 / 能力点数 / 招式全部可选填，没填的就不存、不显示、不导出，
 * 绝不编造默认值（与全站规则一致：没填的就空着）。
 */

import { pointsTotal } from './calc'
import type { EffortPoints, Team, TeamFormat, UserTeam } from './types'

export interface MyTeamMember {
  speciesZh: string
  speciesEn: string
  /** 形态中文标签（如“超级进化”/“洗翠的样子”）；默认形态省略。 */
  form?: string
  /** 选择器用的形态键（如 'charizard-mega-y'）；默认形态省略。 */
  formKey?: string
  itemEn?: string
  abilityEn?: string
  natureEn?: string
  /** 能力点数：只有合计 > 0 才存（全 0 = 没填，导出时省略 EVs 行）。 */
  points?: EffortPoints
  /** 只存非空招式（英文名）；没选招式时省略。 */
  movesEn?: string[]
  /** 列表行用图（详情立绘：官方原画或像素图）；没有时省略，行里放精灵球占位。 */
  sprite?: string
  /** 主图加载失败时的回落地址（导入时预存；老队伍没有时渲染失败再按需查）。 */
  spriteArtwork?: string
  spritePixel?: string
  isMega?: boolean
}

export interface MyTeam {
  id: string
  title: string
  format: TeamFormat
  /** 固定 6 槽，null = 空槽位（精灵球占位）。 */
  members: Array<MyTeamMember | null>
  updatedAt: string
}

export const MAX_MY_TEAMS = 16
const MY_TEAMS_KEY = 'pca:myTeams'

function isMyTeamMember(value: unknown): value is MyTeamMember {
  if (!value || typeof value !== 'object') return false
  const m = value as Record<string, unknown>
  return typeof m.speciesZh === 'string' && typeof m.speciesEn === 'string'
}

export function isMyTeam(value: unknown): value is MyTeam {
  if (!value || typeof value !== 'object') return false
  const t = value as Record<string, unknown>
  return (
    typeof t.id === 'string' &&
    typeof t.title === 'string' &&
    (t.format === 'double' || t.format === 'single') &&
    Array.isArray(t.members) &&
    t.members.length === 6 &&
    t.members.every((m) => m === null || isMyTeamMember(m)) &&
    typeof t.updatedAt === 'string'
  )
}

/** 本机保存的配队（全部来自 localStorage；损坏的条目直接丢弃）。 */
export function getMyTeams(): MyTeam[] {
  try {
    const raw = localStorage.getItem(MY_TEAMS_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isMyTeam).slice(0, MAX_MY_TEAMS)
  } catch {
    return []
  }
}

function writeMyTeams(list: MyTeam[]): void {
  try {
    localStorage.setItem(MY_TEAMS_KEY, JSON.stringify(list.slice(0, MAX_MY_TEAMS)))
  } catch {
    // 存储满 / 隐私模式：静默失败，由调用方提示
  }
}

/** 新建或更新一支队伍（新队伍放最前面；满 16 支时新队伍不写，返回 false）。 */
export function saveMyTeam(team: MyTeam): boolean {
  const list = getMyTeams()
  const exists = list.some((t) => t.id === team.id)
  if (!exists && list.length >= MAX_MY_TEAMS) return false
  const next = [team, ...list.filter((t) => t.id !== team.id)]
  writeMyTeams(next)
  return true
}

export function deleteMyTeam(id: string): void {
  writeMyTeams(getMyTeams().filter((t) => t.id !== id))
}

export function myTeamsFull(): boolean {
  return getMyTeams().length >= MAX_MY_TEAMS
}

export function newMyTeamTitle(): string {
  const used = new Set(getMyTeams().map((t) => t.title))
  let n = getMyTeams().length + 1
  while (used.has(`我的队伍 ${n}`)) n++
  return `我的队伍 ${n}`
}

export function newMyTeam(): MyTeam {
  return {
    id: `my-${Date.now().toString(36)}-${Math.floor(Math.random() * 0xffff).toString(16)}`,
    title: newMyTeamTitle(),
    format: 'double',
    members: [null, null, null, null, null, null],
    updatedAt: new Date().toISOString(),
  }
}

/** 复制一支队伍（新 id、标题加“ 副本”；满 16 支时返回 null）。 */
export function duplicateMyTeam(team: MyTeam): MyTeam | null {
  if (myTeamsFull()) return null
  const copy: MyTeam = {
    ...team,
    id: `my-${Date.now().toString(36)}-${Math.floor(Math.random() * 0xffff).toString(16)}`,
    title: `${team.title} 副本`,
    members: team.members.map((m) => (m ? { ...m, points: m.points ? { ...m.points } : undefined, movesEn: m.movesEn ? [...m.movesEn] : undefined } : null)),
    updatedAt: new Date().toISOString(),
  }
  return copy
}

/** 队伍码归一化：去空格、全大写（种子 301 个码全是 10 位大写字母数字）。 */
export function normalizeRentalCode(code: string): string {
  return code.trim().toUpperCase()
}

/**
 * 在 App 自有队伍库里查租借码：种子队伍 + 玩家上传的队伍。
 * 查到返回原队伍（调用方复制一份进空槽位）；查不到返回 null——
 * 没有公开接口可以解析任意租借码（2026-12-04 定论），不要谎称能导入。
 */
export function findTeamByRentalCode(
  code: string,
  seedTeams: Team[],
  userTeams: UserTeam[],
): Team | UserTeam | null {
  const norm = normalizeRentalCode(code)
  if (!norm) return null
  const hit =
    seedTeams.find((t) => t.rentalCode && normalizeRentalCode(t.rentalCode) === norm) ??
    userTeams.find((t) => t.rentalCode && normalizeRentalCode(t.rentalCode) === norm)
  return hit ?? null
}

/** 把一支高手/上传队伍转成我的配队（新 id；成员只带已填的信息）。 */
export function teamToMyTeam(src: Team | UserTeam): MyTeam {
  return {
    id: `my-${Date.now().toString(36)}-${Math.floor(Math.random() * 0xffff).toString(16)}`,
    title: src.title,
    format: src.format,
    members: src.members.map((m) => {
      const moves = m.movesEn.filter(Boolean)
      return {
        speciesZh: m.speciesZh,
        speciesEn: m.speciesEn,
        ...(m.form ? { form: m.form } : {}),
        ...(m.itemEn ? { itemEn: m.itemEn } : {}),
        ...(m.abilityEn ? { abilityEn: m.abilityEn } : {}),
        ...(m.natureEn ? { natureEn: m.natureEn } : {}),
        ...(pointsTotal(m.points) > 0 ? { points: { ...m.points } } : {}),
        ...(moves.length > 0 ? { movesEn: moves } : {}),
        ...(m.sprite ? { sprite: m.sprite } : {}),
        ...(m.isMega ? { isMega: true } : {}),
      }
    }),
    updatedAt: new Date().toISOString(),
  }
}
