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

export function makeOverlay(): HTMLElement {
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
      <button type="button" class="sheet-item" data-action="tutorial">使用教程</button>
      <button type="button" class="sheet-item" data-action="about">关于本应用</button>
    </div>
  `
  overlay.querySelectorAll<HTMLButtonElement>('.sheet-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      overlay.remove()
      const action = btn.dataset.action
      if (action === 'donate') openDonateModal()
      else if (action === 'contact') openContactModal()
      else if (action === 'tutorial') openTutorialModal()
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

const DONATE_AMOUNTS = [1, 2, 3, 4, 5]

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
            `<button type="button" class="amount-btn${n === 1 ? ' selected' : ''}" data-amount="${n}">¥${n}</button>`,
        ).join('')}
        <button type="button" class="amount-btn" data-amount="0">随心意</button>
      </div>
      <div class="qr-grid">
        ${qrBlock('微信', DONATE_WECHAT_QR)}
        ${qrBlock('支付宝', DONATE_ALIPAY_QR)}
      </div>
      <p class="modal-note" id="donateHint">${donateHint(1)}</p>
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

/** 使用教程弹窗：安装 + 五个页签 + 上传，一节一小段。 */
export function openTutorialModal(): void {
  const overlay = makeOverlay()
  overlay.classList.add('sheet-overlay--modal')
  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-label="使用教程">
      <div class="modal-head">
        <h2>使用教程</h2>
        <button type="button" class="modal-close" aria-label="关闭">✕</button>
      </div>
      <div class="tut-sec">
        <h3>安装</h3>
        <p>安卓：扫下载二维码里的 APK 安装即可。iOS：Safari 打开本站 → 分享 → 添加到主屏幕，就能像 App 一样用。</p>
      </div>
      <div class="tut-sec">
        <h3>队伍配置</h3>
        <p>看高手队伍的完整六只配置：道具、特性、性格、能力点、招式、胜率、租借码。顶部切全部对战 / 双打 / 单打，按来源筛选；搜索框可搜宝可梦、道具、招式。点卡片展开详情，点精灵跳到图鉴，★ 收藏，复制配置或租借码。</p>
      </div>
      <div class="tut-sec">
        <h3>使用率</h3>
        <p>Pokémon HOME 官方排位数据。赛季按钮可在当前赛季与往届赛季间切换，点一只看它的招式、道具、特性、性格使用率，常见能力点分配和常见队友。</p>
      </div>
      <div class="tut-sec">
        <h3>图鉴</h3>
        <p>搜名字支持跳字，比如「布拨」能搜到巴布土拨；也可以按世代浏览。点一只看属性、特性、种族值、可学招式；有超级进化的可切形态，金色开关切闪光。</p>
      </div>
      <div class="tut-sec">
        <h3>计算器</h3>
        <p>伤害、能力值、速度线、数据对比、打击盲点、队伍编辑：选好攻防双方的宝可梦、招式、天气等，算伤害和几发击倒；队伍编辑可导出 Showdown 配置。</p>
      </div>
      <div class="tut-sec">
        <h3>常用资料</h3>
        <p>属性相克表、性格修正、能力等级、招式优先度、异常状态、天气、场地、宝冠军规则速记。</p>
      </div>
      <div class="tut-sec">
        <h3>玩家上传</h3>
        <p>队伍页点上传：粘贴 Showdown 配置，或逐只填写，发布后所有人都能看到。</p>
      </div>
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
