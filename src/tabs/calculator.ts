/**
 * 计算器页签 — 宝冠军 50 级规则。
 * 子页：伤害计算 / 能力值 / 速度线 / 数据对比 / 打击联防盲点 / 队伍编辑。
 * 种族值与习得表来自 PokeAPI；招式合法性分三档标注（见 calc.ts 的 moveLegality），
 * 绝不把未核验的招式标成“宝冠军可学”。
 */

import './calculator.css'
import {
  calcDamage,
  calcStats,
  calcSpeed,
  moveLegality,
  pointsToOutspeed,
  pointsTotal,
  teamCoverage,
  teamOffense,
  validatePoints,
  type CoverageMember,
  type OffenseMember,
} from '../lib/calc'
import {
  CHAMPIONS_CORE_MOVE_ZH,
  HELD_ITEMS,
  NATURES,
  STAT_STAGE_MULT,
  TYPE_ZH,
  formatStatChange,
  statLinesHtml,
  typeEffectiveness,
  typePillHtml,
} from '../lib/reference-data'
import {
  fetchChampionsMoves,
  getMoveDetail,
  getPokemonDetail,
  itemSpriteUrl,
  knownZhName,
  searchSpeciesCandidates,
  toSlug,
  type DexDetail,
  type DexFormData,
  type MoveDetail,
} from '../lib/pokeapi'
import { FALLBACK_CURRENT_SEASON, getCurrentSeason } from '../lib/season'
import { loadSeedNames } from '../lib/names'
import { bindComposingSearch } from '../lib/composition'
import { HD_BALL_URL } from '../lib/team-sprites'
import { makeOverlay } from '../more'
import type { EffortPoints } from '../lib/types'

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 属性徽标统一走 typePillHtml（圆角药丸，reference-data.ts）；旧的方形
 * 图标盘 typeIconDisc 已删除。 */

const STAT_LABELS: Array<[keyof EffortPoints, string]> = [
  ['hp', 'HP'],
  ['atk', '攻击'],
  ['def', '防御'],
  ['spa', '特攻'],
  ['spd', '特防'],
  ['spe', '速度'],
]

const EMPTY_POINTS: EffortPoints = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }

/** 表单 key → Showdown 形态后缀（Tyranitar-Mega / Charizard-Mega-X …）。 */
export function formSuffix(formKey: string, speciesSlug: string): string {
  const suffix = formKey.slice(speciesSlug.length)
  if (suffix === '-mega') return '-Mega'
  if (suffix === '-mega-x') return '-Mega-X'
  if (suffix === '-mega-y') return '-Mega-Y'
  if (suffix === '-mega-z') return '-Mega-Z'
  if (suffix === '-gmax') return '-Gmax'
  return ''
}

export function currentForm(detail: DexDetail | null, formKey: string): DexFormData | undefined {
  return detail?.forms.find((f) => f.key === formKey) ?? detail?.forms[0]
}

/** 该形态习得表去重后的招式（英文名）+ 中文名（核心表 / 已缓存的为准）。 */
export function learnsetMoves(form: DexFormData | undefined): Array<{ en: string; zh?: string }> {
  if (!form) return []
  const seen = new Set<string>()
  const out: Array<{ en: string; zh?: string }> = []
  for (const g of form.learnset) {
    for (const e of g.entries) {
      if (seen.has(e.moveEn)) continue
      seen.add(e.moveEn)
      out.push({ en: e.moveEn, zh: e.moveZh ?? knownZhName(e.moveEn) ?? CHAMPIONS_CORE_MOVE_ZH[e.moveEn] })
    }
  }
  return out.sort((a, b) => (a.zh ?? a.en).localeCompare(b.zh ?? b.en, 'zh-Hans-CN'))
}

/* ------------------------------------------------------------------ */
/* 宝可梦选择器（各面板共用）                                            */
/* ------------------------------------------------------------------ */

export interface PickerState {
  detail: DexDetail | null
  formKey: string
  speciesSlug: string
  natureEn: string
  points: EffortPoints
  itemEn: string
  abilityEn: string
  moves: string[]
}

interface PickerOptions {
  title: string
  showNature: boolean
  showPoints: boolean
  showItem: boolean
  showAbility: boolean
  moveSlots: number
  /**
   * 性格与特性可选填（我的配队用）：性格初始为空（不默认 Hardy），
   * 性格/特性下拉框首项为“—”；不传时保持计算器原有行为（性格默认 Hardy，
   * 特性默认首个），其它面板不受影响。
   */
  optionalNatureAbility?: boolean
  onChange: (state: PickerState) => void
}

/** 选择器句柄：createPicker 返回给面板与“我的配队”编辑器用。 */
export interface PickerHandle {
  state: PickerState
  title: string
  selectSpecies: (idOrName: string | number) => Promise<void>
  /**
   * 把已存成员写回选择器（我的配队打开编辑时用）：只改状态并重绘，
   * 不触发 onChange（避免载入时反复保存）；species 需先经 selectSpecies
   * 载入 detail，再调这个补填其余字段。
   */
  setMember: (patch: Partial<PickerState>) => void
  /** 清空本槽位（选宝可梦、性格、道具、特性、点数、招式全清），并触发 onChange。 */
  clearSlot: () => void
  /** 打开底部弹层选宝可梦 / 填表。 */
  openSheet: () => void
  /** 弹层开关时由弹层管理调用：把表单容器挂到本选择器上（打开）或收回（关闭）。 */
  attachSheet: (el: HTMLElement | null) => void
}

/* ------------------------------------------------------------------ */
/* 选择器底部弹层（单例）：点格子打开，里面搜索 + 填表。                  */
/* 各面板共用一个弹层实例；makeOverlay 自带的背景点击 / 全局 Esc 只移除   */
/* DOM，状态清理（当前选择器、激活格子）由这里的监听补做。               */
/* ------------------------------------------------------------------ */
let sheetOverlay: HTMLElement | null = null
let sheetBodyEl: HTMLElement | null = null
let sheetSearchInput: HTMLInputElement | null = null
let sheetSuggestBox: HTMLElement | null = null
let sheetPicker: PickerHandle | null = null
let sheetClearBtn: HTMLButtonElement | null = null
let sheetKeyHandler: ((e: KeyboardEvent) => void) | null = null
let sheetSuggestTimer: number | undefined
/** visualViewport 同步回调（iOS 键盘顶起时让弹层跟随可见区域，见 openPickerSheet）。 */
let sheetViewportSync: (() => void) | null = null
/** 当前正在搜的查询串（含组字中的拼音），见 src/lib/composition.ts。 */
let sheetLiveQuery = ''

function closePickerSheet(): void {
  const p = sheetPicker
  sheetPicker = null
  if (sheetKeyHandler) {
    document.removeEventListener('keydown', sheetKeyHandler)
    sheetKeyHandler = null
  }
  if (sheetViewportSync) {
    const vv = window.visualViewport
    if (vv) {
      vv.removeEventListener('resize', sheetViewportSync)
      vv.removeEventListener('scroll', sheetViewportSync)
    }
    sheetViewportSync = null
  }
  sheetOverlay?.remove()
  sheetOverlay = null
  sheetBodyEl = null
  sheetSearchInput = null
  sheetSuggestBox = null
  sheetClearBtn = null
  if (p) p.attachSheet(null)
}

