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
import { bindComposingSearch } from '../lib/composition'
import { displayTitle } from '../lib/title'
import { getFavorites, toggleFavorite } from '../lib/store'
import { getCopyCounts, logRentalCodeCopy } from '../lib/cloudbase'
import { consumeTeamsQuery, consumeTeamsReturn, requestDexJump } from '../lib/nav-handoff'
import { resolveDexTarget } from '../lib/names'
import { megaShortLabel } from '../lib/pokeapi'
import { navigateTo } from '../lib/router'
import { mountUpload } from './upload'
import { fillPendingTeamSprites, HD_BALL_URL, teamSpriteImgHtml } from '../lib/team-sprites'
import type { Team, TeamMember } from '../lib/types'

/**
 * 一只成员的立绘 img：有种子立绘直接用（带回落链）；没有的先放高清球占位、
 * 打上待补标记，由 fillPendingTeamSprites 按需查图鉴补上（玩家上传队伍
 * 的旧数据、种子立绘表里没有的形态会走到这里）。
 */
function memberSpriteHtml(m: TeamMember, cls: string): string {
  if (m.sprite) {
    return teamSpriteImgHtml({
      src: m.sprite,
      cls,
      speciesEn: m.speciesEn,
      form: m.form,
      isMega: m.isMega,
    })
  }
  return teamSpriteImgHtml({
    src: HD_BALL_URL,
    cls,
    speciesEn: m.speciesEn,
    form: m.form,
    isMega: m.isMega,
    pending: true,
  })
}

type SourceFilter = 'all' | 'metapulse' | 'poch' | 'pokemonchamp' | 'pokefeed' | 'user' | 'favorites'
type FormatFilter = 'all' | 'double' | 'single'
/** 推荐筛选（与来源/赛制/收藏/搜索叠加）：none=不筛选，daily=今日推荐，premium=精品。 */
type PickFilter = 'none' | 'daily' | 'premium'
/** 队伍排序：default=保持 fetchTeams 原顺序（赛制新在前 + 来源 rank，与空间一致）。 */
type SortKey = 'default' | 'winRate' | 'battles' | 'players'

const SORT_KEY = 'pca:teamsSort'

const SORT_OPTIONS: Array<{ key: SortKey; label: string }> = [
  { key: 'default', label: '默认' },
  { key: 'winRate', label: '胜率' },
  { key: 'battles', label: '对局' },
  { key: 'players', label: '玩家在用' },
]

function readSortKey(): SortKey {
  try {
    const v = localStorage.getItem(SORT_KEY)
    if (v === 'default' || v === 'winRate' || v === 'battles' || v === 'players') return v
  } catch {
    /* ignore */
  }
  return 'default'
}

/** 排序：默认保持原顺序；胜率/对局/玩家在用按对应数值降序，
 * 缺值的排后面、保持原有相对顺序（Array.sort 是稳定的）。
 * 胜率并列时按对局数降序。 */
function sortTeams(teams: Team[], sort: SortKey): Team[] {
  if (sort === 'default') return teams
  return teams.slice().sort((a, b) => {
    const av = a[sort]
    const bv = b[sort]
    if (av == null && bv == null) return 0
    if (av == null) return 1
    if (bv == null) return -1
    if (bv !== av) return bv - av
    if (sort === 'winRate') {
      const ab = a.battles ?? -1
      const bb = b.battles ?? -1
      return bb - ab
    }
    return 0
  })
}

const SOURCE_LABELS: Record<Exclude<SourceFilter, 'all' | 'favorites'>, string> = {
  metapulse: 'MetaPulse',
  poch: 'poch.ms',
  pokemonchamp: 'pokemonchamp.club',
  pokefeed: 'PokeFeed',
  user: '玩家上传',
}

