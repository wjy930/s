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
 *
 * 批量同步（v1.3.5，省资源点）：以前每次复制都往库里写一行；现在先攒
 * 在本地（localStorage 队列，关 App 也不丢），攒够 10 条、或 30 秒、
 * 或页面隐藏时，一次写一个批量文档（events 数组）。失败留队下次重
 * 试；每条事件带唯一 id，读数时按 id 去重——写成功了但本地没来得及
 * 清队（崩溃/断电）导致重发，也不会重复记。
 */

const COPY_EVENTS_KEY = 'pca:copy-events-pending'
const COPY_BATCH_SIZE = 10
const COPY_FLUSH_DELAY_MS = 30_000

interface PendingCopyEvent {
  id: string
  teamKey: string
  rentalCode: string
  deviceId: string
  createdAt: string
}

function readPendingCopyEvents(): PendingCopyEvent[] {
  try {
    const raw = localStorage.getItem(COPY_EVENTS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (e): e is PendingCopyEvent =>
        typeof e === 'object' &&
        e !== null &&
        typeof (e as PendingCopyEvent).id === 'string' &&
        typeof (e as PendingCopyEvent).teamKey === 'string',
    )
  } catch {
    return []
  }
}

function writePendingCopyEvents(events: PendingCopyEvent[]): void {
  try {
    if (events.length === 0) localStorage.removeItem(COPY_EVENTS_KEY)
    else localStorage.setItem(COPY_EVENTS_KEY, JSON.stringify(events))
  } catch {
    /* 忽略 */
  }
}

let copyFlushTimer: number | undefined
let copyFlushing = false

/** 本设备还没同步的复制次数（teamKey → 条数）：列表上本地先 +1 显示用。 */
export function getPendingCopyCount(teamKey: string): number {
  return readPendingCopyEvents().filter((e) => e.teamKey === teamKey).length
}

function scheduleCopyFlush(): void {
  if (copyFlushTimer !== undefined) return
  copyFlushTimer = window.setTimeout(() => {
    copyFlushTimer = undefined
    void flushCopyEvents()
  }, COPY_FLUSH_DELAY_MS)
}

// 页面隐藏时把攒着的统计写出去（关 App 前最后一次机会；写不完也不丢，
// 队列在 localStorage 里，下次打开再同步）。
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) void flushCopyEvents()
  })
  window.addEventListener('pagehide', () => {
    void flushCopyEvents()
  })
}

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

/** 组队码复制记一笔（只进本地队列，不立刻写库）：
 * 未配置 CloudBase 时静默跳过。攒够 10 条、或 30 秒、或页面隐藏时，
 * 一次写一个批量文档（见 flushCopyEvents）。队列存 localStorage，
 * 关 App 也不丢；写失败留队下次重试。
 * 不 await、不返回值，调用方不要等它。 */
export function logRentalCodeCopy(teamKey: string, rentalCode: string): void {
  if (!cloudbaseConfigured()) return
  const queue = readPendingCopyEvents()
  queue.push({
    id: `${getDeviceId()}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
    teamKey,
    rentalCode,
    deviceId: getDeviceId(),
    createdAt: new Date().toISOString(),
  })
  writePendingCopyEvents(queue)
  if (queue.length >= COPY_BATCH_SIZE) {
    window.clearTimeout(copyFlushTimer)
    copyFlushTimer = undefined
    void flushCopyEvents()
  } else {
    scheduleCopyFlush()
  }
}

/** 把攒着的复制事件一次写成一个批量文档；失败留队下次重试。
 * 写成功才清队：清之前只删掉这次写掉的 id（期间新进来的不动）。
 * 写成功后批量读缓存失效，下次读数立刻把刚同步的算进去（总数不回落）。 */
export async function flushCopyEvents(): Promise<void> {
  if (copyFlushing || !cloudbaseConfigured()) return
  const queue = readPendingCopyEvents()
  if (queue.length === 0) return
  copyFlushing = true
  try {
    const app = await ensureCloudbaseAuth()
    const db = app.database()
    await db.collection('team_copy_events').add({
      batch: true,
      events: queue,
      createdAt: new Date().toISOString(),
    })
    const sent = new Set(queue.map((e) => e.id))
    writePendingCopyEvents(readPendingCopyEvents().filter((e) => !sent.has(e.id)))
    batchCopyCache = null
  } catch {
    // 失败留队，下次触发时重试；不弹错、不丢数据
  } finally {
    copyFlushing = false
  }
}

/** 批量文档里的复制次数（teamKey → 条数，按事件 id 去重）：
 * 结果缓存 10 分钟——批量文档变化慢，没必要每渲染一次就多查一次。 */
let batchCopyCache: { at: number; counts: Map<string, number> } | null = null
const BATCH_COPY_CACHE_TTL_MS = 10 * 60 * 1000

async function getBatchCopyCounts(): Promise<Map<string, number>> {
  if (batchCopyCache && Date.now() - batchCopyCache.at < BATCH_COPY_CACHE_TTL_MS) {
    return batchCopyCache.counts
  }
  const counts = new Map<string, number>()
  try {
    const app = await ensureCloudbaseAuth()
    const db = app.database()
    const res = await db
      .collection('team_copy_events')
      .where({ batch: true })
      .limit(500)
      .get()
    const rows = Array.isArray(res?.data) ? res.data : []
    const seen = new Set<string>()
    for (const row of rows) {
      const events = (row as { events?: unknown })?.events
      if (!Array.isArray(events)) continue
      for (const e of events) {
        const ev = e as { id?: unknown; teamKey?: unknown }
        if (typeof ev?.id !== 'string' || seen.has(ev.id)) continue
        seen.add(ev.id)
        if (typeof ev?.teamKey !== 'string' || !ev.teamKey) continue
        counts.set(ev.teamKey, (counts.get(ev.teamKey) ?? 0) + 1)
      }
    }
  } catch {
    return batchCopyCache?.counts ?? new Map()
  }
  batchCopyCache = { at: Date.now(), counts }
  return counts
}

/** 批量读租借码复制次数（team_copy_events 集合）：
 * 一次查询拉回给定 teamKey 的全部事件行，客户端按 teamKey 计数；
 * 只给当前页有租借码的队伍查，不逐支查。批量文档（v1.3.5，一次写
 * 多条）另外读、按事件 id 去重后累加，读数缓存 10 分钟。
 * 失败时返回空 Map（调用方不显示次数，不报错、不写测试记录）。 */
export async function getCopyCounts(teamKeys: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>()
  if (!cloudbaseConfigured() || teamKeys.length === 0) return counts
  try {
    const app = await ensureCloudbaseAuth()
    const db = app.database()
    const [res, batchCounts] = await Promise.all([
      db
        .collection('team_copy_events')
        .where({ teamKey: db.command.in(teamKeys) })
        .limit(1000)
        .get(),
      getBatchCopyCounts(),
    ])
    const rows = Array.isArray(res?.data) ? res.data : []
    for (const row of rows) {
      const k = typeof row?.teamKey === 'string' ? row.teamKey : ''
      if (!k) continue
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
    for (const [k, n] of batchCounts) {
      if (teamKeys.includes(k)) counts.set(k, (counts.get(k) ?? 0) + n)
    }
  } catch {
    // 读不到（集合不存在、网络不通）时返回空，调用方不显示次数
    return new Map()
  }
  return counts
}