async function fetchSheetSuggest(q: string): Promise<void> {
  const picker = sheetPicker
  if (!picker || !sheetSuggestBox) return
  try {
    // 先等种子中文名就绪再搜，否则全量名表还没并入、联想会漏中文名。
    await loadSeedNames()
    const results = await searchSpeciesCandidates(q, 8)
    if (sheetLiveQuery !== q || sheetPicker !== picker || !sheetSuggestBox.isConnected) return
    if (results.length === 0) {
      sheetSuggestBox.hidden = true
      sheetSuggestBox.innerHTML = ''
      return
    }
    sheetSuggestBox.hidden = false
    sheetSuggestBox.innerHTML = results
      .map(
        (r) => `
          <button type="button" data-id="${r.id}">
            <img src="${r.sprite}" alt="" loading="lazy" decoding="async" onerror="window.__dexImgFallback(this)">
            <span>${esc(r.nameZh ?? r.nameEn)}</span>
            <span class="calc-picker-sub">No.${r.id} · ${esc(r.nameEn)}</span>
          </button>`,
      )
      .join('')
    sheetSuggestBox.querySelectorAll<HTMLButtonElement>('button').forEach((btn) => {
      btn.addEventListener('click', () => void picker.selectSpecies(Number(btn.dataset.id)))
    })
  } catch {
    if (sheetSuggestBox) sheetSuggestBox.hidden = true
  }
}

/** 按输入文字/编号载入（原“载入”按钮的逻辑，改由弹层搜索框回车触发）。 */
function loadSheetTypedText(): void {
  const picker = sheetPicker
  const input = sheetSearchInput
  if (!picker || !input) return
  const first = sheetSuggestBox?.querySelector<HTMLButtonElement>('button')
  if (first) {
    first.click()
    return
  }
  const q = input.value.trim()
  if (!q) return
  const n = Number(q)
  if (Number.isInteger(n) && n > 0) {
    void picker.selectSpecies(n)
    return
  }
  void (async () => {
    try {
      const results = await searchSpeciesCandidates(q, 1)
      if (results.length > 0) void picker.selectSpecies(results[0].id)
    } catch {
      /* ignore */
    }
  })()
}

function openPickerSheet(p: PickerHandle): void {
  if (sheetPicker) closePickerSheet()
  const overlay = makeOverlay()
  overlay.innerHTML = `
    <div class="sheet calc-sheet" role="dialog" aria-label="${esc(p.title)}">
      <div class="calc-sheet-head">
        <div class="calc-sheet-head-row">
          <h2>${esc(p.title)}</h2>
          <button type="button" class="calc-sheet-done">完成</button>
        </div>
        <div class="calc-sheet-search">
          <div class="calc-search-wrap">
            <input type="search" class="calc-poke-search" autocomplete="off" aria-label="${esc(p.title)}">
            <div class="calc-suggest" hidden></div>
          </div>
        </div>
      </div>
      <div class="calc-sheet-body"></div>
      <div class="calc-sheet-foot">
        <button type="button" class="secondary calc-sheet-clear" hidden>清空这只</button>
      </div>
    </div>`
  sheetOverlay = overlay
  sheetBodyEl = overlay.querySelector('.calc-sheet-body')
  sheetSearchInput = overlay.querySelector('.calc-poke-search')
  sheetSuggestBox = overlay.querySelector('.calc-suggest')
  sheetClearBtn = overlay.querySelector('.calc-sheet-clear')
  sheetPicker = p
  // iOS 键盘弹起时 visual viewport 缩小，但 fixed 弹层按 layout viewport
  // 定位，底部会被键盘盖住（v1.2.1 用户实拍：键盘出来后弹层不在视野里，
  // 得自己往下翻才看到）。跟随 visualViewport 定位弹层，让它始终贴在
  // 可见区域底部（键盘上方）；键盘收起时 resize 事件把它带回全屏。
  // 无键盘时 visualViewport 与窗口同高，等同于 inset: 0，桌面端无影响。
  // 全部计算器面板 + 单个选择器都走 openPickerSheet，共用这一处。
  const vv = window.visualViewport
  if (vv) {
    sheetViewportSync = () => {
      if (!sheetOverlay || !sheetOverlay.isConnected) {
        // 弹层已被外部路径移除：解绑，避免泄漏。
        if (sheetViewportSync) {
          vv.removeEventListener('resize', sheetViewportSync)
          vv.removeEventListener('scroll', sheetViewportSync)
          sheetViewportSync = null
        }
        return
      }
      sheetOverlay.style.top = `${vv.offsetTop}px`
      sheetOverlay.style.height = `${vv.height}px`
      // 弹层自身 max-height 只认 100dvh，不同 iOS 版本键盘弹起时 dvh
      // 是否缩小并不一致；按可见高度直接设死，保证弹层一定塞进可见区，
      // 表单再长也只在弹层内部滚、检索吸顶不动。
      const sheet = sheetOverlay.querySelector('.calc-sheet')
      if (sheet instanceof HTMLElement) {
        sheet.style.maxHeight = `${Math.max(vv.height - 24, 160)}px`
      }
    }
    sheetViewportSync()
    vv.addEventListener('resize', sheetViewportSync)
    vv.addEventListener('scroll', sheetViewportSync)
  }
  overlay.querySelector('.calc-sheet-done')?.addEventListener('click', () => closePickerSheet())
  sheetClearBtn?.addEventListener('click', () => {
    sheetPicker?.clearSlot()
  })
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closePickerSheet()
  })
  sheetKeyHandler = (e) => {
    if (e.key === 'Escape') closePickerSheet()
  }
  document.addEventListener('keydown', sheetKeyHandler)
  if (sheetSearchInput) {
    bindComposingSearch(sheetSearchInput, (q) => {
      window.clearTimeout(sheetSuggestTimer)
      const queryText = q.trim()
      sheetLiveQuery = queryText
      if (!queryText) {
        if (sheetSuggestBox) {
          sheetSuggestBox.hidden = true
          sheetSuggestBox.innerHTML = ''
        }
        return
      }
      sheetSuggestTimer = window.setTimeout(() => {
        void fetchSheetSuggest(queryText)
      }, 200)
    })
    sheetSearchInput.addEventListener('focus', () => {
      const q = sheetSearchInput?.value.trim() ?? ''
      if (!q) return
      sheetLiveQuery = q
      void fetchSheetSuggest(q)
    })
    sheetSearchInput.addEventListener('blur', () => {
      window.setTimeout(() => {
        if (sheetSuggestBox) sheetSuggestBox.hidden = true
      }, 120)
    })
    sheetSearchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const first = sheetSuggestBox?.querySelector<HTMLButtonElement>('button')
        if (first) {
          e.preventDefault()
          first.click()
        } else {
          e.preventDefault()
          loadSheetTypedText()
        }
      }
      if (e.key === 'Escape' && sheetSuggestBox) sheetSuggestBox.hidden = true
    })
    sheetSearchInput.focus({ preventScroll: true })
  }
  p.attachSheet(sheetBodyEl)
}

