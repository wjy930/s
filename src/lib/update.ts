/**
 * 更新提醒：仅安卓 Capacitor 壳内生效。
 *
 * 版本检查优先走腾讯云开发静态托管本身（国内可达）：拉线上 sw.js 解析
 * CACHE_VERSION 里的版本号；解析不到再回退 GitHub 最新 Release。旧逻辑
 * 只查 GitHub，国内经常不通，导致安卓收不到更新提醒（2026-12-13 Mark
 * 反馈）。有新版且该版本未被用户点过“稍后再说”时弹提示；已有浮层
 * （如更新公告）时等它关闭后再弹，不再直接放弃。启动查一次，从后台切回
 * 前台也查（限频）；同一版本本次会话只弹一次。浏览器 PWA 里绝不弹
 * （PWA 靠 Service Worker 自己更新）；网络失败静默。APK 无法静默更新：
 * 点“立即下载”后由系统下载管理器下载，安装时仍需用户点一下确认。
 *
 * 下载走腾讯云开发静态托管的固定地址（国内快），每次发版后新 APK 都会
 * 传到这个地址；线上 sw.js 的 CACHE_VERSION 与正式版版本号同步，发版
 * 部署后即代表最新正式版。
 */
import { Capacitor } from '@capacitor/core'
import { APP_VERSION, APK_DOWNLOAD_URL } from '../config'
import { makeOverlay } from '../more'

const SW_URL = new URL('/sw.js', APK_DOWNLOAD_URL).href
const LATEST_URL = 'https://api.github.com/repos/wjy930/s/releases/latest'
const CLOUDBASE_APK_URL = APK_DOWNLOAD_URL
const DISMISS_KEY_PREFIX = 'pca:update-dismissed:'
const FETCH_TIMEOUT_MS = 10_000
/** 两次检查的最小间隔：切前台频繁触发时不重复发请求。 */
const MIN_CHECK_INTERVAL_MS = 5 * 60_000
/** 等已有浮层关闭的上限：超时就放弃本次，下次切前台再查。 */
const OVERLAY_WAIT_MS = 5 * 60_000

/** 语义化版本比较：1 = a 更新，-1 = a 更旧，0 = 相同。只比较数字段，忽略 v 前缀与 -后缀。 */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('-')[0].split('.').map((x) => Number(x) || 0)
  const pb = b.replace(/^v/i, '').split('-')[0].split('.').map((x) => Number(x) || 0)
  const n = Math.max(pa.length, pb.length)
  for (let i = 0; i < n; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d > 0 ? 1 : -1
  }
  return 0
}

/** 从 sw.js 文本解析 CACHE_VERSION 的版本号（如 'v1.4.1' -> '1.4.1'）；解析不到返回 null。 */
export function parseCacheVersion(swText: string): string | null {
  const m = swText.match(/CACHE_VERSION\s*=\s*['"]v?(\d+(?:\.\d+){1,3})['"]/)
  return m ? m[1] : null
}

function isDismissed(version: string): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY_PREFIX + version) === '1'
  } catch {
    return false
  }
}

function dismiss(version: string): void {
  try {
    localStorage.setItem(DISMISS_KEY_PREFIX + version, '1')
  } catch {
    /* 忽略 */
  }
}

/** 带超时的 fetch；超时/失败抛错由调用方静默处理。绝不阻塞启动（全程异步）。 */
async function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  const ctrl = new AbortController()
  const timer = window.setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS)
  try {
    return await fetch(url, { ...init, signal: ctrl.signal })
  } finally {
    window.clearTimeout(timer)
  }
}

/** 查最新正式版版本号：先腾讯云 sw.js，解析不到回退 GitHub Release；都失败返回 null。 */
async function fetchLatestVersion(): Promise<string | null> {
  try {
    const res = await fetchWithTimeout(SW_URL, { cache: 'no-store' })
    if (res.ok) {
      const version = parseCacheVersion(await res.text())
      if (version) return version
    }
  } catch {
    /* 落到 GitHub 回退 */
  }
  try {
    const res = await fetchWithTimeout(LATEST_URL, {
      headers: { Accept: 'application/vnd.github+json' },
    })
    if (!res.ok) return null
    const info = (await res.json()) as { tag_name?: string }
    const version = (info.tag_name ?? '').replace(/^v/i, '')
    return version || null
  } catch {
    return null
  }
}

