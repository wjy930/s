/**
 * 计算器页签 — 宝冠军 50 级规则。
 * 子页：伤害计算 / 能力值 / 速度线 / 数据对比 / 打击联防盲点 / 队伍编辑。
 * 种族值来自 PokeAPI；招式选项只列宝冠军能学的（池外物种退回主系列并标注），
 * 结果卡徽标只区分实战出现 / 宝冠军可学 / 非宝冠军招式，不再标“未核验”。
 */

import './calculator.css'
import {
  calcDamage,
  calcStats,
  calcSpeed,
  pointsToOutspeed,
  pointsTotal,
  speedTierBand,
  speedTierColumns,
  speedTiers,
  teamCoverage,
  teamOffense,
  validatePoints,
  weatherAdjustedMove,
  SPEED_TIER_BANDS,
  type CoverageMember,
  type CoverageRow,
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
import {
  UNKNOWN_CHAMPIONS_MOVES,
  championsMoveKey,
  championsSidFor,
  loadChampionsLearnsets,
} from '../lib/champions-learnsets'
import { DATA_CACHE_NAME } from '../lib/remote-data'
import { fetchUsageDetail, loadUsageSeed, refreshUsageDetailLive, seedDetailToEntry } from '../lib/api'
import { POINTS_PRESETS } from '../lib/points-presets'
import { CHAMPIONS_ITEMS, TYPE_BOOST_ITEMS } from '../lib/champions-items'
import { bestNameTier, isLatinQuery, matchSourceTiers, type NameMatchTiers } from '../lib/search'
import {
  COMPARE_COLOR_A,
  COMPARE_COLOR_B,
  compareBarSvg,
  compareRadarSvg,
  compareScaleMax,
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

export interface CalcMoveOption {
  en: string
  zh?: string
}

/**
 * 主系列习得表招式（PokeAPI）。只作池外物种的退回选项与未知招式
 * （UNKNOWN_CHAMPIONS_MOVES）的来源，池内物种不再用它出选项。
 * 去重按 championsMoveKey：主系列是空格写法（U Turn）、种子详情是
 * 连字符写法（U-Turn），按原字符串去重会出两个选项。
 */
export function learnsetMoves(form: DexFormData | undefined): CalcMoveOption[] {
  if (!form) return []
  const seen = new Set<string>()
  const out: CalcMoveOption[] = []
  for (const g of form.learnset) {
    for (const e of g.entries) {
      const key = championsMoveKey(e.moveEn)
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ en: e.moveEn, zh: e.moveZh ?? knownZhName(e.moveEn) ?? CHAMPIONS_CORE_MOVE_ZH[e.moveEn] })
    }
  }
  return out.sort((a, b) => (a.zh ?? a.en).localeCompare(b.zh ?? b.en, 'zh-Hans-CN'))
}

export interface PickerMoveOptions {
  moves: CalcMoveOption[]
  /** true = 只列宝冠军能学的；false = 物种不在宝冠军池里，退回主系列习得表。 */
  champions: boolean
}

/**
 * 招式选择器统一口径（2026-12-13 Mark 定）：物种/形态在宝冠军习得表里
 * 有行时只列该行招式；不在池里（图鉴大多数物种不在游戏里）或形态算不出
 * sid 时退回主系列习得表，调用方靠 champions=false 给标签做区分，
 * 不让用户误以为退回列表是宝冠军能学的。索引未加载时也先退回主系列，
 * 加载完 renderBody 会重绘（selectSpecies 正常路径已等索引建好）。
 * UNKNOWN_CHAMPIONS_MOVES 按白皮书当未知：导出里缺失不等于学不了，
 * 主系列能学的保留在池内列表里，不误删。
 */
export function pickerMoveOptions(
  detail: DexDetail | null,
  form: DexFormData | undefined,
): PickerMoveOptions {
  const row = championsRowMovesFor(detail, form)
  if (!row) return { moves: learnsetMoves(form), champions: false }
  const seen = new Set(row.map((m) => championsMoveKey(m.en)))
  const moves = [...row]
  for (const m of learnsetMoves(form)) {
    const key = championsMoveKey(m.en)
    if (UNKNOWN_CHAMPIONS_MOVES.has(key) && !seen.has(key)) moves.push(m)
  }
  moves.sort((a, b) => (a.zh ?? a.en).localeCompare(b.zh ?? b.en, 'zh-Hans-CN'))
  return { moves, champions: true }
}

/* ------------------------------------------------------------------ */
/* 宝冠军习得表索引（计算器招式选项的唯一来源，池外才退回主系列）                        */
/* ------------------------------------------------------------------ */

/** sid -> 该物种/形态在宝冠军里能学的招式（展示名已解析；未加载为 null）。 */
let championsExtraIndex: Map<string, CalcMoveOption[]> | null = null
let championsExtraPromise: Promise<boolean> | null = null

/**
 * 加载宝冠军习得表种子并建索引（单例）：招式 key（weatherball）到展示名
 * 走种子 move-details（按英文名 key 对齐，slug 口径与 getSeedMoveDetail
 * 一致）；种子里查不到的用 displayMoveName 兜底、不编造中文名。
 * 返回 true 表示这次调用刚把索引建好（调用方据此重绘一次）。
 */
export function ensureChampionsExtraMoves(): Promise<boolean> {
  if (championsExtraIndex) return Promise.resolve(false)
  if (!championsExtraPromise) {
    championsExtraPromise = (async () => {
      const [data, seedDetails] = await Promise.all([
        loadChampionsLearnsets(),
        loadSeedMoveDetails(),
      ])
      if (!data) return false
      const byKey = new Map<string, CalcMoveOption>()
      for (const detail of Object.values(seedDetails)) {
        const key = championsMoveKey(detail.en)
        if (!byKey.has(key)) {
          byKey.set(key, {
            en: detail.en,
            zh: detail.zh ?? knownZhName(detail.en) ?? CHAMPIONS_CORE_MOVE_ZH[detail.en],
          })
        }
      }
      const index = new Map<string, CalcMoveOption[]>()
      for (const [sid, moveKeys] of Object.entries(data.species)) {
        index.set(
          sid,
          moveKeys.map((k) => byKey.get(k) ?? { en: displayMoveName(k) }),
        )
      }
      championsExtraIndex = index
      return true
    })().catch(() => false)
  }
  return championsExtraPromise
}

/**
 * 当前形态在宝冠军习得表里的那一行招式（同步取已加载索引；先调
 * ensureChampionsExtraMoves）。形态 sid 口径与图鉴页分流一致
 * （championsSidFor）。索引未加载 / 物种不在池里 / 形态算不出 sid /
 * 该行不存在时返回 null，调用方退回主系列习得表，不猜。
 */
