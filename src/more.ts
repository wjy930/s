/**
 * “更多”入口：打赏作者 / 联系作者 / 关于本应用。
 * 收款码图片与微信号等用户提供后再填进 src/config.ts 的配置位；
 * 未提供时显示“待提供”，绝不用假二维码占位。
 */
import {
  APP_VERSION,
  AUTHOR_GITHUB,
  AUTHOR_WECHAT_ID,
  DONATE_ALIPAY_QR,
  DONATE_WECHAT_QR,
} from './config'

/** 全局 Esc 关闭最上层浮层（菜单/弹窗共用）。 */
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return
  const overlays = document.querySelectorAll('.sheet-overlay')
  overlays[overlays.length - 1]?.remove()
})

function makeOverlay(): HTMLElement {
  const overlay = document.createElement('div')
  overlay.className = 'sheet-overlay'
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) overlay.remove()
  })
  document.body.appendChild(overlay)
  return overlay
}

/** 顶栏右侧“更多”菜单：打赏 / 联系作者 / 关于本应用。 */
export function openMoreSheet(): void {
  document.querySelector('.sheet-overlay')?.remove()
  const overlay = makeOverlay()
  overlay.innerHTML = `
    <div class="sheet" role="menu" aria-label="更多">
      <button type="button" class="sheet-item" data-action="donate">打赏作者</button>
      <button type="button" class="sheet-item" data-action="contact">联系作者</button>
      <button type="button" class="sheet-item" data-action="about">关于本应用</button>
    </div>
  `
  overlay.querySelectorAll<HTMLButtonElement>('.sheet-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      overlay.remove()
      const action = btn.dataset.action
      if (action === 'donate') openDonateModal()
      else if (action === 'contact') openContactModal()
      else if (action === 'about') window.location.hash = '#/about'
    })
  })
}

function qrBlock(label: string, src: string): string {
  const body = src
    ? `<img src="${src}" alt="${label}收款码" />`
    : `<div class="qr-empty">收款码待作者提供</div>`
  return `<div class="qr-card"><div class="qr-label">${label}</div>${body}</div>`
}

const DONATE_AMOUNTS = [5, 10, 20, 50]

function donateHint(amount: number): string {
  return amount > 0
    ? `已选 ¥${amount}：扫码后输入 ${amount} 元即可。`
    : '扫码后输入任意金额，多少都行，谢谢支持！'
}

/** 打赏弹窗：先选金额，再扫微信 / 支付宝收款码。个人收款码不锁定金额，选中的数额是扫码后输入的金额。 */
export function openDonateModal(): void {
  const overlay = makeOverlay()
  overlay.classList.add('sheet-overlay--modal')
  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-label="打赏作者">
      <div class="modal-head">
        <h2>打赏作者</h2>
        <button type="button" class="modal-close" aria-label="关闭">✕</button>
      </div>
      <div class="amount-row" role="group" aria-label="打赏金额">
        ${DONATE_AMOUNTS.map(
          (n) =>
            `<button type="button" class="amount-btn${n === 10 ? ' selected' : ''}" data-amount="${n}">¥${n}</button>`,
        ).join('')}
        <button type="button" class="amount-btn" data-amount="0">随心意</button>
      </div>
      <div class="qr-grid">
        ${qrBlock('微信', DONATE_WECHAT_QR)}
        ${qrBlock('支付宝', DONATE_ALIPAY_QR)}
      </div>
      <p class="modal-note" id="donateHint">${donateHint(10)}</p>
    </div>
  `
  overlay
    .querySelector('.modal-close')
    ?.addEventListener('click', () => overlay.remove())
  overlay.querySelectorAll<HTMLButtonElement>('.amount-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      overlay
        .querySelectorAll('.amount-btn')
        .forEach((b) => b.classList.remove('selected'))
      btn.classList.add('selected')
      const hint = overlay.querySelector('#donateHint')
      if (hint) hint.textContent = donateHint(Number(btn.dataset.amount ?? 0))
    })
  })
}

/** 联系作者弹窗：GitHub 链接 + 微信号（待提供时显示占位）。 */
export function openContactModal(): void {
  const overlay = makeOverlay()
  overlay.classList.add('sheet-overlay--modal')
  const wechatRow = AUTHOR_WECHAT_ID
    ? `<div class="kv-row"><span>微信</span><strong>${AUTHOR_WECHAT_ID}</strong></div>`
    : `<div class="kv-row"><span>微信</span><span class="muted">待作者提供</span></div>`
  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-label="联系作者">
      <div class="modal-head">
        <h2>联系作者</h2>
        <button type="button" class="modal-close" aria-label="关闭">✕</button>
      </div>
      <div class="kv-list">
        <div class="kv-row"><span>GitHub</span><a href="${AUTHOR_GITHUB}" target="_blank" rel="noopener noreferrer">github.com/wjy930</a></div>
        ${wechatRow}
      </div>
      <p class="modal-note">反馈问题、提建议或提供收款码，都可以通过 GitHub 联系作者。</p>
    </div>
  `
  overlay
    .querySelector('.modal-close')
    ?.addEventListener('click', () => overlay.remove())
}

/** 关于页（#/about）：版本、作者、数据来源、声明。 */
export function mountAbout(el: HTMLElement): void {
  el.innerHTML = `
    <section class="card">
      <h2>关于本应用</h2>
      <p>宝冠军绘卷 · 独立版 v${APP_VERSION}</p>
    </section>
    <section class="card">
      <h2>作者</h2>
      <div class="kv-list">
        <div class="kv-row"><span>GitHub</span><a href="${AUTHOR_GITHUB}" target="_blank" rel="noopener noreferrer">github.com/wjy930</a></div>
        <div class="kv-row"><span>微信</span><span class="muted">${AUTHOR_WECHAT_ID || '待作者提供'}</span></div>
      </div>
      <div class="btn-row">
        <button type="button" id="aboutDonate" class="secondary">打赏作者</button>
        <button type="button" id="aboutContact" class="secondary">联系作者</button>
      </div>
    </section>
    <section class="card">
      <h2>数据来源</h2>
      <p>队伍配置：MetaPulse / poch.ms / pokemonchamp.club；使用率：Pokémon HOME 官方排位数据（championsbattledata.com）；图鉴：PokeAPI；属性图标：OP.GG。</p>
    </section>
    <section class="card">
      <h2>声明</h2>
      <p>非官方粉丝工具，与 Nintendo / Creatures Inc. / GAME FREAK inc. 无关。Pokémon © Nintendo / Creatures Inc. / GAME FREAK inc.</p>
    </section>
  `
  el.querySelector('#aboutDonate')?.addEventListener('click', openDonateModal)
  el.querySelector('#aboutContact')?.addEventListener('click', openContactModal)
}
