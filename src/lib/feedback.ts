/**
 * 留言板（CloudBase feedback / feedback_likes 集合）。
 * 直连 CloudBase 数据库，匿名登录；不走云函数。
 * 文档字段用驼峰（nickname / kind / content / deviceId / createdAt），
 * 与 App 的类型一致；与 Supabase/Worker 的下划线字段名一一对应。
 * 点赞每人每条一次（文档 ID = messageId_voter 去重），点赞数 = 行数，
 * 客户端不直接改计数；feedback_likes 只许新建不许改删，所以只支持点赞，
 * 不支持取消点赞。
 */

import {
  boardFunctionError,
  callBoardFunction,
  cloudbaseConfigured,
  ensureCloudbaseAuth,
  getDeviceId,
} from './cloudbase'
import { isAuthorUnlocked } from './author'

export type FeedbackKind = '反馈问题' | '提建议' | '提供收款码' | '其他'

export const FEEDBACK_KINDS: FeedbackKind[] = [
  '反馈问题',
  '提建议',
  '提供收款码',
  '其他',
]

export interface FeedbackMessage {
  id: string
  nickname: string | null
  kind: FeedbackKind
  content: string
  createdAt: string
  likes: number
  likedByMe: boolean
  /** 该条留言的评论数（feedback_comments 按 messageId 计数）。 */
  comments: number
  /** 作者验证通过的设备发的留言（带“作者”标识）。 */
  isAuthor: boolean
  /** 发帖设备的 deviceId（用于判断本机发的留言，可删）。 */
  deviceId: string | null
}

/** 一条评论（CloudBase feedback_comments 集合）。 */
export interface FeedbackComment {
  id: string
  messageId: string
  nickname: string | null
  content: string
  createdAt: string
  /** 作者验证通过的设备发的评论（带“作者”标识，与发帖一致）。 */
  isAuthor: boolean
}

export const FEEDBACK_CONTENT_MAX = 1000
export const FEEDBACK_COMMENT_MAX = 500
export const FEEDBACK_NICKNAME_MAX = 30

const LIKED_KEY = 'pc-feedback-liked'
const VOTER_KEY = 'pc-feedback-voter'

function cloudbaseErrorMessage(e: unknown, fallback: string): string {
  if (e && typeof e === 'object') {
    const err = e as Record<string, unknown>
    if (typeof err.message === 'string' && err.message) return err.message
    if (typeof err.code === 'string' && err.code) return `错误码 ${err.code}`
  }
  return fallback
}

/** 设备唯一投票人标识（localStorage，换设备视为另一个人）。 */
export function getVoterId(): string {
  try {
    let id = localStorage.getItem(VOTER_KEY)
    if (!id) {
      id =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
      localStorage.setItem(VOTER_KEY, id)
    }
    return id
  } catch {
    return 'anonymous'
  }
}