export function championsRowMovesFor(
  detail: DexDetail | null,
  form: DexFormData | undefined,
): CalcMoveOption[] | null {
  if (!detail || !form || !championsExtraIndex) return null
  const sid = championsSidFor(form.key, toSlug(detail.nameEn), form.isMega, !!form.isSubForm)
  if (!sid) return null
  return championsExtraIndex.get(sid) ?? null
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
  /**
   * 选定宝可梦后只自动填最常见四招（盲点计算用）：与 autoFillPopular
   * 同一数据源，但不填性格/道具/特性/能力点，招式含变化招式
   * （顺风/守住等对盲点判断同样是配置的一部分）。没有数据留空、
   * 不编造。我的配队不传此项，仍只填物种。
   */
  autoFillMoves?: boolean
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
    // 组字中按 Esc 是取消输入法候选，不是关弹层（桌面输入法同理）。
    if (e.isComposing || e.keyCode === 229) return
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
      // 组字中按回车是上屏候选（如桌面输入法打「风妖精」回车确认），
      // 不能当成确认选宝：旧写法会触发 loadSheetTypedText 把输入吞掉、
      // 槽位却没填上（Mark 22:00 盲点计算拍屏）。
      if (e.isComposing || e.keyCode === 229) return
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
 * 道具下拉的选项：宝冠军可带 178 项（种子派生，含 Mega 石）+ 无道具。
 * 已保存的老队伍里若有不在 178 项内的道具（进化奇石 / 防尘护目镜等，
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

/** 道具是否可选进下拉框：178 项可带道具 + 老存档里遗留的手写表道具。 */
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
    const { moves, champions: movesAreChampions } = pickerMoveOptions(detail, form)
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
          ? `<div class="calc-field"><label>${movesAreChampions ? '招式（只列宝冠军能学的）' : '招式（不在宝冠军池里，列主系列习得表）'}</label>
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
                  ${
                    // 已存配置里宝冠军学不了的招式：不丢数据，原槽位保留显示
                    // 并标注，其它槽位选不到；用户换掉或清空后就不再出现。
                    state.moves[i] && !moves.some((m) => m.en === state.moves[i])
                      ? `<option value="${esc(state.moves[i])}" data-zh="${esc(knownZhName(state.moves[i]) ?? '')}" selected>${esc(knownZhName(state.moves[i]) ?? state.moves[i])} ${esc(state.moves[i])}（${movesAreChampions ? '宝冠军学不了' : '不在主系列习得表'}）</option>`
                      : ''
                  }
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
        // 形态切换也触发自动填（v1.3.9）：新形态按自己的使用率数据填最常见
        // 配置，如花叶蒂切永恒之花填花叶蒂进化石；新形态没有使用率数据时
        // （如超级进化形态）查不到就不填，当前配置原样保留。
        speciesJustChanged = true
        // 形态切换：清除新形态招式选项（宝冠军口径）里没有的招式
        const nextForm = currentForm(state.detail, state.formKey)
        const legal = new Set(
          pickerMoveOptions(state.detail, nextForm).moves.map((m) => m.en),
        )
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
    /**
     * 查使用率详情（形态键回落到物种，v1.3.9）：
     * 默认形态的键常带后缀（如米立龙默认形态 tatsugiri-curly），但使用率
     * 数据里默认形态用裸 slug（tatsugiri）；只查形态键会查不到，自动填
     * 悄悄不填、还留着上一只宝可梦的配置。先查种子（快、离线可用），
     * 种子里都没有再走联网接口（保留 Floette 那种线上归一）。
     * 找到返回 { entry, key }，都没找到返回 null；绝不编造。
     */
    async function resolvePopularEntry(
      format: 'double' | 'single',
    ): Promise<{ entry: UsageEntry; key: string } | null> {
      if (!state.detail) return null
      const primary = state.formKey || state.speciesSlug || toSlug(state.detail.nameEn)
      const candidates = [...new Set([primary, state.speciesSlug, toSlug(state.detail.nameEn)].filter(Boolean))]
      const seed = await loadUsageSeed()
      if (seed) {
        for (const cand of candidates) {
          const key = `${format}|${cand}`
          if (popularCache?.key === key) return { entry: popularCache.entry, key }
          const hit = seedDetailToEntry(seed, format, cand)
          if (hit) {
            popularCache = { key, entry: hit }
            void refreshUsageDetailLive('Current', format, cand)
            return { entry: hit, key }
          }
        }
      }
      try {
        const entry = await fetchUsageDetail('Current', format, primary)
        if (!entry) return null
        const key = `${format}|${primary}`
        popularCache = { key, entry }
        return { entry, key }
      } catch {
        return null
      }
    }

    // 一键填热门：只拉该宝可梦一条使用率详情（种子优先、会话缓存；
    // 同一只 + 同一赛制第二次点直接用本选择器的缓存，不再发请求）。
    // 填完只更新受影响的下拉框/输入框，不重绘整个弹层。
    const fillBtn = body.querySelector<HTMLButtonElement>('[data-fill-popular]')
    fillBtn?.addEventListener('click', () => void fillPopular(fillBtn))

    async function fillPopular(btn: HTMLButtonElement): Promise<void> {
      if (popularLoading || !state.detail) return
      const format = opts.getFormat?.() ?? 'double'
      popularLoading = true
      btn.disabled = true
      btn.textContent = '正在查找…'
      const resolved = await resolvePopularEntry(format)
      popularLoading = false
      btn.disabled = false
      btn.textContent = '一键填热门'
      const entry = resolved?.entry ?? null
      if (
        !entry ||
        (!entry.moves?.length && !entry.items?.length && !entry.pointsDist?.length)
      ) {
        // 没有该宝可梦的使用数据：按钮置灰，绝不编造。
        btn.disabled = true
        btn.textContent = '暂无热门数据'
        return
      }
      // 缓存已由 resolvePopularEntry 在命中时写好。宝冠军习得表索引
      // 先建好，热门招式按宝冠军口径过滤才不会填错。
      if (opts.moveSlots > 0) await ensureChampionsExtraMoves()
      applyPopular(entry)
      btn.textContent = '已填好'
      window.setTimeout(() => {
        if (btn.isConnected) btn.textContent = '一键填热门'
      }, 1200)
    }

    function applyPopular(entry: UsageEntry, damageMoves = false, movesOnly = false): void {
      const form = currentForm(state.detail, state.formKey)
      // 使用率详情里的名字就是英文原名（usage.ts 拿它去翻中文显示），
      // 这里直接当英文用；只填下拉框里有的项，没有的不填、不编造。
      const topNature = entry.natures?.[0]?.nameZh
      if (!movesOnly && topNature && NATURES.some((n) => n.en === topNature)) {
        state.natureEn = topNature
        const sel = body.querySelector<HTMLSelectElement>('.calc-nature')
        if (sel) sel.value = topNature
      }
      const topItem = entry.items?.[0]?.nameZh
      if (!movesOnly && topItem && isSelectableItem(topItem)) {
        state.itemEn = topItem
        const sel = body.querySelector<HTMLSelectElement>('.calc-item')
        if (sel) {
          sel.value = topItem
          updateItemDesc()
        }
      }
      const topAbility = entry.abilities?.[0]?.nameZh
      if (!movesOnly && topAbility && form?.abilities.some((a) => a.nameEn === topAbility)) {
        state.abilityEn = topAbility
        const sel = body.querySelector<HTMLSelectElement>('.calc-ability')
        if (sel) sel.value = topAbility
      }
      const dist = entry.pointsDist
      if (!movesOnly && dist && dist.length === 6) {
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
        const legal = new Map(
          pickerMoveOptions(state.detail, form).moves.map((m) => [
            toSlug(m.en),
            m.en,
          ]),
        )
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
      const resolved = await resolvePopularEntry(format)
      const entry = resolved?.entry ?? null
      if (!entry) return
      const currentSlug = (): string | null =>
        state.detail ? state.formKey || state.speciesSlug || toSlug(state.detail.nameEn) : null
      if (currentSlug() !== slug) return
      if (opts.moveSlots > 0) await Promise.all([loadSeedMoveDetails(), ensureChampionsExtraMoves()])
      if (currentSlug() !== slug) return
      applyPopular(entry, !opts.autoFillMoves && opts.moveSlots > 0, !!opts.autoFillMoves)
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
      const resolved = await resolvePopularEntry(format)
      const entry = resolved?.entry ?? null
      if (!entry) return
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
    // 刚选了新宝可梦 / 切换了形态：界面已按新宝可梦画好，再自动填最常见配置
    // （只开 autoFillPopular / autoFillSpeed 时；用户手动改完不会被重填，
    // 因为标记只在 selectSpecies 和形态切换里立）。速度线只填性格 + 速度努力，
    // 先把上只残留的点数清掉，别让旧值留在本只的六项里。
    // 宝冠军习得表索引还没建好时先按主系列退回渲染，建好后重绘一次
    // 切到宝冠军口径（正常路径 selectSpecies 已等它建好，这里只是兜底）。
    if (opts.moveSlots > 0 && !championsExtraIndex) {
      const detailAtRender = detail
      void ensureChampionsExtraMoves().then((loaded) => {
        if (loaded && bodyEl && state.detail === detailAtRender) renderBody()
      })
    }
    if (speciesJustChanged) {
      speciesJustChanged = false
      if (opts.autoFillPopular || opts.autoFillMoves) {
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
          <span class="calc-move-detail-stats">类别 ${cls} · 威力 ${m.power ?? (m.powerCap ? `可变（最高${m.powerCap}）` : '—')} · 命中 ${m.accuracy ?? '—'} · PP ${m.pp ?? '—'} · 优先度 ${m.priority >= 0 ? `+${m.priority}` : m.priority}${m.secondaryChances?.length ? ` · 追加效果 ${m.secondaryChances.map((c) => `${c}%`).join('/')}` : ''}</span>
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
    if (bodyEl) bodyEl.innerHTML = '<p class="calc-note" style="margin-top:10px">正在加载宝可梦数据…</p>'
    try {
      // 宝冠军习得表索引与宝可梦数据并行加载：下面清招的 legal 集合
      // 按宝冠军口径算，索引没建好会退回主系列、把气象球这类招清掉。
      const [detail] = await Promise.all([
        getPokemonDetail(idOrName),
        opts.moveSlots > 0 ? ensureChampionsExtraMoves() : Promise.resolve(false),
      ])
      // 载入成功才清搜索框：失败时保留用户输入，不吞字。
      if (sheetPicker === api) {
        if (sheetSearchInput) sheetSearchInput.value = ''
        if (sheetSuggestBox) sheetSuggestBox.hidden = true
      }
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
      // 保留仍在新招式选项（宝冠军口径）里的招式，其余清除
      const nextForm = currentForm(detail, state.formKey)
      const legal = new Set(
        pickerMoveOptions(detail, nextForm).moves.map((m) => m.en),
      )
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
      members.push({
        nameZh: p.state.detail.nameZh ?? p.state.detail.nameEn,
        types: form.types,
        // 选了特性才计入联防（飘浮免地面等），没选不假设。
        abilitySlug: form.abilities.find((a) => a.nameEn === p.state.abilityEn)?.slug,
      })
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
  // 防守端（联防）：同步算，不依赖招式。按分级排：共同弱点 > 注意 >
  // 有换挡 > 没事；单只 ×4 不算盲点，不再只看最高倍率喊警报。
  const LEVEL_RANK: Record<CoverageRow['level'], number> = {
    common: 0,
    watch: 1,
    switch: 2,
    ok: 3,
  }
  const rows = teamCoverage(members).sort(
    (x, y) =>
      LEVEL_RANK[x.level] - LEVEL_RANK[y.level] ||
      y.weakCount - x.weakCount ||
      y.maxMult - x.maxMult ||
      x.resistCount + x.immuneCount - (y.resistCount + y.immuneCount),
  )
  const common = rows.filter((r) => r.level === 'common')
  const watch = rows.filter((r) => r.level === 'watch')
  const allWeak = rows.filter((r) => r.allWeak && r.level !== 'common')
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
    ${common.length > 0 ? `<div class="calc-result"><strong>共同弱点！</strong>${common.map((r) => `${TYPE_ZH[r.attackType] ?? r.attackType}（弱 ${r.weakCount} 只、抗/免只有 ${r.resistCount + r.immuneCount} 只）`).join('、')}。请优先补联防。</div>` : '<div class="calc-result">没有共同弱点。</div>'}
    ${watch.length > 0 ? `<p class="calc-note" style="margin-top:8px">注意（弱 2 只且无人抵抗/免疫）：${watch.map((r) => TYPE_ZH[r.attackType] ?? r.attackType).join('、')}。</p>` : ''}
    ${allWeak.length > 0 ? `<p class="calc-note" style="margin-top:8px">全队弱点（全员都被 ≥2 倍克制）：${allWeak.map((r) => TYPE_ZH[r.attackType] ?? r.attackType).join('、')}。</p>` : ''}
    <table class="calc-coverage-table">
      <thead><tr><th>攻击属性</th><th>弱 / 抗 / 免</th><th>分级</th><th style="text-align:center">最高倍率</th></tr></thead>
      <tbody>
        ${rows
          .map(
            (r) => `
          <tr class="${r.level === 'common' ? 'quad' : r.level === 'watch' ? 'watch' : ''}">
            <td>${typePillHtml(r.attackType)}</td>
            <td><details class="calc-cov-detail"><summary>弱${r.weakCount}·抗${r.resistCount}·免${r.immuneCount}</summary><span class="calc-cov-members">${r.memberMults.map((m) => `${esc(m.nameZh)} ×${m.mult}`).join('　')}</span></details></td>
            <td>${r.level === 'common' ? '共同弱点' : r.level === 'watch' ? '注意' : r.level === 'switch' ? '有换挡' : '没事'}</td>
            <td class="mult">×${r.maxMult}</td>
          </tr>`,
          )
          .join('')}
      </tbody>
    </table>`
}

