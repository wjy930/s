/**
 * 队伍配置页签：种子队伍（MetaPulse / poch.ms / pokemonchamp.club）+
 * 玩家上传（云端 + 本机），来源筛选、双打/单打切换、中英文名搜索、
 * 收藏、展开看完整六只配置、胜率/对局数/使用人数、租借码复制。
 */

import './teams.css'
import { fetchTeams } from '../lib/api'
import {
  dailyDateKey,
  dailyDateLabel,
  isPremium,
  pickDaily,
  premiumTeams,
} from '../lib/premium'
import { bestNameTier } from '../lib/search'
import { getFavorites, toggleFavorite } from '../lib/store'
import { mountUpload } from './upload'
import type { Team, TeamMember } from '../lib/types'

type SourceFilter = 'all' | 'metapulse' | 'poch' | 'pokemonchamp' | 'pokefeed' | 'user' | 'favorites'
type FormatFilter = 'all' | 'double' | 'single'
/** 推荐筛选（与来源/赛制/收藏/搜索叠加）：none=不筛选，daily=今日推荐，premium=精品。 */
type PickFilter = 'none' | 'daily' | 'premium'

const SOURCE_LABELS: Record<Exclude<SourceFilter, 'all' | 'favorites'>, string> = {
  metapulse: 'MetaPulse',
  poch: 'poch.ms',
  pokemonchamp: 'pokemonchamp.club',
  pokefeed: 'PokeFeed',
  user: '玩家上传',
}

const SOURCE_FILTERS: Array<{ key: SourceFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'metapulse', label: 'MetaPulse' },
  { key: 'poch', label: 'poch.ms' },
  { key: 'pokemonchamp', label: 'pokemonchamp.club' },
  { key: 'pokefeed', label: 'PokeFeed' },
  { key: 'user', label: '玩家上传' },
  { key: 'favorites', label: '收藏' },
]

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 搜索词高亮（中英文名搜索时标题与成员名里的匹配部分标红）。 */
function highlight(text: string, query: string): string {
  const safe = escapeHtml(text)
  const q = query.trim()
  if (!q) return safe
  const re = new RegExp(`(${escapeRegExp(q)})`, 'gi')
  return safe.replace(re, '<mark>$1</mark>')
}

function memberDisplayName(m: TeamMember): string {
  return m.form ? `${m.speciesZh}（${m.form}）` : m.speciesZh
}

function pointsText(m: TeamMember): string {
  if (m.pointsUnknown) return '未公布'
  const labels: Array<[keyof TeamMember['points'], string]> = [
    ['hp', '体力'],
    ['atk', '攻击'],
    ['def', '防御'],
    ['spa', '特攻'],
    ['spd', '特防'],
    ['spe', '速度'],
  ]
  return labels
    .filter(([k]) => m.points[k] > 0)
    .map(([k, label]) => `${label}${m.points[k]}`)
    .join(' ')
}

function teamMatches(team: Team, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  // 宝可梦名按子序列匹配（跳字可命中，如「布拨」→ 巴布土拨）；
  // 道具/特性/性格/招式仍按连续包含匹配。
  if (team.members.some((m) => bestNameTier(q, m.speciesZh, m.speciesEn) >= 0)) {
    return true
  }
  const haystacks = [
    team.title,
    ...team.members.flatMap((m) => [
      m.itemZh ?? '',
      m.itemEn ?? '',
      m.abilityZh ?? '',
      m.abilityEn ?? '',
      m.natureZh ?? '',
      m.natureEn ?? '',
      ...(m.movesZh ?? []),
      ...(m.movesEn ?? []),
    ]),
  ]
  return haystacks.some((h) => h.toLowerCase().includes(q))
}

