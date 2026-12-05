/**
 * 使用率页签：浏览器直接拉 championsbattledata.com API（CORS *，
 * 官方 Pokémon HOME 排位数据，每日快照）。
 * 赛季选择器：当前赛季·当前、往届赛季 … M1（列表与当前赛季号按接口返回
 * 的 seasons 数组生成，M10 来了不用改代码）；双打/单打切换。
 * 榜单只有名次，没有每只宝可梦的使用率百分比——绝不编造百分比。
 * 点一只宝可梦看详情：招式/道具/特性/性格（带占比）、最常见能力点数
 * 分配、队友（只有名次，无占比）。数据积极缓存（会话内）。
 * 离线 / CORS 失败时给友好提示。
 */

import './usage.css'
import { fetchUsage, fetchUsageDetail, isCorsError } from '../lib/api'
import { loadSeedNames, zhForMany } from '../lib/names'
import { spriteUrl } from '../lib/pokeapi'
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

export function mountUsage(el: HTMLElement): void {
  let season: Season = 'Current'
  let format: FormatFilter = 'double'
  let entries: UsageEntry[] = []
  let fetchedAt: string | null = null
  let rankByName = new Map<string, number>()
  let selectedSlug: string | null = null
  let detail: ResolvedDetail | null = null
  let detailLoading = false
  let error: string | null = null
  let loading = true
  /** 宝冠军立绘映射（slug → 图片 URL），未加载 / 未命中时回退像素图。 */
  let usageSprites: Record<string, string> = {}

  const cache = new Map<string, UsageEntry[]>()

  /** 立绘优先，取不到时回退 PokeAPI 像素图（id 为 0 时返回空串，不出图）。 */
  const usageSprite = (e: UsageEntry): string =>
    usageSprites[slugOf(e)] ?? (e.id ? spriteUrl(e.id) : '')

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
          ${!loading && entries.length > 0 ? `<p class="usage-info">官方排位排名 · 赛季 ${seasonLabel(season)} · 共 ${entries.length} 只上榜${fetchedAt ? ` · 更新于 ${new Date(fetchedAt).toLocaleString('zh-CN', { hour12: false })}` : ''} · 数据：<a href="https://championsbattledata.com" target="_blank" rel="noreferrer">Pokémon Champions Battle Data</a></p>` : ''}
        </div>
      </section>

      ${error ? `<section class="card usage-error"><p>${escapeHtml(error)}</p><button type="button" class="secondary usage-retry">重试</button></section>` : ''}

      <section class="card usage-list-card">
        <h3>榜单 <span class="muted">（${entries.length ? `共 ${entries.length} 只` : loading ? '加载中……' : '暂无数据'}）</span></h3>
        ${
          loading
            ? '<p class="muted">正在加载榜单……</p>'
            : entries.length === 0
              ? '<p class="muted">暂无榜单数据。</p>'
              : `<ol class="usage-list">
                  ${entries
                    .map(
                      (e) => `
                    <li>
                      <button type="button" class="usage-row ${slugOf(e) === selectedSlug ? 'active' : ''} ${e.rank <= 3 ? 'top3' : ''}" data-slug="${escapeHtml(slugOf(e))}">
                        <span class="usage-rank">#${e.rank}</span>
                        ${usageSprite(e) ? `<img class="usage-sprite" src="${usageSprite(e)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
                        <span class="usage-name">${escapeHtml(e.nameZh)}${e.nameZh !== e.nameEn ? ` <span class="member-en">${escapeHtml(e.nameEn)}</span>` : ''}</span>
                        ${e.id ? `<span class="usage-id">#${e.id}</span>` : ''}
                        <span class="usage-detail-link">官方详情 ›</span>
                      </button>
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
      </section>
    `

    el.querySelectorAll('[data-season]').forEach((btn) => {
      btn.addEventListener('click', () => {
        season = (btn as HTMLElement).dataset.season as Season
        selectedSlug = null
        detail = null
        loadRankings()
      })
    })
    el.querySelectorAll('[data-format]').forEach((btn) => {
      btn.addEventListener('click', () => {
        format = (btn as HTMLElement).dataset.format as FormatFilter
        selectedSlug = null
        detail = null
        loadRankings()
      })
    })
    el.querySelector('.usage-retry')?.addEventListener('click', () => loadRankings())
    el.querySelector('[data-refresh]')?.addEventListener('click', () => loadRankings(true))
    el.querySelectorAll('[data-slug]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slug = (btn as HTMLElement).dataset.slug as string
        // 再点一次收起；点别的行切换到那一行下面展开。
        if (selectedSlug === slug) {
          selectedSlug = null
          detail = null
          detailLoading = false
          render()
          return
        }
        selectedSlug = slug
        loadDetail(slug)
      })
    })
    el.querySelectorAll('.detail-close').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedSlug = null
        detail = null
        render()
      })
    })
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
      return
    }
    loading = true
    error = null
    render()
    try {
      const { entries: list, status } = await fetchUsage(season, format, force)
      entries = list
      fetchedAt = status.fetchedAt ?? null
      rankByName = new Map(list.map((e) => [e.nameEn.toLowerCase(), e.rank]))
      cache.set(key, list)
      loading = false
      render()
    } catch (e) {
      loading = false
      error = friendlyError(e)
      render()
    }
  }

  const loadDetail = async (slug: string) => {
    detailLoading = true
    detail = null
    render()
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
      render()
      const detailEl = el.querySelector('.usage-detail')
      detailEl?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    } catch (e) {
      detailLoading = false
      error = friendlyError(e)
      render()
    }
  }

  render()
  void loadSeedNames()
  void loadUsageSpriteMap().then((m) => {
    usageSprites = m
    if (el.isConnected) render()
  })
  // 赛季列表与当前赛季号按接口返回生成（M10 来了自动变）；先渲染兜底列表，拿到后再刷新一次。
  void getSeasonList().then((list) => {
    SEASONS = list
    if (el.isConnected) render()
  })
  void getCurrentSeason().then((n) => {
    currentSeason = n
    if (el.isConnected) render()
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
