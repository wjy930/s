#!/usr/bin/env node
/**
 * 同步物种名归一化回归测试（灰球种子缺口修复，2026-12-11）：
 * 从 scripts/sync-data.mjs 里抽出 normalizeSpeciesEn / parseForm 及
 * 其依赖常量（源码原样 eval，不是复制品），验证：
 * 1. 脏写法归一化："Tatsugiri（Stretchy Form Tatsugiri）"→"Tatsugiri (Stretchy)"、
 *    "缠红鹤"→"Flamigo"（中→英表用真实种子 names.json 由抽出的 loader 建）；
 * 2. 其余写法一律不动（Mega/性别/洗翠/连字符形态等回归）；
 * 3. 归一化后的立绘键在种子立绘表里真实存在（App 里不再是灰球）；
 * 4. 全种子爆破半径：当前 teams.json 里只有那 2 个脏键会被改动。
 *
 * 用法：node verify/sync-species-norm.test.mjs（失败时 exit 1）
 */
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const seedDir = join(root, 'src', 'data', 'seed')
const scriptSrc = await readFile(join(root, 'scripts', 'sync-data.mjs'), 'utf8')

/** 从源码里抽出一段声明（函数/对象/集合），按配对括号截取。 */
function extract(src, startMarker) {
  const start = src.indexOf(startMarker)
  if (start < 0) throw new Error(`找不到：${startMarker}`)
  const openIdx = Math.min(
    ...['{', '['].map((c) => {
      const i = src.indexOf(c, start)
      return i < 0 ? Infinity : i
    }),
  )
  if (!Number.isFinite(openIdx)) throw new Error(`无括号：${startMarker}`)
  const open = src[openIdx]
  const close = open === '{' ? '}' : ']'
  let depth = 0
  for (let j = openIdx; j < src.length; j++) {
    if (src[j] === open) depth++
    else if (src[j] === close) {
      depth--
      if (depth === 0) {
        // 收尾：new Set([...]) 这类调用的右括号也一并带上。
        let end = j + 1
        while (src[end] === ')') end++
        return src.slice(start, end)
      }
    }
  }
  throw new Error(`括号未闭合：${startMarker}`)
}

const bundle = [
  extract(scriptSrc, 'const FORM_SUFFIX_ZH = {'),
  extract(scriptSrc, 'const HISUI_ONLY = new Set('),
  'let speciesNameTables = null;',
  extract(scriptSrc, 'async function loadSpeciesNameTables()'),
  extract(scriptSrc, 'function normalizeSpeciesEn(raw, tables)'),
  extract(scriptSrc, 'function parseForm(speciesEnRaw)'),
  'return { loadSpeciesNameTables, normalizeSpeciesEn, parseForm };',
].join('\n')

const { loadSpeciesNameTables, normalizeSpeciesEn, parseForm } = new Function(
  'seedDir',
  'readFile',
  'join',
  'console',
  bundle,
)(seedDir, readFile, join, console)

let failures = 0
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) {
    failures++
    console.error(`FAIL ${name}\n  实际：${JSON.stringify(actual)}\n  期望：${JSON.stringify(expected)}`)
  } else {
    console.log(`ok ${name}`)
  }
}

const tables = await loadSpeciesNameTables()
const zhToEn = tables.zhToEn
check('loader: 缠红鹤→Flamigo', zhToEn.get('缠红鹤'), 'Flamigo')
check('loader: 风速狗→Arcanine（基础形态）', zhToEn.get('风速狗'), 'Arcanine')
check('loader: enNames 含 Absol/Steelix', tables.enNames.has('Absol') && tables.enNames.has('Steelix'), true)

// --- 归一化 ---
check('Mega AbsolZ', normalizeSpeciesEn('Mega AbsolZ', tables), 'Mega Absol Z')
check('Mega GarchompZ', normalizeSpeciesEn('Mega GarchompZ', tables), 'Mega Garchomp Z')
check('Mega Steelix 不动（小写 x + 剥后不是物种）', normalizeSpeciesEn('Mega Steelix', tables), 'Mega Steelix')
check('Mega Gengar 不动', normalizeSpeciesEn('Mega Gengar', tables), 'Mega Gengar')
check(
  'Tatsugiri（Stretchy Form Tatsugiri）',
  normalizeSpeciesEn('Tatsugiri（Stretchy Form Tatsugiri）', tables),
  'Tatsugiri (Stretchy)',
)
check(
  'Tatsugiri (Stretchy Form)',
  normalizeSpeciesEn('Tatsugiri (Stretchy Form)', tables),
  'Tatsugiri (Stretchy)',
)
check('缠红鹤', normalizeSpeciesEn('缠红鹤', tables), 'Flamigo')
check('不存在的中文名原样保留', normalizeSpeciesEn('不存在的中文名', tables), '不存在的中文名')
check('Tatsugiri Stretchy 不动', normalizeSpeciesEn('Tatsugiri Stretchy', tables), 'Tatsugiri Stretchy')
check('Tatsugiri (Stretchy) 不动', normalizeSpeciesEn('Tatsugiri (Stretchy)', tables), 'Tatsugiri (Stretchy)')
check('Basculegion (Male) 不动', normalizeSpeciesEn('Basculegion (Male)', tables), 'Basculegion (Male)')
check(
  'Ogerpon (Wellspring Mask) 不动',
  normalizeSpeciesEn('Ogerpon (Wellspring Mask)', tables),
  'Ogerpon (Wellspring Mask)',
)
check('Mega Charizard Y 不动', normalizeSpeciesEn('Mega Charizard Y', tables), 'Mega Charizard Y')