function statsBlock(team: Team): string {
  const parts: Array<{ label: string; value: string; gold?: boolean }> = []
  if (team.winRate != null) parts.push({ label: '胜率', value: `${team.winRate}%`, gold: true })
  if (team.battles != null) parts.push({ label: '对局', value: String(team.battles) })
  if (team.players != null) parts.push({ label: '使用人数', value: String(team.players) })
  if (parts.length === 0) return ''
  return `<div class="team-stats">${parts.map((p) => `<span><span class="stat-v${p.gold ? ' gold' : ''}">${escapeHtml(p.value)}</span><span class="stat-l">${escapeHtml(p.label)}</span></span>`).join('')}</div>`
}

function memberDetailHtml(m: TeamMember, query: string): string {
  const moves = m.movesZh.map((mv, i) => {
    const en = m.movesEn[i]
    const title = en && en !== mv ? ` title="${escapeHtml(en)}"` : ''
    return `<span class="move-chip"${title}>${highlight(mv, query)}</span>`
  })
  const unmappedNote = m.zhUnmapped?.length
    ? `<p class="member-unmapped">部分名称暂无中文译名，已显示英文原文：${m.zhUnmapped.map(escapeHtml).join('、')}</p>`
    : ''
  return `
    <div class="member-detail">
      <div class="member-detail-head">
        ${m.sprite ? `<img class="member-detail-sprite" src="${escapeHtml(m.sprite)}" alt="" loading="lazy">` : ''}
        <strong>${highlight(memberDisplayName(m), query)}</strong>
        ${m.isMega ? '<span class="mega-tag">超级进化</span>' : ''}
        <span class="member-en">${escapeHtml(m.speciesEn)}</span>
      </div>
      <dl class="member-fields">
        <div><dt>道具</dt><dd>${escapeHtml(m.itemZh ?? '—')}${m.itemEn && m.itemEn !== m.itemZh ? ` <span class="member-en">${escapeHtml(m.itemEn)}</span>` : ''}</dd></div>
        <div><dt>特性</dt><dd>${escapeHtml(m.abilityZh ?? '—')}${m.abilityEn && m.abilityEn !== m.abilityZh ? ` <span class="member-en">${escapeHtml(m.abilityEn)}</span>` : ''}</dd></div>
        <div><dt>性格</dt><dd>${escapeHtml(m.natureZh ?? '—')}${m.natureEn && m.natureEn !== m.natureZh ? ` <span class="member-en">${escapeHtml(m.natureEn)}</span>` : ''}</dd></div>
        <div><dt>能力点数</dt><dd>${m.pointsUnknown ? '<span class="points-unknown">未公布</span>' : escapeHtml(pointsText(m))}</dd></div>
      </dl>
      <div class="member-moves">${moves.join('')}</div>
      ${unmappedNote}
    </div>
  `
}

function teamCardHtml(team: Team, query: string, expanded: boolean, favorite: boolean): string {
  const sourceLabel =
    team.source === 'user' ? '玩家上传' : (SOURCE_LABELS[team.source as keyof typeof SOURCE_LABELS] ?? team.source)
  const isTop1 = team.rank === 1
  const rankBlock = team.rank ? `<span class="rank-block${isTop1 ? ' top1' : ''}">#${team.rank}</span>` : ''
  const regulationChip = team.regulation
    ? `<span class="team-chip">${escapeHtml(team.regulation)}</span>`
    : ''
  const formatChip = `<span class="team-chip">${team.format === 'single' ? '单打' : '双打'}</span>`
  const top1Banner = isTop1
    ? `<div class="team-top1">🏆 当前胜率第一 · ${escapeHtml(team.regulation ?? '')} ${team.format === 'single' ? '单打' : '双打'}</div>`
    : ''
  return `
    <article class="card team-card${isTop1 ? ' team-card-top1' : ''}" data-team-id="${escapeHtml(team.id)}">
      ${top1Banner}
      <div class="team-card-head">
        ${rankBlock}
        <div class="team-card-title">
          <h3>${highlight(team.title, query)}</h3>
          <div class="team-meta">
            <span class="source-badge source-${escapeHtml(team.source)}">${escapeHtml(sourceLabel)}</span>
            ${regulationChip}${formatChip}
          </div>
        </div>
        <button type="button" class="fav-btn ${favorite ? 'fav-active' : ''}" data-fav="${escapeHtml(team.id)}" aria-label="收藏">${favorite ? '★' : '☆'}</button>
      </div>
      ${statsBlock(team)}
      <div class="team-members">
        ${team.members
          .map(
            (m) => `<span class="member-chip">${m.sprite ? `<img class="member-sprite" src="${escapeHtml(m.sprite)}" alt="" loading="lazy">` : ''}<span>${highlight(memberDisplayName(m), query)}</span></span>`,
          )
          .join('')}
      </div>
      <div class="team-actions">
        <button type="button" class="team-expand" data-expand="${escapeHtml(team.id)}">${expanded ? '收起详情 ▴' : '看完整配置（道具 · 特性 · 性格 · 能力点 · 招式） ▾'}</button>
        ${team.rentalCode
          ? `<span class="rental-code">租借码 <code>${escapeHtml(team.rentalCode)}</code></span>
             <button type="button" class="secondary team-copy" data-copy="${escapeHtml(team.rentalCode)}">复制</button>`
          : ''}
      </div>
      ${expanded ? `<div class="team-detail">${team.members.map((m) => memberDetailHtml(m, query)).join('')}</div>` : ''}
    </article>
  `
}

