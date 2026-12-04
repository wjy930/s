import './styles.css'
import { registerSW } from './pwa'
import { getLastTab, setLastTab } from './lib/store'
import { mountAbout, openMoreSheet } from './more'
import { mountTeams } from './tabs/teams'
import { mountUsage } from './tabs/usage'
import { mountDex } from './tabs/dex'
import { mountCalculator } from './tabs/calculator'
import { mountReference } from './tabs/reference'

type TabId = 'teams' | 'usage' | 'dex' | 'calculator' | 'reference'

interface TabDef {
  id: TabId
  hash: string
  label: string
  mount: (el: HTMLElement) => void
}

// Tab order is part of the product contract — keep this exact order.
const TABS: TabDef[] = [
  { id: 'teams', hash: '#/teams', label: '队伍配置', mount: mountTeams },
  { id: 'usage', hash: '#/usage', label: '使用率', mount: mountUsage },
  { id: 'dex', hash: '#/dex', label: '图鉴', mount: mountDex },
  { id: 'calculator', hash: '#/calculator', label: '计算器', mount: mountCalculator },
  { id: 'reference', hash: '#/reference', label: '常用资料', mount: mountReference },
]

const DEFAULT_TAB: TabId = 'teams'

const app = document.getElementById('app')
if (!app) throw new Error('#app element missing')

app.innerHTML = `
  <header class="topbar">
    <div class="topbar-inner">
      <h1 class="brand">宝冠军<span>绘卷</span></h1>
      <nav class="topnav" aria-label="主导航"></nav>
      <button class="more-btn" id="moreBtn" type="button" aria-haspopup="true">更多</button>
    </div>
  </header>
  <main id="view" class="view"></main>
  <nav class="tabbar" aria-label="主导航"></nav>
  <footer class="footer">
    非官方粉丝工具，与 Nintendo / Creatures Inc. / GAME FREAK inc. 无关。
    Pokémon © Nintendo / Creatures Inc. / GAME FREAK inc. 数据仅供学习参考。
  </footer>
`

const view = document.getElementById('view') as HTMLElement
const topnav = app.querySelector('.topnav') as HTMLElement
const tabbar = app.querySelector('.tabbar') as HTMLElement
const moreBtn = document.getElementById('moreBtn') as HTMLButtonElement
moreBtn.addEventListener('click', openMoreSheet)

for (const tab of TABS) {
  const topLink = document.createElement('a')
  topLink.href = tab.hash
  topLink.textContent = tab.label
  topLink.dataset.tab = tab.id
  topnav.appendChild(topLink)

  const bottomLink = document.createElement('a')
  bottomLink.href = tab.hash
  bottomLink.textContent = tab.label
  bottomLink.dataset.tab = tab.id
  tabbar.appendChild(bottomLink)
}

function tabFromHash(): TabId {
  const hash = window.location.hash.replace(/^#\/?/, '')
  const found = TABS.find((t) => t.id === hash)
  return found ? found.id : getLastTab() ?? DEFAULT_TAB
}

function render(): void {
  const hash = window.location.hash.replace(/^#\/?/, '')
  // 关于页不是五个主 Tab 之一：单独渲染，不动最近页签。
  if (hash === 'about') {
    document
      .querySelectorAll<HTMLElement>('[data-tab]')
      .forEach((el) => el.classList.remove('active'))
    view.innerHTML = ''
    mountAbout(view)
    window.scrollTo({ top: 0 })
    return
  }
  const id = tabFromHash()
  const tab = TABS.find((t) => t.id === id) ?? TABS[0]
  setLastTab(tab.id)
  document
    .querySelectorAll<HTMLElement>('[data-tab]')
    .forEach((el) => el.classList.toggle('active', el.dataset.tab === tab.id))
  view.innerHTML = ''
  tab.mount(view)
  window.scrollTo({ top: 0 })
}

window.addEventListener('hashchange', render)

// First load: if there is no hash, restore the last tab (or the default).
if (!window.location.hash) {
  const last = getLastTab()
  window.location.hash = `#/${last ?? DEFAULT_TAB}`
} else {
  render()
}

registerSW()
