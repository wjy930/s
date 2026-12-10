/**
 * “更多”入口：打赏作者 / 留言板 / 使用教程 / 更新公告 / 关于本应用。
 * 收款码图片与微信号、抖音号等用户提供后再填进 src/config.ts 的配置位；
 * 未提供时显示“待提供”，绝不用假二维码占位。
 */
import {
  APP_VERSION,
  APK_DOWNLOAD_URL,
  AUTHOR_DOUYIN_ID,
  AUTHOR_GITHUB,
  AUTHOR_WECHAT_ID,
  DONATE_WECHAT_QR,
  REPO_URL,
} from './config'
import {
  CHANGELOG,
  currentChangelogEntry,
  hasSeenChangelog,
  markChangelogSeen,
  type ChangelogEntry,
} from './lib/changelog'
import { navigateTo } from './lib/router'
import { isAuthorUnlocked, getAuthorPassphrase, lockAuthor, verifyAuthorPassword } from './lib/author'
import {
  AUTHOR_MESSAGE_MAX,
  AUTHOR_MESSAGE_PLACEHOLDER,
  getAuthorMessage,
  getMutedAuthorMessageHash,
  hashAuthorMessage,
  muteAuthorMessage,
  refreshAuthorMessageCache,
  saveAuthorMessage,
} from './lib/author-message'
import { getThemePreference, setThemePreference, type ThemePreference } from './lib/theme'
import {
  distributionCounts,
  distributionStatus,
  distributionStatusLabel,
  formatDistRange,
  groupedDistributions,
} from './lib/distributions'

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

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

/** 顶栏“更多”菜单：外观 / 打赏 / 留言板 / 使用教程 / 更新公告 / 关于本应用。 */
export function openMoreSheet(): void {
  document.querySelector('.sheet-overlay')?.remove()
  const overlay = makeOverlay()
  const pref = getThemePreference()
  const themeBtn = (value: ThemePreference, label: string): string =>
    `<button type="button" data-theme-pref="${value}" class="${pref === value ? 'active' : ''}">${label}</button>`
  overlay.innerHTML = `
    <div class="sheet" role="menu" aria-label="更多">
      <div class="sheet-theme-row">
        <span>外观</span>
        <div class="sheet-theme-seg" role="group" aria-label="外观">
          ${themeBtn('system', '跟随系统')}${themeBtn('light', '浅色')}${themeBtn('dark', '深色')}
        </div>
      </div>
      <button type="button" class="sheet-item" data-action="download">下载 App</button>
      <button type="button" class="sheet-item" data-action="donate">打赏作者</button>
      <button type="button" class="sheet-item" data-action="feedback">留言板</button>
      <button type="button" class="sheet-item" data-action="distributions">官方配信</button>
      <button type="button" class="sheet-item" data-action="tutorial">使用教程</button>
      <button type="button" class="sheet-item" data-action="changelog">更新公告</button>
      <button type="button" class="sheet-item" data-action="author">${isAuthorUnlocked() ? '作者身份 · 已验证' : '作者验证'}</button>
      <button type="button" class="sheet-item" data-action="about">关于本应用</button>
    </div>
  `
  // 外观切换只换主题、不关菜单（当场看整页变色）；选择会记住。
  overlay.querySelectorAll<HTMLButtonElement>('[data-theme-pref]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const value = btn.dataset.themePref as ThemePreference
      setThemePreference(value)
      overlay
        .querySelectorAll<HTMLButtonElement>('[data-theme-pref]')
        .forEach((b) => b.classList.toggle('active', b === btn))
    })
  })
  overlay.querySelectorAll<HTMLButtonElement>('.sheet-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      overlay.remove()
      const action = btn.dataset.action
      if (action === 'download') navigateTo('#/about')
      else if (action === 'donate') openDonateModal()
      else if (action === 'feedback') navigateTo('#/feedback')
      else if (action === 'distributions') navigateTo('#/distributions')
      else if (action === 'tutorial') openTutorialModal()
      else if (action === 'changelog') openChangelogModal()
      else if (action === 'author') openAuthorVerifyModal()
      else if (action === 'about') navigateTo('#/about')
    })
  })
}

