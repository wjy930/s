/**
 * “作者的话”（v1.1.5）：关于页的一栏，内容存在云开发 author_message 集合
 * 单条文档 author-words（字段 text），公开可读；作者改走 setAuthorMessage
 * 云函数（服务端验口令），改完所有用户都能看到，不用等发版。
 */
import {
  boardFunctionError,
  callBoardFunction,
  cloudbaseConfigured,
  ensureCloudbaseAuth,
} from './cloudbase'

export const AUTHOR_MESSAGE_DOC_ID = 'author-words'
export const AUTHOR_MESSAGE_MAX = 500
export const AUTHOR_MESSAGE_PLACEHOLDER = '作者还没写点什么。'

/** 文本哈希（djb2，十六进制）：只用来判断文案是否变过，不做安全用途。 */
export function hashAuthorMessage(text: string): string {
  let h = 5381
  for (let i = 0; i < text.length; i++) {
    h = ((h << 5) + h + text.charCodeAt(i)) >>> 0
  }
  return h.toString(16)
}

const SEEN_HASH_KEY = 'pca:author-message-seen-hash'

/** 已看过的文案哈希（没看过返回 null）。 */
export function getSeenAuthorMessageHash(): string | null {
  try {
    return localStorage.getItem(SEEN_HASH_KEY)
  } catch {
    return null
  }
}

/** 把当前文案哈希记为已看过。 */
export function markAuthorMessageSeen(hash: string): void {
  try {
    localStorage.setItem(SEEN_HASH_KEY, hash)
  } catch {
    /* 忽略 */
  }
}

/** 读作者的话：未写过 / 读不到时返回 null（调用方显示占位文案）。 */
export async function getAuthorMessage(): Promise<string | null> {
  if (!cloudbaseConfigured()) return null
  try {
    const app = await ensureCloudbaseAuth()
    const db = app.database()
    const res = await db.collection('author_message').doc(AUTHOR_MESSAGE_DOC_ID).get()
    // SDK 的 doc.get() 返回 { data: [doc] }（数组，与 feedback.ts 的用法一致）；
    // 之前按对象取 .data.text 永远读不到，About 页一直显示占位（v1.1.5 起的 bug）。
    const data = (res as { data?: unknown } | null)?.data
    const doc = Array.isArray(data) ? data[0] : data
    const text = (doc as { text?: unknown } | null)?.text
    return typeof text === 'string' && text.trim() ? text : null
  } catch {
    return null
  }
}

/** 保存作者的话（作者）：走云函数服务端验口令；失败抛错，调用方显示。 */
export async function saveAuthorMessage(text: string, password: string): Promise<void> {
  const result = await callBoardFunction('setAuthorMessage', { text, password })
  const err = boardFunctionError(result, '保存失败')
  if (err) throw err
}