export function createPicker(host: HTMLElement, opts: PickerOptions): PickerHandle {
  const state: PickerState = {
    detail: null,
    formKey: '',
    speciesSlug: '',
    natureEn: opts.optionalNatureAbility ? '' : 'Hardy',
    points: { ...EMPTY_POINTS },
    itemEn: '',
    abilityEn: '',
    moves: Array.from({ length: opts.moveSlots }, () => ''),
  }

  // 格子：已选显示图，未选显示灰白球占位。
  host.innerHTML = `<button type="button" class="member-chip calc-cell" aria-label="${esc(opts.title)}"></button>`
  const cellBtn = host.querySelector('.calc-cell') as HTMLButtonElement

  /** 表单容器：只在弹层为本选择器打开时才有值；关闭时收回，renderBody 直接返回。 */
  let bodyEl: HTMLElement | null = null

  function emit(): void {
    opts.onChange(state)
  }

  function renderCell(): void {
    const detail = state.detail
    const form = detail ? currentForm(detail, state.formKey) : undefined
    cellBtn.classList.toggle('is-active', sheetPicker === api)
    if (!detail || !form) {
      cellBtn.innerHTML = `
        <img class="member-sprite" src="${HD_BALL_URL}" alt="" decoding="async">`
      return
    }
    cellBtn.innerHTML = `
      <img class="member-sprite" src="${form.sprite}" decoding="async" onerror="window.__dexImgFallback(this)"${form.spritePixel && form.spritePixel !== form.sprite ? ` data-full="${form.spritePixel}"` : ''} alt="${esc(detail.nameZh ?? detail.nameEn)}">`
  }

  function renderBody(): void {
    // 弹层没为本选择器打开时不渲染（格子本身由 renderCell 负责）。
    if (!bodyEl) return
    const body = bodyEl
    if (sheetClearBtn) sheetClearBtn.hidden = !state.detail
    const detail = state.detail
    if (!detail) {
      body.innerHTML = ''
      return
    }
    const form = currentForm(detail, state.formKey)
    if (!form) {
      body.innerHTML = '<p class="calc-error">该宝可梦暂无形态数据。</p>'
      return
    }
    const moves = learnsetMoves(form)
    body.innerHTML = `
      <div class="calc-picker-head" style="margin-top:10px">
        <img src="${form.sprite}" decoding="async" onerror="window.__dexImgFallback(this)"${form.spritePixel && form.spritePixel !== form.sprite ? ` data-full="${form.spritePixel}"` : ''} alt="${esc(detail.nameZh ?? detail.nameEn)}">
        <div>
          <div class="calc-picker-name">No.${detail.id} ${esc(detail.nameZh ?? detail.nameEn)}${form.isMega ? ' ★超级进化' : ''}</div>
          <div class="calc-picker-sub">${esc(detail.nameEn)} · ${form.types.map((t) => TYPE_ZH[t] ?? t).join(' / ')}</div>
          <div class="calc-picker-sub">种族值 ${form.baseStats.hp}/${form.baseStats.atk}/${form.baseStats.def}/${form.baseStats.spa}/${form.baseStats.spd}/${form.baseStats.spe}</div>
        </div>
      </div>
      ${
        detail.forms.length > 1
          ? `<div class="calc-form-row">${detail.forms
              .map(
                (f) =>
                  `<button type="button" data-form="${esc(f.key)}" class="${f.key === form.key ? '' : 'secondary'}">${esc(f.labelZh)}</button>`,
              )
              .join('')}</div>`
          : ''
      }
      ${
        opts.showNature
          ? `<div class="calc-field"><label>性格</label>
            <select class="calc-nature">
              ${opts.optionalNatureAbility ? '<option value="">—</option>' : ''}
              ${NATURES.map(
                (n) =>
                  `<option value="${n.en}" ${n.en === state.natureEn ? 'selected' : ''}>${esc(n.zh)} ${n.en}${n.plus ? `（+${STAT_LABELS.find(([k]) => k === n.plus)?.[1] ?? ''} −${STAT_LABELS.find(([k]) => k === n.minus)?.[1] ?? ''}）` : '（中性）'}</option>`,
              ).join('')}
            </select></div>`
          : ''
      }
      ${
        opts.showPoints
          ? `<div class="calc-points-grid">
              ${STAT_LABELS.map(
                ([k, label]) => `
                <label>${label}
                  <input type="number" min="0" max="32" step="1" value="${state.points[k]}" data-point="${k}">
                </label>`,
              ).join('')}
            </div>
            <div class="calc-points-total" data-points-total>合计 ${pointsTotal(state.points)} / 66</div>`
          : ''
      }
      ${
        opts.showItem
          ? `<div class="calc-field"><label>道具</label>
            <select class="calc-item">
              ${HELD_ITEMS.map(
                (it) => `<option value="${esc(it.en)}" ${it.en === state.itemEn ? 'selected' : ''}>${esc(it.zh)}${it.en ? ` ${esc(it.en)}` : ''}</option>`,
              ).join('')}
            </select>
            <div class="calc-hint" data-item-desc></div></div>`
          : ''
      }
      ${
        opts.showAbility
          ? `<div class="calc-field"><label>特性</label>
            <select class="calc-ability">
              ${opts.optionalNatureAbility ? '<option value="">—</option>' : ''}
              ${form.abilities
                .map(
                  (a) =>
                    `<option value="${esc(a.nameEn)}" ${a.nameEn === state.abilityEn ? 'selected' : ''}>${esc(a.nameZh ?? a.nameEn)}${a.isHidden ? '（隐藏特性）' : ''}</option>`,
                )
                .join('')}
            </select>
            </div>`
          : ''
      }
      ${
        opts.moveSlots > 0
          ? `<div class="calc-field"><label>招式（只列出该宝可梦主系列习得表里的招式）</label>
            <input type="search" class="calc-move-filter" placeholder="筛选招式…" aria-label="筛选招式">
            ${state.moves
              .map(
                (_, i) => `
              <select class="calc-move" data-slot="${i}" style="margin-top:6px">
                <option value="">— 招式 ${i + 1} —</option>
                ${moves
                  .map(
                    (m) =>
                      `<option value="${esc(m.en)}" ${m.en === state.moves[i] ? 'selected' : ''}>${esc(m.zh ?? m.en)}${m.zh ? ` ${esc(m.en)}` : ''}</option>`,
                  )
                  .join('')}
              </select>
              <div class="calc-move-detail" data-move-detail="${i}" hidden></div>`,
              )
              .join('')}
            </div>`
          : ''
      }`

    body.querySelectorAll<HTMLButtonElement>('[data-form]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.formKey = btn.dataset.form ?? ''
        // 形态切换：清除新形态习得表里没有的招式
        const nextForm = currentForm(state.detail, state.formKey)
        const legal = new Set(learnsetMoves(nextForm).map((m) => m.en))
        state.moves = state.moves.map((m) => (m && legal.has(m) ? m : ''))
        state.abilityEn = ''
        renderBody()
        emit()
      })
    })
    const natureSel = body.querySelector('.calc-nature') as HTMLSelectElement | null
    natureSel?.addEventListener('change', () => {
      state.natureEn = natureSel.value
      emit()
    })
    body.querySelectorAll<HTMLInputElement>('[data-point]').forEach((input) => {
      input.addEventListener('input', () => {
        const k = input.dataset.point as keyof EffortPoints
        const v = Math.round(Number(input.value))
        state.points[k] = Number.isFinite(v) ? Math.min(32, Math.max(0, v)) : 0
        const totalEl = body.querySelector('[data-points-total]') as HTMLElement | null
        if (totalEl) {
          const total = pointsTotal(state.points)
          totalEl.textContent = `合计 ${total} / 66${total > 66 ? '（超出上限！）' : ''}`
          totalEl.classList.toggle('over', total > 66)
        }
        emit()
      })
    })
    const itemSel = body.querySelector('.calc-item') as HTMLSelectElement | null
    const itemDesc = body.querySelector('[data-item-desc]') as HTMLElement | null
    const updateItemDesc = (): void => {
      if (itemDesc && itemSel) {
        const it = HELD_ITEMS.find((x) => x.en === itemSel.value)
        itemDesc.textContent = it?.desc ?? ''
      }
    }
    itemSel?.addEventListener('change', () => {
      state.itemEn = itemSel.value
      updateItemDesc()
      emit()
    })
    updateItemDesc()
    const abilitySel = body.querySelector('.calc-ability') as HTMLSelectElement | null
    abilitySel?.addEventListener('change', () => {
      state.abilityEn = abilitySel.value
      emit()
    })
    const moveFilter = body.querySelector('.calc-move-filter') as HTMLInputElement | null
    if (moveFilter) {
      bindComposingSearch(moveFilter, (q) => {
        const queryText = q.trim().toLowerCase()
        body.querySelectorAll<HTMLSelectElement>('.calc-move').forEach((sel) => {
          sel.querySelectorAll<HTMLOptionElement>('option').forEach((opt) => {
            if (!opt.value) return
            opt.hidden = queryText !== '' && !opt.textContent?.toLowerCase().includes(queryText)
          })
        })
      })
    }
    body.querySelectorAll<HTMLSelectElement>('.calc-move').forEach((sel) => {
      sel.addEventListener('change', () => {
        state.moves[Number(sel.dataset.slot)] = sel.value
        void fillMoveDetail(Number(sel.dataset.slot))
        emit()
      })
    })
    // 已选招式重绘后恢复行内详情（v1.0.13：点哪行、详情贴哪行下面）。
    state.moves.forEach((m, i) => {
      if (m) void fillMoveDetail(i)
    })
  }

  /**
   * 计算器招式行内详情：选中的招式在下拉框正下方展开详情卡
   * （类型彩色方形图标 + 分类 / 威力 / 命中 / PP / 优先度 + 中文说明），
   * 与图鉴习得表同一套交互；没有中文说明的显示英文原文并标注。
   */
  async function fillMoveDetail(slot: number): Promise<void> {
    if (!bodyEl) return
    const box = bodyEl.querySelector(`[data-move-detail="${slot}"]`) as HTMLElement | null
    if (!box) return
    const en = state.moves[slot]
    if (!en) {
      box.hidden = true
      box.innerHTML = ''
      return
    }
    box.hidden = false
    box.innerHTML = '<p class="calc-note">正在加载招式详情…</p>'
    try {
      const m = await getMoveDetail(en)
      if (state.moves[slot] !== en || !box.isConnected) return
      const cls = m.category === 'physical' ? '物理' : m.category === 'special' ? '特殊' : '变化'
      const statLines = (m.statChanges ?? []).map((c) => formatStatChange(c.stat, c.change))
      box.innerHTML = `
        <div class="calc-move-detail-card">
          <strong>${esc(m.nameZh ?? m.nameEn)}</strong> ${m.nameZh ? `(${esc(m.nameEn)})` : ''}
          ${typePillHtml(m.type)}
          <span class="calc-move-detail-stats">类别 ${cls} · 威力 ${m.power ?? '—'} · 命中 ${m.accuracy ?? '—'} · PP ${m.pp ?? '—'} · 优先度 ${m.priority >= 0 ? `+${m.priority}` : m.priority}</span>
          ${
            m.effectZh
              ? `<p>${esc(m.effectZh)}</p>`
              : m.effectEn
                ? `<p>${esc(m.effectEn)}</p><p class="calc-note">暂无中文说明，显示英文原文。</p>`
                : ''
          }
          ${statLinesHtml(statLines)}
          <div class="dex-detail-close-row"><button type="button" class="secondary dex-detail-close">关闭</button></div>
        </div>`
      box.querySelector('.dex-detail-close')?.addEventListener('click', () => {
        box.hidden = true
        box.innerHTML = ''
      })
    } catch {
      if (state.moves[slot] !== en || !box.isConnected) return
      box.innerHTML = '<p class="calc-note">招式详情加载失败。</p>'
    }
  }

  async function selectSpecies(idOrName: string | number): Promise<void> {
    const prevMoves = [...state.moves]
    if (sheetPicker === api) {
      if (sheetSearchInput) sheetSearchInput.value = ''
      if (sheetSuggestBox) sheetSuggestBox.hidden = true
    }
    if (bodyEl) bodyEl.innerHTML = '<p class="calc-note" style="margin-top:10px">正在加载宝可梦数据…</p>'
    try {
      const detail = await getPokemonDetail(idOrName)
      state.detail = detail
      state.speciesSlug = toSlug(
        typeof idOrName === 'number' ? detail.nameEn : String(idOrName),
      )
      state.formKey = detail.defaultFormKey
      // 特性默认取首个（计算器原有行为）；可选填模式（我的配队）不清不填——
      // 换宝可梦时特性回到未选，不把新形态的首个特性当成用户选的存下来。
      state.abilityEn = opts.optionalNatureAbility
        ? ''
        : (currentForm(detail, state.formKey)?.abilities[0]?.nameEn ?? '')
      // 保留仍在新习得表里的招式，其余清除
      const legal = new Set(learnsetMoves(currentForm(detail, state.formKey)).map((m) => m.en))
      state.moves = prevMoves.map((m) => (m && legal.has(m) ? m : ''))
      renderCell()
      renderBody()
      emit()
    } catch (e) {
      if (bodyEl) bodyEl.innerHTML = `<p class="calc-error">加载失败：${esc(e instanceof Error ? e.message : String(e))}</p>`
    }
  }

  function setMember(patch: Partial<PickerState>): void {
    if (patch.detail !== undefined) state.detail = patch.detail
    if (patch.formKey !== undefined) state.formKey = patch.formKey
    if (patch.speciesSlug !== undefined) state.speciesSlug = patch.speciesSlug
    if (patch.natureEn !== undefined) state.natureEn = patch.natureEn
    if (patch.points !== undefined) state.points = { ...patch.points }
    if (patch.itemEn !== undefined) state.itemEn = patch.itemEn
    if (patch.abilityEn !== undefined) state.abilityEn = patch.abilityEn
    if (patch.moves !== undefined) {
      const next = patch.moves.slice(0, opts.moveSlots)
      while (next.length < opts.moveSlots) next.push('')
      state.moves = next
    }
    renderCell()
    renderBody()
  }

  function clearSlot(): void {
    state.detail = null
    state.formKey = ''
    state.speciesSlug = ''
    state.natureEn = opts.optionalNatureAbility ? '' : 'Hardy'
    state.points = { ...EMPTY_POINTS }
    state.itemEn = ''
    state.abilityEn = ''
    state.moves = Array.from({ length: opts.moveSlots }, () => '')
    renderCell()
    renderBody()
    // 弹层里“清空这只”也要让面板结果（伤害/联防）同步更新。
    emit()
  }

  const api: PickerHandle = {
    state,
    title: opts.title,
    selectSpecies,
    setMember,
    clearSlot,
    openSheet: () => openPickerSheet(api),
    attachSheet: (el) => {
      bodyEl = el
      if (el) renderBody()
      renderCell()
    },
  }
  cellBtn.addEventListener('click', () => api.openSheet())
  renderCell()
  return api
}

