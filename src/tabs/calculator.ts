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
  speedTierBand,
  speedTiers,
  teamCoverage,
  teamOffense,
  validatePoints,
  SPEED_TIER_BANDS,
  type CoverageMember,
  type DamageResult,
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
  getSeedMoveDetail,
  dexArtworkUrl,
  displayMoveName,
  itemSpriteUrl,
  knownZhName,
  loadSeedMoveDetails,
  searchSpeciesCandidates,
  toSlug,
  type DexDetail,
  type DexFormData,
  type MoveDetail,
} from '../lib/pokeapi'
import allSpeciesNamesUrl from '../data/seed/all-species-names.json?url'
import { loadChampionsLearnsets } from '../lib/champions-learnsets'
import { fetchUsageDetail } from '../lib/api'
import { POINTS_PRESETS } from '../lib/points-presets'
import { CHAMPIONS_ITEMS, TYPE_BOOST_ITEMS } from '../lib/champions-items'
import { bestNameTier, isLatinQuery, matchSourceTiers, type NameMatchTiers } from '../lib/search'
import {
  COMPARE_COLOR_A,
  COMPARE_COLOR_B,
  compareBarSvg,
  compareRadarSvg,
} from '../lib/compare-charts'
import { FALLBACK_CURRENT_SEASON, getCurrentSeason } from '../lib/season'
import { loadSeedNames } from '../lib/names'
import { bindComposingSearch } from '../lib/composition'
import { HD_BALL_URL } from '../lib/team-sprites'
import { makeOverlay } from '../more'
import type { EffortPoints, UsageEntry } from '../lib/types'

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
  /** 闪光显示开关（只影响格子/弹层里的图，不进队伍数据）。 */
  shiny: boolean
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
  /**
   * “一键填热门”按钮（只给我的配队编辑器开）：按该宝可梦使用率最高的
   * 一套配置一次填满性格/道具/特性/招式/能力点；getFormat 告诉它按
   * 双打还是单打取数据。不传时不显示按钮。
   */
  showFillPopular?: boolean
  /**
   * 选定宝可梦后自动填最常见配置（只给伤害计算的攻防两方开，v1.3.5，
   * AG 反馈：对战中没默认配置就没法短时间计算）：性格/道具/特性/
   * 能力点/招式按使用率最高的一套填，用户再微调；伤害计算的招式
   * 只取有伤害的（守住等变化招式不进默认招式槽）。没有数据的不填、
   * 不编造。
   */
  autoFillPopular?: boolean
  /**
   * 选定宝可梦后自动填最常见性格 + 速度努力（只给速度线开，v1.3.6）：
   * 与 autoFillPopular 同一数据源（usage.json 最常见配置、同一份缓存），
   * 但速度线只用性格与速度点数，不填道具/特性/其他点数/招式。
   * 没有数据的不填、不编造。
   */
  autoFillSpeed?: boolean
  getFormat?: () => 'double' | 'single'
  /**
   * 格子样式：默认 'chip'（只有图/灰白球，占位小格）；'card'（伤害计算用：
   * 选了显示大图 + 名字，没选显示小一号的球 + “选择宝可梦”）。
   */
  cellCard?: boolean
  /**
   * 卡片格子顶部的角标（联防盲点用：“队伍成员 1”～“队伍成员 6”），
   * 让六个槽位一眼分得清；不传时不显示。
   */
  cellTag?: string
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
/** visualViewport 变化监听（resize/scroll 共用，带键盘动画结束后的补跑）。 */
let sheetViewportHandler: (() => void) | null = null
/** 键盘动画结束后的补跑定时器。 */
let sheetViewportSettleTimer: number | undefined
/** 当前正在搜的查询串（含组字中的拼音），见 src/lib/composition.ts。 */
let sheetLiveQuery = ''

/**
 * 把弹层里的输入框滚到可见区上方（v1.3.5，AG 反馈：搜招式时键盘盖住预选项）。
 * 根因：旧的 scrollIntoView({ block: 'nearest' }) 只把输入框滚到可见区
 * 底缘，输入框下面的下拉框 / 预选列表就还藏在键盘后面。改为按 sheet
 * 直接算 scrollTop：输入框顶部留 12px，下方至少留 180px 给预选列表
 * （约 4 行）；已满足条件的不动，避免反复横跳。
 */
function ensureFieldVisible(field: HTMLElement): void {
  const sheet = sheetOverlay?.querySelector('.calc-sheet') as HTMLElement | null
  if (!sheet || !sheetOverlay?.contains(field)) return
  const sheetRect = sheet.getBoundingClientRect()
  const fieldRect = field.getBoundingClientRect()
  const top = fieldRect.top - sheetRect.top + sheet.scrollTop
  const fieldBottom = top + fieldRect.height
  const visibleTop = sheet.scrollTop
  const visibleBottom = sheet.scrollTop + sheet.clientHeight
  if (top - 12 < visibleTop || fieldBottom + 180 > visibleBottom) {
    sheet.scrollTop = Math.max(0, top - 12)
  }
}

function closePickerSheet(): void {
  const p = sheetPicker
  sheetPicker = null
  if (sheetKeyHandler) {
    document.removeEventListener('keydown', sheetKeyHandler)
    sheetKeyHandler = null
  }
  if (sheetViewportSync) {
    const vv = window.visualViewport
    if (vv && sheetViewportHandler) {
      vv.removeEventListener('resize', sheetViewportHandler)
      vv.removeEventListener('scroll', sheetViewportHandler)
    }
    sheetViewportSync = null
    sheetViewportHandler = null
  }
  window.clearTimeout(sheetViewportSettleTimer)
  sheetViewportSettleTimer = undefined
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
    const results = await searchSpeciesCandidates(q, 30)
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
        if (sheetViewportHandler) {
          vv.removeEventListener('resize', sheetViewportHandler)
          vv.removeEventListener('scroll', sheetViewportHandler)
          sheetViewportHandler = null
        }
        sheetViewportSync = null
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
      // 键盘弹起/收起后，把当前焦点输入框滚回可见区（键盘上方）；
      // 弹层高度已按可见高度设死，sheet 内滚动就够，不用再算位置。
      // 注意：这里不用 scrollIntoView({ block: 'nearest' })——它只把
      // 输入框滚到可见区底缘，下面的预选列表还藏在键盘后面（AG 反馈的
      // 根因）；ensureFieldVisible 会给预选列表留 180px。
      const ae = document.activeElement as HTMLElement | null
      if (
        ae &&
        sheetOverlay.contains(ae) &&
        (ae instanceof HTMLInputElement || ae instanceof HTMLSelectElement || ae instanceof HTMLTextAreaElement)
      ) {
        ensureFieldVisible(ae)
      }
    }
    sheetViewportSync()
    // resize/scroll 时同步一次；iOS 键盘动画约 300ms，resize 可能在动画
    // 中途带着中间值先触发一次，动画结束后再补跑一次才算稳。
    sheetViewportHandler = () => {
      sheetViewportSync?.()
      window.clearTimeout(sheetViewportSettleTimer)
      sheetViewportSettleTimer = window.setTimeout(() => sheetViewportSync?.(), 350)
    }
    vv.addEventListener('resize', sheetViewportHandler)
    vv.addEventListener('scroll', sheetViewportHandler)
  }
  // 点进哪个输入框，就把它滚到可见区（键盘上方）：focusin 冒泡，全部计算器
  // 面板共用这一个弹层，一处就够；检索框在吸顶头里本来就在视野内，滚了也没动。
  overlay.addEventListener('focusin', (e) => {
    const t = e.target as HTMLElement | null
    if (
      !t ||
      !(t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement)
    )
      return
    window.setTimeout(() => {
      if (t.isConnected) ensureFieldVisible(t)
    }, 60)
  })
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

/** 道具说明行：先找手写倍率表（HELD_ITEMS）的描述，没有的用种子风味说明。 */
function itemDescFor(en: string): string {
  if (!en) return '—'
  return (
    HELD_ITEMS.find((x) => x.en === en)?.desc ??
    CHAMPIONS_ITEMS.find((x) => x.en === en)?.flavor ??
    ''
  )
}

/**
 * 道具下拉的选项：宝冠军可带 92 项（种子派生，不含 Mega 石）+ 无道具。
 * 已保存的老队伍里若有不在 92 项内的道具（进化奇石 / 防尘护目镜等，
 * 种子里 champions=false），额外保留该项，避免存档值被悄悄丢掉。
 */
function itemOptionsFor(stateItemEn: string): Array<{ en: string; zh: string; pinyin: string; desc: string }> {
  const list = [
    { en: '', zh: '无道具', pinyin: '', desc: '—' },
    ...CHAMPIONS_ITEMS.map((it) => ({
      en: it.en,
      zh: it.zh,
      pinyin: it.pinyin,
      desc: HELD_ITEMS.find((x) => x.en === it.en)?.desc ?? it.flavor ?? '',
    })),
  ]
  if (stateItemEn && !list.some((x) => x.en === stateItemEn)) {
    const legacy = HELD_ITEMS.find((x) => x.en === stateItemEn)
    if (legacy) list.push({ en: legacy.en, zh: legacy.zh, pinyin: '', desc: legacy.desc })
  }
  return list
}

/** 道具是否可选进下拉框：92 项可带道具 + 老存档里遗留的手写表道具。 */
function isSelectableItem(en: string): boolean {
  return (
    en === '' ||
    CHAMPIONS_ITEMS.some((it) => it.en === en) ||
    HELD_ITEMS.some((it) => it.en === en)
  )
}

/**
 * 下拉筛选（v1.3.0 真机 bug 修复）：iOS Safari 的原生下拉不认 option.hidden，
 * 所以筛选时直接重建 <option>，只留匹配项；空选项（“— 招式 n —”/“无道具”）
 * 与已选项即使不匹配也保留，清空筛选恢复全部。重建只动 <option>，
 * select 自身的监听不动，不重绘弹层。匹配用图鉴搜索同一套
 * bestNameTier（中文名 / 英文名 / 拼音子序列）。
 *
 * 拼音优先（v1.3.5）：拉丁字母查询且有拼音命中时，拼音匹配的排前面、
 * 英文匹配的排后面；同组内按档位排，档位相同保持原顺序（招式按习得
 * 顺序、道具按原顺序）。空选项永远在最前，已选项不匹配时紧跟其后。
 */