export function mountTeams(el: HTMLElement): void {
  el.innerHTML = `
    <section class="card"><h2>队伍配置</h2><p>正在加载高手队伍……</p></section>
  `

  let allTeams: Team[] = []
  let seedOk = true
  let sourceFilter: SourceFilter = 'all'
  let formatFilter: FormatFilter = 'all'
  let pickFilter: PickFilter = 'none'
  let query = ''
  try {
    const prefill = sessionStorage.getItem('dex-team-query')
    if (prefill) {
      query = prefill
      sessionStorage.removeItem('dex-team-query')
    }
  } catch {
    /* ignore */
  }
  let expandedId: string | null = null
  let favorites = new Set(getFavorites())
  /** 分页：先显示 30 支，点“显示更多”每次 +30（与空间一致，避免移动端一次渲染几百张卡片）。 */
  const PAGE_SIZE = 30
  let visibleCount = PAGE_SIZE

  /** 今日推荐缓存（按日期+盐值）与「换一批」盐值（当天内 sessionStorage 记忆）。 */
  const dateKey = dailyDateKey()
  const saltKey = `pca:daily-salt:${dateKey}`
  let dailySalt = 0
  try {
    dailySalt = Number(sessionStorage.getItem(saltKey) ?? 0) || 0
  } catch {
    /* ignore */
  }
  let dailyCache: { key: string; teams: Team[] } | null = null
  const getDailyPicks = (): Team[] => {
    const key = `${dateKey}:${dailySalt}`
    if (dailyCache?.key === key) return dailyCache.teams
    const teams = pickDaily(premiumTeams(allTeams), dateKey, dailySalt)
    dailyCache = { key, teams }
    return teams
  }

  /** 所有筛选共用的谓词（来源/赛制/推荐/收藏/搜索叠加）。 */
  const applyFilters = (t: Team): boolean => {
    if (pickFilter === 'premium' && !isPremium(t)) return false
    if (pickFilter === 'daily' && !getDailyPicks().some((d) => d.id === t.id)) return false
    if (sourceFilter === 'favorites' && !favorites.has(t.id)) return false
    if (sourceFilter !== 'all' && sourceFilter !== 'favorites' && t.source !== sourceFilter) return false
    if (formatFilter !== 'all' && t.format !== formatFilter) return false
    return teamMatches(t, query)
  }

  const computeCounts = (): Map<SourceFilter, number> => {
    const m = new Map<SourceFilter, number>()
    for (const t of allTeams) {
      m.set(t.source as SourceFilter, (m.get(t.source as SourceFilter) ?? 0) + 1)
      if (favorites.has(t.id)) m.set('favorites', (m.get('favorites') ?? 0) + 1)
    }
    return m
  }

  const statusText = (list: Team[]): string => {
    const counts = computeCounts()
    const src = (k: SourceFilter): number => counts.get(k) ?? 0
    return `共 ${list.length} 支队伍 · MetaPulse ${src('metapulse')} · poch.ms ${src('poch')} · pokemonchamp.club ${src('pokemonchamp')} · PokeFeed ${src('pokefeed')} · 玩家上传 ${src('user')}${query ? ` · 搜索“${query}”` : ''}`
  }

  const render = () => {
    const counts = computeCounts()
    const premiumPool = premiumTeams(allTeams)
    const dailyPicks = pickFilter === 'daily' ? getDailyPicks() : []
    const filtered = allTeams.filter(applyFilters)

    const doubleCount = allTeams.filter((t) => t.format === 'double').length
    const singleCount = allTeams.filter((t) => t.format === 'single').length
    el.innerHTML = `
      <section class="card teams-toolbar">
        <div class="teams-segmented" role="group" aria-label="赛制">
          ${(['all', 'double', 'single'] as FormatFilter[])
            .map(
              (f) =>
                `<button type="button" class="filter-chip ${formatFilter === f ? 'active' : ''}" data-format="${f}">${
                  f === 'all' ? `全部对战 ${allTeams.length}` : f === 'double' ? `双打 ${doubleCount}` : `单打 ${singleCount}`
                }</button>`,
            )
            .join('')}
        </div>
        <div class="teams-toolbar-row">
          <input type="search" class="teams-search" placeholder="搜宝可梦 / 道具 / 招式" value="${escapeHtml(query)}" aria-label="搜索队伍" />
          <button type="button" class="teams-refresh" data-refresh>↻ 刷新</button>
        </div>
        <div class="teams-filters">
          <div class="filter-group" role="group" aria-label="来源">
            ${SOURCE_FILTERS.map(
              (s) =>
                `<button type="button" class="filter-chip ${sourceFilter === s.key ? 'active' : ''}" data-source="${s.key}">${s.label}${
                  s.key === 'all'
                    ? `（${allTeams.length}）`
                    : `（${counts.get(s.key) ?? 0}）`
                }</button>`,
            ).join('')}
          </div>
          <div class="filter-group" role="group" aria-label="推荐">
            <button type="button" class="filter-chip ${pickFilter === 'daily' ? 'active' : ''}" data-pick="daily">今日推荐（${Math.min(20, premiumPool.length)}）</button>
            <button type="button" class="filter-chip ${pickFilter === 'premium' ? 'active' : ''}" data-pick="premium">精品（${premiumPool.length}）</button>
          </div>
        </div>
        ${pickFilter === 'daily' ? `<div class="teams-daily-bar"><span>${dailyDateLabel(dateKey)} · 今日推荐 ${dailyPicks.length} 支</span><button type="button" class="teams-reshuffle" data-reshuffle>换一批</button></div>` : ''}
        <button type="button" class="teams-upload"><span class="teams-upload-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4"/><path d="M12 4L7 9"/><path d="M12 4l5 5"/><path d="M4 20h16"/></svg></span>上传我的队伍</button>
        ${!seedOk ? '<p class="teams-warn">种子数据加载失败，仅显示玩家上传的队伍。请检查网络后刷新重试。</p>' : ''}
        <p class="teams-status">${statusText(filtered)}</p>
      </section>
      <div class="teams-list">
        ${filtered.length === 0
          ? '<section class="card"><p>暂无符合条件的队伍。换个关键词或来源试试。</p></section>'
          : filtered
              .slice(0, visibleCount)
              .map((t) => teamCardHtml(t, query, expandedId === t.id, favorites.has(t.id)))
              .join('')}
        ${filtered.length > visibleCount ? `<button type="button" class="teams-more" data-show-more>显示更多（还剩 ${filtered.length - visibleCount} 支）</button>` : ''}
      </div>
    `

    const searchInput = el.querySelector('.teams-search') as HTMLInputElement
    searchInput.addEventListener('input', () => {
      query = searchInput.value
      visibleCount = PAGE_SIZE
      renderListOnly()
    })

    el.querySelector('.teams-upload')?.addEventListener('click', () => {
      mountUpload(el, {
        onDone: () => mountTeams(el),
        onCancel: () => mountTeams(el),
      })
    })

    el.querySelector('[data-refresh]')?.addEventListener('click', () => {
      void loadTeams(true)
    })

    el.querySelectorAll('[data-format]').forEach((btn) => {
      btn.addEventListener('click', () => {
        formatFilter = (btn as HTMLElement).dataset.format as FormatFilter
        visibleCount = PAGE_SIZE
        render()
      })
    })
    el.querySelectorAll('[data-source]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sourceFilter = (btn as HTMLElement).dataset.source as SourceFilter
        visibleCount = PAGE_SIZE
        render()
      })
    })
    el.querySelectorAll('[data-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = (btn as HTMLElement).dataset.pick as PickFilter
        pickFilter = pickFilter === next ? 'none' : next
        visibleCount = PAGE_SIZE
        render()
      })
    })
    el.querySelector('[data-reshuffle]')?.addEventListener('click', () => {
      dailySalt++
      try {
        sessionStorage.setItem(saltKey, String(dailySalt))
      } catch {
        /* ignore */
      }
      dailyCache = null
      visibleCount = PAGE_SIZE
      render()
    })

    bindListEvents()
  }

  /** 只重绘列表（搜索输入时保持输入框焦点）。 */
  const renderListOnly = () => {
    const list = el.querySelector('.teams-list')
    if (!list) return
    const filtered = allTeams.filter(applyFilters)
    const count = el.querySelector('.teams-status')
    if (count) {
      count.textContent = statusText(filtered)
    }
    list.innerHTML =
      filtered.length === 0
        ? '<section class="card"><p>暂无符合条件的队伍。换个关键词或来源试试。</p></section>'
        : filtered
            .slice(0, visibleCount)
            .map((t) => teamCardHtml(t, query, expandedId === t.id, favorites.has(t.id)))
            .join('') +
          (filtered.length > visibleCount
            ? `<button type="button" class="teams-more" data-show-more>显示更多（还剩 ${filtered.length - visibleCount} 支）</button>`
            : '')
    bindListEvents()
  }

  const bindListEvents = () => {
    el.querySelector('[data-show-more]')?.addEventListener('click', () => {
      visibleCount += PAGE_SIZE
      renderListOnly()
    })
    el.querySelectorAll('[data-expand]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = (btn as HTMLElement).dataset.expand as string
        expandedId = expandedId === id ? null : id
        renderListOnly()
      })
    })
    el.querySelectorAll('[data-fav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = (btn as HTMLElement).dataset.fav as string
        favorites = new Set(toggleFavorite(id))
        render()
      })
    })
    el.querySelectorAll('[data-copy]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const code = (btn as HTMLElement).dataset.copy as string
        const done = () => {
          const b = btn as HTMLButtonElement
          b.textContent = '已复制'
          window.setTimeout(() => {
            b.textContent = '复制'
          }, 1500)
        }
        try {
          await navigator.clipboard.writeText(code)
          done()
        } catch {
          const ta = document.createElement('textarea')
          ta.value = code
          document.body.appendChild(ta)
          ta.select()
          try {
            document.execCommand('copy')
            done()
          } catch {
            // 复制失败时保持原样，用户可手动长按复制
          }
          document.body.removeChild(ta)
        }
      })
    })
  }

  const loadTeams = async (isRefresh = false): Promise<void> => {
    try {
      const { teams, status } = await fetchTeams()
      allTeams = teams
      seedOk = status.source !== 'unavailable'
      render()
    } catch {
      if (!isRefresh) {
        el.innerHTML = `
        <section class="card">
          <h2>队伍配置</h2>
          <p>队伍数据加载失败，请检查网络后刷新重试。</p>
        </section>
      `
      }
    }
  }

  void loadTeams()
}
