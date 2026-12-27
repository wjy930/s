// 宝冠军招式数值套用：把种子招式表（PokeAPI 主系列数值）里宝冠军可用招式
// 的威力/命中/PP/优先度/属性/类别/追加效果概率，换成宝冠军自己的数值。
//
// 双源交叉核对（2026-12-27 首跑）：
// - Serebii 宝冠军可用招式全表（522 招，含 PP 8/12/16/20 标度、威力、命中、
//   属性/类别图标）：https://www.serebii.net/pokemonchampions/moves.shtml
//   （robots.txt 只禁 /hidden/ranch/ 与 /crossword/，本页允许抓取）
// - Showdown champions mod（data/moves.ts + data/mods/champions/moves.ts）：
//   优先度、追加效果概率，及威力/命中/属性/类别的第二来源。
// 两源威力/命中/属性/类别逐招比对，不一致直接报错停跑（唯一已知口径差：
// 捏碎 Crush Grip / 硬压 Hard Press 可变威力，Serebii 列上限 120/100，
// Showdown basePower 0；种子保留 power=null 并记 powerCap 上限）。
//
// 覆盖边界：只套 Serebii 全表 522 招；其余种子招式（主系列图鉴用）不动。
// 效果文本：数值型改动靠字段本身显示；效果机制改了的招式在 EFFECT_OVERRIDES
// 里给宝冠军口径中文说明（依据 Serebii updatedattacks + Showdown mod 核对）。
// 用法：node scripts/apply-champions-move-values.mjs [--dry-run]
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.dirname(fileURLToPath(import.meta.url)) + '/..'
const dryRun = process.argv.includes('--dry-run')
const UA = { 'User-Agent': 'baoguanjun-gen/1.0' }

async function fetchText(url) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url, { headers: UA })
    if (r.ok) return r.text()
    if (i === 2) throw new Error(`拉取失败 HTTP ${r.status} ${url}`)
    await new Promise((res) => setTimeout(res, 1500))
  }
}

// --- Serebii 全表 ---
const serebiiHtml = await fetchText('https://www.serebii.net/pokemonchampions/moves.shtml')
const serebii = {}
for (const m of serebiiHtml.matchAll(
  /<a href="\/attackdex-champions\/([a-z0-9'-]+)\.shtml">([^<]+)<\/a>\s*<\/td>\s*<td class="cen">\s*<img src="\/pokedex-bw\/type\/([a-z]+)\.gif">\s*<\/td>\s*<td class="cen">\s*<img src="\/pokedex-bw\/type\/(physical|special|other)\.png">\s*<\/td>\s*<td class="cen">\s*(\d+)\s*<\/td>\s*<td class="cen">\s*(--|\d+)\s*<\/td>\s*<td class="cen">\s*(\d+)\s*<\/td>/g,
)) {
  serebii[m[1].replace(/[-']/g, '')] = {
    name: m[2],
    type: m[3],
    category: m[4] === 'other' ? 'status' : m[4],
    pp: +m[5],
    power: m[6] === '--' ? null : +m[6],
    accuracy: +m[7] === 101 ? null : +m[7], // 101 = 必中/无命中判定
  }
}
if (Object.keys(serebii).length < 500) throw new Error(`Serebii 解析招式数异常：${Object.keys(serebii).length}`)

// --- Showdown base + champions mod ---
function entries(text) {
  const out = {}
  let cur = null
  let buf = []
  const flush = () => { if (cur) out[cur] = buf.join('\n') }
  for (const line of text.split('\n')) {
    const m = line.match(/^\t([a-z0-9]+): \{$/)
    if (m) { flush(); cur = m[1]; buf = [line] } else if (cur) buf.push(line)
  }
  flush()
  return out
}
function fields(body) {
  const f = {}
  const get = (re) => body.match(re)?.[1]
  f.accuracy = get(/^\t\taccuracy: (true|\d+),/m)
  f.basePower = get(/^\t\tbasePower: (\d+),/m)
  f.pp = get(/^\t\tpp: (\d+),/m)
  f.priority = get(/^\t\tpriority: (-?\d+),/m)
  f.type = get(/^\t\ttype: "([^"]+)",/m)
  f.category = get(/^\t\tcategory: "([^"]+)",/m)
  const secs = []
  for (const m of body.matchAll(/secondary: \{([^}]*)\}|secondaries: \[([\s\S]*?)\n\t\t\],/g)) {
    secs.push(...[...(m[1] ?? m[2]).matchAll(/chance: (\d+)/g)].map((x) => +x[1]))
  }
  if (secs.length) f.secondaryChances = secs
  if (/secondary: (?:null|undefined)/.test(body)) f.secondaryChances = []
  return f
}
const sdBase = entries(await fetchText('https://raw.githubusercontent.com/smogon/pokemon-showdown/master/data/moves.ts'))
const sdChamp = entries(await fetchText('https://raw.githubusercontent.com/smogon/pokemon-showdown/master/data/mods/champions/moves.ts'))
const showdown = {}
for (const [k, body] of Object.entries(sdBase)) showdown[k] = fields(body)
for (const [k, body] of Object.entries(sdChamp)) {
  const o = fields(body)
  if (!showdown[k]) { showdown[k] = o; continue }
  for (const [fk, fv] of Object.entries(o)) if (fv !== undefined) showdown[k][fk] = fv
}

