#!/usr/bin/env node
/**
 * 精灵图解析脚本 — 构建时把种子队伍里每个成员（宝可梦+形态）解析为
 * 宝冠军游戏立绘地址，写入 src/data/seed/sprites.json；同时按 names.json
 * 的榜单 slug 生成 src/data/seed/usage-sprites.json，供使用率页用。
 * 与空间一致：立绘来自 Pikalytics 宝冠军立绘 CDN；Pikalytics 没有的
 * 才回落 PokeAPI 官方原画；原画也没有的才回落 PokeAPI 经典像素图。
 * 回落链：Pikalytics（3D 立绘，体积小加载快）→ 官方原画 475px →
 * 96px 像素图（最后兜底）。
 * 保持 Pikalytics 优先的原因（用户定）：官方原画 475px、单张约 118KB，
 * 安卓 WebView 上加载很慢；3D 立绘体积小、加载快。需要回落的只是
 * 少数成员（个位数到十位数），不是图鉴网格 151 张齐下，且 SW 图片
 * 缓存第一次加载后就缓存，后续直接读缓存，所以回落到原画不冲突。
 * 一行里 2D 原画与 3D 立绘混排是已知取舍（用户认可：原画清晰、统一，
 * 比像素风好），不要为此再改回像素。
 *
 * 解析规则（照搬空间服务端 spriteCandidates / spriteUrlFor）：
 *  - 候选 slug：英文名小写、`-` → `_`；超级进化 X/Y 再试 `_megax/_megay`；
 *    `_female/_male` 再试 `_f/_m`；结尾 `_f/_m/_female/_male` 去掉再试一次；
 *    floette_eternal 再试 floette_eternal_mega。
 *  - 每个候选逐个调 CDN 验证，200 才采用；全部 404 回落 PokeAPI
 *    front_default。
 *  - Pikalytics 图必须够大才采用：只看 HTTP 200 不够——有的是 40×40
 *    小图（如巴布土拨 pawmot.png），放大到队伍卡片约 64px 格子就糊
 *    成像素风。下载后读 PNG IHDR 尺寸，任一边 < 96px 就当作缺失，
 *    回落 PokeAPI 官方原画（原画也没有才回落 96px 像素图）；尺寸记入
 *    缓存（pikaDim: 键），下次直接用，不重复下载。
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
const ARTWORK_BASE = 'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/other/official-artwork'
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
  // pokemonchamp.club 把超级进化列阵兵叫 "Phalanx"（"Mega Phalanx" 队，
  // 道具 Falinks Mega Stone、特性不服输、招式近身战/突袭/毒击/舍身冲撞，
  // 与列阵兵一致），PokeAPI 里没有这个名字，先纠成 falinks。
  'phalanx': 'falinks',
  // names.json 的榜单 slug 与 PokeAPI slug 不一致的（直译带连字符，
  // PokeAPI 用无连字符或 -breed/-plumage/-battle-bond 后缀）：
  // 查不到时 /pokemon/{slug} 直接 404，像素回落只能靠 baseSprite，
  // 原画回落更拿不到形态 id，所以必须先纠 slug。
  'sirfetch-d': 'sirfetchd',
  'farfetch-d': 'farfetchd',
  'greninja-bond': 'greninja-battle-bond',
  'maushold-four': 'maushold-family-of-four',
  'squawkabilly-yellow': 'squawkabilly-yellow-plumage',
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

/** Pikalytics 立绘最小边：任一边小于它就当作缺失，回落像素图。 */
const MIN_PIKA_DIM = 96
/** PNG 签名 + IHDR 宽高（大端 uint32，偏移 16/20）。 */
const PNG_SIG = '89504e470d0a1a0a'

/** 读 PNG 宽高；不是 PNG 或太短返回 null。 */
function pngDimensions(buf) {
  if (!buf || buf.length < 24) return null
  if (Buffer.from(buf.slice(0, 8)).toString('hex') !== PNG_SIG) return null
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) }
}

/**
 * 校验一张 Pikalytics 图：GET 下载后读尺寸。
 * 返回 { ok, dims }：ok = 200 且两边都 >= MIN_PIKA_DIM；
 * 网络异常时抛错（不缓存，下次重跑重试）；非 200 返回 { ok: false, dims: null }。
 */
