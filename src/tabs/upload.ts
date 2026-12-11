/**
 * 玩家上传：粘贴 Showdown 配置 / 逐只填写，提交到 CloudBase user_teams。
 * 只有这两种上传方式——租借码导入已被删除（没有任何公开接口能解析任意
 * 租借码），绝不加回来。
 *
 * 提交前做与原 Space 同款的客户端校验（六只、每只恰好 4 招、特性必填、
 * 能力点数每项 0–32 合计 66、至多一只超级进化），全部中文报错。
 * CloudBase 未配置时只保存在本机，并在界面明确显示，绝不伪造成功状态。
 */

import './upload.css'
import { loadSeedNames, zhForMany, type NameKind } from '../lib/names'
import { searchSpeciesCandidates } from '../lib/pokeapi'
import { bindComposingSearch } from '../lib/composition'
import { POINTS_PRESETS } from '../lib/points-presets'
import { cloudbaseConfigured, submitUserTeam } from '../lib/cloudbase'
import { saveLocalUserTeam } from '../lib/user-teams'
import type { EffortPoints, TeamMember, UserTeam } from '../lib/types'

const STAT_LABELS: Array<{ key: keyof EffortPoints; zh: string; en: string[] }> = [
  { key: 'hp', zh: '体力', en: ['HP'] },
  { key: 'atk', zh: '攻击', en: ['Atk', 'Attack'] },
  { key: 'def', zh: '防御', en: ['Def', 'Defense'] },
  { key: 'spa', zh: '特攻', en: ['SpA', 'Sp. Atk', 'SpAtk'] },
  { key: 'spd', zh: '特防', en: ['SpD', 'Sp. Def', 'SpDef'] },
  { key: 'spe', zh: '速度', en: ['Spe', 'Speed'] },
]

const ZERO_POINTS: EffortPoints = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }

/** 表单里的单只草稿（中英文分开填，英文留空时用中文兜底）。 */
export interface MemberDraft {
  speciesZh: string
  speciesEn: string
  itemZh: string
  itemEn: string
  abilityZh: string
  abilityEn: string
  natureZh: string
  natureEn: string
  points: EffortPoints
  movesZh: string[]
  movesEn: string[]
  isMega: boolean
  /** 超极巨化（Showdown 文本里的 -Gmax 后缀，如 Venusaur-Gmax）。 */
  isGmax?: boolean
}

export function emptyDraft(): MemberDraft {
  return {
    speciesZh: '',
    speciesEn: '',
    itemZh: '',
    itemEn: '',
    abilityZh: '',
    abilityEn: '',
    natureZh: '',
    natureEn: '',
    points: { ...ZERO_POINTS },
    movesZh: ['', '', '', ''],
    movesEn: ['', '', '', ''],
    isMega: false,
  }
}

function cleanMoves(list: string[]): string[] {
  return list.map((s) => s.trim()).filter(Boolean)
}

/**
 * 校验六只草稿，返回中文错误列表（空 = 通过）。
 * 严格版（与 Worker 服务端校验一致）：六只、每只恰好 4 招、特性必填、
 * 能力点数每项 0–32 合计 66、至多一只超级进化；缺项的队伍直接拒掉，不补默认值。
 */
export function validateDrafts(drafts: MemberDraft[]): string[] {
  const errors: string[] = []
  if (drafts.length !== 6) {
    errors.push(`队伍必须恰好 6 只，当前 ${drafts.length} 只`)
    return errors
  }
  let megaCount = 0
  drafts.forEach((d, i) => {
    const label = `第 ${i + 1} 只`
    if (!d.speciesZh.trim()) errors.push(`${label}：请填写宝可梦名称`)
    if (!d.abilityZh.trim() && !d.abilityEn.trim()) errors.push(`${label}：请填写特性`)
    if (d.isMega) megaCount++
    const moves = cleanMoves(d.movesZh)
    if (moves.length !== 4) errors.push(`${label}：招式必须恰好 4 个，当前 ${moves.length} 个`)
    let sum = 0
    for (const s of STAT_LABELS) {
      const v = d.points[s.key]
      if (!Number.isInteger(v) || v < 0 || v > 32) {
        errors.push(`${label}：${s.zh}能力点数须为 0–32 的整数`)
      }
      sum += v
    }
    if (sum !== 66) errors.push(`${label}：能力点数合计须为 66，当前 ${sum}`)
  })
  if (megaCount > 1) errors.push('超级进化位只能有一只')
  return errors
}

