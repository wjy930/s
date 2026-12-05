/**
 * v1.1.6 核对（开发工具）：390px / 360px 真实浏览器，逐项验证。
 * 用法：RELAY_PORT=18081 DEBUG_PORT=9223 VIEWPORT_W=390 node verify/drive.mjs http://localhost:8001/ verify/out-v116 verify/scenario-v116.mjs
 * （中继须先起：RELAY_PORT=18081 APP_PORT=8001 node verify/relay.mjs dist）
 * 覆盖：胜率榜默认按胜率排 + “当前胜率第一”徽标只贴真冠军（切对局排序时不贴）、
 * 顶栏选中格去阴影、超极巨化改名、闪光按钮纯图标放大、性别徽章 SVG 不裁切。
 */
const WAIT = `(async (sel, ms) => {
  for (let i = 0; i < (ms || 10000) / 100; i++) {
    if (document.querySelector(sel)) return true
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
})`

// 注意：不要用 location.hash 赋值导航——Chrome/Safari 会为它触发 popstate
// 回声，main.ts 的 popstate 处理会误认成返回手势、把页弹回首页。
// 用 navigateTo 同款（pushState + 手动派发 hashchange）。
const GO = `(async (hash, sel, ms) => {
  const link = [...document.querySelectorAll('.topnav-link')].find((a) => a.getAttribute('href') === hash)
  if (link) { link.click() }
  else { history.pushState(null, '', hash); window.dispatchEvent(new Event('hashchange')) }
  return await ${WAIT}(sel, ms)
})`

const DISMISS = `(async () => { document.querySelector('.changelog-ok')?.click(); await new Promise((r) => setTimeout(r, 400)) })()`