/** 来源筛选标签（与空间一致：友好名，不带计数）。 */
const SOURCE_FILTERS: Array<{ key: SourceFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'metapulse', label: '胜率榜' },
  { key: 'poch', label: '天梯·赛事' },
  { key: 'pokemonchamp', label: '高分租借' },
  { key: 'pokefeed', label: 'PokeFeed' },
  { key: 'user', label: '玩家上传' },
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
  return m.form ? `${m.speciesZh}（${megaShortLabel(m.form)}）` : m.speciesZh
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
    displayTitle(team.title, team.members),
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
  if (team.players != null) parts.push({ label: '玩家在用', value: String(team.players) })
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
        <button type="button" class="member-detail-jump" data-jump-species="${escapeHtml(m.speciesEn)}" data-jump-form="${escapeHtml(m.form ?? '')}" aria-label="查看${escapeHtml(memberDisplayName(m))}的图鉴">
          ${memberSpriteHtml(m, 'member-detail-sprite')}
          <strong>${highlight(memberDisplayName(m), query)}</strong>
        </button>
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

function teamCardHtml(
  team: Team,
  query: string,
  expanded: boolean,
  favorite: boolean,
  opts?: { displayRank?: number; top1?: boolean },
): string {
  const sourceLabel = SOURCE_LABELS[team.source as keyof typeof SOURCE_LABELS] ?? team.source
  // 显示名次：胜率榜上是当前排序下的位置（见 prepareList）；其他来源用种子 rank。
  const rankNum = opts?.displayRank ?? team.rank
  const isTop1 = rankNum === 1
  const rankBlock = rankNum ? `<span class="rank-block${isTop1 ? ' top1' : ''}">#${rankNum}</span>` : ''
  const regulationChip = team.regulation
    ? `<span class="team-chip">${escapeHtml(team.regulation)}</span>`
    : ''
  const formatChip = `<span class="team-chip">${team.format === 'single' ? '单打' : '双打'}</span>`
  // “当前胜率第一”徽标只贴给按胜率排出的真正胜率冠军（见 winRateChampionId），
  // 不再认种子 rank——MetaPulse 的 rank 是站内顺序，40% 胜率的队伍也会是 rank 1。
  const top1Banner = opts?.top1
    ? `<div class="team-top1">🏆 当前胜率第一 · ${escapeHtml(team.regulation ?? '')} ${team.format === 'single' ? '单打' : '双打'}</div>`
    : ''
  return `
    <article class="card team-card${opts?.top1 ? ' team-card-top1' : ''}" data-team-id="${escapeHtml(team.id)}">
      ${top1Banner}
      <div class="team-card-head">
        ${rankBlock}
        <div class="team-card-title">
          <h3>${highlight(displayTitle(team.title, team.members), query)}</h3>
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
            (m) => `<button type="button" class="member-chip" data-jump-species="${escapeHtml(m.speciesEn)}" data-jump-form="${escapeHtml(m.form ?? '')}" aria-label="查看${escapeHtml(memberDisplayName(m))}的图鉴">${memberSpriteHtml(m, 'member-sprite')}<span class="member-name">${highlight(m.speciesZh, query)}</span></button>`,
          )
          .join('')}
      </div>
      <div class="team-actions">
        <button type="button" class="team-expand" data-expand="${escapeHtml(team.id)}">${expanded ? '收起详情 ▴' : '看完整配置（道具 · 特性 · 性格 · 能力点 · 招式） ▾'}</button>
        ${team.rentalCode
          ? `<span class="rental-code">租借码 <code>${escapeHtml(team.rentalCode)}</code></span>
             <button type="button" class="secondary team-copy" data-copy="${escapeHtml(team.rentalCode)}" data-team="${escapeHtml(team.id)}">复制</button>
             <span class="copy-count" data-copy-count="${escapeHtml(team.id)}"></span>`
          : ''}
      </div>
      ${expanded ? `<div class="team-detail">${team.members.map((m) => memberDetailHtml(m, query)).join('')}<button type="button" class="secondary team-detail-close" data-expand="${escapeHtml(team.id)}">关闭</button></div>` : ''}
    </article>
  `
}