/** 队伍覆盖计算（打击面/联防）：盲点面板与队伍编辑共用；我的配队编辑器也复用同一套。
 * 从 mountCalculator 里移到模块级（只依赖模块级导入），行为不变。 */
export function gatherCoverageInput(pickers: Array<ReturnType<typeof createPicker>>): {
  members: CoverageMember[]
  pickedMoves: Array<{ memberIdx: number; moveEn: string }>
} {
  const members: CoverageMember[] = []
  // 每只成员已选招式的英文展示名（按成员下标记，防重名成员串位）
  const pickedMoves: Array<{ memberIdx: number; moveEn: string }> = []
  for (const p of pickers) {
    const form = currentForm(p.state.detail, p.state.formKey)
    if (p.state.detail && form) {
      const memberIdx = members.length
      members.push({ nameZh: p.state.detail.nameZh ?? p.state.detail.nameEn, types: form.types })
      for (const mv of p.state.moves) {
        if (mv) pickedMoves.push({ memberIdx, moveEn: mv })
      }
    }
  }
  return { members, pickedMoves }
}

/** 覆盖计算 + 渲染 HTML（打击面/联防两张表，共用同一套公式与文案；
 * 盲点面板与队伍编辑的实时覆盖块都走这里；isCurrent 变旧时返回 null）。 */
