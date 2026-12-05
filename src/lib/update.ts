/**
 * 更新提醒：仅安卓 Capacitor 壳内生效。
 *
 * 启动时查一次 GitHub 最新 Release（公开接口，无需鉴权）。有新版且该版本
 * 未被用户点过“稍后再说”时弹提示；浏览器 PWA 里绝不弹（PWA 靠 Service
 * Worker 自己更新）；网络失败静默。APK 无法静默更新：点“立即下载”后由
 * 系统下载管理器下载，安装时仍需用户点一下确认。
 */
import { Capacitor } from '@capacitor/core'
import { APP_VERSION } from '../config'
import { makeOverlay } from '../more'

const LATEST_URL = 'https://api.github.com/repos/wjy930/s/releases/latest'
const DISMISS_KEY_PREFIX = 'pca:update-dismissed:'
const apkFallback = (tag: string): string =>
  `https://github.com/wjy930/s/releases/download/${tag}/app-debug.apk`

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

interface ReleaseAsset {
  name: string
  browser_download_url: string
}
interface ReleaseInfo {
  tag_name: string
  assets?: ReleaseAsset[]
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

function showUpdateModal(version: string, tag: string, downloadUrl: string): void {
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
    const res = await fetch(LATEST_URL, { headers: { Accept: 'application/vnd.github+json' } })
    if (!res.ok) return
    info = (await res.json()) as ReleaseInfo
  } catch {
    return // 网络失败静默
  }
  const tag = info.tag_name ?? ''
  const version = tag.replace(/^v/i, '')
  if (!version) return
  if (compareVersions(version, APP_VERSION) <= 0) return
  if (isDismissed(version)) return
  const apk = info.assets?.find((a) => a.name.toLowerCase().endsWith('.apk'))
  showUpdateModal(version, tag, apk?.browser_download_url ?? apkFallback(tag))
}
