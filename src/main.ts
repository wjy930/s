import './styles.css'
import { Capacitor } from '@capacitor/core'
import { StatusBar } from '@capacitor/status-bar'
import { registerSW } from './pwa'
import { navigateTo } from './lib/router'
import { loadSeedNames } from './lib/names'
import { checkForUpdate } from './lib/update'
import { maybeShowChangelogModal, mountAbout, openMoreSheet } from './more'
import { mountTeams } from './tabs/teams'
import { mountUsage } from './tabs/usage'
import { mountDex } from './tabs/dex'
import { mountCalculator } from './tabs/calculator'
import { mountReference } from './tabs/reference'
import { mountFeedback } from './tabs/feedback'

type TabId = 'teams' | 'usage' | 'dex' | 'calculator' | 'reference'

interface TabDef {
  id: TabId
  hash: string
  label: string
  /** 线条图标（与空间导航一致：人群 / 柱状图 / 书 / 计算器 / 书签）。 */
  icon: string
  mount: (el: HTMLElement) => void
}

const ICON = {
  teams:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.2"/><path d="M3.5 19.5c.5-3.2 2.7-5 5.5-5s5 1.8 5.5 5"/><circle cx="17" cy="9" r="2.5"/><path d="M15.8 14.7c2.4.3 4.1 1.8 4.7 4.3"/></svg>',
  usage:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 20h16"/><path d="M7 20v-6"/><path d="M12 20V6"/><path d="M17 20v-9"/></svg>',
  dex:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 6.5C10.5 4.8 8.5 4 6 4c-1.5 0-2.5.3-3 .5v13c.5-.2 1.5-.5 3-.5 2.5 0 4.5.8 6 2.5 1.5-1.7 3.5-2.5 6-2.5 1.5 0 2.5.3 3 .5v-13c-.5-.2-1.5-.5-3-.5-2.5 0-4.5.8-6 2.5z"/><path d="M12 6.5v13"/></svg>',
  calculator:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="3" width="12" height="18" rx="2"/><path d="M9 7.5h6"/><path d="M9 12h.01"/><path d="M12 12h.01"/><path d="M15 12h.01"/><path d="M9 15.5h.01"/><path d="M12 15.5h.01"/><path d="M15 15.5h.01"/></svg>',
  reference:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3.5h10a1 1 0 0 1 1 1V21l-6-4.2L6 21V4.5a1 1 0 0 1 1-1z"/></svg>',
}

// Tab order is part of the product contract — keep this exact order.
const TABS: TabDef[] = [
  { id: 'teams', hash: '#/teams', label: '队伍配置', icon: ICON.teams, mount: mountTeams },
  { id: 'usage', hash: '#/usage', label: '使用率', icon: ICON.usage, mount: mountUsage },
  { id: 'dex', hash: '#/dex', label: '图鉴', icon: ICON.dex, mount: mountDex },
  { id: 'calculator', hash: '#/calculator', label: '计算器', icon: ICON.calculator, mount: mountCalculator },
  { id: 'reference', hash: '#/reference', label: '常用资料', icon: ICON.reference, mount: mountReference },
]

const DEFAULT_TAB: TabId = 'teams'

const app = document.getElementById('app')
if (!app) throw new Error('#app element missing')

app.innerHTML = `
  <header class="topbar">
    <div class="topbar-inner">
      <nav class="topnav" aria-label="主导航"></nav>
    </div>
  </header>
  <main id="view" class="view"></main>
  <footer class="footer">
    非官方粉丝工具，与 Nintendo / Creatures Inc. / GAME FREAK inc. 无关。
    Pokémon © Nintendo / Creatures Inc. / GAME FREAK inc. 数据仅供学习参考。
  </footer>
`

const view = document.getElementById('view') as HTMLElement
const topnav = app.querySelector('.topnav') as HTMLElement

for (const tab of TABS) {
  const topLink = document.createElement('a')
  topLink.href = tab.hash
  topLink.className = 'topnav-link'
  topLink.innerHTML = `${tab.icon}<span>${tab.label}</span>`
  topLink.dataset.tab = tab.id
  topnav.appendChild(topLink)
}

