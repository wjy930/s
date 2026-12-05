/**
 * 腾讯云开发 CloudBase 接入（留言板 / 玩家投稿 / 复制统计的云端同步）。
 *
 * 方案：App 直连 CloudBase 数据库，不用云函数、不部署任何东西。
 * 只用环境 ID + 匿名登录；App 内绝不放 SecretId / SecretKey。
 *
 * 数据库集合（5 个，结构与 Supabase/Worker 一致；文档字段用驼峰，
 * 与 App 的类型一致）：
 *   feedback         留言（nickname / kind / content / deviceId / createdAt）
 *   feedback_likes   点赞（messageId / voter / createdAt，文档 ID = messageId_voter）
 *   feedback_comments 留言评论（messageId / nickname / content / deviceId / createdAt）
 *   user_teams       玩家上传队伍（Team 全量字段，文档 ID = 队伍 id）
 *   team_copy_events 租借码复制统计（teamKey / rentalCode / deviceId / createdAt）
 *
 * 字段校验（内容长度、能力点数、招式数等）由 App 端严格校验
 * （见 src/lib/feedback.ts、src/tabs/upload.ts），因为 CloudBase
 * 安全规则的表达式语言没有字符串/数组长度函数，写不进规则；
 * 规则只负责：公开读、枚举值校验、只许新建不许改删。详见 cloudbase-rules.json。
 */

import cloudbase from '@cloudbase/js-sdk'
import { CLOUDBASE_ENV_ID } from '../config'
import type { TeamMember, UserTeam } from './types'

export function cloudbaseConfigured(): boolean {
  return CLOUDBASE_ENV_ID.length > 0
}

function requireConfigured(): void {
  if (!cloudbaseConfigured()) {
    throw new Error('CloudBase 未配置：请检查 src/config.ts 里的 CLOUDBASE_ENV_ID')
  }
}

type CloudbaseApp = ReturnType<typeof cloudbase.init>

let appPromise: Promise<CloudbaseApp> | null = null
let authPromise: Promise<void> | null = null

/** 初始化 App（单例）并完成匿名登录；后续数据库操作都先等它。
 * 匿名登录须先在控制台开启（登录授权 → 匿名登录），否则这里会报错，
 * 调用方据此提示“留言板尚未开通”。 */
export async function ensureCloudbaseAuth(): Promise<CloudbaseApp> {
  requireConfigured()
  if (!appPromise) {
    appPromise = Promise.resolve(
      cloudbase.init({ env: CLOUDBASE_ENV_ID, timeout: 15000 }),
    )
  }
  const app = await appPromise
  if (!authPromise) {
    authPromise = (async () => {
      const auth = app.auth({ persistence: 'local' })
      const res = await auth.signInAnonymously({})
      if (res?.error) {
        throw new Error(
          `CloudBase 匿名登录失败：${cloudbaseErrorMessage(res.error, '请检查控制台是否已开启匿名登录')}`,
        )
      }
    })().catch((e) => {
      // 登录失败时清掉缓存的 promise，下次调用可重试
      authPromise = null
      throw e
    })
  }
  await authPromise
  return app
}

function cloudbaseErrorMessage(e: unknown, fallback: string): string {
  if (e && typeof e === 'object') {
    const err = e as Record<string, unknown>
    if (typeof err.message === 'string' && err.message) return err.message
    if (typeof err.code === 'string' && err.code) return `错误码 ${err.code}`
  }
  return fallback
}

/**
 * 调留言板管理云函数（v1.1.5，作者编辑/删除用）。
 * 云函数在服务端用管理员权限操作数据库，才能改/删别人的文档（READONLY
 * 预设挡客户端直接改别人的文档）。函数须先在云开发控制台部署
 * （见 cloudfunctions/README.md），未部署时这里抛错，调用方据此降级或提示。
 */
export async function callBoardFunction(
  name: string,
  data: Record<string, unknown>,
): Promise<unknown> {
  const app = await ensureCloudbaseAuth()
  let res
  try {
    res = await app.callFunction({ name, data })
  } catch (e) {
    throw new Error(
      `云函数调用失败：${cloudbaseErrorMessage(e, '请检查云函数是否已部署')}`,
    )
  }
  return (res as { result?: unknown } | null)?.result ?? null
}

/** 云函数返回里带的 ok 字段为 false 时视为失败（口令错、目标不是作者帖子等）。 */
export function boardFunctionError(result: unknown, fallback: string): Error | null {
  if (result && typeof result === 'object') {
    const r = result as Record<string, unknown>
    if (r.ok === true) return null
    if (typeof r.error === 'string' && r.error) return new Error(r.error)
  }
  return new Error(fallback)
}

function isTeamMember(value: unknown): value is TeamMember {
  if (!value || typeof value !== 'object') return false
  const m = value as Record<string, unknown>
  return (
    typeof m.speciesZh === 'string' &&
    typeof m.speciesEn === 'string' &&
    Array.isArray(m.movesZh) &&
    Array.isArray(m.movesEn) &&
    m.points !== null &&
    typeof m.points === 'object'
  )
}