/** 更新公告弹窗：默认展示全部历史（新版在前）；只传一条时只展示该版。 */
export function openChangelogModal(entries: ChangelogEntry[] = CHANGELOG): void {
  const overlay = makeOverlay()
  overlay.classList.add('sheet-overlay--modal')
  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-label="更新公告">
      <div class="modal-head">
        <h2>更新公告</h2>
        <button type="button" class="modal-close" aria-label="关闭">✕</button>
      </div>
      ${entries
        .map(
          (e) => `
        <div class="changelog-entry">
          <h3>v${esc(e.version)}</h3>
          ${
            e.notes.length
              ? `<ul>${e.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`
              : ''
          }
        </div>`,
        )
        .join('')}
      <div class="btn-row"><button type="button" class="changelog-ok">知道了</button></div>
    </div>`
  const close = (): void => {
    markChangelogSeen(APP_VERSION)
    overlay.remove()
  }
  overlay.querySelector('.modal-close')?.addEventListener('click', close)
  overlay.querySelector('.changelog-ok')?.addEventListener('click', close)
}

/** 启动时调用一次：当前版本有公告且未看过时弹一次（同一版本只弹一次）。 */
export function maybeShowChangelogModal(): void {
  const entry = currentChangelogEntry()
  if (!entry || entry.notes.length === 0) return
  if (hasSeenChangelog(entry.version)) return
  if (document.querySelector('.sheet-overlay')) return // 已有浮层时不叠加
  openChangelogModal([entry])
}

/** “作者的话”弹窗（v1.2.5）：文案全文 + “不再提醒”勾选 + “知道了”按钮。
 * 勾选后关闭：当前这条文案以后不再弹；不勾选：下次打开还弹。
 * 两种关闭（✕ / 知道了）都按勾选状态处理。 */
export function openAuthorMessageModal(text: string, hash: string): void {
  const overlay = makeOverlay()
  overlay.classList.add('sheet-overlay--modal')
  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-label="作者的话">
      <div class="modal-head">
        <h2>作者的话</h2>
        <button type="button" class="modal-close" aria-label="关闭">✕</button>
      </div>
      <p class="author-message-modal-text">${esc(text)}</p>
      <label class="author-message-mute"><input type="checkbox" class="author-message-mute-check" /> 不再提醒</label>
      <div class="btn-row"><button type="button" class="author-message-ok">知道了</button></div>
    </div>`
  const close = (): void => {
    if (overlay.querySelector<HTMLInputElement>('.author-message-mute-check')?.checked) {
      muteAuthorMessage(hash)
    }
    overlay.remove()
  }
  overlay.querySelector('.modal-close')?.addEventListener('click', close)
  overlay.querySelector('.author-message-ok')?.addEventListener('click', close)
}

/**
 * 启动时调用一次（v1.2.5）：云端有文案就每次打开都弹一次，直到用户勾了
 * “不再提醒”；作者改了文案（哈希变了）会再弹一次。已有浮层时（更新公告
 * 正在弹）这次跳过，下次启动再弹；拉取失败/离线时静默跳过；作者本机不弹
 * 自己的文案。
 */
export async function maybeShowAuthorMessageModal(): Promise<void> {
  if (isAuthorUnlocked()) return
  if (document.querySelector('.sheet-overlay')) return
  let text: string | null
  try {
    text = await getAuthorMessage()
  } catch {
    return
  }
  if (!text) return
  const hash = hashAuthorMessage(text)
  if (getMutedAuthorMessageHash() === hash) return
  if (document.querySelector('.sheet-overlay')) return // 拉取期间冒出的浮层同样顺延
  openAuthorMessageModal(text, hash)
}

/** 打赏弹窗：只留微信赞赏码一张，扫码后在微信内选金额付款（个人收款码锁不了金额）。 */
export function openDonateModal(): void {
  const overlay = makeOverlay()
  overlay.classList.add('sheet-overlay--modal')
  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-label="打赏作者">
      <div class="modal-head">
        <h2>打赏作者</h2>
        <button type="button" class="modal-close" aria-label="关闭">✕</button>
      </div>
      ${
        DONATE_WECHAT_QR
          ? `<div class="donate-qr"><img src="${DONATE_WECHAT_QR}" alt="微信赞赏码" /></div>`
          : `<div class="qr-empty">收款码待作者提供</div>`
      }
      <p class="modal-note">扫码后在微信内选金额付款</p>
    </div>
  `
  overlay
    .querySelector('.modal-close')
    ?.addEventListener('click', () => overlay.remove())
}

/**
 * 作者验证弹窗：输一次口令即解锁本机作者身份，之后发的留言带“作者”标识。
 * forcePrompt（v1.1.5）：管理操作（编辑/删除）需要口令明文调云函数时用；
 * 即使本机已解锁也重新弹口令框（内存里没口令时才需要，验证成功后
 * verifyAuthorPassword 会把口令记进内存，本会话内不再弹）。
 */
export function openAuthorVerifyModal(onSuccess?: () => void, forcePrompt = false): void {
  const overlay = makeOverlay()
  overlay.classList.add('sheet-overlay--modal')
  if (isAuthorUnlocked() && !forcePrompt) {
    overlay.innerHTML = `
    <div class="modal" role="dialog" aria-label="作者身份">
      <div class="modal-head">
        <h2>作者身份</h2>
        <button type="button" class="modal-close" aria-label="关闭">✕</button>
      </div>
      <p class="modal-note">本机已验证作者身份，发留言会自动带“作者”标识。</p>
      <div class="btn-row">
        <button type="button" class="secondary author-lock-btn">退出作者身份</button>
        <button type="button" class="author-ok-btn">知道了</button>
      </div>
    </div>`
    overlay.querySelector('.modal-close')?.addEventListener('click', () => overlay.remove())
    overlay.querySelector('.author-ok-btn')?.addEventListener('click', () => overlay.remove())
    overlay.querySelector('.author-lock-btn')?.addEventListener('click', () => {
      lockAuthor()
      overlay.remove()
      onSuccess?.()
    })
    return
  }
  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-label="作者验证">
      <div class="modal-head">
        <h2>作者验证</h2>
        <button type="button" class="modal-close" aria-label="关闭">✕</button>
      </div>
      <p class="modal-note">${forcePrompt ? '管理操作需要再次确认作者口令（只验证一次，本会话内不再问）。' : '输入作者口令，验证后本机发的留言会带“作者”标识。'}</p>
      <div class="feedback-field">
        <label for="authorPw">口令</label>
        <input id="authorPw" type="password" autocomplete="current-password" />
      </div>
      <p class="feedback-error author-verify-error" role="alert"></p>
      <div class="btn-row"><button type="button" class="author-verify-btn">验证</button></div>
    </div>`
  const close = (): void => overlay.remove()
  overlay.querySelector('.modal-close')?.addEventListener('click', close)
  const input = overlay.querySelector('#authorPw') as HTMLInputElement
  const errorEl = overlay.querySelector('.author-verify-error') as HTMLElement
  const btn = overlay.querySelector('.author-verify-btn') as HTMLButtonElement
  const submit = async (): Promise<void> => {
    const pw = input.value
    if (!pw) {
      errorEl.textContent = '请输入口令'
      return
    }
    btn.disabled = true
    btn.textContent = '验证中…'
    try {
      const ok = await verifyAuthorPassword(pw)
      if (!ok) {
        errorEl.textContent = '口令不正确'
        btn.disabled = false
        btn.textContent = '验证'
        return
      }
      overlay.remove()
      onSuccess?.()
    } finally {
      btn.disabled = false
      btn.textContent = '验证'
    }
  }
  btn.addEventListener('click', () => void submit())
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      void submit()
    }
  })
  input.focus()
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

