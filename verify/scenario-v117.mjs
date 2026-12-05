/**
 * v1.1.7 核对（开发工具）：390px / 360px 真实浏览器，逐项验证。
 * 用法：RELAY_PORT=18081 DEBUG_PORT=9223 VIEWPORT_W=390 node verify/drive.mjs http://localhost:8001/ verify/out-v117 verify/scenario-v117.mjs
 * （中继须先起：RELAY_PORT=18081 APP_PORT=8001 node verify/relay.mjs dist）
 * 覆盖：顶栏去容器阴影 + 字号取整（390px 下 11px、360px 下 10px、列宽落整）、
 * 招式各版本介绍全中文（替身/破坏光线/地震/十万伏特老版本无“（英文）”标记）。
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

const OPEN_MOVE = `(async (nameZh, slug) => {
  await ${GO}('#/dex', '.dex-gen-row', 10000)
  document.querySelector('[data-dex-mode="move"]')?.click()
  await new Promise((r) => setTimeout(r, 600))
  const input = document.querySelector('#dexMoveSearch')
  if (!input) return { ok: false, err: 'no #dexMoveSearch' }
  input.value = nameZh
  input.dispatchEvent(new Event('input', { bubbles: true }))
  for (let i = 0; i < 50; i++) {
    const row = document.querySelector('[data-move="' + slug + '"]')
    if (row) { row.click(); break }
    await new Promise((r) => setTimeout(r, 100))
    if (i === 49) return { ok: false, err: 'no row for ' + nameZh }
  }
  const okDetail = await ${WAIT}('#dexMoveDexDetail .dex-move-detail', 10000)
  await new Promise((r) => setTimeout(r, 500))
  const card = document.querySelector('#dexMoveDexDetail .dex-move-detail')
  if (!card) return { ok: false, err: 'no detail card' }
  const rows = [...card.querySelectorAll('.dex-flavor-row')].map((r) => ({
    versions: r.querySelector('span')?.textContent?.trim() ?? '',
    text: r.querySelector('p')?.textContent ?? '',
  }))
  // 残留英文检查：版本名含“（英文）”即残留；正文去掉允许的 PP 后仍含 ASCII 字母即残留
  const enLabels = rows.filter((r) => r.versions.includes('英文')).map((r) => r.versions)
  const enTexts = rows
    .filter((r) => /[A-Za-z]/.test(r.text.replace(/PP/g, '')))
    .map((r) => r.text.slice(0, 80))
  return { ok: okDetail, rows: rows.length, enLabels, enTexts, rows }
})`

export const steps = [
  {
    name: 'topnav-fix',
    url: 'http://localhost:8001/',
    waitMs: 9000,
    eval: `(async () => {
      await ${DISMISS}
      const nav = document.querySelector('.topnav')
      const active = document.querySelector('.topnav-link.active')
      const navCss = nav ? getComputedStyle(nav) : null
      const linkCss = active ? getComputedStyle(active) : null
      const links = [...document.querySelectorAll('.topnav-link')]
      const widths = links.map((l) => {
        const w = l.getBoundingClientRect().width
        return { w: Math.round(w * 100) / 100, integer: Number.isInteger(Math.round(w * 100) / 100) && Math.abs(w - Math.round(w)) < 0.01 }
      })
      return {
        viewportW: window.innerWidth,
        navBoxShadow: navCss ? navCss.boxShadow : null,
        navGap: navCss ? navCss.gap : null,
        linkFontSize: linkCss ? linkCss.fontSize : null,
        linkWidths: widths.map((x) => x.w),
        allWidthsInteger: widths.every((x) => x.integer),
        activeTab: active ? active.textContent.trim() : null,
      }
    })()`,
    shot: 'topnav-fix.png',
  },
  {
    name: 'dex-flavors-zh-substitute',
    eval: `(async () => {
      const r = await ${OPEN_MOVE}('替身', 'substitute')
      const oldRow = (r.rows || []).find((row) => row.versions.includes('欧米伽红宝石'))
      return { ...r, rows: (r.rows || []).map((x) => ({ versions: x.versions, text: x.text.slice(0, 40) })), oldRowText: oldRow ? oldRow.text : null }
    })()`,
    shot: 'dex-flavors-substitute.png',
  },
  {
    name: 'dex-flavors-zh-hyper-beam',
    eval: `(async () => await ${OPEN_MOVE}('破坏光线', 'hyper-beam'))()`,
    shot: 'dex-flavors-hyper-beam.png',
  },
  {
    name: 'dex-flavors-zh-earthquake',
    eval: `(async () => await ${OPEN_MOVE}('地震', 'earthquake'))()`,
    shot: 'dex-flavors-earthquake.png',
  },
  {
    name: 'dex-flavors-zh-thunderbolt',
    eval: `(async () => await ${OPEN_MOVE}('十万伏特', 'thunderbolt'))()`,
    shot: 'dex-flavors-thunderbolt.png',
  },
]
