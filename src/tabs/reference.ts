/**
 * 常用资料页签 — 静态资料，无需联网。
 * 属性相克表：18×18 紧凑全宽，行列头用 OP.GG CDN 官方宝冠军属性图标
 * （https://s-stats-platform-cdn.op.gg/pokemon/images/type/{type}.svg；
 *  没有 stellar.svg，故不含 Stellar 属性，图标加载失败时显示中文兜底字）。
 * 天气名称按游戏内正式叫法：晴天 / 雨天 / 沙暴 / 雪天；
 * 「大晴天」是招式名，不是天气名；原始天气另列大日照 / 大雨 / 乱流。
 */

import './reference.css'
import {
  buildChampionsRules,
  HELD_ITEMS,
  NATURES,
  PRIMAL_WEATHER_TABLE,
  PRIORITY_TABLE,
  STAT_STAGE_MULT,
  STATUS_TABLE,
  TERRAIN_TABLE,
  TYPES,
  TYPE_CHART,
  TYPE_COLORS,
  TYPE_GREY,
  WEATHER_TABLE,
} from '../lib/reference-data'
import { FALLBACK_CURRENT_SEASON, getCurrentSeason } from '../lib/season'

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * 属性图标（与空间一致）：OP.GG 白色字形贴在属性色圆底上——所有选择格、
 * 行列头常驻官方属性色（用户明确要求，不随选中状态变灰）；选中项只用
 * 金色描边区分。白色字形裸贴在浅色底上看不见，所以圆底不能省；
 * 图标加载失败时在圆底上显示白色中文兜底字。
 */
function typeIconHtml(typeEn: string, zh: string, size = 26): string {
  const bg = TYPE_COLORS[typeEn] ?? TYPE_GREY
  const glyph = Math.round(size * 0.68)
  const fontSize = size <= 16 ? 8 : 10
  return `<span class="ref-type-icon on" style="width:${size}px;height:${size}px;background:${bg}"><img src="https://s-stats-platform-cdn.op.gg/pokemon/images/type/${typeEn}.svg" width="${glyph}" height="${glyph}" alt="" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'"><span class="ref-type-fallback" style="font-size:${fontSize}px">${esc(zh)}</span></span>`
}

/** 汇总组徽章：官方属性图标（与选择器同尺寸 26px 圆底）+ 属性名，属性色底 + 深色字。 */
function typeSummaryChipHtml(typeEn: string, zh: string): string {
  return `<span class="ref-type-badge" style="background:${TYPE_COLORS[typeEn] ?? TYPE_GREY}">${typeIconHtml(typeEn, zh, 26)}<span>${esc(zh)}</span></span>`
}

/**
 * 板块标题道具图标（与空间一致：游戏内道具像素图，PokeAPI sprites 仓库）。
 * 属性相克表=达人带、性格修正=固执薄荷、能力等级=攻击增强剂、招式优先度=先制之爪、
 * 异常状态=火焰宝珠、天气=炽热岩石、场地=地形扩展器、道具列表=生命宝珠、规则速记=精灵球。
 */
function itemIconHtml(slug: string, alt: string): string {
  return `<span class="ref-section-icon-wrap"><img class="ref-section-icon" src="https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/items/${slug}.png" alt="${esc(alt)}" loading="lazy" onerror="this.style.display='none'"></span>`
}

/** 道具图 slug：英文名小写、空格转连字符（PokeAPI sprites 仓库命名）。
 * 17 个地址发布前逐个核实过 200。 */
function itemSlug(en: string): string {
  return en.toLowerCase().replace(/ /g, '-')
}

/** 道具列表只收真实道具：HELD_ITEMS 首项是计算器的「无道具」占位（en 为空，没有实物图）。 */
const REAL_HELD_ITEMS = HELD_ITEMS.filter((it) => it.en !== '')

