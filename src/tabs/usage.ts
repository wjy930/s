/**
 * 使用率页签：官方 Pokémon HOME 排位数据（championsbattledata.com，每日快照）。
 * 种子优先（v1.1.3）：当前赛季先用打包进 App 的种子数据即时渲染（离线 /
 * 不挂梯子也能看），后台再拉新的覆盖；网络不通时直接用种子，不报错、不空白。
 * 赛季选择器：当前赛季·当前、往届赛季 … M1（列表与当前赛季号按接口返回
 * 的 seasons 数组生成，M10 来了不用改代码）；双打/单打切换。
 * 榜单只有名次，没有每只宝可梦的使用率百分比——绝不编造百分比。
 * 点一只宝可梦看详情：招式/道具/特性/性格（带占比）、最常见能力点数
 * 分配、队友（只有名次，无占比）。数据积极缓存（会话内）。
 * 离线 / CORS 失败时给友好提示（有种子数据时直接显示种子，不弹错）。
 */

import './usage.css'
import {
  fetchUsage,
  fetchUsageDetail,
  isCorsError,
  refreshUsageDetailLive,
  refreshUsageLive,
} from '../lib/api'
import { loadSeedNames, resolveDexTarget, zhForMany } from '../lib/names'
import { observeLazySrcImages } from '../lib/dex-images'
import { consumeUsageReturn, requestDexJump } from '../lib/nav-handoff'
import { navigateTo } from '../lib/router'
import { dexArtworkUrl, getBundledSpeciesSlugs, knownPinyin, spriteUrl } from '../lib/pokeapi'
import { bestNameTier } from '../lib/search'
import { bindComposingSearch } from '../lib/composition'
import { prefetchUsageSprites } from '../lib/sprite-prefetch'
import usageSpritesUrl from '../data/seed/usage-sprites.json?url'
import {
  FALLBACK_CURRENT_SEASON,
  FALLBACK_SEASONS,
  getCurrentSeason,
  getSeasonList,
  seasonLabel as seasonLabelFor,
} from '../lib/season'
import type { UsageEntry } from '../lib/types'

/** 赛季列表按接口返回生成；接口未回之前先用兜底列表渲染。 */
let SEASONS: string[] = [...FALLBACK_SEASONS]
let currentSeason = FALLBACK_CURRENT_SEASON

type Season = string
type FormatFilter = 'double' | 'single'

