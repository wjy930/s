/**
 * 「我的配队」页（v1.1.10 任务 H）：16 个本机队伍槽位。
 * 列表 + 编辑器 + 租借码 / Showdown 导入；入口在队伍配置页内，不占顶栏页签。
 * 编辑器复用计算器的 createPicker（可选性格/特性）与覆盖计算；
 * 保存不做完整性校验——队伍可 1–6 只，单只只选宝可梦就能保存；
 * 没填的项不存、不显示、不导出，绝不编造默认值。
 */

import './my-teams.css'
import {
  buildCoverageHtml,
  createPicker,
  currentForm,
  formSuffix,
  gatherCoverageInput,
  learnsetMoves,
} from './calculator'
import { exportShowdown, pointsTotal, type ShowdownMember } from '../lib/calc'
import { fetchTeams } from '../lib/api'
import { getPokemonDetail, itemSpriteUrl, toSlug, type DexDetail } from '../lib/pokeapi'
import { getAllUserTeams } from '../lib/user-teams'
import {
  deleteMyTeam,
  duplicateMyTeam,
  findTeamByRentalCode,
  getMyTeams,
  MAX_MY_TEAMS,
  myTeamsFull,
  newMyTeam,
  saveMyTeam,
  teamToMyTeam,
  type MyTeam,
  type MyTeamMember,
} from '../lib/my-teams'
import { parseShowdown } from './upload'
import type { EffortPoints } from '../lib/types'

const EMPTY_POINTS: EffortPoints = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }
const BALL_ICON = itemSpriteUrl('poke-ball')

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * 按已存成员推断形态键（租借码/粘贴导入的队伍没存 formKey 时用）：
 * 超级进化先按特性区分 X/Y（喷火龙 X 坚硬爪子 / Y 日照），再取第一个；
 * 其它形态按中文标签匹配；都匹配不上用默认形态，编辑器里可再切。
 */
function inferFormKey(detail: DexDetail, m: MyTeamMember): string {
  if (m.isMega) {
    const megas = detail.forms.filter((f) => f.isMega)
    if (megas.length === 0) return detail.defaultFormKey
    if (m.abilityEn) {
      const byAbility = megas.find((f) => f.abilities.some((a) => a.nameEn === m.abilityEn))
      if (byAbility) return byAbility.key
    }
    return megas[0].key
  }
  if (m.form) {
    const byLabel = detail.forms.find((f) => f.labelZh === m.form)
    if (byLabel) return byLabel.key
  }
  return detail.defaultFormKey
}