export function getLikedIds(): Set<string> {
  try {
    const raw = localStorage.getItem(LIKED_KEY)
    if (!raw) return new Set()
    const arr: unknown = JSON.parse(raw)
    return new Set(Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

function setLikedIds(ids: Set<string>): void {
  try {
    localStorage.setItem(LIKED_KEY, JSON.stringify([...ids]))
  } catch {
    // 隐私模式等写不进时忽略，服务端去重仍保证每人每条一次
  }
}

function isFeedbackKind(value: unknown): value is FeedbackKind {
  return (
    typeof value === 'string' &&
    (FEEDBACK_KINDS as string[]).includes(value)
  )
}

function docToMessage(
  doc: unknown,
  likeCounts: Map<string, number>,
  likedIds: Set<string>,
  commentCounts: Map<string, number>,
): FeedbackMessage | null {
  if (!doc || typeof doc !== 'object') return null
  const r = doc as Record<string, unknown>
  if (typeof r._id !== 'string' || typeof r.content !== 'string') return null
  return {
    id: r._id,
    nickname: typeof r.nickname === 'string' && r.nickname ? r.nickname : null,
    kind: isFeedbackKind(r.kind) ? r.kind : '其他',
    content: r.content,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date().toISOString(),
    likes: likeCounts.get(r._id) ?? 0,
    likedByMe: likedIds.has(r._id),
    comments: commentCounts.get(r._id) ?? 0,
    isAuthor: r.isAuthor === true,
    deviceId: typeof r.deviceId === 'string' ? r.deviceId : null,
  }
}

/** 各留言的评论数（读 feedback_comments 全量按 messageId 计数，与点赞数同路）。
 * 集合不存在 / 读失败时返回空表（评论数显示 0），绝不让留言列表因此加载失败。 */
export async function listCommentCounts(): Promise<Map<string, number>> {
  try {
    if (!cloudbaseConfigured()) return new Map()
    const app = await ensureCloudbaseAuth()
    const db = app.database()
    const res = await db.collection('feedback_comments').limit(1000).get()
    const counts = new Map<string, number>()
    if (Array.isArray(res?.data)) {
      for (const row of res.data) {
        const mid = (row as Record<string, unknown>)?.messageId
        if (typeof mid === 'string') counts.set(mid, (counts.get(mid) ?? 0) + 1)
      }
    }
    return counts
  } catch {
    return new Map()
  }
}

function docToComment(doc: unknown): FeedbackComment | null {
  if (!doc || typeof doc !== 'object') return null
  const r = doc as Record<string, unknown>
  if (typeof r._id !== 'string' || typeof r.content !== 'string') return null
  if (typeof r.messageId !== 'string') return null
  return {
    id: r._id,
    messageId: r.messageId,
    nickname: typeof r.nickname === 'string' && r.nickname ? r.nickname : null,
    content: r.content,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date().toISOString(),
    isAuthor: r.isAuthor === true,
  }
}

/** 某条留言的评论（时间正序，最早在上，最多 200 条）。
 * 集合不存在 / 读失败时返回 []（界面显示“暂无评论”），不抛错、不整页报错。
 * 排序在客户端做（避免 where + orderBy 需要组合索引）。 */
export async function listComments(messageId: string): Promise<FeedbackComment[]> {
  try {
    if (!cloudbaseConfigured()) return []
    const app = await ensureCloudbaseAuth()
    const db = app.database()
    const res = await db
      .collection('feedback_comments')
      .where({ messageId })
      .limit(200)
      .get()
    if (!Array.isArray(res?.data)) return []
    const out: FeedbackComment[] = []
    for (const row of res.data) {
      const c = docToComment(row)
      if (c) out.push(c)
    }
    out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    return out
  } catch {
    return []
  }
}

/** 留言列表（最新在前，最多 100 条）+ 各条点赞数 + 各条评论数。 */
export async function listFeedback(): Promise<FeedbackMessage[]> {
  if (!cloudbaseConfigured()) throw new Error('留言板尚未配置')
  const app = await ensureCloudbaseAuth()
  const db = app.database()
  let rows: unknown
  let likeRows: unknown
  try {
    const [res, likesRes, commentCounts] = await Promise.all([
      db.collection('feedback').orderBy('createdAt', 'desc').limit(100).get(),
      db.collection('feedback_likes').limit(1000).get(),
      listCommentCounts(),
    ])
    rows = res?.data
    likeRows = likesRes?.data
    const likedIds = getLikedIds()
    if (!Array.isArray(rows)) return []
    const out: FeedbackMessage[] = []
    for (const row of rows) {
      const m = docToMessage(row, likeCountsOf(likeRows), likedIds, commentCounts)
      if (m) out.push(m)
    }
    return out
  } catch (e) {
    throw new Error(
      `无法连接服务器：${cloudbaseErrorMessage(e, '请检查 feedback 集合与安全规则')}`,
    )
  }
}

/** 点赞行按 messageId 计数（listFeedback 内用）。 */
function likeCountsOf(likeRows: unknown): Map<string, number> {
  const likeCounts = new Map<string, number>()
  if (Array.isArray(likeRows)) {
    for (const row of likeRows) {
      if (row && typeof row === 'object' && typeof (row as Record<string, unknown>).messageId === 'string') {
        const id = (row as Record<string, unknown>).messageId as string
        likeCounts.set(id, (likeCounts.get(id) ?? 0) + 1)
      }
    }
  }
  return likeCounts
}

export interface NewFeedback {
  nickname: string
  kind: FeedbackKind
  content: string
}

/** 校验表单（与服务端 check 约束一致：内容必填 ≤1000 字，称呼 ≤30 字）。 */
export function validateFeedback(input: NewFeedback): string | null {
  if (!input.content.trim()) return '请写留言内容'
  if (input.content.trim().length > FEEDBACK_CONTENT_MAX)
    return `留言最多 ${FEEDBACK_CONTENT_MAX} 字`
  if (input.nickname.trim().length > FEEDBACK_NICKNAME_MAX)
    return `称呼最多 ${FEEDBACK_NICKNAME_MAX} 字`
  if (!isFeedbackKind(input.kind)) return '请选择留言类型'
  return null
}

const POST_TIMES_KEY = 'pc-feedback-post-times'
const COMMENT_TIMES_KEY = 'pc-feedback-comment-times'
const POST_RATE_LIMIT = 5 // 同一设备 1 小时内最多发 5 条
const COMMENT_RATE_LIMIT = 5 // 同一设备 1 小时内最多发 5 条评论
const RATE_WINDOW_MS = 60 * 60 * 1000

function readTimes(key: string): number[] {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const arr: unknown = JSON.parse(raw)
    if (!Array.isArray(arr)) return []
    return arr.filter((x): x is number => typeof x === 'number' && Number.isFinite(x))
  } catch {
    return []
  }
}

/** 1 小时内已发满时返回提示，否则返回 null。label 为“留言”或“评论”。 */
function checkRateLimit(key: string, limit: number, label: string): string | null {
  const cutoff = Date.now() - RATE_WINDOW_MS
  const recent = readTimes(key).filter((t) => t > cutoff)
  if (recent.length >= limit) {
    return `1 小时内最多发 ${limit} 条${label}，请稍后再试`
  }
  return null
}

/** 发帖 / 发评论成功后记一笔（只保留最近 1 小时内的记录）。 */
function recordTime(key: string): void {
  try {
    const cutoff = Date.now() - RATE_WINDOW_MS
    const recent = readTimes(key).filter((t) => t > cutoff)
    recent.push(Date.now())
    localStorage.setItem(key, JSON.stringify(recent))
  } catch {
    // 写不进存储时忽略，本次发布不受影响
  }
}

/** 发布一条留言（匿名写）。返回新建的留言。
 * 客户端限流：同一台设备 1 小时内最多发 5 条（Worker 是服务端限流，
 * 直连数据库没有服务器，这层限流是尽力而为——清掉本机存储能绕过，
 * 但能挡住随手刷屏；真有人刷时在控制台手动删）。 */
export async function postFeedback(input: NewFeedback): Promise<FeedbackMessage> {
  const err = validateFeedback(input)
  if (err) throw new Error(err)
  const rateErr = checkRateLimit(POST_TIMES_KEY, POST_RATE_LIMIT, '留言')
  if (rateErr) throw new Error(rateErr)
  const app = await ensureCloudbaseAuth()
  const db = app.database()
  const id =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `fb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  const createdAt = new Date().toISOString()
  const isAuthor = isAuthorUnlocked()
  try {
    await db.collection('feedback').doc(id).set({
      nickname: input.nickname.trim() || null,
      kind: input.kind,
      content: input.content.trim(),
      deviceId: getDeviceId(),
      createdAt,
      isAuthor,
    })
  } catch (e) {
    throw new Error(
      `发布失败：${cloudbaseErrorMessage(e, '请检查 feedback 集合与安全规则')}`,
    )
  }
  recordTime(POST_TIMES_KEY)
  return {
    id,
    nickname: input.nickname.trim() || null,
    kind: input.kind,
    content: input.content.trim(),
    createdAt,
    likes: 0,
    likedByMe: false,
    comments: 0,
    isAuthor,
    deviceId: getDeviceId(),
  }
}

/** 校验评论表单（内容必填 ≤500 字，称呼 ≤30 字）。 */
export function validateComment(input: { nickname: string; content: string }): string | null {
  if (!input.content.trim()) return '请写评论内容'
  if (input.content.trim().length > FEEDBACK_COMMENT_MAX)
    return `评论最多 ${FEEDBACK_COMMENT_MAX} 字`
  if (input.nickname.trim().length > FEEDBACK_NICKNAME_MAX)
    return `称呼最多 ${FEEDBACK_NICKNAME_MAX} 字`
  return null
}

/** 给一条留言发评论（匿名写）。返回新建的评论。
 * 客户端限流与发帖一致：同一台设备 1 小时内最多发 5 条评论
 * （直连数据库没有服务器，这层限流是尽力而为，同发帖）。
 * 集合 feedback_comments 须在控制台先建好（与 feedback 同规则）；
 * 集合不存在时写失败会抛错，调用方显示错误，不整页崩。 */
export async function postComment(
  messageId: string,
  input: { nickname: string; content: string },
): Promise<FeedbackComment> {
  const err = validateComment(input)
  if (err) throw new Error(err)
  const rateErr = checkRateLimit(COMMENT_TIMES_KEY, COMMENT_RATE_LIMIT, '评论')
  if (rateErr) throw new Error(rateErr)
  const app = await ensureCloudbaseAuth()
  const db = app.database()
  const id =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `fc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  const createdAt = new Date().toISOString()
  const isAuthor = isAuthorUnlocked()
  try {
    await db.collection('feedback_comments').doc(id).set({
      messageId,
      nickname: input.nickname.trim() || null,
      content: input.content.trim(),
      deviceId: getDeviceId(),
      createdAt,
      isAuthor,
    })
  } catch (e) {
    throw new Error(
      `评论失败：${cloudbaseErrorMessage(e, '请检查 feedback_comments 集合与安全规则')}`,
    )
  }
  recordTime(COMMENT_TIMES_KEY)
  return {
    id,
    messageId,
    nickname: input.nickname.trim() || null,
    content: input.content.trim(),
    createdAt,
    isAuthor,
  }
}

/**
 * 删除一条留言。安全规则只允许删自己创建的文档（同一匿名身份），
 * 所以只能删本机发的留言；作者用它清理测试留言 / 删自己的帖子。
 * 删失败时抛错（比如文档不是本机创建的）。
 */
export async function deleteFeedback(id: string): Promise<void> {
  const app = await ensureCloudbaseAuth()
  const db = app.database()
  try {
    await db.collection('feedback').doc(id).remove()
  } catch (e) {
    throw new Error(
      `删除失败：${cloudbaseErrorMessage(e, '只能删除本机发布的留言')}`,
    )
  }
}

/**
 * 作者编辑自己的帖子（v1.1.5）。
 * 归属按作者身份（isAuthor）不按 deviceId：作者换设备也能改。
 * 优先走云函数 updateBoardItem（服务端验口令 + 只许改作者帖子，跨设备也行）；
 * 云函数未部署时回退到客户端直接改（READONLY 下只改得了本机发的，换设备会失败，
 * 此时提示部署云函数）。内容校验与发帖一致（必填 ≤1000 字）。
 */
export async function updateOwnPost(
  id: string,
  content: string,
  password: string | null,
): Promise<void> {
  const text = content.trim()
  if (!text) throw new Error('请写留言内容')
  if (text.length > FEEDBACK_CONTENT_MAX)
    throw new Error(`留言最多 ${FEEDBACK_CONTENT_MAX} 字`)
  if (password) {
    try {
      const result = await callBoardFunction('updateBoardItem', {
        id,
        content: text,
        password,
      })
      const err = boardFunctionError(result, '保存失败，请稍后再试')
      if (err) throw err
      return
    } catch (e) {
      // 云函数明确拒绝（口令错 / 目标不是作者帖子）时不回退，直接报错；
      // 只有调不通（函数未部署）才回退到客户端直接改。
      if (e instanceof Error && /口令|不是作者|不存在|找不到/.test(e.message)) throw e
    }
  }
  const app = await ensureCloudbaseAuth()
  const db = app.database()
  try {
    await db.collection('feedback').doc(id).update({
      content: text,
      updatedAt: new Date().toISOString(),
    })
  } catch (e) {
    throw new Error(
      `保存失败：${cloudbaseErrorMessage(e, '只能编辑本机发布的作者帖子；换设备编辑请先部署 updateBoardItem 云函数')}`,
    )
  }
}

/**
 * 作者管理删除（v1.1.5）：删任何帖子或评论。
 * 优先走云函数 deleteBoardItem（服务端验口令 + 管理员权限，READONLY 挡不住）；
 * 云函数未部署时，本机发的帖子可回退到客户端直接删，别人的帖子/评论删不了，
 * 此时提示先部署云函数。kind 为 'post' 时云函数会连同该帖的评论与点赞一起清掉。
 */
export async function deleteBoardItemAdmin(
  kind: 'post' | 'comment',
  id: string,
  password: string | null,
  isOwnDevice: boolean,
): Promise<void> {
  if (password) {
    try {
      const result = await callBoardFunction('deleteBoardItem', {
        kind,
        id,
        password,
      })
      const err = boardFunctionError(result, '删除失败，请稍后再试')
      if (err) throw err
      return
    } catch (e) {
      // 云函数明确拒绝（口令错 / 目标不存在）时不回退，直接报错；
      // 只有调不通（函数未部署）才回退到客户端直接删（仅本机发的能成）。
      if (e instanceof Error && /口令|不存在|找不到/.test(e.message)) throw e
      if (!isOwnDevice) {
        throw new Error('删除失败：管理云函数尚未部署，请先在云开发控制台部署 deleteBoardItem 后再试')
      }
    }
  }
  if (!isOwnDevice) {
    throw new Error('删除失败：管理云函数尚未部署，请先在云开发控制台部署 deleteBoardItem 后再试')
  }
  const app = await ensureCloudbaseAuth()
  const db = app.database()
  try {
    await db.collection(kind === 'post' ? 'feedback' : 'feedback_comments').doc(id).remove()
  } catch (e) {
    throw new Error(
      `删除失败：${cloudbaseErrorMessage(e, '只能删除本机发布的内容')}`,
    )
  }
}

/**
 * 点赞一条留言。已点过（本机记录或服务端已有这票）时直接返回
 * 已点赞状态，不重复计数；点赞数以服务端行数为准，调用方重拉列表。
 * 文档 ID = messageId_voter：重复点赞时 set() 会被“只许新建”
 * 的规则挡下（update: false），此时再查一次确认已存在即视为已点赞。
 */
export async function likeFeedback(messageId: string): Promise<boolean> {
  const likedIds = getLikedIds()
  if (likedIds.has(messageId)) return true
  const voter = getVoterId()
  const likeId = `${messageId}_${voter}`
  const app = await ensureCloudbaseAuth()
  const db = app.database()
  try {
    await db.collection('feedback_likes').doc(likeId).set({
      messageId,
      voter,
      createdAt: new Date().toISOString(),
    })
  } catch (e) {
    // 新建失败：查一下是否其实已经点过（本机记录丢了或并发重复点赞）
    try {
      const countRes = await db
        .collection('feedback_likes')
        .where({ messageId, voter })
        .count()
      if (countRes?.total > 0) {
        likedIds.add(messageId)
        setLikedIds(likedIds)
        return true
      }
    } catch {
      // 忽略二次查询的错误，按原错误抛出
    }
    throw new Error(
      `点赞失败：${cloudbaseErrorMessage(e, '请稍后再试')}`,
    )
  }
  likedIds.add(messageId)
  setLikedIds(likedIds)
  return true
}