async function checkPikaImage(url, timeoutMs = 15000) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: ctrl.signal })
    if (!res.ok) return { ok: false, dims: null }
    const buf = Buffer.from(await res.arrayBuffer())
    const dims = pngDimensions(buf)
    if (!dims) return { ok: false, dims: null }
    return { ok: dims.w >= MIN_PIKA_DIM && dims.h >= MIN_PIKA_DIM, dims }
  } finally {
    clearTimeout(timer)
  }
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
  // 迁移旧版缓存：无前缀键是 PokeAPI slug → front_default，改为 poke: 键；
  // 带冒号的命名空间键（pika: / poke: / pokeId: / pikaDim: / art:）原样保留。
  for (const [k, v] of Object.entries(raw)) {
    if (k.includes(':')) cache[k] = v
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
/** Pikalytics 图因尺寸不足被拒的候选（写进 _sprite-status.json 备查）。 */
const undersized = []
function noteUndersized(cand, dims) {
  if (dims && (dims.w < MIN_PIKA_DIM || dims.h < MIN_PIKA_DIM)) {
    undersized.push({ cand, w: dims.w, h: dims.h })
  }
}

/** PokeAPI /pokemon/{slug} 的 front_default（缓存 poke: 键；网络异常抛错）。 */
async function pokeFront(slug) {
  const key = `poke:${slug}`
  if (key in cache) return cache[key]
  const data = await fetchJson(`${POKEAPI}/${slug}`)
  const sprite = data?.sprites?.front_default ?? null
  cache[key] = sprite
  return sprite
}

/**
 * PokeAPI /pokemon/{slug} 的宝可梦 id（缓存 pokeId: 键；网络异常抛错）。
 * 形态 id 与基础物种不同（如喷火龙 Mega X 是 10034），官方原画回落
 * 必须用形态自己的 id 拼地址，不能拿基础 id。只在需要回落原画时调，
 * 平时不额外发请求。
 */
async function pokeId(slug) {
  const idKey = `pokeId:${slug}`
  if (idKey in cache) return cache[idKey]
  const data = await fetchJson(`${POKEAPI}/${slug}`)
  const id = data?.id ?? null
  cache[idKey] = id
  if (data && !(`poke:${slug}` in cache)) {
    cache[`poke:${slug}`] = data?.sprites?.front_default ?? null
  }
  return id
}

/**
 * 多形态物种的默认 variety 名（v1.3.3）：裸物种名在 /pokemon/ 里经常
 * 不存在——默认 variety 的名字带后缀，如 tatsugiri → tatsugiri-curly、
 * pyroar → pyroar-male、palafin → palafin-zero、indeedee → indeedee-male。
 * 裸名 404 时原画/像素回落要走默认 variety，否则 15 只多形态物种永远
 * 拿不到回落地址（实测 2026-12-09）。缓存 pokeSpecies: 键。
 */
async function defaultVariety(slug) {
  const key = `pokeSpecies:${slug}`
  if (key in cache) return cache[key]
  const data = await fetchJson(`${POKEAPI}-species/${slug}`)
  const name = data?.varieties?.find((v) => v.is_default)?.pokemon?.name ?? null
  cache[key] = name
  return name
}

/** HEAD 验存：网络异常时抛错。 */
async function headOk(url, timeoutMs = 15000) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { method: 'HEAD', signal: ctrl.signal })
    return res.ok
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 官方原画地址（只缓存肯定结果；HEAD 非 200 不缓存，下次重跑再试——
 * 避免某次 jsDelivr 抖动把“没有原画”写死进缓存）。
 * 原画按宝可梦 id 取（形态用形态自己的 id）。
 */
async function artworkUrl(id) {
  const key = `art:${id}`
  if (key in cache && cache[key]) return cache[key]
  const url = `${ARTWORK_BASE}/${id}.png`
  const ok = await headOk(url)
  if (ok) cache[key] = url
  return ok ? url : null
}

/** 回落到官方原画的队伍成员键（写进 _sprite-status.json 备查）。 */
const artworkFallback = []
/** 回落到官方原画的使用率榜单 slug（写进 _sprite-status.json 备查）。 */
const usageArtworkFallback = []

/** 宝冠军立绘地址（缓存 pika: 键 + pikaDim: 尺寸键；全部候选 404 或
 *  尺寸不足返回 null；网络异常抛错）。 */
