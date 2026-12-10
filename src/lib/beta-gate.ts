/**
 * 内测版门禁（仅 beta 构建开启，见 config.ts 的 BETA_BUILD）。
 *
 * 打开先验证作者口令，通过才能进 App；口令机制复用 src/lib/author.ts
 *（同一份 SHA-256 哈希，不新建口令、不存明文）。
 *
 * 解锁状态用内测专用 key（pca:beta-unlocked），与公开版作者解锁 key
 *（pca:author-unlocked）分开——即使本机已在公开版验证过作者，内测版
 * 首次打开仍要输口令；公开版也永远不受影响。
 *
 * 注意：这是客户端校验，挡随手点开够用，防不住直接调接口——和公开版
 * 作者验证同一量级，内测场景够用。
 */
import { APP_VERSION } from '../config'
import { verifyAuthorPassword } from './author'

export const BETA_UNLOCK_KEY = 'pca:beta-unlocked'

/** 本机是否已通过内测版口令验证。 */
export function isBetaUnlocked(): boolean {
  try {
    return localStorage.getItem(BETA_UNLOCK_KEY) === '1'
  } catch {
    return false
  }
}

function setBetaUnlocked(): void {
  try {
    localStorage.setItem(BETA_UNLOCK_KEY, '1')
  } catch {
    /* 写不进存储时忽略，本次会话仍以内存中的作者解锁为准 */
  }
}

/**
 * 在 #app 内渲染口令验证屏；验证通过后刷新页面正常启动。
 * 调用方（main.ts）须在门禁未通过时直接 return，跳过全部启动逻辑，
 * 保证门禁前不渲染 App、不注册 SW、不拉取任何数据。
 */
export function showBetaGate(): void {
  const app = document.getElementById('app')
  if (!app) return
  app.innerHTML = `
    <div class="beta-gate" style="min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;background:#F5F6F8">
      <div style="width:100%;max-width:340px;background:#fff;border-radius:16px;padding:28px 24px;box-sizing:border-box;box-shadow:0 4px 24px rgba(0,0,0,.08);text-align:center">
        <div style="font-size:20px;font-weight:700;color:#1a1a1a">宝冠军绘卷</div>
        <div style="margin-top:6px;font-size:13px;color:#888">内测版 v${APP_VERSION} · 仅作者可进</div>
        <input id="betaPw" type="password" placeholder="作者口令" autocomplete="off" autocapitalize="off"
          style="width:100%;box-sizing:border-box;margin-top:22px;padding:12px 14px;font-size:16px;border:1.5px solid #ddd;border-radius:10px;outline:none" />
        <button id="betaGo" type="button"
          style="width:100%;margin-top:12px;padding:12px;font-size:16px;font-weight:600;color:#fff;background:#E8382A;border:none;border-radius:10px;cursor:pointer">验证进入</button>
        <div id="betaErr" hidden style="margin-top:12px;font-size:13px;color:#E8382A">口令不对，请再试一次</div>
        <div style="margin-top:16px;font-size:12px;color:#aaa">口令只在本地校验，不会上传</div>
      </div>
    </div>`
  const input = app.querySelector<HTMLInputElement>('#betaPw')
  const btn = app.querySelector<HTMLButtonElement>('#betaGo')
  const err = app.querySelector<HTMLElement>('#betaErr')
  let busy = false
  const submit = async (): Promise<void> => {
    if (busy) return
    busy = true
    if (btn) btn.disabled = true
    const ok = await verifyAuthorPassword(input?.value ?? '')
    if (ok) {
      setBetaUnlocked()
      window.location.reload()
      return
    }
    busy = false
    if (btn) btn.disabled = false
    if (err) err.hidden = false
    if (input) {
      input.value = ''
      input.focus()
    }
  }
  btn?.addEventListener('click', () => void submit())
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      void submit()
    }
  })
  input?.focus()
}