/** CloudBase 文档 → UserTeam；members 必须是 6 只完整成员。 */
function docToUserTeam(doc: unknown): UserTeam | null {
  if (!doc || typeof doc !== 'object') return null
  const r = doc as Record<string, unknown>
  if (typeof r._id !== 'string' || typeof r.title !== 'string') return null
  const members = r.members
  if (!Array.isArray(members) || members.length !== 6 || !members.every(isTeamMember)) {
    return null
  }
  const format = r.format === 'single' ? 'single' : 'double'
  return {
    id: r._id,
    title: r.title,
    format,
    source: 'user',
    ...(typeof r.rank === 'number' ? { rank: r.rank } : {}),
    ...(typeof r.winRate === 'number' ? { winRate: r.winRate } : {}),
    ...(typeof r.battles === 'number' ? { battles: r.battles } : {}),
    ...(typeof r.players === 'number' ? { players: r.players } : {}),
    ...(typeof r.rentalCode === 'string' && r.rentalCode
      ? { rentalCode: r.rentalCode }
      : {}),
    ...(typeof r.regulation === 'string' && r.regulation
      ? { regulation: r.regulation }
      : {}),
    members: members as [TeamMember, TeamMember, TeamMember, TeamMember, TeamMember, TeamMember],
    updatedAt:
      typeof r.updatedAt === 'string' && r.updatedAt
        ? r.updatedAt
        : new Date().toISOString(),
  }
}

function teamToDoc(team: UserTeam): Record<string, unknown> {
  return {
    title: team.title,
    format: team.format,
    source: 'user',
    ...(team.rank != null ? { rank: team.rank } : {}),
    ...(team.winRate != null ? { winRate: team.winRate } : {}),
    ...(team.battles != null ? { battles: team.battles } : {}),
    ...(team.players != null ? { players: team.players } : {}),
    ...(team.rentalCode ? { rentalCode: team.rentalCode } : {}),
    ...(team.regulation ? { regulation: team.regulation } : {}),
    members: team.members,
    updatedAt: team.updatedAt,
    createdAt: new Date().toISOString(),
  }
}

/** 公开读 user_teams 集合，按创建时间倒序，最多 200 条。 */
export async function listUserTeams(): Promise<UserTeam[]> {
  const app = await ensureCloudbaseAuth()
  const db = app.database()
  let res
  try {
    res = await db
      .collection('user_teams')
      .orderBy('createdAt', 'desc')
      .limit(200)
      .get()
  } catch (e) {
    throw new Error(
      `CloudBase 读取失败：${cloudbaseErrorMessage(e, '请检查 user_teams 集合与安全规则')}`,
    )
  }
  const rows = Array.isArray(res?.data) ? res.data : []
  const teams: UserTeam[] = []
  for (const row of rows) {
    const team = docToUserTeam(row)
    if (team) teams.push(team)
  }
  return teams
}

/** 提交一条用户上传的队伍（匿名写，文档 ID 即队伍 id）。返回原队伍。 */
export async function submitUserTeam(team: UserTeam): Promise<UserTeam> {
  const app = await ensureCloudbaseAuth()
  const db = app.database()
  try {
    await db.collection('user_teams').doc(team.id).set(teamToDoc(team))
  } catch (e) {
    throw new Error(
      `CloudBase 提交失败：${cloudbaseErrorMessage(e, '请检查 user_teams 集合与安全规则')}`,
    )
  }
  return team
}

/** ── 组队码复制统计（team_copy_events 集合）──
 * 只记队伍（teamKey / rentalCode）和一个匿名设备 id，不记人、不记 IP。
 * 集合可能尚未创建（用户还没按指南建好），请求失败时静默。
 */

const DEVICE_ID_KEY = 'pkm-device-id'

/** 每台设备生成一次 device_id，存 localStorage 后复用。 */
export function getDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY)
    if (existing) return existing
  } catch {
    // 读不到存储时仍生成一个临时的 id，本次统计照常用
  }
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  try {
    localStorage.setItem(DEVICE_ID_KEY, id)
  } catch {
    // 写不进存储也不影响统计
  }
  return id
}

/** 组队码复制记一行（fire-and-forget）：
 * 未配置 CloudBase 时静默跳过；请求失败静默（不弹错、不重试）。
 * 不 await、不返回值，调用方不要等它。 */
export function logRentalCodeCopy(teamKey: string, rentalCode: string): void {
  if (!cloudbaseConfigured()) return
  void (async () => {
    try {
      const app = await ensureCloudbaseAuth()
      const db = app.database()
      await db.collection('team_copy_events').add({
        teamKey,
        rentalCode,
        deviceId: getDeviceId(),
        createdAt: new Date().toISOString(),
      })
    } catch {
      // 统计失败（集合不存在、网络不通等）静默，不影响复制本身
    }
  })()
}

/** 批量读租借码复制次数（team_copy_events 集合）：
 * 一次查询拉回给定 teamKey 的全部事件行，客户端按 teamKey 计数；
 * 只给当前页有租借码的队伍查，不逐支查。失败时返回空 Map
 * （调用方不显示次数，不报错、不写测试记录）。 */
export async function getCopyCounts(teamKeys: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>()
  if (!cloudbaseConfigured() || teamKeys.length === 0) return counts
  try {
    const app = await ensureCloudbaseAuth()
    const db = app.database()
    const res = await db
      .collection('team_copy_events')
      .where({ teamKey: db.command.in(teamKeys) })
      .limit(1000)
      .get()
    const rows = Array.isArray(res?.data) ? res.data : []
    for (const row of rows) {
      const k = typeof row?.teamKey === 'string' ? row.teamKey : ''
      if (!k) continue
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
  } catch {
    // 读不到（集合不存在、网络不通）时返回空，调用方不显示次数
    return new Map()
  }
  return counts
}