async function pikaUrl(pokeSlug) {
  for (const cand of pikaCandidates(pokeSlug)) {
    const key = `pika:${cand}`
    const dimKey = `pikaDim:${cand}`
    const url = `${PIKA_BASE}/${cand}.png`
    if (key in cache) {
      if (!cache[key]) continue // 之前已确认 404 / 尺寸不足
      // 旧缓存只有地址没有尺寸：补测一次，记入 pikaDim 后再用。
      if (!(dimKey in cache)) {
        const { ok, dims } = await checkPikaImage(url)
        if (dims) cache[dimKey] = [dims.w, dims.h]
        if (!ok) {
          noteUndersized(cand, dims)
          cache[key] = null
          continue
        }
      } else {
        const [w, h] = cache[dimKey]
        if (w < MIN_PIKA_DIM || h < MIN_PIKA_DIM) continue
      }
      return cache[key]
    }
    const { ok, dims } = await checkPikaImage(url)
    if (dims) cache[dimKey] = [dims.w, dims.h]
    if (!ok) noteUndersized(cand, dims)
    cache[key] = ok ? url : null
    if (ok) return cache[key]
  }
  return null
}

const pairs = new Map() // "speciesEn|form" -> { speciesEn, form }
// 键与运行时 spriteMapKey（src/lib/api.ts）同构：form 缺失时 isMega 补
// “超级进化”，否则种子里超进化队员的键会对不上（v1.3.3）。
for (const team of teams) {
  for (const m of team.members) {
    const form = m.form ?? (m.isMega ? '超级进化' : '')
    const key = `${m.speciesEn}|${form}`
    if (!pairs.has(key)) pairs.set(key, { speciesEn: m.speciesEn, form })
  }
}
console.log(`[resolve-sprites] distinct members: ${pairs.size}`)

const out = {}
const missing = []
/**
 * 每组队员的回落地址（v1.3.3，写进 sprite-fallbacks.json 供运行时用）：
 * 主图是 Pikalytics 3D 立绘时，回落到官方原画（jsDelivr，与图鉴预取
 * 同一地址、同一 SW 图片缓存）再回落 96px 像素图——全部构建期预解析，
 * 渲染时不再现网调 PokeAPI，弱网下也有图。主图本身就是原画/像素图时
 * 同样记录（原画主图仍记像素回落，像素主图只记自身）。
 */
const fallbacks = {}
async function recordFallback(key, pokeSlug, front) {
  // 裸名在 PokeAPI 里不存在的多形态物种，用默认 variety 的原画/像素图。
  let effSlug = pokeSlug
  let effFront = front
  if (!effFront) {
    const dv = await defaultVariety(pokeSlug)
    if (dv && dv !== pokeSlug) {
      effSlug = dv
      effFront = await pokeFront(dv)
    }
  }
  const id = await pokeId(effSlug)
  const art = id != null ? await artworkUrl(id) : null
  const fb = {}
  if (art) fb.artwork = art
  if (effFront) fb.pixel = effFront
  if (Object.keys(fb).length > 0) fallbacks[key] = fb
}

/** 回落链：Pikalytics → 官方原画 → 像素图。
 * 返回 { url, kind }（kind: 'pika' | 'artwork' | 'pixel'），都没有返回 null。
 * front 为该形态的 front_default（像素图，已由调用方查过存在性）。 */
async function pickSprite(pokeSlug, front) {
  const pika = await pikaUrl(pokeSlug)
  if (pika) return { url: pika, kind: 'pika' }
  // 多形态物种裸名在 PokeAPI 里不存在：原画/像素回落用默认 variety。
  let effSlug = pokeSlug
  let effFront = front
  if (!effFront) {
    const dv = await defaultVariety(pokeSlug)
    if (dv && dv !== pokeSlug) {
      effSlug = dv
      effFront = await pokeFront(dv)
    }
  }
  const id = await pokeId(effSlug)
  const art = id != null ? await artworkUrl(id) : null
  if (art) return { url: art, kind: 'artwork' }
  return effFront ? { url: effFront, kind: 'pixel' } : null
}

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
    let pokeSlug = slug + suffix
    let front = await pokeFront(pokeSlug)
    if (!front) {
      // 超进化形态：多形态物种的默认形态名带后缀（如 meowstic →
      // meowstic-male-mega，PokeAPI 里有），裸名 + -mega 查不到。
      const dv = await defaultVariety(slug)
      if (dv && dv !== slug) {
        const dvSlug = dv + suffix
        const dvFront = await pokeFront(dvSlug)
        if (dvFront) {
          pokeSlug = dvSlug
          front = dvFront
        }
      }
    }
    if (!front) continue // 形态在 PokeAPI 里不存在，试下一个后缀
    const picked = await pickSprite(pokeSlug, front)
    if (!picked) continue
    if (picked.kind === 'artwork') artworkFallback.push(key)
    out[key] = picked.url
    await recordFallback(key, pokeSlug, front)
    return
  }
  // 无形态，或形态在 PokeAPI 里不存在（如洗翠大狃拉）：试基础形态立绘。
  // 形态 slug 与基础物种不同时（如帕底亚肯泰罗），先取形态自己的图，
  // 再回落基础形态图；裸物种直接取基础形态图。
  const picked = await pickSprite(slug, await pokeFront(slug))
  if (picked) {
    if (picked.kind === 'artwork') artworkFallback.push(key)
    out[key] = picked.url
    await recordFallback(key, slug, await pokeFront(slug))
    return
  }
  if (baseSprite) {
    out[key] = baseSprite
    const art = baseId != null ? await artworkUrl(baseId) : null
    const fb = { pixel: baseSprite }
    if (art) fb.artwork = art
    fallbacks[key] = fb
    return
  }
  missing.push(key)
}

