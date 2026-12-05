/**
 * 图鉴页签 — PokeAPI 实时拉取（CORS *）。
 * 九个世代 → 世代网格 → 单只详情（含形态切换 / 闪光切换 / 习得表）。
 * 习得表是主系列游戏的习得表，界面上明确标注，绝不说成“宝冠军可学”。
 */

import './dex.css'
import { fetchTeams } from '../lib/api'
import { loadSeedNames } from '../lib/names'
import { consumeDexJump, requestTeamsQuery, requestTeamsReturn } from '../lib/nav-handoff'
import { navigateTo } from '../lib/router'
import { TYPE_CHART, TYPE_COLORS, TYPE_ZH, TYPES, formatStatChange, statLinesHtml } from '../lib/reference-data'
import { abilityStatLines } from '../lib/ability-stat-changes'
import { bestNameTier } from '../lib/search'
import type { Team } from '../lib/types'
import {
  displayAbilityName,
  fillSpeciesZhNames,
  getAbilityDetail,
  getAllSpecies,
  getGenerationSpeciesList,
  getGenerations,
  getMoveDetail,
  getPokemonDetail,
  loadSeedAbilityDetails,
  loadSeedMoveDetails,
  preloadImage,
  searchSpeciesCandidates,
  spriteUrl,
  type AbilityDetail,
  type DexDetail,
  type DexFormData,
  type GenerationInfo,
  type MoveDetail,
  type SeedAbilityDetail,
  type SeedAbilityOwner,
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

/**
 * 网格图片回落（供 img 内联 onerror 调用，挂在 window 上）：
 * 官方原画 475px → 96px 经典精灵图（jsDelivr 偶发 403 时兜底）→ 隐藏。
 * data-stage 记当前处在哪一级，避免循环。
 */
;(window as unknown as { __dexImgFallback: (img: HTMLImageElement) => void }).__dexImgFallback =
  function (img: HTMLImageElement): void {
    const stage = img.dataset.stage ?? '0'
    if (stage === '0' && img.dataset.full) {
      img.dataset.stage = '1'
      img.src = img.dataset.full
    } else {
      img.onerror = null
      img.style.display = 'none'
    }
  }

function typeIcon(typeEn: string): string {
  return `https://s-stats-platform-cdn.op.gg/pokemon/images/type/${typeEn}.svg`
}

/**
 * 招式行里的属性图标：与 v1.0.12 弱点组一致的样式——16px 宝冠军色方形图标 +
 * 属性名，不套任何背景框（v1.0.13 统一全 App）。之前这里是浅灰圆角药丸底盘
 * + 白色字形图标，看不出属性颜色；直接复用 typeBadge，不再另起样式。
 */
function typeChip(typeEn: string): string {
  return typeBadge(typeEn)
}

/** 属性徽标：宝冠军方形色底图标（OP.GG 白字形贴在 16px 色底盘上）+ 中文名 + 倍率。
    外层不套彩色药丸背景（与相克表三组总结同款去框样式）。 */
function typeBadge(typeEn: string, mult?: number): string {
  const zh = TYPE_ZH[typeEn] ?? typeEn
  const bg = TYPE_COLORS[typeEn] ?? '#888888'
  return `<span class="dex-type-badge"><span class="dex-type-badge-icon" style="background:${bg}"><img src="${typeIcon(typeEn)}" width="11" height="11" alt="" loading="lazy" decoding="async" onerror="this.style.display='none'"></span>${esc(zh)}${mult !== undefined ? ` ×${mult}` : ''}</span>`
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
      ${m.power !== null ? ` · 威力 ${m.power}` : ' · 威力 —'}
      ${m.accuracy !== null ? ` · 命中 ${m.accuracy}` : ' · 命中 —'}
      · PP ${m.pp ?? '—'} · 优先度 ${m.priority >= 0 ? `+${m.priority}` : m.priority}
      ${
        m.effectZh
          ? `<p style="margin:8px 0 0">${esc(m.effectZh)}</p>`
          : m.effectEn
            ? `<p style="margin:8px 0 0">${esc(m.effectEn)}</p><p class="dex-note" style="margin:4px 0 0">暂无中文说明，显示英文原文。</p>`
            : ''
      }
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
  let typeFilter: string | null = null
  let detail: DexDetail | null = null
  let formKey = ''
  let shiny = false
  let selectedMove: string | null = null
  /** 图鉴详情页当前展开的特性（形态切换后只恢复当前形态仍有的特性）。 */
  let selectedAbility: string | null = null
  /** 从队伍页队员跳过来时记下回跳信息（详情页 FAB“← 返回队伍”用）。 */
  let activeJump: { returnTo: { teamId: string; expanded: boolean } } | null = null
  /** 招式行懒加载观察器：详情重绘（形态/闪光切换）时先断开旧的，避免泄漏。 */
  let moveIo: IntersectionObserver | null = null
  el.innerHTML = `
    <section class="card">
      <h2>图鉴</h2>
      <div class="dex-subtabs" role="tablist" aria-label="图鉴分类">
        <button type="button" data-dex-mode="species" class="active">宝可梦</button>
        <button type="button" data-dex-mode="move">招式</button>
        <button type="button" data-dex-mode="ability">特性</button>
      </div>
      <div id="dexSpeciesHead">
      <div class="dex-search-row" style="margin-top:12px">
        <div class="dex-search-wrap">
          <input id="dexSearch" type="search" autocomplete="off" value="${esc(query)}" aria-label="搜索宝可梦">
          <div id="dexSuggest" class="dex-suggest" hidden></div>
        </div>
        <button type="button" id="dexGoBtn">查图鉴</button>
      </div>
      <div class="dex-quick">
        ${QUICK_NAMES.map((n) => `<button type="button" data-quick="${esc(n)}">${esc(n)}</button>`).join('')}
      </div>
      </div>
    </section>
    <div id="dexBody" style="margin-top:12px"></div>
    <div id="dexMovePane" hidden>
      <section class="card">
        <div class="dex-search-row">
          <div class="dex-search-wrap">
            <input id="dexMoveSearch" type="search" autocomplete="off" aria-label="搜索招式">
          </div>
        </div>
        <div class="dex-filter-row" id="dexMoveTypeFilter"></div>
        <div class="dex-filter-row" id="dexMoveCatFilter"></div>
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
    <button id="dexFab" class="dex-fab" type="button" hidden></button>
  `

  const body = el.querySelector('#dexBody') as HTMLElement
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

  /* ---------------- 世代目录 ---------------- */

  async function renderGenerations(): Promise<void> {
    detail = null
    genId = null
    hideFab()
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
          void renderGeneration(Number(btn.dataset.gen))
        })
      })
    } catch (e) {
      body.innerHTML = `<p class="dex-error">世代列表加载失败：${esc(e instanceof Error ? e.message : String(e))}。请检查网络后重试。</p>
        <button type="button" class="secondary" id="dexRetry">重试</button>`
      const retry = body.querySelector('#dexRetry') as HTMLButtonElement
      retry.addEventListener('click', () => void renderGenerations())
    }
  }

  /* ---------------- 世代网格 ---------------- */

  function filteredSpecies(): SpeciesListItem[] {
    const q = query.trim().toLowerCase()
    return species.filter((s) => {
      if (!q) return true
      return (
        bestNameTier(q, s.nameZh, s.nameEn) >= 0 || String(s.id).startsWith(q)
      )
    })
  }

  function renderGrid(): void {
    const list = filteredSpecies()
    body.innerHTML = `
      <div class="dex-grid">
        ${list
          .map(
            (s, i) => `
          <button type="button" class="dex-cell" data-id="${s.id}">
            <img src="${s.sprite}" data-full="${s.spriteFull ?? ''}" alt="${esc(s.nameZh ?? s.nameEn)}" loading="${i < 18 ? 'eager' : 'lazy'}"${i < 18 ? ' fetchpriority="high"' : ''} decoding="async" onerror="window.__dexImgFallback(this)">
            <div class="dex-cell-id">No.${s.id}</div>
            <div class="dex-cell-name">${esc(s.nameZh ?? s.nameEn)}</div>
            <div class="dex-cell-en">${esc(s.nameEn)}</div>
          </button>`,
          )
          .join('') || '<p class="dex-note">没有匹配的宝可梦。</p>'}
      </div>`
    body.querySelectorAll<HTMLButtonElement>('.dex-cell').forEach((btn) => {
      btn.addEventListener('click', () => void openDetail(Number(btn.dataset.id)))
    })
    // 空闲时预热下一屏原画进 SW 缓存：往下滚时秒出；只在浏览器空闲时跑，
    // 不抢首屏带宽（requestIdleCallback 不可用时 1.5s 后跑一次）。
    const prefetch = () => {
      const next = list.slice(18, 36)
      next.forEach((s) => {
        if (!s.sprite) return
        void fetch(s.sprite, { mode: 'cors', credentials: 'omit' }).catch(() => {})
      })
    }
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(prefetch, { timeout: 4000 })
    } else {
      window.setTimeout(prefetch, 1500)
    }
  }

  async function renderGeneration(id: number): Promise<void> {
    genId = id
    detail = null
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

  /* ---------------- 详情页 ---------------- */

  function currentForm(): DexFormData | undefined {
    return detail?.forms.find((f) => f.key === formKey) ?? detail?.forms[0]
  }

  function renderDetail(): void {
    if (!detail) return
    const form = currentForm()
    if (!form) return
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
    body.innerHTML = `
      <div class="card dex-detail-art">
        <div class="dex-detail-top">
          <img src="${shiny ? form.shinySprite : form.sprite}" decoding="async" alt="${esc(detail.nameZh ?? detail.nameEn)}${form.isMega ? '（超级进化）' : ''}">
          <div class="dex-detail-info">
            <h2>No.${detail.id} ${esc(detail.nameZh ?? detail.nameEn)}${megaBadge}</h2>
            <p>${esc(detail.nameEn)}${detail.genusZh ? ` · ${esc(detail.genusZh)}` : ''}</p>
            <p>身高 ${form.heightM} m · 体重 ${form.weightKg} kg</p>
            <div class="dex-type-chips">${form.types.map((t) => typeBadge(t)).join('')}</div>
          </div>
        </div>
        <div class="dex-form-row">
          ${detail.forms
            .map(
              (f) =>
                `<button type="button" data-form="${esc(f.key)}" class="${f.key === form.key ? '' : 'secondary'}">${esc(f.labelZh)}${f.isMega ? ' ★' : ''}</button>`,
            )
            .join('')}
          ${
            form.hasShiny
              ? `<button type="button" class="dex-shiny-btn ${shiny ? 'active' : ''}" id="dexShinyBtn">闪光</button>`
              : ''
          }
        </div>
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
            <div>${g.items.length ? g.items.map((x) => typeBadge(x.en, x.mult)).join('') : '无'}</div>
          </div>`,
            )
            .join('')}
        </div>
      </div>
      <div class="card dex-teams-line">
        <span>出现在 <strong id="dexTeamsCount">…</strong> 支高手队伍里</span>
        <button type="button" id="dexTeamsBtn">看带它的队伍</button>
      </div>
      <div class="card">
        <h2>习得表（主系列）</h2>
        ${form.learnset
          .map(
            (g) => `
          <div class="dex-learnset-group">
            <h3>${esc(g.methodZh)}</h3>
            <div class="dex-move-list">
              ${g.entries
                .map(
                  (e) =>
                    `<button type="button" data-move="${esc(e.moveEn)}"><span class="dex-move-name">${e.level !== undefined ? `<span class="dex-move-lv">${e.level === 0 ? '进化时' : `Lv.${e.level}`}</span> ` : ''}${esc(e.moveZh ?? e.moveEn)}</span><span class="dex-move-meta" data-meta></span></button>`,
                )
                .join('')}
            </div>
          </div>`,
          )
          .join('') || '<p class="dex-note">该形态暂无习得表数据。</p>'}
      </div>`

    body.querySelectorAll<HTMLButtonElement>('[data-form]').forEach((btn) => {
      btn.addEventListener('click', () => {
        formKey = btn.dataset.form ?? ''
        // 形态切换只重绘详情卡，不重置闪光开关；新形态无闪光图时自动回落普通。
        const next = currentForm()
        if (next && !next.hasShiny) shiny = false
        renderDetail()
      })
    })
    const shinyBtn = body.querySelector('#dexShinyBtn') as HTMLButtonElement | null
    shinyBtn?.addEventListener('click', () => {
      shiny = !shiny
      renderDetail()
    })
    const countEl = body.querySelector('#dexTeamsCount') as HTMLElement | null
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
    body.querySelector('#dexTeamsBtn')?.addEventListener('click', () => {
      requestTeamsQuery(dNameZh ?? dNameEn)
      navigateTo('#/teams')
    })
    body.querySelectorAll<HTMLButtonElement>('[data-move]').forEach((btn) => {
      btn.addEventListener('click', () => void showMoveDetail(btn.dataset.move ?? ''))
    })
    body.querySelectorAll<HTMLButtonElement>('[data-ability]').forEach((btn) => {
      btn.addEventListener('click', () => void showAbilityDetail(btn.dataset.ability ?? ''))
    })
    enrichMoveRows(body)
    // 形态切换后恢复之前展开的招式 / 特性——只在新形态仍有该招式 / 特性
    // 时恢复，否则旧详情卡会被贴到不存在的行后面。
    if (selectedMove && form.learnset.some((g) => g.entries.some((e) => e.moveEn === selectedMove))) {
      void showMoveDetail(selectedMove, true)
    } else {
      selectedMove = null
    }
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
   * 习得表招式详情：行内展开——详情卡直接插到被点的那行正下方，
   * 不再跑到列表底部（v1.0.13 全 App 统一规则）。
   * 再点同一行收起；展开后把详情卡滚到视口中部，避免被屏幕底缘
   * 或「← 返回这一世代」悬浮按钮盖住。
   */
  async function showMoveDetail(moveEn: string, keep = false): Promise<void> {
    const existing = body.querySelector('#dexMoveDetail') as HTMLElement | null
    if (selectedMove === moveEn && existing && !keep) {
      selectedMove = null
      existing.remove()
      return
    }
    selectedMove = moveEn
    const row = body.querySelector<HTMLButtonElement>(`[data-move="${CSS.escape(moveEn)}"]`)
    let box = existing
    if (!box) {
      box = document.createElement('div')
      box.id = 'dexMoveDetail'
    }
    box.innerHTML = '<div class="dex-move-detail">正在加载招式详情…</div>'
    if (row) row.after(box)
    else body.querySelector('.dex-learnset-group')?.append(box)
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
    const existing = body.querySelector('#dexAbilityDetail') as HTMLElement | null
    if (selectedAbility === slug && existing && !keep) {
      selectedAbility = null
      existing.remove()
      return
    }
    selectedAbility = slug
    let box = existing
    if (!box) {
      box = document.createElement('div')
      box.id = 'dexAbilityDetail'
    }
    box.innerHTML = '<div class="dex-move-detail">正在加载特性详情…</div>'
    body.querySelector('#dexAbilityRow')?.after(box)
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
   * 打开宝可梦详情。idOrSlug 可以是全国图鉴号或 PokeAPI 种族 slug。
   * opts.fromTeams：从队伍页队员跳过来时，悬浮返回按钮改成“← 返回队伍”，
   * 点它回到队伍页刚才那支队伍的位置；opts.formKey：队员的形态提示
   * （如 charizard-mega-x），详情里有该形态才选中，没有就用默认形态。
   */
  async function openDetail(
    idOrSlug: string | number,
    opts?: { formKey?: string; fromTeams?: boolean },
  ): Promise<void> {
    if (opts?.fromTeams) {
      showFab('← 返回队伍', () => {
        if (activeJump) requestTeamsReturn(activeJump.returnTo)
        navigateTo('#/teams')
      })
    } else {
      activeJump = null
      showFab('← 返回这一世代', () => {
        if (genId !== null) void renderGeneration(genId)
        else void renderGenerations()
      })
    }
    body.innerHTML = '<div class="dex-loading">正在加载宝可梦详情（含全部形态）…</div>'
    try {
      detail = await getPokemonDetail(idOrSlug)
      formKey = detail.defaultFormKey
      if (opts?.formKey && detail.forms.some((f) => f.key === opts.formKey)) {
        formKey = opts.formKey
      }
      shiny = false
      selectedMove = null
      // 预取全部形态图片（普通 + 闪光），切换形态/闪光时不再等待加载。
      for (const f of detail.forms) {
        void preloadImage(f.sprite)
        if (f.hasShiny) void preloadImage(f.shinySprite)
      }
      renderDetail()
    } catch (e) {
      body.innerHTML = `<p class="dex-error">详情加载失败：${esc(e instanceof Error ? e.message : String(e))}</p>
        <button type="button" class="secondary" id="dexRetry">重试</button>`
      const retry = body.querySelector('#dexRetry') as HTMLButtonElement
      retry.addEventListener('click', () => void openDetail(idOrSlug, opts))
    }
  }

  /* ---------------- 搜索联想 ---------------- */

  let suggestTimer: number | undefined
  let suggestBlurTimer: number | undefined

  /** 拉一次联想并渲染（input 防抖后与 focus 时共用）。 */
  async function fetchSuggestions(q: string): Promise<void> {
    try {
      // 先等种子中文名就绪再搜：页签刚挂载时 loadSeedNames 可能还没跑完，
      // 否则吃吼霸 / 米立龙这类只在 names.json 里的名字搜不到。
      await loadSeedNames()
      const results = await searchSpeciesCandidates(q, 8)
      if (searchInput.value.trim() !== q) return
      if (results.length === 0) {
        suggestBox.hidden = true
        suggestBox.innerHTML = ''
        return
      }
      suggestBox.hidden = false
      suggestBox.innerHTML = results
        .map(
          (r) => `
            <button type="button" data-id="${r.id}">
              <img src="${r.sprite}" alt="" loading="lazy" decoding="async">
              <span>${esc(r.nameZh ?? r.nameEn)}</span>
              <span class="dex-suggest-id">No.${r.id} · ${esc(r.nameEn)}</span>
            </button>`,
        )
        .join('')
      suggestBox.querySelectorAll<HTMLButtonElement>('button').forEach((btn) => {
        btn.addEventListener('click', () => {
          suggestBox.hidden = true
          // 保留输入框里的查询：返回列表后点进搜索框可重新拉联想。
          void openDetail(Number(btn.dataset.id))
        })
      })
    } catch {
      suggestBox.hidden = true
    }
  }

  searchInput.addEventListener('input', () => {
    query = searchInput.value
    if (genId !== null && detail === null) renderGrid()
    window.clearTimeout(suggestTimer)
    const q = query.trim()
    if (!q) {
      suggestBox.hidden = true
      suggestBox.innerHTML = ''
      return
    }
    suggestTimer = window.setTimeout(() => {
      void fetchSuggestions(q)
    }, 200)
  })

  searchInput.addEventListener('focus', () => {
    window.clearTimeout(suggestBlurTimer)
    const q = searchInput.value.trim()
    if (!q) return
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
    if (Number.isInteger(n) && n > 0) void openDetail(n)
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

  el.querySelector('#dexGoBtn')?.addEventListener('click', () => submitSearch())
  el.querySelectorAll<HTMLButtonElement>('[data-quick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const name = btn.dataset.quick ?? ''
      searchInput.value = name
      query = name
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

  /* ---------------- 招式图鉴 / 特性图鉴（v1.0.13） ---------------- */

  type DexSubMode = 'species' | 'move' | 'ability'
  let dexMode: DexSubMode = 'species'
  let moveDexData: Array<[string, SeedMoveDetail]> | null = null
  let abilityDexData: Array<[string, SeedAbilityDetail]> | null = null
  let moveQuery = ''
  let moveTypeFilter: string | null = null
  let moveCatFilter: string | null = null
  let moveVisible = 60
  let abilityQuery = ''
  let abilityVisible = 60
  let selectedDexMove: string | null = null
  let selectedDexAbility: string | null = null

  const movePane = el.querySelector('#dexMovePane') as HTMLElement
  const abilityPane = el.querySelector('#dexAbilityPane') as HTMLElement
  const speciesHead = el.querySelector('#dexSpeciesHead') as HTMLElement
  const moveSearchInput = el.querySelector('#dexMoveSearch') as HTMLInputElement
  const abilitySearchInput = el.querySelector('#dexAbilitySearch') as HTMLInputElement
  const moveListEl = el.querySelector('#dexMoveList') as HTMLElement
  const abilityListEl = el.querySelector('#dexAbilityList') as HTMLElement

  function setDexMode(mode: DexSubMode): void {
    dexMode = mode
    el.querySelectorAll<HTMLButtonElement>('[data-dex-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.dexMode === mode)
    })
    speciesHead.hidden = mode !== 'species'
    body.hidden = mode !== 'species'
    movePane.hidden = mode !== 'move'
    abilityPane.hidden = mode !== 'ability'
    if (mode === 'species') {
      // 切回宝可梦页：按当前浏览位置恢复悬浮返回按钮。
      if (detail) {
        showFab('← 返回这一世代', () => {
          if (genId !== null) void renderGeneration(genId)
          else void renderGenerations()
        })
      } else if (genId !== null) {
        showFab('← 世代目录', () => void renderGenerations())
      } else {
        hideFab()
      }
    } else {
      hideFab()
    }
    if (mode === 'move') void renderMoveDex()
    if (mode === 'ability') void renderAbilityDex()
  }

  el.querySelectorAll<HTMLButtonElement>('[data-dex-mode]').forEach((btn) => {
    btn.addEventListener('click', () => setDexMode(btn.dataset.dexMode as DexSubMode))
  })

  function filteredMoves(): Array<[string, SeedMoveDetail]> {
    const q = moveQuery.trim().toLowerCase()
    return (moveDexData ?? []).filter(([, m]) => {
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
          <span class="dex-dex-meta">${typeBadge(m.type)}<span class="dex-dex-tag">${moveCatZh(m.category)}</span><span class="dex-dex-tag">威力 ${m.power ?? '—'}</span><span class="dex-dex-tag">命中 ${m.accuracy ?? '—'}</span><span class="dex-dex-tag">PP ${m.pp ?? '—'}</span><span class="dex-dex-tag">优先度 ${m.priority >= 0 ? `+${m.priority}` : m.priority}</span></span>
        </button>`,
        )
        .join('') +
      (list.length > moveVisible
        ? `<button type="button" class="dex-more" id="dexMoveMore">显示更多（还剩 ${list.length - moveVisible} 条）</button>`
        : '')
    moveListEl.querySelectorAll<HTMLButtonElement>('[data-move]').forEach((btn) => {
      btn.addEventListener('click', () => void showDexMoveDetail(btn.dataset.move ?? ''))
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

  moveSearchInput.addEventListener('input', () => {
    moveQuery = moveSearchInput.value
    moveVisible = 60
    selectedDexMove = null
    void renderMoveDex()
  })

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
      btn.addEventListener('click', () => void showDexAbilityDetail(btn.dataset.ability ?? ''))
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

  abilitySearchInput.addEventListener('input', () => {
    abilityQuery = abilitySearchInput.value
    abilityVisible = 60
    selectedDexAbility = null
    void renderAbilityDex()
  })

  /** 从特性图鉴拥有者列表跳回宝可梦图鉴详情页。 */
  async function jumpToSpecies(speciesSlug: string): Promise<void> {
    const all = await getAllSpecies()
    const item = all.find((s) => s.nameEn === speciesSlug)
    if (!item) return
    setDexMode('species')
    await openDetail(item.id)
  }

  // 每次挂载都从世代目录开始（不恢复上次浏览的世代）；队伍页队员跳过来时
  // 直接打开该宝可梦的详情页（带形态提示），悬浮按钮为“← 返回队伍”。
  void (async () => {
    await loadSeedNames().catch(() => undefined)
    const jump = consumeDexJump()
    if (jump) {
      activeJump = jump
      await openDetail(jump.speciesSlug, { formKey: jump.formKey, fromTeams: true })
    } else {
      await renderGenerations()
    }
  })()
}