/**
 * 等当前浮层全部关闭后 resolve；没有浮层立即 resolve。
 * MutationObserver 监听 body 子树变化，上限 OVERLAY_WAIT_MS，超时 resolve(false)。
 */
export function waitForNoOverlay(
  doc: Document = document,
  timeoutMs: number = OVERLAY_WAIT_MS,
): Promise<boolean> {
  if (!doc.querySelector('.sheet-overlay')) return Promise.resolve(true)
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      if (!doc.querySelector('.sheet-overlay')) {
        cleanup()
        resolve(true)
      }
    })
    const timer = window.setTimeout(() => {
      cleanup()
      resolve(false)
    }, timeoutMs)
    const cleanup = (): void => {
      observer.disconnect()
      window.clearTimeout(timer)
    }
    observer.observe(doc.body, { childList: true, subtree: true })
  })
}

function showUpdateModal(version: string, downloadUrl: string): void {
  const overlay = makeOverlay()
  overlay.classList.add('sheet-overlay--modal')
  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-label="发现新版本">
      <div class="modal-head">
        <h2>发现新版本 v${version}</h2>
        <button type="button" class="modal-close" aria-label="关闭">✕</button>
      </div>
      <p class="modal-note" style="margin-top:0">已有新版本可以下载。安装后覆盖当前版本，本地数据与收藏不受影响。</p>
      <div class="btn-row" style="display:flex;gap:10px;margin-top:18px">
        <button type="button" class="update-download">立即下载</button>
        <button type="button" class="secondary update-later">稍后再说</button>
      </div>
    </div>`
  overlay.querySelector('.modal-close')?.addEventListener('click', () => overlay.remove())
  overlay.querySelector('.update-later')?.addEventListener('click', () => {
    dismiss(version)
    overlay.remove()
  })
  overlay.querySelector('.update-download')?.addEventListener('click', () => {
    const a = document.createElement('a')
    a.href = downloadUrl
    a.target = '_blank'
    a.rel = 'noopener'
    document.body.appendChild(a)
    a.click()
    a.remove()
    overlay.remove()
  })
}

/** 本次会话已弹过的版本：切前台重复检查时不重复弹。点 ✕ 不记 dismiss，下次启动还会提醒。 */
const shownThisSession = new Set<string>()
let checking = false
let lastCheckAt = 0
let foregroundListenerInstalled = false

async function runCheck(): Promise<void> {
  if (checking) return
  const now = Date.now()
  if (now - lastCheckAt < MIN_CHECK_INTERVAL_MS) return
  checking = true
  lastCheckAt = now
  try {
    const version = await fetchLatestVersion()
    if (!version) return
    if (compareVersions(version, APP_VERSION) <= 0) return
    if (isDismissed(version)) return
    if (shownThisSession.has(version)) return
    // 已有浮层（更新公告等）时等它关闭再弹，不再直接放弃本次提醒。
    if (!(await waitForNoOverlay())) return
    // 等待期间用户可能已点过稍后再说（不可能，浮层没弹）或版本已弹过，复查一次。
    if (shownThisSession.has(version) || isDismissed(version)) return
    shownThisSession.add(version)
    showUpdateModal(version, CLOUDBASE_APK_URL)
  } finally {
    checking = false
  }
}

/**
 * 启动时调用一次：安卓壳内查新版并弹提示，其余情况静默。
 * 同时挂 visibilitychange：从后台切回前台时再查（限频、同一版本不重复弹）。
 * “稍后再说”按版本记忆、之后不再提醒该版本（保持原有预期，不做隔天再提醒）。
 */
export async function checkForUpdate(): Promise<void> {
  if (Capacitor.getPlatform() !== 'android') return
  if (!foregroundListenerInstalled) {
    foregroundListenerInstalled = true
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void runCheck()
    })
  }
  await runCheck()
}
