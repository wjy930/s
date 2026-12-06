/**
 * v1.1.10 任务 C 核对（开发工具）：安卓拼音组字搜索。
 * 桌面 Chrome 复现不了安卓输入法，但 composition 事件可以桩：
 * - 安卓式：compositionupdate 带 data="lei"，input.value 保持 ''（字母
 *   留在输入法候选区）；联想应出雷丘/雷伊布/雷公/雷电兽/雷吉艾斯，
 *   组字中网格不重渲染，组字结束按最终值渲染一次；
 * - iOS 式：input.value 同步有 "lei"，composition 也照常走，联想应
 *   一样出（回归：不把原来能用的 iOS 打坏）；
 * - 空串组字不搜；普通 input（桌面打字）行为不变；
 * - 计算器选宝可梦、队伍搜索、招式搜索走同一套绑定，顺手覆盖。
 * 用法：RELAY_PORT=18081 node verify/drive.mjs http://localhost:8001/ verify/out-v110c verify/scenario-v110c.mjs
 */
export const inject = ''

const H = `
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const goTab = async (tab) => { history.pushState(null, '', '#/' + tab); window.dispatchEvent(new Event('hashchange')); await sleep(1200); return location.hash }
const click = (sel) => { const el = document.querySelector(sel); if (el) { el.click(); return true } return false }
const fire = (el, type, init) => el.dispatchEvent(new (type.startsWith('composition') ? CompositionEvent : Event)(type, { bubbles: true, cancelable: true, ...(init || {}) }))
const compStart = (el) => fire(el, 'compositionstart')
const compUpdate = (el, data) => fire(el, 'compositionupdate', { data })
const compEnd = (el, data) => fire(el, 'compositionend', { data })
const inputEv = (el) => fire(el, 'input')
const suggestNames = () => [...document.querySelectorAll('#dexSuggest button span:nth-of-type(1)')].map(e => e.textContent)
const suggestVisible = () => { const b = document.querySelector('#dexSuggest'); return !!b && !b.hidden && b.querySelectorAll('button').length > 0 }
const waitFor = async (fn, timeoutMs = 6000) => { const t0 = Date.now(); while (Date.now() - t0 < timeoutMs) { const v = fn(); if (v) return { ok: true, ms: Date.now() - t0, value: v }; await sleep(100) } return { ok: false, ms: Date.now() - t0, value: null } }
const gridBar = () => document.querySelector('.dex-grid-bar')?.textContent?.trim() || ''
const gridCount = () => document.querySelectorAll('.dex-cell').length
`

