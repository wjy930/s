#!/usr/bin/env node
/**
 * 精灵图解析脚本 — 构建时把种子队伍里每个成员（宝可梦+形态）解析为
 * 宝冠军游戏立绘地址，写入 src/data/seed/sprites.json；同时按 names.json
 * 的榜单 slug 生成 src/data/seed/usage-sprites.json，供使用率页用。
 * 与空间一致：立绘来自 Pikalytics 宝冠军立绘 CDN；Pikalytics 没有的
 * 才回落 PokeAPI 经典像素图；解析不到的不编造地址，运行时回落纯文字。
 *
 * 解析规则（照搬空间服务端 spriteCandidates / spriteUrlFor）：
 *  - 候选 slug：英文名小写、`-` → `_`；超级进化 X/Y 再试 `_megax/_megay`；
 *    `_female/_male` 再试 `_f/_m`；结尾 `_f/_m/_female/_male` 去掉再试一次；
 *    floette_eternal 再试 floette_eternal_mega。
 *  - 每个候选逐个调 CDN（HEAD，405/501 时改 GET）验证，200 才采用；
 *    全部 404 回落 PokeAPI front_default。
 *  - 形态在 PokeAPI 里根本不存在的（如洗翠大狃拉的“洗翠的样子”），
 *    形态候选无意义，直接试基础形态立绘。
 *  - 并发 4，带 _sprite-cache.json 增量缓存（键带 pika:/poke: 前缀；
 *    旧版无前缀缓存迁移为 poke: 键）；404 记 null 不重复请求，
 *    网络异常不缓存，下次重跑重试。
 *  - 安全阀：网络异常超过 5 次，或解析数不足旧文件一半，直接报错退出
 *    且不写任何文件，避免把坏数据提交出去。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const seedDir = join(root, 'src', 'data', 'seed')
const SPRITE_BASE = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon'
const PIKA_BASE = 'https://cdn.pikalytics.com/images/championssprites'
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

/** 宝冠军立绘候选 slug（照搬空间 spriteCandidates，另补 _female→_f / _male→_m）。 */
function pikaCandidates(pokeSlug) {
  const u = pokeSlug.replace(/-/g, '_')
  const out = [u]
  const mega = u.replace(/_mega_x$/, '_megax').replace(/_mega_y$/, '_megay')
  if (mega !== u) out.push(mega)
  const abbr = u.replace(/_female$/, '_f').replace(/_male$/, '_m')
  if (abbr !== u) out.push(abbr)
  const stripped = u.replace(/_(f|m|female|male)$/, '')
  if (stripped !== u && !out.includes(stripped)) out.push(stripped)
  if (u === 'floette_eternal') out.push('floette_eternal_mega')
  return [...new Set(out)]
}

/**
 * 取 PokeAPI /pokemon/{slug}。
 * 返回 null = HTTP 非 200（404 等，确定不存在，可缓存）；
 * 网络异常时抛错（不缓存，下次重跑重试）。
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

/** URL 是否存在：HEAD 优先（405/501 时改 GET）；网络异常时抛错。 */
async function urlOk(url, timeoutMs = 15000) {
  for (const method of ['HEAD', 'GET']) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const res = await fetch(url, { method, signal: ctrl.signal })
      if (method === 'HEAD' && (res.status === 405 || res.status === 501)) continue
      return res.ok
    } finally {
      clearTimeout(timer)
    }
  }
  return false
}

const teams = JSON.parse(await readFile(join(seedDir, 'teams.json'), 'utf8'))
const names = JSON.parse(await readFile(join(seedDir, 'names.json'), 'utf8'))
const slugByName = new Map()
const idByName = new Map()
// 归一化键（只留小写字母数字）：来源里的物种写法不统一
// （"Tauros Paldea Aqua" / "Tauros (Paldea-Aqua)" / "Tauros-Paldea-Aqua"），
// 归一化后都能对上同一条。
const normKey = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '')
const slugByNameNorm = new Map()
const idByNameNorm = new Map()
const specialNorm = new Map()
for (const p of names.pokemon ?? []) {
  slugByName.set(p.nameEn.toLowerCase(), p.slug)
  idByName.set(p.nameEn.toLowerCase(), p.id)
  slugByNameNorm.set(normKey(p.nameEn), p.slug)
  idByNameNorm.set(normKey(p.nameEn), p.id)
}
for (const [k, v] of Object.entries(SPECIAL_SLUGS)) specialNorm.set(normKey(k), v)

let cache = {}
try {
  const raw = JSON.parse(await readFile(join(seedDir, '_sprite-cache.json'), 'utf8'))
  // 迁移旧版缓存：无前缀键是 PokeAPI slug → front_default，改为 poke: 键。
  for (const [k, v] of Object.entries(raw)) {
    if (k.startsWith('pika:') || k.startsWith('poke:')) cache[k] = v
    else cache[`poke:${k}`] = v
  }
} catch {
  cache = {}
}

let prevSpriteCount = 0
try {
  prevSpriteCount = Object.keys(
    JSON.parse(await readFile(join(seedDir, 'sprites.json'), 'utf8')),
  ).length
} catch {
  prevSpriteCount = 0
}

let netErrors = 0

/** PokeAPI /pokemon/{slug} 的 front_default（缓存 poke: 键；网络异常抛错）。 */
async function pokeFront(slug) {
  const key = `poke:${slug}`
  if (key in cache) return cache[key]
  const data = await fetchJson(`${POKEAPI}/${slug}`)
  const sprite = data?.sprites?.front_default ?? null
  cache[key] = sprite
  return sprite
}