/* ------------------------------------------------------------------ */
/* M-D 速度线速查表（v1.3.6；v1.3.9 按 Handy 原图版式重做）              */
/* 数据：M-D 名单取 champions-learnsets.json（281 只）+ 超级进化 85 只
 * （见 SPEED_TIER_MEGA_KEYS）；种族值取 PokeAPI 宝可梦条目（运行时现算，
 * 绝不抄参考图、绝不编造）；中文名取种子 all-species-names.json，形态
 * 标签与 pokeapi.ts 的 FORM_SUFFIX_ZH 同一套。
 * 版式照 Handy“M-D宝可梦速度线速查表”原图：按种族速度分档（120以上 …
 * 40以下），每只一格：放大立绘 + 种族值 / 无努力 / 满速 / 极速四数（不写名字）；
 * 顶部“会受特性影响提速的宝可梦”一节（特性 ×2 组 + 常见围巾组）照原图
 * 名单、数值现算；黄底 = mega 前后速度种族值不变。原图是宽密表，手机上
 * 改成每档多列网格紧凑呈现，整表几屏看完（不再是行=速度值的长表）。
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

/** 超级进化形态的 PokeAPI slug（85 只，与 champions-items.ts 里 85 颗可带
 * 超级进化石一一对应；2026-12-11 逐只对 PokeAPI 核实存在、种族值与 Handy
 * 原图分档一致）。learnsets 名单里没有超级进化行，速查表单独补上，种族值
 * 仍运行时从 PokeAPI 现拉现算。超能妙喵 / 米立龙的 mega 在 PokeAPI 按
 * 性别 / 形态拆条目（meowstic-male-mega、tatsugiri-curly-mega 等），
 * 进化石只有一颗，表里各取一只代表（速度种族值各形态相同）。 */
const SPEED_TIER_MEGA_KEYS: readonly string[] = [
  'abomasnow-mega', 'absol-mega', 'absol-mega-z', 'aerodactyl-mega',
  'aggron-mega', 'alakazam-mega', 'altaria-mega', 'ampharos-mega',
  'audino-mega', 'banette-mega', 'barbaracle-mega', 'baxcalibur-mega',
  'beedrill-mega', 'blastoise-mega', 'blaziken-mega', 'camerupt-mega',
  'chandelure-mega', 'charizard-mega-x', 'charizard-mega-y', 'chesnaught-mega',
  'chimecho-mega', 'clefable-mega', 'crabominable-mega', 'delphox-mega',
  'dragalge-mega', 'dragonite-mega', 'drampa-mega', 'eelektross-mega',
  'emboar-mega', 'excadrill-mega', 'falinks-mega', 'feraligatr-mega',
  'floette-mega', 'froslass-mega', 'gallade-mega', 'garchomp-mega',
  'garchomp-mega-z', 'gardevoir-mega', 'gengar-mega', 'glalie-mega',
  'glimmora-mega', 'golisopod-mega', 'golurk-mega', 'greninja-mega',
  'gyarados-mega', 'hawlucha-mega', 'heatran-mega', 'heracross-mega',
  'houndoom-mega', 'kangaskhan-mega', 'latias-mega', 'latios-mega',
  'lopunny-mega', 'lucario-mega', 'lucario-mega-z', 'malamar-mega',
  'manectric-mega', 'mawile-mega', 'medicham-mega', 'meganium-mega',
  'meowstic-male-mega', 'metagross-mega', 'pidgeot-mega', 'pinsir-mega',
  'pyroar-mega', 'raichu-mega-x', 'raichu-mega-y', 'sableye-mega',
  'salamence-mega', 'sceptile-mega', 'scizor-mega', 'scolipede-mega',
  'scovillain-mega', 'scrafty-mega', 'sharpedo-mega', 'skarmory-mega',
  'slowbro-mega', 'staraptor-mega', 'starmie-mega', 'steelix-mega',
  'swampert-mega', 'tatsugiri-curly-mega', 'tyranitar-mega', 'venusaur-mega',
  'victreebel-mega',
]
const SPEED_TIER_MEGA_KEY_SET = new Set(SPEED_TIER_MEGA_KEYS)

/** 超级进化中文名特例（其余 = 超级 + 物种中文名 + X/Y/Z 后缀）。 */
const SPEED_TIER_MEGA_NAME_ZH: Record<string, string> = {
  // 永恒之花花叶蒂的 mega，Handy 原图写作“超级永恒花花叶蒂”。
  'floette-mega': '超级永恒花花叶蒂',
}

/** 顶部“会受特性影响提速的宝可梦”一节的名单与顺序（照 Handy 原图；
 * 数值全部由种族值现算，不抄原图数字）。左组 = 特性触发后速度 ×2
 * （轻装 / 拨沙 / 悠游自如 / 叶绿素 / 碎裂铠甲 / 指挥官等），格里四数 =
 * 种族值 / 无努力×2 / 满速×2 / 极速×2；原图里红莲铠骑、超级巨沼怪、
 * 吃吼霸的无努力格是空的（触发条件不是开场就有），照做留空。
 * 注：原图摔角鹰人无努力写 138（未乘 2，与同组口径不一致），这里按
 * ×2 现算 276，不复制原图笔误。 */
const SPEED_TIER_BOOST_KEYS: readonly string[] = [
  'sneasler', // 大狃拉（轻装）
  'hawlucha', // 摔角鹰人（轻装）
  'lycanroc', // 鬃岩狼人-白昼（拨沙）
  'excadrill', // 龙头地鼠（拨沙）
  'overqwil', // 万针鱼（悠游自如）
  'venusaur', // 妙蛙花（叶绿素）
  'basculegion', // 幽尾玄鱼（悠游自如）
  'armarouge', // 红莲铠骑（碎裂铠甲）
  'swampert-mega', // 超级巨沼怪（悠游自如）
  'houndstone', // 墓扬犬（拨沙）
  'dondozo', // 吃吼霸（指挥官 +2 速度等级）
]
const SPEED_TIER_BOOST_NO_ZERO = new Set(['armarouge', 'swampert-mega', 'dondozo'])

/** 顶部右组“常见围巾”名单与顺序（照 Handy 原图；格里两数 =
 * 满速×围巾 / 极速×围巾，现算）。洛托姆一家取基础形态立绘（各形态
 * 速度种族值相同）。注：原图钢铠鸦写 205 / 225，对应种族 85，与官方
 * 种族 67 不符，这里按官方现算 178 / 196，不复制原图数字。 */
