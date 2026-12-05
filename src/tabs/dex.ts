/**
 * 图鉴页签 — PokeAPI 实时拉取（CORS *）。
 * 九个世代 → 世代网格 → 单只详情（含形态切换 / 闪光切换 / 习得表）。
 * 习得表是主系列游戏的习得表，界面上明确标注，绝不说成“宝冠军可学”。
 */

import './dex.css'
import { fetchTeams } from '../lib/api'
import { loadSeedNames } from '../lib/names'
import { setDexState } from '../lib/store'
import { navigateTo } from '../lib/router'
import { TYPE_CHART, TYPE_COLORS, TYPE_ZH, TYPES } from '../lib/reference-data'
import { bestNameTier } from '../lib/search'
import type { Team } from '../lib/types'
import {
  fillSpeciesZhNames,
  getAllSpecies,
  getGenerationSpeciesList,
  getGenerations,
  getMoveDetail,
  getPokemonDetail,
  preloadImage,
  searchSpeciesCandidates,
  spriteUrl,
  type DexDetail,
  type DexFormData,
  type GenerationInfo,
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

function typeChip(typeEn: string): string {
  const zh = TYPE_ZH[typeEn] ?? typeEn
  return `<span class="dex-type-chip"><img src="${typeIcon(typeEn)}" alt="${esc(zh)}" loading="lazy" onerror="this.style.display='none'">${esc(zh)}</span>`
}

/** 属性徽标：宝冠军方形色底图标（OP.GG 白字形贴在 16px 色底盘上）+ 中文名 + 倍率。
    外层不套彩色药丸背景（与相克表三组总结同款去框样式）。 */
function typeBadge(typeEn: string, mult?: number): string {
  const zh = TYPE_ZH[typeEn] ?? typeEn
  const bg = TYPE_COLORS[typeEn] ?? '#888888'
  return `<span class="dex-type-badge"><span class="dex-type-badge-icon" style="background:${bg}"><img src="${typeIcon(typeEn)}" width="11" height="11" alt="" loading="lazy" onerror="this.style.display='none'"></span>${esc(zh)}${mult !== undefined ? ` ×${mult}` : ''}</span>`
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
  // 切走再回来时回到图鉴初始状态：不恢复上次的搜索词 / 世代 / 属性筛选，
  // 搜索框清空、联想收起、回到世代目录，不停在上次那只宝可梦。
  setDexState({})
  let generations: GenerationInfo[] = []
  let genId: number | null = null
  let species: SpeciesListItem[] = []
  let query = ''
  let typeFilter: string | null = null
  let detail: DexDetail | null = null
  let formKey = ''
  let shiny = false
  let selectedMove: string | null = null
  /** 招式行懒加载观察器：详情重绘（形态/闪光切换）时先断开旧的，避免泄漏。 */
  let moveIo: IntersectionObserver | null = null

  el.innerHTML = `
    <section class="card">
      <h2>图鉴</h2>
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
    </section>
    <div id="dexBody" style="margin-top:12px"></div>
    <button id="dexFab" class="dex-fab" type="button" hidden></button>
  `

  const body = el.querySelector('#dexBody') as HTMLElement
  const fab = el.querySelector('#dexFab') as HTMLButtonElement
  const searchInput = el.querySelector('#dexSearch') as HTMLInputElement
  const suggestBox = el.querySelector('#dexSuggest') as HTMLElement

  function saveState(): void {
    setDexState({ generation: genId ?? undefined, query, typeFilter: typeFilter ?? undefined })
  }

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
    saveState()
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
    saveState()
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
    const statColor = (v: number): string =>
      v >= 120 ? '#16a34a' : v >= 90 ? '#2563eb' : v >= 60 ? '#f2b33d' : '#e8382a'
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
          <img src="${shiny ? form.shinySprite : form.sprite}" alt="${esc(detail.nameZh ?? detail.nameEn)}${form.isMega ? '（超级进化）' : ''}">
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
            <span class="dex-stat-bar"><span class="dex-stat-fill" style="width:${Math.min(100, (v / 255) * 100)}%;background:${statColor(v)}"></span></span>
          </div>`,
          )
          .join('')}
        <p class="dex-note">种族值总和：${total}</p>
        <h2 style="margin-top:16px">特性</h2>
        <p>${form.abilities
          .map(
            (a) =>
              `<span class="dex-ability${a.isHidden ? ' hidden' : ''}">${esc(a.nameZh ?? a.nameEn)}${a.isHidden ? '（隐藏特性）' : ''}</span>`,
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
                    `<button type="button" data-move="${esc(e.moveEn)}"><span class="dex-move-name">${e.level !== undefined ? `<span class="dex-move-lv">${e.level === 0 ? '进化时' : `Lv.${e.level}`}</span> ` : ''}${esc(e.moveZh ?? e.moveEn)}${e.moveZh ? '' : ` (${esc(e.moveEn)})`}</span><span class="dex-move-meta" data-meta></span></button>`,
                )
                .join('')}
            </div>
          </div>`,
          )
          .join('') || '<p class="dex-note">该形态暂无习得表数据。</p>'}
        <div id="dexMoveDetail"></div>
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
      try {
        sessionStorage.setItem('dex-team-query', dNameZh ?? dNameEn)
      } catch {
        /* ignore */
      }
      navigateTo('#/teams')
    })
    body.querySelectorAll<HTMLButtonElement>('[data-move]').forEach((btn) => {
      btn.addEventListener('click', () => void showMoveDetail(btn.dataset.move ?? ''))
    })
    enrichMoveRows(body)
    if (selectedMove) void showMoveDetail(selectedMove, true)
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

  async function showMoveDetail(moveEn: string, keep = false): Promise<void> {
    selectedMove = moveEn
    const box = body.querySelector('#dexMoveDetail') as HTMLElement | null
    if (!box) return
    box.innerHTML = '<div class="dex-move-detail">正在加载招式详情…</div>'
    try {
      const m = await getMoveDetail(moveEn)
      box.innerHTML = `
        <div class="dex-move-detail">
          <strong>${esc(m.nameZh ?? m.nameEn)}</strong> ${m.nameZh ? `(${esc(m.nameEn)})` : ''}
          ${typeChip(m.type)}
          <br>类别：${m.category === 'physical' ? '物理' : m.category === 'special' ? '特殊' : '变化'}
          ${m.power !== null ? ` · 威力 ${m.power}` : ' · 威力 —'}
          ${m.accuracy !== null ? ` · 命中 ${m.accuracy}` : ' · 命中 —'}
          · PP ${m.pp ?? '—'} · 优先度 ${m.priority >= 0 ? `+${m.priority}` : m.priority}
          ${m.effectZh ? `<p style="margin:8px 0 0">${esc(m.effectZh)}</p>` : m.effectEn ? `<p style="margin:8px 0 0">${esc(m.effectEn)}</p>` : ''}
        </div>`
      if (!keep) box.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    } catch (e) {
      box.innerHTML = `<div class="dex-move-detail dex-error">招式详情加载失败：${esc(e instanceof Error ? e.message : String(e))}</div>`
    }
  }

  async function openDetail(id: number): Promise<void> {
    showFab('← 返回这一世代', () => {
      if (genId !== null) void renderGeneration(genId)
      else void renderGenerations()
    })
    body.innerHTML = '<div class="dex-loading">正在加载宝可梦详情（含全部形态）…</div>'
    try {
      detail = await getPokemonDetail(id)
      formKey = detail.defaultFormKey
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
      retry.addEventListener('click', () => void openDetail(id))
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
              <img src="${r.sprite}" alt="" loading="lazy">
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
    saveState()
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
      saveState()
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

  // 每次挂载都从世代目录开始（不恢复上次浏览的世代）。
  void (async () => {
    await loadSeedNames().catch(() => undefined)
    await getAllSpecies().catch(() => undefined)
    await renderGenerations()
  })()
}