export function mountMyTeams(el: HTMLElement, opts: { onBack: () => void }): void {
  let teams = getMyTeams()
  let query = ''
  let importMsg = ''
  let pasteOpen = false
  let codeInput = ''
  let pasteText = ''

  renderList()

  function filteredTeams(): MyTeam[] {
    const q = query.trim().toLowerCase()
    if (!q) return teams
    return teams.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.members.some(
          (m) =>
            m &&
            (m.speciesZh.toLowerCase().includes(q) || m.speciesEn.toLowerCase().includes(q)),
        ),
    )
  }

  function memberCount(t: MyTeam): number {
    return t.members.filter(Boolean).length
  }

  function spriteCell(m: MyTeamMember | null): string {
    if (m?.sprite) {
      return `<span class="myteam-sprite"><img src="${esc(m.sprite)}" alt="${esc(m.speciesZh)}" loading="lazy" decoding="async" onerror="this.style.display='none'"></span>`
    }
    return `<span class="myteam-sprite myteam-empty"><img src="${BALL_ICON}" alt="" loading="lazy" decoding="async" onerror="this.style.display='none'"></span>`
  }

  function rowsHtml(): string {
    const list = filteredTeams()
    const emptySlots = query.trim() ? 0 : Math.max(0, MAX_MY_TEAMS - teams.length)
    return (
      list
        .map(
          (t) => `
        <div class="myteam-row" data-id="${esc(t.id)}">
          <button type="button" class="myteam-main" data-edit="${esc(t.id)}">
            <span class="myteam-sprites">${t.members.map(spriteCell).join('')}</span>
            <span class="myteam-title">${esc(t.title)}</span>
            <span class="myteam-meta">${t.format === 'double' ? '双打' : '单打'} · ${memberCount(t)} 只</span>
          </button>
          <button type="button" class="secondary myteam-copy" data-copy="${esc(t.id)}">复制</button>
          <button type="button" class="secondary myteam-del" data-del="${esc(t.id)}">删除</button>
        </div>`,
        )
        .join('') +
      Array.from(
        { length: emptySlots },
        () => `
        <div class="myteam-row myteam-row-empty">
          <button type="button" class="myteam-main" data-new="1">
            <span class="myteam-sprites">${Array.from({ length: 6 }, () => spriteCell(null)).join('')}</span>
            <span class="myteam-title">空槽位</span>
            <span class="myteam-meta">点新建队伍</span>
          </button>
        </div>`,
      ).join('') +
      (list.length === 0 && query.trim()
        ? '<p class="myteams-count">没有匹配的队伍。</p>'
        : '')
    )
  }

  function renderRows(): void {
    const countEl = el.querySelector('#myCount')
    if (countEl) countEl.textContent = `共 ${teams.length} 支队伍`
    const listEl = el.querySelector('#myTeamsList')
    if (listEl) {
      listEl.innerHTML = rowsHtml()
      wireRows()
    }
  }

  function wireRows(): void {
    el.querySelectorAll<HTMLButtonElement>('[data-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = getMyTeams().find((x) => x.id === btn.dataset.edit)
        if (t) openEditor(t)
      })
    })
    el.querySelectorAll<HTMLButtonElement>('[data-new]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (myTeamsFull()) {
          importMsg = '槽位满了（16 支），先删一支再新建。'
          renderList()
          return
        }
        const nt = newMyTeam()
        saveMyTeam(nt)
        openEditor(nt)
      })
    })
    el.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation()
        const t = getMyTeams().find((x) => x.id === btn.dataset.copy)
        if (!t) return
        const copy = duplicateMyTeam(t)
        if (!copy) {
          importMsg = '槽位满了（16 支），先删一支再复制。'
          renderList()
          return
        }
        saveMyTeam(copy)
        renderList()
      })
    })
    el.querySelectorAll<HTMLButtonElement>('[data-del]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation()
        const t = getMyTeams().find((x) => x.id === btn.dataset.del)
        if (!t) return
        if (!window.confirm(`确定删除「${t.title}」吗？`)) return
        deleteMyTeam(t.id)
        renderList()
      })
    })
  }

  function renderList(): void {
    teams = getMyTeams()
    el.innerHTML = `
    <section class="card">
      <div class="myteams-head">
        <button type="button" class="secondary" id="myBack">← 返回队伍配置</button>
        <h2>我的配队</h2>
      </div>
      <div class="myteams-search">
        <input type="search" id="mySearch" placeholder="按队伍名 / 宝可梦名搜索" value="${esc(query)}" aria-label="搜索我的配队">
      </div>
      <p class="myteams-count" id="myCount">共 ${teams.length} 支队伍</p>
      <div class="myteams-import">
        <div class="myteams-import-row">
          <input id="myCode" placeholder="输入队伍码导入" aria-label="队伍码" autocomplete="off" value="${esc(codeInput)}">
          <button type="button" id="myCodeBtn">导入</button>
        </div>
        <button type="button" class="secondary" id="myPasteToggle">粘贴 Showdown 文本导入</button>
        <div id="myPasteBox" ${pasteOpen ? '' : 'hidden'}>
          <textarea id="myPaste" rows="6" placeholder="粘贴 Showdown 队伍文本（1–6 只，每只之间空一行）">${esc(pasteText)}</textarea>
          <button type="button" id="myPasteBtn">导入这支队伍</button>
        </div>
        ${importMsg ? `<p class="myteams-msg">${esc(importMsg)}</p>` : ''}
      </div>
      <div class="myteams-list" id="myTeamsList">${rowsHtml()}</div>
    </section>`
    wireRows()
    el.querySelector('#myBack')?.addEventListener('click', () => opts.onBack())
    const searchInput = el.querySelector('#mySearch') as HTMLInputElement | null
    searchInput?.addEventListener('input', () => {
      query = searchInput.value
      renderRows()
    })
    const codeEl = el.querySelector('#myCode') as HTMLInputElement | null
    codeEl?.addEventListener('input', () => {
      codeInput = codeEl.value
    })
    codeEl?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        void importByCode()
      }
    })
    el.querySelector('#myCodeBtn')?.addEventListener('click', () => void importByCode())
    el.querySelector('#myPasteToggle')?.addEventListener('click', () => {
      pasteOpen = !pasteOpen
      const box = el.querySelector('#myPasteBox') as HTMLElement | null
      if (box) box.hidden = !pasteOpen
    })
    const pasteEl = el.querySelector('#myPaste') as HTMLTextAreaElement | null
    pasteEl?.addEventListener('input', () => {
      pasteText = pasteEl.value
    })
    el.querySelector('#myPasteBtn')?.addEventListener('click', () => void importByPaste())
  }

  async function importByCode(): Promise<void> {
    const code = codeInput.trim()
    if (!code) {
      importMsg = '先输入队伍码。'
      renderList()
      return
    }
    if (myTeamsFull()) {
      importMsg = '槽位满了（16 支），先删一支再导入。'
      renderList()
      return
    }
    importMsg = '正在查找…'
    renderList()
    try {
      const [{ teams: seedTeams }, { teams: userTeams }] = await Promise.all([
        fetchTeams(),
        getAllUserTeams(),
      ])
      const hit = findTeamByRentalCode(code, seedTeams, userTeams)
      if (!hit) {
        importMsg =
          '这个队伍码在 App 的队伍库里找不到，解不出来（没有公开接口可以解析任意租借码）。可以粘贴 Showdown 文本导入。'
        pasteOpen = true
      } else {
        saveMyTeam(teamToMyTeam(hit))
        importMsg = `已导入「${hit.title}」。`
        codeInput = ''
      }
    } catch {
      importMsg = '查找失败，请检查网络后重试。'
    }
    renderList()
  }

  async function importByPaste(): Promise<void> {
    const text = pasteText.trim()
    const { drafts, error } = parseShowdown(text, { allowPartial: true })
    if (error || drafts.length === 0) {
      importMsg = error ?? '解析失败。'
      renderList()
      return
    }
    if (myTeamsFull()) {
      importMsg = '槽位满了（16 支），先删一支再导入。'
      renderList()
      return
    }
    importMsg = '正在导入…'
    renderList()
    const members: Array<MyTeamMember | null> = [null, null, null, null, null, null]
    for (let i = 0; i < drafts.length; i++) {
      const d = drafts[i]
      try {
        const detail = await getPokemonDetail(d.speciesEn)
        const formKey = d.isMega ? inferFormKey(detail, { speciesZh: d.speciesZh, speciesEn: d.speciesEn, isMega: true, abilityEn: d.abilityEn || undefined }) : detail.defaultFormKey
        const form = currentForm(detail, formKey)
        const moves = d.movesEn.filter(Boolean)
        members[i] = {
          speciesZh: detail.nameZh ?? d.speciesZh,
          speciesEn: detail.nameEn,
          ...(d.isMega ? { isMega: true, formKey } : {}),
          ...(d.itemEn ? { itemEn: d.itemEn } : {}),
          ...(d.abilityEn ? { abilityEn: d.abilityEn } : {}),
          ...(d.natureEn ? { natureEn: d.natureEn } : {}),
          ...(pointsTotal(d.points) > 0 ? { points: { ...d.points } } : {}),
          ...(moves.length > 0 ? { movesEn: moves } : {}),
          ...(form?.sprite ? { sprite: form.sprite } : {}),
        }
      } catch {
        // 单只查不到就跳过这只，其余继续
      }
    }
    const filled = members.filter(Boolean).length
    if (filled === 0) {
      importMsg = '导入失败：这些宝可梦都查不到。'
      renderList()
      return
    }
    const nt = newMyTeam()
    nt.members = members
    saveMyTeam(nt)
    importMsg = `已导入 ${filled} 只。`
    pasteText = ''
    pasteOpen = false
    renderList()
  }

  /* ---------------- 编辑器 ---------------- */

  function pickerToMember(
    p: ReturnType<typeof createPicker>,
  ): MyTeamMember | null {
    const s = p.state
    const form = currentForm(s.detail, s.formKey)
    if (!s.detail || !form) return null
    const moves = s.moves.filter(Boolean)
    const pts = pointsTotal(s.points)
    const isDefaultForm = s.formKey === s.detail.defaultFormKey
    return {
      speciesZh: s.detail.nameZh ?? s.detail.nameEn,
      speciesEn: s.detail.nameEn,
      ...(!isDefaultForm ? { form: form.labelZh, formKey: s.formKey } : {}),
      ...(s.itemEn ? { itemEn: s.itemEn } : {}),
      ...(s.abilityEn ? { abilityEn: s.abilityEn } : {}),
      ...(s.natureEn ? { natureEn: s.natureEn } : {}),
      ...(pts > 0 ? { points: { ...s.points } } : {}),
      ...(moves.length > 0 ? { movesEn: moves } : {}),
      ...(form.sprite ? { sprite: form.sprite } : {}),
      ...(form.isMega ? { isMega: true } : {}),
    }
  }

  function openEditor(team: MyTeam): void {
    let cur: MyTeam = {
      ...team,
      members: team.members.map((m) => (m ? { ...m } : null)),
    }
    // 载入期间不保存（selectSpecies 会触发 onChange，先吞掉；载入完再开）。
    let suppressSave = true
    // 单只数据加载失败时保留原成员，保存时不覆盖成空（防丢数据）。
    const loadFailed: boolean[] = [false, false, false, false, false, false]
    let covGen = 0

    el.innerHTML = `
    <section class="card">
      <div class="myteams-head">
        <button type="button" class="secondary" id="myEditBack">← 返回我的配队</button>
        <h2>编辑队伍</h2>
      </div>
      <div class="calc-field"><label>队伍名</label>
        <input id="myTeamTitle" value="${esc(cur.title)}" aria-label="队伍名">
      </div>
      <div class="myteams-format" role="group" aria-label="赛制">
        <button type="button" data-format="double" class="${cur.format === 'double' ? '' : 'secondary'}">双打</button>
        <button type="button" data-format="single" class="${cur.format === 'single' ? '' : 'secondary'}">单打</button>
      </div>
      <div class="calc-team-grid" id="myTeamSlots"></div>
      <div id="myTeamWarn"></div>
      <div id="myTeamCov"></div>
      <button type="button" id="myTeamExportBtn" style="margin-top:12px">导出 Showdown 格式</button>
      <textarea id="myTeamExport" class="calc-export" readonly placeholder="点「导出」后这里显示 Showdown 队伍文本"></textarea>
    </section>`

    const slotsEl = el.querySelector('#myTeamSlots') as HTMLElement
    const warnEl = el.querySelector('#myTeamWarn') as HTMLElement
    const covEl = el.querySelector('#myTeamCov') as HTMLElement
    const exportEl = el.querySelector('#myTeamExport') as HTMLTextAreaElement

    const pickers: Array<ReturnType<typeof createPicker>> = []
    for (let i = 0; i < 6; i++) {
      const wrap = document.createElement('div')
      wrap.className = 'myteam-slot'
      const host = document.createElement('div')
      wrap.appendChild(host)
      const clearBtn = document.createElement('button')
      clearBtn.type = 'button'
      clearBtn.className = 'secondary myteam-clear'
      clearBtn.textContent = '清空这只'
      clearBtn.addEventListener('click', () => {
        pickers[i].clearSlot()
        loadFailed[i] = false
        saveCurrent()
        void renderCoverage()
        renderWarn()
      })
      wrap.appendChild(clearBtn)
      slotsEl.appendChild(wrap)
      pickers.push(
        createPicker(host, {
          title: `成员 ${i + 1}`,
          showNature: true,
          showPoints: true,
          showItem: true,
          showAbility: true,
          moveSlots: 4,
          optionalNatureAbility: true,
          onChange: () => {
            if (!suppressSave) saveCurrent()
            void renderCoverage()
            renderWarn()
          },
        }),
      )
    }

    function saveCurrent(): void {
      cur.members = pickers.map((p, i) => (loadFailed[i] ? cur.members[i] : pickerToMember(p)))
      cur.updatedAt = new Date().toISOString()
      saveMyTeam(cur)
    }

    function renderWarn(): void {
      const megaCount = pickers.filter(
        (p) => currentForm(p.state.detail, p.state.formKey)?.isMega,
      ).length
      warnEl.innerHTML =
        megaCount > 1
          ? `<p class="calc-error" style="margin-top:8px">超级进化位超了：队里有 ${megaCount} 只超级进化，每场对战至多一只可以超级进化。</p>`
          : ''
    }

    async function renderCoverage(): Promise<void> {
      const gen = ++covGen
      const html = await buildCoverageHtml(gatherCoverageInput(pickers), () => gen === covGen)
      if (html === null) return
      covEl.innerHTML = html
    }

    el.querySelector('#myEditBack')?.addEventListener('click', () => renderList())
    const titleInput = el.querySelector('#myTeamTitle') as HTMLInputElement
    titleInput.addEventListener('input', () => {
      const v = titleInput.value.trim()
      if (!v) return
      cur.title = v
      saveCurrent()
    })
    titleInput.addEventListener('blur', () => {
      if (!titleInput.value.trim()) titleInput.value = cur.title
    })
    el.querySelectorAll<HTMLButtonElement>('[data-format]').forEach((btn) => {
      btn.addEventListener('click', () => {
        cur.format = btn.dataset.format as 'double' | 'single'
        el.querySelectorAll<HTMLButtonElement>('[data-format]').forEach((b) => {
          b.classList.toggle('secondary', b.dataset.format !== cur.format)
        })
        saveCurrent()
      })
    })
    el.querySelector('#myTeamExportBtn')?.addEventListener('click', () => {
      const members: ShowdownMember[] = []
      for (const p of pickers) {
        const s = p.state
        const form = currentForm(s.detail, s.formKey)
        if (!s.detail || !form) continue
        members.push({
          speciesEn: s.detail.nameEn,
          formSuffix: formSuffix(form.key, toSlug(s.detail.nameEn)),
          itemEn: s.itemEn || undefined,
          abilityEn: s.abilityEn || undefined,
          natureEn: s.natureEn || undefined,
          points: s.points,
          movesEn: s.moves.filter(Boolean),
        })
      }
      if (members.length === 0) {
        exportEl.value = ''
        exportEl.placeholder = '队伍还是空的：先在上方选至少一只宝可梦。'
        return
      }
      exportEl.value = exportShowdown(members)
      exportEl.select()
      if (navigator.clipboard) {
        void navigator.clipboard.writeText(exportEl.value).catch(() => undefined)
      }
    })

    void loadTeam()

    async function loadTeam(): Promise<void> {
      for (let i = 0; i < 6; i++) {
        const m = cur.members[i]
        if (!m) continue
        try {
          await pickers[i].selectSpecies(m.speciesEn)
          const detail = pickers[i].state.detail
          if (!detail) {
            loadFailed[i] = true
            continue
          }
          const formKey = m.formKey ?? inferFormKey(detail, m)
          const form = currentForm(detail, formKey)
          const legal = new Set(learnsetMoves(form).map((x) => x.en))
          pickers[i].setMember({
            formKey,
            itemEn: m.itemEn ?? '',
            abilityEn: m.abilityEn ?? '',
            natureEn: m.natureEn ?? '',
            points: m.points ? { ...m.points } : { ...EMPTY_POINTS },
            moves: (m.movesEn ?? []).filter((mv) => legal.has(mv)),
          })
        } catch {
          loadFailed[i] = true
        }
      }
      suppressSave = false
      void renderCoverage()
      renderWarn()
    }
  }
}