// “更多”与五个页签放进同一个顶部胶囊导航（与空间一致，全部放顶上）。
const moreBtn = document.createElement('button')
moreBtn.className = 'topnav-link topnav-more'
moreBtn.id = 'moreBtn'
moreBtn.type = 'button'
moreBtn.setAttribute('aria-haspopup', 'true')
moreBtn.innerHTML =
  '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg><span>更多</span>'
moreBtn.addEventListener('click', openMoreSheet)
topnav.appendChild(moreBtn)

function tabFromHash(): TabId {
  const hash = window.location.hash.replace(/^#\/?/, '')
  const found = TABS.find((t) => t.id === hash)
  return found ? found.id : DEFAULT_TAB
}

function render(): void {
  // 切页时关掉可能还开着的浮层（菜单/弹窗挂在 body 下，不属于 #view）。
  document.querySelectorAll('.sheet-overlay').forEach((el) => el.remove())
  const hash = window.location.hash.replace(/^#\/?/, '')
  // 关于页与留言板不是五个主 Tab 之一：单独渲染，不动最近页签。
  if (hash === 'about') {
    document
      .querySelectorAll<HTMLElement>('[data-tab]')
      .forEach((el) => el.classList.remove('active'))
    view.innerHTML = ''
    mountAbout(view)
    window.scrollTo({ top: 0 })
    return
  }
  if (hash === 'feedback') {
    document
      .querySelectorAll<HTMLElement>('[data-tab]')
      .forEach((el) => el.classList.remove('active'))
    view.innerHTML = ''
    mountFeedback(view)
    window.scrollTo({ top: 0 })
    return
  }
  const id = tabFromHash()
  const tab = TABS.find((t) => t.id === id) ?? TABS[0]
  document
    .querySelectorAll<HTMLElement>('[data-tab]')
    .forEach((el) => el.classList.toggle('active', el.dataset.tab === tab.id))
  view.innerHTML = ''
  tab.mount(view)
  window.scrollTo({ top: 0 })
}

// 安卓原生壳：状态栏不盖住 WebView（v1.0.13 辅助手段，主力是 CSS 安全区）。
// overlay:false 让 WebView 从状态栏下方开始排布，背景色与页面底色一致；
// 此时 WebView 不再伸进状态栏，CSS 的 env(safe-area-inset-top) 为 0，
// 不会双倍留白。PWA / 浏览器里 isNativePlatform() 为 false，直接跳过。
async function setupAndroidStatusBar(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await StatusBar.setOverlaysWebView({ overlay: false })
    await StatusBar.setBackgroundColor({ color: '#F5F6F8' })
  } catch {
    // 插件不可用时 CSS env(safe-area-inset-top) 兜底
  }
}
void setupAndroidStatusBar()

// 启动时预热种子中文名：所有带宝可梦名字联想的输入框（计算器 / 队伍编辑 /
// 上传 / 图鉴）都依赖这张中文名映射。只在图鉴 / 使用率页签里预热时，
// 新用户直接打开计算器搜中文名会搜不到——启动时统一预热一次（本地静态
// 资源、幂等，失败时各页签的懒加载兜底）。
void loadSeedNames()

// 更新提醒：只在安卓原生壳里查，PWA 里 checkForUpdate 自己会跳过。
void checkForUpdate()

// 更新公告：当前版本首次打开弹一次（同一版本只弹一次，PWA 与安卓壳都弹）。
// 延后到首次渲染完成后再弹：render() 开头会清掉所有浮层，同步调用会被立即关掉。
setTimeout(() => maybeShowChangelogModal(), 500)

window.addEventListener('hashchange', render)

// 切到后台再回来：重置到初始状态（v1.1.2）。
// APK 的 WebView 切后台不销毁页面，不处理的话回来还停在旧页面。
let wasHidden = false
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    wasHidden = true
    return
  }
  if (!wasHidden) return
  wasHidden = false
  navigateTo('#/teams')
})

// 首次打开永远从队伍页进：上次的页签 / 路由不恢复（v1.1.2）。
if (window.location.hash !== '#/teams') {
  window.location.hash = '#/teams'
} else {
  render()
}

registerSW()