/** 关于页（#/about）：版本、作者、数据来源、声明。下载 App 卡片放最上面。 */
export function mountAbout(el: HTMLElement): void {
  el.innerHTML = `
    <section class="card" id="downloadApp">
      <h2>下载 App</h2>
      <div class="btn-row">
        <a class="btn download-apk-btn" href="${APK_DOWNLOAD_URL}" download>下载安卓 APK</a>
      </div>
      <p class="download-ios-note">iOS：用 Safari 打开本站，点分享 → 添加到主屏幕，即可像 App 一样使用。</p>
    </section>
    <section class="card">
      <h2>关于本应用</h2>
      <p>宝冠军绘卷 · 独立版 v${APP_VERSION}</p>
    </section>
    <section class="card">
      <h2>作者</h2>
      <div class="kv-list">
        <div class="kv-row"><span>GitHub</span><a href="${AUTHOR_GITHUB}" target="_blank" rel="noopener noreferrer">github.com/wjy930</a></div>
        <div class="kv-row"><span>仓库</span><a href="${REPO_URL}" target="_blank" rel="noopener noreferrer">去 GitHub 点个 Star</a></div>
        <div class="kv-row"><span>微信</span><span class="muted">${AUTHOR_WECHAT_ID || '待作者提供'}</span></div>
        <div class="kv-row"><span>抖音</span><span class="muted">${AUTHOR_DOUYIN_ID || '待作者提供'}</span></div>
      </div>
      <div class="btn-row">
        <button type="button" id="aboutDonate" class="secondary">打赏作者</button>
        <button type="button" id="aboutFeedback" class="secondary">留言板</button>
      </div>
    </section>
    <section class="card" id="aboutAuthorMessage">
      <div class="author-message-head">
        <h2>作者的话</h2>
        ${isAuthorUnlocked() ? '<button type="button" class="secondary author-message-edit-btn">编辑</button>' : ''}
      </div>
      <p class="author-message-text author-message-empty">加载中……</p>
    </section>
    <section class="card">
      <h2>数据来源</h2>
      <p>队伍配置：MetaPulse / poch.ms / pokemonchamp.club；使用率：Pokémon HOME 官方排位数据（championsbattledata.com）；图鉴：PokeAPI；属性图标：本地内置。</p>
    </section>
    <section class="card">
      <h2>声明</h2>
      <p>非官方粉丝工具，与 Nintendo / Creatures Inc. / GAME FREAK inc. 无关。Pokémon © Nintendo / Creatures Inc. / GAME FREAK inc.</p>
    </section>
  `
  el.querySelector('#aboutDonate')?.addEventListener('click', openDonateModal)
  el.querySelector('#aboutFeedback')?.addEventListener('click', () => navigateTo('#/feedback'))
  renderAuthorMessageSection(el)
}