export function mountReference(el: HTMLElement): void {
  el.innerHTML = `
    <section class="card ref-section" style="margin-top:0" data-open="true">
      <button type="button" class="ref-section-head" aria-expanded="true">${itemIconHtml('expert-belt', '达人带')}<span class="ref-section-title">属性相克表</span><span class="ref-section-chevron">▼</span></button>
      <div class="ref-section-body">
      <div class="ref-type-selector" id="refTypeSelector"></div>
      <div class="ref-type-summary" id="refTypeSummary"></div>
      <p class="ref-note ref-chart-axis">左侧是攻击属性，顶部是防御属性</p>
      <div class="ref-type-chart" id="refChart"></div>
      </div>
    </section>

    <section class="card ref-section" data-open="false">
      <button type="button" class="ref-section-head" aria-expanded="false">${itemIconHtml('adamant-mint', '固执薄荷')}<span class="ref-section-title">性格修正</span><span class="ref-section-chevron">▼</span></button>
      <div class="ref-section-body">
      <p class="ref-note">性格提升一项能力 ×1.1、降低一项 ×0.9；中性性格（勤奋 / 坦率 / 认真 / 害羞 / 古怪）无修正。HP 不受性格影响。</p>
      <div class="ref-nature-grid">
        ${NATURES.map(
          (n) => `
          <div><strong>${esc(n.zh)}</strong> ${esc(n.en)}<br>
            ${n.plus ? `<span class="up">↑ ${esc(n.plus === 'atk' ? '攻击' : n.plus === 'def' ? '防御' : n.plus === 'spa' ? '特攻' : n.plus === 'spd' ? '特防' : '速度')}</span> <span class="down">↓ ${esc(n.minus === 'atk' ? '攻击' : n.minus === 'def' ? '防御' : n.minus === 'spa' ? '特攻' : n.minus === 'spd' ? '特防' : '速度')}</span>` : '中性，无修正'}
          </div>`,
        ).join('')}
      </div>
      </div>
    </section>

    <section class="card ref-section" data-open="false">
      <button type="button" class="ref-section-head" aria-expanded="false">${itemIconHtml('x-attack', '攻击增强剂')}<span class="ref-section-title">能力等级</span><span class="ref-section-chevron">▼</span></button>
      <div class="ref-section-body">
      <p class="ref-note">攻击 / 防御 / 特攻 / 特防 / 速度每升 1 级按倍率变化（向下取整在伤害计算里做）；命中率与闪避率另算。</p>
      <table class="ref-table">
        <thead><tr><th>等级</th><th>攻 / 防 / 特攻 / 特防 / 速度</th><th>命中率 / 闪避率</th></tr></thead>
        <tbody>
          ${[-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6]
            .map((stage) => {
              const m = STAT_STAGE_MULT[stage] ?? 1
              const acc = stage >= 0 ? (3 + stage) / 3 : 3 / (3 - stage)
              const fmt = (v: number): string =>
                Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0$/, '')
              return `<tr><td>${stage >= 0 ? `+${stage}` : stage}</td><td>×${fmt(m)}</td><td>×${fmt(acc)}</td></tr>`
            })
            .join('')}
        </tbody>
      </table>
      </div>
    </section>

    <section class="card ref-section" data-open="false">
      <button type="button" class="ref-section-head" aria-expanded="false">${itemIconHtml('quick-claw', '先制之爪')}<span class="ref-section-title">招式优先度</span><span class="ref-section-chevron">▼</span></button>
      <div class="ref-section-body">
      <p class="ref-note">优先度高的先出手；同优先度按速度决定顺序。戏法空间下 5 回合内速度慢的先出手。</p>
      <table class="ref-table">
        <thead><tr><th>优先度</th><th>招式举例</th><th>说明</th></tr></thead>
        <tbody>
          ${PRIORITY_TABLE.map(
            (r) => `<tr><td>${r.priority >= 0 ? `+${r.priority}` : r.priority}</td><td>${esc(r.movesZh)}</td><td>${esc(r.note)}</td></tr>`,
          ).join('')}
        </tbody>
      </table>
      </div>
    </section>

    <section class="card ref-section" data-open="false">
      <button type="button" class="ref-section-head" aria-expanded="false">${itemIconHtml('flame-orb', '火焰宝珠')}<span class="ref-section-title">异常状态</span><span class="ref-section-chevron">▼</span></button>
      <div class="ref-section-body">
      <table class="ref-table">
        <thead><tr><th>状态</th><th>效果</th></tr></thead>
        <tbody>
          ${STATUS_TABLE.map(
            (s) => `<tr><td><strong>${esc(s.nameZh)}</strong><br><span class="ref-note">${esc(s.nameEn)}</span></td><td>${esc(s.effect)}</td></tr>`,
          ).join('')}
        </tbody>
      </table>
      </div>
    </section>

    <section class="card ref-section" data-open="false">
      <button type="button" class="ref-section-head" aria-expanded="false">${itemIconHtml('heat-rock', '炽热岩石')}<span class="ref-section-title">天气</span><span class="ref-section-chevron">▼</span></button>
      <div class="ref-section-body">
      <p class="ref-note"><strong>注意：</strong>天气叫 晴天 / 雨天 / 沙暴 / 雪天——「大晴天」是招式名，不是天气名；「下雨」「下雪」也不是游戏内天气名。</p>
      <table class="ref-table">
        <thead><tr><th>天气</th><th>效果</th><th>备注</th></tr></thead>
        <tbody>
          ${WEATHER_TABLE.map(
            (w) => `<tr><td><strong>${esc(w.nameZh)}</strong><br><span class="ref-note">${esc(w.nameEn)}</span></td><td>${esc(w.effect)}</td><td>${esc(w.note)}</td></tr>`,
          ).join('')}
        </tbody>
      </table>
      <h2 style="margin-top:16px">原始天气</h2>
      <p class="ref-note">原始固拉多 / 原始盖欧卡 / 原始烈空坐的专属天气，不会被普通天气覆盖。</p>
      <table class="ref-table">
        <thead><tr><th>原始天气</th><th>效果</th><th>备注</th></tr></thead>
        <tbody>
          ${PRIMAL_WEATHER_TABLE.map(
            (w) => `<tr><td><strong>${esc(w.nameZh)}</strong><br><span class="ref-note">${esc(w.nameEn)}</span></td><td>${esc(w.effect)}</td><td>${esc(w.note)}</td></tr>`,
          ).join('')}
        </tbody>
      </table>
      </div>
    </section>

    <section class="card ref-section" data-open="false">
      <button type="button" class="ref-section-head" aria-expanded="false">${itemIconHtml('terrain-extender', '地形扩展器')}<span class="ref-section-title">场地</span><span class="ref-section-chevron">▼</span></button>
      <div class="ref-section-body">
      <table class="ref-table">
        <thead><tr><th>场地</th><th>效果</th></tr></thead>
        <tbody>
          ${TERRAIN_TABLE.map(
            (t) => `<tr><td><strong>${esc(t.nameZh)}</strong><br><span class="ref-note">${esc(t.nameEn)}</span></td><td>${esc(t.effect)}</td></tr>`,
          ).join('')}
        </tbody>
      </table>
      </div>
    </section>

    <section class="card ref-section" data-open="false">
      <button type="button" class="ref-section-head" aria-expanded="false">${itemIconHtml('life-orb', '生命宝珠')}<span class="ref-section-title">道具列表</span><span class="ref-section-chevron">▼</span></button>
      <div class="ref-section-body">
      <table class="ref-table">
        <thead><tr><th>道具</th><th>效果</th></tr></thead>
        <tbody>
          ${REAL_HELD_ITEMS.map(
            (it) => `<tr><td><span class="ref-item-cell"><img class="ref-item-icon" src="https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/items/${itemSlug(it.en)}.png" alt="${esc(it.zh)}" loading="lazy" onerror="this.style.display='none'"><span><strong>${esc(it.zh)}</strong><br><span class="ref-note">${esc(it.en)}</span></span></span></td><td>${esc(it.desc)}</td></tr>`,
          ).join('')}
        </tbody>
      </table>
      </div>
    </section>

    <section class="card ref-section" data-open="false">
      <button type="button" class="ref-section-head" aria-expanded="false">${itemIconHtml('poke-ball', '精灵球')}<span class="ref-section-title">宝冠军规则速记（M-D / 赛季 M<span id="refSeasonNum">${FALLBACK_CURRENT_SEASON}</span>）</span><span class="ref-section-chevron">▼</span></button>
      <div class="ref-section-body">
      <table class="ref-table">
        <tbody>
          ${buildChampionsRules(FALLBACK_CURRENT_SEASON).map(
            (r) => `<tr data-rule-title="${esc(r.title)}"><td><strong>${esc(r.title)}</strong></td><td>${esc(r.body)}</td></tr>`,
          ).join('')}
        </tbody>
      </table>
      <p class="ref-note" style="margin-top:8px">赛季号按官方榜单自动更新；规则与禁赛名单以游戏内公告为准。</p>
      </div>
    </section>
  `

  // 赛季号按官方榜单自动更新（M10 来了自动变）；规则 M-D 不随赛季自动改。
  void getCurrentSeason().then((n) => {
    if (!el.isConnected) return
    const numEl = el.querySelector('#refSeasonNum')
    if (numEl) numEl.textContent = String(n)
    const seasonRow = el.querySelector('tr[data-rule-title="赛季 / 规则"] td:last-child')
    if (seasonRow) {
      seasonRow.textContent = buildChampionsRules(n).find((r) => r.title === '赛季 / 规则')?.body ?? seasonRow.textContent
    }
  })

  /* 板块可折叠：属性相克表默认展开，其余默认收起；点标题行展开/收起。 */
  el.querySelectorAll<HTMLElement>('.ref-section').forEach((section) => {
    const head = section.querySelector<HTMLButtonElement>('.ref-section-head')
    if (!head) return
    head.addEventListener('click', () => {
      const open = section.dataset.open === 'true'
      section.dataset.open = String(!open)
      head.setAttribute('aria-expanded', String(!open))
    })
  })

  /* 属性相克表：19 列网格（角落 + 18 列头），行头可点选高亮整行。 */
  const chart = el.querySelector('#refChart') as HTMLElement
  let selectedAtk: string | null = 'fighting'

  function renderSelector(): void {
    const sel = el.querySelector('#refTypeSelector') as HTMLElement
    sel.innerHTML = TYPES.map(
      (t) =>
        `<button type="button" class="ref-type-pick ${selectedAtk === t.en ? 'selected' : ''}" data-type="${t.en}">${typeIconHtml(t.en, t.zh, 26)}<span class="ref-type-label">${esc(t.zh)}</span></button>`,
    ).join('')
    sel.querySelectorAll<HTMLButtonElement>('.ref-type-pick').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedAtk = btn.dataset.type ?? null
        renderChart()
      })
    })
  }

  function renderSummary(): void {
    const box = el.querySelector('#refTypeSummary') as HTMLElement
    if (!selectedAtk) {
      box.innerHTML = ''
      return
    }
    const atk = selectedAtk
    const groups = [
      { title: '效果绝佳 ×2', cls: 'super', items: TYPES.filter((t) => (TYPE_CHART[atk]?.[t.en] ?? 1) === 2) },
      { title: '效果不好 ×0.5', cls: 'resist', items: TYPES.filter((t) => (TYPE_CHART[atk]?.[t.en] ?? 1) === 0.5) },
      { title: '没有效果 ×0', cls: 'immune', items: TYPES.filter((t) => (TYPE_CHART[atk]?.[t.en] ?? 1) === 0) },
    ]
    box.innerHTML = groups
      .map(
        (g) => `
      <div class="ref-sum-group">
        <h3 class="${g.cls}">${g.title}</h3>
        <div>${g.items.length ? g.items.map((t) => typeSummaryChipHtml(t.en, t.zh)).join('') : '无'}</div>
      </div>`,
      )
      .join('')
  }

  function renderChart(): void {
    renderSelector()
    renderSummary()
    const cells: string[] = ['<div class="ref-type-cell head corner" data-atk="">攻 \\ 防</div>']
    for (const def of TYPES) {
      cells.push(
        `<div class="ref-type-cell head" data-atk="${def.en}" title="防御方：${esc(def.zh)}">${typeIconHtml(def.en, def.zh, 16)}</div>`,
      )
    }
    for (const [rowIndex, atk] of TYPES.entries()) {
      const rowSelected = selectedAtk === atk.en
      const rowAlt = rowIndex % 2 === 1 ? ' ref-row-alt' : ''
      cells.push(
        `<div class="ref-type-cell head${rowSelected ? ' selected' : ''}${rowSelected ? ' ref-row-selected' : ''}${rowAlt}" data-atk="${atk.en}" title="攻击方：${esc(atk.zh)}">${typeIconHtml(atk.en, atk.zh, 16)}</div>`,
      )
      for (const def of TYPES) {
        const m = TYPE_CHART[atk.en]?.[def.en] ?? 1
        const cls = m === 2 ? 'super' : m === 0 ? 'immune' : m === 0.5 ? 'resist' : 'neutral'
        cells.push(
          `<div class="ref-type-cell ${cls}${rowSelected ? ' ref-row-selected' : ''}${rowAlt}">${m === 1 ? '·' : m === 0.5 ? '½' : String(m)}</div>`,
        )
      }
    }
    chart.innerHTML = cells.join('')
    chart.querySelectorAll<HTMLElement>('[data-atk]').forEach((cell) => {
      cell.addEventListener('click', () => {
        const atk = cell.dataset.atk ?? ''
        if (!atk) return
        selectedAtk = selectedAtk === atk ? null : atk
        renderChart()
      })
    })
  }

  renderChart()
}
