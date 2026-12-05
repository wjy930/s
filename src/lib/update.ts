/**
 * 更新提醒：仅安卓 Capacitor 壳内生效。
 *
 * 启动时查一次 GitHub 最新 Release（公开接口，无需鉴权）发现新版；有新版
 * 且该版本未被用户点过“稍后再说”时弹提示；浏览器 PWA 里绝不弹（PWA 靠
 * Service Worker 自己更新）；网络失败静默。APK 无法静默更新：点“立即下载”
 * 后由系统下载管理器下载，安装时仍需用户点一下确认。
 *
 * 下载走腾讯云开发静态托管的固定地址（国内快），每次发版后新 APK 都会
 * 传到这个地址；版本检查仍走 GitHub Release。
 */
import { Capacitor } from '@capacitor/core'
import { APP_VERSION } from '../config'
import { makeOverlay } from '../more'

const LATEST_URL = 'https://api.github.com/repos/wjy930/s/releases/latest'
const CLOUDBASE_APK_URL =
  'https://liberal-jay-d1gzr6ef1638e7107-1551118673.tcloudbaseapp.com/app-debug.apk'
const DISMISS_KEY_PREFIX = 'pca:update-dismissed:'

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

interface ReleaseInfo {
  tag_name: string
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

function showUpdateModal(version: string, downloadUrl: string): void {
  if (document.querySelector('.sheet-overlay')) return // 已有浮层（如更新公告）时不叠加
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

/** 启动时调用一次：安卓壳内有新版时弹提示，其余情况静默。 */
export async function checkForUpdate(): Promise<void> {
  if (Capacitor.getPlatform() !== 'android') return
  let info: ReleaseInfo
  try {
    // GitHub 在国内可能半天不回：5 秒超时，绝不拖住启动。
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => ctrl.abort(), 5000)
    try {
      const res = await fetch(LATEST_URL, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: ctrl.signal,
      })
      if (!res.ok) return
      info = (await res.json()) as ReleaseInfo
    } finally {
      window.clearTimeout(timer)
    }
  } catch {
    return // 网络失败 / 超时静默
  }
  const tag = info.tag_name ?? ''
  const version = tag.replace(/^v/i, '')
  if (!version) return
  if (compareVersions(version, APP_VERSION) <= 0) return
  if (isDismissed(version)) return
  showUpdateModal(version, CLOUDBASE_APK_URL)
}