/**
 * 官方配信页（#/distributions，v1.2.3；排序 v1.2.4）：各游戏官方配信整理。
 * 按游戏分组，每组内先按状态分（进行中在前、已结束在后），再在同状态内按
 * 开始日期倒序（最新的在前，开始日期未知的排最后）。
 * 状态按当日日期实时算：已结束的整行灰字 +「已结束」，其余正常黑色。
 * 数据是内置静态文件，不走服务器；日期均已核实。
 */
export function mountDistributions(el: HTMLElement): void {
  const groups = groupedDistributions()
  const counts = distributionCounts()
  el.innerHTML = `
    <section class="card">
      <h2>官方配信</h2>
      <p>${counts.active} 个进行中 · ${counts.expired} 个已结束</p>
    </section>
    ${groups
      .map((g) => {
        const active = g.items.filter((d) => distributionStatus(d) !== 'expired').length
        const expired = g.items.length - active
        return `
        <section class="card dist-group">
          <h2>${esc(g.game.name)} <span class="dist-group-count">${active} 进行中 · ${expired} 已结束</span></h2>
          ${g.items
            .map((d) => {
              const status = distributionStatus(d)
              const isExpired = status === 'expired'
              return `
              <div class="dist-row${isExpired ? ' dist-expired' : ''}">
                <div class="dist-row-head">
                  <span class="dist-name">${esc(d.name)}</span>
                  <span class="dist-status">${distributionStatusLabel(status)}</span>
                </div>
                <div class="dist-meta">${esc(d.method)}${d.code ? `：<code>${esc(d.code)}</code>` : ''} · <span class="dist-dates">${esc(formatDistRange(d))}</span></div>
                ${d.note ? `<div class="dist-note">${esc(d.note)}</div>` : ''}
              </div>`
            })
            .join('')}
        </section>`
      })
      .join('')}
  `
}

/**
 * “作者的话”一栏（v1.1.5）：读云开发 author_message/author-words，公开可读；
 * 未写过 / 读不到时显示占位文案。作者解锁后出“编辑”按钮，点开是多行文本框 +
 * 保存，保存走 setAuthorMessage 云函数（服务端验口令）。
 * window 上只绑一个 author:changed 监听，回调指向最近一次挂载的刷新函数
 * （与留言板同款做法；挂载不存在时调用旧闭包只会操作已脱离的 DOM）。
 */
let currentRefreshAuthorMessage: (() => void) | null = null
let authorMessageChangedBound = false

function bindAuthorMessageChanged(): void {
  if (authorMessageChangedBound) return
  authorMessageChangedBound = true
  window.addEventListener('author:changed', () => {
    currentRefreshAuthorMessage?.()
  })
}

