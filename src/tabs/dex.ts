/**
 * 图鉴页签 — PokeAPI 实时拉取（CORS *）。
 * 九个世代 → 世代网格 → 单只详情（含形态切换 / 闪光切换 / 习得表）。
 * 习得表是主系列游戏的习得表：宝冠军能学的在前、学不了的在后并标注，
 * 依据 HoopaDex 的冠军招式池（M-D，见 src/lib/champions-learnsets.ts）；
 * 池子里没有的物种不分流、保持原样，池子里没有的招式当“未知”处理、不贴标签。
 */

import './dex.css'
import { fetchTeams } from '../lib/api'
import { loadSeedNames } from '../lib/names'
import { clearTeamsReturn, clearUsageReturn, consumeDexJump, requestTeamsQuery, requestTeamsReturn, requestUsageReturn, type DexJump } from '../lib/nav-handoff'
import { navigateTo } from '../lib/router'
import { TYPE_CHART, TYPE_COLORS, TYPE_ZH, TYPES, formatStatChange, statLinesHtml, typePillHtml } from '../lib/reference-data'
import { abilityStatLines } from '../lib/ability-stat-changes'
import { bestNameTier } from '../lib/search'
import { championsSidFor, getChampionsMoves, loadChampionsLearnsets, partitionLearnset } from '../lib/champions-learnsets'
import { bindComposingSearch } from '../lib/composition'
import { attachHorizontalSwipe } from '../lib/swipe'
import type { Team } from '../lib/types'
import {
  displayAbilityName,
  dexArtworkUrl,
  fillSpeciesZhNames,
  getAbilityDetail,
  getAllSpecies,
  getGameDexSpeciesList,
  getGenerationSpeciesList,
  getGenerations,
  getMoveDetail,
  getPokemonDetail,
  getSeedMoveDetail,
  itemSpriteUrl,
  knownPinyin,
  loadSeedAbilityDetails,
  loadSeedBalls,
  loadSeedEggGroups,
  loadSeedGameDexes,
  loadSeedItemDetails,
  loadSeedMoveDetails,
  megaShortLabel,
  preloadImage,
  resolveDetailTarget,
  searchSpeciesCandidates,
  spriteUrl,
  toSlug,
  Z_MOVE_SLUGS,
  type AbilityDetail,
  type DexBasics,
  type DexDetail,
  type DexFormData,
  type GenerationInfo,
  type MoveDetail,
  type SeedAbilityDetail,
  type SeedAbilityOwner,
  type SeedBallDetail,
  type SeedEggGroup,
  type SeedGameDex,
  type SeedItemDetail,
  type SeedMoveDetail,
  type SpeciesListItem,
} from '../lib/pokeapi'

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

import {
  installDexImgFallbacks,
  observeLazySrcImages,
  resetDexGridRetry,
  retryDexGridPlaceholderForArtwork,
} from '../lib/dex-images'
import {
  dexPrefetchStatusText,
  prioritizeDexArtworkPrefetch,
  startDexArtworkPrefetch,
} from '../lib/dex-prefetch'

/**
 * 网格 / 详情图片回落共用同一套（src/lib/dex-images.ts）：
 * 原画 → 失败重试 2 次（退避）→ 像素图 → 失败重试 1 次 →「暂无图片」占位，
 * 占位滚回视野时重新尝试原画。网格坚持用官方原画，像素图只做兜底。
 */
installDexImgFallbacks()

/**
 * 道具图鉴图标回落（v1.2.8，与 dex-images.ts 的网格回落同路，但道具图
 * 只有两级：本地 555 张（v1.2.9 起全量打进包里）→ PokeAPI 远程图 →
 * 藏掉只留文字，绝不破图）。
 * 供 img 内联 onerror 调用（window.__itemIconFallback）。
 */
function itemIconFallback(img: HTMLImageElement): void {
  if (img.dataset.stage === '1') {
    img.style.display = 'none'
    return
  }
  img.dataset.stage = '1'
  const remote = img.dataset.remote
  if (remote) {
    img.src = remote
    return
  }
  img.style.display = 'none'
}
;(window as unknown as { __itemIconFallback?: (img: HTMLImageElement) => void }).__itemIconFallback =
  itemIconFallback

/**
 * 属性徽标：统一用参考图样式的圆角药丸（typePillHtml，reference-data.ts），
 * 左半图标深色底盘 + 右半名字属性色底盘；药丸本身就是徽标，外面不套框。
 * 招式行里的属性图标直接复用它，不再另起样式。
 */
function typeChip(typeEn: string): string {
  return typePillHtml(typeEn)
}

/** 属性徽标：圆角药丸（左图标 + 右中文名 + 可选倍率），全 App 统一。 */
function typeBadge(typeEn: string, mult?: number): string {
  return typePillHtml(typeEn, mult)
}

/** 招式介绍：按版本全量分组展示（各版本介绍），相同文案的版本已合并。
 * 最新一条介绍与 effect 文本重复时不再单列一段（effect 就是最新风味
 * 文本）；effect 来自 effect_entries（18 招黑暗招式）时与版本介绍都
 * 保留。无风味文本时退回单段 effect。英文行在版本名后标“（英文）”。 */
function moveFlavorHtml(m: MoveDetail): string {
  const flavors = m.flavors ?? []
  if (flavors.length === 0) {
    return m.effectZh
      ? `<p style="margin:8px 0 0">${esc(m.effectZh)}</p>`
      : m.effectEn
        ? `<p style="margin:8px 0 0">${esc(m.effectEn)}</p><p class="dex-note" style="margin:4px 0 0">暂无中文说明，显示英文原文。</p>`
        : ''
  }
  const effectDup =
    (m.effectZh != null && flavors.some((f) => f.lang === 'zh' && f.text === m.effectZh)) ||
    (m.effectEn != null && flavors.some((f) => f.lang === 'en' && f.text === m.effectEn))
  const effectPart =
    !effectDup && m.effectZh
      ? `<p style="margin:8px 0 0">${esc(m.effectZh)}</p>`
      : !effectDup && m.effectEn
        ? `<p style="margin:8px 0 0">${esc(m.effectEn)}</p><p class="dex-note" style="margin:4px 0 0">暂无中文说明，显示英文原文。</p>`
        : ''
  const rows = flavors
    .map(
      (f) =>
        `<div class="dex-flavor-row"><span>${esc(f.lang === 'en' ? `${f.versions}（英文）` : f.versions)}</span><p>${esc(f.text)}</p></div>`,
    )
    .join('')
  return `${effectPart}<h3 class="dex-flavor-title">各版本介绍</h3><div class="dex-flavor">${rows}</div>`
}

/** 招式详情卡（习得表 / 招式图鉴共用）：中文说明优先，
 * 没有中文才显示英文原文并标注，绝不机翻、不编造。
 * 能力变化数值行（PokeAPI stat_changes 结构化数据，如剑舞“攻击 +2 级（×2）”）
 * 放在说明文字下方；计算器另有同款渲染（calculator.ts fillMoveDetail），
 * 两处共用 reference-data.ts 的 formatStatChange / statLinesHtml。 */
export function moveDetailCardHtml(m: MoveDetail): string {
  const cls = m.category === 'physical' ? '物理' : m.category === 'special' ? '特殊' : '变化'
  const statLines = (m.statChanges ?? []).map((c) => formatStatChange(c.stat, c.change))
  return `
    <div class="dex-move-detail">
      <strong>${esc(m.nameZh ?? m.nameEn)}</strong> ${m.nameZh ? `(${esc(m.nameEn)})` : ''}
      ${typeChip(m.type)}
      <br>类别：${cls}
      ${m.power !== null ? ` · 威力 ${m.power}` : m.powerCap ? ` · 威力 可变（最高${m.powerCap}）` : ' · 威力 —'}
      ${m.accuracy !== null ? ` · 命中 ${m.accuracy}` : ' · 命中 —'}
      · PP ${m.pp ?? '—'} · 优先度 ${m.priority >= 0 ? `+${m.priority}` : m.priority}${m.secondaryChances?.length ? ` · 追加效果 ${m.secondaryChances.map((c) => `${c}%`).join('/')}` : ''}
      ${moveFlavorHtml(m)}
      ${statLinesHtml(statLines)}
      <div class="dex-detail-close-row"><button type="button" class="secondary dex-detail-close">关闭</button></div>
    </div>`
}

/** 特性详情卡（图鉴详情页 / 特性图鉴共用），owners 只在特性图鉴里传。
 * 能力数值行（手核表 ability-stat-changes.ts，如威吓“对手攻击 -1 级（×2/3）”）
 * 放在说明文字下方；没核实的特性不显示数值行。 */
function abilityDetailCardHtml(a: AbilityDetail, owners?: SeedAbilityOwner[]): string {
  return `
    <div class="dex-move-detail">
      <strong>${esc(a.nameZh ?? a.nameEn)}</strong> ${a.nameZh ? `(${esc(a.nameEn)})` : ''}
      ${
        a.effectZh
          ? `<p style="margin:8px 0 0">${esc(a.effectZh)}</p>`
          : a.effectEn
            ? `<p style="margin:8px 0 0">${esc(a.effectEn)}</p><p class="dex-note" style="margin:4px 0 0">暂无中文说明，显示英文原文。</p>`
            : '<p style="margin:8px 0 0">暂无效果说明。</p>'
      }
      ${statLinesHtml(abilityStatLines(a.slug))}
      ${
        owners
          ? `<div class="dex-owners"><h4>拥有该特性的宝可梦</h4>${owners.length ? owners.map((o) => `<button type="button" class="dex-owner" data-species="${esc(o.species)}">${esc(o.zh ?? o.species)}${o.hidden ? ' <span class="dex-owner-hidden">梦特</span>' : ''}</button>`).join('') : '<p class="dex-note">暂无宝可梦拥有该特性。</p>'}</div>`
          : ''
      }
      <div class="dex-detail-close-row"><button type="button" class="secondary dex-detail-close">关闭</button></div>
    </div>`
}

/** 道具详情卡（道具图鉴行内展开）：中文说明（PokeAPI 中文 flavor）优先，
 * 效果只有英文原文时标注、不翻译、不编造；两项都没有时只写“暂无说明”。 */
const ITEM_GROUP_LABEL: Record<SeedItemDetail['group'], string> = {
  held: '携带道具',
  evolution: '进化道具',
  berry: '树果',
  medicine: '恢复药品',
}

/** 种子 categoryZh“专爱系列”是旧民间译名，官方大陆中文名是“讲究系列”，显示时映射（不改种子）。 */
const displayCategoryZh = (c: string): string => (c === '专爱系列' ? '讲究系列' : c)

function itemDetailCardHtml(slug: string, it: SeedItemDetail): string {
  return `
    <div class="dex-move-detail">
      <span class="dex-item-head">
        <img class="dex-item-icon" src="${itemSpriteUrl(slug)}" data-remote="${esc(it.sprite)}" alt="" loading="lazy" decoding="async" onerror="window.__itemIconFallback(this)">
        <strong>${esc(it.zh ?? it.en)}</strong> ${it.zh ? `(${esc(it.en)})` : ''}
        ${it.champions ? '<span class="dex-champ-badge">宝冠军可带</span>' : ''}
      </span>
      <br>分组：${ITEM_GROUP_LABEL[it.group]}${it.categoryZh !== ITEM_GROUP_LABEL[it.group] ? ` · 分类：${esc(displayCategoryZh(it.categoryZh))}` : ''}
      ${it.flavor ? `<p style="margin:8px 0 0">${esc(it.flavor)}</p>` : ''}
      ${
        it.effect
          ? `<p style="margin:8px 0 0">${esc(it.effect)}</p><p class="dex-note" style="margin:4px 0 0">效果暂无中文，显示英文原文。</p>`
          : ''
      }
      ${!it.flavor && !it.effect ? '<p style="margin:8px 0 0">暂无说明。</p>' : ''}
      <div class="dex-detail-close-row"><button type="button" class="secondary dex-detail-close">关闭</button></div>
    </div>`
}

/** 世代图鉴号范围（PokeAPI 世代数据不直接给范围，按全国图鉴号固定值）。 */
const GEN_RANGES: Record<number, [number, number]> = {
  1: [1, 151],
  2: [152, 251],
  3: [252, 386],
  4: [387, 493],
  5: [494, 649],
  6: [650, 721],
  7: [722, 809],
  8: [810, 905],
  9: [906, 1025],
}

/** 快捷名（与空间图鉴页一致）。 */
const QUICK_NAMES = [
  '席多蓝恩', '吃吼霸', '米立龙', '铝钢桥龙', '煤炭龟', '班基拉斯', '奇麒麟', '轰擂金刚猩',
  '仙子伊布', '大狃拉', '雷吉铎拉戈', '喷火龙', '炽焰咆哮虎', '大嘴鸥', '快龙', '仆刀将军',
]

/** 高手队伍缓存（详情页“出现在 N 支高手队伍里”计数用）。 */
let teamsForCount: Promise<Team[]> | null = null
function getTeamsForCount(): Promise<Team[]> {
  if (!teamsForCount) {
    teamsForCount = fetchTeams()
      .then(({ teams }) => teams)
      .catch(() => [])
  }
  return teamsForCount
}

let outsideClickBound = false