export async function buildCoverageHtml(
  input: {
    members: CoverageMember[]
    pickedMoves: Array<{ memberIdx: number; moveEn: string }>
  },
  isCurrent: () => boolean,
): Promise<string | null> {
  const { members, pickedMoves } = input
  if (members.length === 0) {
    return '<p class="calc-note">先在上方加入至少一只宝可梦。</p>'
  }
  // 防守端（联防）：同步算，不依赖招式
  const rows = teamCoverage(members).sort((x, y) => y.maxMult - x.maxMult)
  const quad = rows.filter((r) => r.maxMult >= 4)
  const allWeak = rows.filter((r) => r.allWeak)
  // 进攻端（打击面）：招式属性要查招式详情（带缓存），失败的招式跳过
  const offenseMembers: OffenseMember[] = members.map((m) => ({ nameZh: m.nameZh, moves: [] }))
  if (pickedMoves.length > 0) {
    const resolved = await Promise.all(
      pickedMoves.map(async (pm) => {
        try {
          const d = await getMoveDetail(pm.moveEn)
          return { memberIdx: pm.memberIdx, type: d.type, label: d.nameZh ?? d.nameEn }
        } catch {
          return null
        }
      }),
    )
    for (const r of resolved) {
      if (r) offenseMembers[r.memberIdx]?.moves.push({ type: r.type, label: r.label })
    }
  }
  if (!isCurrent()) return null // 已有更新的渲染，丢弃本次结果
  const offRows = teamOffense(offenseMembers).sort((x, y) => y.maxMult - x.maxMult)
  const holes = offRows.filter((r) => r.maxMult <= 1)
  const hasMoves = pickedMoves.length > 0
  return `
    <h3 class="calc-cov-title">打击面（进攻端）</h3>
    ${
      !hasMoves
        ? '<p class="calc-note">先给队伍成员选招式，才能算打击面。</p>'
        : `
    ${holes.length > 0 ? `<div class="calc-result"><strong>打击漏洞：</strong>以下属性队伍打不出克制（最高只有 ×1 及以下）：${holes.map((r) => TYPE_ZH[r.defType] ?? r.defType).join('、')}。请补相应属性的招式。</div>` : '<div class="calc-result">全属性都能打出克制，打击面没有漏洞。</div>'}
    <table class="calc-coverage-table">
      <thead><tr><th>防守属性</th><th style="text-align:center">最高倍率</th><th>打出该倍率的招式</th></tr></thead>
      <tbody>
        ${offRows
          .map(
            (r) => `
          <tr class="${r.maxMult <= 1 ? 'hole' : ''}">
            <td>${typePillHtml(r.defType)}</td>
            <td class="mult">×${r.maxMult}</td>
            <td>${r.bestMoves.length ? esc(r.bestMoves.join('、')) : '—'}</td>
          </tr>`,
          )
          .join('')}
      </tbody>
    </table>`
    }
    <h3 class="calc-cov-title">联防（防守端）</h3>
    ${quad.length > 0 ? `<div class="calc-result"><strong>最高 ×4！</strong> 以下攻击属性能对队内某只造成 4 倍伤害：${quad.map((r) => `${TYPE_ZH[r.attackType] ?? r.attackType}（${esc(r.worstMembers.join('、'))}）`).join('、')}。请优先补联防。</div>` : '<div class="calc-result">没有 ×4 弱点，联防底子不错。</div>'}
    ${allWeak.length > 0 ? `<p class="calc-note" style="margin-top:8px">全队弱点（全员都被 ≥2 倍克制）：${allWeak.map((r) => TYPE_ZH[r.attackType] ?? r.attackType).join('、')}。</p>` : ''}
    <table class="calc-coverage-table">
      <thead><tr><th>攻击属性</th><th style="text-align:center">最高倍率</th></tr></thead>
      <tbody>
        ${rows
          .map(
            (r) => `
          <tr class="${r.maxMult >= 4 ? 'quad' : ''}">
            <td>${typePillHtml(r.attackType)}</td>
            <td class="mult">×${r.maxMult}</td>
          </tr>`,
          )
          .join('')}
      </tbody>
    </table>`
}

/* ------------------------------------------------------------------ */
/* 主挂载                                                                */
/* ------------------------------------------------------------------ */