function draftToMember(d: MemberDraft): TeamMember {
  const speciesEn = d.speciesEn.trim() || d.speciesZh.trim()
  const movesZh = cleanMoves(d.movesZh)
  const movesEn = cleanMoves(d.movesEn)
  return {
    speciesZh: d.speciesZh.trim(),
    speciesEn,
    ...(d.itemZh.trim()
      ? { itemZh: d.itemZh.trim(), itemEn: d.itemEn.trim() || d.itemZh.trim() }
      : {}),
    ...(d.abilityZh.trim()
      ? { abilityZh: d.abilityZh.trim(), abilityEn: d.abilityEn.trim() || d.abilityZh.trim() }
      : {}),
    ...(d.natureZh.trim()
      ? { natureZh: d.natureZh.trim(), natureEn: d.natureEn.trim() || d.natureZh.trim() }
      : {}),
    points: { ...d.points },
    movesZh,
    movesEn: movesEn.length === movesZh.length ? movesEn : [...movesZh],
    ...(d.isMega ? { isMega: true } : {}),
    ...(d.isGmax ? { form: '超极巨化' } : {}),
  }
}

// ---------------------------------------------------------------------------
// Showdown 文本解析（粘贴模式；支持英文与中文标签）
// ---------------------------------------------------------------------------

function parsePointsText(text: string): { points: EffortPoints; found: boolean } {
  const points: EffortPoints = { ...ZERO_POINTS }
  let found = false
  for (const part of text.split('/')) {
    const m = part.trim().match(/^(\d+)\s+(.+)$/)
    if (!m) continue
    const value = Number(m[1])
    const name = m[2].trim()
    const stat = STAT_LABELS.find((s) => s.en.includes(name) || s.zh === name)
    if (!stat) continue
    // 252 制努力值自动换算为 0–32 能力点数（1 点 ≈ 8 努力值）
    const v = value > 32 ? Math.min(32, Math.round(value / 8)) : value
    points[stat.key] = v
    found = true
  }
  return { points, found }
}

function megaFromItemName(itemEn: string): boolean {
  if (!itemEn || itemEn === 'Eviolite') return false
  return /ite( [XY])?$/i.test(itemEn) || /mega stone/i.test(itemEn)
}

/**
 * 解析一段 Showdown 文本为草稿数组（不足 6 只或格式错误时返回错误）。
 * allowPartial（我的配队粘贴导入用）：接受 1–6 只，队伍不必填满；
 * 上传路径不传，仍要求恰好 6 只。
 */
export function parseShowdown(
  text: string,
  opts?: { allowPartial?: boolean },
): { drafts: MemberDraft[]; error?: string } {
  const blocks = text
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean)
  if (blocks.length === 0) return { drafts: [], error: '请先粘贴队伍配置文本' }
  if (opts?.allowPartial ? blocks.length > 6 : blocks.length !== 6) {
    return {
      drafts: [],
      error: opts?.allowPartial
        ? `解析到 ${blocks.length} 只宝可梦，一支队伍最多 6 只（每只之间空一行）`
        : `解析到 ${blocks.length} 只宝可梦，队伍需要恰好 6 只（每只之间空一行）`,
    }
  }
  const drafts: MemberDraft[] = []
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean)
    if (lines.length === 0) continue
    const draft = emptyDraft()
    let first = lines[0]
    const nickMatch = first.match(/^.*\(([^()]*)\)\s*@\s*(.+)$/)
    const atMatch = first.match(/^(.+?)\s*@\s*(.+)$/)
    if (nickMatch) {
      first = nickMatch[1].trim()
      draft.itemEn = nickMatch[2].trim()
      draft.itemZh = draft.itemEn
    } else if (atMatch) {
      first = atMatch[1].trim()
      draft.itemEn = atMatch[2].trim()
      draft.itemZh = draft.itemEn
    }
    // 物种名可能带形态后缀（Charizard-Mega-Y / Golisopod-Mega / Venusaur-Gmax），
    // 先去掉再填——不去掉的话查图鉴会 404（物种接口没有 -Mega / -Gmax 入口），
    // 粘贴导入会整只丢掉（v1.2.0 前单体超级进化就是这么丢的）。
    const formMatch = first.match(/^(.+?)-Mega-([XY])$/i)
    const megaMatch = first.match(/^(.+?)-Mega$/i)
    const gmaxMatch = first.match(/^(.+?)-Gmax$/i)
    if (formMatch) {
      draft.speciesEn = formMatch[1]
      draft.isMega = true
    } else if (megaMatch) {
      draft.speciesEn = megaMatch[1]
      draft.isMega = true
    } else if (gmaxMatch) {
      draft.speciesEn = gmaxMatch[1]
      draft.isGmax = true
    } else {
      draft.speciesEn = first
    }
    draft.speciesZh = draft.speciesEn
    draft.isMega = draft.isMega || megaFromItemName(draft.itemEn)
    for (const line of lines.slice(1)) {
      const abilityMatch = line.match(/^(?:Ability|特性)[：:]\s*(.+)$/)
      if (abilityMatch) {
        draft.abilityEn = abilityMatch[1].trim()
        draft.abilityZh = draft.abilityEn
        continue
      }
      const natureMatch = line.match(/^(.+?)\s*(?:Nature|性格)$/) ?? line.match(/^(?:Nature|性格)[：:]\s*(.+)$/)
      if (natureMatch) {
        draft.natureEn = natureMatch[1].trim()
        draft.natureZh = draft.natureEn
        continue
      }
      const evMatch = line.match(/^(?:EVs|努力值)[：:]\s*(.+)$/)
      if (evMatch) {
        const { points } = parsePointsText(evMatch[1])
        draft.points = points
        continue
      }
      if (line.startsWith('- ')) {
        const mv = line.slice(2).trim()
        if (mv) {
          const idx = draft.movesEn.findIndex((x) => !x)
          if (idx >= 0) {
            draft.movesEn[idx] = mv
            draft.movesZh[idx] = mv
          }
        }
      }
    }
    drafts.push(draft)
  }
  return { drafts }
}

