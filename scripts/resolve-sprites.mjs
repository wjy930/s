#!/usr/bin/env node
/**
 * 精灵图解析脚本 — 构建时把种子队伍里每个成员（宝可梦+形态）解析为
 * PokeAPI 精灵图地址，写入 src/data/seed/sprites.json，供队伍卡片
 * 展示 52px 精灵图（与空间一致）。解析不到的成员不编造地址，
 * 运行时回落为纯文字 chips。
 *
 * 解析规则：
 *  - 基础形态：names.json 的 id → https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/{id}.png（不发请求）
 *  - 形态：洗翠 -hisui；超级进化X/Y/Z -mega-x/-mega-y/-mega-z；超级进化 -mega；
 *    雌性 -female/-f；雄性 -male/-m。逐个候选调 PokeAPI /pokemon/{slug} 验证，
 *    200 取 sprites.front_default，全部 404 则回落基础形态图。
 *  - 并发 4，带 _sprite-cache.json 增量缓存；失败的 slug 下次重跑时重试。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const seedDir = join(root, 'src', 'data', 'seed')
const SPRITE_BASE = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon'
const POKEAPI = 'https://pokeapi.co/api/v2/pokemon'

const FORM_SUFFIXES = {
  '': [],
  '洗翠的样子': ['-hisui'],
  '超级进化X': ['-mega-x'],
  '超级进化Y': ['-mega-y'],
  '超级进化Z': ['-mega-z'],
  '超级进化': ['-mega'],
  '雌性': ['-female', '-f'],
  '雄性': ['-male', '-m'],
}

function slugify(nameEn) {
  return nameEn
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

// 特殊形态：PokeAPI slug 与直译不一致的单独映射。
const SPECIAL_SLUGS = {
  'nidoran♀': 'nidoran-f',
  'nidoran♂': 'nidoran-m',
  'tauros (paldea-combat)': 'tauros-paldea-combat-breed',
  'tauros (paldea-blaze)': 'tauros-paldea-blaze-breed',
  'tauros (paldea-aqua)': 'tauros-paldea-aqua-breed',
  // Maushold 在 PokeAPI 没有裸名条目，只有两个形态（默认四只家庭）。
  'maushold': 'maushold-family-of-four',
}

/**
 * 取 PokeAPI /pokemon/{slug}。
 * 返回 null = HTTP 非 200（404 等，确定不存在，可缓存）；
 * 网络异常时抛错（不缓存，下次重跑可重试）。
 */
async function fetchJson(url, timeoutMs = 15000) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: ctrl.signal })
    if (!res.ok) return null
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

const teams = JSON.parse(await readFile(join(seedDir, 'teams.json'), 'utf8'))
const names = JSON.parse(await readFile(join(seedDir, 'names.json'), 'utf8'))
const slugByName = new Map()
const idByName = new Map()
for (const p of names.pokemon ?? []) {
  slugByName.set(p.nameEn.toLowerCase(), p.slug)
  idByName.set(p.nameEn.toLowerCase(), p.id)
}

let cache = {}
try {
  cache = JSON.parse(await readFile(join(seedDir, '_sprite-cache.json'), 'utf8'))
} catch {
  cache = {}
}

const pairs = new Map() // "speciesEn|form" -> { speciesEn, form }
for (const team of teams) {
  for (const m of team.members) {
    const key = `${m.speciesEn}|${m.form ?? ''}`
    if (!pairs.has(key)) pairs.set(key, { speciesEn: m.speciesEn, form: m.form ?? '' })
  }
}
console.log(`[resolve-sprites] distinct members: ${pairs.size}`)

const out = {}
const missing = []
const jobs = [...pairs.entries()]

async function resolveOne([key, { speciesEn, form }]) {
  const lower = speciesEn.toLowerCase()
  const slug = SPECIAL_SLUGS[lower] ?? slugByName.get(lower) ?? slugify(speciesEn)
  const baseId = idByName.get(lower)
  const baseSprite = baseId ? `${SPRITE_BASE}/${baseId}.png` : null
  const suffixes = FORM_SUFFIXES[form] ?? []
  for (const suffix of suffixes) {
    const candidate = slug + suffix
    if (candidate in cache) {
      if (cache[candidate]) {
        out[key] = cache[candidate]
        return
      }
      continue
    }
    let data
    try {
      data = await fetchJson(`${POKEAPI}/${candidate}`)
    } catch {
      continue // 网络异常：不缓存，下次重跑重试
    }
    const sprite = data?.sprites?.front_default ?? null
    cache[candidate] = sprite
    if (sprite) {
      out[key] = sprite
      return
    }
  }
  if (baseSprite) {
    out[key] = baseSprite
    return
  }
  // 基础形态也不在 names.json 里：直接按 slug 取一次。
  if (slug in cache) {
    if (cache[slug]) out[key] = cache[slug]
    else missing.push(key)
    return
  }
  let data
  try {
    data = await fetchJson(`${POKEAPI}/${slug}`)
  } catch {
    missing.push(key)
    return
  }
  const sprite = data?.sprites?.front_default ?? null
  cache[slug] = sprite
  if (sprite) out[key] = sprite
  else missing.push(key)
}

// 并发 4。
const CONCURRENCY = 4
for (let i = 0; i < jobs.length; i += CONCURRENCY) {
  const batch = jobs.slice(i, i + CONCURRENCY)
  await Promise.all(batch.map(resolveOne))
  if ((i + CONCURRENCY) % 40 === 0 || i + CONCURRENCY >= jobs.length) {
    console.log(`[resolve-sprites] ${Math.min(i + CONCURRENCY, jobs.length)}/${jobs.length} resolved=${Object.keys(out).length} missing=${missing.length}`)
  }
}

await mkdir(seedDir, { recursive: true })
await writeFile(join(seedDir, 'sprites.json'), JSON.stringify(out, null, 0) + '\n', 'utf8')
await writeFile(join(seedDir, '_sprite-cache.json'), JSON.stringify(cache, null, 0) + '\n', 'utf8')
await writeFile(
  join(seedDir, '_sprite-status.json'),
  JSON.stringify(
    { generatedAt: new Date().toISOString(), resolved: Object.keys(out).length, total: pairs.size, missing },
    null, 2,
  ) + '\n',
  'utf8',
)
console.log(`[resolve-sprites] done: resolved ${Object.keys(out).length}/${pairs.size}, missing ${missing.length}`)
if (missing.length) console.log('[resolve-sprites] missing:', missing.join(', '))