/** 管理操作拿口令：内存里有刚验证过的口令直接用，没有就再弹一次口令框。 */
function runAuthorMessageWithPassword(fn: (pw: string) => Promise<void>): void {
  const cached = getAuthorPassphrase()
  if (cached) {
    void fn(cached)
    return
  }
  openAuthorVerifyModal(() => {
    const pw = getAuthorPassphrase()
    if (pw) void fn(pw)
  }, true)
}

function renderAuthorMessageSection(root: HTMLElement): void {
  const section = root.querySelector<HTMLElement>('#aboutAuthorMessage')
  if (!section) return
  bindAuthorMessageChanged()

  /** 当前文案（null = 未写过 / 读不到）；编辑态与草稿只活在本次挂载。 */
  let message: string | null = null
  let loaded = false
  let editing = false
  let draft = ''
  let saving = false

  const refresh = (): void => {
    // 作者身份变化时重画编辑按钮（本机验证/退出后，关于页不重挂载也跟上）。
    render()
  }
  currentRefreshAuthorMessage = refresh

  const render = (): void => {
    const head = section.querySelector('.author-message-head') as HTMLElement | null
    if (head) {
      head.innerHTML = `<h2>作者的话</h2>${
        isAuthorUnlocked()
          ? '<button type="button" class="secondary author-message-edit-btn">编辑</button>'
          : ''
      }`
      head
        .querySelector('.author-message-edit-btn')
        ?.addEventListener('click', () => {
          editing = true
          draft = message ?? ''
          render()
          section.querySelector<HTMLTextAreaElement>('.author-message-input')?.focus()
        })
    }
    const body = section.querySelector<HTMLElement>('.author-message-body')
    if (!body) return
    if (!loaded) {
      body.innerHTML = '<p class="author-message-text author-message-empty">加载中……</p>'
      return
    }
    if (editing) {
      body.innerHTML = `
        <textarea class="author-message-input" rows="4" maxlength="${AUTHOR_MESSAGE_MAX}" placeholder="写点什么…">${esc(draft)}</textarea>
        <div class="author-message-foot">
          <span class="author-message-count">${draft.length}/${AUTHOR_MESSAGE_MAX}</span>
          <span class="author-message-error" role="alert"></span>
          <button type="button" class="secondary author-message-cancel-btn">取消</button>
          <button type="button" class="author-message-save-btn" ${saving ? 'disabled' : ''}>${saving ? '保存中…' : '保存'}</button>
        </div>`
      const input = body.querySelector<HTMLTextAreaElement>('.author-message-input')
      const count = body.querySelector<HTMLElement>('.author-message-count')
      const errorEl = body.querySelector<HTMLElement>('.author-message-error')
      input?.addEventListener('input', () => {
        draft = input.value
        if (count) count.textContent = `${draft.length}/${AUTHOR_MESSAGE_MAX}`
      })
      body.querySelector('.author-message-cancel-btn')?.addEventListener('click', () => {
        editing = false
        render()
      })
      body.querySelector('.author-message-save-btn')?.addEventListener('click', () => {
        if (saving) return
        const text = draft.trim()
        runAuthorMessageWithPassword(async (pw) => {
          saving = true
          render()
          try {
            await saveAuthorMessage(text, pw)
            // 改完立即刷新本地缓存：作者本机不用等一天就看到新内容，
            // 其他用户仍按一天一次的节奏拉。
            refreshAuthorMessageCache(text || null)
            message = text || null
            editing = false
            saving = false
            render()
          } catch (e) {
            saving = false
            render()
            const err = body.querySelector<HTMLElement>('.author-message-error')
            if (err) err.textContent = e instanceof Error ? e.message : '保存失败'
          }
        })
      })
      return
    }
    body.innerHTML =
      message === null
        ? `<p class="author-message-text author-message-empty">${AUTHOR_MESSAGE_PLACEHOLDER}</p>`
        : `<p class="author-message-text">${esc(message)}</p>`
  }

  // 初始结构：标题行 + 正文容器，随后异步读云开发。
  section.innerHTML = `
    <div class="author-message-head"></div>
    <div class="author-message-body"></div>`
  render()
  void getAuthorMessage()
    .then((text) => {
      message = text
      loaded = true
      render()
    })
    .catch(() => {
      loaded = true
      render()
    })
}