export function mountCalculator(el: HTMLElement): void {
  el.innerHTML = `
    <section class="card">
      <h2>计算器</h2>
      <div class="calc-subnav" style="margin-top:12px">
        <button type="button" data-panel="damage"><img class="calc-tool-icon" src="${itemSpriteUrl('x-attack')}" alt="" loading="lazy" decoding="async" onerror="this.style.display='none'">伤害计算</button>
        <button type="button" data-panel="stats" class="secondary"><img class="calc-tool-icon" src="${itemSpriteUrl('rare-candy')}" alt="" loading="lazy" decoding="async" onerror="this.style.display='none'">能力值</button>
        <button type="button" data-panel="speed" class="secondary"><img class="calc-tool-icon" src="${itemSpriteUrl('x-speed')}" alt="" loading="lazy" decoding="async" onerror="this.style.display='none'">速度线</button>
        <button type="button" data-panel="compare" class="secondary"><img class="calc-tool-icon" src="${itemSpriteUrl('x-sp-atk')}" alt="" loading="lazy" decoding="async" onerror="this.style.display='none'">数据对比</button>
        <button type="button" data-panel="coverage" class="secondary"><img class="calc-tool-icon" src="${itemSpriteUrl('expert-belt')}" alt="" loading="lazy" decoding="async" onerror="this.style.display='none'">盲点计算</button>
        <button type="button" data-panel="team" class="secondary"><img class="calc-tool-icon" src="${itemSpriteUrl('poke-ball')}" alt="" loading="lazy" decoding="async" onerror="this.style.display='none'">队伍编辑</button>
      </div>
    </section>
    <div id="calcPanels" style="margin-top:12px"></div>
  `

  const panelsEl = el.querySelector('#calcPanels') as HTMLElement
  panelsEl.innerHTML = `
    <section class="card calc-panel" data-panel="damage"><h2>伤害计算</h2><div class="team-members team-members--2" id="dmgSides"></div><div id="dmgOptions"></div><div id="dmgResult"></div></section>
    <section class="card calc-panel" data-panel="stats" hidden><h2>能力值</h2><div class="team-members team-members--1"><div id="statsPicker"></div></div><div id="statsResult"></div></section>
    <section class="card calc-panel" data-panel="speed" hidden><h2>速度线</h2><div class="team-members team-members--1"><div id="speedPicker"></div></div><div id="speedResult"></div></section>
    <section class="card calc-panel" data-panel="compare" hidden><h2>数据对比</h2><div class="team-members team-members--2"><div id="cmpA"></div><div id="cmpB"></div></div><div id="cmpResult"></div></section>
    <section class="card calc-panel" data-panel="coverage" hidden><h2>打击联防盲点</h2><div class="team-members" id="covSlots"></div><div id="covResult"></div></section>
    <section class="calc-panel calc-panel--flat" data-panel="team" hidden><div id="teamPanelHost"><p class="calc-note">正在加载我的配队……</p></div></section>
  `

  el.querySelectorAll<HTMLButtonElement>('.calc-subnav button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.panel
      el.querySelectorAll<HTMLButtonElement>('.calc-subnav button').forEach((b) =>
        b.classList.toggle('secondary', b.dataset.panel !== target),
      )
      panelsEl.querySelectorAll<HTMLElement>('.calc-panel').forEach((p) => {
        p.hidden = p.dataset.panel !== target
      })
    })
  })

  /* ---------------- 伤害计算 ---------------- */

  const dmgSides = panelsEl.querySelector('#dmgSides') as HTMLElement
  const dmgOptionsEl = panelsEl.querySelector('#dmgOptions') as HTMLElement
  const dmgResultEl = panelsEl.querySelector('#dmgResult') as HTMLElement
  dmgSides.innerHTML = '<div id="dmgAtk"></div><div id="dmgDef"></div>'
  dmgOptionsEl.innerHTML = `
    <div class="calc-sides" style="margin-top:12px">
      <div class="calc-field"><label>天气</label>
        <select id="dmgWeather">
          <option value="">无天气</option>
          <option value="sun">晴天</option>
          <option value="rain">雨天</option>
          <option value="sand">沙暴</option>
          <option value="snow">雪天</option>
        </select>
      </div>
      <div class="calc-field"><label>其他倍率（特性 / 场地等，手动）</label>
        <input type="number" id="dmgOtherMult" value="1" min="0" step="0.1">
      </div>
      <div class="calc-field"><label>攻击方攻击等级</label>
        <select id="dmgAtkStage">${stageOptions()}</select>
      </div>
      <div class="calc-field"><label>防守方防御等级</label>
        <select id="dmgDefStage">${stageOptions()}</select>
      </div>
    </div>
    <div class="calc-checks">
      <label><input type="checkbox" id="dmgCrit"> 会心一击（×1.5）</label>
      <label><input type="checkbox" id="dmgBurn"> 灼伤（物理招式 ×0.5）</label>
      <label><input type="checkbox" id="dmgScreen"> 防守方开了光墙 / 反射壁</label>
      <label><input type="checkbox" id="dmgDoubles" checked> 双打（光墙/反射壁 ×2/3；单打 ×1/2）</label>
    </div>`

  function stageOptions(): string {
    return Object.keys(STAT_STAGE_MULT)
      .map((s) => `<option value="${s}" ${s === '0' ? 'selected' : ''}>${Number(s) >= 0 ? `+${s}` : s}</option>`)
      .join('')
  }

  let atkMoveDetail: MoveDetail | null = null
  let atkChampionsMoves = new Set<string>()
  let lastAtkMoveEn = ''
  /** 实战标注的赛季号：按接口解析（默认 9），解析到后重算一次结果。 */
  let currentSeason = FALLBACK_CURRENT_SEASON

  const atkPicker = createPicker(dmgSides.querySelector('#dmgAtk') as HTMLElement, {
    title: '攻击方',
    showNature: true,
    showPoints: true,
    showItem: true,
    showAbility: true,
    moveSlots: 1,
    onChange: () => void recomputeDamage(),
  })
  const defPicker = createPicker(dmgSides.querySelector('#dmgDef') as HTMLElement, {
    title: '防守方',
    showNature: true,
    showPoints: true,
    showItem: true,
    showAbility: false,
    moveSlots: 0,
    onChange: () => void recomputeDamage(),
  })

  for (const id of ['dmgWeather', 'dmgOtherMult', 'dmgAtkStage', 'dmgDefStage', 'dmgCrit', 'dmgBurn', 'dmgScreen', 'dmgDoubles']) {
    const node = dmgOptionsEl.querySelector(`#${id}`) as HTMLElement | null
    node?.addEventListener('input', () => void recomputeDamage())
    node?.addEventListener('change', () => void recomputeDamage())
  }

  void getCurrentSeason().then((n) => {
    currentSeason = n
    if (el.isConnected && atkPicker.state.detail && atkPicker.state.moves[0]) void recomputeDamage()
  })

  function itemAttackMult(itemEn: string, category: string, eff: number): { statMult: number; dmgMult: number } {
    const it = HELD_ITEMS.find((x) => x.en === itemEn)
    if (!it) return { statMult: 1, dmgMult: 1 }
    if (it.kind === 'atk-mult' && category === 'physical') return { statMult: it.mult, dmgMult: 1 }
    if (it.kind === 'spa-mult' && category === 'special') return { statMult: it.mult, dmgMult: 1 }
    if (it.kind === 'damage-mult') {
      if (it.en === 'Expert Belt') return { statMult: 1, dmgMult: eff > 1 ? it.mult : 1 }
      if (it.en === 'Muscle Band' && category === 'physical') return { statMult: 1, dmgMult: it.mult }
      if (it.en === 'Wise Glasses' && category === 'special') return { statMult: 1, dmgMult: it.mult }
      if (it.en === 'Life Orb') return { statMult: 1, dmgMult: it.mult }
    }
    return { statMult: 1, dmgMult: 1 }
  }

  async function recomputeDamage(): Promise<void> {
    const atk = atkPicker.state
    const def = defPicker.state
    const atkForm = currentForm(atk.detail, atk.formKey)
    const defForm = currentForm(def.detail, def.formKey)
    if (!atk.detail || !atkForm || !def.detail || !defForm) {
      dmgResultEl.innerHTML = '<p class="calc-note" style="margin-top:12px">请先在上方选好攻击方与防守方宝可梦。</p>'
      return
    }
    const moveEn = atk.moves[0]
    if (!moveEn) {
      dmgResultEl.innerHTML = '<p class="calc-note" style="margin-top:12px">请在攻击方选一个招式（只列出其习得表里的招式）。</p>'
      return
    }
    // 攻击方换了宝可梦时，重新拉当前赛季实战招式用于合法性标注
    const slug = atk.speciesSlug || toSlug(atk.detail.nameEn)
    if (slug && slug !== lastAtkMoveEn) {
      lastAtkMoveEn = slug
      void fetchChampionsMoves(slug).then((r) => {
        atkChampionsMoves = r.moves
        void recomputeDamage()
      })
    }
    if (!atkMoveDetail || atkMoveDetail.nameEn !== moveEn) {
      dmgResultEl.innerHTML = '<p class="calc-note" style="margin-top:12px">正在加载招式数据…</p>'
      try {
        atkMoveDetail = await getMoveDetail(moveEn)
      } catch (e) {
        dmgResultEl.innerHTML = `<p class="calc-error">招式数据加载失败：${esc(e instanceof Error ? e.message : String(e))}</p>`
        return
      }
    }
    const move = atkMoveDetail
    if (move.category === 'status' || move.power === null) {
      dmgResultEl.innerHTML = `<div class="calc-result"><strong>${esc(move.nameZh ?? move.nameEn)}</strong> 是变化招式（或无固定威力），不计算伤害。</div>`
      return
    }
    const atkStats = calcStats(atkForm.baseStats, atk.points, atk.natureEn)
    const defStats = calcStats(defForm.baseStats, def.points, def.natureEn)
    const eff = typeEffectiveness(move.type, defForm.types)
    const isPhysical = move.category === 'physical'
    const { statMult, dmgMult } = itemAttackMult(atk.itemEn, move.category, eff)
    const attackStat = Math.floor((isPhysical ? atkStats.atk : atkStats.spa) * statMult)
    let defenseStat = isPhysical ? defStats.def : defStats.spd
    if (def.itemEn === 'Assault Vest' && !isPhysical) defenseStat = Math.floor(defenseStat * 1.5)
    const weather = (dmgOptionsEl.querySelector('#dmgWeather') as HTMLSelectElement).value
    let weatherMult = 1
    if (weather === 'sun') weatherMult = move.type === 'fire' ? 1.5 : move.type === 'water' ? 0.5 : 1
    if (weather === 'rain') weatherMult = move.type === 'water' ? 1.5 : move.type === 'fire' ? 0.5 : 1
    const screenOn = (dmgOptionsEl.querySelector('#dmgScreen') as HTMLInputElement).checked
    const doubles = (dmgOptionsEl.querySelector('#dmgDoubles') as HTMLInputElement).checked
    const screenMult = screenOn ? (doubles ? 2 / 3 : 0.5) : 1
    const otherMult =
      Number((dmgOptionsEl.querySelector('#dmgOtherMult') as HTMLInputElement).value) || 1
    const result = calcDamage({
      attackStat,
      defenseStat,
      power: move.power,
      defenderHp: defStats.hp,
      stab: atkForm.types.includes(move.type),
      effectiveness: eff,
      crit: (dmgOptionsEl.querySelector('#dmgCrit') as HTMLInputElement).checked,
      burn: (dmgOptionsEl.querySelector('#dmgBurn') as HTMLInputElement).checked && isPhysical,
      weatherMult,
      itemMult: dmgMult,
      otherMult: screenMult * otherMult,
      attackStage: Number((dmgOptionsEl.querySelector('#dmgAtkStage') as HTMLSelectElement).value),
      defenseStage: Number((dmgOptionsEl.querySelector('#dmgDefStage') as HTMLSelectElement).value),
    })
    const legality = moveLegality(move.nameEn, atkChampionsMoves, currentSeason)
    const effText =
      eff === 0 ? '无效（×0）' : eff === 0.25 ? '效果微弱 ×0.25' : eff === 0.5 ? '效果不好 ×0.5' : eff === 1 ? '效果一般 ×1' : eff === 2 ? '效果绝佳 ×2' : '效果绝佳 ×4'
    dmgResultEl.innerHTML = `
      <div class="calc-result">
        <div><strong>${esc(atk.detail.nameZh ?? atk.detail.nameEn)}</strong> 的 <strong>${esc(move.nameZh ?? move.nameEn)}</strong> 打 <strong>${esc(def.detail.nameZh ?? def.detail.nameEn)}</strong>
          <span class="calc-badge ${legality.status === 'battle-verified' ? 'verified' : legality.status === 'core-listed' ? 'core' : 'unverified'}">${esc(legality.label)}</span>
        </div>
        <div class="calc-damage-big" style="margin-top:8px">${result.min} – ${result.max}</div>
        <div class="calc-damage-sub">占防守方 HP ${result.minPct}% – ${result.maxPct}%（防守方 HP ${defStats.hp}）· ${effText}${atkForm.types.includes(move.type) ? ' · 本系加成 ×1.5' : ''}</div>
        <div style="margin-top:8px"><span class="calc-ko ${result.hitsToKo === 1 ? 'green' : 'gray'}">${result.hitsToKo === null ? '无法造成伤害（属性无效）' : result.hitsToKo === 1 ? '可一击击败' : `约 ${result.hitsToKo} 次攻击击败`}</span></div>
        ${move.power !== null ? `<div class="calc-damage-sub">威力 ${move.power} · ${isPhysical ? '物理' : '特殊'} · ${TYPE_ZH[move.type] ?? move.type}属性 · 命中 ${move.accuracy ?? '—'} · 优先度 ${move.priority >= 0 ? `+${move.priority}` : move.priority}</div>` : ''}
      </div>`
  }

  /* ---------------- 能力值 ---------------- */

  const statsResultEl = panelsEl.querySelector('#statsResult') as HTMLElement
  const statsPicker = createPicker(panelsEl.querySelector('#statsPicker') as HTMLElement, {
    title: '宝可梦',
    showNature: true,
    showPoints: true,
    showItem: true,
    showAbility: false,
    moveSlots: 0,
    onChange: renderStats,
  })

  function renderStats(): void {
    const s = statsPicker.state
    const form = currentForm(s.detail, s.formKey)
    if (!s.detail || !form) {
      statsResultEl.innerHTML = ''
      return
    }
    const errors = validatePoints(s.points)
    const final = calcStats(form.baseStats, s.points, s.natureEn)
    // 道具对最终能力值的直接修正（专爱系列 / 突击背心；进化奇石需未进化，暂不自动算）
    let speNote = ''
    let atkNote = ''
    let spaNote = ''
    let spdNote = ''
    let spe = final.spe
    let atk = final.atk
    let spa = final.spa
    let spd = final.spd
    if (s.itemEn === 'Choice Scarf') { spe = Math.floor(spe * 1.5); speNote = '（专爱围巾 ×1.5）' }
    if (s.itemEn === 'Choice Band') { atk = Math.floor(atk * 1.5); atkNote = '（专爱头带 ×1.5）' }
    if (s.itemEn === 'Choice Specs') { spa = Math.floor(spa * 1.5); spaNote = '（专爱眼镜 ×1.5）' }
    if (s.itemEn === 'Assault Vest') { spd = Math.floor(spd * 1.5); spdNote = '（突击背心 ×1.5）' }
    const rows: Array<[string, number, number, string]> = [
      ['HP', form.baseStats.hp, final.hp, ''],
      ['攻击', form.baseStats.atk, atk, atkNote],
      ['防御', form.baseStats.def, final.def, ''],
      ['特攻', form.baseStats.spa, spa, spaNote],
      ['特防', form.baseStats.spd, spd, spdNote],
      ['速度', form.baseStats.spe, spe, speNote],
    ]
    statsResultEl.innerHTML = `
      <table class="calc-stat-table">
        <thead><tr><th>能力</th><th>种族值</th><th>点数</th><th>最终值</th></tr></thead>
        <tbody>
          ${rows
            .map(
              ([label, base, value, note], i) => `
            <tr><td>${label}</td><td>${base}</td><td>${s.points[STAT_LABELS[i][0]]}</td>
            <td><strong>${value}</strong> ${note ? `<span class="calc-note">${esc(note)}</span>` : ''}</td></tr>`,
            )
            .join('')}
        </tbody>
      </table>
      ${errors.length > 0 ? `<p class="calc-error" style="margin-top:8px">${errors.map(esc).join('；')}</p>` : `<p class="calc-note" style="margin-top:8px">点数合计 ${pointsTotal(s.points)} / 66。性格：${esc(s.natureEn)}。</p>`}
      <button type="button" class="secondary" id="statsExample">填入自验示例（轰擂金刚猩）</button>`
    const exBtn = statsResultEl.querySelector('#statsExample') as HTMLButtonElement
    exBtn.addEventListener('click', () => {
      statsPicker.state.points = { hp: 32, atk: 32, def: 0, spa: 0, spd: 0, spe: 2 }
      statsPicker.state.natureEn = 'Adamant'
      void statsPicker.selectSpecies(812) // 轰擂金刚猩
    })
  }

  /* ---------------- 速度线 ---------------- */

  const speedResultEl = panelsEl.querySelector('#speedResult') as HTMLElement
  const speedPicker = createPicker(panelsEl.querySelector('#speedPicker') as HTMLElement, {
    title: '宝可梦',
    showNature: true,
    showPoints: true,
    showItem: false,
    showAbility: false,
    moveSlots: 0,
    onChange: renderSpeed,
  })

  function renderSpeed(): void {
    const s = speedPicker.state
    const form = currentForm(s.detail, s.formKey)
    if (!s.detail || !form) {
      speedResultEl.innerHTML = ''
      return
    }
    const natureMult =
      NATURES.find((n) => n.en === s.natureEn)?.plus === 'spe'
        ? 1.1
        : NATURES.find((n) => n.en === s.natureEn)?.minus === 'spe'
          ? 0.9
          : 1
    const mySpeed = calcSpeed(form.baseStats.spe, s.points.spe, natureMult)
    const targets = [100, 110, 120, 130, 140, 150, 160, 180, 200]
    speedResultEl.innerHTML = `
      <div class="calc-result">
        <div>当前速度：<strong>${mySpeed}</strong>（种族 ${form.baseStats.spe} · 速度点数 ${s.points.spe} · 性格倍率 ×${natureMult}）</div>
        <table class="calc-stat-table">
          <thead><tr><th>想超过的目标速度</th><th>加速性格需点数</th><th>中性需点数</th><th>减速性格需点数</th></tr></thead>
          <tbody>
            ${targets
              .map((t) => {
                const a = pointsToOutspeed(t, form.baseStats.spe, 1.1)
                const b = pointsToOutspeed(t, form.baseStats.spe, 1)
                const c = pointsToOutspeed(t, form.baseStats.spe, 0.9)
                const cell = (v: number | null): string => (v === null ? '超不出' : String(v))
                return `<tr><td>${t}</td><td>${cell(a)}</td><td>${cell(b)}</td><td>${cell(c)}</td></tr>`
              })
              .join('')}
          </tbody>
        </table>
      </div>`
  }

  /* ---------------- 数据对比 ---------------- */

  const cmpResultEl = panelsEl.querySelector('#cmpResult') as HTMLElement
  const cmpA = createPicker(panelsEl.querySelector('#cmpA') as HTMLElement, {
    title: '宝可梦 A',
    showNature: true,
    showPoints: true,
    showItem: false,
    showAbility: false,
    moveSlots: 0,
    onChange: renderCompare,
  })
  const cmpB = createPicker(panelsEl.querySelector('#cmpB') as HTMLElement, {
    title: '宝可梦 B',
    showNature: true,
    showPoints: true,
    showItem: false,
    showAbility: false,
    moveSlots: 0,
    onChange: renderCompare,
  })

  function renderCompare(): void {
    const a = cmpA.state
    const b = cmpB.state
    const fa = currentForm(a.detail, a.formKey)
    const fb = currentForm(b.detail, b.formKey)
    if (!a.detail || !fa || !b.detail || !fb) {
      cmpResultEl.innerHTML = '<p class="calc-note">请先选好 A、B 两只宝可梦。</p>'
      return
    }
    const sa = calcStats(fa.baseStats, a.points, a.natureEn)
    const sb = calcStats(fb.baseStats, b.points, b.natureEn)
    const maxBase = 180
    const aName = a.detail.nameZh ?? a.detail.nameEn
    const bName = b.detail.nameZh ?? b.detail.nameEn
    const matchup = (atkTypes: string[], defTypes: string[]): string =>
      atkTypes
        .map((t) => `${TYPE_ZH[t] ?? t} ×${typeEffectiveness(t, defTypes)}`)
        .join('、')
    cmpResultEl.innerHTML = `
      <table class="calc-stat-table">
        <thead><tr><th>能力</th><th>${esc(aName)} 种族 / 最终</th><th></th><th>${esc(bName)} 种族 / 最终</th></tr></thead>
        <tbody>
          ${STAT_LABELS.map(([k, label]) => {
            const baseA = fa.baseStats[k]
            const baseB = fb.baseStats[k]
            const finA = sa[k]
            const finB = sb[k]
            return `<tr><td>${label}</td>
              <td>${baseA} / <strong>${finA}</strong> <span class="calc-bar" style="width:${Math.round((finA / maxBase) * 60)}px"></span></td>
              <td>${finA > finB ? '＞' : finA < finB ? '＜' : '='}</td>
              <td>${baseB} / <strong>${finB}</strong> <span class="calc-bar" style="width:${Math.round((finB / maxBase) * 60)}px"></span></td></tr>`
          }).join('')}
        </tbody>
      </table>
      <p class="calc-note" style="margin-top:8px">属性克制：${esc(aName)} 打 ${esc(bName)}：${esc(matchup(fa.types, fb.types))}；${esc(bName)} 打 ${esc(aName)}：${esc(matchup(fb.types, fa.types))}。</p>`
  }

  /* ---------------- 打击联防盲点 ---------------- */

  const covSlotsEl = panelsEl.querySelector('#covSlots') as HTMLElement
  const covResultEl = panelsEl.querySelector('#covResult') as HTMLElement
  const covPickers: Array<ReturnType<typeof createPicker>> = []
  for (let i = 0; i < 6; i++) {
    const slot = document.createElement('div')
    slot.id = `covSlot${i}`
    covSlotsEl.appendChild(slot)
    covPickers.push(
      createPicker(slot, {
        title: `队伍成员 ${i + 1}`,
        showNature: false,
        showPoints: false,
        showItem: false,
        showAbility: false,
        moveSlots: 4,
        onChange: renderCoverage,
      }),
    )
  }

  /** 从一组选择器里取覆盖计算的输入：成员（属性）+ 每只已选招式。 */

  let covGen = 0
  async function renderCoverage(): Promise<void> {
    const gen = ++covGen
    const html = await buildCoverageHtml(gatherCoverageInput(covPickers), () => gen === covGen)
    if (html === null) return
    covResultEl.innerHTML = html
  }

  /* ---------------- 队伍编辑（= 我的配队） ---------------- */
  // 计算器不再自己养一套不存档的六格编辑器；队伍编辑面板就是“我的配队”
  // （16 槽位 localStorage 存档）。my-teams.ts 静态 import calculator.ts，
  // 这里用动态 import 挂载，避免循环引用。
  const teamHost = panelsEl.querySelector('#teamPanelHost') as HTMLElement
  void import('./my-teams')
    .then(({ mountMyTeams }) => {
      if (!teamHost.isConnected) return
      mountMyTeams(teamHost)
    })
    .catch(() => {
      teamHost.innerHTML = '<p class="calc-error">我的配队加载失败，请重新打开计算器。</p>'
    })

  // 初始渲染
  void recomputeDamage()
}
