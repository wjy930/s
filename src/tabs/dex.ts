/**
 * 图鉴页签 — PokeAPI 实时拉取（CORS *）。
 * 九个世代 → 世代网格 → 单只详情（含形态切换 / 闪光切换 / 习得表）。
 * 习得表是主系列游戏的习得表，界面上明确标注，绝不说成“宝冠军可学”。
 */

import './dex.css'
import { getDexState, setDexState } from '../lib/store'
import { TYPE_ZH } from '../lib/reference-data'
import { bestNameTier } from '../lib/search'
import {
  getAllSpecies,
  getGenerationSpecies,
  getGenerations,
  getMoveDetail,
  getPokemonDetail,
  preloadImage,
  searchSpeciesCandidates,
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

function typeIcon(typeEn: string): string {
  return `https://s-stats-platform-cdn.op.gg/pokemon/images/type/${typeEn}.svg`
}

function typeChip(typeEn: string): string {
  const zh = TYPE_ZH[typeEn] ?? typeEn
  return `<span class="dex-type-chip"><img src="${typeIcon(typeEn)}" alt="${esc(zh)}" loading="lazy" onerror="this.style.display='none'">${esc(zh)}</span>`
}

let outsideClickBound = false

export function mountDex(el: HTMLElement): void {
  const saved = getDexState()
  let generations: GenerationInfo[] = []
  let genId: number | null = saved.generation ?? null
  let species: SpeciesListItem[] = []
  let query = saved.query ?? ''
  let typeFilter: string | null = saved.typeFilter ?? null
  let detail: DexDetail | null = null
  let formKey = ''
  let shiny = false
  let selectedMove: string | null = null

  el.innerHTML = `
    <section class="card">
      <h2>图鉴</h2>
      <p>数据来自 PokeAPI（实时拉取，24 小时缓存）。中文名取自 PokeAPI 的 names（zh-Hans）。</p>
      <div class="dex-search-row" style="margin-top:12px">
        <div class="dex-search-wrap">
          <input id="dexSearch" type="search" placeholder="搜宝可梦：中文 / 英文 / 图鉴号" autocomplete="off" value="${esc(query)}" aria-label="搜索宝可梦">
          <div id="dexSuggest" class="dex-suggest" hidden></div>
        </div>
      </div>
      <p class="dex-note" id="dexHint"></p>
    </section>
    <div id="dexBody" style="margin-top:12px"></div>
    <button id="dexFab" class="dex-fab" type="button" hidden></button>
  `

  const body = el.querySelector('#dexBody') as HTMLElement
  const fab = el.querySelector('#dexFab') as HTMLButtonElement
  const searchInput = el.querySelector('#dexSearch') as HTMLInputElement
  const suggestBox = el.querySelector('#dexSuggest') as HTMLElement
  const hint = el.querySelector('#dexHint') as HTMLElement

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
    hint.textContent = '点开一个世代，浏览该世代的全部宝可梦。'
    body.innerHTML = '<div class="dex-loading">正在加载世代列表…</div>'
    try {
      if (generations.length === 0) generations = await getGenerations()
      body.innerHTML = `
        <div class="dex-gen-grid">
          ${generations
            .map(
              (g) => `
            <button type="button" class="dex-gen-card" data-gen="${g.id}">
              <strong>${esc(g.labelZh)}</strong>
              <span>${g.count} 只宝可梦 · ${esc(g.regionEn)}</span>
            </button>`,
            )
            .join('')}
        </div>`
      body.querySelectorAll<HTMLButtonElement>('.dex-gen-card').forEach((btn) => {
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
            (s) => `
          <button type="button" class="dex-cell" data-id="${s.id}">
            <img src="${s.sprite}" alt="${esc(s.nameZh ?? s.nameEn)}" loading="lazy">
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
  }

  async function renderGeneration(id: number): Promise<void> {
    genId = id
    detail = null
    showFab('← 世代目录', () => void renderGenerations())
    const gen = generations.find((g) => g.id === id)
    hint.textContent = gen
      ? `${gen.labelZh} · 共 ${gen.count} 只宝可梦。点一只看详情（含形态与习得表）。`
      : ''
    body.innerHTML = '<div class="dex-loading">正在加载该世代宝可梦（含中文名）…</div>'
    try {
      species = await getGenerationSpecies(id)
      renderGrid()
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
    hint.textContent = ''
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
    body.innerHTML = `
      <div class="card dex-detail-art">
        <img src="${shiny ? form.shinySprite : form.sprite}" alt="${esc(detail.nameZh ?? detail.nameEn)}${form.isMega ? '（超级进化）' : ''}">
        <h2 style="margin:8px 0 0">No.${detail.id} ${esc(detail.nameZh ?? detail.nameEn)}${megaBadge}</h2>
        <p>${esc(detail.nameEn)}${detail.genusZh ? ` · ${esc(detail.genusZh)}` : ''}</p>
        <div class="dex-type-chips" style="justify-content:center">${form.types.map(typeChip).join('')}</div>
        <div class="dex-form-row" style="justify-content:center">
          ${detail.forms
            .map(
              (f) =>
                `<button type="button" data-form="${esc(f.key)}" class="${f.key === form.key ? '' : 'secondary'}">${esc(f.labelZh)}${f.isMega ? ' ★' : ''}</button>`,
            )
            .join('')}
          ${
            form.hasShiny
              ? `<label class="dex-shiny-toggle"><input type="checkbox" id="dexShiny" ${shiny ? 'checked' : ''} style="min-height:0"> 闪光</label>`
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
            <span class="dex-stat-bar"><span class="dex-stat-fill" style="width:${Math.min(100, (v / 180) * 100)}%"></span></span>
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
        <h2>习得表（主系列）</h2>
        <p class="dex-note"><strong>注意：</strong>以下习得表来自 PokeAPI，是主系列游戏（最新登场作品：${esc(form.versionGroupZh)}）的习得方式分组，<strong>不是宝冠军习得表</strong>。PokeAPI 里没有 Champions 版本组，宝冠军能否学会某招式请以游戏内为准。</p>
        ${form.learnset
          .map(
            (g) => `
          <div class="dex-learnset-group">
            <h3>${esc(g.methodZh)}</h3>
            <div class="dex-move-list">
              ${g.entries
                .map(
                  (e) =>
                    `<button type="button" data-move="${esc(e.moveEn)}">${e.level !== undefined ? `Lv.${e.level} ` : ''}${esc(e.moveZh ?? e.moveEn)}${e.moveZh ? '' : ` (${esc(e.moveEn)})`}</button>`,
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
    const shinyBox = body.querySelector('#dexShiny') as HTMLInputElement | null
    shinyBox?.addEventListener('change', () => {
      shiny = shinyBox.checked
      renderDetail()
    })
    body.querySelectorAll<HTMLButtonElement>('[data-move]').forEach((btn) => {
      btn.addEventListener('click', () => void showMoveDetail(btn.dataset.move ?? ''))
    })
    if (selectedMove) void showMoveDetail(selectedMove, true)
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
          <p class="dex-note" style="margin:8px 0 0">招式数据来自 PokeAPI；能否在宝冠军使用请以游戏内为准。</p>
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
    hint.textContent = ''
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
      void (async () => {
        try {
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
              searchInput.value = ''
              query = ''
              void openDetail(Number(btn.dataset.id))
            })
          })
        } catch {
          suggestBox.hidden = true
        }
      })()
    }, 200)
  })

  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const first = suggestBox.querySelector<HTMLButtonElement>('button')
      if (first) {
        e.preventDefault()
        first.click()
        return
      }
      // 直接按图鉴号跳转
      const n = Number(query.trim())
      if (Number.isInteger(n) && n > 0) void openDetail(n)
    }
    if (e.key === 'Escape') {
      suggestBox.hidden = true
    }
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

  // 恢复上次浏览的世代
  void (async () => {
    await getAllSpecies().catch(() => undefined)
    if (genId !== null) {
      generations = await getGenerations().catch(() => [])
      await renderGeneration(genId)
    } else {
      await renderGenerations()
    }
  })()
}