/** 宝冠军立绘地址（缓存 pika: 键；全部候选 404 返回 null；网络异常抛错）。 */
async function pikaUrl(pokeSlug) {
  for (const cand of pikaCandidates(pokeSlug)) {
    const key = `pika:${cand}`
    if (key in cache) {
      if (cache[key]) return cache[key]
      continue
    }
    const ok = await urlOk(`${PIKA_BASE}/${cand}.png`)
    cache[key] = ok ? `${PIKA_BASE}/${cand}.png` : null
    if (ok) return cache[key]
  }
  return null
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

async function resolveOne([key, { speciesEn, form }]) {
  const lower = speciesEn.toLowerCase()
  const nk = normKey(speciesEn)
  const slug =
    specialNorm.get(nk) ??
    SPECIAL_SLUGS[lower] ??
    slugByName.get(lower) ??
    slugByNameNorm.get(nk) ??
    slugify(speciesEn)
  const baseId = idByName.get(lower) ?? idByNameNorm.get(nk)
  const baseSprite = baseId ? `${SPRITE_BASE}/${baseId}.png` : null
  const suffixes = FORM_SUFFIXES[form] ?? []
  for (const suffix of suffixes) {
    const pokeSlug = slug + suffix
    const front = await pokeFront(pokeSlug)
    if (!front) continue // 形态在 PokeAPI 里不存在，试下一个后缀
    const pika = await pikaUrl(pokeSlug)
    out[key] = pika ?? front
    return
  }
  // 无形态，或形态在 PokeAPI 里不存在（如洗翠大狃拉）：试基础形态立绘。
  const pika = await pikaUrl(slug)
  if (pika) {
    out[key] = pika
    return
  }
  // 形态 slug 与基础物种不同时（如帕底亚肯泰罗），先取形态自己的像素图，
  // 再回落基础形态图；裸物种直接取基础形态图。
  const front = await pokeFront(slug)
  if (front) {
    out[key] = front
    return
  }
  if (baseSprite) {
    out[key] = baseSprite
    return
  }
  missing.push(key)
}

/** 使用率页：按 names.json 的榜单 slug 解析；Pikalytics 没有的，
 *  先取形态自己的 PokeAPI 像素图（与空间回落一致），再回落基础形态像素图。 */
const usageOut = {}
const usagePixelFallback = []
async function resolveUsage(p) {
  const pika = await pikaUrl(p.slug)
  if (pika) {
    usageOut[p.slug] = pika
    return
  }
  const front = await pokeFront(p.slug)
  usageOut[p.slug] = front ?? `${SPRITE_BASE}/${p.id}.png`
  usagePixelFallback.push(p.slug)
}

// 并发 4。
const CONCURRENCY = 4
async function runJobs(jobs, fn, label) {
  for (let i = 0; i < jobs.length; i += CONCURRENCY) {
    const batch = jobs.slice(i, i + CONCURRENCY)
    await Promise.all(
      batch.map(async (job) => {
        try {
          await fn(job)
        } catch (e) {
          netErrors++
          console.error(`[resolve-sprites] 网络异常 ${label}:`, job, e instanceof Error ? e.message : e)
        }
      }),
    )
    if ((i + CONCURRENCY) % 40 === 0 || i + CONCURRENCY >= jobs.length) {
      console.log(
        `[resolve-sprites] ${label} ${Math.min(i + CONCURRENCY, jobs.length)}/${jobs.length} resolved=${Object.keys(out).length} usage=${Object.keys(usageOut).length} netErrors=${netErrors}`,
      )
    }
  }
}

await runJobs([...pairs.entries()], resolveOne, 'teams')
await runJobs(names.pokemon ?? [], resolveUsage, 'usage')

if (netErrors > 5) {
  console.error(`[resolve-sprites] 网络异常 ${netErrors} 次，疑似断网；不写文件，退出码 1。`)
  process.exit(1)
}
if (prevSpriteCount > 0 && Object.keys(out).length < prevSpriteCount * 0.5) {
  console.error(
    `[resolve-sprites] 解析数 ${Object.keys(out).length} 不足旧文件 ${prevSpriteCount} 的一半，疑似异常；不写文件，退出码 1。`,
  )
  process.exit(1)
}

const championsCount = Object.values(out).filter((u) => u.startsWith(PIKA_BASE)).length
const usageChampionsCount = Object.values(usageOut).filter((u) => u.startsWith(PIKA_BASE)).length

await mkdir(seedDir, { recursive: true })
await writeFile(join(seedDir, 'sprites.json'), JSON.stringify(out, null, 0) + '\n', 'utf8')
await writeFile(join(seedDir, 'usage-sprites.json'), JSON.stringify(usageOut, null, 0) + '\n', 'utf8')
await writeFile(join(seedDir, '_sprite-cache.json'), JSON.stringify(cache, null, 0) + '\n', 'utf8')
await writeFile(
  join(seedDir, '_sprite-status.json'),
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      resolved: Object.keys(out).length,
      total: pairs.size,
      missing,
      champions: championsCount,
      pixelFallback: Object.keys(out).length - championsCount,
      usageResolved: Object.keys(usageOut).length,
      usageChampions: usageChampionsCount,
      usagePixelFallback,
    },
    null,
    2,
  ) + '\n',
  'utf8',
)
console.log(
  `[resolve-sprites] done: teams ${Object.keys(out).length}/${pairs.size}（宝冠军立绘 ${championsCount}，像素回落 ${Object.keys(out).length - championsCount}）, missing ${missing.length}; usage ${Object.keys(usageOut).length}（立绘 ${usageChampionsCount}，像素回落 ${usagePixelFallback.length}）; netErrors ${netErrors}`,
)
if (missing.length) console.log('[resolve-sprites] missing:', missing.join(', '))
if (usagePixelFallback.length) console.log('[resolve-sprites] usage pixel fallback:', usagePixelFallback.join(', '))
