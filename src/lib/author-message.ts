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

/** 读作者的话：未写过 / 读不到时返回 null（调用方显示占位文案）。 */
export async function getAuthorMessage(): Promise<string | null> {
  if (!cloudbaseConfigured()) return null
  try {
    const app = await ensureCloudbaseAuth()
    const db = app.database()
    const res = await db.collection('author_message').doc(AUTHOR_MESSAGE_DOC_ID).get()
    const text = (res as { data?: { text?: unknown } } | null)?.data?.text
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