export const steps = [
  {
    name: 'c0-goto-dex-gen1',
    url: 'http://localhost:8001/',
    waitMs: 4000,
    eval: `(async () => {
      ${H}
      await goTab('dex')
      const rowReady = await waitFor(() => document.querySelector('.dex-gen-row[data-gen="1"]') ? true : null, 8000)
      const opened = rowReady.ok && click('.dex-gen-row[data-gen="1"]')
      await sleep(2500)
      return { opened, gridBar: gridBar(), gridCount: gridCount(), searchPresent: !!document.querySelector('#dexSearch') }
    })()`,
  },
  {
    name: 'c1-android-composition',
    waitMs: 500,
    eval: `(async () => {
      ${H}
      const input = document.querySelector('#dexSearch')
      input.focus()
      const barBefore = gridBar()
      const countBefore = gridCount()
      // 安卓式组字：value 保持空串，只发 compositionupdate
      compStart(input)
      const t0 = performance.now()
      compUpdate(input, 'lei')
      const appeared = await waitFor(() => suggestVisible() ? suggestNames() : null, 6000)
      const latencyMs = Math.round(performance.now() - t0)
      const names = suggestNames()
      // 组字中又来一个 input（安卓会发，value 仍是空串）：联想不应被清掉
      inputEv(input)
      await sleep(300)
      const stillThere = suggestVisible()
      // 组字中网格不应重渲染
      const barDuring = gridBar()
      const countDuring = gridCount()
      // 继续组字：lei -> leiq（雷丘的拼音前缀）
      compUpdate(input, 'leiq')
      const narrowed = await waitFor(() => { const n = suggestNames(); return n.length > 0 && n.every(x => x.includes('雷')) ? n : null }, 6000)
      // 组字结束：输入法把 雷丘 提交进输入框
      input.value = '雷丘'
      compEnd(input, '雷丘')
      inputEv(input)
      await sleep(1200)
      const barAfter = gridBar()
      const countAfter = gridCount()
      const firstCell = document.querySelector('.dex-cell-name')?.textContent || ''
      return {
        barBefore, countBefore,
        latencyMs, appearedMs: appeared.ms,
        names,
        hasLeiqiu: names.includes('雷丘'), hasLeibu: names.includes('雷伊布'),
        hasLeigong: names.includes('雷公'), hasLeidian: names.includes('雷电兽'), hasLei: names.includes('雷吉艾斯'),
        stillThereAfterInputDuringComp: stillThere,
        barDuring, countDuring,
        gridUnchangedDuringComp: barDuring === barBefore && countDuring === countBefore,
        narrowedNames: narrowed.value,
        barAfter, countAfter, firstCell,
        gridFilteredOnceOnEnd: countAfter === 1 && firstCell === '雷丘',
        pass: names.includes('雷丘') && names.includes('雷伊布') && names.includes('雷公') && stillThere && barDuring === barBefore && countAfter === 1 && firstCell === '雷丘',
      }
    })()`,
    shot: 'c1-android-lei.png',
  },
  {
    name: 'c2-ios-style',
    waitMs: 500,
    eval: `(async () => {
      ${H}
      const input = document.querySelector('#dexSearch')
      // 先清空回到全量网格
      input.value = ''
      inputEv(input)
      await sleep(800)
      const countReset = gridCount()
      // iOS 式：value 里同步有字母，同时走 composition
      input.focus()
      input.value = 'lei'
      compStart(input)
      compUpdate(input, 'lei')
      const appeared = await waitFor(() => suggestVisible() ? suggestNames() : null, 6000)
      const names = suggestNames()
      input.value = 'lei'
      compEnd(input, 'lei')
      inputEv(input)
      await sleep(1000)
      const countAfterEnd = gridCount()
      return {
        countReset, appearedMs: appeared.ms, names,
        hasLeiqiu: names.includes('雷丘'),
        countAfterEnd,
        gridChangedOnEnd: countAfterEnd !== countReset && countAfterEnd > 0,
        pass: names.includes('雷丘') && names.includes('雷伊布') && countAfterEnd !== countReset,
      }
    })()`,
  },
  {
    name: 'c3-empty-composition',
    waitMs: 500,
    eval: `(async () => {
      ${H}
      const input = document.querySelector('#dexSearch')
      input.value = ''
      inputEv(input)
      await sleep(600)
      compStart(input)
      compUpdate(input, '')
      await sleep(800)
      const box = document.querySelector('#dexSuggest')
      const hidden = !box || box.hidden || box.querySelectorAll('button').length === 0
      compEnd(input, '')
      inputEv(input)
      await sleep(500)
      return { hidden, pass: hidden }
    })()`,
  },
  {
    name: 'c4-normal-input',
    waitMs: 500,
    eval: `(async () => {
      ${H}
      const input = document.querySelector('#dexSearch')
      input.value = '妙蛙'
      inputEv(input)
      const appeared = await waitFor(() => suggestVisible() ? suggestNames() : null, 6000)
      const names = suggestNames()
      return {
        appearedMs: appeared.ms, names,
        hasBulbasaur: names.includes('妙蛙种子'),
        pass: names.includes('妙蛙种子') && names.includes('妙蛙草'),
      }
    })()`,
  },
  {
    name: 'c5-calculator-picker',
    waitMs: 500,
    eval: `(async () => {
      ${H}
      await goTab('calculator')
      await sleep(1500)
      const input = document.querySelector('.calc-poke-search')
      if (!input) return { pass: false, reason: 'no calc search input' }
      input.focus()
      compStart(input)
      compUpdate(input, 'lei')
      const appeared = await waitFor(() => { const b = document.querySelector('.calc-suggest'); return b && !b.hidden && b.querySelectorAll('button').length > 0 ? [...b.querySelectorAll('button span:nth-of-type(1)')].map(e => e.textContent) : null }, 6000)
      const names = appeared.value || []
      compEnd(input, 'lei')
      return { appearedMs: appeared.ms, names, hasLeiqiu: names.includes('雷丘'), pass: names.includes('雷丘') }
    })()`,
    shot: 'c5-calc-lei.png',
  },
  {
    name: 'c6-teams-search',
    waitMs: 500,
    eval: `(async () => {
      ${H}
      await goTab('teams')
      await sleep(2500)
      const input = document.querySelector('.teams-search')
      if (!input) return { pass: false, reason: 'no teams search input' }
      const before = document.querySelectorAll('.team-card').length
      input.focus()
      compStart(input)
      compUpdate(input, 'pikachu')
      await sleep(1200)
      const cards = [...document.querySelectorAll('.team-card')]
      const allPikachu = cards.length > 0 && cards.every(c => (c.textContent || '').includes('皮卡丘'))
      compEnd(input, 'pikachu')
      inputEv(input)
      await sleep(800)
      const afterEnd = document.querySelectorAll('.team-card').length
      return { before, afterComp: cards.length, allPikachu, afterEnd, pass: allPikachu && cards.length < before }
    })()`,
  },
  {
    name: 'c7-move-search',
    waitMs: 500,
    eval: `(async () => {
      ${H}
      await goTab('dex')
      await sleep(1500)
      click('[data-dex-mode="move"]')
      await sleep(1500)
      const input = document.querySelector('#dexMoveSearch')
      if (!input) return { pass: false, reason: 'no move search input' }
      const rowsBefore = document.querySelectorAll('.dex-dex-row').length
      const firstBefore = document.querySelector('.dex-dex-row .dex-dex-name')?.textContent || ''
      input.focus()
      compStart(input)
      // 用完整拼音 "leidianquan"（雷电拳）：英文子序列几乎命中不了，
      // 只有拼音匹配能把它筛出来，验证组字拼音确实驱动了招式过滤
      compUpdate(input, 'leidianquan')
      await sleep(1200)
      const rows = [...document.querySelectorAll('.dex-dex-row')]
      const firstAfter = document.querySelector('.dex-dex-row .dex-dex-name')?.textContent || ''
      compEnd(input, 'leidianquan')
      return {
        rowsBefore, rowsAfter: rows.length, firstBefore, firstAfter,
        firstHasLei: firstAfter.includes('雷电拳'),
        pass: rows.length > 0 && rows.length < rowsBefore && firstAfter.includes('雷电拳'),
      }
    })()`,
  },
]
