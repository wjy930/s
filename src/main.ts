import './styles.css'
import { Capacitor } from '@capacitor/core'
import { StatusBar } from '@capacitor/status-bar'
import { registerSW } from './pwa'
import { checkRemoteData } from './lib/remote-data'
import { clearTeamsReturn, clearUsageReturn } from './lib/nav-handoff'
import { navigateTo } from './lib/router'
import { loadSeedNames } from './lib/names'
import { installPrefetchPauseListeners } from './lib/prefetch-pause'
import { attachHorizontalSwipe } from './lib/swipe'
import { initTheme } from './lib/theme'
import { checkForUpdate } from './lib/update'
import { maybeShowChangelogModal, maybeShowAuthorMessageModal, mountAbout, mountDistributions, openMoreSheet } from './more'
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
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.2"/><path d="M3.5 19.5c.5-3.2 2.7-5 5.5-5s5 1.8 5.5 5"/><circle cx="17" cy="9" r="2.5"/><path d="M15.8 14.7c2.4.3 4.1 1.8 4.7 4.3"/></svg>',
  usage:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" aria-hidden="true"><path d="M4 20h16"/><path d="M7 20v-6"/><path d="M12 20V6"/><path d="M17 20v-9"/></svg>',
  dex:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 6.5C10.5 4.8 8.5 4 6 4c-1.5 0-2.5.3-3 .5v13c.5-.2 1.5-.5 3-.5 2.5 0 4.5.8 6 2.5 1.5-1.7 3.5-2.5 6-2.5 1.5 0 2.5.3 3 .5v-13c-.5-.2-1.5-.5-3-.5-2.5 0-4.5.8-6 2.5z"/><path d="M12 6.5v13"/></svg>',
  calculator:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="3" width="12" height="18" rx="2"/><path d="M9 7.5h6"/><path d="M9 12h.01"/><path d="M12 12h.01"/><path d="M15 12h.01"/><path d="M9 15.5h.01"/><path d="M12 15.5h.01"/><path d="M15 15.5h.01"/></svg>',
  reference:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3.5h10a1 1 0 0 1 1 1V21l-6-4.2L6 21V4.5a1 1 0 0 1 1-1z"/></svg>',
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

// 深色模式（v1.1.4）：index.html 里的预涂脚本已在首屏绘制前落过一次主题，
// 这里再按保存的选择（或系统）落一次，并挂上系统切换监听与状态栏同步。
void initTheme()

// v1.3.4：后台图片预取暂停信号——用户打字/滚动/点按时停下预取，停下 1.5s 后续跑。
installPrefetchPauseListeners()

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
  // 点导航走 navigateTo（pushState），不要走 <a> 默认跳转：默认跳转是
  // location.hash 赋值，Chrome / Safari 会为它触发 popstate（回声），
  // 下面的 popstate 处理会误认成返回手势、把刚打开的页弹回首页。
  // 修饰键/非左键点击放行默认行为（新标签页打开等）。
  topLink.addEventListener('click', (e) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    // 从图鉴详情里点顶栏去别的页签：丢弃待用的回跳（v1.3.3），之后再进
    // 队伍/使用率页不应再滚回旧位置；去的正是队伍/使用率时保留。
    if (tab.hash !== '#/teams') clearTeamsReturn()
    if (tab.hash !== '#/usage') clearUsageReturn()
    navigateTo(tab.hash)
  })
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