export function mountDex(el: HTMLElement): void {
  // 每次挂载都从初始状态进：搜索框清空、联想收起、回到世代目录，
  // 不停在上次那只宝可梦（会话状态不持久化，见 main.ts 的重置规则）。
  let generations: GenerationInfo[] = []
  let genId: number | null = null
  let species: SpeciesListItem[] = []
  let query = ''
  /** 当前正在搜的查询串（含组字中的拼音）：联想结果回来后拿它判旧，
   * 组字中查询串是拼回的完整串（已提交汉字+未上屏拼音），与 value 不一致、
   * 不能拿 value 判旧（见 bindComposingSearch）。 */
  let liveQuery = ''
  let typeFilter: string | null = null
  /** 图鉴浏览方式：按世代 / 按游戏（默认按世代；选择记 localStorage）。 */
  const BROWSE_MODE_KEY = 'pca:dex-browse-mode'
  let browseMode: 'gen' | 'game' = 'gen'
  try {
    browseMode = localStorage.getItem(BROWSE_MODE_KEY) === 'game' ? 'game' : 'gen'
  } catch {
    /* 隐私模式等读不到时用默认 */
  }
  /** 快捷宝可梦 chips 默认收起（v1.1.5：16 个占 4 行太占地方、文字太多）；
   * 展开状态记 localStorage，点“常用宝可梦 ▾”展开/收起。 */
  const QUICK_OPEN_KEY = 'pca:dex-quick-open'
  let quickOpen = false
  try {
    quickOpen = localStorage.getItem(QUICK_OPEN_KEY) === '1'
  } catch {
    /* 隐私模式等读不到时用默认 */
  }
  /** 世代网格排序：正序 / 倒序（默认正序；选择记 localStorage，切世代/游戏不重置）。 */
  const GRID_ORDER_KEY = 'pca:dex-grid-order'
  let gridOrder: 'asc' | 'desc' = 'asc'
  try {
    gridOrder = localStorage.getItem(GRID_ORDER_KEY) === 'desc' ? 'desc' : 'asc'
  } catch {
    /* 隐私模式等读不到时用默认 */
  }
  /** 当前网格标题（世代名 / 游戏名，网格上方工具条显示）。 */
  let gridTitle = ''
  /** 当前网格显示顺序的图鉴号（正序/倒序切换时同步反转，详情滑动按此走）。 */
  let currentGridIds: number[] = []
  /** 同页签内返回时恢复滚动位置（只恢复一次；按视图分键，避免串味）。
   * 复用使用率页的 pendingScrollY 写法（usage.ts）：rAF 后 window.scrollTo。
   * 网格格子图 56×56 固定尺寸 + content-visibility 预留 160px 块高，
   * 懒加载图片不改变布局，单次 rAF 恢复即可，不会被顶走。 */
  const pendingDexScroll = new Map<string, number>()
  function rememberDexScroll(view: 'grid' | 'list' | 'egg'): void {
    pendingDexScroll.set(view, window.scrollY)
  }
  function restoreDexScroll(view: 'grid' | 'list' | 'egg'): void {
    const y = pendingDexScroll.get(view)
    if (y === undefined) return
    pendingDexScroll.delete(view)
    requestAnimationFrame(() => window.scrollTo(0, y))
  }
  let detail: DexDetail | null = null
  /** 详情页左右滑动的顺序表：从图鉴网格点进来时记下当前网格的顺序
   * （同一世代 / 同一筛选 / 同一搜索结果）；从队伍、使用率、蛋群、
   * 跳转进来时没有列表上下文，滑动不启用。 */
  let detailSwipeList: number[] | null = null
  let formKey = ''
  let shiny = false
  let selectedMove: string | null = null
  /** 习得表当前版本（v1.3.5）：默认宝冠军；切详情 / 形态时重置回宝冠军。 */
  let learnsetVersion: 'champions' | 'scarlet-violet' | 'sword-shield' = 'champions'
  /** 图鉴详情页当前展开的特性（形态切换后只恢复当前形态仍有的特性）。 */
  let selectedAbility: string | null = null
  /** 从队伍页 / 使用率页跳过来时记下回跳信息（详情页 FAB“← 返回队伍 /
   * “← 返回使用率”用）。 */
  let activeJump: DexJump | null = null
  /** 招式行懒加载观察器：详情重绘（形态/闪光切换）时先断开旧的，避免泄漏。 */
  let moveIo: IntersectionObserver | null = null
  el.innerHTML = `
    <section class="card dex-head-card">
      <h2>图鉴</h2>
      <div class="dex-subtabs" role="tablist" aria-label="图鉴分类">
        <button type="button" data-dex-mode="species" class="active">宝可梦</button>
        <button type="button" data-dex-mode="move">招式</button>
        <button type="button" data-dex-mode="ability">特性</button>
        <button type="button" data-dex-mode="item">道具</button>
        <button type="button" data-dex-mode="ball">精灵球</button>
        <button type="button" data-dex-mode="egg">蛋群</button>
      </div>
      <div id="dexSpeciesHead">
      <div class="dex-browse-row">
        <button type="button" data-browse="gen" class="active">按世代</button>
        <button type="button" data-browse="game">按游戏</button>
      </div>
      <div class="dex-search-row">
        <div class="dex-search-wrap">
          <input id="dexSearch" type="search" autocomplete="off" value="${esc(query)}" aria-label="搜索宝可梦">
          <div id="dexSuggest" class="dex-suggest" hidden></div>
        </div>
        <button type="button" id="dexGoBtn">查图鉴</button>
      </div>
      <button type="button" class="dex-quick-toggle" id="dexQuickToggle" aria-expanded="${quickOpen ? 'true' : 'false'}">常用宝可梦 <span class="dex-quick-chevron">${quickOpen ? '▴' : '▾'}</span></button>
      <div class="dex-quick" id="dexQuick"${quickOpen ? '' : ' hidden'}>
        ${QUICK_NAMES.map((n) => `<button type="button" data-quick="${esc(n)}">${esc(n)}</button>`).join('')}
      </div>
      <div id="dexCacheStatus" class="dex-cache-status" hidden></div>
      <div id="dexCacheDiag" class="dex-cache-status" hidden></div>
      </div>
    </section>
    <div class="dex-layout" id="dexLayout" style="margin-top:12px"><div id="dexBody"></div><aside id="dexDetailSide" class="dex-detail-side" hidden></aside></div>
    <div id="dexMovePane" hidden>
      <section class="card">
        <div class="dex-search-row">
          <div class="dex-search-wrap">
            <input id="dexMoveSearch" type="search" autocomplete="off" aria-label="搜索招式">
          </div>
        </div>
        <div class="dex-filter-row" id="dexMoveTypeFilter"></div>
        <div class="dex-filter-row" id="dexMoveCatFilter"></div>
        <div class="dex-filter-row" id="dexMoveZFilter"></div>
      </section>
      <div id="dexMoveList" style="margin-top:12px"></div>
    </div>
    <div id="dexAbilityPane" hidden>
      <section class="card">
        <div class="dex-search-row">
          <div class="dex-search-wrap">
            <input id="dexAbilitySearch" type="search" autocomplete="off" aria-label="搜索特性">
          </div>
        </div>
      </section>
      <div id="dexAbilityList" style="margin-top:12px"></div>
    </div>
    <div id="dexItemPane" hidden>
      <section class="card">
        <div class="dex-search-row">
          <div class="dex-search-wrap">
            <input id="dexItemSearch" type="search" autocomplete="off" placeholder="搜索道具" aria-label="搜索道具">
          </div>
        </div>
        <div class="dex-filter-row" id="dexItemGroupFilter"></div>
        <div class="dex-filter-row" id="dexItemChampFilter"></div>
      </section>
      <div id="dexItemList" style="margin-top:12px"></div>
    </div>
    <div id="dexBallPane" hidden>
      <section class="card">
        <div class="dex-search-row">
          <div class="dex-search-wrap">
            <input id="dexBallSearch" type="search" autocomplete="off" aria-label="搜索精灵球">
          </div>
        </div>
      </section>
      <div id="dexBallList" style="margin-top:12px"></div>
    </div>
    <div id="dexEggPane" hidden>
      <section class="card">
        <div class="dex-search-row">
          <div class="dex-search-wrap">
            <input id="dexEggSearch" type="search" autocomplete="off" aria-label="搜索蛋群或宝可梦">
          </div>
        </div>
      </section>
      <div id="dexEggList" style="margin-top:12px"></div>
    </div>
    <button id="dexFab" class="dex-fab" type="button" hidden></button>
  `

  const body = el.querySelector('#dexBody') as HTMLElement
  const dexLayout = el.querySelector('#dexLayout') as HTMLElement
  const detailSide = el.querySelector('#dexDetailSide') as HTMLElement

  /**
   * v1.3.7 桌面端图鉴详情侧栏（F2）：只动布局结构，不动图片加载与数据逻辑。
   * ≥1024px 且从图鉴网格 / 游戏图鉴点进来（genId/gameSlug 有值）时，
   * 详情渲染进右侧栏、网格留在左侧；队伍/使用率/蛋群跳进来、搜索直达
   * （无网格上下文）与手机端仍是整页详情（渲染进 #dexBody）。
   * 详情相关的 body.querySelector 一律走 detailHost()，列表渲染
   * （renderGenerations/renderGeneration/renderGameDex）走 hideDetailSide()。
   */
  function detailSideActive(): boolean {
    // jsdom 没有 matchMedia（旧环境同理）：退回 innerWidth 判断，
    // 与媒体查询同义（≥1024px），不是测试特判。
    const wide =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(min-width: 1024px)').matches
        : window.innerWidth >= 1024
    return wide && (genId !== null || gameSlug !== null)
  }
  function detailHost(): HTMLElement {
    return detailSideActive() ? detailSide : body
  }
  function showDetailSide(): void {
    detailSide.hidden = false
    dexLayout.classList.add('dex-has-detail')
  }
  /** 彻底关掉侧栏（回到列表/网格时）：清内容、去布局 class。 */
  function hideDetailSide(): void {
    detailSide.hidden = true
    detailSide.innerHTML = ''
    dexLayout.classList.remove('dex-has-detail')
  }
  /** 侧栏顶部的“✕ 关闭详情”：只关详情、不重渲染网格（滚动位置原地保留）。 */
  function closeDetailSide(): void {
    hideDetailSide()
    detail = null
    selectedMove = null
    selectedAbility = null
    hideFab()
    invalidateDetailLoad()
  }
  const fab = el.querySelector('#dexFab') as HTMLButtonElement
  const searchInput = el.querySelector('#dexSearch') as HTMLInputElement
  const suggestBox = el.querySelector('#dexSuggest') as HTMLElement

  function showFab(label: string, onClick: () => void): void {
    fab.hidden = false
    fab.textContent = label
    fab.onclick = onClick
  }

  function hideFab(): void {
    fab.hidden = true
    fab.onclick = null
  }

  /**
   * 回到列表/网格时清掉物种搜索：query 状态、待回联想、搜索框值、联想框。
   * 搜完从详情点悬浮返回，旧词不能留在搜索框里——回列表时搜索框还写
   * 着“烈空坐”，进的网格还会被旧词过滤。liveQuery 也清，否则在途的
   * 联想回包会把下拉重新顶出来（fetchSuggestions 靠它拦截过期回包）。
   */
  function clearDexQuery(): void {
    query = ''
    liveQuery = ''
    searchInput.value = ''
    suggestBox.hidden = true
  }

  /** 详情页悬浮返回按钮：按当前浏览位置回蛋群 / 世代网格 / 游戏图鉴网格 / 列表。 */
  function showDetailFab(): void {
    if (detailReturn === 'egg') {
      showFab('← 返回蛋群', () => {
        detailReturn = null
        clearDexQuery()
        setDexMode('egg')
      })
    } else if (genId !== null) {
      const id = genId
      showFab('← 返回这一世代', () => void renderGeneration(id))
    } else if (gameSlug !== null) {
      const slug = gameSlug
      showFab('← 返回该游戏图鉴', () => void renderGameDex(slug))
    } else {
      showFab('← 返回这一世代', () => void renderGenerations())
    }
  }

  // 按世代 / 按游戏切换（默认按世代；切浏览方式回到列表页）。
  el.querySelectorAll<HTMLButtonElement>('[data-browse]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.browse === browseMode)
    btn.addEventListener('click', () => {
      const mode = btn.dataset.browse as 'gen' | 'game'
      if (mode === browseMode) return
      browseMode = mode
      try {
        localStorage.setItem(BROWSE_MODE_KEY, mode)
      } catch {
        /* 隐私模式等写不进时忽略 */
      }
      el.querySelectorAll<HTMLButtonElement>('[data-browse]').forEach((b) => {
        b.classList.toggle('active', b.dataset.browse === mode)
      })
      // 切浏览方式回到列表页：把物种搜索框的旧查询也清掉，否则新列表会被
      // 上一个搜索词过滤（比如搜完太乐巴戈斯再切按游戏，帕底亚图鉴会显示 0 只）。
      clearDexQuery()
      void renderGenerations()
    })
  })

  /* ---------------- 世代目录 ---------------- */

  async function renderGenerations(): Promise<void> {
    hideDetailSide()
    detail = null
    genId = null
    gameSlug = null
    detailReturn = null
    // 回到列表页就清掉物种搜索：详情/网格的悬浮返回、重试都走这里。
    clearDexQuery()
    // 详情还在加载就回来：在途回包不准再碰视图（见 invalidateDetailLoad）。
    invalidateDetailLoad()
    // 离开详情回到图鉴浏览：丢弃待用的回跳（v1.3.3），之后再进队伍页
    // 不应再滚回那支旧队伍。
    clearTeamsReturn()
    clearUsageReturn()
    hideFab()
    if (browseMode === 'game') {
      body.innerHTML = '<div class="dex-loading">正在加载游戏列表…</div>'
      try {
        if (!gameDexes) gameDexes = await loadSeedGameDexes()
        if (gameDexes.length === 0) {
          body.innerHTML = '<p class="dex-note">游戏图鉴数据暂不可用。</p>'
          return
        }
        body.innerHTML = `
        <h2 class="dex-section-title">全国图鉴 · 按游戏</h2>
        <div class="dex-gen-list">
          ${gameDexes
            .map(
              (d) => `
            <button type="button" class="dex-gen-row" data-game="${esc(d.slug)}">
              <span class="dex-gen-main">
                <strong>${esc(d.zh)}</strong>
                <span>${esc(d.gameZh ?? '全部世代')}</span>
              </span>
              <span class="dex-gen-count">${d.count} 只</span>
              <span class="dex-gen-arrow">›</span>
            </button>`,
            )
            .join('')}
        </div>`
        body.querySelectorAll<HTMLButtonElement>('[data-game]').forEach((btn) => {
          btn.addEventListener('click', () => {
            rememberDexScroll('list')
            void renderGameDex(btn.dataset.game ?? '')
          })
        })
      } catch (e) {
        body.innerHTML = `<p class="dex-error">游戏列表加载失败：${esc(e instanceof Error ? e.message : String(e))}。请检查网络后重试。</p>
        <button type="button" class="secondary" id="dexRetry">重试</button>`
        const retry = body.querySelector('#dexRetry') as HTMLButtonElement
        retry.addEventListener('click', () => void renderGenerations())
      }
      // 从网格返回游戏列表时回到刚才滑到的位置（只恢复一次）。
      restoreDexScroll('list')
      return
    }
    body.innerHTML = '<div class="dex-loading">正在加载世代列表…</div>'
    try {
      if (generations.length === 0) generations = await getGenerations()
      body.innerHTML = `
        <h2 class="dex-section-title">全国图鉴 · 按世代</h2>
        <div class="dex-gen-list">
          ${generations
            .map((g) => {
              const range = GEN_RANGES[g.id]
              return `
            <button type="button" class="dex-gen-row" data-gen="${g.id}">
              <span class="dex-gen-num">${g.id}</span>
              <span class="dex-gen-main">
                <strong>${esc(g.labelZh)}</strong>
                <span>${range ? `No.${range[0]}–${range[1]}` : ''}</span>
              </span>
              <span class="dex-gen-count">${g.count} 只</span>
              <span class="dex-gen-arrow">›</span>
            </button>`
            })
            .join('')}
        </div>`
      body.querySelectorAll<HTMLButtonElement>('.dex-gen-row').forEach((btn) => {
        btn.addEventListener('click', () => {
          rememberDexScroll('list')
          void renderGeneration(Number(btn.dataset.gen))
        })
      })
    } catch (e) {
      body.innerHTML = `<p class="dex-error">世代列表加载失败：${esc(e instanceof Error ? e.message : String(e))}。请检查网络后重试。</p>
        <button type="button" class="secondary" id="dexRetry">重试</button>`
      const retry = body.querySelector('#dexRetry') as HTMLButtonElement
      retry.addEventListener('click', () => void renderGenerations())
    }
    // 从网格返回世代列表时回到刚才滑到的位置（只恢复一次）。
    restoreDexScroll('list')
  }

  /* ---------------- 世代网格 ---------------- */

  function filteredSpecies(): SpeciesListItem[] {
    const q = query.trim().toLowerCase()
    return species.filter((s) => {
      if (!q) return true
      return (
        // 带拼音：网格过滤与联想同一套匹配，汉字+拼音混打（如「拉帝ya」）
        // 上屏后网格也要能过滤出来，不能只认汉字/英文。
        bestNameTier(q, s.nameZh, s.nameEn, knownPinyin(s.nameEn)) >= 0 ||
        String(s.id).startsWith(q)
      )
    })
  }

  function renderGrid(): void {
    const list = filteredSpecies()
    // 排序：按显示编号（游戏图鉴用该游戏的图鉴编号，世代网格用全国图鉴号）。
    const sorted = [...list].sort((a, b) => {
      const ka = a.displayNo ?? a.id
      const kb = b.displayNo ?? b.id
      return gridOrder === 'asc' ? ka - kb : kb - ka
    })
    currentGridIds = sorted.map((x) => x.id)
    // 重渲染前断开失败占位观察器（旧占位随 innerHTML 一起销毁）。
    resetDexGridRetry()
    body.innerHTML = `
      <div class="dex-grid-bar">
        <span>${esc(gridTitle)} · ${sorted.length} 只</span>
        <button type="button" id="dexGridOrder">${gridOrder === 'asc' ? '正序 ↓' : '倒序 ↑'}</button>
      </div>
      <div class="dex-grid">
        ${sorted
          .map(
            (s, i) => `
          <button type="button" class="dex-cell" data-id="${s.id}">
            ${
              // v1.3.7 可见图优先：首屏 18 张照常挂 src（eager + 高优先级），
              // 首屏外的只留 data-lazy-src、不挂 src——浏览器原生 lazy 会把视口
              // 上下约 1250px 内的图全拉起来（实测一屏 39 张抢带宽，首屏
              // 12 张要 4–8 秒）；改由 IntersectionObserver 滚近 200px
              // 再挂 src（见 dex-images.ts observeLazySrcImages），
              // 首屏图独占带宽先出。
              i < 18
                ? `<img src="${s.sprite}" data-artwork="${s.sprite}" data-full="${s.spriteFull ?? ''}" alt="${esc(s.nameZh ?? s.nameEn)}" loading="eager" fetchpriority="high" decoding="async" onerror="window.__dexImgFallback(this)">`
                : `<img data-lazy-src="${s.sprite}" data-artwork="${s.sprite}" data-full="${s.spriteFull ?? ''}" alt="${esc(s.nameZh ?? s.nameEn)}" loading="lazy" decoding="async" onerror="window.__dexImgFallback(this)">`
            }
            <div class="dex-cell-id">No.${s.displayNo ?? s.id}</div>
            <div class="dex-cell-name">${esc(s.nameZh ?? s.nameEn)}</div>
            <div class="dex-cell-en">${esc(s.nameEn)}</div>
          </button>`,
          )
          .join('') || '<p class="dex-note">没有匹配的宝可梦。</p>'}
      </div>`
    body.querySelector('#dexGridOrder')?.addEventListener('click', (e) => {
      gridOrder = gridOrder === 'asc' ? 'desc' : 'asc'
      try {
        localStorage.setItem(GRID_ORDER_KEY, gridOrder)
      } catch {
        /* 隐私模式等写不进时忽略 */
      }
      // 只反转顺序（v1.4.5）：把现有格子节点倒序挪一遍复用，不重建
      // 1025 格约 5125 个节点、不重绑 1025 个点击、图片不重新加载。
      const grid = body.querySelector('.dex-grid')
      if (grid) {
        const cells = [...grid.children].reverse()
        for (const cell of cells) grid.appendChild(cell)
        currentGridIds.reverse()
        ;(e.currentTarget as HTMLElement).textContent = gridOrder === 'asc' ? '正序 ↓' : '倒序 ↑'
      } else {
        renderGrid()
      }
    })
    body.querySelectorAll<HTMLButtonElement>('.dex-cell').forEach((btn) => {
      btn.addEventListener('click', () => {
        rememberDexScroll('grid')
        // 详情页左右滑动按这个网格的顺序走（同一世代 / 同一筛选 / 同一搜索结果）。
        void openDetail(Number(btn.dataset.id), { swipeList: [...currentGridIds] })
      })
    })
    // 首屏外图片懒挂 src（v1.3.7）：只观察本次渲染出的 data-src 图。
    observeLazySrcImages(body)
    // 全量原画预取（v1.2.3）：后台渐进式缓存全部 1025 只原画；当前世代优先，
    // 滚到哪基本都已缓存、直接从本地出。旧的“只预热下 18 张”已并入全量引擎。
    prioritizeDexArtworkPrefetch(sorted.map((s) => s.id))
    // 从详情页返回时回到刚才滑到的位置（只恢复一次；初次进网格无待恢复值）。
    restoreDexScroll('grid')
  }

  async function renderGeneration(id: number): Promise<void> {
    // 新进网格不被旧搜索词过滤（详情“← 返回这一世代”走这里）。
    clearDexQuery()
    hideDetailSide()
    genId = id
    gameSlug = null
    detail = null
    detailReturn = null
    invalidateDetailLoad()
    clearTeamsReturn()
    clearUsageReturn()
    gridTitle = `第${id}世代`
    showFab('← 世代目录', () => void renderGenerations())
    body.innerHTML = '<div class="dex-loading">正在加载该世代宝可梦…</div>'
    try {
      // 种子中文名先并入映射，再取列表：网格只等 1 次请求就渲染，
      // 种子里没有的名字在后台逐个补、补好就地更新格子文字。
      await loadSeedNames()
      species = await getGenerationSpeciesList(id)
      renderGrid()
      void fillSpeciesZhNames(species, (item) => {
        if (genId !== id) return // 已切走，不再更新
        const cell = body.querySelector(
          `.dex-cell[data-id="${item.id}"] .dex-cell-name`,
        )
        if (cell) cell.textContent = item.nameZh ?? item.nameEn
      })
    } catch (e) {
      body.innerHTML = `<p class="dex-error">加载失败：${esc(e instanceof Error ? e.message : String(e))}</p>
        <button type="button" class="secondary" id="dexRetry">重试</button>`
      const retry = body.querySelector('#dexRetry') as HTMLButtonElement
      retry.addEventListener('click', () => void renderGeneration(id))
    }
  }

  /** 打开某个游戏的图鉴列表（按该游戏图鉴的编号顺序，种子数据，离线可用）。 */
  async function renderGameDex(slug: string): Promise<void> {
    // 新进网格不被旧搜索词过滤（详情“← 返回该游戏图鉴”走这里）。
    clearDexQuery()
    hideDetailSide()
    gameSlug = slug
    genId = null
    detail = null
    detailReturn = null
    invalidateDetailLoad()
    clearTeamsReturn()
    clearUsageReturn()
    if (!gameDexes) gameDexes = await loadSeedGameDexes()
    const dex = gameDexes.find((d) => d.slug === slug)
    gridTitle = dex ? `${dex.zh}${dex.gameZh ? ` · ${dex.gameZh}` : ''}` : '游戏图鉴'
    showFab('← 游戏列表', () => void renderGenerations())
    body.innerHTML = '<div class="dex-loading">正在加载该游戏图鉴…</div>'
    try {
      // 种子里中文名齐全（生成时已并入 species.json），不用再逐个补名。
      await loadSeedNames()
      species = await getGameDexSpeciesList(slug)
      renderGrid()
    } catch (e) {
      body.innerHTML = `<p class="dex-error">加载失败：${esc(e instanceof Error ? e.message : String(e))}</p>
        <button type="button" class="secondary" id="dexRetry">重试</button>`
      const retry = body.querySelector('#dexRetry') as HTMLButtonElement
      retry.addEventListener('click', () => void renderGameDex(slug))
    }
  }

  /* ---------------- 详情页 ---------------- */

  function currentForm(): DexFormData | undefined {
    return detail?.forms.find((f) => f.key === formKey) ?? detail?.forms[0]
  }

  /** 基本资料板块（v1.1.3）：全部取自详情页已拉的 species / pokemon 响应，
   * 不多发请求；没有的数据标“—”，绝不编造。蛋群名可点，跳到蛋群图鉴展开该群。 */
  function basicsHtml(b: DexBasics, form: DexFormData): string {
    const fmtPct = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(1))
    // ♂/♀ 用内联 SVG 画（矢量路径，不会被系统字体裁切）：v1.1.5 补丁的
    // 文字版在 iPhone 上符号底部会被圆圈裁掉（♂ 箭头尖、♀ 十字下半截缺失）。
    const maleSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="13" r="6"/><path d="M14.5 8.5 20 3"/><path d="M15.8 3H20v4.2"/></svg>`
    const femaleSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="9" r="5.5"/><path d="M12 14.5V21"/><path d="M8.5 17.5h7"/></svg>`
    const genderText =
      b.gender.kind === 'none'
        ? '无性别'
        : `<span class="dex-gender"><span class="dex-gender-badge dex-gender-male">${maleSvg}</span>${fmtPct(b.gender.malePct)}%</span> / <span class="dex-gender"><span class="dex-gender-badge dex-gender-female">${femaleSvg}</span>${fmtPct(b.gender.femalePct)}%</span>`
    const legendText = [b.isLegendary ? '传说宝可梦' : '', b.isMythical ? '幻之宝可梦' : '']
      .filter(Boolean)
      .join(' · ')
    const rows: Array<[string, string]> = [
      ['性别比例', genderText],
      ['孵化', b.hatchCycles == null ? '—' : `${b.hatchCycles} 周期 · ${b.hatchSteps ?? '—'} 步`],
      [
        '捕获率',
        b.captureRate == null
          ? '—'
          : `${b.captureRate}${b.captureChancePct == null ? '' : `（满血精灵球约 ${fmtPct(b.captureChancePct)}%）`}`,
      ],
      [
        '蛋群',
        b.eggGroups.length
          ? b.eggGroups
              .map(
                (g) =>
                  `<button type="button" class="dex-basic-link" data-egg-group="${esc(g.slug)}">${esc(g.zh)}</button>`,
              )
              .join(' · ')
          : '—',
      ],
      ['初始亲密度', b.baseHappiness == null ? '—' : String(b.baseHappiness)],
      ['成长速度', b.growthRateZh ?? '—'],
      ['基础经验值', form.baseExperience == null ? '—' : String(form.baseExperience)],
    ]
    if (legendText) rows.push(['分类', legendText])
    return `
    <div class="dex-basics">
      ${rows.map(([k, v]) => `<div class="dex-basic-row"><span>${k}</span><span>${v}</span></div>`).join('')}
    </div>
    ${
      b.flavorTexts.length
        ? `
    <h3 class="dex-flavor-title">各版本图鉴描述</h3>
    <div class="dex-flavor">
      ${b.flavorTexts.map((f) => `<div class="dex-flavor-row"><span>${esc(f.versions)}</span><p>${esc(f.text)}</p></div>`).join('')}
    </div>`
        : ''
    }`
  }

  /** 形态行（形态按钮 + 闪光按钮）：renderDetail 与第二阶段补齐共用。 */
  let lastFormRowKeys = ''
  function formRowHtml(): string {
    const form = currentForm()
    if (!detail || !form) return ''
    return `${detail.forms
      .map(
        (f) =>
          `<button type="button" data-form="${esc(f.key)}" class="${f.key === form.key ? '' : 'secondary'}">${esc(megaShortLabel(f.labelZh))}${f.isMega ? ' ★' : ''}</button>`,
      )
      .join('')}${
      form.hasShiny
        ? `<button type="button" class="dex-shiny-btn ${shiny ? 'active' : ''}" id="dexShinyBtn" aria-label="闪光"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M9 7 L10 13 L16 14 L10 15 L9 21 L8 15 L2 14 L8 13 Z M16 4 L16.6 7.4 L20 8 L16.6 8.6 L16 12 L15.4 8.6 L12 8 L15.4 7.4 Z"/></svg></button>`
        : ''
    }`
  }
  function bindFormRow(): void {
    detailHost().querySelectorAll<HTMLButtonElement>('[data-form]').forEach((btn) => {
      btn.addEventListener('click', () => {
        // 点已选中的形态不重绘整页详情（v1.4.5 同值守卫）。
        if ((btn.dataset.form ?? '') === currentForm()?.key) return
        formKey = btn.dataset.form ?? ''
        // 形态切换只重绘详情卡，不重置闪光开关；新形态无闪光图时自动回落普通。
        const next = currentForm()
        if (next && !next.hasShiny) shiny = false
        renderDetail()
        // 新形态的闪光图立即预取，切闪光时命中缓存秒出（v1.4.4）。
        if (next?.hasShiny && !shiny) void preloadImage(next.shinySprite)
      })
    })
    const shinyBtn = detailHost().querySelector('#dexShinyBtn') as HTMLButtonElement | null
    shinyBtn?.addEventListener('click', () => {
      // 闪光切换只换大图 src + 按钮高亮（v1.4.4）：此前走 renderDetail
      // 整页 innerHTML 重建——种族值/弱点/基本资料/习得表（上百个招式
      // 按钮）全部重排、事件全量重绑、队伍计数重算，手机上明显卡顿。
      // 闪光与普通除大图外无任何内容差异，不需要重绘。
      const form = currentForm()
      const img = detailHost().querySelector<HTMLImageElement>('#dexDetailArtImg')
      if (!form || !img) {
        shiny = !shiny
        renderDetail()
        return
      }
      shiny = !shiny
      shinyBtn.classList.toggle('active', shiny)
      const artSrc = shiny ? form.shinySprite : form.sprite
      const pixelSrc = shiny ? form.shinySpritePixel : form.spritePixel
      img.dataset.artwork = artSrc
      img.dataset.stage = '0'
      img.dataset.retries = '0'
      if (pixelSrc && pixelSrc !== artSrc) img.dataset.full = pixelSrc
      else delete img.dataset.full
      img.src = artSrc
      // 切回去的那张也预取（多半已在 SW 图片缓存里，空操作）。
      void preloadImage(shiny ? form.sprite : form.shinySprite)
    })
  }
  /**
   * 第二阶段形态到齐后只刷新形态行：不重绘整页、不换形态、不动滚动。
   * 形态没变时直接跳过（单形态宝可梦第二阶段无事可做）。
   */
  function refreshFormRow(): void {
    const row = detailHost().querySelector('.dex-form-row')
    if (!row || !detail) return
    const keys = detail.forms.map((f) => f.key).join('|')
    if (keys === lastFormRowKeys) return
    lastFormRowKeys = keys
    row.innerHTML = formRowHtml()
    bindFormRow()
  }

  /**
   * 习得表按属性分组渲染（v1.3.5，AG 反馈：和冠军一样按属性分类），
   * 再按宝冠军招式池分流：宝冠军能学的在前、学不了的在后并标注。
   * 分流输入是全部版本组习得表的并集（form.learnsetUnion，v1.3.9）——
   * 只取最新组会漏掉老游戏才有的招式，“宝冠军不可学”就不全。
   * 属性来自种子招式详情表（938 招，getSeedMoveDetail），不编造；
   * 种子里查不到属性的招式进“其他”组、排最后。分流依据 HoopaDex
   * 冠军招式池（M-D，种子 src/data/seed/champions-learnsets.json，
   * 见生成脚本 scripts/gen-champions-learnsets.mjs）；物种不在池子里
   * 时不分流、标题保持“习得表（主系列）”、页签标“宝冠军（未进）”并
   * 明说未进宝冠军；池子里没有的招式按白皮书
   * 规则当“未知”处理，单独成组、不贴“宝冠军不可学”标签。
   * 分组顺序按 TYPES（冠军内部的属性顺序）；组内保持原习得顺序。
   * 招式行做成招式图鉴样式（v1.3.9）：中文名 + 英文名、属性徽标、
   * 物理/特殊/变化、威力、命中、PP、优先度——宝冠军没有升级学招的
   * 概念，等级前缀（含“进化时”）与习得方式小标签都去掉，数据直接
   * 取种子招式详情表，不再等 enrichMoveRows 逐行现网补。填完再绑
   * 点招式行的点击、恢复之前展开的招式详情——renderDetail 里原来
   * 那三处都移到这里，因为招式按钮现在是异步填出来的。
   */
  async function renderLearnsetByType(form: DexFormData): Promise<void> {
    const container = detailHost().querySelector('[data-learnset]') as HTMLElement | null
    if (!container) return
    const [, championsLearnsets] = await Promise.all([loadSeedMoveDetails(), loadChampionsLearnsets()])
    // 形态切换会重绘 body、旧容器脱离文档：只给还连着的容器填。
    if (!container.isConnected) return
    // 版本视图（朱 / 紫、剑 / 盾）不走冠军分流，按学习方式分组渲染。
    if (learnsetVersion !== 'champions') {
      renderLearnsetVersion(form, container)
      return
    }
    // 宝冠军分流输入：全部版本组习得表的并集（老游戏才有的招式也在内）。
    // learnsetUnion 是 v1.3.9 新字段；没有它（如旧缓存）回落到最新组。
    const flat: Array<{ moveEn: string; moveZh?: string; level?: number; methodZh: string }> =
      form.learnsetUnion ??
      form.learnset.flatMap((g) => g.entries.map((e) => ({ ...e, methodZh: g.methodZh })))
    if (flat.length === 0) {
      container.innerHTML = '<p class="dex-note">该形态暂无习得表数据。</p>'
      return
    }
    // 宝冠军视图的招式行：招式图鉴样式（v1.3.9）。等级（含“进化时”）与
    // 习得方式都不显示——宝冠军没有升级学招的概念；数据直接取种子招式
    // 详情表，种子里没有的招式只显示名字、其余留“—”，不编造。
    // 类型徽标位始终占位（没数据也留空 span），保证六列起始位置对齐。
    const championsRowHtml = (e: (typeof flat)[number]): string => {
      const d = getSeedMoveDetail(e.moveEn)
      const zh = d?.zh ?? e.moveZh ?? e.moveEn
      const en = d?.en ?? e.moveEn
      const type = d?.type ?? ''
      const pri = d ? (d.priority >= 0 ? `+${d.priority}` : `${d.priority}`) : '—'
      return `<button type="button" class="dex-dex-row" data-move="${esc(e.moveEn)}"><span class="dex-dex-name">${esc(zh)}<span class="dex-dex-en">${esc(en)}</span></span><span class="dex-dex-meta"><span class="dex-dex-type">${type ? typeBadge(type) : ''}</span><span class="dex-dex-tag">${d ? moveCatZh(d.category) : ''}</span><span class="dex-dex-tag">威力 ${d?.power ?? '—'}</span><span class="dex-dex-tag">命中 ${d?.accuracy ?? '—'}</span><span class="dex-dex-tag">PP ${d?.pp ?? '—'}</span><span class="dex-dex-tag">优先度 ${pri}</span></span></button>`
    }
    // 按属性分组（与原来一致）：组内保持原习得顺序，“其他”组排最后。
    const typeOrder = new Map(TYPES.map((t, i) => [t.en, i]))
    const renderTypeGroups = (entries: typeof flat): string => {
      const groups = new Map<string, typeof flat>()
      for (const e of entries) {
        const type = getSeedMoveDetail(e.moveEn)?.type ?? ''
        const key = typeOrder.has(type) ? type : 'unknown'
        const arr = groups.get(key) ?? []
        arr.push(e)
        groups.set(key, arr)
      }
      const orderedKeys = [...groups.keys()].sort((a, b) => {
        if (a === 'unknown') return 1
        if (b === 'unknown') return -1
        return (typeOrder.get(a) ?? 99) - (typeOrder.get(b) ?? 99)
      })
      return orderedKeys
        .map(
          (type) => `
          <div class="dex-learnset-group">
            <h3>${type === 'unknown' ? '其他' : typeBadge(type)}</h3>
            <div class="dex-move-list">
              ${groups
                .get(type)!
                .map((e) => championsRowHtml(e))
                .join('')}
            </div>
          </div>`,
        )
        .join('')
    }
    // 宝冠军分流：物种在池子里才分；分流后标题改成“习得表”，
    // 不再写“（主系列）”——两组各自的标注已经说明来源。
    const speciesSlug = detail ? toSlug(detail.nameEn) : ''
    const sid = speciesSlug ? championsSidFor(form.key, speciesSlug, form.isMega, !!form.isSubForm) : null
    const championsMoves = sid ? await getChampionsMoves(sid) : undefined
    if (!container.isConnected) return
    const split = partitionLearnset(flat, championsMoves)
    // 池外判定（2026-12-31 Mark 反馈白马蕾冠王）：种子加载成功且 sid 不在
    // 导出里 = 该宝可梦未进宝冠军；种子没加载 / sid 算不出时不下结论。
    const outOfPool = !!(sid && championsLearnsets && !(sid in championsLearnsets.species))
    // 标题随分流走：分流时“习得表”，不分流（物种不在冠军池里）时保持
    // “习得表（主系列）”——从版本视图切回来时也要恢复，不能残留旧标题。
    // 池外时页签改标“宝冠军（未进）”并在表头明说，避免把主系列习得表
    // 误读成宝冠军能学的招式（与计算器“不在宝冠军池里，列主系列习得表”
    // 同一口径）；切形态进池时恢复“宝冠军”。
    const card = container.closest('.card')
    const title = card?.querySelector('h2')
    const championsChip = card?.querySelector('[data-dex-version="champions"]')
    if (championsChip) championsChip.textContent = outOfPool ? '宝冠军（未进）' : '宝冠军'
    if (!split) {
      if (title) title.textContent = '习得表（主系列）'
      container.innerHTML =
        (outOfPool ? '<p class="dex-note">该宝可梦未进宝冠军，以下是主系列习得表。</p>' : '') +
        renderTypeGroups(flat)
    } else if (split.nonChampions.length === 0 && split.unknown.length === 0) {
      // 池内且主系列招式全部宝冠军可学：标题不带“（主系列）”，整表即宝冠军可学。
      if (title) title.textContent = '习得表'
      container.innerHTML = `<div class="dex-learnset-split"><h3>宝冠军可学</h3>${renderTypeGroups(split.champions)}</div>`
    } else {
      if (title) title.textContent = '习得表'
      const sections: string[] = [
        `<div class="dex-learnset-split"><h3>宝冠军可学</h3>${renderTypeGroups(split.champions)}</div>`,
        `<div class="dex-learnset-split"><h3>宝冠军不可学</h3><p class="dex-note">以下招式在主系列游戏里能学，但在宝冠军里学不了。</p>${renderTypeGroups(split.nonChampions)}</div>`,
      ]
      if (split.unknown.length > 0) {
        sections.push(
          `<div class="dex-learnset-split"><h3>未确认</h3><p class="dex-note">以下招式在宝冠军招式池里查不到，暂时不判断能不能学。</p>${renderTypeGroups(split.unknown)}</div>`,
        )
      }
      container.innerHTML = sections.join('')
    }
    finishLearnsetRender(container, flat.map((e) => e.moveEn))
  }

  /**
   * 习得表渲染收尾（冠军分流 / 版本分组共用）：绑招式行点击、补属性 /
   * 威力 / 物特、恢复之前展开的招式（新表里没有就收起）。
   */
  function finishLearnsetRender(container: HTMLElement, moveEns: string[]): void {
    container.querySelectorAll<HTMLButtonElement>('[data-move]').forEach((btn) => {
      btn.addEventListener('click', () => void showMoveDetail(btn.dataset.move ?? ''))
    })
    enrichMoveRows(container)
    // 形态 / 版本切换后恢复之前展开的招式——只在新表仍有该招式时恢复，
    // 否则旧详情卡会被贴到不存在的行后面。
    if (selectedMove && moveEns.includes(selectedMove)) {
      void showMoveDetail(selectedMove, true)
    } else {
      selectedMove = null
    }
  }

  /**
   * 按版本渲染习得表（v1.3.5）：朱 / 紫、剑 / 盾按学习方式分组（升级 /
   * 招式学习器 / 蛋招式 / 教授招式，只显示该宝可梦在该版本实际有的方式）；
   * 每行招式名、学会方式（等级 / 进化时）、PP、属性 / 威力 / 物特
   * （enrichMoveRows 补）。数据是 form.learnsetByGroup（PokeAPI
   * version_group_details 已随详情拉回本地，不现网拉）；某版本无表时
   * 一句短句说明，不留空、不编招式。
   * v1.3.8：宝冠军没有招式学习器系统，“招式学习器”分组名是误导——
   * 该组只去标题，招式行原样保留，集合与顺序前后一致。
   */
  function renderLearnsetVersion(form: DexFormData, container: HTMLElement): void {
    const group = learnsetVersion === 'sword-shield' ? 'sword-shield' : 'scarlet-violet'
    const groupZh = group === 'sword-shield' ? '剑 / 盾' : '朱 / 紫'
    const card = container.closest('.card')
    const title = card?.querySelector('h2')
    if (title) title.textContent = `习得表（${groupZh}）`
    const groups = form.learnsetByGroup?.[group] ?? []
    const flat: Array<{ moveEn: string; moveZh?: string; level?: number }> = []
    for (const g of groups) for (const e of g.entries) flat.push(e)
    if (flat.length === 0) {
      container.innerHTML = `<p class="dex-note">该宝可梦在${groupZh}中没有习得表。</p>`
      selectedMove = null
      return
    }
    container.innerHTML = groups
      .filter((g) => g.entries.length > 0)
      .map(
        (g) => `
        <div class="dex-learnset-group">
          ${g.methodZh !== '招式学习器' ? `<h3>${esc(g.methodZh)}</h3>` : ''}
          <div class="dex-move-list">
            ${g.entries
              .map((e) => {
                const d = getSeedMoveDetail(e.moveEn)
                const pp = d?.pp
                // 属性/威力/分类渲染时直接用种子表填（v1.4.5）：此前只留空
                // data-meta 等 enrichMoveRows 补，而它扫的是 body——桌面端
                // 详情在右侧栏容器里，扫不到，朱/紫、剑/盾行永远空白。
                const meta = d
                  ? `${typeChip(d.type)}<span class="dex-move-power">${d.power != null ? `威力 ${d.power}` : '威力 —'}</span><span class="dex-move-class">${d.category === 'physical' ? '物理' : d.category === 'special' ? '特殊' : '变化'}</span>`
                  : ''
                return `<button type="button" data-move="${esc(e.moveEn)}"><span class="dex-move-name">${e.level !== undefined ? `<span class="dex-move-lv">${e.level === 0 ? '进化时' : `Lv.${e.level}`}</span> ` : ''}${esc(e.moveZh ?? e.moveEn)}</span>${pp != null ? `<span class="dex-move-pp">PP ${pp}</span>` : ''}<span class="dex-move-meta" data-meta>${meta}</span></button>`
              })
              .join('')}
          </div>
        </div>`,
      )
      .join('')
    finishLearnsetRender(container, flat.map((e) => e.moveEn))
  }

  function renderDetail(): void {
    if (!detail) return
    const form = currentForm()
    if (!form) return
    /** 当前形态的大图：官方原画优先、像素兜底（与 sprite 回落链一致）；
     * 4 个骑行形态（故勒顿/密勒顿各形态）两种图都没有，显示占位不破图。
     * 像素图与原画相同时不设 data-full，第一次失败直接进「暂无图片」占位。 */
    const artSrc = shiny ? form.shinySprite : form.sprite
    const pixelSrc = shiny ? form.shinySpritePixel : form.spritePixel
    const fallbackAttr = pixelSrc && pixelSrc !== artSrc ? ` data-full="${pixelSrc}"` : ''
    const megaBadge = form.isMega ? '<span class="dex-mega-badge">MEGA</span>' : ''
    const statRows: Array<[string, number]> = [
      ['HP', form.baseStats.hp],
      ['攻击', form.baseStats.atk],
      ['防御', form.baseStats.def],
      ['特攻', form.baseStats.spa],
      ['特防', form.baseStats.spd],
      ['速度', form.baseStats.spe],
    ]
    const total = statRows.reduce((s, [, v]) => s + v, 0)
    /** 种族值条按属性固定着色（与数值高低无关）：HP 绿、攻击 黄、防御 橙、特攻 青、特防 蓝、速度 粉。 */
    const STAT_COLORS: Record<string, string> = {
      HP: '#16a34a',
      '攻击': '#eab308',
      '防御': '#f97316',
      '特攻': '#06b6d4',
      '特防': '#2563eb',
      '速度': '#ec4899',
    }
    /** 该形态被各攻击属性打的倍率（按空间详情页分组：弱点 / 抗性 / 免疫）。 */
    const weakGroups = ((): Array<{ title: string; cls: string; items: Array<{ en: string; mult: number }> }> => {
      const all = TYPES.map((t) => ({
        en: t.en,
        mult: form.types.reduce((acc, def) => acc * (TYPE_CHART[t.en]?.[def] ?? 1), 1),
      }))
      return [
        { title: '弱点', cls: 'weak', items: all.filter((x) => x.mult >= 2) },
        { title: '抗性', cls: 'resist', items: all.filter((x) => x.mult > 0 && x.mult < 1) },
        { title: '免疫', cls: 'immune', items: all.filter((x) => x.mult === 0) },
      ]
    })()
    detailHost().innerHTML = `
      ${detailSideActive() ? '<button type="button" class="secondary dex-side-close">✕ 关闭详情</button>' : ''}
      <div class="card dex-detail-art">
        <div class="dex-detail-top">
          ${artSrc ? `<img id="dexDetailArtImg" src="${artSrc}" data-artwork="${artSrc}" decoding="async" onerror="window.__dexDetailImgFallback(this)"${fallbackAttr} alt="${esc(detail.nameZh ?? detail.nameEn)}${form.isMega ? '（超级进化）' : ''}">` : '<div class="dex-no-art">暂无图片</div>'}
          <div class="dex-detail-info">
            <h2>No.${detail.id} ${esc(detail.nameZh ?? detail.nameEn)}${megaBadge}</h2>
            <p>${esc(detail.nameEn)}${detail.genusZh ? ` · ${esc(detail.genusZh)}` : ''}</p>
            <p>身高 ${form.heightM} m · 体重 ${form.weightKg} kg</p>
            <div class="dex-type-chips">${form.types.map((t) => typeBadge(t)).join('')}</div>
          </div>
        </div>
        <div class="dex-form-row" id="dexFormRow">${formRowHtml()}</div>
      </div>
      <div class="card">
        <h2>种族值（${esc(form.labelZh)}）</h2>
        ${statRows
          .map(
            ([label, v]) => `
          <div class="dex-stat-row">
            <span>${label}</span><strong>${v}</strong>
            <span class="dex-stat-bar"><span class="dex-stat-fill" style="width:${Math.min(100, (v / 255) * 100)}%;background:${STAT_COLORS[label] ?? '#e8382a'}"></span></span>
          </div>`,
          )
          .join('')}
        <p class="dex-note">种族值总和：${total}</p>
        <h2 style="margin-top:16px">特性</h2>
        <p id="dexAbilityRow">${form.abilities
          .map(
            (a) =>
              `<button type="button" class="dex-ability${a.isHidden ? ' hidden' : ''}" data-ability="${esc(a.slug)}">${esc(a.nameZh ?? a.nameEn)}${a.isHidden ? '（隐藏特性）' : ''}</button>`,
          )
          .join('')}</p>
      </div>
      <div class="card">
        <h2>弱点 / 抗性 / 免疫</h2>
        <div class="dex-weak-grid">
          ${weakGroups
            .map(
              (g) => `
          <div class="dex-weak-group">
            <h3 class="${g.cls}">${g.title}</h3>
            <div class="dex-weak-chips">${g.items.length ? g.items.map((x) => typeBadge(x.en, x.mult)).join('') : '无'}</div>
          </div>`,
            )
            .join('')}
        </div>
      </div>
      <div class="card">
        <h2>基本资料</h2>
        ${basicsHtml(detail.basics, form)}
      </div>
      <div class="card dex-teams-line">
        <span>出现在 <strong id="dexTeamsCount">…</strong> 支高手队伍里</span>
        <button type="button" id="dexTeamsBtn">看带它的队伍</button>
      </div>
      <div class="card">
        <h2>习得表（主系列）</h2>
        <div class="dex-version-switch">
          <button type="button" class="dex-filter-chip active" data-dex-version="champions">宝冠军</button>
          <button type="button" class="dex-filter-chip" data-dex-version="scarlet-violet">朱 / 紫</button>
          <button type="button" class="dex-filter-chip" data-dex-version="sword-shield">剑 / 盾</button>
        </div>
        <div class="dex-learnset" data-learnset><div class="dex-loading">正在加载习得表…</div></div>
      </div>`

    if (detailSideActive()) {
      showDetailSide()
      detailHost().querySelector('.dex-side-close')?.addEventListener('click', () => closeDetailSide())
    }
    lastFormRowKeys = detail.forms.map((f) => f.key).join('|')
    bindFormRow()
    const countEl = detailHost().querySelector('#dexTeamsCount') as HTMLElement | null
    const dNameZh = detail.nameZh
    const dNameEn = detail.nameEn
    if (countEl) {
      void getTeamsForCount().then((teams) => {
        const n = teams.filter(
          (t) =>
            t.source !== 'user' &&
            t.members.some((m) => m.speciesZh === dNameZh || m.speciesEn === dNameEn),
        ).length
        countEl.textContent = String(n)
      })
    }
    detailHost().querySelector('#dexTeamsBtn')?.addEventListener('click', () => {
      requestTeamsQuery(dNameZh ?? dNameEn)
      navigateTo('#/teams')
    })
    // 基本资料里的蛋群名：点一下跳到蛋群图鉴、展开该群。
    detailHost().querySelectorAll<HTMLButtonElement>('[data-egg-group]').forEach((btn) => {
      btn.addEventListener('click', () => void openEggGroup(btn.dataset.eggGroup ?? ''))
    })
    detailHost().querySelectorAll<HTMLButtonElement>('[data-ability]').forEach((btn) => {
      btn.addEventListener('click', () => void showAbilityDetail(btn.dataset.ability ?? ''))
    })
    // 习得表按属性分组、异步填（招式行的点击、enrichMoveRows、展开招式
    // 的恢复都在 renderLearnsetByType 里，按钮填出来之后再做）。
    learnsetVersion = 'champions'
    void renderLearnsetByType(form)
    // 习得表版本切换（v1.3.5）：只重绘招式区，不跳回列表；数据本地已有。
    detailHost().querySelectorAll<HTMLButtonElement>('[data-dex-version]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = btn.dataset.dexVersion as typeof learnsetVersion
        if (!v || v === learnsetVersion) return
        learnsetVersion = v
        detailHost()
          .querySelectorAll('[data-dex-version]')
          .forEach((b) => b.classList.toggle('active', b === btn))
        const f = currentForm()
        if (f) void renderLearnsetByType(f)
      })
    })
    // 形态切换后恢复之前展开的特性——只在新形态仍有该特性时恢复。
    if (selectedAbility && form.abilities.some((a) => a.slug === selectedAbility)) {
      void showAbilityDetail(selectedAbility, true)
    } else {
      selectedAbility = null
    }
  }

  /**
   * 招式行内数据（威力 / 属性图标 / 分类）。
   * 只在行滚动进视口附近时才拉取招式详情：一只宝可梦常有上百条可学招式，
   * 打开详情就全量拉取会打爆请求数、拖慢首屏；进视口再取 + getMoveDetail
   * 在途去重 + fetchJson 24h 缓存，滚动过的行不再重复请求。
   */
  function enrichMoveRows(scope: HTMLElement): void {
    moveIo?.disconnect()
    moveIo = null
    const btns = [...scope.querySelectorAll<HTMLButtonElement>('[data-move]')]
    if (!btns.length) return
    const fill = async (btn: HTMLButtonElement): Promise<void> => {
      const meta = btn.querySelector('[data-meta]')
      if (!meta || meta.childNodes.length > 0) return
      try {
        const m = await getMoveDetail(btn.dataset.move ?? '')
        const cls = m.category === 'physical' ? '物理' : m.category === 'special' ? '特殊' : '变化'
        meta.innerHTML = `${typeChip(m.type)}<span class="dex-move-power">${m.power !== null ? `威力 ${m.power}` : '威力 —'}</span><span class="dex-move-class">${cls}</span>`
      } catch {
        /* 拉取失败留空，不挡主流程；点开详情卡时会再试一次 */
      }
    }
    if (typeof IntersectionObserver === 'undefined') {
      void Promise.all(btns.map((b) => fill(b)))
      return
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (!en.isIntersecting) continue
          const btn = en.target as HTMLButtonElement
          io.unobserve(btn)
          void fill(btn)
        }
      },
      { rootMargin: '300px' },
    )
    moveIo = io
    btns.forEach((b) => io.observe(b))
  }

  /**
   * 行内详情收起后把滚动位置恢复到被点开的那一行（v1.3.5，用户反馈：
   * 精灵球详情点“关闭”后列表跳到沉重球那一行）。
   * 根因：详情展开把下面内容顶下去，关闭按钮落在了下一行原来的位置；
   * 收起后滚动位置没恢复，视口里正好是下一行。关闭时把原行滚回视口
   * 中央（与展开时同一位置），不要跳到别的行。六处行内详情（宝可梦
   * 详情页的招式/特性、招式/特性/道具/精灵球图鉴）与蛋群收起共用这一处。
   */
  function restoreRowInView(row: HTMLElement | null): void {
    row?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  /**
   * 习得表招式详情：行内展开——详情卡直接插到被点的那行正下方，
   * 不再跑到列表底部（v1.0.13 全 App 统一规则）。
   * 再点同一行收起；展开后把详情卡滚到视口中部，避免被屏幕底缘
   * 或「← 返回这一世代」悬浮按钮盖住。
   */
  async function showMoveDetail(moveEn: string, keep = false): Promise<void> {
    const existing = detailHost().querySelector('#dexMoveDetail') as HTMLElement | null
    if (selectedMove === moveEn && existing && !keep) {
      selectedMove = null
      existing.remove()
      restoreRowInView(detailHost().querySelector<HTMLButtonElement>(`[data-move="${CSS.escape(moveEn)}"]`))
      return
    }
    selectedMove = moveEn
    const row = detailHost().querySelector<HTMLButtonElement>(`[data-move="${CSS.escape(moveEn)}"]`)
    let box = existing
    if (!box) {
      box = document.createElement('div')
      box.id = 'dexMoveDetail'
    }
    box.innerHTML = '<div class="dex-move-detail">正在加载招式详情…</div>'
    if (row) row.after(box)
    else detailHost().querySelector('.dex-learnset-group')?.append(box)
    try {
      const m = await getMoveDetail(moveEn)
      // 异步返回时用户可能已切换形态或收起：只在仍选中该招式且卡还在时写入。
      if (selectedMove !== moveEn || !box.isConnected) return
      box.innerHTML = moveDetailCardHtml(m)
      box.querySelector('.dex-detail-close')?.addEventListener('click', () => void showMoveDetail(moveEn))
      if (!keep) box.scrollIntoView({ behavior: 'smooth', block: 'center' })
    } catch (e) {
      if (selectedMove !== moveEn || !box.isConnected) return
      box.innerHTML = `<div class="dex-move-detail dex-error">招式详情加载失败：${esc(e instanceof Error ? e.message : String(e))}</div>`
    }
  }

  /**
   * 图鉴详情页特性详情：点特性按钮，在特性行正下方行内展开详情卡
   * （与招式详情同一套交互）。普通 / 隐藏特性都能点；形态切换后
   * 特性列表跟着变，详情只恢复当前形态仍有的特性。
   */
  async function showAbilityDetail(slug: string, keep = false): Promise<void> {
    const existing = detailHost().querySelector('#dexAbilityDetail') as HTMLElement | null
    if (selectedAbility === slug && existing && !keep) {
      selectedAbility = null
      existing.remove()
      restoreRowInView(detailHost().querySelector('#dexAbilityRow'))
      return
    }
    selectedAbility = slug
    let box = existing
    if (!box) {
      box = document.createElement('div')
      box.id = 'dexAbilityDetail'
    }
    box.innerHTML = '<div class="dex-move-detail">正在加载特性详情…</div>'
    detailHost().querySelector('#dexAbilityRow')?.after(box)
    try {
      const a = await getAbilityDetail(slug)
      if (selectedAbility !== slug || !box.isConnected) return
      box.innerHTML = abilityDetailCardHtml(a)
      box.querySelector('.dex-detail-close')?.addEventListener('click', () => void showAbilityDetail(slug))
      if (!keep) box.scrollIntoView({ behavior: 'smooth', block: 'center' })
    } catch (e) {
      if (selectedAbility !== slug || !box.isConnected) return
      box.innerHTML = `<div class="dex-move-detail dex-error">特性详情加载失败：${esc(e instanceof Error ? e.message : String(e))}</div>`
    }
  }

  /**
   * 打开宝可梦详情。idOrSlug 可以是全国图鉴号、PokeAPI 种族 slug 或
   * 形态 slug（如 tatsugiri-stretchy——先解析回基础物种再拉详情）。
   * opts.fromTeams：从队伍页队员跳过来时，悬浮返回按钮改成“← 返回队伍”，
   * 点它回到队伍页刚才那支队伍的位置；opts.fromUsage：从使用率页跳过来时
   * 改成“← 返回使用率”，点它回到使用率页刚才那一行的位置；
   * opts.formKey：队员的形态提示（如 charizard-mega-x），详情里有该形态
   * 才选中，没有就用默认形态。
   *
   * 每次打开都从顶部开始（滚动归零、展开的招式/特性收起），不恢复上次的
   * 详情内位置与展开态——v1.2.5 的 bug 是暖缓存打开太快、加载态来不及
   * 把滚动压回顶部，重进就停在上次的招式/特性那里。图鉴网格本身的
   * 滚动恢复（pendingDexScroll）不受影响。
   * 详情分两阶段出：首形态一到就先渲染（图 + 基础信息），剩余形态到齐
   * 后只刷新形态行，不重绘、不换形态、不动滚动。
   */
  let detailOpenToken = 0
  /**
   * 离开详情页时作废在途的详情拉取：openDetail 的 token 只在新开详情时
   * 递增，返回路径不作废的话，晚到的回包会把 detail 指回旧对象（回到的
   * 网格会突然不响应搜索），首渲染没发生时还会把详情页直接盖回列表上。
   * 蛋群返回不走这里——那里 detail 是有意保留的（切回宝可梦页签还要回到详情）。
   */
  function invalidateDetailLoad(): void {
    detailOpenToken++
  }
  async function openDetail(
    idOrSlug: string | number,
    opts?: { formKey?: string; fromTeams?: boolean; fromUsage?: boolean; swipeList?: number[] },
  ): Promise<void> {
    const token = ++detailOpenToken
    // 左右滑动的顺序表只认这次调用传进来的：网格点进来带上当前列表，
    // 其他入口（队伍/使用率/蛋群/搜索）不带，滑动就不启用。
    detailSwipeList = opts?.swipeList ?? null
    if (opts?.fromTeams) {
      // v1.3.3：打开详情时就把回跳信息存进 nav-handoff，不只 FAB 点的
      // 时候才存——左滑手势退出（popstate，没有 FAB 点击）时队伍页靠
      // 这份存量恢复滚动位置与展开态；点顶栏去别的页签、回图鉴网格
      // 或再打开图鉴内宝可梦时由各退出点清掉（见 clearTeamsReturn）。
      if (activeJump?.returnTo) requestTeamsReturn(activeJump.returnTo)
      showFab('← 返回队伍', () => {
        navigateTo('#/teams')
      })
    } else if (opts?.fromUsage) {
      if (activeJump?.returnToUsage) requestUsageReturn(activeJump.returnToUsage)
      showFab('← 返回使用率', () => {
        navigateTo('#/usage')
      })
    } else {
      activeJump = null
      clearTeamsReturn()
      clearUsageReturn()
      showDetailFab()
    }
    detailHost().innerHTML = '<div class="dex-loading">正在加载宝可梦详情（含全部形态）…</div>'
    if (detailSideActive()) showDetailSide()
    // 新开一页：立刻回顶部，不继承网格/上次详情的滚动位置。
    // 侧栏模式不回顶：网格留在原位，侧栏吸顶本来就在视口里。
    if (!detailSideActive()) window.scrollTo(0, 0)
    // 形态 slug 先解析回基础物种（如 tatsugiri-stretchy → tatsugiri + 形态）。
    const target = resolveDetailTarget(String(idOrSlug))
    const preferredFormKey = opts?.formKey ?? target.formKey
    const rawSlug = String(idOrSlug)
    // 选形态：调用方指定的形态 > 请求的 slug 本身就是形态 key > 默认形态。
    // 第一阶段（首形态先出）时 forms 里只有首选形态，直接取 forms[0]。
    const pickFormKey = (d: DexDetail, firstOnly: boolean): string => {
      if (preferredFormKey && d.forms.some((f) => f.key === preferredFormKey)) {
        return preferredFormKey
      }
      if (firstOnly) return d.forms[0]?.key ?? d.defaultFormKey
      if (d.forms.some((f) => f.key === rawSlug)) return rawSlug
      return d.defaultFormKey
    }
    const resetDetailState = (d: DexDetail, firstOnly: boolean): void => {
      formKey = pickFormKey(d, firstOnly)
      shiny = false
      selectedMove = null
      selectedAbility = null
    }
    let renderedFirst = false
    try {
      const loaded = await getPokemonDetail(target.speciesKey, {
        preferredFormKey,
        onDetail: (d, complete) => {
          // 连续点开两只时，旧的回调不准碰新的详情。
          if (token !== detailOpenToken) return
          detail = d
          // 详情大图若不在缓存里（缓存被系统清理后计数还在），优先补拉这只
          // 的原画：详情的 onerror 回落链 600/1800ms 后重试，正好能赶上
          // 刚补进缓存的图。缓存正常时队列为空，这句是空操作。
          prioritizeDexArtworkPrefetch([d.id])
          if (!complete) {
            // 首形态先出：图 + 基础信息先渲染，剩下的形态随后补。
            resetDetailState(d, true)
            renderDetail()
            if (!detailSideActive()) window.scrollTo(0, 0)
            renderedFirst = true
          } else {
            // 全部形态到齐：只刷新形态行。
            refreshFormRow()
          }
        },
      })
      if (token !== detailOpenToken) return
      detail = loaded
      if (!renderedFirst) {
        // 缓存命中（无渐进回调）：正常渲染一次。
        resetDetailState(detail, false)
        renderDetail()
        if (!detailSideActive()) window.scrollTo(0, 0)
      }
      // 先渲染详情（当前形态大图立即开始加载），其它形态的图片空闲时再预取：
      // 详情打开前把全部形态的图一次性预取完，会抢占带宽、把当前大图挤到
      // 队尾——阿尔宙斯（18 形态 → 36 张预取）实测大图 3.8s 才出来，
      // 而容器 225ms 就渲染好了。当前形态的图已在详情里加载，不重复预取。
      // 当前形态的闪光图立即预取（v1.4.4：此前和其它形态一起等空闲，
      // 最长拖 4 秒，用户点开详情马上切闪光时图还没进缓存、现网拉图
      // 卡顿）。只多一张图，与大图并行不抢首屏。
      const curForm = currentForm()
      if (curForm?.hasShiny) void preloadImage(curForm.shinySprite)
      const preloadOthers = () => {
        if (!detail || token !== detailOpenToken) return
        for (const f of detail.forms) {
          if (f.key === formKey) continue
          void preloadImage(f.sprite)
          if (f.hasShiny) void preloadImage(f.shinySprite)
        }
      }
      if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(preloadOthers, { timeout: 4000 })
      } else {
        window.setTimeout(preloadOthers, 1500)
      }
    } catch (e) {
      if (token !== detailOpenToken) return
      detailHost().innerHTML = `<p class="dex-error">详情加载失败：${esc(e instanceof Error ? e.message : String(e))}</p>
        <button type="button" class="secondary" id="dexRetry">重试</button>`
      if (detailSideActive()) showDetailSide()
      const retry = detailHost().querySelector('#dexRetry') as HTMLButtonElement
      retry.addEventListener('click', () => void openDetail(idOrSlug, opts))
    }
  }

  /**
   * 详情页左右滑动切上一只 / 下一只（v1.3.5 反馈修复新增）。
   * 只在从图鉴网格点进来的详情上启用（detailSwipeList 有值），按打开时
   * 记下的网格顺序走；到头停住，不循环。返回 true 表示手势已处理，
   * 祖先的页签滑动不再跟进；详情没开或没列表时返回 false。
   */
  function swipeDetail(dir: 1 | -1): boolean {
    if (!detail || !detailSwipeList) return false
    const idx = detailSwipeList.indexOf(detail.id)
    if (idx < 0) return false
    const next = detailSwipeList[idx + dir]
    if (next === undefined) return true // 到头停住：手势吞掉，不切页签
    void openDetail(next, { swipeList: detailSwipeList })
    return true
  }

  // 详情页滑动挂在图鉴容器上：详情打开时才生效（swipeDetail 内部判断），
  // 网格页不拦截——竖滑/点按照常，横滑会冒泡到页签切换。
  // v1.3.7：挂在 .dex-layout 上而不是 #dexBody——桌面端详情渲染进
  // 右侧栏（#dexDetailSide，#dexBody 的兄弟），挂 body 上侧栏里的滑动
  // 收不到；layout 包着网格与侧栏两边，滑动都从这里走。
  attachHorizontalSwipe(dexLayout, {
    onSwipeLeft: () => swipeDetail(1),
    onSwipeRight: () => swipeDetail(-1),
  })

  /* ---------------- 搜索联想 ---------------- */

  let suggestTimer: number | undefined
  let suggestBlurTimer: number | undefined
  /** 网格重渲染防抖定时器（v1.3.4：见 handleDexQuery）。 */
  let gridTimer: number | undefined
  /** 联想图占位（1×1 透明 GIF）：下拉先出文字，图空闲时再填真实地址。 */
  const PLACEHOLDER_IMG =
    'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

  /** 拉一次联想并渲染（input 防抖后与 focus 时共用）。 */
  async function fetchSuggestions(q: string): Promise<void> {
    try {
      // 先等种子中文名就绪再搜：页签刚挂载时 loadSeedNames 可能还没跑完，
      // 否则吃吼霸 / 米立龙这类只在 names.json 里的名字搜不到。
      await loadSeedNames()
      const results = await searchSpeciesCandidates(q, 30)
      if (liveQuery !== q) return
      if (results.length === 0) {
        suggestBox.hidden = true
        suggestBox.innerHTML = ''
        return
      }
      suggestBox.hidden = false
      suggestBox.innerHTML = results
        .map(
          (r) => `
            <button type="button" data-id="${r.id}" data-name="${esc(r.nameZh ?? r.nameEn)}">
              <img src="${PLACEHOLDER_IMG}" data-src="${r.sprite}" alt="" loading="lazy" decoding="async" onerror="window.__dexImgFallback(this)">
              <span>${esc(r.nameZh ?? r.nameEn)}</span>
              <span class="dex-suggest-id">No.${r.id} · ${esc(r.nameEn)}</span>
            </button>`,
        )
        .join('')
      // v1.3.4：联想图空闲时再加载——下拉一出来 8 张图就一起现拉，会跟输入
      // 抢带宽；先出文字，图等空闲时填（下拉已关掉就不填）。
      const fillSuggestImgs = () => {
        if (suggestBox.hidden || !suggestBox.isConnected) return
        suggestBox.querySelectorAll<HTMLImageElement>('img[data-src]').forEach((img) => {
          const src = img.dataset.src
          if (!src) return
          img.removeAttribute('data-src')
          img.src = src
        })
      }
      if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(fillSuggestImgs, { timeout: 600 })
      } else {
        window.setTimeout(fillSuggestImgs, 300)
      }
      suggestBox.querySelectorAll<HTMLButtonElement>('button').forEach((btn) => {
        btn.addEventListener('click', () => {
          suggestBox.hidden = true
          // 点中结果后搜索框显示被选中的宝可梦全名（不是输入的片段）。
          const fullName = btn.dataset.name ?? ''
          if (fullName) {
            searchInput.value = fullName
            query = fullName
            liveQuery = fullName
          }
          rememberDexScroll('grid')
          void openDetail(Number(btn.dataset.id))
        })
      })
    } catch {
      suggestBox.hidden = true
    }
  }

  /**
   * 图鉴搜索查询入口（组字感知，见 src/lib/composition.ts）：
   * - 组字中：只跑联想（用拼回的完整查询串，如「拉帝ya」），不动网格、不改
   *   query——网格逐字重渲染只会卡；
   * - 组字结束 / 非组字输入：query = 输入框值，网格按需重渲染一次
   *   （v1.3.4：防抖 150ms，快打字只在停下后渲染一次），
   *   联想走同一套 200ms 防抖。
   */
  function handleDexQuery(q: string, composing: boolean): void {
    window.clearTimeout(suggestTimer)
    const queryText = q.trim()
    // 换词时先把旧联想清掉再等新结果：不等它回来，旧按钮还留在那里，
    // 点上去会跳回上一只宝可梦（搜完太乐巴戈斯再搜妙蛙种子就中招）。
    suggestBox.hidden = true
    suggestBox.innerHTML = ''
    liveQuery = queryText
    if (composing) {
      if (!queryText) return
      suggestTimer = window.setTimeout(() => {
        void fetchSuggestions(queryText)
      }, 200)
      return
    }
    query = q
    if ((genId !== null || gameSlug !== null) && detail === null) {
      // v1.3.4：网格重渲染防抖 150ms——之前每敲一个字就同步重建整个网格
      // （151 只格子带图），是输入卡顿的主因之一；快打字只在停下后渲染
      // 一次，清空搜索框时立即渲染（单次动作，不用等）。
      window.clearTimeout(gridTimer)
      if (!queryText) renderGrid()
      else gridTimer = window.setTimeout(() => renderGrid(), 150)
    }
    if (!queryText) return
    suggestTimer = window.setTimeout(() => {
      void fetchSuggestions(queryText)
    }, 200)
  }
  bindComposingSearch(searchInput, handleDexQuery)

  searchInput.addEventListener('focus', () => {
    window.clearTimeout(suggestBlurTimer)
    const q = searchInput.value.trim()
    if (!q) return
    liveQuery = q
    void fetchSuggestions(q)
  })

  searchInput.addEventListener('blur', () => {
    // 延时收起：立即收会抢掉建议按钮的 click。
    window.clearTimeout(suggestBlurTimer)
    suggestBlurTimer = window.setTimeout(() => {
      suggestBox.hidden = true
    }, 120)
  })

  function submitSearch(): void {
    const first = suggestBox.querySelector<HTMLButtonElement>('button')
    if (first) {
      first.click()
      return
    }
    // 直接按图鉴号跳转
    const n = Number(query.trim())
    if (Number.isInteger(n) && n > 0) {
      rememberDexScroll('grid')
      void openDetail(n)
    }
  }

  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      submitSearch()
    }
    if (e.key === 'Escape') {
      suggestBox.hidden = true
    }
  })

  // 快捷 chips 收起/展开（默认收起，v1.1.5）。
  const quickToggle = el.querySelector<HTMLButtonElement>('#dexQuickToggle')
  const quickBox = el.querySelector<HTMLElement>('#dexQuick')
  quickToggle?.addEventListener('click', () => {
    quickOpen = !quickOpen
    try {
      localStorage.setItem(QUICK_OPEN_KEY, quickOpen ? '1' : '0')
    } catch {
      /* 隐私模式等写不进时忽略 */
    }
    if (quickBox) quickBox.hidden = !quickOpen
    quickToggle.setAttribute('aria-expanded', String(quickOpen))
    const chev = quickToggle.querySelector('.dex-quick-chevron')
    if (chev) chev.textContent = quickOpen ? '▴' : '▾'
  })

  el.querySelector('#dexGoBtn')?.addEventListener('click', () => submitSearch())
  el.querySelectorAll<HTMLButtonElement>('[data-quick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const name = btn.dataset.quick ?? ''
      searchInput.value = name
      query = name
      rememberDexScroll('grid')
      void (async () => {
        try {
          // 先等种子中文名就绪再搜：快点 chips 可能在挂载预热完成前触发。
          await loadSeedNames()
          const results = await searchSpeciesCandidates(name, 1)
          if (results.length > 0) void openDetail(results[0].id)
        } catch {
          /* ignore */
        }
      })()
    })
  })

  // 页签每次挂载都会执行 mountDex，document 级监听只绑一次。
  if (!outsideClickBound) {
    outsideClickBound = true
    document.addEventListener('click', (e) => {
      const box = document.querySelector('#dexSuggest') as HTMLElement | null
      if (box && !box.hidden && !(e.target as HTMLElement).closest?.('.dex-search-wrap')) {
        box.hidden = true
      }
    })
  }

  /* ---------------- 招式图鉴 / 特性图鉴 / 精灵球图鉴 / 蛋群图鉴（v1.0.13 / v1.1.3） ---------------- */

  /**
   * 子图鉴搜索防抖 + 组字保护（v1.4.5，与物种网格 handleDexQuery 同口径）：
   * 组字中（拼音未上屏）不逐字母全量过滤重建，等组字结束按最终值查一次；
   * 非组字输入防抖 150ms，快打字只在停下后渲染一次。
   */
  function debouncedDexSearch(apply: (q: string) => void): (q: string, composing: boolean) => void {
    let timer: number | undefined
    return (q, composing) => {
      window.clearTimeout(timer)
      if (composing) return
      timer = window.setTimeout(() => apply(q), 150)
    }
  }

  type DexSubMode = 'species' | 'move' | 'ability' | 'item' | 'ball' | 'egg'
  let dexMode: DexSubMode = 'species'
  let moveDexData: Array<[string, SeedMoveDetail]> | null = null
  let abilityDexData: Array<[string, SeedAbilityDetail]> | null = null
  let itemDexData: Array<[string, SeedItemDetail]> | null = null
  let moveQuery = ''
  let moveTypeFilter: string | null = null
  let moveCatFilter: string | null = null
  /** Z 招式筛选（v1.2.7）：只列 Z 招式，再点恢复全部。 */
  let moveZFilter = false
  let moveVisible = 60
  let abilityQuery = ''
  let abilityVisible = 60
  let selectedDexMove: string | null = null
  let selectedDexAbility: string | null = null
  /** 道具图鉴（v1.2.8）：五组主分组 + “只看宝冠军可带”跨组筛选。 */
  let itemQuery = ''
  let itemGroupFilter: SeedItemDetail['group'] | null = null
  let itemChampOnly = false
  /** 道具列表分页（v1.2.9）：首屏只渲染一页 30 条，“显示更多”每次加 30 条。 */
  const ITEM_PAGE_SIZE = 30
  let itemVisible = ITEM_PAGE_SIZE
  let selectedDexItem: string | null = null
  /** 精灵球图鉴（种子，38 只）。 */
  let ballData: SeedBallDetail[] | null = null
  let ballQuery = ''
  let ballVisible = 60
  let selectedBall: string | null = null
  /** 蛋群图鉴（种子，15 群）。 */
  let eggData: SeedEggGroup[] | null = null
  let eggQuery = ''
  /** 当前展开的蛋群（一次只展开一个）；每群已显示的成员数（默认 60）。 */
  let expandedEgg: string | null = null
  const eggVisibleMap = new Map<string, number>()
  /** 按游戏浏览：全部游戏图鉴（种子，全国 + 各地区图鉴）。 */
  let gameDexes: SeedGameDex[] | null = null
  /** 从蛋群成员跳进详情页时，悬浮按钮回蛋群（而不是回世代网格）。 */
  let detailReturn: 'egg' | null = null
  /** 当前打开的游戏图鉴 slug（null = 还在游戏列表）。 */
  let gameSlug: string | null = null

  const movePane = el.querySelector('#dexMovePane') as HTMLElement
  const abilityPane = el.querySelector('#dexAbilityPane') as HTMLElement
  const itemPane = el.querySelector('#dexItemPane') as HTMLElement
  const ballPane = el.querySelector('#dexBallPane') as HTMLElement
  const eggPane = el.querySelector('#dexEggPane') as HTMLElement
  const speciesHead = el.querySelector('#dexSpeciesHead') as HTMLElement
  const moveSearchInput = el.querySelector('#dexMoveSearch') as HTMLInputElement
  const abilitySearchInput = el.querySelector('#dexAbilitySearch') as HTMLInputElement
  const itemSearchInput = el.querySelector('#dexItemSearch') as HTMLInputElement
  const ballSearchInput = el.querySelector('#dexBallSearch') as HTMLInputElement
  const eggSearchInput = el.querySelector('#dexEggSearch') as HTMLInputElement
  const moveListEl = el.querySelector('#dexMoveList') as HTMLElement
  const abilityListEl = el.querySelector('#dexAbilityList') as HTMLElement
  const itemListEl = el.querySelector('#dexItemList') as HTMLElement
  const ballListEl = el.querySelector('#dexBallList') as HTMLElement
  const eggListEl = el.querySelector('#dexEggList') as HTMLElement

  function setDexMode(mode: DexSubMode): void {
    dexMode = mode
    el.querySelectorAll<HTMLButtonElement>('[data-dex-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.dexMode === mode)
    })
    speciesHead.hidden = mode !== 'species'
    body.hidden = mode !== 'species'
    // 切到招式/特性/道具/精灵球/蛋群子页签：侧栏只藏不清空（内容留着），
    // 切回宝可梦页且详情还在侧栏里时原样恢复；列表渲染函数走
    // hideDetailSide() 彻底清掉（见 renderGenerations 等）。
    if (mode !== 'species') {
      detailSide.hidden = true
      dexLayout.classList.remove('dex-has-detail')
    } else if (detail && detailSide.innerHTML && detailSideActive()) {
      showDetailSide()
    }
    movePane.hidden = mode !== 'move'
    abilityPane.hidden = mode !== 'ability'
    itemPane.hidden = mode !== 'item'
    ballPane.hidden = mode !== 'ball'
    eggPane.hidden = mode !== 'egg'
    if (mode === 'species') {
      // 切回宝可梦页：按当前浏览位置恢复悬浮返回按钮。
      if (detail) {
        showDetailFab()
      } else if (genId !== null) {
        showFab('← 世代目录', () => void renderGenerations())
      } else if (gameSlug !== null) {
        showFab('← 游戏列表', () => void renderGenerations())
      } else {
        hideFab()
      }
    } else {
      hideFab()
    }
    // 切到招式/特性/道具/精灵球/蛋群子页签就是离开宝可梦详情：
    // 丢弃待用的回跳（v1.3.3）。
    if (mode !== 'species') {
      clearTeamsReturn()
      clearUsageReturn()
    }
    if (mode === 'move') void renderMoveDex()
    if (mode === 'ability') void renderAbilityDex()
    if (mode === 'item') void renderItemDex()
    if (mode === 'ball') void renderBallDex()
    if (mode === 'egg') void renderEggDex()
  }

  el.querySelectorAll<HTMLButtonElement>('[data-dex-mode]').forEach((btn) => {
    btn.addEventListener('click', () => setDexMode(btn.dataset.dexMode as DexSubMode))
  })

  function filteredMoves(): Array<[string, SeedMoveDetail]> {
    const q = moveQuery.trim().toLowerCase()
    return (moveDexData ?? []).filter(([slug, m]) => {
      if (moveZFilter && !Z_MOVE_SLUGS.has(slug)) return false
      if (moveTypeFilter && m.type !== moveTypeFilter) return false
      if (moveCatFilter && m.category !== moveCatFilter) return false
      if (!q) return true
      return bestNameTier(q, m.zh ?? undefined, m.en, m.pinyin ?? undefined) >= 0
    })
  }

  function moveCatZh(cat: string): string {
    return cat === 'physical' ? '物理' : cat === 'special' ? '特殊' : '变化'
  }

  async function renderMoveDex(): Promise<void> {
    if (!moveDexData) {
      moveListEl.innerHTML = '<div class="dex-loading">正在加载招式列表…</div>'
      const table = await loadSeedMoveDetails()
      moveDexData = Object.entries(table)
      // 筛选器只建一次：18 个属性 + 3 类分类。
      const typeFilter = el.querySelector('#dexMoveTypeFilter') as HTMLElement
      typeFilter.innerHTML =
        `<button type="button" class="dex-filter-chip active" data-type="">全部属性</button>` +
        TYPES.map(
          (t) => `<button type="button" class="dex-filter-chip" data-type="${t.en}">${typeBadge(t.en)}</button>`,
        ).join('')
      typeFilter.querySelectorAll<HTMLButtonElement>('[data-type]').forEach((btn) => {
        btn.addEventListener('click', () => {
          moveTypeFilter = btn.dataset.type || null
          moveVisible = 60
          selectedDexMove = null
          typeFilter.querySelectorAll('.dex-filter-chip').forEach((c) => c.classList.toggle('active', c === btn))
          void renderMoveDex()
        })
      })
      const catFilter = el.querySelector('#dexMoveCatFilter') as HTMLElement
      catFilter.innerHTML = [
        { cat: '', label: '全部类别' },
        { cat: 'physical', label: '物理' },
        { cat: 'special', label: '特殊' },
        { cat: 'status', label: '变化' },
      ]
        .map(
          (c) =>
            `<button type="button" class="dex-filter-chip${c.cat === '' ? ' active' : ''}" data-cat="${c.cat}">${c.label}</button>`,
        )
        .join('')
      catFilter.querySelectorAll<HTMLButtonElement>('[data-cat]').forEach((btn) => {
        btn.addEventListener('click', () => {
          moveCatFilter = btn.dataset.cat || null
          moveVisible = 60
          selectedDexMove = null
          catFilter.querySelectorAll('.dex-filter-chip').forEach((c) => c.classList.toggle('active', c === btn))
          void renderMoveDex()
        })
      })
      // Z 招式开关（v1.2.7）：单个切换按钮，点一下只列 Z 招式，再点恢复全部。
      const zFilter = el.querySelector('#dexMoveZFilter') as HTMLElement
      zFilter.innerHTML = `<button type="button" class="dex-filter-chip" data-z="1">Z招式</button>`
      zFilter.querySelector<HTMLButtonElement>('[data-z]')?.addEventListener('click', (e) => {
        moveZFilter = !moveZFilter
        moveVisible = 60
        selectedDexMove = null
        ;(e.currentTarget as HTMLElement).classList.toggle('active', moveZFilter)
        void renderMoveDex()
      })
    }
    const list = filteredMoves()
    const shown = list.slice(0, moveVisible)
    if (list.length === 0) {
      moveListEl.innerHTML = '<p class="dex-note">没有匹配的招式，换个关键词或筛选试试。</p>'
      return
    }
    moveListEl.innerHTML =
      shown
        .map(
          ([slug, m]) => `
        <button type="button" class="dex-dex-row" data-move="${esc(slug)}">
          <span class="dex-dex-name">${esc(m.zh ?? m.en)}<span class="dex-dex-en">${esc(m.en)}</span></span>
          <span class="dex-dex-meta"><span class="dex-dex-type">${typeBadge(m.type)}</span><span class="dex-dex-tag">${moveCatZh(m.category)}</span><span class="dex-dex-tag">威力 ${m.power ?? '—'}</span><span class="dex-dex-tag">命中 ${m.accuracy ?? '—'}</span><span class="dex-dex-tag">PP ${m.pp ?? '—'}</span><span class="dex-dex-tag">优先度 ${m.priority >= 0 ? `+${m.priority}` : m.priority}</span></span>
        </button>`,
        )
        .join('') +
      (list.length > moveVisible
        ? `<button type="button" class="dex-more" id="dexMoveMore">显示更多（还剩 ${list.length - moveVisible} 条）</button>`
        : '')
    moveListEl.querySelectorAll<HTMLButtonElement>('[data-move]').forEach((btn) => {
      btn.addEventListener('click', () => {
        // 点一行后搜索框显示该招式的完整中文名。
        const m = moveDexData?.find(([s]) => s === btn.dataset.move)?.[1]
        if (m) {
          moveSearchInput.value = m.zh ?? m.en
          moveQuery = moveSearchInput.value
        }
        void showDexMoveDetail(btn.dataset.move ?? '')
      })
    })
    moveListEl.querySelector('#dexMoveMore')?.addEventListener('click', () => {
      moveVisible += 60
      void renderMoveDex()
    })
  }

  /** 招式图鉴行内展开：详情卡贴在被点的招式行正下方（与习得表同一规则）。 */
  async function showDexMoveDetail(slug: string): Promise<void> {
    const existing = moveListEl.querySelector('#dexMoveDexDetail') as HTMLElement | null
    if (selectedDexMove === slug && existing) {
      selectedDexMove = null
      existing.remove()
      restoreRowInView(moveListEl.querySelector<HTMLButtonElement>(`[data-move="${CSS.escape(slug)}"]`))
      return
    }
    selectedDexMove = slug
    const row = moveListEl.querySelector<HTMLButtonElement>(`[data-move="${CSS.escape(slug)}"]`)
    let box = existing
    if (!box) {
      box = document.createElement('div')
      box.id = 'dexMoveDexDetail'
    }
    box.innerHTML = '<div class="dex-move-detail">正在加载招式详情…</div>'
    row?.after(box)
    try {
      const m = await getMoveDetail(slug)
      if (selectedDexMove !== slug || !box.isConnected) return
      box.innerHTML = moveDetailCardHtml(m)
      box.querySelector('.dex-detail-close')?.addEventListener('click', () => void showDexMoveDetail(slug))
      box.scrollIntoView({ behavior: 'smooth', block: 'center' })
    } catch (e) {
      if (selectedDexMove !== slug || !box.isConnected) return
      box.innerHTML = `<div class="dex-move-detail dex-error">招式详情加载失败：${esc(e instanceof Error ? e.message : String(e))}</div>`
    }
  }

  bindComposingSearch(
    moveSearchInput,
    debouncedDexSearch((q) => {
      moveQuery = q
      moveVisible = 60
      selectedDexMove = null
      void renderMoveDex()
    }),
  )

  function filteredAbilities(): Array<[string, SeedAbilityDetail]> {
    const q = abilityQuery.trim().toLowerCase()
    return (abilityDexData ?? []).filter(([slug, a]) => {
      if (!q) return true
      return bestNameTier(q, a.zh ?? undefined, displayAbilityName(slug), a.pinyin ?? undefined) >= 0
    })
  }

  async function renderAbilityDex(): Promise<void> {
    if (!abilityDexData) {
      abilityListEl.innerHTML = '<div class="dex-loading">正在加载特性列表…</div>'
      const table = await loadSeedAbilityDetails()
      abilityDexData = Object.entries(table)
    }
    const list = filteredAbilities()
    const shown = list.slice(0, abilityVisible)
    if (list.length === 0) {
      abilityListEl.innerHTML = '<p class="dex-note">没有匹配的特性，换个关键词试试。</p>'
      return
    }
    abilityListEl.innerHTML =
      shown
        .map(
          ([slug, a]) => `
        <button type="button" class="dex-dex-row" data-ability="${esc(slug)}">
          <span class="dex-dex-name">${esc(a.zh ?? displayAbilityName(slug))}<span class="dex-dex-en">${esc(displayAbilityName(slug))}</span></span>
          <span class="dex-dex-effect">${esc(a.effect ?? '暂无效果说明。')}</span>
        </button>`,
        )
        .join('') +
      (list.length > abilityVisible
        ? `<button type="button" class="dex-more" id="dexAbilityMore">显示更多（还剩 ${list.length - abilityVisible} 条）</button>`
        : '')
    abilityListEl.querySelectorAll<HTMLButtonElement>('[data-ability]').forEach((btn) => {
      btn.addEventListener('click', () => {
        // 点一行后搜索框显示该特性的完整中文名。
        const a = abilityDexData?.find(([s]) => s === btn.dataset.ability)?.[1]
        if (a) {
          abilitySearchInput.value = a.zh ?? displayAbilityName(btn.dataset.ability ?? '')
          abilityQuery = abilitySearchInput.value
        }
        void showDexAbilityDetail(btn.dataset.ability ?? '')
      })
    })
    abilityListEl.querySelector('#dexAbilityMore')?.addEventListener('click', () => {
      abilityVisible += 60
      void renderAbilityDex()
    })
  }

  /** 拥有者去重：同一物种的不同形态（帕底亚肯泰罗三形态、怒鹦哥四羽色等）
   * 只留一条；同一物种普通 + 隐藏都出现时两条都留，梦特标记不丢。 */
  function dedupOwners(owners: SeedAbilityOwner[] | undefined): SeedAbilityOwner[] {
    if (!owners) return []
    const seen = new Set<string>()
    return owners.filter((o) => {
      const k = `${o.species}:${o.hidden}`
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
  }

  /** 特性图鉴行内展开：详情卡贴在被点的特性行正下方，含拥有者列表
   * （每只标普通 / 梦特，点拥有者跳图鉴详情页）。 */
  async function showDexAbilityDetail(slug: string): Promise<void> {
    const existing = abilityListEl.querySelector('#dexAbilityDexDetail') as HTMLElement | null
    if (selectedDexAbility === slug && existing) {
      selectedDexAbility = null
      existing.remove()
      restoreRowInView(abilityListEl.querySelector<HTMLButtonElement>(`[data-ability="${CSS.escape(slug)}"]`))
      return
    }
    selectedDexAbility = slug
    const row = abilityListEl.querySelector<HTMLButtonElement>(`[data-ability="${CSS.escape(slug)}"]`)
    let box = existing
    if (!box) {
      box = document.createElement('div')
      box.id = 'dexAbilityDexDetail'
    }
    box.innerHTML = '<div class="dex-move-detail">正在加载特性详情…</div>'
    row?.after(box)
    try {
      const a = await getAbilityDetail(slug)
      if (selectedDexAbility !== slug || !box.isConnected) return
      box.innerHTML = abilityDetailCardHtml(a, dedupOwners(a.owners))
      box.querySelector('.dex-detail-close')?.addEventListener('click', () => void showDexAbilityDetail(slug))
      box.querySelectorAll<HTMLButtonElement>('.dex-owner').forEach((btn) => {
        btn.addEventListener('click', () => void jumpToSpecies(btn.dataset.species ?? ''))
      })
      box.scrollIntoView({ behavior: 'smooth', block: 'center' })
    } catch (e) {
      if (selectedDexAbility !== slug || !box.isConnected) return
      box.innerHTML = `<div class="dex-move-detail dex-error">特性详情加载失败：${esc(e instanceof Error ? e.message : String(e))}</div>`
    }
  }

  bindComposingSearch(
    abilitySearchInput,
    debouncedDexSearch((q) => {
      abilityQuery = q
      abilityVisible = 60
      selectedDexAbility = null
      void renderAbilityDex()
    }),
  )

  /* ---------------- 道具图鉴（v1.2.8） ---------------- */

  const ITEM_GROUP_ORDER: Array<SeedItemDetail['group']> = [
    'held',
    'evolution',
    'berry',
    'medicine',
  ]

  function filteredItems(): Array<[string, SeedItemDetail]> {
    const q = itemQuery.trim().toLowerCase()
    return (itemDexData ?? []).filter(([slug, it]) => {
      if (itemGroupFilter && it.group !== itemGroupFilter) return false
      if (itemChampOnly && !it.champions) return false
      if (!q) return true
      return bestNameTier(q, it.zh ?? undefined, it.en, it.pinyin ?? undefined) >= 0
    })
  }

  function itemIconHtml(slug: string, it: SeedItemDetail): string {
    return `<img class="dex-item-icon" src="${itemSpriteUrl(slug)}" data-remote="${esc(it.sprite)}" alt="" loading="lazy" decoding="async" onerror="window.__itemIconFallback(this)">`
  }

  async function renderItemDex(): Promise<void> {
    if (!itemDexData) {
      itemListEl.innerHTML = '<div class="dex-loading">正在加载道具列表…</div>'
      const table = await loadSeedItemDetails()
      itemDexData = Object.entries(table)
      // 分组筛选只建一次：全部 + 五组（带数量）。
      const groupFilter = el.querySelector('#dexItemGroupFilter') as HTMLElement
      const groupCounts = new Map<SeedItemDetail['group'], number>()
      let champCount = 0
      for (const [, it] of itemDexData) {
        groupCounts.set(it.group, (groupCounts.get(it.group) ?? 0) + 1)
        if (it.champions) champCount++
      }
      groupFilter.innerHTML =
        `<button type="button" class="dex-filter-chip active" data-group="">全部（${itemDexData.length}）</button>` +
        ITEM_GROUP_ORDER.map(
          (g) =>
            `<button type="button" class="dex-filter-chip" data-group="${g}">${ITEM_GROUP_LABEL[g]}（${groupCounts.get(g) ?? 0}）</button>`,
        ).join('')
      groupFilter.querySelectorAll<HTMLButtonElement>('[data-group]').forEach((btn) => {
        btn.addEventListener('click', () => {
          itemGroupFilter = (btn.dataset.group as SeedItemDetail['group']) || null
          itemVisible = ITEM_PAGE_SIZE
          selectedDexItem = null
          groupFilter.querySelectorAll('.dex-filter-chip').forEach((c) => c.classList.toggle('active', c === btn))
          void renderItemDex()
        })
      })
      // “只看宝冠军可带”开关（v1.2.8）：跨五组筛选，再点恢复全部。
      const champFilter = el.querySelector('#dexItemChampFilter') as HTMLElement
      champFilter.innerHTML = `<button type="button" class="dex-filter-chip" data-champ="1">只看宝冠军可带（${champCount}）</button>`
      champFilter.querySelector<HTMLButtonElement>('[data-champ]')?.addEventListener('click', (e) => {
        itemChampOnly = !itemChampOnly
        itemVisible = ITEM_PAGE_SIZE
        selectedDexItem = null
        ;(e.currentTarget as HTMLElement).classList.toggle('active', itemChampOnly)
        void renderItemDex()
      })
    }
    const list = filteredItems()
    const shown = list.slice(0, itemVisible)
    if (list.length === 0) {
      itemListEl.innerHTML = '<p class="dex-note">没有匹配的道具，换个关键词或筛选试试。</p>'
      return
    }
    itemListEl.innerHTML =
      shown
        .map(
          ([slug, it]) => `
        <button type="button" class="dex-dex-row" data-item="${esc(slug)}">
          <span class="dex-item-head">${itemIconHtml(slug, it)}<span class="dex-dex-name">${esc(it.zh ?? it.en)}<span class="dex-dex-en">${esc(it.en)}</span></span>${it.champions ? '<span class="dex-champ-badge">宝冠军可带</span>' : ''}</span>
          <span class="dex-dex-meta"><span class="dex-dex-tag">${ITEM_GROUP_LABEL[it.group]}</span>${it.categoryZh !== ITEM_GROUP_LABEL[it.group] ? `<span class="dex-dex-tag">${esc(displayCategoryZh(it.categoryZh))}</span>` : ''}</span>
        </button>`,
        )
        .join('') +
      (list.length > itemVisible
        ? `<button type="button" class="dex-more" id="dexItemMore">显示更多（还剩 ${list.length - itemVisible} 条）</button>`
        : '')
    itemListEl.querySelectorAll<HTMLButtonElement>('[data-item]').forEach((btn) => {
      btn.addEventListener('click', () => {
        // 点一行后搜索框显示该道具的完整中文名。
        const it = itemDexData?.find(([s]) => s === btn.dataset.item)?.[1]
        if (it) {
          itemSearchInput.value = it.zh ?? it.en
          itemQuery = itemSearchInput.value
        }
        void showDexItemDetail(btn.dataset.item ?? '')
      })
    })
    itemListEl.querySelector('#dexItemMore')?.addEventListener('click', () => {
      itemVisible += ITEM_PAGE_SIZE
      void renderItemDex()
    })
  }

  /** 道具图鉴行内展开：详情卡贴在被点的道具行正下方（与招式/特性图鉴同一规则）。 */
  async function showDexItemDetail(slug: string): Promise<void> {
    const existing = itemListEl.querySelector('#dexItemDexDetail') as HTMLElement | null
    if (selectedDexItem === slug && existing) {
      selectedDexItem = null
      existing.remove()
      restoreRowInView(itemListEl.querySelector<HTMLButtonElement>(`[data-item="${CSS.escape(slug)}"]`))
      return
    }
    selectedDexItem = slug
    const row = itemListEl.querySelector<HTMLButtonElement>(`[data-item="${CSS.escape(slug)}"]`)
    let box = existing
    if (!box) {
      box = document.createElement('div')
      box.id = 'dexItemDexDetail'
    }
    box.innerHTML = '<div class="dex-move-detail">正在加载道具详情…</div>'
    row?.after(box)
    const table = await loadSeedItemDetails()
    const it = table[slug]
    if (selectedDexItem !== slug || !box.isConnected) return
    if (!it) {
      box.innerHTML = '<div class="dex-move-detail dex-error">道具详情加载失败：种子表里没有这条。</div>'
      return
    }
    box.innerHTML = itemDetailCardHtml(slug, it)
    box.querySelector('.dex-detail-close')?.addEventListener('click', () => void showDexItemDetail(slug))
    box.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  /** 道具搜索防抖（v1.2.9）：输入停 180ms 再过滤重绘，不逐字全量重绘。 */
  let itemSearchTimer: number | undefined
  bindComposingSearch(itemSearchInput, (q) => {
    window.clearTimeout(itemSearchTimer)
    itemSearchTimer = window.setTimeout(() => {
      itemQuery = q
      itemVisible = ITEM_PAGE_SIZE
      selectedDexItem = null
      void renderItemDex()
    }, 180)
  })

  /* ---------------- 精灵球图鉴（v1.1.3） ---------------- */

  function filteredBalls(): SeedBallDetail[] {
    const q = ballQuery.trim().toLowerCase()
    return (ballData ?? []).filter((b) => {
      if (!q) return true
      return bestNameTier(q, b.zh, b.en, b.pinyin ?? undefined) >= 0
    })
  }

  async function renderBallDex(): Promise<void> {
    if (!ballData) {
      ballListEl.innerHTML = '<div class="dex-loading">正在加载精灵球列表…</div>'
      ballData = await loadSeedBalls()
    }
    const list = filteredBalls()
    const shown = list.slice(0, ballVisible)
    if (list.length === 0) {
      ballListEl.innerHTML = '<p class="dex-note">没有匹配的精灵球，换个关键词试试。</p>'
      return
    }
    ballListEl.innerHTML =
      shown
        .map(
          (b) => `
        <button type="button" class="dex-dex-row dex-ball-row" data-ball="${esc(b.slug)}">
          <img src="${esc(b.sprite)}" alt="" loading="lazy" decoding="async" class="dex-ball-icon">
          <span class="dex-ball-text">
            <span class="dex-dex-name">${esc(b.zh)}<span class="dex-dex-en">${esc(b.en)}</span></span>
            <span class="dex-dex-effect">${esc(b.rate ?? b.desc ?? '')}</span>
          </span>
        </button>`,
        )
        .join('') +
      (list.length > ballVisible
        ? `<button type="button" class="dex-more" id="dexBallMore">显示更多（还剩 ${list.length - ballVisible} 个）</button>`
        : '')
    ballListEl.querySelectorAll<HTMLButtonElement>('[data-ball]').forEach((btn) => {
      btn.addEventListener('click', () => void showDexBallDetail(btn.dataset.ball ?? ''))
    })
    ballListEl.querySelector('#dexBallMore')?.addEventListener('click', () => {
      ballVisible += 60
      void renderBallDex()
    })
  }

  /** 精灵球图鉴行内展开：详情卡贴在被点的球行正下方（种子数据，无网络请求）。 */
  function showDexBallDetail(slug: string): void {
    const existing = ballListEl.querySelector('#dexBallDexDetail') as HTMLElement | null
    if (selectedBall === slug && existing) {
      selectedBall = null
      existing.remove()
      restoreRowInView(ballListEl.querySelector<HTMLButtonElement>(`[data-ball="${CSS.escape(slug)}"]`))
      return
    }
    selectedBall = slug
    const row = ballListEl.querySelector<HTMLButtonElement>(`[data-ball="${CSS.escape(slug)}"]`)
    let box = existing
    if (!box) {
      box = document.createElement('div')
      box.id = 'dexBallDexDetail'
    }
    const b = (ballData ?? []).find((x) => x.slug === slug)
    if (!b) {
      box.innerHTML = '<div class="dex-move-detail dex-error">找不到这只精灵球。</div>'
      row?.after(box)
      return
    }
    // 点一行后搜索框显示该球的完整中文名。
    ballSearchInput.value = b.zh
    ballQuery = b.zh
    box.innerHTML = `
    <div class="dex-move-detail">
      <div class="dex-ball-detail-head">
        <img src="${esc(b.sprite)}" alt="" decoding="async">
        <div><strong>${esc(b.zh)}</strong><span>${esc(b.en)}</span></div>
      </div>
      ${b.rate ? `<p><strong>捕获率：</strong>${esc(b.rate)}</p>` : ''}
      ${b.desc ? `<p>${esc(b.desc)}</p>` : ''}
      ${b.cost != null ? `<p><strong>价格：</strong>${b.cost} 元</p>` : ''}
      <button type="button" class="dex-detail-close">关闭</button>
    </div>`
    row?.after(box)
    box.querySelector('.dex-detail-close')?.addEventListener('click', () => void showDexBallDetail(slug))
    box.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  bindComposingSearch(
    ballSearchInput,
    debouncedDexSearch((q) => {
      ballQuery = q
      ballVisible = 60
      selectedBall = null
      void renderBallDex()
    }),
  )

  /* ---------------- 蛋群图鉴（v1.1.3） ---------------- */

  function filteredEggGroups(): SeedEggGroup[] {
    const q = eggQuery.trim().toLowerCase()
    if (!q) return eggData ?? []
    return (eggData ?? []).filter((g) => {
      if (bestNameTier(q, g.zh, g.en, g.pinyin ?? undefined) >= 0) return true
      if ((g.aliases ?? []).some((a) => a.toLowerCase().includes(q))) return true
      // 按宝可梦名搜：成员里有名字匹配的群也列出来。
      return g.members.some((m) => (m.zh ?? '').toLowerCase().includes(q) || m.slug.toLowerCase().includes(q))
    })
  }

  async function renderEggDex(): Promise<void> {
    if (!eggData) {
      eggListEl.innerHTML = '<div class="dex-loading">正在加载蛋群列表…</div>'
      eggData = await loadSeedEggGroups()
    }
    const list = filteredEggGroups()
    if (list.length === 0) {
      eggListEl.innerHTML = '<p class="dex-note">没有匹配的蛋群或宝可梦，换个关键词试试。</p>'
      return
    }
    eggListEl.innerHTML = list
      .map((g) => {
        const isOpen = expandedEgg === g.slug
        const visible = eggVisibleMap.get(g.slug) ?? 60
        const members = isOpen ? g.members.slice(0, visible) : []
        return `
    <div class="dex-egg-group" data-egg="${esc(g.slug)}">
      <button type="button" class="dex-dex-row dex-egg-head" data-egg-head="${esc(g.slug)}">
        <span class="dex-dex-name">${esc(g.zh)}<span class="dex-dex-en">${esc(g.en)}${g.zhApi ? ` · ${esc(g.zhApi)}` : ''}</span></span>
        <span class="dex-dex-tag">${g.count} 只</span>
        <span class="dex-egg-arrow">${isOpen ? '▾' : '▸'}</span>
      </button>
      ${
        isOpen
          ? `
      <div class="dex-egg-members">
        ${members
          .map(
            (m) => `
          <button type="button" class="dex-egg-member" data-species-id="${m.id}" data-member-name="${esc(m.zh ?? m.slug)}">
            <img src="${spriteUrl(m.id)}" alt="" loading="lazy" decoding="async">
            <span>${esc(m.zh ?? m.slug)}</span>
          </button>`,
          )
          .join('')}
        ${g.members.length > visible ? `<button type="button" class="dex-more dex-egg-more" data-egg-more="${esc(g.slug)}">显示更多（还剩 ${g.members.length - visible} 只）</button>` : ''}
      </div>`
          : ''
      }
    </div>`
      })
      .join('')
    eggListEl.querySelectorAll<HTMLButtonElement>('[data-egg-head]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slug = btn.dataset.eggHead ?? ''
        const collapsing = expandedEgg === slug
        expandedEgg = collapsing ? null : slug
        if (!collapsing && !eggVisibleMap.has(slug)) eggVisibleMap.set(slug, 60)
        void renderEggDex().then(() => {
          // 收起时整列表重绘、行数变少，滚动位置会滑到别的群：把收起的
          // 那个群头滚回视口中央。展开时不动（成员在下面自然出现）。
          if (collapsing) {
            restoreRowInView(
              eggListEl.querySelector<HTMLButtonElement>(
                `[data-egg-head="${CSS.escape(slug)}"]`,
              ),
            )
          }
        })
      })
    })
    eggListEl.querySelectorAll<HTMLButtonElement>('[data-egg-more]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation()
        const slug = btn.dataset.eggMore ?? ''
        eggVisibleMap.set(slug, (eggVisibleMap.get(slug) ?? 60) + 60)
        void renderEggDex()
      })
    })
    // 点成员跳图鉴详情（同时把蛋群搜索框填成该成员全名）。
    eggListEl.querySelectorAll<HTMLButtonElement>('[data-species-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const name = btn.dataset.memberName ?? ''
        if (name) {
          eggSearchInput.value = name
          eggQuery = name
        }
        detailReturn = 'egg'
        setDexMode('species')
        rememberDexScroll('egg')
        void openDetail(Number(btn.dataset.speciesId))
      })
    })
    // 从详情页返回蛋群时回到刚才滑到的位置（只恢复一次）。
    restoreDexScroll('egg')
  }

  bindComposingSearch(
    eggSearchInput,
    debouncedDexSearch((q) => {
      eggQuery = q
      expandedEgg = null
      void renderEggDex()
    }),
  )

  /** 从详情页基本资料的蛋群链接跳到蛋群图鉴，并展开该群。 */
  async function openEggGroup(slug: string): Promise<void> {
    setDexMode('egg')
    eggQuery = ''
    eggSearchInput.value = ''
    expandedEgg = slug
    eggVisibleMap.set(slug, 60)
    await renderEggDex()
    eggListEl.querySelector(`[data-egg="${CSS.escape(slug)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  /** 从特性图鉴拥有者列表跳回宝可梦图鉴详情页。 */
  async function jumpToSpecies(speciesSlug: string): Promise<void> {
    const all = await getAllSpecies()
    const item = all.find((s) => s.nameEn === speciesSlug)
    if (!item) return
    setDexMode('species')
    await openDetail(item.id)
  }

  // 每次挂载都从世代目录开始（不恢复上次浏览的世代）；队伍页队员 /
  // 使用率页跳过来时直接打开该宝可梦的详情页（带形态提示），悬浮按钮为
  // 全量原画预取（v1.2.3）：进图鉴页后后台渐进式缓存全部 1025 只原画，
  // 优先当前世代；缓存完后任意世代的图都从本地出，断网也能看。
  // 旧的 prefetchGen1FirstScreen（只预取第一世代首屏 18 张）已并入全量引擎。
  const cacheStatusEl = el.querySelector('#dexCacheStatus') as HTMLElement | null
  const cacheDiagEl = el.querySelector('#dexCacheDiag') as HTMLElement | null
  const updateCacheStatus = (done: number, total: number): void => {
    if (cacheStatusEl) {
      cacheStatusEl.hidden = false
      cacheStatusEl.textContent = `图鉴缓存 ${done}/${total}`
    }
    // v1.3.9 诊断行：计数不动时显示卡住的原因（离线 / 省流量 / SW 未接管 /
    // 缓存写入失败等），只在未完成时显示；完成后隐藏，不加多余文字。
    // 每次进度回调都刷新，启动门（SW 等待、首屏沉降）过后也会再报，
    // 所以卡住的原因在真机上是实时可见的。
    if (cacheDiagEl) {
      const finished = total > 0 && done >= total
      cacheDiagEl.hidden = finished
      if (!finished) cacheDiagEl.textContent = dexPrefetchStatusText()
    }
  }
  startDexArtworkPrefetch([], updateCacheStatus)
  // 某只原画缓存完后，当前页里该只的失败占位即时换回图。
  const onArtworkCached = (e: Event): void => {
    const id = (e as CustomEvent<{ id: number }>).detail?.id
    if (!id) return
    retryDexGridPlaceholderForArtwork(body, dexArtworkUrl(id))
  }
  window.addEventListener('dex-artwork-cached', onArtworkCached)
  // “← 返回队伍”/“← 返回使用率”。
  // 世代列表是静态的，立即渲染，不等种子中文名（之前等它导致
  // “正在加载世代列表…”久转）；中文名在后台补，补好就地更新。
  void loadSeedNames().catch(() => undefined)
  void (async () => {
    // 先渲染世代/游戏列表（静态种子，立即显示），再打开跳过来的详情：
    // 详情要拉 PokeAPI，慢的时候也不能让整个图鉴页只剩一句“正在加载”
    // （旧代码是跳过来时只开详情、不渲染列表，详情一卡整个图鉴页就空了）。
    await renderGenerations()
    const jump = consumeDexJump()
    if (jump) {
      activeJump = jump
      await openDetail(jump.speciesSlug, {
        formKey: jump.formKey,
        fromTeams: jump.from === 'teams',
        fromUsage: jump.from === 'usage',
      })
    }
  })()
}