/** 使用率页：按 names.json 的榜单 slug 解析；Pikalytics 没有的，
 *  先取形态自己的 PokeAPI 像素图（与空间回落一致），再回落基础形态像素图。 */
const usageOut = {}
const usagePixelFallback = []
async function resolveUsage(p) {
  // 榜单 slug 先纠成 PokeAPI slug（同 resolveOne 的 specialNorm），
  // 否则 sirfetch-d / greninja-bond 这类直接 404，拿不到形态 id，
  // 原画回落无从拼地址；输出键仍用原来的榜单 slug。
  const apiSlug = specialNorm.get(normKey(p.slug)) ?? p.slug
  const picked = await pickSprite(apiSlug, await pokeFront(apiSlug))
  if (picked) {
    if (picked.kind === 'artwork') usageArtworkFallback.push(p.slug)
    if (picked.kind === 'pixel') usagePixelFallback.push(p.slug)
    usageOut[p.slug] = picked.url
    return
  }
  usageOut[p.slug] = `${SPRITE_BASE}/${p.id}.png`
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
await writeFile(join(seedDir, 'sprite-fallbacks.json'), JSON.stringify(fallbacks, null, 0) + '\n', 'utf8')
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
      fallbacks: Object.keys(fallbacks).length,
      champions: championsCount,
      artworkFallbackCount: artworkFallback.length,
      pixelFallback: Object.keys(out).length - championsCount - artworkFallback.length,
      usageResolved: Object.keys(usageOut).length,
      usageChampions: usageChampionsCount,
      usagePixelFallback,
      /** 回落到官方原画的队伍成员键 / 使用率榜单 slug。 */
      artworkFallback,
      usageArtworkFallback,
      /** Pikalytics 图尺寸不足（任一边 < 96px）被拒、已回落原画/像素图的候选。 */
      undersized,
      minPikaDim: MIN_PIKA_DIM,
    },
    null,
    2,
  ) + '\n',
  'utf8',
)
console.log(
  `[resolve-sprites] done: teams ${Object.keys(out).length}/${pairs.size}（宝冠军立绘 ${championsCount}，官方原画回落 ${artworkFallback.length}，像素回落 ${Object.keys(out).length - championsCount - artworkFallback.length}）, missing ${missing.length}, fallbacks ${Object.keys(fallbacks).length}; usage ${Object.keys(usageOut).length}（立绘 ${usageChampionsCount}，原画回落 ${usageArtworkFallback.length}，像素回落 ${usagePixelFallback.length}）; netErrors ${netErrors}`,
)
if (missing.length) console.log('[resolve-sprites] missing:', missing.join(', '))
if (usagePixelFallback.length) console.log('[resolve-sprites] usage pixel fallback:', usagePixelFallback.join(', '))
if (artworkFallback.length) console.log('[resolve-sprites] artwork fallback (teams):', artworkFallback.join(', '))
if (usageArtworkFallback.length) console.log('[resolve-sprites] artwork fallback (usage):', usageArtworkFallback.join(', '))
if (undersized.length) console.log('[resolve-sprites] undersized (pika < 96px, fell back to artwork/pixel):', undersized.map((u) => `${u.cand} ${u.w}x${u.h}`).join(', '))
