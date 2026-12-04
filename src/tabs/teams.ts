/**
 * 队伍配置页签：种子队伍（MetaPulse / poch.ms / pokemonchamp.club）+
 * 玩家上传（云端 + 本机），来源筛选、双打/单打切换、中英文名搜索、
 * 收藏、展开看完整六只配置、胜率/对局数/使用人数、租借码复制。
 */

import './teams.css'
import { fetchTeams } from '../lib/api'
import { bestNameTier } from '../lib/search'
import { getFavorites, toggleFavorite } from '../lib/store'
import { mountUpload } from './upload'
import type { Team, TeamMember } from '../lib/types'

type SourceFilter = 'all' | 'metapulse' | 'poch' | 'pokemonchamp' | 'user' | 'favorites'
type FormatFilter = 'all' | 'double' | 'single'

const SOURCE_LABELS: Record<Exclude<SourceFilter, 'all' | 'favorites'>, string> = {
  metapulse: 'MetaPulse',
  poch: 'poch.ms',
  pokemonchamp: 'pokemonchamp.club',
  user: '玩家上传',
}

const SOURCE_FILTERS: Array<{ key: SourceFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'metapulse', label: 'MetaPulse' },
  { key: 'poch', label: 'poch.ms' },
  { key: 'pokemonchamp', label: 'pokemonchamp.club' },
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
  const parts: string[] = []
  if (team.winRate != null) parts.push(`胜率 ${team.winRate}%`)
  if (team.battles != null) parts.push(`对局 ${team.battles}`)
  if (team.players != null) parts.push(`使用人数 ${team.players}`)
  if (parts.length === 0) return ''
  return `<div class="team-stats">${parts.map((p) => `<span>${escapeHtml(p)}</span>`).join('')}</div>`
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
  const rankBadge = team.rank ? `<span class="rank-badge">#${team.rank}</span>` : ''
  const regulationChip = team.regulation
    ? `<span class="team-chip">${escapeHtml(team.regulation)}</span>`
    : ''
  const formatChip = `<span class="team-chip">${team.format === 'single' ? '单打' : '双打'}</span>`
  return `
    <article class="card team-card" data-team-id="${escapeHtml(team.id)}">
      <div class="team-card-head">
        <h3>${highlight(team.title, query)}</h3>
        <button type="button" class="fav-btn ${favorite ? 'fav-active' : ''}" data-fav="${escapeHtml(team.id)}" aria-label="收藏">${favorite ? '★' : '☆'}</button>
      </div>
      <div class="team-meta">
        <span class="source-badge source-${escapeHtml(team.source)}">${escapeHtml(sourceLabel)}</span>
        ${rankBadge}${regulationChip}${formatChip}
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
        <button type="button" class="secondary team-expand" data-expand="${escapeHtml(team.id)}">${expanded ? '收起详情' : '展开完整配置'}</button>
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
  let query = ''
  let expandedId: string | null = null
  let favorites = new Set(getFavorites())
  /** 分页：先显示 30 支，点“显示更多”每次 +30（与空间一致，避免移动端一次渲染几百张卡片）。 */
  const PAGE_SIZE = 30
  let visibleCount = PAGE_SIZE

  const render = () => {
    const counts = new Map<SourceFilter, number>()
    for (const t of allTeams) {
      counts.set(t.source as SourceFilter, (counts.get(t.source as SourceFilter) ?? 0) + 1)
      if (favorites.has(t.id)) counts.set('favorites', (counts.get('favorites') ?? 0) + 1)
    }
    const filtered = allTeams.filter((t) => {
      if (sourceFilter === 'favorites' && !favorites.has(t.id)) return false
      if (sourceFilter !== 'all' && sourceFilter !== 'favorites' && t.source !== sourceFilter) return false
      if (formatFilter !== 'all' && t.format !== formatFilter) return false
      return teamMatches(t, query)
    })

    el.innerHTML = `
      <section class="card teams-toolbar">
        <div class="teams-toolbar-row">
          <input type="search" class="teams-search" placeholder="搜索宝可梦 / 道具 / 特性 / 招式（中英文）" value="${escapeHtml(query)}" aria-label="搜索队伍" />
          <button type="button" class="teams-upload">上传队伍</button>
        </div>
        <div class="teams-filters">
          <div class="filter-group" role="group" aria-label="赛制">
            ${(['all', 'double', 'single'] as FormatFilter[])
              .map(
                (f) =>
                  `<button type="button" class="filter-chip ${formatFilter === f ? 'active' : ''}" data-format="${f}">${
                    f === 'all' ? '全部对战' : f === 'double' ? '双打' : '单打'
                  }</button>`,
              )
              .join('')}
          </div>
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
        </div>
        ${!seedOk ? '<p class="teams-warn">种子数据加载失败，仅显示玩家上传的队伍。请检查网络后刷新重试。</p>' : ''}
        <p class="teams-count">共 ${filtered.length} 支队伍${filtered.length > visibleCount ? ` · 已显示 ${visibleCount} 支` : ''}${query ? `（搜索“${escapeHtml(query)}”）` : ''}</p>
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

    bindListEvents()
  }

  /** 只重绘列表（搜索输入时保持输入框焦点）。 */
  const renderListOnly = () => {
    const list = el.querySelector('.teams-list')
    if (!list) return
    const filtered = allTeams.filter((t) => {
      if (sourceFilter === 'favorites' && !favorites.has(t.id)) return false
      if (sourceFilter !== 'all' && sourceFilter !== 'favorites' && t.source !== sourceFilter) return false
      if (formatFilter !== 'all' && t.format !== formatFilter) return false
      return teamMatches(t, query)
    })
    const count = el.querySelector('.teams-count')
    if (count) {
      count.textContent = `共 ${filtered.length} 支队伍${filtered.length > visibleCount ? ` · 已显示 ${Math.min(visibleCount, filtered.length)} 支` : ''}${query ? `（搜索“${query}”）` : ''}`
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

  fetchTeams()
    .then(({ teams, status }) => {
      allTeams = teams
      seedOk = status.source !== 'unavailable'
      render()
    })
    .catch(() => {
      el.innerHTML = `
        <section class="card">
          <h2>队伍配置</h2>
          <p>队伍数据加载失败，请检查网络后刷新重试。</p>
        </section>
      `
    })
}