/** 粘贴模式：用种子字典/PokeAPI 把英文名翻成中文名（查不到保留英文）。 */
async function resolveDraftsZh(drafts: MemberDraft[]): Promise<void> {
  const items: Array<{ kind: NameKind; en: string }> = []
  const slots: Array<{ draft: MemberDraft; field: 'species' | 'item' | 'ability' | 'nature' | 'move'; index: number }> = []
  for (const d of drafts) {
    const push = (kind: NameKind, en: string, field: typeof slots[number]['field'], index = -1) => {
      if (!en.trim()) return
      items.push({ kind, en })
      slots.push({ draft: d, field, index })
    }
    const baseSpecies = d.speciesEn
      .replace(/-Mega-[XY]$/i, '')
      .replace(/-Mega$/i, '')
      .replace(/-Gmax$/i, '')
    push('species', baseSpecies, 'species')
    push('item', d.itemEn, 'item')
    push('ability', d.abilityEn, 'ability')
    push('nature', d.natureEn, 'nature')
    d.movesEn.forEach((mv, i) => push('move', mv, 'move', i))
  }
  const resolved = await zhForMany(items)
  resolved.forEach((zh, i) => {
    const slot = slots[i]
    if (slot.field === 'species') slot.draft.speciesZh = zh
    else if (slot.field === 'item') slot.draft.itemZh = zh
    else if (slot.field === 'ability') slot.draft.abilityZh = zh
    else if (slot.field === 'nature') slot.draft.natureZh = zh
    else if (slot.field === 'move' && slot.index >= 0) slot.draft.movesZh[slot.index] = zh
  })
}

// ---------------------------------------------------------------------------
// 上传界面
// ---------------------------------------------------------------------------

export interface UploadOptions {
  onDone?: (team: UserTeam) => void
  onCancel?: () => void
}

