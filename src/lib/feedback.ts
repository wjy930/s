/**
 * 留言板（Supabase feedback / feedback_likes 表）。
 * 只用 anon key 调 PostgREST，不引 supabase-js；绝不碰 service_role。
 * 表结构与 RLS 见 supabase-setup.sql：公开读 + 匿名写；
 * 点赞每人每条一次（unique(message_id, voter) 去重），点赞数 = 行数，
 * 客户端不直接改计数；likes 表没有 update/delete 策略，所以只支持点赞，
 * 不支持取消点赞。
 */

import { SUPABASE_ANON_KEY, SUPABASE_URL } from '../config'
import { supabaseConfigured } from './supabase'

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
}

export const FEEDBACK_CONTENT_MAX = 1000
export const FEEDBACK_NICKNAME_MAX = 30

const LIKED_KEY = 'pc-feedback-liked'
const VOTER_KEY = 'pc-feedback-voter'

function restHeaders(): Record<string, string> {
  return {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    'Content-Type': 'application/json',
  }
}

function errorMessage(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>
    if (typeof b.message === 'string' && b.message) return b.message
  }
  return fallback
}

async function requestJson(url: string, init?: RequestInit): Promise<unknown> {
  let res: Response
  try {
    res = await fetch(url, init)
  } catch (e) {
    throw new Error(`无法连接服务器：${e instanceof Error ? e.message : String(e)}`)
  }
  if (!res.ok) {
    let body: unknown = null
    try {
      body = await res.json()
    } catch {
      // 非 JSON 错误体，忽略
    }
    throw new Error(
      `请求失败（HTTP ${res.status}）：${errorMessage(body, '请稍后再试')}`,
    )
  }
  return res.json()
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

function rowToMessage(
  row: unknown,
  likeCounts: Map<string, number>,
  likedIds: Set<string>,
): FeedbackMessage | null {
  if (!row || typeof row !== 'object') return null
  const r = row as Record<string, unknown>
  if (typeof r.id !== 'string' || typeof r.content !== 'string') return null
  return {
    id: r.id,
    nickname: typeof r.nickname === 'string' && r.nickname ? r.nickname : null,
    kind: isFeedbackKind(r.type) ? r.type : '其他',
    content: r.content,
    createdAt: typeof r.created_at === 'string' ? r.created_at : new Date().toISOString(),
    likes: likeCounts.get(r.id) ?? 0,
    likedByMe: likedIds.has(r.id),
  }
}

/** 留言列表（最新在前，最多 100 条）+ 各条点赞数。 */
export async function listFeedback(): Promise<FeedbackMessage[]> {
  if (!supabaseConfigured()) throw new Error('留言板尚未配置')
  const [rows, likeRows] = await Promise.all([
    requestJson(
      `${SUPABASE_URL}/rest/v1/feedback?select=id,nickname,type,content,created_at&order=created_at.desc&limit=100`,
      { headers: restHeaders() },
    ),
    requestJson(
      `${SUPABASE_URL}/rest/v1/feedback_likes?select=message_id&limit=1000`,
      { headers: restHeaders() },
    ),
  ])
  const likeCounts = new Map<string, number>()
  if (Array.isArray(likeRows)) {
    for (const row of likeRows) {
      if (row && typeof row === 'object' && typeof (row as Record<string, unknown>).message_id === 'string') {
        const id = (row as Record<string, unknown>).message_id as string
        likeCounts.set(id, (likeCounts.get(id) ?? 0) + 1)
      }
    }
  }
  const likedIds = getLikedIds()
  if (!Array.isArray(rows)) return []
  const out: FeedbackMessage[] = []
  for (const row of rows) {
    const m = rowToMessage(row, likeCounts, likedIds)
    if (m) out.push(m)
  }
  return out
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

/** 发布一条留言（匿名写）。返回服务端回显的留言。 */
export async function postFeedback(input: NewFeedback): Promise<FeedbackMessage> {
  const err = validateFeedback(input)
  if (err) throw new Error(err)
  const rows = await requestJson(`${SUPABASE_URL}/rest/v1/feedback`, {
    method: 'POST',
    headers: { ...restHeaders(), Prefer: 'return=representation' },
    body: JSON.stringify({
      nickname: input.nickname.trim() || null,
      type: input.kind,
      content: input.content.trim(),
    }),
  })
  const row = Array.isArray(rows) ? rows[0] : null
  const saved = rowToMessage(row, new Map(), getLikedIds())
  if (!saved) throw new Error('发布失败：服务端没有返回留言')
  return saved
}

/**
 * 点赞一条留言。已点过（本机记录或服务端 unique 冲突 409）时直接返回
 * 已点赞状态，不重复计数；点赞数以服务端行数为准，调用方重拉列表。
 */
export async function likeFeedback(messageId: string): Promise<boolean> {
  const likedIds = getLikedIds()
  if (likedIds.has(messageId)) return true
  let res: Response
  try {
    res = await fetch(`${SUPABASE_URL}/rest/v1/feedback_likes`, {
      method: 'POST',
      headers: { ...restHeaders(), Prefer: 'return=minimal' },
      body: JSON.stringify({ message_id: messageId, voter: getVoterId() }),
    })
  } catch (e) {
    throw new Error(`无法连接服务器：${e instanceof Error ? e.message : String(e)}`)
  }
  if (res.status === 409) {
    // unique(message_id, voter) 冲突：本机记录丢了，但服务端已有这票
    likedIds.add(messageId)
    setLikedIds(likedIds)
    return true
  }
  if (!res.ok) {
    let body: unknown = null
    try {
      body = await res.json()
    } catch {
      // 非 JSON 错误体，忽略
    }
    throw new Error(
      `点赞失败（HTTP ${res.status}）：${errorMessage(body, '请稍后再试')}`,
    )
  }
  likedIds.add(messageId)
  setLikedIds(likedIds)
  return true
}