// --- 双源交叉核对 ---
const POWER_CAP = { crushgrip: 120, hardpress: 100 } // 可变威力上限（Serebii 口径）
const mismatches = []
for (const [k, s] of Object.entries(serebii)) {
  const m = showdown[k]
  if (!m) { mismatches.push(`${k}: Showdown 无此招`); continue }
  const mp = +m.basePower === 0 ? null : +m.basePower
  const ma = m.accuracy === 'true' ? null : +m.accuracy
  if (mp !== s.power && !(k in POWER_CAP && mp === null && s.power === POWER_CAP[k]))
    mismatches.push(`${k}: 威力 Showdown ${mp} vs Serebii ${s.power}`)
  if (ma !== s.accuracy) mismatches.push(`${k}: 命中 Showdown ${ma} vs Serebii ${s.accuracy}`)
  if (m.type?.toLowerCase() !== s.type) mismatches.push(`${k}: 属性 Showdown ${m.type} vs Serebii ${s.type}`)
  if (m.category?.toLowerCase() !== s.category) mismatches.push(`${k}: 类别 Showdown ${m.category} vs Serebii ${s.category}`)
}
if (mismatches.length) throw new Error(`双源不一致 ${mismatches.length} 处，先核清再套：\n${mismatches.join('\n')}`)
console.log(`[champions-values] 双源交叉核对通过：Serebii ${Object.keys(serebii).length} 招`)

// --- 效果机制改动（宝冠军口径中文说明 + 结构化字段修正） ---
// 依据：Serebii updatedattacks 效果微调段 + Showdown champions mod 覆盖逐条核对。
const EFFECT_OVERRIDES = {
  'rock-slide': '将大岩石猛烈地撞向对手进行攻击。有20%的几率使对手畏缩。',
  'iron-head': '用钢铁般坚硬的头部进行攻击。有20%的几率使对手畏缩。',
  'moonblast': '借用月亮的力量攻击对手。有10%的几率降低对手的特攻。',
  'dire-claw': '以破灭之爪进行攻击。有30%的几率使对手陷入中毒、麻痹、睡眠之中的一种状态。',
  'freeze-dry': '急剧冷冻对手进行攻击。对于水属性宝可梦也是效果绝佳。',
  'make-it-rain': '扔出大量硬币攻击。自己的特攻会大幅降低，战斗后还可以拿到钱。',
  'toxic-thread': '将混有毒的丝吐向对手。使其中毒，从而大幅降低对手的速度。',
  'salt-cure': '使对手陷入盐腌状态，每回合给予对手最大ＨＰ的1/16伤害。对手为钢或水属性时，每回合给予1/8伤害。',
  'rage-fist': '将愤怒化为力量攻击。受到攻击的次数越多，招式的威力越高（最高350）。换下后威力重置。',
  'crush-grip': '用骇人的力量捏碎对手。对手剩余的ＨＰ越多，威力越大（最高120）。',
  'hard-press': '用手臂或钳子压迫对手。对手剩余的ＨＰ越多，威力越大（最高100）。',
  'dragon-cheer': '以龙的呼声鼓舞同伴，使其招式变得容易击中要害。对龙属性同伴效果更强。此招式为声音类招式。',
  'milk-drink': '回复ＨＰ。可以回复自己最大ＨＰ的一半，也可以指定同伴为目标回复其最大ＨＰ的一半，无视守住。',
}
const STAT_CHANGE_OVERRIDES = {
  'make-it-rain': [{ stat: 'special-attack', change: -2 }],
  'toxic-thread': [{ stat: 'speed', change: -2 }],
}