const SPEED_TIER_SCARF_KEYS: readonly string[] = [
  'latios', // 拉帝欧斯
  'garchomp', // 烈咬陆鲨
  'staraptor', // 姆克鹰
  'typhlosion-hisui', // 洗翠火暴兽
  'arcanine-hisui', // 洗翠风速狗
  'vivillon', // 彩粉蝶
  'rotom', // 洛托姆一家
  'corviknight', // 钢铠鸦
  'regidrago', // 雷吉铎拉戈
  'basculegion', // 幽尾玄鱼
  'pelipper', // 大嘴鸥
  'tyranitar', // 班基拉斯
]

/** 分档配色（照 Handy 原图由快到慢：蓝 → 绿 → 黄绿 → 黄 → 橙 → 红；
 * 与 SPEED_TIER_BANDS 同序，档头底色与种族值数字色共用）。 */
const SPEED_TIER_BAND_COLORS: readonly string[] = [
  '#1f7ac0', // 120以上
  '#2e9e4f', // 110-119
  '#57ab2a', // 100-109
  '#8fbc1f', // 90-99
  '#b5a51c', // 80-89
  '#c98a12', // 70-79
  '#d2691e', // 60-69
  '#c0392b', // 40-59
  '#922b21', // 40以下
]

/** 顶部一节的显示名特例（其余用行本身的中文名）。 */
const SPEED_TIER_TOP_NAME_ZH: Record<string, string> = {
  lycanroc: '鬃岩狼人-白昼',
  rotom: '洛托姆一家',
}

export interface SpeedTierRow {
  /** champions-learnsets 里的 key；超级进化行是 PokeAPI mega slug。 */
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
  /** 是否超级进化形态（黄底判定用）。 */
  isMega: boolean
}

interface SpeedTierLoadState {
  status: 'idle' | 'loading' | 'done'
  total: number
  loaded: number
  rows: SpeedTierRow[]
  failed: string[]
  /** 完整名单 keys（缓存 expectedKeys / 本次加载名单）；部分缓存靠它算缺失行。 */
  expectedKeys: string[]
  /** 表格是否已建（加载完成时建一次；重试成功后清掉重建；切栏重挂载后
   * 新容器里没有表，renderSpeedTiers 会按容器实际内容决定重建，不只看它）。 */
  tableBuilt: boolean
  promise: Promise<void> | null
}

const speedTierState: SpeedTierLoadState = {
  status: 'idle',
  total: 0,
  loaded: 0,
  rows: [],
  failed: [],
  expectedKeys: [],
  tableBuilt: false,
  promise: null,
}

/** 速查表进度监听（速度线面板渲染时注册；加载进度/完成时重绘速查表区）。
 * 计算器每次切栏都重挂载，只保留最新一次挂载的监听，旧的（指向已卸载
 * DOM）注册时先摘掉，不累积。 */
const speedTierListeners = new Set<() => void>()
let speedTierCurrentListener: (() => void) | null = null
function notifySpeedTierListeners(): void {
  for (const fn of [...speedTierListeners]) {
    try {
      fn()
    } catch {
      /* 忽略 */
    }
  }
}

/* ------------------------------------------------------------------ */
/* 速度线行数据持久化（v1.3.9；杀进程丢缓存修复）：                     */
/* 旧实现只存 localStorage、且整表零失败才存。真机/真浏览器实测两个坑： */
/*  1) localStorage 写入是缓冲的，App 被从后台划掉（杀进程）时还没落盘 */
/*     的写入直接丢——表加载完、缓存也"写了"，重进还是从零拉 366 只。  */
/*  2) 366 只里只要 1 只拉失败就整表不存，慢网下等于永远不缓存。       */
/* 修法：Cache Storage（pca-data-v1，SW activate 白名单保留、put 完成  */
/* 即落盘）作主存 + localStorage 双写做同步快路；加载途中增量存、部分  */
/* 行也存（expectedKeys 记完整名单），恢复时只补拉缺失行；localStorage */
/* 配额满时先淘汰可重建的大缓存（pokeapi 原始响应 / 图鉴详情）再重试。  */
/* 行数据只含速度种族值、立绘 id 与中英文名（zero/full/scarf 是        */
/* baseSpe 的纯函数，不存、恢复时重算）；立绘走现有图片缓存，不存图。   */
/* ------------------------------------------------------------------ */

/** localStorage 键（沿用 pca: 前缀，与 pca:myTeams、pca:favorites 同路）。
 * 键名保留 v2 不变：payload 里的 v 字段区分结构（v2 旧结构仍可读）。 */
const SPEED_TIERS_CACHE_KEY = 'pca:speedTiers:v2'
/** Cache Storage 键（与 remote-data.ts 的合成地址同路，pca-data-v1 内）。 */
const SPEED_TIERS_CACHE_STORAGE_KEY = 'https://pca-data.local/speed-tiers.json'
/** 缓存对应的规则；规则一变旧缓存即失效（另有名单 keys 集合校验）。 */
const SPEED_TIERS_CACHE_REGULATION = 'M-D'
/** 配额满时可淘汰的可重建缓存（pokeapi.ts 的原始响应 / 图鉴详情磁盘缓存，
 * 丢了都能重拉；速度表只有约 60KB，不该被它们挤掉）。 */
const SPEED_TIERS_EVICTABLE_KEYS = ['pca:pokeapi-cache:v1', 'pca:dex-detail-cache:v3']

/** 存盘行（不含 zero/full/scarf，恢复时由 baseSpe 重算）。 */
type SpeedTierCacheRow = Omit<SpeedTierRow, 'zero' | 'full' | 'scarf'>

interface SpeedTierCache {
  v: 3
  regulation: string
  /** 完整名单；rows 可以是子集（部分缓存），缺失行恢复时补拉。 */
  expectedKeys: string[]
  rows: SpeedTierCacheRow[]
}

function sameStringSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  const set = new Set(a)
  return b.every((x) => set.has(x))
}

/** 解析并校验一份缓存 payload（v3 当前结构 / v2 旧结构都认）。
 * 形状/版本/规则/每行字段有一项不对就返回 null；部分行（rows 是
 * expectedKeys 的真子集）合法，调用方补拉缺失行。 */
function parseSpeedTierCache(
  data: unknown,
): { expectedKeys: string[]; rows: SpeedTierRow[] } | null {
  if (!data || typeof data !== 'object') return null
  const d = data as {
    v?: unknown
    regulation?: unknown
    keys?: unknown
    expectedKeys?: unknown
    rows?: unknown
  }
  if (d.regulation !== SPEED_TIERS_CACHE_REGULATION) return null
  // v2：{ keys, rows }（keys 即完整名单且与 rows 一一对应）；v3：{ expectedKeys, rows }。
  const expectedRaw = d.v === 3 ? d.expectedKeys : d.v === 2 ? d.keys : null
  if (!Array.isArray(expectedRaw) || !Array.isArray(d.rows)) return null
  const expectedKeys = expectedRaw.filter(
    (k): k is string => typeof k === 'string' && k.length > 0,
  )
  if (expectedKeys.length === 0 || expectedKeys.length !== expectedRaw.length) return null
  if (new Set(expectedKeys).size !== expectedKeys.length) return null
  const expectedSet = new Set(expectedKeys)
  const seen = new Set<string>()
  const rows: SpeedTierRow[] = []
  for (const r of d.rows as Array<Partial<SpeedTierRow>>) {
    if (!r || typeof r.key !== 'string' || !expectedSet.has(r.key) || seen.has(r.key))
      return null
    seen.add(r.key)
    if (typeof r.pokemonSlug !== 'string' || typeof r.speciesSlug !== 'string') return null
    if (typeof r.artworkId !== 'number' || !Number.isFinite(r.artworkId) || r.artworkId <= 0)
      return null
    if (typeof r.nameZh !== 'string' || !r.nameZh) return null
    if (typeof r.nameEn !== 'string' || !r.nameEn) return null
    if (typeof r.baseSpe !== 'number' || !Number.isFinite(r.baseSpe) || r.baseSpe < 0 || r.baseSpe > 255)
      return null
    if (typeof r.isMega !== 'boolean') return null
    // zero/full/scarf 是 baseSpe 的纯函数：恢复时重算，脏数据自愈。
    const tiers = speedTiers(r.baseSpe)
    rows.push({
      key: r.key,
      pokemonSlug: r.pokemonSlug,
      speciesSlug: r.speciesSlug,
      artworkId: r.artworkId,
      nameZh: r.nameZh,
      nameEn: r.nameEn,
      baseSpe: r.baseSpe,
      zero: tiers.zero,
      full: tiers.full,
      scarf: tiers.scarf,
      isMega: r.isMega,
    })
  }
  if (rows.length === 0) return null
  rows.sort(
    (a, b) =>
      b.full - a.full || b.zero - a.zero || a.nameZh.localeCompare(b.nameZh, 'zh-Hans-CN'),
  )
  return { expectedKeys, rows }
}

/** 同步读 localStorage 缓存（快路：命中直接渲染，不等异步）。 */
function readSpeedTierCache(): { expectedKeys: string[]; rows: SpeedTierRow[] } | null {
  try {
    const raw = localStorage.getItem(SPEED_TIERS_CACHE_KEY)
    if (!raw) return null
    return parseSpeedTierCache(JSON.parse(raw) as unknown)
  } catch {
    return null
  }
}