function rebuildFilteredOptions(
  sel: HTMLSelectElement,
  all: Array<{ value: string; label: string; zh: string; en: string; pinyin?: string }>,
  query: string,
): void {
  const q = query.trim()
  const prev = sel.value
  let keep: Array<{ value: string; label: string; zh: string; en: string; pinyin?: string }>
  if (!q) {
    keep = all
  } else {
    const latin = isLatinQuery(q)
    const scored = all
      .filter((o) => o.value !== '' && o.value !== prev)
      .map((o) => ({ o, tiers: matchSourceTiers(q, o.zh, o.en, o.pinyin) }))
      .filter(({ tiers }) => tiers.zh >= 0 || tiers.en >= 0 || tiers.py >= 0)
    const pinyinFirst = latin && scored.some(({ tiers }) => tiers.py >= 0)
    const groupOf = (t: NameMatchTiers): number => (pinyinFirst && t.py >= 0 ? 0 : 1)
    const tierOf = (t: NameMatchTiers): number => {
      if (pinyinFirst && t.py >= 0) return t.py
      const hit = [t.zh, t.en, t.py].filter((x) => x >= 0)
      return hit.length ? Math.min(...hit) : 99
    }
    // 稳定排序：同组同档保持原顺序。
    scored.sort((a, b) => groupOf(a.tiers) - groupOf(b.tiers) || tierOf(a.tiers) - tierOf(b.tiers))
    const head = all.filter((o) => o.value === '')
    const cur = all.find((o) => o.value === prev && o.value !== '')
    if (cur && !scored.some(({ o }) => o.value === cur.value)) head.push(cur)
    keep = [...head, ...scored.map(({ o }) => o)]
  }
  sel.innerHTML = keep
    .map(
      (o) =>
        `<option value="${esc(o.value)}" data-zh="${esc(o.zh)}" data-pinyin="${esc(o.pinyin ?? '')}" ${o.value === prev ? 'selected' : ''}>${esc(o.label)}</option>`,
    )
    .join('')
  sel.value = prev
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
    shiny: false,
  }

  /** “一键填热门”的本选择器缓存：同一只 + 同一赛制不重复拉数据。 */
  let popularCache: { key: string; entry: UsageEntry } | null = null
  let popularLoading = false
  /** 刚选了新宝可梦：下一次 renderBody 时自动填最常见配置（只开 autoFillPopular 时）。 */
  let speciesJustChanged = false

  // 格子：已选显示图，未选显示灰白球占位。
  host.innerHTML = `<button type="button" class="member-chip calc-cell" aria-label="${esc(opts.title)}"></button>`
  const cellBtn = host.querySelector('.calc-cell') as HTMLButtonElement

  /** 表单容器：只在弹层为本选择器打开时才有值；关闭时收回，renderBody 直接返回。 */
  let bodyEl: HTMLElement | null = null

  function emit(): void {
    opts.onChange(state)
  }

  /** 当前形态要显示的图：闪光开着且该形态有闪光图时用闪光图，否则普通图。 */
  function currentArt(): { art: string; pixel: string } {
    const form = currentForm(state.detail, state.formKey)
    if (!form) return { art: '', pixel: '' }
    const shiny = state.shiny && form.hasShiny
    return {
      art: shiny ? form.shinySprite : form.sprite,
      pixel: shiny ? form.shinySpritePixel : form.spritePixel,
    }
  }

  function renderCell(): void {
    const detail = state.detail
    const form = detail ? currentForm(detail, state.formKey) : undefined
    cellBtn.classList.toggle('is-active', sheetPicker === api)
    cellBtn.classList.toggle('calc-cell--card', !!opts.cellCard)
    cellBtn.classList.toggle('has-mon', !!detail && !!form)
    const { art, pixel } = currentArt()
    const tag = opts.cellTag ? `<span class="calc-cell-tag">${esc(opts.cellTag)}</span>` : ''
    if (opts.cellCard) {
      if (!detail || !form) {
        cellBtn.innerHTML = `
        ${tag}<img class="calc-cell-ball" src="${HD_BALL_URL}" alt="" decoding="async">
        <span class="calc-cell-hint">选择宝可梦</span>`
        return
      }
      cellBtn.innerHTML = `
      ${tag}<img class="member-sprite" src="${art}" decoding="async" onerror="window.__dexImgFallback(this)"${pixel && pixel !== art ? ` data-full="${pixel}"` : ''} alt="${esc(detail.nameZh ?? detail.nameEn)}">
      <span class="calc-cell-name">${esc(detail.nameZh ?? detail.nameEn)}</span>`
      return
    }
    if (!detail || !form) {
      cellBtn.innerHTML = `
        <img class="member-sprite" src="${HD_BALL_URL}" alt="" decoding="async">`
      return
    }
    cellBtn.innerHTML = `
      <img class="member-sprite" src="${art}" decoding="async" onerror="window.__dexImgFallback(this)"${pixel && pixel !== art ? ` data-full="${pixel}"` : ''} alt="${esc(detail.nameZh ?? detail.nameEn)}">`
  }

  /** 只更新合计行（步进器/预设/手输共用）：不重绘整个弹层。 */
  function updatePointsTotal(): void {
    const totalEl = bodyEl?.querySelector('[data-points-total]') as HTMLElement | null
    if (!totalEl) return
    const total = pointsTotal(state.points)
    totalEl.textContent = `合计 ${total} / 66${total > 66 ? '（超出上限！）' : ''}`
    totalEl.classList.toggle('over', total > 66)
  }

  /** 只更新某一项的输入框显示值。 */
  function setPointInput(k: keyof EffortPoints): void {
    const input = bodyEl?.querySelector<HTMLInputElement>(`[data-point="${k}"]`)
    if (input) input.value = String(state.points[k])
  }

  /** 预设/填热门后：六项输入框 + 合计一起更新，不重绘弹层。 */
  function applyPointsToDom(): void {
    for (const [k] of STAT_LABELS) setPointInput(k)
    updatePointsTotal()
  }

  /** 闪光切换：只换格子图、弹层大图和按钮状态，不重绘弹层。 */
  function applyShinyToDom(): void {
    const { art, pixel } = currentArt()
    const headImg = bodyEl?.querySelector('.calc-picker-head img') as HTMLImageElement | null
    if (headImg && art) {
      headImg.src = art
      if (pixel && pixel !== art) headImg.setAttribute('data-full', pixel)
      else headImg.removeAttribute('data-full')
    }
    bodyEl
      ?.querySelector<HTMLButtonElement>('[data-shiny]')
      ?.classList.toggle('active', state.shiny)
    renderCell()
  }

  // 行内预选列表（道具 / 招式筛选框共用，v1.3.5）：输入后立即出、列表本身
  // 可滚动，点一下直接选上，不用再去原生下拉里翻。点选时先清筛选再设值，
  // 否则目标不在重建后的选项里、设不上。
  function renderInlineSuggest(
    box: HTMLElement | null,
    items: Array<{ value: string; label: string; sub?: string }>,
    onPick: (value: string) => void,
  ): void {
    if (!box) return
    if (items.length === 0) {
      box.hidden = true
      box.innerHTML = ''
      return
    }
    box.hidden = false
    box.innerHTML = items
      .map(
        (it) =>
          `<button type="button" data-value="${esc(it.value)}"><span>${esc(it.label)}</span>${it.sub ? `<span class="calc-suggest-sub">${esc(it.sub)}</span>` : ''}</button>`,
      )
      .join('')
    box.querySelectorAll<HTMLButtonElement>('button').forEach((btn) => {
      btn.addEventListener('click', () => onPick(btn.dataset.value ?? ''))
    })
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
    const { art, pixel } = currentArt()
    const SHINY_SVG =
      '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M9 7 L10 13 L16 14 L10 15 L9 21 L8 15 L2 14 L8 13 Z M16 4 L16.6 7.4 L20 8 L16.6 8.6 L16 12 L15.4 8.6 L12 8 L15.4 7.4 Z"/></svg>'
    const natureField = opts.showNature
      ? `<div class="calc-field"><label>性格</label>
            <select class="calc-nature">
              ${opts.optionalNatureAbility ? '<option value="">—</option>' : ''}
              ${NATURES.map(
                (n) =>
                  `<option value="${n.en}" ${n.en === state.natureEn ? 'selected' : ''}>${esc(n.zh)} ${n.en}${n.plus ? `（+${STAT_LABELS.find(([k]) => k === n.plus)?.[1] ?? ''} −${STAT_LABELS.find(([k]) => k === n.minus)?.[1] ?? ''}）` : '（中性）'}</option>`,
              ).join('')}
            </select></div>`
      : ''
    const abilityField = opts.showAbility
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
    body.innerHTML = `
      <div class="calc-picker-head" style="margin-top:10px">
        <img src="${art}" decoding="async" onerror="window.__dexImgFallback(this)"${pixel && pixel !== art ? ` data-full="${pixel}"` : ''} alt="${esc(detail.nameZh ?? detail.nameEn)}">
        <div>
          <div class="calc-picker-name">No.${detail.id} ${esc(detail.nameZh ?? detail.nameEn)}${form.isMega ? ' ★超级进化' : ''}</div>
          <div class="calc-picker-sub">${esc(detail.nameEn)} · ${form.types.map((t) => TYPE_ZH[t] ?? t).join(' / ')}</div>
          <div class="calc-picker-sub">种族值 ${form.baseStats.hp}/${form.baseStats.atk}/${form.baseStats.def}/${form.baseStats.spa}/${form.baseStats.spd}/${form.baseStats.spe}</div>
        </div>
      </div>
      ${
        detail.forms.length > 1 || form.hasShiny
          ? `<div class="calc-form-row">${detail.forms.length > 1
              ? detail.forms
                  .map(
                    (f) =>
                      `<button type="button" data-form="${esc(f.key)}" class="${f.key === form.key ? '' : 'secondary'}">${esc(f.labelZh)}</button>`,
                  )
                  .join('')
              : ''}${form.hasShiny ? `<button type="button" class="dex-shiny-btn ${state.shiny ? 'active' : ''}" data-shiny aria-label="闪光">${SHINY_SVG}</button>` : ''}</div>`
          : ''
      }
      ${
        opts.showFillPopular
          ? `<div class="calc-fill-row"><button type="button" class="calc-fill-popular" data-fill-popular>一键填热门</button></div>`
          : ''
      }
      ${natureField || abilityField ? `<div class="calc-fields-2col">${natureField}${abilityField}</div>` : ''}
      ${
        opts.showItem
          ? `<div class="calc-field"><label>道具</label>
            <input type="search" class="calc-item-filter" placeholder="搜索道具" aria-label="搜索道具">
            <div class="calc-inline-suggest" data-item-suggest hidden></div>
            <select class="calc-item">
              ${itemOptionsFor(state.itemEn).map(
                (it) => `<option value="${esc(it.en)}" data-zh="${esc(it.zh)}" data-pinyin="${esc(it.pinyin)}" ${it.en === state.itemEn ? 'selected' : ''}>${esc(it.zh)}${it.en && it.en !== it.zh ? ` ${esc(it.en)}` : ''}</option>`,
              ).join('')}
            </select>
            <div class="calc-hint" data-item-desc></div></div>`
          : ''
      }
      ${
        opts.showPoints
          ? `<div class="calc-points">
              <div class="calc-points-grid">
                ${STAT_LABELS.map(
                  ([k, label]) => `
                  <div class="calc-point-row">
                    <span class="calc-point-label">${label}</span>
                    <button type="button" class="calc-step" data-step="${k}|-1" aria-label="${label}减 1">−</button>
                    <input type="number" min="0" max="32" step="1" inputmode="numeric" value="${state.points[k]}" data-point="${k}" aria-label="${label}点数">
                    <button type="button" class="calc-step" data-step="${k}|1" aria-label="${label}加 1">＋</button>
                  </div>`,
                ).join('')}
              </div>
              <div class="calc-points-presets">
                ${POINTS_PRESETS.map(
                  (p, i) => `<button type="button" class="secondary calc-preset" data-preset="${i}">${p.label}</button>`,
                ).join('')}
              </div>
              <div class="calc-points-total" data-points-total>合计 ${pointsTotal(state.points)} / 66</div>
            </div>`
          : ''
      }
      ${
        opts.moveSlots > 0
          ? `<div class="calc-field"><label>招式（只列出该宝可梦主系列习得表里的招式）</label>
            <input type="search" class="calc-move-filter" placeholder="筛选招式…" aria-label="筛选招式">
            <div class="calc-inline-suggest" data-move-suggest hidden></div>
            <div class="calc-moves-grid">
            ${state.moves
              .map(
                (_, i) => `
              <div class="calc-move-row">
                <select class="calc-move" data-slot="${i}">
                  <option value="">— 招式 ${i + 1} —</option>
                  ${moves
                    .map(
                      (m) =>
                        `<option value="${esc(m.en)}" data-zh="${esc(m.zh ?? '')}" ${m.en === state.moves[i] ? 'selected' : ''}>${esc(m.zh ?? m.en)}${m.zh ? ` ${esc(m.en)}` : ''}</option>`,
                    )
                    .join('')}
                </select>
                <button type="button" class="secondary calc-move-detail-toggle" data-move-toggle="${i}" ${state.moves[i] ? '' : 'hidden'}>详情 ▾</button>
              </div>
              <div class="calc-move-detail" data-move-detail="${i}" hidden></div>`,
              )
              .join('')}
            </div>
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
        // 新形态没有闪光图时自动回落普通（与图鉴详情页同一规则）。
        if (nextForm && !nextForm.hasShiny) state.shiny = false
        renderBody()
        emit()
      })
    })
    body.querySelector<HTMLButtonElement>('[data-shiny]')?.addEventListener('click', () => {
      state.shiny = !state.shiny
      applyShinyToDom()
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
        updatePointsTotal()
        emit()
      })
    })
    // 步进器：只改对应行 + 合计，不重绘弹层；单项 32、合计 66 到顶就不再加。
    body.querySelectorAll<HTMLButtonElement>('[data-step]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [k, d] = (btn.dataset.step ?? '').split('|') as [keyof EffortPoints, string]
        const delta = Number(d)
        const next = state.points[k] + delta
        if (next < 0 || next > 32) return
        if (delta > 0 && pointsTotal(state.points) >= 66) return
        state.points[k] = next
        setPointInput(k)
        updatePointsTotal()
        emit()
      })
    })
    // 常用分配一键套用：直接覆盖六项，只更新输入框 + 合计，不重绘弹层。
    body.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = POINTS_PRESETS[Number(btn.dataset.preset)]
        if (!preset) return
        state.points = { ...preset.points }
        applyPointsToDom()
        emit()
      })
    })
    const itemSel = body.querySelector('.calc-item') as HTMLSelectElement | null
    const itemDesc = body.querySelector('[data-item-desc]') as HTMLElement | null
    const updateItemDesc = (): void => {
      if (!itemDesc || !itemSel) return
      // 没道具 / 没说明时整行藏起来：之前会留一行孤零零的“—”，看着像残留。
      const desc = itemDescFor(itemSel.value)
      itemDesc.textContent = desc
      itemDesc.hidden = !desc || desc === '—'
    }
    itemSel?.addEventListener('change', () => {
      state.itemEn = itemSel.value
      updateItemDesc()
      emit()
    })
    // 道具搜索：重建选项（不要 option.hidden，iOS 原生下拉不认）。
    const itemFilter = body.querySelector('.calc-item-filter') as HTMLInputElement | null
    const itemSuggest = body.querySelector('[data-item-suggest]') as HTMLElement | null
    if (itemFilter && itemSel) {
      const pickItem = (en: string): void => {
        if (!isSelectableItem(en)) return
        // 先清筛选、恢复全部选项，再设值，否则目标不在重建后的选项里、设不上。
        itemFilter.value = ''
        rebuildFilteredOptions(
          itemSel,
          itemOptionsFor(state.itemEn).map((it) => ({
            value: it.en,
            label: `${it.zh}${it.en && it.en !== it.zh ? ` ${it.en}` : ''}`,
            zh: it.zh,
            en: it.en,
            pinyin: it.pinyin,
          })),
          '',
        )
        itemSel.value = en
        state.itemEn = en
        updateItemDesc()
        if (itemSuggest) {
          itemSuggest.hidden = true
          itemSuggest.innerHTML = ''
        }
        emit()
      }
      bindComposingSearch(itemFilter, (q) => {
        const all = itemOptionsFor(state.itemEn).map((it) => ({
          value: it.en,
          label: `${it.zh}${it.en && it.en !== it.zh ? ` ${it.en}` : ''}`,
          zh: it.zh,
          en: it.en,
          pinyin: it.pinyin,
        }))
        rebuildFilteredOptions(itemSel, all, q)
        // 行内预选：输入后立即出结果、可滚动、点一下直接选上（AG 反馈：
        // 原生下拉在 iOS 上翻起来慢、键盘一挡就看不到）。
        const query = q.trim()
        const matched = query
          ? all.filter(
              (o) =>
                o.value !== '' &&
                o.value !== state.itemEn &&
                bestNameTier(query, o.zh, o.en, o.pinyin) >= 0,
            )
          : []
        renderInlineSuggest(
          itemSuggest,
          matched.slice(0, 30).map((o) => ({
            value: o.value,
            label: o.zh,
            sub: o.en !== o.zh ? o.en : undefined,
          })),
          pickItem,
        )
      })
      // 失焦后稍等再藏：点预选项时 blur 先于 click，立刻藏会点不上。
      itemFilter.addEventListener('blur', () => {
        window.setTimeout(() => {
          if (itemSuggest) itemSuggest.hidden = true
        }, 120)
      })
    }
    updateItemDesc()
    const abilitySel = body.querySelector('.calc-ability') as HTMLSelectElement | null
    abilitySel?.addEventListener('change', () => {
      state.abilityEn = abilitySel.value
      emit()
    })
    // 一键填热门：只拉该宝可梦一条使用率详情（种子优先、会话缓存；
    // 同一只 + 同一赛制第二次点直接用本选择器的缓存，不再发请求）。
    // 填完只更新受影响的下拉框/输入框，不重绘整个弹层。
    const fillBtn = body.querySelector<HTMLButtonElement>('[data-fill-popular]')
    fillBtn?.addEventListener('click', () => void fillPopular(fillBtn))

    async function fillPopular(btn: HTMLButtonElement): Promise<void> {
      if (popularLoading || !state.detail) return
      const slug = state.formKey || state.speciesSlug || toSlug(state.detail.nameEn)
      const format = opts.getFormat?.() ?? 'double'
      const key = `${format}|${slug}`
      let entry = popularCache?.key === key ? popularCache.entry : null
      if (!entry) {
        popularLoading = true
        btn.disabled = true
        btn.textContent = '正在查找…'
        try {
          entry = await fetchUsageDetail('Current', format, slug)
        } catch {
          entry = null
        }
        popularLoading = false
        btn.disabled = false
        btn.textContent = '一键填热门'
      }
      if (
        !entry ||
        (!entry.moves?.length && !entry.items?.length && !entry.pointsDist?.length)
      ) {
        // 没有该宝可梦的使用数据：按钮置灰，绝不编造。
        btn.disabled = true
        btn.textContent = '暂无热门数据'
        return
      }
      popularCache = { key, entry }
      applyPopular(entry)
      btn.textContent = '已填好'
      window.setTimeout(() => {
        if (btn.isConnected) btn.textContent = '一键填热门'
      }, 1200)
    }

    function applyPopular(entry: UsageEntry, damageMoves = false): void {
      const form = currentForm(state.detail, state.formKey)
      // 使用率详情里的名字就是英文原名（usage.ts 拿它去翻中文显示），
      // 这里直接当英文用；只填下拉框里有的项，没有的不填、不编造。
      const topNature = entry.natures?.[0]?.nameZh
      if (topNature && NATURES.some((n) => n.en === topNature)) {
        state.natureEn = topNature
        const sel = body.querySelector<HTMLSelectElement>('.calc-nature')
        if (sel) sel.value = topNature
      }
      const topItem = entry.items?.[0]?.nameZh
      if (topItem && isSelectableItem(topItem)) {
        state.itemEn = topItem
        const sel = body.querySelector<HTMLSelectElement>('.calc-item')
        if (sel) {
          sel.value = topItem
          updateItemDesc()
        }
      }
      const topAbility = entry.abilities?.[0]?.nameZh
      if (topAbility && form?.abilities.some((a) => a.nameEn === topAbility)) {
        state.abilityEn = topAbility
        const sel = body.querySelector<HTMLSelectElement>('.calc-ability')
        if (sel) sel.value = topAbility
      }
      const dist = entry.pointsDist
      if (dist && dist.length === 6) {
        const keys: Array<keyof EffortPoints> = ['hp', 'atk', 'def', 'spa', 'spd', 'spe']
        const next = { ...EMPTY_POINTS }
        keys.forEach((k, i) => {
          next[k] = Math.min(32, Math.max(0, Math.round(dist[i] ?? 0)))
        })
        // 上榜分配本就合计 66；万一超了，从最大项往下削到 66（兜底）。
        let total = pointsTotal(next)
        while (total > 66) {
          const kmax = keys.reduce((a, b) => (next[a] >= next[b] ? a : b))
          if (next[kmax] <= 0) break
          next[kmax]--
          total--
        }
        state.points = next
        applyPointsToDom()
      }
      if (opts.moveSlots > 0 && form) {
        // 使用率里的招式名是连字符写法（U-turn），习得表是空格写法（U Turn）：
        // 两边都先过 toSlug 再比对，存进下拉框的是习得表的原值。
        // 伤害计算的默认招式（damageMoves）只取有伤害的：守住等变化招式
        // 不进招式槽（先过滤再截取，否则守住会占掉一个槽位）；种子里查
        // 不到详情的招式宁可不填，也不把变化招式填进伤害槽。
        const legal = new Map(learnsetMoves(form).map((m) => [toSlug(m.en), m.en]))
        const picks = (entry.moves ?? [])
          .map((m) => legal.get(toSlug(m.nameZh)))
          .filter((en): en is string => !!en)
          .filter((en) => {
            if (!damageMoves) return true
            const d = getSeedMoveDetail(en)
            return d ? d.category !== 'status' && d.power !== null : false
          })
          .slice(0, opts.moveSlots)
        state.moves = Array.from({ length: opts.moveSlots }, (_, i) => picks[i] ?? '')
        body.querySelectorAll<HTMLSelectElement>('.calc-move').forEach((sel) => {
          sel.value = state.moves[Number(sel.dataset.slot)] ?? ''
        })
        // 填完只亮出“详情”按钮，不自动展开（v1.3.5 反馈修复）。
        state.moves.forEach((m, i) => {
          updateMoveToggle(i)
        })
      }
      emit()
    }

    /**
     * 选定宝可梦后自动填最常见配置（v1.3.5，AG 反馈：对战中没默认配置就
     * 没法短时间计算）。数据来自已有使用率种子（与“一键填热门”同一条
     * 数据、同一份缓存），没有的不填、不编造；伤害计算的招式只取有伤
     * 害的。物种守卫：异步返回时宝可梦已换就不再填，别把旧配置填到
     * 新宝可梦上。
     */
    async function autoFillFromUsage(): Promise<void> {
      if (!state.detail) return
      const slug = state.formKey || state.speciesSlug || toSlug(state.detail.nameEn)
      const format = opts.getFormat?.() ?? 'double'
      const key = `${format}|${slug}`
      let entry = popularCache?.key === key ? popularCache.entry : null
      if (!entry) {
        try {
          entry = await fetchUsageDetail('Current', format, slug)
        } catch {
          return
        }
        if (!entry) return
        popularCache = { key, entry }
      }
      const currentSlug = (): string | null =>
        state.detail ? state.formKey || state.speciesSlug || toSlug(state.detail.nameEn) : null
      if (currentSlug() !== slug) return
      if (opts.moveSlots > 0) await loadSeedMoveDetails()
      if (currentSlug() !== slug) return
      applyPopular(entry, opts.moveSlots > 0)
      emit()
    }

    /**
     * 速度线自动填（v1.3.6）：与伤害计算的 autoFillFromUsage 同一数据源
     * （usage.json 最常见配置、同一份 popularCache），只填最常见性格 +
     * 速度努力（pointsDist 第 6 项），不填道具/特性/其他点数/招式。
     * 没有数据的不填、不编造；异步返回时宝可梦已换就不再填。
     */
    async function autoFillSpeedFromUsage(): Promise<void> {
      if (!state.detail) return
      const slug = state.formKey || state.speciesSlug || toSlug(state.detail.nameEn)
      const format = opts.getFormat?.() ?? 'double'
      const key = `${format}|${slug}`
      let entry = popularCache?.key === key ? popularCache.entry : null
      if (!entry) {
        try {
          entry = await fetchUsageDetail('Current', format, slug)
        } catch {
          return
        }
        if (!entry) return
        popularCache = { key, entry }
      }
      const currentSlug = (): string | null =>
        state.detail ? state.formKey || state.speciesSlug || toSlug(state.detail.nameEn) : null
      if (currentSlug() !== slug) return
      const topNature = entry.natures?.[0]?.nameZh
      if (topNature && NATURES.some((n) => n.en === topNature)) {
        state.natureEn = topNature
        const sel = body.querySelector<HTMLSelectElement>('.calc-nature')
        if (sel) sel.value = topNature
      }
      const dist = entry.pointsDist
      if (dist && dist.length === 6) {
        state.points.spe = Math.min(32, Math.max(0, Math.round(dist[5] ?? 0)))
        setPointInput('spe')
        updatePointsTotal()
      }
      emit()
    }
    // 招式筛选：重建选项（不要 option.hidden，iOS 原生下拉不认，v1.3.0 真机 bug）。
    // 招式数据只有中英名、无拼音，就按中英名匹配，不硬编拼音。
    const moveFilter = body.querySelector('.calc-move-filter') as HTMLInputElement | null
    const moveSuggest = body.querySelector('[data-move-suggest]') as HTMLElement | null
    if (moveFilter) {
      const moveOptions = (slot: number): Array<{ value: string; label: string; zh: string; en: string }> => [
        { value: '', label: `— 招式 ${slot + 1} —`, zh: '', en: '' },
        ...moves.map((m) => ({
          value: m.en,
          label: `${m.zh ?? m.en}${m.zh ? ` ${m.en}` : ''}`,
          zh: m.zh ?? '',
          en: m.en,
        })),
      ]
      // 点预选项：填进第一个空槽（满了就不再填）；先清筛选再设值。
      const pickMove = (en: string): void => {
        const slot = state.moves.findIndex((m) => !m)
        if (slot < 0) return
        moveFilter.value = ''
        body.querySelectorAll<HTMLSelectElement>('.calc-move').forEach((sel) => {
          rebuildFilteredOptions(sel, moveOptions(Number(sel.dataset.slot)), '')
        })
        const sel = body.querySelector<HTMLSelectElement>(`.calc-move[data-slot="${slot}"]`)
        if (!sel) return
        sel.value = en
        state.moves[slot] = en
        // 预选填进空槽后只亮出“详情”按钮，不自动展开。
        updateMoveToggle(slot)
        if (moveSuggest) {
          moveSuggest.hidden = true
          moveSuggest.innerHTML = ''
        }
        emit()
      }
      bindComposingSearch(moveFilter, (q) => {
        body.querySelectorAll<HTMLSelectElement>('.calc-move').forEach((sel) => {
          rebuildFilteredOptions(sel, moveOptions(Number(sel.dataset.slot)), q)
        })
        // 行内预选：输入后立即出结果、可滚动、点一下进第一个空槽（AG 反馈：
        // 原生下拉在 iOS 上翻起来慢、键盘一挡就看不到）。
        const query = q.trim()
        const all = moves.map((m) => ({
          value: m.en,
          label: m.zh ?? m.en,
          zh: m.zh ?? '',
          en: m.en,
        }))
        const matched = query
          ? all.filter((o) => !state.moves.includes(o.value) && bestNameTier(query, o.zh, o.en) >= 0)
          : []
        renderInlineSuggest(
          moveSuggest,
          matched.slice(0, 30).map((o) => ({
            value: o.value,
            label: o.zh || o.en,
            sub: o.zh ? o.en : undefined,
          })),
          pickMove,
        )
      })
      // 失焦后稍等再藏：点预选项时 blur 先于 click，立刻藏会点不上。
      moveFilter.addEventListener('blur', () => {
        window.setTimeout(() => {
          if (moveSuggest) moveSuggest.hidden = true
        }, 120)
      })
    }
    body.querySelectorAll<HTMLSelectElement>('.calc-move').forEach((sel) => {
      sel.addEventListener('change', () => {
        state.moves[Number(sel.dataset.slot)] = sel.value
        // 换招式后详情收起、不自动展开（v1.3.5 反馈修复：之前四招全展开，
        // 每招一张大卡叠在一起）；想看再点行里的“详情”。
        collapseMoveDetail(Number(sel.dataset.slot))
        updateMoveToggle(Number(sel.dataset.slot))
        emit()
      })
    })
    // 招式“详情”按钮：点一行展开详情，再点收起；手风琴，只展开这一招。
    body.querySelectorAll<HTMLButtonElement>('[data-move-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slot = Number(btn.dataset.moveToggle)
        const box = body.querySelector(`[data-move-detail="${slot}"]`) as HTMLElement | null
        if (!box) return
        if (!box.hidden) {
          box.hidden = true
          box.innerHTML = ''
          btn.textContent = '详情 ▾'
          return
        }
        body.querySelectorAll<HTMLElement>('[data-move-detail]').forEach((b) => {
          if (b !== box) {
            b.hidden = true
            b.innerHTML = ''
          }
        })
        body.querySelectorAll<HTMLButtonElement>('[data-move-toggle]').forEach((b) => {
          if (b !== btn) b.textContent = '详情 ▾'
        })
        btn.textContent = '收起 ▴'
        void fillMoveDetail(slot)
      })
    })
    // 已选招式只亮出“详情”按钮，不自动展开（v1.3.5 反馈修复）。
    state.moves.forEach((m, i) => {
      updateMoveToggle(i)
    })
    // 刚选了新宝可梦：界面已按新宝可梦画好，再自动填最常见配置
    // （只开 autoFillPopular / autoFillSpeed 时；用户手动改完不会被重填，
    // 因为标记只在 selectSpecies 里立一次）。速度线只填性格 + 速度努力，
    // 先把上只残留的点数清掉，别让旧值留在本只的六项里。
    if (speciesJustChanged) {
      speciesJustChanged = false
      if (opts.autoFillPopular) {
        void autoFillFromUsage()
      } else if (opts.autoFillSpeed) {
        state.points = { ...EMPTY_POINTS }
        applyPointsToDom()
        void autoFillSpeedFromUsage()
      }
    }
  }

  /** 招式详情收起：关掉卡片、把行里的按钮标回“详情 ▾”。 */
  function collapseMoveDetail(slot: number): void {
    if (!bodyEl) return
    const box = bodyEl.querySelector(`[data-move-detail="${slot}"]`) as HTMLElement | null
    if (box) {
      box.hidden = true
      box.innerHTML = ''
    }
    const btn = bodyEl.querySelector<HTMLButtonElement>(`[data-move-toggle="${slot}"]`)
    if (btn) btn.textContent = '详情 ▾'
  }

  /** 招式“详情”按钮只在该槽有招式时出现。 */
  function updateMoveToggle(slot: number): void {
    if (!bodyEl) return
    const btn = bodyEl.querySelector<HTMLButtonElement>(`[data-move-toggle="${slot}"]`)
    if (btn) btn.hidden = !state.moves[slot]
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
        // 卡片里的关闭也要把行里的按钮标回“详情 ▾”，只留这一个关闭。
        const btn = bodyEl?.querySelector<HTMLButtonElement>(`[data-move-toggle="${slot}"]`)
        if (btn) btn.textContent = '详情 ▾'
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
      // 换宝可梦回到普通图（闪光是显示开关，不进队伍数据）。
      state.shiny = false
      // 特性默认取首个（计算器原有行为）；可选填模式（我的配队）不清不填——
      // 换宝可梦时特性回到未选，不把新形态的首个特性当成用户选的存下来。
      state.abilityEn = opts.optionalNatureAbility
        ? ''
        : (currentForm(detail, state.formKey)?.abilities[0]?.nameEn ?? '')
      // 保留仍在新习得表里的招式，其余清除
      const legal = new Set(learnsetMoves(currentForm(detail, state.formKey)).map((m) => m.en))
      state.moves = prevMoves.map((m) => (m && legal.has(m) ? m : ''))
      // 标记刚换了宝可梦：接下来的 renderBody 里自动填最常见配置
      // （只开 autoFillPopular 时；applyPopular 在 renderBody 作用域内）。
      speciesJustChanged = true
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
    state.shiny = false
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
    state.shiny = false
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
/* M-D 速度线速查表（v1.3.6）                                             */
/* 数据：M-D 名单取 champions-learnsets.json（281 只）；种族值取 PokeAPI
 * 宝可梦条目（运行时现算三档，绝不抄参考图、绝不编造）；中文名取种子
 * all-species-names.json，形态标签与 pokeapi.ts 的 FORM_SUFFIX_ZH 同一套。
 * 超级进化：M-D 名单里没有独立的超级进化行（超级进化与基础物种共用一行），
 * 所以表里不单列超级进化形态，不另编种族值。
 * 加载：后台并发 4（与 pokeapi.ts 同一上限），行随到随进，失败的 key 可重试。
 * ------------------------------------------------------------------ */

/** learnsets 简写 → PokeAPI 宝可梦 slug（2026-12-10 对照 PokeAPI 宝可梦列表核实；
 * 其余 key 与宝可梦 slug 一致，或走物种默认形态回落，如 aegislash → aegislash-shield）。 */
const SPEED_TIER_SLUG_ALIASES: Record<string, string> = {
  // HoopaDex 导出把 ’ 写成了字面 u2019（见 champions-learnsets.ts）
  farfetchu2019d: 'farfetchd',
  sirfetchu2019d: 'sirfetchd',
  mrmime: 'mr-mime',
  mrrime: 'mr-rime',
  kommoo: 'kommo-o',
  porygonz: 'porygon-z',
  'tauros-paldeaaqua': 'tauros-paldea-aqua-breed',
  'tauros-paldeablaze': 'tauros-paldea-blaze-breed',
  'tauros-paldeacombat': 'tauros-paldea-combat-breed',
  'basculegion-f': 'basculegion-female',
  'indeedee-f': 'indeedee-female',
  'meowstic-f': 'meowstic-female',
  'toxtricity-lowkey': 'toxtricity-low-key',
}

/** 形态后缀 → 中文标签（只收 M-D 281 只里实际出现的后缀；与 pokeapi.ts 的
 * FORM_SUFFIX_ZH / FORM_LABEL_BY_SPECIES 同一套写法，图鉴与速查表叫法一致）。 */
const SPEED_TIER_FORM_LABELS: Record<string, string> = {
  shield: '盾形态',
  hisui: '洗翠的样子',
  alola: '阿罗拉的样子',
  galar: '伽勒尔的样子',
  female: '雌性',
  male: '雄性',
  eternal: '永恒之花',
  average: '普通尺寸',
  dusk: '黄昏的样子',
  midnight: '黑夜的样子',
  midday: '白昼的样子',
  'family-of-four': '四只家庭',
  disguised: '化形的样子',
  'full-belly': '满腹花纹',
  zero: '平时形态',
  fan: '旋转形态',
  frost: '结冰形态',
  heat: '加热形态',
  wash: '清洗形态',
  mow: '切割形态',
  'green-plumage': '绿羽',
  curly: '卷缩的样子',
  amped: '高调的样子',
  'low-key': '低调的样子',
  'paldea-aqua-breed': '帕底亚的样子（水种）',
  'paldea-blaze-breed': '帕底亚的样子（火种）',
  'paldea-combat-breed': '帕底亚的样子（格斗种）',
}

export interface SpeedTierRow {
  /** champions-learnsets 里的 key。 */
  key: string
  pokemonSlug: string
  speciesSlug: string
  /** PokeAPI 宝可梦条目 id（立绘地址 dexArtworkUrl(id) 用，与条目一一对应）。 */
  artworkId: number
  nameZh: string
  nameEn: string
  baseSpe: number
  zero: number
  full: number
  scarf: number
}

interface SpeedTierLoadState {
  status: 'idle' | 'loading' | 'done'
  total: number
  loaded: number
  rows: SpeedTierRow[]
  failed: string[]
  /** 表格是否已建（加载完成时建一次；重试成功后清掉重建）。 */
  tableBuilt: boolean
  promise: Promise<void> | null
}

const speedTierState: SpeedTierLoadState = {
  status: 'idle',
  total: 0,
  loaded: 0,
  rows: [],
  failed: [],
  tableBuilt: false,
  promise: null,
}

/** 速查表进度监听（速度线面板渲染时注册；加载进度/完成时重绘速查表区）。 */
const speedTierListeners = new Set<() => void>()
function notifySpeedTierListeners(): void {
  for (const fn of [...speedTierListeners]) {
    try {
      fn()
    } catch {
      /* 忽略 */
    }
  }
}

/** 速查表加载的并发上限（与 pokeapi.ts 同一上限 4）。 */
const SPEED_TIER_MAX_CONCURRENT = 4
let speedTierActive = 0
const speedTierQueue: Array<() => void> = []

async function speedTierAcquire(): Promise<void> {
  if (speedTierActive < SPEED_TIER_MAX_CONCURRENT) {
    speedTierActive++
    return
  }
  await new Promise<void>((resolve) => {
    speedTierQueue.push(() => {
      speedTierActive++
      resolve()
    })
  })
}

function speedTierRelease(): void {
  speedTierActive--
  const next = speedTierQueue.shift()
  if (next) next()
}

/** 带并发上限与 20 秒超时的 JSON 拉取（与 pokeapi.ts 的 fetchJson 同一规矩）。 */
async function fetchSpeedTierJson<T>(url: string): Promise<T> {
  await speedTierAcquire()
  const ctrl = new AbortController()
  const timer = window.setTimeout(() => ctrl.abort(), 20000)
  try {
    const res = await fetch(url, { signal: ctrl.signal })
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`)
    return (await res.json()) as T
  } finally {
    window.clearTimeout(timer)
    speedTierRelease()
  }
}

interface ApiPokemonSpeed {
  id: number
  name: string
  species: { name: string }
  stats: Array<{ base_stat: number; stat: { name: string } }>
}

interface ApiSpeciesVarieties {
  name: string
  varieties: Array<{ is_default: boolean; pokemon: { name: string; url: string } }>
}

/** 取一只的速度档：宝可梦条目直取；不是独立条目的（如坚盾剑怪）走物种默认形态。 */
async function fetchSpeedTierRow(key: string, zhBySlug: Map<string, string>): Promise<SpeedTierRow> {
  const slug = SPEED_TIER_SLUG_ALIASES[key] ?? key
  let mon: ApiPokemonSpeed
  try {
    mon = await fetchSpeedTierJson<ApiPokemonSpeed>(`https://pokeapi.co/api/v2/pokemon/${slug}/`)
  } catch {
    const species = await fetchSpeedTierJson<ApiSpeciesVarieties>(
      `https://pokeapi.co/api/v2/pokemon-species/${slug}/`,
    )
    const def = species.varieties.find((v) => v.is_default) ?? species.varieties[0]
    if (!def) throw new Error(`no variety: ${slug}`)
    mon = await fetchSpeedTierJson<ApiPokemonSpeed>(def.pokemon.url)
  }
  const baseSpe = mon.stats.find((s) => s.stat.name === 'speed')?.base_stat
  if (typeof baseSpe !== 'number') throw new Error(`no speed stat: ${slug}`)
  const speciesSlug = mon.species.name
  const nameZhBase = zhBySlug.get(mon.name) ?? zhBySlug.get(speciesSlug) ?? zhBySlug.get(key)
  const suffix = mon.name.startsWith(`${speciesSlug}-`) ? mon.name.slice(speciesSlug.length + 1) : ''
  const label = suffix ? SPEED_TIER_FORM_LABELS[suffix] : undefined
  // 中文名缺失时用英文名兜底（不留空行）；形态标签只在有中文名且后缀有标签时加。
  const nameZh = nameZhBase
    ? label
      ? `${nameZhBase}（${label}）`
      : nameZhBase
    : displayMoveName(mon.name)
  const tiers = speedTiers(baseSpe)
  return {
    key,
    pokemonSlug: mon.name,
    speciesSlug,
    artworkId: mon.id,
    nameZh,
    nameEn: displayMoveName(mon.name),
    baseSpe,
    zero: tiers.zero,
    full: tiers.full,
    scarf: tiers.scarf,
  }
}

let speedTierZhPromise: Promise<Map<string, string>> | null = null

/** 种子中文名（slug → 中文名）：all-species-names.json，1025 物种及全部形态。 */
function loadSpeedTierZh(): Promise<Map<string, string>> {
  if (!speedTierZhPromise) {
    speedTierZhPromise = (async () => {
      const map = new Map<string, string>()
      try {
        const res = await fetch(allSpeciesNamesUrl)
        if (res.ok) {
          const data = (await res.json()) as { names?: Record<string, { zh?: string }> }
          for (const [slug, v] of Object.entries(data.names ?? {})) {
            if (v?.zh) map.set(slug, v.zh)
          }
        }
      } catch {
        // 中文名种子不可用时行用英文名兜底，不阻塞速查表。
      }
      return map
    })()
  }
  return speedTierZhPromise
}

/** 批量拉一批 key 的速度档（行随到随进，进度实时通知；单个失败只记 failed）。 */
async function loadSpeedTierRows(
  keys: string[],
  zhBySlug: Map<string, string>,
): Promise<{ rows: SpeedTierRow[]; failed: string[] }> {
  const rows: SpeedTierRow[] = []
  const failed: string[] = []
  await Promise.all(
    keys.map(async (key) => {
      try {
        rows.push(await fetchSpeedTierRow(key, zhBySlug))
      } catch {
        failed.push(key)
      } finally {
        speedTierState.loaded++
        notifySpeedTierListeners()
      }
    }),
  )
  return { rows, failed }
}

/** 开始加载 M-D 速度线速查表（只启动一次；M-D 名单与中文名先并行拉好再逐只拉种族值）。 */
function startSpeedTierLoad(): void {
  if (speedTierState.promise || speedTierState.status !== 'idle') return
  speedTierState.status = 'loading'
  speedTierState.promise = (async () => {
    const [data, zhBySlug] = await Promise.all([loadChampionsLearnsets(), loadSpeedTierZh()])
    const keys = data ? Object.keys(data.species) : []
    speedTierState.total = keys.length
    notifySpeedTierListeners()
    const { rows, failed } = await loadSpeedTierRows(keys, zhBySlug)
    rows.sort(
      (a, b) =>
        b.full - a.full || b.zero - a.zero || a.nameZh.localeCompare(b.nameZh, 'zh-Hans-CN'),
    )
    speedTierState.rows = rows
    speedTierState.failed = failed
    speedTierState.status = 'done'
    speedTierState.promise = null
    notifySpeedTierListeners()
  })().catch(() => {
    // 名单或中文名加载失败：不挂起，面板显示失败态（total 为 0 时渲染失败文案）。
    speedTierState.status = 'done'
    speedTierState.promise = null
    notifySpeedTierListeners()
  })
}

/** 重试加载失败的 key（成功行保留，只补失败的；补完表格重建一次）。 */
function retrySpeedTierLoad(): void {
  if (speedTierState.status !== 'done' || speedTierState.failed.length === 0) return
  const failed = [...speedTierState.failed]
  speedTierState.failed = []
  speedTierState.tableBuilt = false
  speedTierState.loaded = speedTierState.total - failed.length
  speedTierState.status = 'loading'
  speedTierState.promise = (async () => {
    const zhBySlug = await loadSpeedTierZh()
    const { rows, failed: stillFailed } = await loadSpeedTierRows(failed, zhBySlug)
    const next = [...speedTierState.rows, ...rows].sort(
      (a, b) =>
        b.full - a.full || b.zero - a.zero || a.nameZh.localeCompare(b.nameZh, 'zh-Hans-CN'),
    )
    speedTierState.rows = next
    speedTierState.failed = stillFailed
    speedTierState.status = 'done'
    speedTierState.promise = null
    notifySpeedTierListeners()
  })().catch(() => {
    speedTierState.status = 'done'
    speedTierState.promise = null
    notifySpeedTierListeners()
  })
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
    <section class="card calc-panel" data-panel="damage"><h2>伤害计算</h2><div class="calc-versus" id="dmgSides"></div><div id="dmgOptions"></div><div id="dmgResult"></div></section>
    <section class="card calc-panel" data-panel="stats" hidden><h2>能力值</h2><div class="calc-side-card calc-side-card--solo"><div id="statsPicker"></div></div><div id="statsResult"></div></section>
    <section class="card calc-panel" data-panel="speed" hidden><h2>速度线</h2><div class="calc-side-card calc-side-card--solo"><div id="speedPicker"></div></div><div id="speedResult"></div><div id="speedTiers"></div></section>
    <section class="card calc-panel" data-panel="compare" hidden><h2>数据对比</h2><div class="calc-versus"><div class="calc-side-card"><span class="calc-side-label">宝可梦 A</span><div id="cmpA"></div></div><div class="calc-side-card"><span class="calc-side-label">宝可梦 B</span><div id="cmpB"></div></div></div><div id="cmpResult"></div></section>
    <section class="card calc-panel" data-panel="coverage" hidden><h2>打击联防盲点</h2><div class="cov-slots" id="covSlots"></div><div id="covResult"></div></section>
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
      // 速度线子页第一次打开时启动 M-D 速查表后台加载（v1.3.6；不打开不拉 281 只）。
      if (target === 'speed') {
        startSpeedTierLoad()
        renderSpeedTiers()
      }
    })
  })

  /* ---------------- 伤害计算 ---------------- */

  const dmgSides = panelsEl.querySelector('#dmgSides') as HTMLElement
  const dmgOptionsEl = panelsEl.querySelector('#dmgOptions') as HTMLElement
  const dmgResultEl = panelsEl.querySelector('#dmgResult') as HTMLElement
  dmgSides.innerHTML = `
    <div class="calc-side-card"><span class="calc-side-label">攻击方</span><div id="dmgAtk"></div></div>
    <div class="calc-versus-mark" aria-hidden="true">VS</div>
    <div class="calc-side-card"><span class="calc-side-label">防守方</span><div id="dmgDef"></div></div>`
  dmgOptionsEl.innerHTML = `
    <div class="calc-dmg-opts">
    <div class="calc-sides">
      <div class="calc-field"><label>天气</label>
        <select id="dmgWeather">
          <option value="">无天气</option>
          <option value="sun">晴天</option>
          <option value="rain">雨天</option>
          <option value="sand">沙暴</option>
          <option value="snow">雪天</option>
        </select>
      </div>
      <div class="calc-field"><label>其他倍率（特性 / 场地等）</label>
        <input type="number" id="dmgOtherMult" value="1" min="0" step="0.1">
        <div class="calc-mult-chips">
          ${[0.5, 1, 1.5, 2]
            .map(
              (v) =>
                `<button type="button" class="secondary calc-mult-chip" data-mult="${v}">×${v}</button>`,
            )
            .join('')}
        </div>
      </div>
      <div class="calc-field"><label>攻击方等级</label>
        <select id="dmgAtkStage">${stageOptions()}</select>
      </div>
      <div class="calc-field"><label>防守方等级</label>
        <select id="dmgDefStage">${stageOptions()}</select>
      </div>
    </div>
    <p class="calc-note" style="margin-top:6px">等级随招式物特自动对应：物理招式算攻击 / 防御，特殊招式算特攻 / 特防，不用手动换。</p>
    <div class="calc-checks">
      <label><input type="checkbox" id="dmgCrit"> 会心一击（×1.5）</label>
      <label><input type="checkbox" id="dmgBurn"> 灼伤（物理招式 ×0.5）</label>
      <label><input type="checkbox" id="dmgScreen"> 防守方开了光墙 / 反射壁</label>
      <label><input type="checkbox" id="dmgDoubles"> 双打（光墙/反射壁 ×2/3；单打 ×1/2）</label>
    </div>
    </div>`

  function stageOptions(): string {
    return Object.keys(STAT_STAGE_MULT)
      .map((s) => `<option value="${s}" ${s === '0' ? 'selected' : ''}>${Number(s) >= 0 ? `+${s}` : s}</option>`)
      .join('')
  }

  /** 攻击方招式详情缓存（按招式英文名；四槽共用，换招式不重复拉）。 */
  const atkMoveDetails = new Map<string, MoveDetail>()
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
    moveSlots: 4,
    cellCard: true,
    autoFillPopular: true,
    onChange: () => void recomputeDamage(),
  })
  const defPicker = createPicker(dmgSides.querySelector('#dmgDef') as HTMLElement, {
    title: '防守方',
    showNature: true,
    showPoints: true,
    showItem: true,
    showAbility: false,
    moveSlots: 0,
    cellCard: true,
    autoFillPopular: true,
    onChange: () => void recomputeDamage(),
  })

  for (const id of ['dmgWeather', 'dmgOtherMult', 'dmgAtkStage', 'dmgDefStage', 'dmgCrit', 'dmgBurn', 'dmgScreen', 'dmgDoubles']) {
    const node = dmgOptionsEl.querySelector(`#${id}`) as HTMLElement | null
    node?.addEventListener('input', () => void recomputeDamage())
    node?.addEventListener('change', () => void recomputeDamage())
  }
  // 倍率快捷按钮：点一下直接填数重算，不用手输。
  dmgOptionsEl.querySelectorAll<HTMLButtonElement>('[data-mult]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = dmgOptionsEl.querySelector('#dmgOtherMult') as HTMLInputElement
      input.value = btn.dataset.mult ?? '1'
      void recomputeDamage()
    })
  })

  void getCurrentSeason().then((n) => {
    currentSeason = n
    if (el.isConnected && atkPicker.state.detail && atkPicker.state.moves.some(Boolean)) void recomputeDamage()
  })

  function itemAttackMult(
    itemEn: string,
    category: string,
    eff: number,
    moveType?: string,
  ): { statMult: number; dmgMult: number } {
    const it = HELD_ITEMS.find((x) => x.en === itemEn)
    if (it) {
      if (it.kind === 'atk-mult' && category === 'physical') return { statMult: it.mult, dmgMult: 1 }
      if (it.kind === 'spa-mult' && category === 'special') return { statMult: it.mult, dmgMult: 1 }
      if (it.kind === 'damage-mult') {
        if (it.en === 'Expert Belt') return { statMult: 1, dmgMult: eff > 1 ? it.mult : 1 }
        if (it.en === 'Muscle Band' && category === 'physical') return { statMult: 1, dmgMult: it.mult }
        if (it.en === 'Wise Glasses' && category === 'special') return { statMult: 1, dmgMult: it.mult }
        if (it.en === 'Life Orb') return { statMult: 1, dmgMult: it.mult }
      }
    }
    // 属性增强道具（木炭 / 神秘水滴等 17 件）：招式属性对得上时威力 ×1.2。
    if (moveType && TYPE_BOOST_ITEMS[itemEn] === moveType) return { statMult: 1, dmgMult: 1.2 }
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
    const selected = atk.moves.filter(Boolean)
    if (selected.length === 0) {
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
    // 四槽并行拉详情（已缓存的不重复拉）；失败的槽位该行显示加载失败。
    const details = new Map<string, MoveDetail>()
    const failures = new Set<string>()
    await Promise.all(
      selected.map(async (en) => {
        const cached = atkMoveDetails.get(en)
        if (cached) {
          details.set(en, cached)
          return
        }
        try {
          const d = await getMoveDetail(en)
          atkMoveDetails.set(en, d)
          details.set(en, d)
        } catch {
          failures.add(en)
        }
      }),
    )
    const atkStats = calcStats(atkForm.baseStats, atk.points, atk.natureEn)
    const defStats = calcStats(defForm.baseStats, def.points, def.natureEn)
    const weather = (dmgOptionsEl.querySelector('#dmgWeather') as HTMLSelectElement).value
    const screenOn = (dmgOptionsEl.querySelector('#dmgScreen') as HTMLInputElement).checked
    const doubles = (dmgOptionsEl.querySelector('#dmgDoubles') as HTMLInputElement).checked
    const screenMult = screenOn ? (doubles ? 2 / 3 : 0.5) : 1
    const otherMult =
      Number((dmgOptionsEl.querySelector('#dmgOtherMult') as HTMLInputElement).value) || 1
    const crit = (dmgOptionsEl.querySelector('#dmgCrit') as HTMLInputElement).checked
    const burn = (dmgOptionsEl.querySelector('#dmgBurn') as HTMLInputElement).checked
    const atkStage = Number((dmgOptionsEl.querySelector('#dmgAtkStage') as HTMLSelectElement).value)
    const defStage = Number((dmgOptionsEl.querySelector('#dmgDefStage') as HTMLSelectElement).value)
    const effText = (eff: number): string =>
      eff === 0
        ? '无效（×0）'
        : eff === 0.25
          ? '效果微弱 ×0.25'
          : eff === 0.5
            ? '效果不好 ×0.5'
            : eff === 1
              ? '效果一般 ×1'
              : eff === 2
                ? '效果绝佳 ×2'
                : '效果绝佳 ×4'
    // 确杀表述：写短，不占地方（v1.3.5 反馈修复：之前“约 3 次攻击击败”太长，
    // 在手机上被裁掉一半）。含义不变：先看 16 档随机数里能一击的占比，
    // 再看几下击败。
    const koText = (result: DamageResult): string => {
      if (result.effectiveness === 0 || result.hitsToKo === null) return '无法造成伤害'
      if (result.koChance >= 1) return '1 次击败'
      if (result.koChance > 0) return `${Math.round(result.koChance * 100)}% 1 次击败`
      return result.hitsToKo === 2 ? '2 次击败' : `约 ${result.hitsToKo} 次`
    }
    const cards = atk.moves
      .map((moveEn, slot) => {
        if (!moveEn) {
          return `<div class="calc-dmg-card calc-dmg-card--empty"><span class="calc-dmg-card-name">—</span></div>`
        }
        if (failures.has(moveEn)) {
          return `<div class="calc-dmg-card"><div class="calc-dmg-card-head"><span class="calc-dmg-card-name"><strong>${esc(moveEn)}</strong></span></div><div class="calc-dmg-card-sub">招式数据加载失败</div></div>`
        }
        const move = details.get(moveEn)
        if (!move) return `<div class="calc-dmg-card calc-dmg-card--empty"><span class="calc-dmg-card-name">—</span></div>`
        if (move.category === 'status' || move.power === null) {
          return `<div class="calc-dmg-card"><div class="calc-dmg-card-head"><span class="calc-dmg-card-name"><strong>${esc(move.nameZh ?? move.nameEn)}</strong>${typePillHtml(move.type)}</span></div><div class="calc-dmg-card-sub">变化招式（或无固定威力），不计算伤害</div></div>`
        }
        const eff = typeEffectiveness(move.type, defForm.types)
        const isPhysical = move.category === 'physical'
        const { statMult, dmgMult } = itemAttackMult(atk.itemEn, move.category, eff, move.type)
        const attackStat = Math.floor((isPhysical ? atkStats.atk : atkStats.spa) * statMult)
        let defenseStat = isPhysical ? defStats.def : defStats.spd
        if (def.itemEn === 'Assault Vest' && !isPhysical) defenseStat = Math.floor(defenseStat * 1.5)
        let weatherMult = 1
        if (weather === 'sun') weatherMult = move.type === 'fire' ? 1.5 : move.type === 'water' ? 0.5 : 1
        if (weather === 'rain') weatherMult = move.type === 'water' ? 1.5 : move.type === 'fire' ? 0.5 : 1
        const result = calcDamage({
          attackStat,
          defenseStat,
          power: move.power,
          defenderHp: defStats.hp,
          stab: atkForm.types.includes(move.type),
          effectiveness: eff,
          crit,
          burn: burn && isPhysical,
          weatherMult,
          itemMult: dmgMult,
          otherMult: screenMult * otherMult,
          attackStage: atkStage,
          defenseStage: defStage,
        })
        const legality = moveLegality(move.nameEn, atkChampionsMoves, currentSeason)
        const koGreen = result.koChance > 0
        return `<div class="calc-dmg-card">
          <div class="calc-dmg-card-head">
            <span class="calc-dmg-card-name"><strong>${esc(move.nameZh ?? move.nameEn)}</strong>${typePillHtml(move.type)}
              <span class="calc-badge ${legality.status === 'battle-verified' ? 'verified' : legality.status === 'core-listed' ? 'core' : 'unverified'}">${esc(legality.label)}</span></span>
            <span class="calc-dmg-card-num">${result.min} – ${result.max}</span>
          </div>
          <div class="calc-dmg-card-sub">威力 ${move.power} · ${isPhysical ? '物理' : '特殊'} · ${effText(eff)}${atkForm.types.includes(move.type) ? ' · 本系 ×1.5' : ''} · 命中 ${move.accuracy ?? '—'}</div>
          <div class="calc-dmg-card-row">
            <span class="calc-dmg-card-pct">占 HP <b>${result.minPct}% – ${result.maxPct}%</b></span>
            <span class="calc-ko ${koGreen ? 'green' : 'gray'}">${koText(result)}</span>
          </div>
        </div>`
      })
      .join('')
    dmgResultEl.innerHTML = `
      <div class="calc-result calc-result--damage">
        <div><strong>${esc(atk.detail.nameZh ?? atk.detail.nameEn)}</strong> 打 <strong>${esc(def.detail.nameZh ?? def.detail.nameEn)}</strong>（防守方 HP ${defStats.hp}）</div>
        <div class="calc-dmg-cards">${cards}</div>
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
    cellCard: true,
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
    // 道具对最终能力值的直接修正（讲究系列 / 突击背心；进化奇石需未进化，暂不自动算）
    let speNote = ''
    let atkNote = ''
    let spaNote = ''
    let spdNote = ''
    let spe = final.spe
    let atk = final.atk
    let spa = final.spa
    let spd = final.spd
    if (s.itemEn === 'Choice Scarf') { spe = Math.floor(spe * 1.5); speNote = '（讲究围巾 ×1.5）' }
    if (s.itemEn === 'Choice Band') { atk = Math.floor(atk * 1.5); atkNote = '（讲究头带 ×1.5）' }
    if (s.itemEn === 'Choice Specs') { spa = Math.floor(spa * 1.5); spaNote = '（讲究眼镜 ×1.5）' }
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
    cellCard: true,
    autoFillSpeed: true,
    onChange: renderSpeed,
  })

  function renderSpeed(): void {
    const s = speedPicker.state
    const form = currentForm(s.detail, s.formKey)
    if (!s.detail || !form) {
      speedResultEl.innerHTML = ''
      renderSpeedTiers()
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
    // 速查表“我的速度”标记随当前配置变（只更新标记行与段徽标，不重建表格）。
    renderSpeedTiers()
  }

  /** 当前配置的速度（没选宝可梦时 null；与 renderSpeed 同一套公式）。 */
  function currentSpeed(): number | null {
    const s = speedPicker.state
    const form = currentForm(s.detail, s.formKey)
    if (!s.detail || !form) return null
    const n = NATURES.find((x) => x.en === s.natureEn)
    const mult = n?.plus === 'spe' ? 1.1 : n?.minus === 'spe' ? 0.9 : 1
    return calcSpeed(form.baseStats.spe, s.points.spe, mult)
  }

  const speedTiersEl = panelsEl.querySelector('#speedTiers') as HTMLElement
  // 加载进度变化时重绘速查表区（行随到随进的是进度行；表格只在完成时建一次）。
  speedTierListeners.add(renderSpeedTiers)

  /** M-D 速度线速查表区重绘：加载中只更新进度行；完成时建一次表，之后只更新标记。 */
  function renderSpeedTiers(): void {
    if (!speedTiersEl.isConnected) return
    const st = speedTierState
    if (st.status === 'idle') {
      startSpeedTierLoad()
      if (st.status === 'idle') {
        speedTiersEl.innerHTML = ''
        return
      }
    }
    if (st.status === 'loading') {
      const progress = speedTiersEl.querySelector('[data-speed-tiers-progress]')
      if (!progress) {
        speedTiersEl.innerHTML = `
          <div class="calc-speed-tiers" data-speed-tiers data-total="${st.total}" data-loaded="${st.loaded}" data-failed="0">
            <h3 class="calc-cov-title">M-D 速度线速查表</h3>
            <p class="calc-note" data-speed-tiers-progress>正在加载 M-D 速度线…（${st.loaded} / ${st.total}）</p>
          </div>`
      } else {
        progress.textContent = `正在加载 M-D 速度线…（${st.loaded} / ${st.total}）`
        const box = speedTiersEl.querySelector('[data-speed-tiers]')
        box?.setAttribute('data-loaded', String(st.loaded))
        box?.setAttribute('data-total', String(st.total))
      }
      return
    }
    // 加载完成。
    if (st.total === 0) {
      speedTiersEl.innerHTML = `
        <div class="calc-speed-tiers" data-speed-tiers data-total="0" data-loaded="0" data-failed="0">
          <h3 class="calc-cov-title">M-D 速度线速查表</h3>
          <p class="calc-error">M-D 名单加载失败，请检查网络后重新打开速度线。</p>
        </div>`
      return
    }
    if (!st.tableBuilt) {
      const groups = new Map<number, SpeedTierRow[]>()
      for (const r of st.rows) {
        const band = speedTierBand(r.full)
        const arr = groups.get(band.min) ?? []
        arr.push(r)
        groups.set(band.min, arr)
      }
      const bandMins = [...groups.keys()].sort((a, b) => b - a)
      speedTiersEl.innerHTML = `
        <div class="calc-speed-tiers" data-speed-tiers data-total="${st.total}" data-loaded="${st.loaded}" data-failed="${st.failed.length}">
          <h3 class="calc-cov-title">M-D 速度线速查表</h3>
          <p class="calc-note" data-speed-tiers-mine></p>
          <p class="calc-note">共 ${st.rows.length} 只 · 0努力 = 种族值 + 20；满速 = ⌊(种族值 + 52) × 1.1⌋（加速性格 + 32 点）；极速 = ⌊满速 × 1.5⌋（讲究围巾）。M-D 名单取 champions-learnsets，种族值取 PokeAPI，运行时算出。</p>
          ${
            st.failed.length > 0
              ? `<p class="calc-error" data-speed-tiers-failed>${st.failed.length} 只加载失败：${st.failed.map(esc).join('、')}。<button type="button" class="secondary" data-speed-tiers-retry>重试</button></p>`
              : ''
          }
          ${bandMins
            .map((min) => {
              const label = SPEED_TIER_BANDS.find((b) => b.min === min)?.label ?? String(min)
              const rows = groups.get(min) ?? []
              return `<h4 class="calc-speed-band" data-speed-band="${min}">满速 ${label}（${rows.length} 只）</h4>
              <div class="calc-speed-grid">
                  ${rows
                    .map(
                      (r) => `<figure class="calc-speed-cell" data-key="${esc(r.key)}" data-base-spe="${r.baseSpe}" data-zero="${r.zero}" data-full="${r.full}" data-scarf="${r.scarf}">
                        <img class="calc-speed-art" src="${dexArtworkUrl(r.artworkId)}" alt="" loading="lazy" decoding="async" width="96" height="96" onerror="this.style.display='none'">
                        <figcaption class="calc-speed-name">${esc(r.nameZh)}</figcaption>
                        <span class="calc-speed-nums"><span><i>0努力</i><b>${r.zero}</b></span><span><i>满速</i><b>${r.full}</b></span><span><i>极速</i><b>${r.scarf}</b></span></span>
                      </figure>`,
                    )
                    .join('')}
              </div>`
            })
            .join('')}
        </div>`
      st.tableBuilt = true
      speedTiersEl
        .querySelector('[data-speed-tiers-retry]')
        ?.addEventListener('click', () => {
          retrySpeedTierLoad()
          renderSpeedTiers()
        })
    } else {
      // 重试后行数变了：失败行文案与计数同步一下（表格本身重试时已重建）。
      const box = speedTiersEl.querySelector('[data-speed-tiers]')
      box?.setAttribute('data-failed', String(st.failed.length))
    }
    updateSpeedTiersMarker()
  }

  /** 只更新“我的速度”标记：汇总行 + 所在速度段的徽标，不重建表格。 */
  function updateSpeedTiersMarker(): void {
    const summary = speedTiersEl.querySelector('[data-speed-tiers-mine]')
    speedTiersEl
      .querySelectorAll('[data-speed-tiers-band-badge]')
      .forEach((el) => el.remove())
    const mySpeed = currentSpeed()
    if (!summary) return
    if (mySpeed === null) {
      summary.textContent = ''
      return
    }
    const slower = speedTierState.rows.filter((r) => r.full < mySpeed).length
    const equal = speedTierState.rows.filter((r) => r.full === mySpeed).length
    summary.textContent = `我的速度 ${mySpeed}：${slower} 只的满速比你慢（你先出手），${equal} 只满速和你相同。`
    const band = speedTierBand(mySpeed)
    const bandHead = speedTiersEl.querySelector(`[data-speed-band="${band.min}"]`)
    if (bandHead) {
      const badge = document.createElement('span')
      badge.className = 'calc-speed-mine'
      badge.setAttribute('data-speed-tiers-band-badge', '')
      badge.textContent = `▲ 我的速度 ${mySpeed} 在这段`
      bandHead.appendChild(badge)
    }
  }

  /* ---------------- 数据对比 ---------------- */

  const cmpResultEl = panelsEl.querySelector('#cmpResult') as HTMLElement
  /** 对比视图：默认表格；切图时只重写对比结果区，不动整页。 */
  let cmpView: 'table' | 'bar' | 'radar' = 'table'
  const cmpA = createPicker(panelsEl.querySelector('#cmpA') as HTMLElement, {
    title: '宝可梦 A',
    showNature: true,
    showPoints: true,
    showItem: false,
    showAbility: false,
    moveSlots: 0,
    cellCard: true,
    onChange: renderCompare,
  })
  const cmpB = createPicker(panelsEl.querySelector('#cmpB') as HTMLElement, {
    title: '宝可梦 B',
    showNature: true,
    showPoints: true,
    showItem: false,
    showAbility: false,
    moveSlots: 0,
    cellCard: true,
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
    const matchupNote = `<p class="calc-note" style="margin-top:8px">属性克制：${esc(aName)} 打 ${esc(bName)}：${esc(matchup(fa.types, fb.types))}；${esc(bName)} 打 ${esc(aName)}：${esc(matchup(fb.types, fa.types))}。</p>`
    const switcher = `<div class="calc-cmp-switch" role="group" aria-label="对比视图">
      ${(['table', 'bar', 'radar'] as const)
        .map(
          (v) =>
            `<button type="button" data-cmp-view="${v}" class="${cmpView === v ? '' : 'secondary'}">${v === 'table' ? '表格' : v === 'bar' ? '柱形' : '雷达'}</button>`,
        )
        .join('')}
    </div>`
    // 图视图只在切到时才渲染（不预渲染）；数据就是表格算好的六项最终值。
    const valuesA = STAT_LABELS.map(([k]) => sa[k])
    const valuesB = STAT_LABELS.map(([k]) => sb[k])
    const legend = `<div class="calc-chart-legend"><span><i style="background:${COMPARE_COLOR_A}"></i>${esc(aName)}</span><span><i style="background:${COMPARE_COLOR_B}"></i>${esc(bName)}</span></div>`
    let viewHtml: string
    if (cmpView === 'bar') {
      viewHtml = `${legend}${compareBarSvg({ name: aName, values: valuesA }, { name: bName, values: valuesB })}`
    } else if (cmpView === 'radar') {
      viewHtml = `${legend}${compareRadarSvg({ name: aName, values: valuesA }, { name: bName, values: valuesB })}`
    } else {
      viewHtml = `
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
      </table>`
    }
    cmpResultEl.innerHTML = `${switcher}${viewHtml}${matchupNote}`
    cmpResultEl.querySelectorAll<HTMLButtonElement>('[data-cmp-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        cmpView = btn.dataset.cmpView as 'table' | 'bar' | 'radar'
        renderCompare()
      })
    })
  }

  /* ---------------- 打击联防盲点 ---------------- */

  const covSlotsEl = panelsEl.querySelector('#covSlots') as HTMLElement
  const covResultEl = panelsEl.querySelector('#covResult') as HTMLElement
  const covPickers: Array<ReturnType<typeof createPicker>> = []
  for (let i = 0; i < 6; i++) {
    const slot = document.createElement('div')
    slot.id = `covSlot${i}`
    slot.className = 'cov-slot'
    covSlotsEl.appendChild(slot)
    covPickers.push(
      createPicker(slot, {
        title: `队伍成员 ${i + 1}`,
        showNature: false,
        showPoints: false,
        showItem: false,
        showAbility: false,
        moveSlots: 4,
        cellCard: true,
        cellTag: `队伍成员 ${i + 1}`,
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