export function mountUpload(el: HTMLElement, opts: UploadOptions = {}): void {
  const cloudConfigured = cloudbaseConfigured()
  el.innerHTML = `
    <section class="card upload-card">
      <div class="upload-head">
        <button type="button" class="secondary upload-back">← 返回队伍列表</button>
        <h2>上传队伍</h2>
      </div>
      <p class="upload-cloud-note ${cloudConfigured ? 'upload-cloud-ok' : 'upload-cloud-local'}">
        ${cloudConfigured
          ? '云端同步已配置：上传后公开可见，其他玩家也能看到这支队伍。'
          : '云端同步未配置，当前仅保存在本机：上传的队伍只在这台设备上可见。'}
      </p>
      <div class="upload-modes" role="tablist">
        <button type="button" class="upload-mode-btn active" data-mode="paste">粘贴配置</button>
        <button type="button" class="upload-mode-btn" data-mode="form">逐只填写</button>
      </div>
      <div class="upload-body"></div>
      <div class="upload-meta">
        <label>队伍标题 <input type="text" class="upload-title" placeholder="如：晴天速攻队（留空则自动用六只宝可梦名）" /></label>
        <label>赛制
          <select class="upload-format">
            <option value="double">双打</option>
            <option value="single">单打</option>
          </select>
        </label>
        <label>租借码（可选） <input type="text" class="upload-rental" placeholder="游戏内租借队伍码，有才填" maxlength="20" /></label>
      </div>
      <div class="upload-errors" aria-live="polite"></div>
      <div class="upload-result" aria-live="polite"></div>
      <div class="btn-row">
        <button type="button" class="secondary upload-cancel">取消</button>
        <button type="button" class="upload-submit">发布队伍</button>
      </div>
    </section>
  `

  const body = el.querySelector('.upload-body') as HTMLElement
  const errorsBox = el.querySelector('.upload-errors') as HTMLElement
  const resultBox = el.querySelector('.upload-result') as HTMLElement
  const titleInput = el.querySelector('.upload-title') as HTMLInputElement
  const formatSelect = el.querySelector('.upload-format') as HTMLSelectElement
  const rentalInput = el.querySelector('.upload-rental') as HTMLInputElement
  const submitBtn = el.querySelector('.upload-submit') as HTMLButtonElement

  let mode: 'paste' | 'form' = 'paste'
  let pasteDrafts: MemberDraft[] = []
  const formDrafts: MemberDraft[] = Array.from({ length: 6 }, () => emptyDraft())
  /** 逐只填写里各只队员的折叠状态（默认只展开第 1 只，其余收起，少滑）。
   * 存在闭包里，切模式回来还保持。 */
  const collapsed: boolean[] = [false, true, true, true, true, true]

  const showErrors = (errors: string[]) => {
    errorsBox.innerHTML = errors.length
      ? `<ul>${errors.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul>`
      : ''
  }
  const showResult = (html: string) => {
    resultBox.innerHTML = html
  }

  function renderPasteMode() {
    body.innerHTML = `
      <label class="upload-paste-label">粘贴 Showdown 配置文本（每只之间空一行）
        <textarea class="upload-paste" rows="12" placeholder="Rillaboom @ Life Orb\nAbility: Grassy Surge\nEVs: 24 HP / 32 Atk / 1 Def / 1 SpD / 8 Spe\nAdamant Nature\n- Grassy Glide\n- Fake Out\n- High Horsepower\n- Wood Hammer\n\n……共 6 只"></textarea>
      </label>
      <p class="muted">支持 252 制努力值（自动换算为能力点数）；英文名自动匹配中文名。</p>
      <button type="button" class="secondary upload-parse">解析配置</button>
      <div class="upload-preview"></div>
    `
    const textarea = body.querySelector('.upload-paste') as HTMLTextAreaElement
    const preview = body.querySelector('.upload-preview') as HTMLElement
    body.querySelector('.upload-parse')?.addEventListener('click', async () => {
      showErrors([])
      showResult('')
      const { drafts, error } = parseShowdown(textarea.value)
      if (error || drafts.length !== 6) {
        showErrors([error ?? '解析失败，请检查格式'])
        pasteDrafts = []
        preview.innerHTML = ''
        return
      }
      preview.innerHTML = '<p class="muted">正在匹配中文名……</p>'
      await resolveDraftsZh(drafts)
      pasteDrafts = drafts
      preview.innerHTML = renderDraftPreview(drafts)
      const errors = validateDrafts(drafts)
      showErrors(errors)
    })
  }

  function renderFormMode() {
    body.innerHTML = formDrafts
      .map(
        (d, i) => `
      <div class="upload-member">
        <button type="button" class="upload-member-head" data-collapse="${i}" aria-expanded="${collapsed[i] ? 'false' : 'true'}">
          <span data-member-name="${i}">第 ${i + 1} 只${d.speciesZh ? ` · ${escapeHtml(d.speciesZh)}` : ''}</span>
          <span class="upload-member-chev" aria-hidden="true">${collapsed[i] ? '›' : '⌄'}</span>
        </button>
        <div class="upload-member-body" ${collapsed[i] ? 'hidden' : ''}>
        <div class="upload-grid">
          <label>宝可梦中文名 * <input type="text" data-draft="${i}" data-field="speciesZh" value="${escapeHtml(d.speciesZh)}" /></label>
          <label>英文名（可选） <input type="text" data-draft="${i}" data-field="speciesEn" value="${escapeHtml(d.speciesEn)}" /></label>
          <label>道具 <input type="text" data-draft="${i}" data-field="itemZh" value="${escapeHtml(d.itemZh)}" placeholder="如：生命宝珠" /></label>
          <label>特性 <input type="text" data-draft="${i}" data-field="abilityZh" value="${escapeHtml(d.abilityZh)}" placeholder="如：青草制造者" /></label>
          <label>性格 <input type="text" data-draft="${i}" data-field="natureZh" value="${escapeHtml(d.natureZh)}" placeholder="如：固执" /></label>
          <label class="upload-mega"><input type="checkbox" data-draft="${i}" data-field="isMega" ${d.isMega ? 'checked' : ''} /> 超级进化位</label>
        </div>
        <div class="upload-points">
          <span>能力点数（每项 0–32，合计 66）</span>
          <div class="upload-points-grid">
            ${STAT_LABELS.map(
              (s) => `
              <div class="upload-point-row">
                <span class="upload-point-label">${s.zh}</span>
                <button type="button" class="upload-step" data-draft="${i}" data-step-points="${s.key}|-1" aria-label="${s.zh}减 1">−</button>
                <input type="number" min="0" max="32" step="1" inputmode="numeric"
                  data-draft="${i}" data-field="points.${s.key}" value="${d.points[s.key]}" />
                <button type="button" class="upload-step" data-draft="${i}" data-step-points="${s.key}|1" aria-label="${s.zh}加 1">＋</button>
              </div>`,
            ).join('')}
          </div>
          <div class="upload-points-presets">
            ${POINTS_PRESETS.map(
              (p, pi) => `<button type="button" class="secondary upload-preset" data-draft="${i}" data-preset="${pi}">${p.label}</button>`,
            ).join('')}
          </div>
          <span class="upload-points-sum" data-sum="${i}">合计：${sumPoints(d.points)}</span>
        </div>
        <div class="upload-moves">
          <span>招式（4 个）</span>
          <div class="upload-moves-grid">
            ${d.movesZh
              .map(
                (mv, mi) => `
              <input type="text" data-draft="${i}" data-field="movesZh.${mi}" value="${escapeHtml(mv)}" placeholder="招式 ${mi + 1}" />`,
              )
              .join('')}
          </div>
        </div>
        </div>
      </div>`,
      )
      .join('')
    // 折叠开关：只切本只的显隐，不重绘表单。
    body.querySelectorAll<HTMLButtonElement>('[data-collapse]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const i = Number(btn.dataset.collapse)
        collapsed[i] = !collapsed[i]
        const member = btn.closest('.upload-member')
        const memberBody = member?.querySelector('.upload-member-body') as HTMLElement | null
        if (memberBody) memberBody.hidden = collapsed[i]
        btn.setAttribute('aria-expanded', collapsed[i] ? 'false' : 'true')
        const chev = btn.querySelector('.upload-member-chev')
        if (chev) chev.textContent = collapsed[i] ? '›' : '⌄'
      })
    })
    // 队员头的名字随宝可梦名输入同步（折叠时也能认出是哪只）。
    const syncMemberHead = (i: number) => {
      const nameEl = body.querySelector(`[data-member-name="${i}"]`)
      const zh = formDrafts[i].speciesZh.trim()
      if (nameEl) nameEl.textContent = zh ? `第 ${i + 1} 只 · ${zh}` : `第 ${i + 1} 只`
    }
    body.querySelectorAll<HTMLInputElement>('input[data-draft]').forEach((input) => {
      input.addEventListener('input', () => {
        const i = Number(input.dataset.draft)
        const field = input.dataset.field ?? ''
        const draft = formDrafts[i]
        if (field.startsWith('points.')) {
          const key = field.slice('points.'.length) as keyof EffortPoints
          draft.points[key] = Math.trunc(Number(input.value) || 0)
          const sumEl = body.querySelector(`[data-sum="${i}"]`)
          if (sumEl) sumEl.textContent = `合计：${sumPoints(draft.points)}`
        } else if (field.startsWith('movesZh.')) {
          draft.movesZh[Number(field.slice('movesZh.'.length))] = input.value
        } else if (field === 'isMega') {
          draft.isMega = input.checked
        } else if (field === 'speciesZh' || field === 'speciesEn' || field === 'itemZh' || field === 'abilityZh' || field === 'natureZh') {
          draft[field] = input.value
          if (field === 'speciesZh') syncMemberHead(i)
        }
      })
    })
    // 能力点数步进器：只改本项输入框 + 合计，不重绘表单；单项 32、合计 66 到顶不再加。
    body.querySelectorAll<HTMLButtonElement>('[data-step-points]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const i = Number(btn.dataset.draft)
        const [key, d] = (btn.dataset.stepPoints ?? '').split('|') as [
          keyof EffortPoints,
          string,
        ]
        const delta = Number(d)
        const draft = formDrafts[i]
        const next = draft.points[key] + delta
        if (next < 0 || next > 32) return
        if (delta > 0 && sumPoints(draft.points) >= 66) return
        draft.points[key] = next
        const input = body.querySelector<HTMLInputElement>(
          `input[data-draft="${i}"][data-field="points.${key}"]`,
        )
        if (input) input.value = String(next)
        const sumEl = body.querySelector(`[data-sum="${i}"]`)
        if (sumEl) sumEl.textContent = `合计：${sumPoints(draft.points)}`
      })
    })
    // 常用分配一键套用：与队员编辑器同一份预设；只更新本只的六项输入框 + 合计。
    body.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const i = Number(btn.dataset.draft)
        const preset = POINTS_PRESETS[Number(btn.dataset.preset)]
        if (!preset) return
        formDrafts[i].points = { ...preset.points }
        for (const s of STAT_LABELS) {
          const input = body.querySelector<HTMLInputElement>(
            `input[data-draft="${i}"][data-field="points.${s.key}"]`,
          )
          if (input) input.value = String(preset.points[s.key])
        }
        const sumEl = body.querySelector(`[data-sum="${i}"]`)
        if (sumEl) sumEl.textContent = `合计：${sumPoints(formDrafts[i].points)}`
      })
    })

    /* 宝可梦中文名联想：与图鉴/计算器同一套规则（前缀 > 连续包含 > 跳字子序列）。 */
    body.querySelectorAll<HTMLInputElement>('input[data-field="speciesZh"]').forEach((input) => {
      const i = Number(input.dataset.draft)
      const draft = formDrafts[i]
      const label = input.closest('label') as HTMLElement | null
      if (!label) return
      label.style.position = 'relative'
      const box = document.createElement('div')
      box.className = 'upload-suggest'
      box.hidden = true
      label.appendChild(box)
      let timer: number | undefined
      let blurTimer: number | undefined
      /** 当前查询串（含组字中拼回的完整串）：结果回来后拿它判旧，
       * 组字中 value 与查询串不一致（安卓 value 缺组字段），不能拿 value 判。 */
      let liveQuery = ''
      async function fetchSuggest(q: string): Promise<void> {
        // 先等种子中文名就绪再搜，否则全量名表还没并入、联想会漏中文名。
        await loadSeedNames()
        const results = await searchSpeciesCandidates(q, 30)
        if (liveQuery !== q) return
        if (results.length === 0) {
          box.hidden = true
          box.innerHTML = ''
          return
        }
        box.innerHTML = results
          .map(
            (r) =>
              `<button type="button" data-zh="${escapeHtml(r.nameZh ?? '')}" data-en="${escapeHtml(r.nameEn)}">${escapeHtml(r.nameZh ?? r.nameEn)} <span class="upload-suggest-en">${escapeHtml(r.nameEn)}</span></button>`,
          )
          .join('')
        box.hidden = false
        box.querySelectorAll<HTMLButtonElement>('button').forEach((btn) => {
          btn.addEventListener('click', () => {
            const zh = btn.dataset.zh || btn.dataset.en || ''
            const en = btn.dataset.en || ''
            draft.speciesZh = zh
            draft.speciesEn = en
            input.value = zh
            syncMemberHead(i)
            const enInput = body.querySelector<HTMLInputElement>(
              `input[data-draft="${i}"][data-field="speciesEn"]`,
            )
            if (enInput) enInput.value = en
            box.hidden = true
            box.innerHTML = ''
          })
        })
      }
      // 组字感知：安卓组字中 value 缺拼音段、iOS 组字段与已提交汉字
      // 要拼回完整串（「拉帝ya」）再搜，与图鉴/计算器同一套。
      bindComposingSearch(input, (raw) => {
        window.clearTimeout(timer)
        const q = raw.trim()
        liveQuery = q
        if (!q) {
          box.hidden = true
          box.innerHTML = ''
          return
        }
        timer = window.setTimeout(() => {
          void fetchSuggest(q)
        }, 150)
      })
      input.addEventListener('focus', () => {
        window.clearTimeout(blurTimer)
        const q = input.value.trim()
        if (!q) return
        liveQuery = q
        void fetchSuggest(q)
      })
      input.addEventListener('blur', () => {
        window.clearTimeout(blurTimer)
        blurTimer = window.setTimeout(() => {
          box.hidden = true
        }, 150)
      })
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') box.hidden = true
      })
    })
  }

  function currentDrafts(): MemberDraft[] {
    return mode === 'paste' ? pasteDrafts : formDrafts
  }

  el.querySelectorAll('.upload-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      el.querySelectorAll('.upload-mode-btn').forEach((b) => b.classList.remove('active'))
      btn.classList.add('active')
      mode = (btn as HTMLElement).dataset.mode === 'form' ? 'form' : 'paste'
      showErrors([])
      showResult('')
      if (mode === 'paste') renderPasteMode()
      else renderFormMode()
    })
  })

  const close = () => opts.onCancel?.()
  el.querySelector('.upload-back')?.addEventListener('click', close)
  el.querySelector('.upload-cancel')?.addEventListener('click', close)

  submitBtn.addEventListener('click', async () => {
    showErrors([])
    showResult('')
    const drafts = currentDrafts()
    if (mode === 'paste' && drafts.length !== 6) {
      showErrors(['请先点击“解析配置”，确认解析出 6 只宝可梦再发布'])
      return
    }
    const errors = validateDrafts(drafts)
    if (errors.length > 0) {
      showErrors(errors)
      return
    }
    const members = drafts.map(draftToMember) as [
      TeamMember,
      TeamMember,
      TeamMember,
      TeamMember,
      TeamMember,
      TeamMember,
    ]
    const title =
      titleInput.value.trim() || members.map((m) => m.speciesZh).join('、')
    const team: UserTeam = {
      id: `user-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      title,
      format: (formatSelect.value === 'single' ? 'single' : 'double') as 'double' | 'single',
      source: 'user',
      ...(rentalInput.value.trim() ? { rentalCode: rentalInput.value.trim() } : {}),
      members,
      updatedAt: new Date().toISOString(),
    }
    submitBtn.disabled = true
    submitBtn.textContent = '发布中……'
    try {
      if (cloudConfigured) {
        try {
          await submitUserTeam(team)
          saveLocalUserTeam(team)
          showResult('<p class="upload-ok">发布成功：已同步到云端，公开可见。</p>')
        } catch (e) {
          saveLocalUserTeam(team)
          showResult(
            `<p class="upload-warn">云端同步失败，已仅保存在本机（${escapeHtml(e instanceof Error ? e.message : String(e))}）。请稍后再试同步。</p>`,
          )
        }
      } else {
        saveLocalUserTeam(team)
        showResult(
          '<p class="upload-warn">已保存到本机。云端同步未配置，当前仅保存在本机，其他设备看不到这支队伍。</p>',
        )
      }
      opts.onDone?.(team)
    } finally {
      submitBtn.disabled = false
      submitBtn.textContent = '发布队伍'
    }
  })

  renderPasteMode()
}

function sumPoints(p: EffortPoints): number {
  return STAT_LABELS.reduce((sum, s) => sum + p[s.key], 0)
}

function renderDraftPreview(drafts: MemberDraft[]): string {
  return `
    <div class="upload-preview-list">
      ${drafts
        .map((d, i) => {
          const moves = cleanMoves(d.movesZh).join(' / ') || '（无招式）'
          const points = STAT_LABELS.filter((s) => d.points[s.key] > 0)
            .map((s) => `${s.zh}${d.points[s.key]}`)
            .join(' ')
          return `<div class="upload-preview-item"><strong>${i + 1}. ${escapeHtml(d.speciesZh)}</strong>
            <span>${escapeHtml(d.itemZh || '无道具')} · ${escapeHtml(d.abilityZh || '—')} · ${escapeHtml(d.natureZh || '—')}</span>
            <span>${escapeHtml(points || '能力点数未填')}（合计 ${sumPoints(d.points)}）</span>
            <span>${escapeHtml(moves)}</span></div>`
        })
        .join('')}
    </div>
  `
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