export const steps = [
  {
    name: 'teams-winrate-sort',
    url: 'http://localhost:8001/',
    waitMs: 9000,
    eval: `(async () => {
      await ${GO}('#/teams', '.teams-list, .filter-chip', 10000)
      await new Promise((r) => setTimeout(r, 1500))
      await ${DISMISS}
      const wr = [...document.querySelectorAll('.filter-chip')].find((c) => (c.textContent || '').includes('胜率榜'))
      if (!wr) return { error: 'no winrate chip' }
      wr.click()
      await new Promise((r) => setTimeout(r, 1500))
      const readBoard = () => {
        const cards = [...document.querySelectorAll('.team-card')]
        // 注意卡片里是“值在前、标签在后”（66%胜率、142对局），正则要按这个顺序写。
        const winRates = cards.map((card) => {
          const m = (card.textContent || '').match(/(\\d+(?:\\.\\d+)?)%\\s*胜率/)
          return m ? Number(m[1]) : null
        })
        const battles = cards.map((card) => {
          const m = (card.textContent || '').match(/(\\d+)\\s*对局/)
          return m ? Number(m[1]) : null
        })
        const ranks = cards.map((card) => {
          const b = card.querySelector('.rank-block')
          return b ? b.textContent.trim() : null
        })
        const bannerIdx = cards.findIndex((card) => card.querySelector('.team-top1'))
        const banners = [...document.querySelectorAll('.team-top1')].map((b) => b.textContent.trim())
        const activeSort = [...document.querySelectorAll('[data-sort]')].find((b) => b.classList.contains('active'))
        return { cards: cards.length, winRates, battles, ranks, bannerIdx, banners, activeSort: activeSort ? activeSort.textContent.trim() : null }
      }
      const byWinRate = readBoard()
      // 切“对局”排序：500 对局那支应排第一，且不再有“胜率第一”徽标
      const battlesBtn = document.querySelector('[data-sort="battles"]')
      if (!battlesBtn) return { ...byWinRate, error: 'no battles sort btn' }
      battlesBtn.click()
      await new Promise((r) => setTimeout(r, 1200))
      const byBattles = readBoard()
      // 再切回“胜率”排序：徽标应回到 66% 那支身上
      const wrBtn = document.querySelector('[data-sort="winRate"]')
      if (!wrBtn) return { byWinRate, byBattles, error: 'no winRate sort btn' }
      wrBtn.click()
      await new Promise((r) => setTimeout(r, 1200))
      const byWinRateAgain = readBoard()
      return { byWinRate, byBattles, byWinRateAgain }
    })()`,
    shot: 'teams-winrate-sort.png',
  },
  {
    name: 'topnav-noshadow',
    eval: `(async () => {
      await ${DISMISS}
      const nav = document.querySelector('.topnav')
      const active = document.querySelector('.topnav-link.active')
      const navCss = nav ? getComputedStyle(nav) : null
      const activeCss = active ? getComputedStyle(active) : null
      return {
        viewportW: window.innerWidth,
        navBg: navCss ? navCss.backgroundColor : null,
        activeBoxShadow: activeCss ? activeCss.boxShadow : null,
        activeTab: active ? active.textContent.trim() : null,
      }
    })()`,
    shot: 'topnav-noshadow.png',
  },
  {
    name: 'dex-gmax',
    url: 'http://localhost:8001/',
    waitMs: 4000,
    eval: `(async () => {
      await ${GO}('#/dex', '.dex-head-card', 8000)
      await new Promise((r) => setTimeout(r, 1200))
      const input = document.querySelector('#dexSearch')
      if (!input) return { error: 'no search' }
      input.value = '轰擂金刚猩'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await new Promise((r) => setTimeout(r, 1500))
      const sug = document.querySelector('#dexSuggest button')
      if (!sug) return { error: 'no suggestion' }
      sug.click()
      await ${WAIT}('.dex-detail-art', 10000)
      await new Promise((r) => setTimeout(r, 1500))
      const formBtns = [...document.querySelectorAll('.dex-form-row button')].map((b) => b.textContent.trim())
      const bodyText = document.body.textContent || ''
      // 点超极巨化形态，看种族值标题是否跟改
      const gmaxBtn = [...document.querySelectorAll('.dex-form-row button')].find((b) => (b.textContent || '').includes('超极巨化'))
      let statTitle = null
      if (gmaxBtn) {
        gmaxBtn.click()
        await new Promise((r) => setTimeout(r, 1200))
        const h2 = [...document.querySelectorAll('h2')].find((h) => (h.textContent || '').includes('种族值'))
        statTitle = h2 ? h2.textContent.trim() : null
      }
      return {
        formBtns,
        hasChaoJiJu: formBtns.some((t) => t.includes('超极巨化')),
        hasOldName: bodyText.includes('超级巨形态'),
        gmaxBtn: !!gmaxBtn,
        statTitle,
      }
    })()`,
    shot: 'dex-gmax.png',
  },
  {
    name: 'dex-shiny-gender-v116',
    url: 'http://localhost:8001/',
    waitMs: 4000,
    eval: `(async () => {
      await ${GO}('#/dex', '.dex-head-card', 8000)
      await new Promise((r) => setTimeout(r, 1200))
      // 点第一世代，再点第一格（No.1 妙蛙种子）
      const genRow = document.querySelector('.dex-gen-row[data-gen="1"]')
      if (!genRow) return { error: 'no gen1 row' }
      genRow.click()
      await ${WAIT}('.dex-cell', 8000)
      await new Promise((r) => setTimeout(r, 800))
      const first = document.querySelector('.dex-cell')
      if (!first) return { error: 'no dex cell' }
      first.click()
      await ${WAIT}('.dex-detail-art', 10000)
      await new Promise((r) => setTimeout(r, 1500))
      const shinyBtn = document.querySelector('#dexShinyBtn')
      const svg = shinyBtn ? shinyBtn.querySelector('svg') : null
      const svgW = svg ? Math.round(svg.getBoundingClientRect().width) : null
      const wasActive = shinyBtn ? shinyBtn.classList.contains('active') : null
      let toggleOk = null
      let toggleArt = null
      if (shinyBtn) {
        const artBefore = document.querySelector('.dex-detail-art img')
        const srcBefore = artBefore ? artBefore.getAttribute('src') : null
        shinyBtn.click()
        await new Promise((r) => setTimeout(r, 1000))
        const newBtn = document.querySelector('#dexShinyBtn')
        const artAfter = document.querySelector('.dex-detail-art img')
        const srcAfter = artAfter ? artAfter.getAttribute('src') : null
        toggleOk = newBtn ? newBtn.classList.contains('active') !== wasActive : null
        toggleArt = srcBefore !== srcAfter
      }
      // 性别比例行：徽章里应是 SVG（不是文字 ♂/♀），百分比仍在
      const genderRow = [...document.querySelectorAll('.dex-basic-row')].find((r) => (r.textContent || '').includes('性别比例'))
      const maleBadge = genderRow ? genderRow.querySelector('.dex-gender-badge.dex-gender-male') : null
      const femaleBadge = genderRow ? genderRow.querySelector('.dex-gender-badge.dex-gender-female') : null
      const maleSvg = maleBadge ? maleBadge.querySelector('svg') : null
      const femaleSvg = femaleBadge ? femaleBadge.querySelector('svg') : null
      return {
        shinyBtn: !!shinyBtn,
        shinyText: shinyBtn ? shinyBtn.textContent.trim() : null,
        shinyHasSvg: !!svg,
        shinySvgW: svgW,
        wasActive,
        toggleOk,
        toggleArt,
        genderRowText: genderRow ? genderRow.textContent.trim() : null,
        maleBadgeSvg: !!maleSvg,
        femaleBadgeSvg: !!femaleSvg,
        maleBadgeText: maleBadge ? maleBadge.textContent.trim() : null,
        femaleBadgeText: femaleBadge ? femaleBadge.textContent.trim() : null,
      }
    })()`,
    shot: 'dex-shiny-gender-v116.png',
  },
]
