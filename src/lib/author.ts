/**
 * 作者身份：口令验证后解锁本机作者身份（存 localStorage，换设备要重新验证）。
 * 口令只以 SHA-256 哈希形式存在 config.ts，代码里没有明文。
 * 校验用 crypto.subtle（安全上下文：localhost 与 HTTPS 都可用）。
 * 提醒：这是客户端校验，挡随手冒充够用，但防不住直接调数据库接口伪造——
 * 真要彻底防伪造得靠服务端校验，本应用这个量级暂不做。
 */

import { AUTHOR_PASSWORD_HASH } from '../config'

const AUTHOR_UNLOCK_KEY = 'pca:author-unlocked'

/** 本机是否已验证作者身份。 */
export function isAuthorUnlocked(): boolean {
  try {
    return localStorage.getItem(AUTHOR_UNLOCK_KEY) === '1'
  } catch {
    return false
  }
}

function setUnlocked(on: boolean): void {
  try {
    if (on) localStorage.setItem(AUTHOR_UNLOCK_KEY, '1')
    else localStorage.removeItem(AUTHOR_UNLOCK_KEY)
  } catch {
    // 写不进存储时忽略，本次会话内的解锁仍以内存为准（调用方自行处理）
  }
  // 通知正在显示的留言板刷新作者行与列表（比如从“更多”菜单里验证时，
  // 留言板页还挂着，不会自己重挂载）。
  try {
    window.dispatchEvent(new CustomEvent('author:changed'))
  } catch {
    // 非浏览器环境忽略
  }
}

async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text)
  const buf = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** 校验口令：对则解锁本机作者身份并返回 true，错则返回 false（不解锁）。 */
export async function verifyAuthorPassword(input: string): Promise<boolean> {
  const pw = input.trim()
  if (!pw) return false
  let hex: string
  try {
    hex = await sha256Hex(pw)
  } catch {
    return false
  }
  const ok = hex === AUTHOR_PASSWORD_HASH
  if (ok) setUnlocked(true)
  return ok
}

/** 退出作者身份（清掉本机解锁）。 */
export function lockAuthor(): void {
  setUnlocked(false)
}