/** 异步读 Cache Storage 缓存（主存：杀进程不丢；localStorage 没命中时用）。 */
async function readSpeedTierCacheStorage(): Promise<{
  expectedKeys: string[]
  rows: SpeedTierRow[]
} | null> {
  try {
    if (typeof caches === 'undefined') return null
    const cache = await caches.open(DATA_CACHE_NAME)
    const res = await cache.match(SPEED_TIERS_CACHE_STORAGE_KEY)
    if (!res) return null
    return parseSpeedTierCache((await res.json()) as unknown)
  } catch {
    return null
  }
}

/**
 * 写缓存（双写）：Cache Storage 主存（put 完成即落盘，杀进程不丢）+
 * localStorage 快路（下次同步恢复）。部分行也存，expectedKeys 记完整
 * 名单。localStorage 配额满时淘汰可重建大缓存后重试一次；两边都失败
 * 只影响下次要不要重拉，不影响本次显示。
 */
function saveSpeedTierCache(rows: SpeedTierRow[], expectedKeys: string[]): void {
  if (rows.length === 0 || expectedKeys.length === 0) return
  const payload: SpeedTierCache = {
    v: 3,
    regulation: SPEED_TIERS_CACHE_REGULATION,
    expectedKeys,
    rows: rows.map((r) => ({
      key: r.key,
      pokemonSlug: r.pokemonSlug,
      speciesSlug: r.speciesSlug,
      artworkId: r.artworkId,
      nameZh: r.nameZh,
      nameEn: r.nameEn,
      baseSpe: r.baseSpe,
      isMega: r.isMega,
    })),
  }
  const raw = JSON.stringify(payload)
  try {
    localStorage.setItem(SPEED_TIERS_CACHE_KEY, raw)
  } catch {
    // 配额满：淘汰可重建的大缓存再试一次（速度表约 60KB，腾出来必够）。
    try {
      for (const k of SPEED_TIERS_EVICTABLE_KEYS) localStorage.removeItem(k)
      localStorage.setItem(SPEED_TIERS_CACHE_KEY, raw)
    } catch {
      /* 仍失败：Cache Storage 主存还在，下次走异步恢复 */
    }
  }
  void (async () => {
    try {
      if (typeof caches === 'undefined') return
      const cache = await caches.open(DATA_CACHE_NAME)
      await cache.put(
        SPEED_TIERS_CACHE_STORAGE_KEY,
        new Response(raw, { headers: { 'content-type': 'application/json' } }),
      )
    } catch {
      /* Cache Storage 不可用：localStorage 快路还在 */
    }
  })()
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
  const isMega = SPEED_TIER_MEGA_KEY_SET.has(key)
  const nameZhBase = zhBySlug.get(mon.name) ?? zhBySlug.get(speciesSlug) ?? zhBySlug.get(key)
  const suffix = mon.name.startsWith(`${speciesSlug}-`) ? mon.name.slice(speciesSlug.length + 1) : ''
  const label = suffix ? SPEED_TIER_FORM_LABELS[suffix] : undefined
  // 超级进化名 = 超级 + 物种中文名 + X/Y/Z（种子里 mega slug 的中文名与
  // 基础物种相同，要自己拼；特例见 SPEED_TIER_MEGA_NAME_ZH）。
  // 中文名缺失时用英文名兜底（不留空行）；形态标签只在有中文名且后缀有标签时加。
  const megaSuffix = /-mega-([xyz])$/.exec(mon.name)?.[1]?.toUpperCase() ?? ''
  const nameZh = isMega
    ? (SPEED_TIER_MEGA_NAME_ZH[key] ??
      (nameZhBase ? `超级${nameZhBase}${megaSuffix}` : displayMoveName(mon.name)))
    : nameZhBase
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
    isMega,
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

/** 批量拉一批 key 的速度档（行随到随进，进度实时通知；单只失败自动重试
 * 一次，仍失败只记 failed）。拉到的行直接并入 speedTierState.rows 并增量
 * 存缓存（每 50 只存一次）：加载途中杀进程/切走，已拉到的行不丢。 */
async function loadSpeedTierRows(
  keys: string[],
  zhBySlug: Map<string, string>,
): Promise<{ rows: SpeedTierRow[]; failed: string[] }> {
  const rows: SpeedTierRow[] = []
  const failed: string[] = []
  let sinceSave = 0
  await Promise.all(
    keys.map(async (key) => {
      try {
        let row: SpeedTierRow
        try {
          row = await fetchSpeedTierRow(key, zhBySlug)
        } catch {
          // 慢网下单只超时/抖动很常见：隔一秒重试一次，别让一只拖住整表缓存。
          await new Promise((r) => window.setTimeout(r, 1000))
          row = await fetchSpeedTierRow(key, zhBySlug)
        }
        rows.push(row)
        if (!speedTierState.rows.some((r) => r.key === row.key)) {
          speedTierState.rows.push(row)
        }
        if (++sinceSave >= 50) {
          sinceSave = 0
          saveSpeedTierCache(speedTierState.rows, speedTierState.expectedKeys)
        }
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

function sortSpeedTierRows(rows: SpeedTierRow[]): SpeedTierRow[] {
  return rows.sort(
    (a, b) =>
      b.full - a.full || b.zero - a.zero || a.nameZh.localeCompare(b.nameZh, 'zh-Hans-CN'),
  )
}

/** 把恢复的缓存行装进状态并立刻显示（完整/部分都先显示，缺失行后台补）。 */
function restoreSpeedTierCache(cached: {
  expectedKeys: string[]
  rows: SpeedTierRow[]
}): void {
  speedTierState.rows = cached.rows
  speedTierState.expectedKeys = cached.expectedKeys
  speedTierState.failed = []
  speedTierState.total = cached.expectedKeys.length
  speedTierState.loaded = cached.rows.length
  speedTierState.tableBuilt = false
  speedTierState.status = 'done'
  notifySpeedTierListeners()
}

/**
 * 后台把恢复的缓存补完整：拿 learnsets 名单核对 expectedKeys，名单变了
 * （规则/版本更新）以新名单为准（旧行里不在新名单的丢掉）；缺失行
 * （部分缓存 / 名单新增）只补拉缺失的，补完合并存缓存并重建表。
 * 名单拉不到时按 expectedKeys 补缺失，不折腾已有行。
 */
async function completeSpeedTierCache(): Promise<void> {
  const restoredRows = speedTierState.rows
  const data = await loadChampionsLearnsets()
  const currentKeys = data ? [...Object.keys(data.species), ...SPEED_TIER_MEGA_KEYS] : []
  // 中间若已有新加载接管（状态不再是这份恢复数据），不要动它。
  if (speedTierState.rows !== restoredRows || speedTierState.status !== 'done') return
  const expectedKeys = currentKeys.length > 0 ? currentKeys : speedTierState.expectedKeys
  const expectedSet = new Set(expectedKeys)
  const kept = speedTierState.rows.filter((r) => expectedSet.has(r.key))
  const present = new Set(kept.map((r) => r.key))
  const missing = expectedKeys.filter((k) => !present.has(k))
  speedTierState.expectedKeys = expectedKeys
  speedTierState.total = expectedKeys.length
  if (missing.length === 0) {
    if (kept.length !== speedTierState.rows.length) {
      speedTierState.rows = sortSpeedTierRows(kept)
      speedTierState.loaded = kept.length
      speedTierState.tableBuilt = false
      saveSpeedTierCache(speedTierState.rows, expectedKeys)
      notifySpeedTierListeners()
    }
    return
  }
  // 有缺失行：已有表继续显示，后台只补缺失的（不切回整表加载进度）。
  speedTierState.rows = kept
  speedTierState.loaded = kept.length
  const zhBySlug = await loadSpeedTierZh()
  if (speedTierState.status !== 'done') return
  const { failed } = await loadSpeedTierRows(missing, zhBySlug)
  speedTierState.rows = sortSpeedTierRows(speedTierState.rows)
  speedTierState.failed = failed
  speedTierState.loaded = speedTierState.rows.length
  speedTierState.tableBuilt = false
  saveSpeedTierCache(speedTierState.rows, expectedKeys)
  notifySpeedTierListeners()
}

/**
 * 恢复一份缓存并补完整：先立刻显示，再看 Cache Storage 主存有没有更
 * 完整的一份（杀进程时 localStorage 可能只落盘了增量存的部分行，而
 * Cache Storage 里是完整版），有就升级到完整版，最后只补拉缺失行。
 */
async function restoreAndCompleteSpeedTierCache(cached: {
  expectedKeys: string[]
  rows: SpeedTierRow[]
}): Promise<void> {
  restoreSpeedTierCache(cached)
  const fromCacheStorage = await readSpeedTierCacheStorage()
  if (
    fromCacheStorage &&
    fromCacheStorage.rows.length > speedTierState.rows.length &&
    speedTierState.status === 'done'
  ) {
    restoreSpeedTierCache(fromCacheStorage)
    // 回填 localStorage 快路，下次同步恢复完整版。
    saveSpeedTierCache(fromCacheStorage.rows, fromCacheStorage.expectedKeys)
  }
  await completeSpeedTierCache()
}

/** 开始加载 M-D 速度线速查表（只启动一次）。
 * 恢复顺序：localStorage 同步快路 → Cache Storage 主存（杀进程不丢，
 * 取两边更完整的一份）→ 网络逐只拉。命中缓存立刻显示、零 PokeAPI
 * 请求，缺失行后台补拉；无缓存时逐只拉取，途中增量存缓存，完成
 * （含部分失败）也存。 */
function startSpeedTierLoad(): void {
  if (speedTierState.promise || speedTierState.status !== 'idle') return
  const cached = readSpeedTierCache()
  if (cached) {
    void restoreAndCompleteSpeedTierCache(cached)
    return
  }
  speedTierState.status = 'loading'
  speedTierState.promise = (async () => {
    const fromCacheStorage = await readSpeedTierCacheStorage()
    if (fromCacheStorage) {
      restoreSpeedTierCache(fromCacheStorage)
      // 回填 localStorage 快路，下次同步恢复。
      saveSpeedTierCache(fromCacheStorage.rows, fromCacheStorage.expectedKeys)
      speedTierState.promise = null
      await completeSpeedTierCache()
      return
    }
    const [data, zhBySlug] = await Promise.all([loadChampionsLearnsets(), loadSpeedTierZh()])
    const keys = data ? [...Object.keys(data.species), ...SPEED_TIER_MEGA_KEYS] : []
    speedTierState.expectedKeys = keys
    speedTierState.total = keys.length
    speedTierState.rows = []
    notifySpeedTierListeners()
    const { failed } = await loadSpeedTierRows(keys, zhBySlug)
    speedTierState.rows = sortSpeedTierRows(speedTierState.rows)
    speedTierState.failed = failed
    speedTierState.status = 'done'
    speedTierState.promise = null
    // 部分失败也存：下次恢复只补缺失行，不再整表重拉。
    saveSpeedTierCache(speedTierState.rows, keys)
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
    const { failed: stillFailed } = await loadSpeedTierRows(failed, zhBySlug)
    speedTierState.rows = sortSpeedTierRows(speedTierState.rows)
    speedTierState.failed = stillFailed
    speedTierState.loaded = speedTierState.rows.length
    speedTierState.status = 'done'
    speedTierState.promise = null
    saveSpeedTierCache(
      speedTierState.rows,
      speedTierState.expectedKeys.length > 0
        ? speedTierState.expectedKeys
        : speedTierState.rows.map((r) => r.key),
    )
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
    <section class="card calc-title-card">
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
    <section class="card calc-panel" data-panel="speed" hidden><h2>速度线</h2><div class="calc-side-card calc-side-card--solo"><div id="speedPicker"></div></div><div id="speedResult"></div><div id="speedCompare"></div><div id="speedTiers"></div></section>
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
        <span class="calc-mult-wrap"><span class="calc-mult-x" aria-hidden="true">×</span><input type="number" id="dmgOtherMult" value="1" min="0" step="0.1"></span>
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
    <p class="calc-note" style="margin-top:4px">等级随招式物特自动对应，不用手动换。</p>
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
  // 倍率快捷按钮：点一下直接填数重算，不用手输；当前倍率对应的 chip 高亮，
  // 输入框手输后也同步高亮（视觉：倍率是一组开关，不是孤零零的空框）。
  const multInput = dmgOptionsEl.querySelector('#dmgOtherMult') as HTMLInputElement
  const syncMultChips = (): void => {
    const cur = multInput.value.trim()
    dmgOptionsEl.querySelectorAll<HTMLButtonElement>('[data-mult]').forEach((b) => {
      b.classList.toggle('active', b.dataset.mult === cur)
    })
  }
  multInput.addEventListener('input', syncMultChips)
  multInput.addEventListener('change', syncMultChips)
  dmgOptionsEl.querySelectorAll<HTMLButtonElement>('[data-mult]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = dmgOptionsEl.querySelector('#dmgOtherMult') as HTMLInputElement
      input.value = btn.dataset.mult ?? '1'
      syncMultChips()
      void recomputeDamage()
    })
  })
  syncMultChips()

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
    // 属性增强道具（木炭 / 神秘水滴 / 妖精之羽等 18 件）：招式属性对得上时威力 ×1.2。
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
      dmgResultEl.innerHTML = '<p class="calc-note" style="margin-top:12px">请在攻击方选一个招式。</p>'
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
    // 结果卡第二行要压进一行：只留倍率数字，×1 不写（默认就是 ×1），
    // “效果不好 / 绝佳”这类定性词省掉，倍率本身就是结论；本系只写“本系”。
    const effText = (eff: number): string =>
      eff === 0 ? '无效' : eff === 1 ? '' : `×${eff}`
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
        // 天气先改招式本身（气象球变属性+威力、日光束/日光刃减半等），
        // 之后相克 / 本系 / 道具属性加成 / 天气倍率全按变化后的属性算。
        const adj = weatherAdjustedMove(move.nameEn, move.type, move.power, move.accuracy, weather)
        const eff = typeEffectiveness(adj.type, defForm.types)
        const isPhysical = move.category === 'physical'
        const { statMult, dmgMult } = itemAttackMult(atk.itemEn, move.category, eff, adj.type)
        const attackStat = Math.floor((isPhysical ? atkStats.atk : atkStats.spa) * statMult)
        let defenseStat = isPhysical ? defStats.def : defStats.spd
        if (def.itemEn === 'Assault Vest' && !isPhysical) defenseStat = Math.floor(defenseStat * 1.5)
        const result = calcDamage({
          attackStat,
          defenseStat,
          power: adj.power,
          defenderHp: defStats.hp,
          stab: atkForm.types.includes(adj.type),
          effectiveness: eff,
          crit,
          burn: burn && isPhysical,
          weatherMult: adj.weatherMult,
          itemMult: dmgMult,
          otherMult: screenMult * otherMult,
          attackStage: atkStage,
          defenseStage: defStage,
        })
        // 徽标口径与招式列表一致：能选的都是宝冠军能学的，不再标“未核验”。
        // 实战出现过标赛季；池内能学但没实战数据标“宝冠军可学”；已存配置
        // 里的学不了招式标“宝冠军学不了”；池外物种退回主系列，标“主系列招式”。
        const atkRow = championsRowMovesFor(atk.detail, atkForm)
        const legality = atkChampionsMoves.has(move.nameEn.trim().toLowerCase())
          ? { status: 'verified', label: `M${currentSeason} 实战出现` }
          : atkRow?.some((m) => championsMoveKey(m.en) === championsMoveKey(move.nameEn))
            ? { status: 'core', label: '宝冠军可学' }
            : atkRow
              ? { status: 'unverified', label: '宝冠军学不了' }
              : { status: 'unverified', label: '主系列招式' }
        const koGreen = result.koChance > 0
        return `<div class="calc-dmg-card">
          <div class="calc-dmg-card-head">
            <span class="calc-dmg-card-name"><strong>${esc(move.nameZh ?? move.nameEn)}</strong>${typePillHtml(adj.type)}
              <span class="calc-badge ${legality.status}">${esc(legality.label)}</span></span>
            <span class="calc-dmg-card-num">${result.min} – ${result.max}</span>
          </div>
          <div class="calc-dmg-card-sub">威力 ${adj.power} · ${isPhysical ? '物理' : '特殊'}${effText(eff) ? ` · ${effText(eff)}` : ''}${atkForm.types.includes(adj.type) ? ' · 本系' : ''} · 命中 ${adj.accuracy ?? '—'}</div>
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

  /** 选择器当前配置的速度（没选宝可梦时 null；与 renderSpeed 同一套公式）。 */
  function pickerSpeed(p: PickerHandle): number | null {
    const s = p.state
    const form = currentForm(s.detail, s.formKey)
    if (!s.detail || !form) return null
    const n = NATURES.find((x) => x.en === s.natureEn)
    const mult = n?.plus === 'spe' ? 1.1 : n?.minus === 'spe' ? 0.9 : 1
    return calcSpeed(form.baseStats.spe, s.points.spe, mult)
  }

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
    return pickerSpeed(speedPicker)
  }

  /* ---------------- 双精灵比速（v1.3.9） ---------------- */
  /* 放在速查表上面：两只各一个选择器，各自默认填最常见性格 + 速度努力
   * （可改），复用速度线同一套自动填（autoFillSpeed）与速度计算；算出
   * 各自速度并排显示，直接标出谁更快、快多少。 */

  const speedCompareEl = panelsEl.querySelector('#speedCompare') as HTMLElement
  speedCompareEl.innerHTML = `
    <div class="calc-speed-compare" data-speed-compare>
      <h3 class="calc-cov-title">双精灵比速</h3>
      <div class="calc-versus">
        <div class="calc-side-card"><span class="calc-side-label">宝可梦 A</span><div id="spdCmpA"></div></div>
        <div class="calc-side-card"><span class="calc-side-label">宝可梦 B</span><div id="spdCmpB"></div></div>
      </div>
      <div data-speed-compare-result></div>
    </div>`

  const spdCmpA = createPicker(panelsEl.querySelector('#spdCmpA') as HTMLElement, {
    title: '比速宝可梦 A',
    showNature: true,
    showPoints: true,
    showItem: false,
    showAbility: false,
    moveSlots: 0,
    cellCard: true,
    autoFillSpeed: true,
    onChange: renderSpeedCompare,
  })
  const spdCmpB = createPicker(panelsEl.querySelector('#spdCmpB') as HTMLElement, {
    title: '比速宝可梦 B',
    showNature: true,
    showPoints: true,
    showItem: false,
    showAbility: false,
    moveSlots: 0,
    cellCard: true,
    autoFillSpeed: true,
    onChange: renderSpeedCompare,
  })

  /** 双精灵比速结果：两只的速度并排显示，快的那边高亮，直接标谁更快、快多少。 */
  function renderSpeedCompare(): void {
    const box = speedCompareEl.querySelector('[data-speed-compare-result]') as HTMLElement | null
    if (!box) return
    const a = spdCmpA.state
    const b = spdCmpB.state
    const aForm = currentForm(a.detail, a.formKey)
    const bForm = currentForm(b.detail, b.formKey)
    if (!a.detail || !aForm || !b.detail || !bForm) {
      box.innerHTML = '<p class="calc-note">各选一只宝可梦，默认填最常见性格 + 速度努力，可再改。</p>'
      return
    }
    const aSpeed = pickerSpeed(spdCmpA)
    const bSpeed = pickerSpeed(spdCmpB)
    if (aSpeed === null || bSpeed === null) {
      box.innerHTML = ''
      return
    }
    const aNature = NATURES.find((n) => n.en === a.natureEn)
    const bNature = NATURES.find((n) => n.en === b.natureEn)
    const aName = a.detail.nameZh ?? a.detail.nameEn
    const bName = b.detail.nameZh ?? b.detail.nameEn
    const verdict =
      aSpeed > bSpeed
        ? `<strong>${esc(aName)} 更快</strong>，快 ${aSpeed - bSpeed} 点`
        : bSpeed > aSpeed
          ? `<strong>${esc(bName)} 更快</strong>，快 ${bSpeed - aSpeed} 点`
          : `同速 ${aSpeed}，先手随机`
    const side = (
      name: string,
      speed: number,
      natureZh: string | undefined,
      natureEn: string,
      points: number,
      faster: boolean,
    ): string => `
      <div class="calc-speed-compare-side${faster ? ' is-faster' : ''}">
        <span class="calc-speed-compare-name">${esc(name)}</span>
        <strong class="calc-speed-compare-num">${speed}</strong>
        <span class="calc-speed-compare-sub">${esc(natureZh ?? natureEn)} · 速度 ${points} 点</span>
      </div>`
    box.innerHTML = `
      <div class="calc-result calc-speed-compare-result">
        <div class="calc-speed-compare-row">
          ${side(aName, aSpeed, aNature?.zh, a.natureEn, a.points.spe, aSpeed > bSpeed)}
          <span class="calc-speed-compare-vs">VS</span>
          ${side(bName, bSpeed, bNature?.zh, b.natureEn, b.points.spe, bSpeed > aSpeed)}
        </div>
        <div class="calc-speed-compare-verdict">${verdict}</div>
      </div>`
  }
  renderSpeedCompare()

  const speedTiersEl = panelsEl.querySelector('#speedTiers') as HTMLElement
  // 加载进度变化时重绘速查表区（行随到随进的是进度行；表格完成时建一次，
  // 切栏重挂载后新容器无表时重建）。只保留最新挂载的监听。
  if (speedTierCurrentListener) speedTierListeners.delete(speedTierCurrentListener)
  speedTierCurrentListener = renderSpeedTiers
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
      // total 为 0 是刚进页在读 Cache Storage 主存（几十毫秒），不显示计数。
      const progressText =
        st.total > 0
          ? `正在加载 M-D 速度线…（${st.loaded} / ${st.total}）`
          : '正在加载 M-D 速度线…'
      const progress = speedTiersEl.querySelector('[data-speed-tiers-progress]')
      if (!progress) {
        speedTiersEl.innerHTML = `
          <div class="calc-speed-tiers" data-speed-tiers data-total="${st.total}" data-loaded="${st.loaded}" data-failed="0">
            <h3 class="calc-cov-title">M-D 速度线速查表</h3>
            <p class="calc-note" data-speed-tiers-progress>${progressText}</p>
          </div>`
      } else {
        progress.textContent = progressText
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
    // 切栏回来计算器是重挂载的：模块状态 tableBuilt 还是 true，但新容器
    // 里没有表。按容器实际内容判断，缺表就重建（旧实现只看 tableBuilt，
    // 切栏回来整个速查表板块消失）。
    if (!st.tableBuilt || !speedTiersEl.querySelector('[data-speed-tiers]')) {
      /* Handy 原图版式（v1.3.9 重做）：顶部“会受特性影响提速的宝可梦”
       * 一节（特性 ×2 组 + 常见围巾组，名单照原图、数值现算），下面
       * “双打对战中可能会登场的宝可梦”按种族速度分档（120以上 … 40以下），
       * 每只一格：放大立绘 + 种族值 / 无努力 / 满速 / 极速四数（不写名字），档内按
       * 种族值从高到低。超级进化单列（85 只），黄底 = mega 前后速度种族值
       * 不变（与原图图例一致）。原图是宽密表，手机上每档改多列网格紧凑
       * 呈现，整表几屏看完。数值全部由官方种族值现算（calc.ts 的
       * speedTierColumns），不抄原图数字。 */
      const byKey = new Map(st.rows.map((r) => [r.key, r]))
      // 黄底判定：mega 行与同物种基础行比速度种族值。
      const baseBySpecies = new Map<string, SpeedTierRow>()
      for (const r of st.rows) {
        if (!r.isMega && !baseBySpecies.has(r.speciesSlug)) baseBySpecies.set(r.speciesSlug, r)
      }
      const sameSpeedMega = (r: SpeedTierRow): boolean =>
        r.isMega && baseBySpecies.get(r.speciesSlug)?.baseSpe === r.baseSpe
      const cell = (
        r: SpeedTierRow,
        nums: Array<{ v: number | null; cls?: string }>,
        title: string,
        nameZh = r.nameZh,
      ): string => `
        <div class="calc-speed-cell${sameSpeedMega(r) ? ' is-same' : ''}" data-key="${esc(r.key)}" data-base="${r.baseSpe}" title="${esc(title)}">
          <img class="calc-speed-sprite" src="${dexArtworkUrl(r.artworkId)}" alt="${esc(nameZh)}" loading="lazy" decoding="async" width="36" height="36" onerror="this.style.display='none'">
          <span class="calc-speed-nums">${nums
            .map((n) => `<span class="calc-speed-num${n.cls ? ` ${n.cls}` : ''}">${n.v ?? '—'}</span>`)
            .join('')}</span>
        </div>`
      const handyNums = (r: SpeedTierRow) => {
        const c = speedTierColumns(r.baseSpe)
        return [
          { v: r.baseSpe, cls: 'is-base' },
          { v: c.zero },
          { v: c.neutral32 },
          { v: c.maxPlus, cls: 'is-max' },
        ]
      }
      const handyTitle = (r: SpeedTierRow, nameZh = r.nameZh): string => {
        const c = speedTierColumns(r.baseSpe)
        return `${nameZh} 种族${r.baseSpe} 无努力${c.zero} 满速${c.neutral32} 极速${c.maxPlus}`
      }
      // 顶部一节：特性 ×2 组（四数 = 种族值 / 无努力×2 / 满速×2 / 极速×2，
      // 原图留空的三只无努力格照做）+ 常见围巾组（两数 = 满速×围巾 / 极速×围巾）。
      const boostCells = SPEED_TIER_BOOST_KEYS.map((k) => byKey.get(k))
        .filter((r): r is SpeedTierRow => !!r)
        .map((r) => {
          const c = speedTierColumns(r.baseSpe)
          const nameZh = SPEED_TIER_TOP_NAME_ZH[r.key] ?? r.nameZh
          return cell(
            r,
            [
              { v: r.baseSpe, cls: 'is-base' },
              { v: SPEED_TIER_BOOST_NO_ZERO.has(r.key) ? null : c.zero * 2 },
              { v: c.neutral32 * 2 },
              { v: c.maxPlus * 2, cls: 'is-max' },
            ],
            `${nameZh} 种族${r.baseSpe} 特性提速后 无努力${c.zero * 2} 满速${c.neutral32 * 2} 极速${c.maxPlus * 2}`,
            nameZh,
          )
        })
        .join('')
      const scarfCells = SPEED_TIER_SCARF_KEYS.map((k) => byKey.get(k))
        .filter((r): r is SpeedTierRow => !!r)
        .map((r) => {
          const c = speedTierColumns(r.baseSpe)
          const nameZh = SPEED_TIER_TOP_NAME_ZH[r.key] ?? r.nameZh
          return cell(
            r,
            [
              { v: c.scarfNeutral },
              { v: c.scarfMax, cls: 'is-max' },
            ],
            `${nameZh} 种族${r.baseSpe} 围巾满速${c.scarfNeutral} 围巾极速${c.scarfMax}`,
            nameZh,
          )
        })
        .join('')
      // 主表分档：档内按种族值降序，同值按名字。
      const bandRows = new Map<number, SpeedTierRow[]>()
      for (const r of st.rows) {
        const band = speedTierBand(r.baseSpe)
        const list = bandRows.get(band.min) ?? []
        list.push(r)
        bandRows.set(band.min, list)
      }
      const bandsHtml = SPEED_TIER_BANDS.filter((b) => (bandRows.get(b.min)?.length ?? 0) > 0)
        .map((b, bi) => {
          const list = (bandRows.get(b.min) ?? []).sort(
            (a, c) =>
              c.baseSpe - a.baseSpe || a.nameZh.localeCompare(c.nameZh, 'zh-Hans-CN'),
          )
          return `
          <div class="calc-speed-band" data-speed-band="${b.label}" style="--band:${SPEED_TIER_BAND_COLORS[bi]}">
            <div class="calc-speed-band-head"><span>${b.label}</span><span class="calc-speed-band-tier">${b.tier}</span><span class="calc-speed-band-count">${list.length} 只</span></div>
            <div class="calc-speed-grid">${list.map((r) => cell(r, handyNums(r), handyTitle(r))).join('')}</div>
          </div>`
        })
        .join('')
      speedTiersEl.innerHTML = `
        <div class="calc-speed-tiers" data-speed-tiers data-total="${st.total}" data-loaded="${st.loaded}" data-failed="${st.failed.length}">
          <h3 class="calc-cov-title">M-D 速度线速查表 · ${st.rows.length} 只</h3>
          <p class="calc-note" data-speed-tiers-mine></p>
          <div class="calc-speed-legend" data-speed-legend aria-label="每格四数位置：左上种族值，右上无努力，左下满速，右下极速">
            <span class="calc-speed-legend-title">每格</span>
            <span class="calc-speed-legend-grid" aria-hidden="true">
              <span class="is-base">种族值</span><span>无努力</span>
              <span>满速</span><span class="is-max">极速</span>
            </span>
            <span class="calc-speed-legend-note">满速 中性+32 · 极速 加速+32<br>黄底 mega 前后不变</span>
          </div>
          ${
            st.failed.length > 0
              ? `<p class="calc-error" data-speed-tiers-failed>${st.failed.length} 只加载失败：${st.failed.map(esc).join('、')}。<button type="button" class="secondary" data-speed-tiers-retry>重试</button></p>`
              : ''
          }
          <div class="calc-speed-band calc-speed-band--top" style="--band:#1f7ac0">
            <div class="calc-speed-band-head"><span>会受特性影响提速的宝可梦</span><span class="calc-speed-band-tier">后三数已 ×2</span></div>
            <div class="calc-speed-grid">${boostCells}</div>
            <div class="calc-speed-band-head calc-speed-band-head--sub"><span>常见围巾</span><span class="calc-speed-band-tier">左满速 · 右极速（已乘围巾）</span></div>
            <div class="calc-speed-grid">${scarfCells}</div>
          </div>
          <h4 class="calc-speed-main-title">双打对战中可能会登场的宝可梦</h4>
          ${bandsHtml}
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

  /** 只更新“我的速度”标记：汇总行 + 极速等于我的速度的格子描边，不重建表格。 */
  function updateSpeedTiersMarker(): void {
    const summary = speedTiersEl.querySelector('[data-speed-tiers-mine]')
    speedTiersEl
      .querySelectorAll('.calc-speed-cell--mine')
      .forEach((el) => el.classList.remove('calc-speed-cell--mine'))
    speedTiersEl.querySelectorAll('[data-speed-mine-badge]').forEach((el) => el.remove())
    const mySpeed = currentSpeed()
    if (!summary) return
    if (mySpeed === null) {
      summary.textContent = ''
      return
    }
    const slower = speedTierState.rows.filter((r) => r.full < mySpeed).length
    const equal = speedTierState.rows.filter((r) => r.full === mySpeed).length
    summary.textContent = `我的速度 ${mySpeed}：${slower} 只的极速比你慢（你先出手），${equal} 只极速和你相同。`
    const badge = document.createElement('span')
    badge.className = 'calc-speed-mine'
    badge.setAttribute('data-speed-mine-badge', '')
    badge.textContent = '▲ 我的速度'
    summary.appendChild(badge)
    // 主表格里极速（第四数）等于我的速度的描边标出；顶部一节是 ×2 / 围巾
    // 后的数，不参与标记。
    const mineKeys = new Set(
      speedTierState.rows.filter((r) => r.full === mySpeed).map((r) => r.key),
    )
    speedTiersEl
      .querySelectorAll<HTMLElement>('.calc-speed-band:not(.calc-speed-band--top) .calc-speed-cell')
      .forEach((el) => {
        if (el.dataset.key && mineKeys.has(el.dataset.key)) {
          el.classList.add('calc-speed-cell--mine')
        }
      })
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
    const scale = compareScaleMax({ name: aName, values: valuesA }, { name: bName, values: valuesB })
    const legend = `<div class="calc-chart-legend"><span><i style="background:${COMPARE_COLOR_A}"></i>${esc(aName)}</span><span><i style="background:${COMPARE_COLOR_B}"></i>${esc(bName)}</span><span class="calc-chart-scale">50级最终值 · 标尺 0–${scale}${cmpView === 'radar' ? ' · 每圈50' : ''}</span></div>`
    let viewHtml: string
    if (cmpView === 'bar') {
      viewHtml = `${legend}${compareBarSvg({ name: aName, values: valuesA }, { name: bName, values: valuesB })}`
    } else if (cmpView === 'radar') {
      viewHtml = `${legend}${compareRadarSvg({ name: aName, values: valuesA }, { name: bName, values: valuesB })}`
    } else {
      // 纯数字对比表（Mark 23:03：蝴蝶式看不出哪边高，同向双条又与
      // 柱形图重复，表格只做数字）：能力 | A 种族/最终 | B 种族/最终 | 差值。
      // 最终值高的一边加粗并染各自颜色（A 红、B 灰蓝）；差值 = A − B，
      // 正数左边 A 高染 A 色、负数右边 B 高染 B 色（Mark 23:08 定）。
      const totalBaseA = STAT_LABELS.reduce((s, [k]) => s + fa.baseStats[k], 0)
      const totalBaseB = STAT_LABELS.reduce((s, [k]) => s + fb.baseStats[k], 0)
      const totalFinA = valuesA.reduce((s, v) => s + v, 0)
      const totalFinB = valuesB.reduce((s, v) => s + v, 0)
      const cell = (side: 'a' | 'b', base: number, fin: number, otherFin: number): string =>
        `<div class="cmp-cell"><span class="cmp-base">${base} /</span> <strong class="${fin > otherFin ? `cmp-win cmp-win--${side}` : 'cmp-lose'}">${fin}</strong></div>`
      const diffCell = (finA: number, finB: number): string => {
        const d = finA - finB
        if (d === 0) return '<div class="cmp-cell cmp-diff-cell cmp-diff--even">0</div>'
        return `<div class="cmp-cell cmp-diff-cell cmp-diff--${d > 0 ? 'a' : 'b'}">${d > 0 ? '+' : '−'}${Math.abs(d)}</div>`
      }
      const row = (label: string, baseA: number, finA: number, baseB: number, finB: number, total = false): string =>
        `<div class="cmp-trow${total ? ' cmp-trow--total' : ''}" role="row">
          <div class="cmp-label">${label}</div>
          ${cell('a', baseA, finA, finB)}
          ${cell('b', baseB, finB, finA)}
          ${diffCell(finA, finB)}
        </div>`
      viewHtml = `
      <div class="calc-stat-table cmp-table" role="table" aria-label="${esc(aName)}与${esc(bName)}的能力对比表，种族值与50级最终值，差值为${esc(aName)}减${esc(bName)}">
        <div class="cmp-trow cmp-trow--head" role="row">
          <div class="cmp-label">能力</div>
          <div class="cmp-cell cmp-head-name"><i style="background:${COMPARE_COLOR_A}"></i><span class="cmp-head-title">${esc(aName)}</span><span class="cmp-head-sub">种族 / 最终</span></div>
          <div class="cmp-cell cmp-head-name"><i style="background:${COMPARE_COLOR_B}"></i><span class="cmp-head-title">${esc(bName)}</span><span class="cmp-head-sub">种族 / 最终</span></div>
          <div class="cmp-cell cmp-diff-cell">差值</div>
        </div>
        ${STAT_LABELS.map(([k, label]) => row(label, fa.baseStats[k], sa[k], fb.baseStats[k], sb[k])).join('')}
        ${row('总和', totalBaseA, totalFinA, totalBaseB, totalFinB, true)}
      </div>
      <p class="calc-note cmp-note">最终值为50级数值；差值正数表示${esc(aName)}高，负数表示${esc(bName)}高。</p>`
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
        autoFillMoves: true,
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