/** 队伍页挂载代次（见 mountTeams 里的说明：el.isConnected 不能当守卫）。 */
let teamsMountSeq = 0

export function mountTeams(el: HTMLElement): void {
  /**
   * 挂载代次（与使用率页同一根因）：闭包状态是各次挂载私有的，loadTeams
   * 是异步的——fetchTeams 回来时若已切走，不能调本挂载的 render()，
   * render() 往 el（#view 本体）里重写整页，会把当前页整页盖掉。
   * el.isConnected 不能当守卫：el 就是 #view，永远连在文档上。
   */
  const myMount = ++teamsMountSeq
  const isCurrentMount = () => myMount === teamsMountSeq && window.location.hash === '#/teams'

  el.innerHTML = `
    <section class="card"><h2>队伍配置</h2><p>正在加载高手队伍……</p></section>
  `

  let allTeams: Team[] = []
  let seedOk = true
  let sourceFilter: SourceFilter = 'all'
  let formatFilter: FormatFilter = 'all'
  let pickFilter: PickFilter = 'none'
  let sortKey: SortKey = readSortKey()
  let query = ''
  /** 搜索防抖定时器（v1.2.2：之前每敲一下 / 每个拼音组字更新都立即
   * renderListOnly() 重建 30 张卡 × 180 张图，图片下载反复从头开始，
   * 慢网下图一直出不来；200ms 防抖后打字只在停手时重建一次）。 */
  let searchTimer: number | undefined
  // 从图鉴详情页“看带它的队伍”跳过来时带搜索词（内存一次性传递，刷新即失效）。
  const prefill = consumeTeamsQuery()
  if (prefill) query = prefill
  let expandedId: string | null = null
  let favorites = new Set(getFavorites())
  /** 分页：先显示 30 支，点“显示更多”每次 +30（与空间一致，避免移动端一次渲染几百张卡片）。 */
  const PAGE_SIZE = 30
  let visibleCount = PAGE_SIZE
  /** 租借码复制次数缓存（teamKey → team_copy_events 行数）：已查过的复用，
   * 列表每次渲染后只补查当前页还没查过的有租借码队伍。 */
  let copyCounts = new Map<string, number>()

  /** 列表渲染后批量补读当前页的复制次数并填进卡片：
   * 读不到（集合不存在、网络不通）就静默不显示，不报错。 */
  const refreshCopyCounts = (): void => {
    const spans = [...el.querySelectorAll<HTMLElement>('[data-copy-count]')]
    for (const s of spans) {
      const n = copyCounts.get(s.dataset.copyCount as string)
      if (n != null) s.textContent = `已被复制 ${n} 次`
    }
    const missing = spans
      .map((s) => s.dataset.copyCount as string)
      .filter((id) => !copyCounts.has(id))
    if (missing.length === 0) return
    void getCopyCounts(missing).then((counts) => {
      for (const k of missing) copyCounts.set(k, counts.get(k) ?? 0)
      for (const s of el.querySelectorAll<HTMLElement>('[data-copy-count]')) {
        const n = copyCounts.get(s.dataset.copyCount as string)
        if (n != null) s.textContent = `已被复制 ${n} 次`
      }
    })
  }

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

  /** 所有筛选共用的谓词（来源/赛制/推荐/收藏/搜索叠加）。
   * 分三层（与空间的计数口径一致）：
   *   base：来源 + 搜索 + 收藏——精品计数在这层算；
   *   pick：精品 / 今日推荐——赛制计数在这层算；
   *   format：赛制。 */
  const matchesBase = (t: Team): boolean => {
    if (sourceFilter === 'favorites' && !favorites.has(t.id)) return false
    if (sourceFilter !== 'all' && sourceFilter !== 'favorites' && t.source !== sourceFilter) return false
    return teamMatches(t, query)
  }

  const matchesPick = (t: Team): boolean => {
    if (pickFilter === 'premium' && !isPremium(t)) return false
    if (pickFilter === 'daily' && !getDailyPicks().some((d) => d.id === t.id)) return false
    return true
  }

  const applyFilters = (t: Team): boolean =>
    matchesBase(t) && matchesPick(t) && (formatFilter === 'all' || t.format === formatFilter)

  const computeCounts = (): Map<SourceFilter, number> => {
    const m = new Map<SourceFilter, number>()
    for (const t of allTeams) {
      m.set(t.source as SourceFilter, (m.get(t.source as SourceFilter) ?? 0) + 1)
      if (favorites.has(t.id)) m.set('favorites', (m.get('favorites') ?? 0) + 1)
    }
    return m
  }

  /** 底部统计行（与空间一致）：各来源「● 友好名：N 队」+ 更新于最新队伍时间。
   * 计数是全量（不受当前筛选影响）；种子加载失败时种子来源标红「拉取失败」。 */
  const STATUS_SOURCE_LABELS: Array<{ key: SourceFilter; label: string }> = [
    { key: 'metapulse', label: '胜率榜 · MetaPulse' },
    { key: 'poch', label: '天梯·赛事 · poch.ms' },
    { key: 'pokemonchamp', label: '高分租借 · 口袋训练家图鉴' },
    { key: 'pokefeed', label: '玩家分享 · PokeFeed' },
    { key: 'user', label: '玩家上传' },
  ]

  /** 来源明细更新时间（与状态行同一时间；收起态的开关上也显示它）。 */
  const updatedText = (): string => {
    const times = allTeams
      .map((t) => new Date(t.updatedAt).getTime())
      .filter((n) => Number.isFinite(n) && n > 0)
    return times.length > 0
      ? new Date(Math.max(...times)).toLocaleString('zh-CN', { hour12: false })
      : ''
  }

  const statusHtml = (): string => {
    const counts = computeCounts()
    const src = (k: SourceFilter): number => counts.get(k) ?? 0
    const items = STATUS_SOURCE_LABELS.map(({ key, label }) => {
      const failed = !seedOk && key !== 'user'
      const dot = failed ? '<span style="color:var(--brand)">●</span>' : '<span style="color:var(--success)">●</span>'
      const text = failed ? '拉取失败' : `${src(key)} 队`
      return `<span class="teams-status-item">${dot} ${escapeHtml(label)}：${text}</span>`
    })
    const updated = updatedText()
    return `${items.join('')}${updated ? `<span class="teams-status-item">更新于 ${updated}</span>` : ''}`
  }

  /** 来源明细默认收起（v1.1.4：状态行 5 行占高，收起后工具栏省约 90px，
   * 首屏多露队伍卡片；开关上仍显示更新时间，展开状态会记住）。 */
  const STATUS_OPEN_KEY = 'pca:teamsStatusOpen'
  let statusOpen = false
  try {
    statusOpen = localStorage.getItem(STATUS_OPEN_KEY) === '1'
  } catch {
    /* ignore */
  }

  /** 胜率榜的默认排序：MetaPulse 榜按胜率降序（胜率并列按对局数降序，
   * 沿用 sortTeams 的 winRate 逻辑）；用户显式选了其他排序时按用户选择。
   * 其他来源的“默认”仍保持 fetchTeams 原顺序。 */
  const effectiveSortKey = (): SortKey =>
    sourceFilter === 'metapulse' && sortKey === 'default' ? 'winRate' : sortKey

  /** 当前筛选列表的胜率冠军（胜率最高，胜率并列对局数最多）：
   * 只在按胜率排序时用于贴“当前胜率第一”徽标；按对局/玩家在用
   * 排序时不贴（排第一的未必是胜率最高的）。 */
  const winRateChampionId = (list: Team[], effSort: SortKey): string | null => {
    if (effSort !== 'winRate') return null
    let best: Team | null = null
    for (const t of list) {
      if (t.winRate == null) continue
      if (
        !best ||
        t.winRate > (best.winRate ?? -1) ||
        (t.winRate === best.winRate && (t.battles ?? -1) > (best.battles ?? -1))
      ) {
        best = t
      }
    }
    return best?.id ?? null
  }

  /** 当前筛选 + 排序后的列表、生效排序、胜率冠军 id（供 render 与
   * renderListOnly 共用）。胜率榜上显示的名次 = 当前排序下的位置
   * （1-based），而不是种子里的 MetaPulse 原名次（那是站内顺序，
   * 40% 胜率的队伍会顶着 #1——正是用户报的 bug）。 */
  const prepareList = (): { filtered: Team[]; effSort: SortKey; champId: string | null } => {
    const effSort = effectiveSortKey()
    const filtered = sortTeams(allTeams.filter(applyFilters), effSort)
    return { filtered, effSort, champId: winRateChampionId(filtered, effSort) }
  }

  const render = () => {
    const counts = computeCounts()
    const updated = updatedText()
    const base = allTeams.filter(matchesBase)
    const premiumCount = base.filter(isPremium).length
    const baseFiltered = base.filter(matchesPick)
    const doubleCount = baseFiltered.filter((t) => t.format === 'double').length
    const singleCount = baseFiltered.filter((t) => t.format === 'single').length
    const { filtered, effSort, champId } = prepareList()
    el.innerHTML = `
      <section class="card teams-toolbar">
        <div class="teams-segmented" role="group" aria-label="赛制">
          ${(['all', 'double', 'single'] as FormatFilter[])
            .map(
              (f) =>
                `<button type="button" class="filter-chip ${formatFilter === f ? 'active' : ''}" data-format="${f}">${
                  f === 'all' ? '全部对战' : f === 'double' ? '双打' : '单打'
                }<span class="teams-count">${f === 'all' ? baseFiltered.length : f === 'double' ? doubleCount : singleCount}</span></button>`,
            )
            .join('')}
        </div>
        <div class="teams-toolbar-row">
          <input type="search" class="teams-search" placeholder="搜宝可梦 / 道具 / 招式" value="${escapeHtml(query)}" aria-label="搜索队伍" />
          <button type="button" class="teams-refresh" data-refresh>↻ 刷新</button>
        </div>
        <div class="teams-filters">
          <div class="filter-group" role="group" aria-label="数据来源筛选">
            ${SOURCE_FILTERS.map(
              (s) =>
                `<button type="button" class="filter-chip ${sourceFilter === s.key ? 'active' : ''}" data-source="${s.key}">${s.label}</button>`,
            ).join('')}
            <button type="button" class="filter-chip fav ${sourceFilter === 'favorites' ? 'active' : ''}" data-source="favorites" aria-label="只看收藏的队伍">★ 收藏<span class="teams-count">${counts.get('favorites') ?? 0}</span></button>
            <button type="button" class="filter-chip ${pickFilter === 'premium' ? 'active' : ''}" data-pick="premium" aria-label="只看精品队伍">精品<span class="teams-count">${premiumCount}</span></button>
            <button type="button" class="filter-chip ${pickFilter === 'daily' ? 'active' : ''}" data-pick="daily" aria-label="只看今日推荐队伍，${dailyDateLabel(dateKey)}">今日推荐</button>
            <span class="teams-daily-date">${dailyDateLabel(dateKey)}</span>
            ${pickFilter === 'daily' ? '<button type="button" class="teams-reshuffle" data-reshuffle aria-label="换一批今日推荐队伍">↻ 换一批</button>' : ''}
          </div>
          <div class="filter-group" role="group" aria-label="排序">
            ${SORT_OPTIONS.map(
              (s) =>
                `<button type="button" class="filter-chip ${effSort === s.key ? 'active' : ''}" data-sort="${s.key}">${s.label}</button>`,
            ).join('')}
          </div>
        </div>
        <button type="button" class="teams-upload"><span class="teams-upload-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4"/><path d="M12 4L7 9"/><path d="M12 4l5 5"/><path d="M4 20h16"/></svg></span><span class="teams-upload-text"><span class="teams-upload-title">上传我的队伍</span><span class="teams-upload-sub">逐只填写或粘贴配置，公开发布</span></span><svg class="teams-upload-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
        ${!seedOk ? '<p class="teams-warn">种子数据加载失败，仅显示玩家上传的队伍。请检查网络后刷新重试。</p>' : ''}
        <div class="teams-status-wrap">
          <button type="button" class="teams-status-toggle" data-status-toggle aria-expanded="${statusOpen ? 'true' : 'false'}">来源明细${updated ? ` · 更新于 ${updated}` : ''} ${statusOpen ? '▴' : '▾'}</button>
          <p class="teams-status" ${statusOpen ? '' : 'hidden'}>${statusHtml()}</p>
        </div>
      </section>
      <div class="teams-list">
        ${filtered.length === 0
          ? '<section class="card"><p>暂无符合条件的队伍。换个关键词或来源试试。</p></section>'
          : filtered
              .slice(0, visibleCount)
              .map((t, i) =>
                teamCardHtml(t, query, expandedId === t.id, favorites.has(t.id), {
                  displayRank: sourceFilter === 'metapulse' ? i + 1 : undefined,
                  top1: champId === t.id,
                }),
              )
              .join('')}
        ${filtered.length > visibleCount ? `<button type="button" class="teams-more" data-show-more>显示更多（还剩 ${filtered.length - visibleCount} 支）</button>` : ''}
      </div>
    `

    const searchInput = el.querySelector('.teams-search') as HTMLInputElement
    bindComposingSearch(searchInput, (q) => {
      window.clearTimeout(searchTimer)
      searchTimer = window.setTimeout(() => {
        query = q
        visibleCount = PAGE_SIZE
        renderListOnly()
      }, 200)
    })

    // 来源明细收起/展开（不整页重绘，只翻开关与状态行；选择会记住）。
    el.querySelector('[data-status-toggle]')?.addEventListener('click', () => {
      statusOpen = !statusOpen
      try {
        localStorage.setItem(STATUS_OPEN_KEY, statusOpen ? '1' : '0')
      } catch {
        /* ignore */
      }
      const btn = el.querySelector('[data-status-toggle]') as HTMLButtonElement | null
      const p = el.querySelector('.teams-status') as HTMLElement | null
      if (btn) {
        btn.setAttribute('aria-expanded', statusOpen ? 'true' : 'false')
        btn.textContent = `来源明细${updated ? ` · 更新于 ${updated}` : ''} ${statusOpen ? '▴' : '▾'}`
      }
      if (p) p.hidden = !statusOpen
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
    el.querySelectorAll('[data-sort]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sortKey = (btn as HTMLElement).dataset.sort as SortKey
        try {
          localStorage.setItem(SORT_KEY, sortKey)
        } catch {
          /* ignore */
        }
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

  /** 只重绘列表（搜索输入时保持输入框焦点）。状态行是全量统计，与筛选无关，不用重绘。 */
  const renderListOnly = () => {
    const list = el.querySelector('.teams-list')
    if (!list) return
    const { filtered, champId } = prepareList()
    list.innerHTML =
      filtered.length === 0
        ? '<section class="card"><p>暂无符合条件的队伍。换个关键词或来源试试。</p></section>'
        : filtered
            .slice(0, visibleCount)
            .map((t, i) =>
              teamCardHtml(t, query, expandedId === t.id, favorites.has(t.id), {
                displayRank: sourceFilter === 'metapulse' ? i + 1 : undefined,
                top1: champId === t.id,
              }),
            )
            .join('') +
          (filtered.length > visibleCount
            ? `<button type="button" class="teams-more" data-show-more>显示更多（还剩 ${filtered.length - visibleCount} 支）</button>`
            : '')
    bindListEvents()
    // 无种子立绘的成员（如玩家上传的旧队伍、立绘表里没有的形态）按需补图。
    void fillPendingTeamSprites(el)
  }

  const bindListEvents = () => {
    el.querySelector('[data-show-more]')?.addEventListener('click', () => {
      visibleCount += PAGE_SIZE
      renderListOnly()
    })
    // 点队员头像 / 名字跳图鉴详情页（卡片队员行与展开后的队员详情块都一样）。
    // 招式 chips 不绑跳转，保持现状。
    el.querySelectorAll('[data-jump-species]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const b = btn as HTMLElement
        const target = await resolveDexTarget(
          b.dataset.jumpSpecies ?? '',
          b.dataset.jumpForm || undefined,
        )
        if (!target) return
        const card = b.closest('[data-team-id]') as HTMLElement | null
        const teamId = card?.dataset.teamId ?? ''
        requestDexJump({
          speciesSlug: target.speciesSlug,
          formKey: target.formKey,
          from: 'teams',
          returnTo: { teamId, expanded: expandedId === teamId, scrollY: window.scrollY },
        })
        navigateTo('#/dex')
      })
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
        const teamId = (btn as HTMLElement).dataset.team as string
        const done = () => {
          const b = btn as HTMLButtonElement
          b.textContent = '已复制'
          window.setTimeout(() => {
            b.textContent = '复制'
          }, 1500)
          // 组队码复制统计：fire-and-forget，不影响复制本身与提示
          logRentalCodeCopy(teamId, code)
          // 次数已读到过就立即 +1；没读到过不瞎猜（下次渲染时再读）。
          const prev = copyCounts.get(teamId)
          if (prev != null) {
            copyCounts.set(teamId, prev + 1)
            const span = el.querySelector<HTMLElement>(
              `[data-copy-count="${CSS.escape(teamId)}"]`,
            )
            if (span) span.textContent = `已被复制 ${prev + 1} 次`
          }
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
    // 列表每次渲染后补读当前页的复制次数（有缓存的不再请求）。
    refreshCopyCounts()
  }

  const loadTeams = async (isRefresh = false): Promise<void> => {
    try {
      const { teams, status } = await fetchTeams()
      // 已切走（比如点了跳图鉴）：别碰页面，旧挂载的状态也不写。
      if (!isCurrentMount()) return
      allTeams = teams
      seedOk = status.source !== 'unavailable'
      // 从图鉴详情页返回：先消费回跳信息、把分页展开到目标队伍，
      // 再一次渲染（之前是 render 后再 renderListOnly，同一批卡片建两遍，
      // 返回时主线程多堵一次）。展开状态也恢复，不要回到列表顶部。
      const ret = consumeTeamsReturn()
      let retIdx = -1
      if (ret) {
        const { filtered } = prepareList()
        retIdx = filtered.findIndex((t) => t.id === ret.teamId)
        if (retIdx >= 0) {
          visibleCount = Math.max(visibleCount, Math.ceil((retIdx + 1) / PAGE_SIZE) * PAGE_SIZE)
          if (ret.expanded) expandedId = ret.teamId
        }
      }
      render()
      // render 只建页面骨架，列表无图成员的补图原来由 renderListOnly 做，
      // 这里同样补一次（不重复建卡片）。
      void fillPendingTeamSprites(el)
      if (ret && retIdx >= 0) {
        // 精确恢复跳走时的 scrollY（不是居中到卡片）。屏外卡片的
        // content-visibility 估算高度会在渲染后变成真实高度，scrollHeight
        // 变化时重定位，直到连续两帧稳定（最多 40 帧，避免无限循环）。
        const y = ret.scrollY
        let lastH = -1
        let stable = 0
        let frames = 0
        const tick = () => {
          if (!isCurrentMount()) return
          frames++
          const h = document.documentElement.scrollHeight
          if (h === lastH) stable++
          else {
            stable = 0
            lastH = h
          }
          window.scrollTo(0, y)
          if (stable < 2 && frames < 40) requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }
    } catch {
      // 已切走：别碰页面。
      if (!isCurrentMount()) return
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