// --- 归一化 + parseForm 联合 ---
check('parseForm: 伸缩米立龙', parseForm(normalizeSpeciesEn('Tatsugiri（Stretchy Form Tatsugiri）', tables)), {
  speciesEn: 'Tatsugiri (Stretchy)',
  form: undefined,
  isMega: false,
})
check('parseForm: 缠红鹤', parseForm(normalizeSpeciesEn('缠红鹤', tables)), {
  speciesEn: 'Flamigo',
  form: undefined,
  isMega: false,
})
check('parseForm: Mega AbsolZ', parseForm(normalizeSpeciesEn('Mega AbsolZ', tables)), {
  speciesEn: 'Absol',
  form: '超级进化Z',
  isMega: true,
})
check('parseForm 回归: Mega Charizard Y', parseForm('Mega Charizard Y'), {
  speciesEn: 'Charizard',
  form: '超级进化Y',
  isMega: true,
})
check('parseForm 回归: Basculegion (Male)', parseForm('Basculegion (Male)'), {
  speciesEn: 'Basculegion',
  form: '雄性',
  isMega: false,
})
check('parseForm 回归: Charizard-Mega-Y', parseForm('Charizard-Mega-Y'), {
  speciesEn: 'Charizard',
  form: '超级进化Y',
  isMega: true,
})
check('parseForm 回归: Sneasler 洗翠', parseForm('Sneasler'), {
  speciesEn: 'Sneasler',
  form: '洗翠的样子',
  isMega: false,
})
check('parseForm 回归: Ninetales (Alola)', parseForm('Ninetales (Alola)'), {
  speciesEn: 'Ninetales (Alola)',
  form: undefined,
  isMega: false,
})

// --- 归一化后的立绘键真实存在（App 先查精确键、再查归一化别名索引，
// 与 src/lib/api.ts 的 getSeedSpriteUrl / getSeedSpriteFallback 一致）---
const sprites = JSON.parse(await readFile(join(seedDir, 'sprites.json'), 'utf8'))
const fallbacks = JSON.parse(await readFile(join(seedDir, 'sprite-fallbacks.json'), 'utf8'))
const normSpecies = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '')
const normKey = (speciesEn, form = '') => `${normSpecies(speciesEn)}|${form}`
function buildNormIndex(map) {
  const idx = new Map()
  const conflicted = new Set()
  for (const [k, v] of Object.entries(map)) {
    const [sp, f] = k.split('|')
    const nk = normKey(sp, f === '' ? '' : f)
    if (conflicted.has(nk)) continue
    if (!idx.has(nk)) idx.set(nk, v)
    else if (idx.get(nk) !== v) {
      idx.delete(nk)
      conflicted.add(nk)
    }
  }
  return idx
}
const spritesNorm = buildNormIndex(sprites)
const fallbacksNorm = buildNormIndex(fallbacks)
const hasSprite = (k) => Boolean(sprites[k] ?? spritesNorm.get(normKey(...k.split('|'))))
const hasFallback = (k) => Boolean(fallbacks[k] ?? fallbacksNorm.get(normKey(...k.split('|'))))
check('立绘键 Tatsugiri (Stretchy)|', hasSprite('Tatsugiri (Stretchy)|'), true)
check('立绘键 Flamigo|', hasSprite('Flamigo|'), true)
check('立绘键 Absol|超级进化Z', hasSprite('Absol|超级进化Z'), true)
check('回落键 Tatsugiri (Stretchy)|（归一化命中）', hasFallback('Tatsugiri (Stretchy)|'), true)
check('回落键 Flamigo|', hasFallback('Flamigo|'), true)
check('回落键 Absol|超级进化Z', hasFallback('Absol|超级进化Z'), true)

// --- 全种子爆破半径：只有那 2 个脏键会被改动 ---
const teams = JSON.parse(await readFile(join(seedDir, 'teams.json'), 'utf8'))
const changed = new Map()
for (const t of teams) {
  for (const m of t.members) {
    const raw = m.speciesEn ?? ''
    const cleaned = normalizeSpeciesEn(raw, tables)
    if (cleaned !== raw) {
      const k = `${raw} → ${cleaned}`
      changed.set(k, (changed.get(k) ?? 0) + 1)
    }
  }
}
console.log('全种子会被改动的物种写法：', [...changed.entries()])
check('爆破半径', [...changed.entries()].sort(), [
  ['Tatsugiri（Stretchy Form Tatsugiri） → Tatsugiri (Stretchy)', 1],
  ['缠红鹤 → Flamigo', 2],
])

if (failures > 0) {
  console.error(`\n${failures} 项失败`)
  process.exit(1)
}
console.log('\n全部通过')