// 顶部页签左右滑动切换（v1.3.5 反馈修复新增）：在内容区横滑切页签，
// 顺序与顶栏一致（队伍配置 / 使用率 / 图鉴 / 计算器 / 常用资料 / 更多），
// 到头停住。更多不是页面：从常用资料左滑打开更多菜单。
// 图鉴详情打开时不切页签（详情自己处理左右滑）；关于/留言板等子页不参与。
const TAB_SWIPE_ORDER: Array<TabId | 'more'> = ['teams', 'usage', 'dex', 'calculator', 'reference', 'more']
attachHorizontalSwipe(view, {
  shouldTrack: (e) => {
    // 图鉴详情打开时，手势归详情（切上一只/下一只），不切页签。
    const t = e.target as HTMLElement | null
    return !t?.closest?.('.dex-detail-art')
  },
  onSwipeLeft: () => {
    const cur = window.location.hash.replace(/^#\/?/, '')
    const idx = TAB_SWIPE_ORDER.indexOf(cur as TabId | 'more')
    if (idx < 0 || idx >= TAB_SWIPE_ORDER.length - 1) return false
    const next = TAB_SWIPE_ORDER[idx + 1]
    if (next === 'more') {
      openMoreSheet()
      return true
    }
    const tab = TABS.find((t) => t.id === next)
    if (!tab) return false
    if (tab.hash !== '#/teams') clearTeamsReturn()
    if (tab.hash !== '#/usage') clearUsageReturn()
    navigateTo(tab.hash)
    return true
  },
  onSwipeRight: () => {
    const cur = window.location.hash.replace(/^#\/?/, '')
    const idx = TAB_SWIPE_ORDER.indexOf(cur as TabId | 'more')
    if (idx <= 0) return false
    const prev = TAB_SWIPE_ORDER[idx - 1]
    if (prev === 'more') return false
    const tab = TABS.find((t) => t.id === prev)
    if (!tab) return false
    if (tab.hash !== '#/teams') clearTeamsReturn()
    if (tab.hash !== '#/usage') clearUsageReturn()
    navigateTo(tab.hash)
    return true
  },
})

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
  // 从图鉴详情里去这些页也是离开详情：丢弃待用的回跳（v1.3.3）。
  if (hash === 'about' || hash === 'feedback' || hash === 'distributions') {
    clearTeamsReturn()
    clearUsageReturn()
  }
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
  if (hash === 'distributions') {
    document
      .querySelectorAll<HTMLElement>('[data-tab]')
      .forEach((el) => el.classList.remove('active'))
    view.innerHTML = ''
    mountDistributions(view)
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

// 队伍数据运行时拉取（v1.1.10）：启动时在后台问一次服务器有没有新队伍
// 数据，有就缓存下来，下次打开（或切回队伍页）即生效；拉不到（离线/
// 失败）就用包里带的种子兜底，绝不阻塞首屏、绝不报错。见 remote-data.ts。
void checkRemoteData()

// 更新公告：当前版本首次打开弹一次（同一版本只弹一次，PWA 与安卓壳都弹）。
// 延后到首次渲染完成后再弹：render() 开头会清掉所有浮层，同步调用会被立即关掉。
setTimeout(() => maybeShowChangelogModal(), 500)

// “作者的话”每次打开都弹（v1.2.5）：云端有文案就弹，勾了“不再提醒”才停，
// 文案改了再弹一次。更新公告正在弹时这次顺延到下次启动（弹窗里自己会判断）。
setTimeout(() => void maybeShowAuthorMessageModal(), 500)

window.addEventListener('hashchange', render)

// iOS 左滑返回手势：从任意页直接回首页（队伍配置），不要只退一层。
// 程序内跳转全部走 navigateTo（history.pushState，不触发 popstate），
// 所以这里收到的 popstate 只来自真实前进/后退手势，不用再区分回声。
// 拦的时候用 replaceState 把当前历史条目替换成首页，而不是 push 一个新
// 首页——push 会让用户在首页再左滑时反复弹回、退不出 App。
// 注意：页内“← 返回”按钮走 navigateTo，不经过这里，层级行为不变。
// 安卓壳的系统返回键不在这里处理（Capacitor 另有机制）；真机手势待用户确认。
const APP_HASHES = new Set([
  '#/teams',
  '#/usage',
  '#/dex',
  '#/calculator',
  '#/reference',
  '#/about',
  '#/feedback',
  '#/distributions',
])
window.addEventListener('popstate', () => {
  const hash = window.location.hash
  if (hash !== '#/teams' && APP_HASHES.has(hash)) {
    history.replaceState(null, '', '#/teams')
    window.dispatchEvent(new Event('hashchange'))
  }
})

// 首次打开（冷启动）永远从队伍页进：上次的页签 / 路由不恢复。
// 只在页面加载时重置一次；切到后台再回来停在原地（不重置）。
if (window.location.hash !== '#/teams') {
  navigateTo('#/teams')
} else {
  render()
}

registerSW()