function seasonLabel(s: Season): string {
  return seasonLabelFor(s, currentSeason)
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

interface ResolvedDetail {
  entry: UsageEntry
  movesZh: string[]
  itemsZh: string[]
  abilitiesZh: string[]
  naturesZh: string[]
  teammatesZh: string[]
}

const STAT_LABELS = ['体力', '攻击', '防御', '特攻', '特防', '速度']

/**
 * 使用率精灵图（宝冠军 3D 立绘，scripts/resolve-sprites.mjs 生成；
 * 键为榜单 slug，与 names.json 一致；加载失败时返回空表，调用方回退像素图）。
 */
let usageSpriteMapPromise: Promise<Record<string, string>> | null = null

async function loadUsageSpriteMap(): Promise<Record<string, string>> {
  if (!usageSpriteMapPromise) {
    usageSpriteMapPromise = (async () => {
      try {
        const res = await fetch(usageSpritesUrl)
        if (!res.ok) return {}
        const data: unknown = await res.json()
        return data && typeof data === 'object' ? (data as Record<string, string>) : {}
      } catch {
        return {}
      }
    })()
  }
  return usageSpriteMapPromise
}

function shareBarHtml(name: string, share: number): string {
  const pct = Math.max(0, Math.min(100, share))
  return `
    <div class="share-row">
      <span class="share-name">${escapeHtml(name)}</span>
      <span class="share-bar"><span style="width:${pct}%"></span></span>
      <span class="share-pct">${share.toFixed(1)}%</span>
    </div>
  `
}

/**
 * 榜单立绘失败回落（v1.3.3，全站图片面统一）：主图（官方原画 / 3D 立绘）
 * 失败换 96px 像素图，像素图也失败就隐藏，绝不留破图。
 */
function usageSpriteFallback(img: HTMLImageElement): void {
  const pixel = img.dataset.pixel ?? ''
  if (pixel && img.getAttribute('src') !== pixel) {
    img.src = pixel
    return
  }
  img.onerror = null
  img.style.display = 'none'
}

;(window as unknown as { __usageSpriteFallback: (img: HTMLImageElement) => void }).__usageSpriteFallback =
  usageSpriteFallback

/** 使用率页挂载代次（见 mountUsage 里的说明：el.isConnected 不能当守卫）。 */
let usageMountSeq = 0

export function mountUsage(el: HTMLElement): void {
  /**
   * 挂载代次：每次切进使用率页 mountUsage 都会重跑，闭包状态（entries / season /
   * selectedSlug…）是各次挂载私有的。异步回调（后台拉新数据、赛季号、立绘映射）
   * 完成时若已切走，必须什么都不做——不能调本挂载的 render()，因为 render()
   * 是往 el（#view 本体）里重写整页，会把当前页（比如刚跳过去的图鉴详情）
   * 整页盖掉。el.isConnected 不能当守卫：el 就是 #view，永远连在文档上。
   */
  const myMount = ++usageMountSeq
  /**
   * 本挂载是否仍是当前页：代次相同且路由仍在使用率。只看代次不够——切去
   * 图鉴不会让代次变，旧回调仍以为自己是当前挂载；只看路由也不够——
   * 从图鉴返回会重挂载（代次变了），旧回调不能往新挂载的页面里写。
   */
  const isCurrentMount = () => myMount === usageMountSeq && window.location.hash === '#/usage'

  let season: Season = 'Current'
  let format: FormatFilter = 'double'
  /** 从图鉴详情页返回时恢复的滚动位置（只恢复一次）。 */
  let pendingScrollY: number | null = null
  /** 从图鉴详情页返回：回到刚才那一行（赛季/赛制/滚动位置都恢复）。 */
  const usageRet = consumeUsageReturn()
  if (usageRet) {
    season = usageRet.season
    format = usageRet.format
    pendingScrollY = usageRet.scrollY
  }

  /** 从图鉴返回时恢复一次滚动位置（榜单渲染完后才滚）。 */
  const restoreScroll = () => {
    if (pendingScrollY === null) return
    const y = pendingScrollY
    pendingScrollY = null
    requestAnimationFrame(() => window.scrollTo(0, y))
  }
  let entries: UsageEntry[] = []
  /** 榜单检索词（中文名/拼音/英文名，复用既有 bestNameTier）。 */
  let query = ''
  let searchTimer: number | undefined
  let fetchedAt: string | null = null
  /** 当前榜单来源：live 联网新数据 / seed 打包种子数据 / unavailable 两边都没有。 */
  let dataSource: 'live' | 'seed' | 'unavailable' | null = null
  let rankByName = new Map<string, number>()
  let selectedSlug: string | null = null
  let detail: ResolvedDetail | null = null
  let detailLoading = false
  let error: string | null = null
  let loading = true
  /** 宝冠军立绘映射（slug → 图片 URL），未加载 / 未命中时回退像素图。 */
  let usageSprites: Record<string, string> = {}
  /** 物种 slug 表（id → 物种 slug，包内 species.json 种子）：形态判定用。 */
  let speciesSlugs: Map<number, string> = new Map()

  const cache = new Map<string, UsageEntry[]>()

  /**
   * 形态条目判定（v1.3.5）：榜单 slug 与该编号的物种 slug 不同即为形态
   * （如 arcanine-hisui vs arcanine、maushold-four vs maushold、
   * tauros-paldea-combat vs tauros；Mega 也一样）。用包内 species.json
   * 的 id→物种 slug 表，不硬编码后缀，所以 Porygon-Z、Ho-Oh 这类自带
   * 连字符的物种不会误判。物种表还没加载到时一律当无形态（先出物种原画，
   * 表到了重渲染再换形态图）。
   */
  const isFormEntry = (e: UsageEntry): boolean => {
    const base = speciesSlugs.get(e.id)
    return !!base && slugOf(e) !== base
  }

  /**
   * 榜单立绘（混合方案，2026-12-10 用户定）：
   * - 无形态条目：主图用 jsDelivr 官方原画（与图鉴同一地址），图鉴预取
   *   已全量进 SW 缓存（1025/1025），缓存命中、秒出；
   * - 形态条目：主图用 usage-sprites.json 映射表里的地址——Pikalytics
   *   3D 立绘，或形态专属原画（如 tauros-paldea-combat → 10250、
   *   greninja-bond → 10116），图都对得上形态；映射缺失时回退物种原画。
   * 之前全量改 2D 原画时形态显示物种图（洗翠风速狗显示普通风速狗图），
   * 用户不接受；全量 3D 又慢——混合是两者折中。
   * 回落链不变：主图失败 → 96px 像素图 → 隐藏。
   */
  const usageSprite = (e: UsageEntry): string => {
    const slug = slugOf(e)
    if (isFormEntry(e) && usageSprites[slug]) return usageSprites[slug]
    return e.id > 0 ? dexArtworkUrl(e.id) : (usageSprites[slug] ?? '')
  }

  /** 榜单图预缓存：形态条目的 3D/形态原画放前面优先预取（双打 39/288，
   * 数量少，别被 288 张大队拖住——用户报慢的 #70–#81 行多半是形态）；
   * 无形态原画 1–1025 号已被图鉴预取覆盖，引擎会跳过，只补未来新种。 */
  const warmUsageArtwork = () => {
    if (entries.length === 0) return
    const formUrls: string[] = []
    const artUrls: string[] = []
    for (const e of entries) {
      const url = usageSprite(e)
      if (!url) continue
      if (isFormEntry(e)) formUrls.push(url)
      else artUrls.push(url)
    }
    void prefetchUsageSprites([...formUrls, ...artUrls])
  }

  /** 检索过滤：保留原名次；空查询恢复全榜。地区形态靠 bestNameTier 的别名（搜「洗/洗翠/xicui」出洗翠形态）。 */
  const filteredEntries = (): UsageEntry[] => {
    const q = query.trim()
    if (!q) return entries
    return entries.filter((e) => bestNameTier(q, e.nameZh, e.nameEn, knownPinyin(slugOf(e))) >= 0)
  }


  const countText = (): string => {
    if (loading) return '（加载中……）'
    if (entries.length === 0) return '（暂无数据）'
    const n = filteredEntries().length
    return query.trim() ? `（检索到 ${n} 只）` : `（共 ${entries.length} 只）`
  }

  /** 榜单主体（检索过滤后）：名次保留原名次，首屏 8 行 eager、其余懒加载。 */
  const listBodyHtml = (): string => {
    if (loading) return '<p class="muted">正在加载榜单……</p>'
    if (entries.length === 0) return '<p class="muted">暂无榜单数据。</p>'
    const list = filteredEntries()
    if (list.length === 0) return '<p class="muted">没有匹配的宝可梦。</p>'
    return `<ol class="usage-list">
      ${list
        .map(
          (e, i) => `
        <li data-row-slug="${escapeHtml(slugOf(e))}">
          <div class="usage-row ${slugOf(e) === selectedSlug ? 'active' : ''} ${e.rank <= 3 ? 'top3' : ''}">
            <button type="button" class="usage-jump" data-jump-slug="${escapeHtml(slugOf(e))}" data-jump-id="${e.id}" aria-label="查看${escapeHtml(e.nameZh)}的图鉴">
              <span class="usage-rank">#${e.rank}</span>
              ${usageSprite(e) ? `<img class="usage-sprite" ${i < 8 ? `src="${usageSprite(e)}" loading="eager" fetchpriority="high"` : `data-lazy-src="${usageSprite(e)}" loading="lazy"`} ${e.id && usageSprite(e) !== spriteUrl(e.id) ? `data-pixel="${spriteUrl(e.id)}" ` : ''}onerror="window.__usageSpriteFallback(this)" alt="" decoding="async" referrerpolicy="no-referrer">` : ''}
              <span class="usage-name">${escapeHtml(e.nameZh)}${e.nameZh !== e.nameEn ? ` <span class="member-en">${escapeHtml(e.nameEn)}</span>` : ''}</span>
              ${e.id ? `<span class="usage-id">#${e.id}</span>` : ''}
            </button>
            <button type="button" class="usage-detail-btn" data-slug="${escapeHtml(slugOf(e))}">官方详情 ›</button>
          </div>
          ${slugOf(e) === selectedSlug
            ? detailLoading
              ? '<div class="usage-inline-loading"><p>正在加载使用详情……</p></div>'
              : detail
                ? detailHtml(detail, e)
                : ''
            : ''}
        </li>`,
        )
        .join('')}
    </ol>`
  }

  const render = () => {
    el.innerHTML = `
      <section class="card usage-toolbar">
        <h2>使用率</h2>
        <div class="usage-controls">
          <div class="usage-top-row">
            <div class="usage-segmented" role="group" aria-label="赛制">
              <button type="button" class="filter-chip ${format === 'double' ? 'active' : ''}" data-format="double">双打</button>
              <button type="button" class="filter-chip ${format === 'single' ? 'active' : ''}" data-format="single">单打</button>
            </div>
            <button type="button" class="usage-refresh" data-refresh>↻ 刷新</button>
          </div>
          <div class="filter-group usage-seasons" role="group" aria-label="赛季">
            ${SEASONS.map(
              (s) =>
                `<button type="button" class="filter-chip ${season === s ? 'active' : ''}" data-season="${s}">${seasonLabel(s)}</button>`,
            ).join('')}
          </div>
          ${!loading && entries.length > 0 ? `<p class="usage-info">官方排位 · 赛季 ${seasonLabel(season)} · ${entries.length} 只上榜${fetchedAt && dataSource !== 'seed' ? ` · 更新于 ${new Date(fetchedAt).toLocaleString('zh-CN', { hour12: false })}` : ''} · 数据：<a href="https://championsbattledata.com" target="_blank" rel="noreferrer">Pokémon Champions Battle Data</a></p>` : ''}
        </div>
      </section>

      ${error ? `<section class="card usage-error"><p>${escapeHtml(error)}</p><button type="button" class="secondary usage-retry">重试</button></section>` : ''}

      <section class="card usage-list-card">
        <h3>榜单 <span class="muted" data-usage-count></span></h3>
        <input type="search" class="usage-search" autocomplete="off" value="${escapeHtml(query)}" aria-label="搜索宝可梦" />
        <div class="usage-list-body">${listBodyHtml()}</div>
      </section>
    `

    el.querySelectorAll('[data-season]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextSeason = (btn as HTMLElement).dataset.season as Season
        if (nextSeason === season) return
        season = nextSeason
        selectedSlug = null
        detail = null
        loadRankings()
      })
    })
    el.querySelectorAll('[data-format]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextFormat = (btn as HTMLElement).dataset.format as FormatFilter
        if (nextFormat === format) return
        format = nextFormat
        selectedSlug = null
        detail = null
        loadRankings()
      })
    })
    el.querySelector('.usage-retry')?.addEventListener('click', () => loadRankings())
    el.querySelector('[data-refresh]')?.addEventListener('click', () => loadRankings(true))
    const countEl = el.querySelector('[data-usage-count]')
    if (countEl) countEl.textContent = countText()
    // 榜单检索（v1.4.3）：复用 bindComposingSearch（IME 组字不吞字、不误触发）
    // + bestNameTier（中文/拼音/英文/地区形态别名）；无占位文字（Mark 规矩）。
    // 输入只局部重渲染榜单主体，不重建工具栏与输入框——焦点/光标不丢、
    // 288 只过滤即时，图片命中既有预缓存。防抖 80ms 合并连续输入。
    const searchInput = el.querySelector('.usage-search') as HTMLInputElement | null
    if (searchInput) {
      bindComposingSearch(searchInput, (q) => {
        window.clearTimeout(searchTimer)
        searchTimer = window.setTimeout(() => {
          query = q
          renderListOnly()
        }, 80)
      })
      // 键盘弹出时把检索框滚到可见区顶部，不被键盘遮挡。
      searchInput.addEventListener('focus', () => {
        window.setTimeout(() => searchInput.scrollIntoView({ block: 'start', behavior: 'smooth' }), 250)
      })
    }
    bindListEvents()
  }

  /** 只重渲染榜单主体与计数（检索输入时用，输入框本身不动）。 */
  const renderListOnly = () => {
    const body = el.querySelector('.usage-list-body')
    if (!body) {
      render()
      return
    }
    body.innerHTML = listBodyHtml()
    const countEl = el.querySelector('[data-usage-count]')
    if (countEl) countEl.textContent = countText()
    bindListEvents()
  }

  const bindListEvents = () => {
      el.querySelectorAll('.usage-detail-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const slug = (btn as HTMLElement).dataset.slug as string
          // 再点一次收起；点别的行切换到那一行下面展开。
          if (selectedSlug === slug) {
            selectedSlug = null
            detail = null
            detailLoading = false
            paintDetail(null)
            return
          }
          selectedSlug = slug
          loadDetail(slug)
        })
      })
      // 点宝可梦的名字 / 图跳图鉴详情页（与队伍页点队员一致），返回按钮为
      // “← 返回使用率”，点返回回到使用率页原行位置；“官方详情”仍行内展开。
      el.querySelectorAll('.usage-jump').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const b = btn as HTMLElement
          const slug = b.dataset.jumpSlug ?? ''
          const id = Number(b.dataset.jumpId ?? 0)
          const target = await resolveDexTarget(slug)
          // 形态 slug 解析不到时（如厄诡椪面具形态）用全国图鉴号兜底，进默认形态。
          const speciesSlug = target?.speciesSlug ?? (id ? String(id) : '')
          if (!speciesSlug) return
          requestDexJump({
            speciesSlug,
            formKey: target?.formKey,
            from: 'usage',
            returnTo: null,
            returnToUsage: { scrollY: window.scrollY, season, format },
          })
          navigateTo('#/dex')
        })
      })
      el.querySelectorAll('.detail-close').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedSlug = null
          detail = null
          detailLoading = false
          paintDetail(null)
        })
      })
      // v1.3.7 可见图优先：首屏 8 行挂 src（eager），其余只留 data-lazy-src，
      // 滚近 200px 再挂 src（见 dex-images.ts observeLazySrcImages）——
      // 实测旧版首屏 7 行却拉了 32 张图抢带宽，首屏要 2 秒多。
      // render() 每次重渲染都重建观察器（旧 img 已随 innerHTML 销毁）。
      if (entries.length > 0) observeLazySrcImages(el)
  }

  const detailHtml = (d: ResolvedDetail, selected: UsageEntry | undefined): string => {
    const e = d.entry
    const points = e.pointsDist
      ? `<div class="detail-section"><h4>最常见能力点数分配</h4><p>${e.pointsDist.map((v, i) => `${STAT_LABELS[i]}${v}`).join(' / ')}</p></div>`
      : ''
    const teammates = (e.teammates ?? []).length
      ? `<div class="detail-section"><h4>常见队友（只有名次，无占比）</h4><div class="teammate-list">${(e.teammates ?? [])
          .map((name, i) => {
            const rank = rankByName.get(name.toLowerCase())
            return `<span class="teammate-chip">${escapeHtml(d.teammatesZh[i] ?? name)}${rank ? ` #${rank}` : ''}</span>`
          })
          .join('')}</div></div>`
      : ''
    const section = (title: string, items: { nameZh: string; share: number }[], zh: string[]) =>
      items.length
        ? `<div class="detail-section"><h4>${title}</h4>${items
            .map((item, i) => shareBarHtml(zh[i] ?? item.nameZh, item.share))
            .join('')}</div>`
        : ''
    return `
      <section class="card usage-detail">
        <div class="detail-head">
          <h3>${escapeHtml(e.nameZh)}${e.nameZh !== e.nameEn ? ` <span class="member-en">${escapeHtml(e.nameEn)}</span>` : ''}</h3>
          ${selected ? `<span class="rank-badge">#${selected.rank}</span>` : ''}
          <button type="button" class="secondary detail-close">关闭</button>
        </div>
        <div class="detail-grid">
          ${section('常见招式', e.moves ?? [], d.movesZh)}
          ${section('常见道具', e.items ?? [], d.itemsZh)}
          ${section('常见特性', e.abilities ?? [], d.abilitiesZh)}
          ${section('常见性格', e.natures ?? [], d.naturesZh)}
          ${points}
          ${teammates}
        </div>
        <div class="dex-detail-close-row"><button type="button" class="secondary detail-close">关闭</button></div>
      </section>
    `
  }

  /**
   * 官方详情局部更新（v1.4.5）：展开/收起/loading/详情到达只动该行下面的
   * 详情块与行高亮，不再整页 render()——此前一次展开最多连刷 3 次整页
   * （loading→种子详情→联网新数据），288 行约 2600 节点、约 590 个监听、
   * 288 张图全量重建，检索框焦点也被冲掉。变的只有一行，就只改一行。
   */
  const paintDetail = (slug: string | null): void => {
    el.querySelectorAll('.usage-detail, .usage-inline-loading').forEach((n) => n.remove())
    el.querySelectorAll('.usage-row.active').forEach((r) => r.classList.remove('active'))
    if (!slug) return
    const li = el.querySelector(`li[data-row-slug="${CSS.escape(slug)}"]`)
    if (!li) {
      // 该行不在当前过滤结果里（检索词变了）：回落列表局部重渲染。
      renderListOnly()
      return
    }
    li.querySelector('.usage-row')?.classList.add('active')
    const entry = entries.find((e) => slugOf(e) === slug)
    const html = detailLoading
      ? '<div class="usage-inline-loading"><p>正在加载使用详情……</p></div>'
      : detail
        ? detailHtml(detail, entry)
        : ''
    if (html) li.insertAdjacentHTML('beforeend', html)
    li.querySelectorAll('.detail-close').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedSlug = null
        detail = null
        detailLoading = false
        paintDetail(null)
      })
    })
  }

  const loadRankings = async (force = false) => {
    const key = `${season}|${format}`
    if (force) cache.delete(key)
    const cached = cache.get(key)
    if (cached) {
      entries = cached
      rankByName = new Map(cached.map((e) => [e.nameEn.toLowerCase(), e.rank]))
      error = null
      loading = false
      render()
      warmUsageArtwork()
      restoreScroll()
      return
    }
    loading = true
    error = null
    render()
    try {
      const { entries: list, status } = await fetchUsage(season, format, force)
      // 已切走（比如点了跳图鉴）：别碰页面，旧挂载的状态也不写。
      if (!isCurrentMount()) return
      entries = list
      fetchedAt = status.fetchedAt ?? null
      dataSource = status.source
      rankByName = new Map(list.map((e) => [e.nameEn.toLowerCase(), e.rank]))
      cache.set(key, list)
      loading = false
      render()
      warmUsageArtwork()
      restoreScroll()
      // 种子先渲染：后台拉到新数据后再覆盖一次（仍在同一赛季/赛制才换）。
      if (status.source === 'seed') {
        const seasonAtCall = season
        const formatAtCall = format
        const live = await refreshUsageLive(season, format)
        if (live && isCurrentMount() && season === seasonAtCall && format === formatAtCall) {
          // 联网数据与种子逐条相同就不重刷整页（v1.4.5）：进页连刷的主因之一。
          const unchanged = JSON.stringify(live.entries) === JSON.stringify(entries)
          entries = live.entries
          fetchedAt = live.status.fetchedAt ?? null
          dataSource = 'live'
          rankByName = new Map(live.entries.map((e) => [e.nameEn.toLowerCase(), e.rank]))
          cache.set(key, live.entries)
          if (!unchanged) render()
        }
      }
    } catch (e) {
      loading = false
      // 已切走：别碰页面。
      if (!isCurrentMount()) return
      // 已有榜单（种子）时后台失败不弹错、不清空，直接留着种子数据看。
      if (entries.length > 0) {
        render()
        return
      }
      error = friendlyError(e)
      render()
    }
  }

  const loadDetail = async (slug: string) => {
    detailLoading = true
    detail = null
    paintDetail(slug)
    try {
      const entry = await fetchUsageDetail(season, format, slug)
      const [movesZh, itemsZh, abilitiesZh, naturesZh, teammatesZh] = await Promise.all([
        zhForMany((entry.moves ?? []).map((m) => ({ kind: 'move' as const, en: m.nameZh }))),
        zhForMany((entry.items ?? []).map((m) => ({ kind: 'item' as const, en: m.nameZh }))),
        zhForMany((entry.abilities ?? []).map((m) => ({ kind: 'ability' as const, en: m.nameZh }))),
        zhForMany((entry.natures ?? []).map((m) => ({ kind: 'nature' as const, en: m.nameZh }))),
        zhForMany((entry.teammates ?? []).map((name) => ({ kind: 'species' as const, en: name }))),
      ])
      detail = { entry, movesZh, itemsZh, abilitiesZh, naturesZh, teammatesZh }
      detailLoading = false
      // 已切走或已收起/换行：别碰页面。
      if (!isCurrentMount() || selectedSlug !== slug) return
      paintDetail(slug)
      const detailEl = el.querySelector('.usage-detail')
      detailEl?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      // 种子详情先渲染：后台拉到新数据后再覆盖一次（仍展开同一只才换）。
      const live = await refreshUsageDetailLive(season, format, slug)
      if (live && isCurrentMount() && selectedSlug === slug) {
        const [mZh, iZh, aZh, nZh, tZh] = await Promise.all([
          zhForMany((live.moves ?? []).map((m) => ({ kind: 'move' as const, en: m.nameZh }))),
          zhForMany((live.items ?? []).map((m) => ({ kind: 'item' as const, en: m.nameZh }))),
          zhForMany((live.abilities ?? []).map((m) => ({ kind: 'ability' as const, en: m.nameZh }))),
          zhForMany((live.natures ?? []).map((m) => ({ kind: 'nature' as const, en: m.nameZh }))),
          zhForMany((live.teammates ?? []).map((name) => ({ kind: 'species' as const, en: name }))),
        ])
        if (isCurrentMount() && selectedSlug === slug) {
          // 联网详情与种子详情相同就不重绘详情块（v1.4.5）。
          const unchanged = detail !== null && JSON.stringify(live) === JSON.stringify(detail.entry)
          detail = { entry: live, movesZh: mZh, itemsZh: iZh, abilitiesZh: aZh, naturesZh: nZh, teammatesZh: tZh }
          if (!unchanged) paintDetail(slug)
        }
      }
    } catch (e) {
      detailLoading = false
      error = friendlyError(e)
      render()
    }
  }

  render()
  void loadSeedNames()
  // 立绘映射 / 物种 slug 表到了就重渲染（形态条目换上 3D/形态原画），
  // 再触发一次榜单图预取——第一次 warm 时映射表可能还没到，形态的
  // 3D 地址那时没进预取队列。
  void loadUsageSpriteMap().then((m) => {
    const hadSprites = Object.keys(usageSprites).length > 0
    usageSprites = m
    if (!isCurrentMount()) return
    // 榜单还没到时不用重刷（loadRankings 渲染时会带上映射）；映射为空也
    // 没有可换的图。只有榜单已出、且映射新到非空时才重渲染换形态图。
    if (entries.length > 0 && !hadSprites && Object.keys(m).length > 0) render()
    warmUsageArtwork()
  })
  void getBundledSpeciesSlugs().then((m) => {
    const hadSlugs = speciesSlugs.size > 0
    speciesSlugs = m
    if (!isCurrentMount()) return
    if (entries.length > 0 && !hadSlugs && m.size > 0) render()
    warmUsageArtwork()
  })
  // 榜单图预缓存由 loadRankings 拿到榜单后调（见 warmUsageArtwork：形态
  // 3D/形态原画优先、无形态原画随后）；挂载时榜单还没到，不在这里拉。
  // 赛季列表与当前赛季号按接口返回生成（M10 来了自动变）；先渲染兜底列表，拿到后再刷新一次。
  void getSeasonList().then((list) => {
    const unchanged = list.join('|') === SEASONS.join('|')
    SEASONS = list
    if (!unchanged && isCurrentMount()) render()
  })
  void getCurrentSeason().then((n) => {
    const unchanged = n === currentSeason
    currentSeason = n
    if (!unchanged && isCurrentMount()) render()
  })
  loadRankings()
}

/** 榜单 slug：优先用接口返回的 slug，缺失时从英文名推导（兜底）。 */
function slugOf(e: UsageEntry): string {
  if (e.slug) return e.slug
  return e.nameEn
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function friendlyError(e: unknown): string {
  if (isCorsError(e)) {
    return '网络连接失败：请检查网络后重试。使用率数据需联网获取，离线时无法查看。'
  }
  return e instanceof Error ? e.message : '加载失败，请稍后重试。'
}