// --- 套到种子 ---
const seedPath = path.join(root, 'src/data/seed/move-details.json')
const seed = JSON.parse(readFileSync(seedPath, 'utf8'))
const byKey = {}
for (const [slug, v] of Object.entries(seed)) byKey[v.en.toLowerCase().replace(/[^a-z0-9]/g, '')] = slug

const audit = { power: [], accuracy: [], pp: [], type: [], category: [], priority: [], effect: [], secondary: [] }
let applied = 0
for (const [k, s] of Object.entries(serebii)) {
  const slug = byKey[k]
  if (!slug) throw new Error(`种子里没有招式 ${k}（${s.name}），先补种子`)
  const v = seed[slug]
  const m = showdown[k]
  const set = (field, auditField, newVal) => {
    const old = v[field] ?? null
    if (String(old) !== String(newVal ?? null)) audit[auditField].push({ key: k, zh: v.zh, from: old, to: newVal })
    v[field] = newVal
  }
  set('type', 'type', s.type)
  set('category', 'category', s.category)
  // 可变威力（种子 power null/0/1 且 Serebii 列上限）：保留 null，记 powerCap
  if (k in POWER_CAP) {
    if (v.powerCap !== POWER_CAP[k]) audit.power.push({ key: k, zh: v.zh, from: v.power, to: `可变（最高${POWER_CAP[k]}）` })
    v.power = null
    v.powerCap = POWER_CAP[k]
  } else if (v.power == null || v.power > 1 || s.power == null) {
    set('power', 'power', s.power)
    delete v.powerCap
  } else {
    // 种子 power 0/1 的可变威力招（复仇等）：Serebii 列 --，归一为 null
    set('power', 'power', s.power)
  }
  set('accuracy', 'accuracy', s.accuracy)
  set('pp', 'pp', s.pp)
  set('priority', 'priority', +(m.priority ?? 0))
  const secs = m.secondaryChances ?? []
  if (JSON.stringify(v.secondaryChances ?? []) !== JSON.stringify(secs))
    audit.secondary.push({ key: k, zh: v.zh, from: v.secondaryChances ?? null, to: secs })
  if (secs.length) v.secondaryChances = secs
  else delete v.secondaryChances
  if (EFFECT_OVERRIDES[slug] && v.effect !== EFFECT_OVERRIDES[slug]) {
    audit.effect.push({ key: k, zh: v.zh, from: v.effect, to: EFFECT_OVERRIDES[slug] })
    v.effect = EFFECT_OVERRIDES[slug]
    v.effectLang = 'zh'
  }
  if (STAT_CHANGE_OVERRIDES[slug]) v.statChanges = STAT_CHANGE_OVERRIDES[slug]
  applied++
}
const changedMoves = new Set(Object.values(audit).flat().map((x) => x.key)).size
console.log(`[champions-values] 套用 ${applied} 招，数值/说明有变化 ${changedMoves} 招`)
for (const [f, list] of Object.entries(audit)) console.log(`  ${f}: ${list.length}`)
if (!dryRun) {
  writeFileSync(seedPath, JSON.stringify(seed, null, 2) + '\n')
  writeFileSync('/tmp/champions-move-values-audit.json', JSON.stringify({ applied, changedMoves, audit }, null, 1))
  console.log('[champions-values] 已写种子，审计明细 /tmp/champions-move-values-audit.json')
} else {
  console.log('[champions-values] dry-run，未写文件')
  console.log(JSON.stringify(audit, null, 1))
}
