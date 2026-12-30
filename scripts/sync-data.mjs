#!/usr/bin/env node
/**
 * 数据同步脚本 — 从六个高手队伍来源拉取最新队伍，写入 src/data/seed/。
 *
 * 来源（见 docs/data-sources.md，2026-12-04 实测）：
 *  1. MetaPulse — https://metapulse.minim-labs.app/en/usage/vgc-reg-md/teams
 *     列表页枚举队伍 slug，详情页解析 <pre id="paste"> 里的完整 Showdown 文本
 *     + 胜率 / 对局数 / 使用人数。无 JSON API，无 CORS，只能构建时拉取。
 *  2. poch.ms — https://poch.ms/en/leaderboard
 *     从 Next.js flight payload（self.__next_f）提取队伍 JSON。
 *     注意：poch 不公布能力点数，队伍的 points 记为未知（UI 显示“未公布”）。
 *  3. pokemonchamp.club — https://www.pokemonchamp.club/en/teams/ + /page/N/
 *     列表页枚举队伍 id 与元数据（赛制/名次/更新日期/租借码），详情页解析
 *     member-card（道具/特性/性格/能力点数/招式）。必须发浏览器 UA（默认
 *     curl UA 会 403）。绝对不碰 /api/（robots.txt 明确禁止）。
 *  4. PokeFeed — https://pokefeed.app/teams（Next.js，RSC payload）
 *     按规则分页枚举（m-d/m-c/m-b，列表默认按投票排序），详情页 payload
 *     里取完整配队 JSON（物种/特性/道具/性格/招式/能力点数）+ 租借码字段
 *     code + 名称映射 names。robots.txt 允许抓取 /teams。无 CORS，只能
 *     构建时拉取。
 *  5. Pikalytics — https://www.pikalytics.com/tournaments（真实锦标赛队伍表）
 *     只接锦标赛队伍表（Reg M-D，来源是 Limitless / RK9 的公开队伍单），
 *     不接 Showdown 模拟器使用率数据，也不合成能力点。锦标赛详情页嵌有
 *     window.__TOURNAMENTS_DATA__ JSON（含选手/名次/战绩/六只成员的物种/
 *     道具/特性/招式，无性格、无能力点）；性格从 Limitless 队伍表
 *     （play.limitlesstcg.com/tournament/<id>/player/<player>/teamlist）
 *     的 Showdown 文本里补。能力点一律记为未知（UI 显示“未公布”）。
 *     只取有分量的子集：最近 50 场赛事里 M-D 规则、已完赛、32 人以上
 *     的赛事，每场取前 8 名。robots.txt 放行（User-agent: * Allow: /）。
 *  6. Limitless VGC 官方大赛 — https://limitlessvgc.com/tournaments
 *     官方 Regional / International / Worlds 完整队伍表（源自 rk9.gg 等
 *     公开队伍单），SSR、无登录、robots 全放行。最近 15 场、宝冠军规则
 *     （M-A 到 M-D）、每场前 32 名；能力点不公布，显示“未公布”。
 *     补 pikalytics 社区赛覆盖不到的 RK9 官方大赛（如拉斯维加斯）。
 *
 * 中文名：构建时查 PokeAPI 的 names[]（zh-hans）做映射，查不到用英文原文
 * 并记入 zhUnmapped。映射结果缓存在 _zh-name-cache.json，重复运行不再重复请求。
 *
 * 校验：每队恰好 6 只；能力点数每项 0–32、合计 66——只在来源公布时校验，
 * 来源没公布的字段绝不编造，存为未知。校验失败的队伍跳过并记入 _sync-status.json。
 * 跨来源去重用完整配置签名（物种+形态+道具+特性+性格+招式，不含能力点数）；
 * 实测过“六只物种+道具集合”这个更松的去重键：它会把 31 支真实不同的
 * 锦标赛队伍误判成重复（特性/性格/招式都不同，如太阳之力与猛火喷火龙），
 * 所以不用它，只用完整配置签名。
 *
 * 输出：src/data/seed/teams.json、_sync-status.json、_zh-name-cache.json。
 * 用法：npm run sync-data
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const seedDir = join(root, 'src', 'data', 'seed')
const generatedAt = new Date().toISOString()

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
const FETCH_TIMEOUT_MS = 30_000

const failures = { metapulse: [], poch: [], pokemonchamp: [], pokefeed: [], pikalytics: [], limitless: [], victoryroad: [] }
function fail(source, message) {
  failures[source].push(message)
  console.warn(`[sync-data:${source}] ${message}`)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 带超时与重试的文本抓取。 */
async function fetchText(url, { ua = BROWSER_UA, retries = 2 } = {}) {
  let lastError
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS)
      try {
        const res = await fetch(url, {
          headers: { 'User-Agent': ua, Accept: 'text/html,application/json,*/*' },
          signal: ctrl.signal,
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return await res.text()
      } finally {
        clearTimeout(timer)
      }
    } catch (e) {
      lastError = e
      if (attempt < retries) await sleep(800 * (attempt + 1))
    }
  }
  throw lastError
}

/** 带超时与重试的 JSON 抓取（PokeAPI 用）。404 返回 null。同一 URL 只请求一次。 */
const fetchJsonCache = new Map()
async function fetchJson(url, { retries = 2 } = {}) {
  if (fetchJsonCache.has(url)) return fetchJsonCache.get(url)
  let lastError
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS)
      try {
        const res = await fetch(url, { signal: ctrl.signal })
        if (res.status === 404) {
          fetchJsonCache.set(url, null)
          return null
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = await res.json()
        fetchJsonCache.set(url, data)
        return data
      } finally {
        clearTimeout(timer)
      }
    } catch (e) {
      lastError = e
      if (attempt < retries) await sleep(600 * (attempt + 1))
    }
  }
  throw lastError
}

function decodeEntities(s) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)))
}

function slugifyEnglish(name) {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // 去变音符号：Naïve → naive（否则 slug 成 na-ve 查不到天真）
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

// ---------------------------------------------------------------------------
// 中文名映射（PokeAPI names[] zh-hans，带磁盘缓存）
// ---------------------------------------------------------------------------

const NAME_CACHE_FILE = join(seedDir, '_zh-name-cache.json')
/** @type {Record<string, Record<string, string | null>>} */
let nameCache = { species: {}, item: {}, ability: {}, nature: {}, move: {} }

async function loadNameCache() {
  try {
    const raw = await readFile(NAME_CACHE_FILE, 'utf8')
    const parsed = JSON.parse(raw)
    for (const k of Object.keys(nameCache)) {
      if (parsed[k] && typeof parsed[k] === 'object') nameCache[k] = parsed[k]
    }
    console.log('[sync-data] 已加载中文名缓存')
  } catch {
    // 首次运行无缓存文件，正常。
  }
}

async function saveNameCache() {
  // 只落盘查到的中文名：查不到的 null 不写盘——PokeAPI 偶发 404 会把
  // “暂时查不到”写死；下次运行重查即可（未命中项只有一百来个，成本可忽略）。
  const positive = {}
  for (const [kind, map] of Object.entries(nameCache)) {
    positive[kind] = {}
    for (const [key, value] of Object.entries(map)) {
      if (value) positive[kind][key] = value
    }
  }
  await writeFile(NAME_CACHE_FILE, JSON.stringify(positive, null, 2) + '\n', 'utf8')
}

const POKEAPI_KIND_PATH = {
  species: 'pokemon-species',
  item: 'item',
  ability: 'ability',
  nature: 'nature',
  move: 'move',
}

/**
 * 查一个英文名的中文名。返回中文名，或 null（查不到 / 无中文译名）。
 * key 是用于缓存与请求的标识（物种可用图鉴编号，招式/道具等用 slug）。
 * 只有拿到确定结果（查到译名、或 404/无中文名）才写缓存；网络异常不缓存，
 * 避免一次抖动把“查不到”永久写死。
 */
async function zhName(kind, key) {
  if (key in nameCache[kind]) return nameCache[kind][key]
  let zh = null
  let definitive = false
  try {
    const data = await fetchJson(`https://pokeapi.co/api/v2/${POKEAPI_KIND_PATH[kind]}/${key}`)
    definitive = true
    if (data && Array.isArray(data.names)) {
      const hit = data.names.find(
        (n) => n.language && n.language.name.toLowerCase() === 'zh-hans',
      )
      if (hit) zh = hit.name
    }
  } catch (e) {
    console.warn(`[sync-data] PokeAPI ${kind}/${key} 查询失败（不缓存）：${e.message}`)
  }
  if (definitive) nameCache[kind][key] = zh // 内存去重用；落盘时见 saveNameCache 会去掉 null
  return zh
}

/** 物种中文名：优先用图鉴编号（无歧义），否则用英文名 slug 逐段回退。 */
async function zhSpeciesName(speciesEn, dexNum) {
  if (dexNum) {
    const zh = await zhName('species', String(dexNum))
    if (zh) return zh
  }
  return (await speciesInfo(speciesEn)).zh
}

/**
 * 物种信息（中文名 + 全国图鉴编号），形态后缀逐段剥离重试，
 * 如 charizard-mega-y → charizard。供 names.json 生成用。
 */
async function speciesInfo(speciesEn) {
  let slug = slugifyEnglish(speciesEn)
  // 形态后缀逐段剥离重试：charizard-mega-y → charizard-mega → charizard
  for (let i = 0; i < 5 && slug; i++) {
    const data = await fetchJson(`https://pokeapi.co/api/v2/pokemon-species/${slug}`)
    if (data) {
      const hit = (data.names ?? []).find(
        (n) => n.language && n.language.name.toLowerCase() === 'zh-hans',
      )
      return { zh: hit ? hit.name : null, id: typeof data.id === 'number' ? data.id : 0 }
    }
    const cut = slug.lastIndexOf('-')
    if (cut <= 0) break
    slug = slug.slice(0, cut)
  }
  // 最后尝试去掉全部连字符（如 sirfetch-d → sirfetchd）
  const flat = slugifyEnglish(speciesEn).replace(/-/g, '')
  if (flat && flat !== slugifyEnglish(speciesEn)) {
    const data = await fetchJson(`https://pokeapi.co/api/v2/pokemon-species/${flat}`)
    if (data) {
      const hit = (data.names ?? []).find(
        (n) => n.language && n.language.name.toLowerCase() === 'zh-hans',
      )
      return { zh: hit ? hit.name : null, id: typeof data.id === 'number' ? data.id : 0 }
    }
  }
  return { zh: null, id: 0 }
}

/** 简单并发池：对 tasks 依次执行 worker，限制并发数。 */
async function runPool(tasks, concurrency, worker) {
  const queue = [...tasks]
  const runners = Array.from({ length: concurrency }, async () => {
    while (queue.length > 0) {
      const task = queue.shift()
      await worker(task)
    }
  })
  await Promise.all(runners)
}

// ---------------------------------------------------------------------------
// 形态 / 超级进化判定
// ---------------------------------------------------------------------------

/** 只有洗翠形态的物种（Showdown 名无后缀，仍须标“洗翠的样子”）。 */
const HISUI_ONLY = new Set([
  'sneasler',
  'basculegion',
  'overqwil',
  'wyrdeer',
  'kleavor',
  'ursaluna',
  'enamorus',
])

/** 已知形态后缀 → 中文形态名。 */
const FORM_SUFFIX_ZH = {
  'mega-x': '超级进化X',
  'mega-y': '超级进化Y',
  alola: '阿罗拉的样子',
  galar: '伽勒尔的样子',
  hisui: '洗翠的样子',
  paldea: '帕底亚的样子',
  'rapid-strike': '连击流',
  'single-strike': '一击流',
  'dawn-wings': '拂晓之翼',
  'dusk-mane': '黄昏之鬃',
  ultra: '究极形态',
  eternamax: '无极巨那',
  gmax: '超极巨化',
  heat: '加热形态',
  wash: '清洗形态',
  frost: '结冰形态',
  fan: '旋转形态',
  mow: '切割形态',
  f: '雌性',
  m: '雄性',
}

/**
 * 物种名表（供物种名归一化）：用上一次同步写盘的 names.json（上榜宝可梦，
 * {slug, nameEn, nameZh, id}）建两张表——zhToEn（中文→英文，同一中文名
 * 对应多个英文时只取无连字符的基础形态，有歧义的不要）与 enNames（英文
 * 名集合，供超级进化 X/Y/Z 后缀校验）。文件缺失/读失败时表为空，脏写
 * 法保持原样（仍进 zhUnmapped），不影响同步。
 */
let speciesNameTables = null
async function loadSpeciesNameTables() {
  if (speciesNameTables) return speciesNameTables
  const tables = { zhToEn: new Map(), enNames: new Set() }
  try {
    const raw = await readFile(join(seedDir, 'names.json'), 'utf8')
    const list = JSON.parse(raw).pokemon ?? []
    const byZh = new Map()
    for (const p of list) {
      if (!p.nameZh || !p.nameEn) continue
      tables.enNames.add(p.nameEn)
      if (!byZh.has(p.nameZh)) byZh.set(p.nameZh, [])
      byZh.get(p.nameZh).push(p)
    }
    for (const [zh, arr] of byZh) {
      const base = arr.find((p) => !p.slug.includes('-'))
      const pick = base ?? (arr.length === 1 ? arr[0] : null)
      if (pick) tables.zhToEn.set(zh, pick.nameEn)
    }
  } catch (e) {
    console.log(`[sync-data] 物种名表加载失败（中文物种名/超级 Z 形态不归一化）：${e.message}`)
  }
  speciesNameTables = tables
  return tables
}

/**
 * 物种名归一化（根因：来源站的物种写法不统一，脏写法进种子后立绘/图鉴
 * 都对不上，App 里显示灰球；2026-12-11 同步引入：pokemonchamp.club
 * 的 "缠红鹤"、"Tatsugiri（Stretchy Form Tatsugiri）"，回填新增 "AbsolZ"）：
 * 1. "Mega AbsolZ"——超级进化 X/Y/Z 直接粘在物种名后（无空格）：剥掉
 *    后缀当且仅当剥掉后是已知物种、且原名不是已知物种（防 "Steelix"
 *    误伤；只有上榜的物种参与校验，未上榜的保持原样）。→ "Mega Absol Z"，
 *    后续 parseForm 得出 超级进化Z。
 * 2. "Species（X Form …）"——括号里是 "X Form …" 描述，取 X 作形态：
 *    → "Species (X)"（与 poch/pokefeed 已有的写法一致，立绘表里有这条键）。
 * 3. 纯中文物种名，如 "缠红鹤"——用中→英表查英文名；查不到就原样
 *    保留（不猜），仍进 zhUnmapped。
 * 其余写法一律不动。
 */
function normalizeSpeciesEn(raw, tables) {
  const s = raw.trim()
  // 洛托姆电器形态写法统一成 "Rotom Wash"（Limitless 写 "Wash Rotom"、
  // poch 写 "Rotom (Wash)"）：立绘表与官方形态名映射都按这个写法建键。
  const rotomPrefix = s.match(/^(Heat|Wash|Frost|Fan|Mow) Rotom$/)
  if (rotomPrefix) return `Rotom ${rotomPrefix[1]}`
  const rotomParen = s.match(/^Rotom \((Heat|Wash|Frost|Fan|Mow)\)$/)
  if (rotomParen) return `Rotom ${rotomParen[1]}`
  const megaGlued = s.match(/^Mega\s+(.+?)([XYZ])$/)
  if (
    megaGlued &&
    tables.enNames.has(megaGlued[1]) &&
    !tables.enNames.has(megaGlued[1] + megaGlued[2])
  ) {
    return `Mega ${megaGlued[1]} ${megaGlued[2]}`
  }
  const formDesc = s.match(
    /^([A-Za-z][A-Za-z0-9.'’\- ]*?)\s*[（(]\s*([A-Za-z]+)\s+Form\b[^)）]*[)）]\s*$/i,
  )
  if (formDesc) return `${formDesc[1].trim()} (${formDesc[2]})`
  if (/[\u4e00-\u9fff]/.test(s) && !/[A-Za-z]/.test(s)) {
    return tables.zhToEn.get(s) ?? s
  }
  return s
}

/**
 * 从英文名推断形态。返回 { speciesEn, form?, isMega? }。
 * 未知后缀时不猜形态，保留完整英文名。
 */
function parseForm(speciesEnRaw) {
  const raw = speciesEnRaw.trim()
  // "Mega Charizard Y" / "Mega Golisopod"（pokemonchamp.club 的写法）
  const megaPrefix = raw.match(/^Mega\s+(.+?)(?:\s+([XYZ]))?$/)
  if (megaPrefix) {
    return {
      speciesEn: megaPrefix[1],
      form: megaPrefix[2] ? `超级进化${megaPrefix[2]}` : '超级进化',
      isMega: true,
    }
  }
  // "Basculegion (Male)" / "Indeedee(Female)" / "Basculegion (F)"
  const genderMatch = raw.match(/^(.*?)\s*\((F|M|Male|Female)\)$/)
  if (genderMatch) {
    const g = genderMatch[2]
    return {
      speciesEn: genderMatch[1].trim(),
      form: g === 'F' || g === 'Female' ? '雌性' : '雄性',
      isMega: false,
    }
  }
  const lower = raw.toLowerCase()
  for (const [suffix, formZh] of Object.entries(FORM_SUFFIX_ZH)) {
    if (lower.endsWith(`-${suffix}`)) {
      const base = raw.slice(0, raw.length - suffix.length - 1)
      return {
        speciesEn: base,
        form: formZh,
        isMega: suffix === 'mega-x' || suffix === 'mega-y',
      }
    }
  }
  if (HISUI_ONLY.has(lower)) {
    return { speciesEn: raw, form: '洗翠的样子', isMega: false }
  }
  return { speciesEn: raw, form: undefined, isMega: false }
}

/** 从道具名判定超级进化（如 Charizardite Y、Garchompite Z、Greninjite）。 */
function megaFromItem(itemEn) {
  if (!itemEn) return null
  if (itemEn === 'Eviolite') return null // 进化奇石不是超级石
  const m = itemEn.match(/ ([XYZ])$/)
  if (/ite( [XYZ])?$/i.test(itemEn) || /mega stone$/i.test(itemEn)) {
    return m ? `超级进化${m[1]}` : '超级进化'
  }
  return null
}

// ---------------------------------------------------------------------------
// 能力点数
// ---------------------------------------------------------------------------

const STAT_KEYS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe']
const ZERO_POINTS = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }

function validPoints(p) {
  if (!p) return false
  let sum = 0
  for (const k of STAT_KEYS) {
    const v = p[k]
    if (!Number.isInteger(v) || v < 0 || v > 32) return false
    sum += v
  }
  return sum === 66
}

// ---------------------------------------------------------------------------
// 成员归一化：英文原始数据 → TeamMember（含中文名映射）
// ---------------------------------------------------------------------------

/**
 * 来源站点的名称写法修正（缩写/笔误/直译），只收录能确认的项；
 * 不确定的原样保留并记入 zhUnmapped，绝不猜测。
 * 招式：Help = Helping Hand（帮助）、Badly poisoned = Toxic（剧毒）、
 * Kowtow = Kowtow Cleave（仆刀）、DD金勾臂 = Darkest Lariat（暗黑金勾臂）、
 * Electro Beam = Electro Shot（电炮，桥龙专属）、Grassy Slide = Grassy Glide、
 * Ironroller = Steel Roller（铁滚轮）、地狱突刺 = Throat Chop、
 * Shadow Tag = Spirit Shackle（缝影，狙射树枭专属）、Sniper = Snipe Shot（狙击，千面避役专属）。
 * 特性：Adatability = Adaptability（笔误）、Hazard Avoidance = Emergency Exit
 * （危险回避）、Toxic Spikes = Toxic Debris（毒满地，格利莫拉特性被错写成招式名）、
 * Rain = Drizzle（降雨）、诅咒之躯 = Cursed Body、Amor Tail = Armor Tail
 * （Limitless 笔误）、Lighting Rod = Lightning Rod（Limitless 笔误）。
 * 道具：King = King's Rock（王者之证，常配投掷）、凸凹头盔 = Rocky Helmet。
 * 招式：U-Turn = U-turn、high horsepower = High Horsepower（大小写写法不一）。
 */
const NAME_FIXES = {
  move: {
    Ironroller: 'Steel Roller',
    'Grassy Slide': 'Grassy Glide',
    'Electro Beam': 'Electro Shot',
    DD金勾臂: 'Darkest Lariat',
    Help: 'Helping Hand',
    'Badly poisoned': 'Toxic',
    Kowtow: 'Kowtow Cleave',
    地狱突刺: 'Throat Chop',
    'Shadow Tag': 'Spirit Shackle',
    Sniper: 'Snipe Shot',
    'U-Turn': 'U-turn',
    'high horsepower': 'High Horsepower',
    // pokemonchamp.club 英文页机翻名（2026-12-13 对照该站中文页逐项核实）：
    // Drain=汲取、Soul Charge=灵魂冲击、Revival Prayer=复生祈祷、
    // Secret Sword: Thousand Waves=秘剑・千重涛、Find a Partner=看我嘛、
    // Iron Treads=铁头、Draft=起草、Wide Destruction=广域破坏、
    // Qwilfish=毒千针、Tail Shed=断尾、Malic Acid=苹果酸、Postpone=延后、
    // Random Light=随机光、Seclusion=闭关。
    Drain: 'Leech Life',
    'Soul Charge': 'Spirit Break',
    'Revival Prayer': 'Revival Blessing',
    'Secret Sword: Thousand Waves': 'Ceaseless Edge',
    'Find a Partner': 'Follow Me',
    'Iron Treads': 'Iron Head',
    Draft: 'Trailblaze',
    'Wide Destruction': 'Breaking Swipe',
    Qwilfish: 'Barb Barrage',
    'Tail Shed': 'Shed Tail',
    'Malic Acid': 'Apple Acid',
    Postpone: 'Quash',
    'Random Light': 'Fickle Beam',
    Seclusion: 'Shelter',
    // poch 日文罗马音 / 拼写变体：Yamaarashi=山岚摔、Sakiokuri=延后、
    // Aquabreak=水流裂破、Magicalflame=魔法火焰、Earthpulse=大地之力、
    // Fatalclaw=克命爪、Flash Canon=加农光炮、Heatwave=热风、
    // Schorching Sands=热沙大地、Fake=击掌奇袭。
    Yamaarashi: 'Storm Throw',
    Sakiokuri: 'Quash',
    Aquabreak: 'Liquidation',
    Magicalflame: 'Mystical Fire',
    Earthpulse: 'Earth Power',
    Fatalclaw: 'Dire Claw',
    'Flash Canon': 'Flash Cannon',
    Heatwave: 'Heat Wave',
    'Schorching Sands': 'Scorching Sands',
    Fake: 'Fake Out',
    // 源站拼写错误（2026-12-15）：Hydro Canon 少一个 n = Hydro Cannon（加农水炮）。
    'Hydro Canon': 'Hydro Cannon',
    // poch 机翻/罗马音变体（2026-12-18 新增）：Mountainstorm（やまあらし）
    // =山岚摔、Yakeppachi（やけっぱち）=豁出去、Thunderdive（サンダーダイブ）
    // =闪电强袭；Galereturn 按 Mark 决定按燕返（Aerial Ace）改。
    Mountainstorm: 'Storm Throw',
    Yakeppachi: 'Temper Flare',
    Thunderdive: 'Supercell Slam',
    Galereturn: 'Aerial Ace',
    // pokemonchamp.club 英文页机翻名（2026-12-21 对照中文页核实）：
    // Levitate 出现在巨金怪招式位，中文页为电磁飘浮 = Magnet Rise，
    // 不是特性飘浮。
    Levitate: 'Magnet Rise',
    // poch 日文直译（2026-12-23 Mark 批准）：Gravevisit（おはかまいり）
    // 出现在幽尾玄鱼招式位 = Last Respects（扫墓）。
    Gravevisit: 'Last Respects',
    // pokemonchamp 英文页机翻（2026-12-25 Mark 批准）：Switch field
    // 出现在闪焰王牌招式位，中文页为换场 = Court Change（官方名换场，
    // 勿与 Ally Switch 交换场地混淆）。
    'Switch field': 'Court Change',
    // 源站拼写错误（2026-12-29 Mark 批准）：poch 同一队 6 处拼错 +
    // Wave Crush（poch 超级巨沼怪招式位，无此招式，同配置队写 Wave Crash）。
    'Acident Power': 'Ancient Power',
    Bizzard: 'Blizzard',
    'Calma Mind': 'Calm Mind',
    'Earth Powe': 'Earth Power',
    'Grassy Gilde': 'Grassy Glide',
    'Wave Crush': 'Wave Crash',
    // poch 日文名机翻（2026-12-30 Mark 批准）：Charmingvoice
    // （チャームボイス）出现在美纳斯招式位 = Disarming Voice（魅惑之声）；
    // Icybreath（こおりのいぶき）出现在暴雪王招式位 = Frost Breath（冰息）。
    Charmingvoice: 'Disarming Voice',
    Icybreath: 'Frost Breath',
  },
  ability: {
    Adatability: 'Adaptability',
    'Hazard Avoidance': 'Emergency Exit',
    'Toxic Spikes': 'Toxic Debris',
    Rain: 'Drizzle',
    诅咒之躯: 'Cursed Body',
    'Amor Tail': 'Armor Tail',
    'Lighting Rod': 'Lightning Rod',
    // 源站拼写错误（2026-12-15）：ligthining rod = Lightning Rod（避雷针）。
    'ligthining rod': 'Lightning Rod',
    // pokemonchamp.club 机翻名：Ace=大将（仆刀将军）、Copy=复制（沙奈朵）、
    // Dragon=龙颚（雷吉铎拉戈）、Omni-Transform=全能变身（海豚侠）、
    // Nectar of the Gods=甘露之蜜（蜜集大蛇）、Surfing Tail=冲浪之尾（雷丘）、
    // Rumination=反刍（奇麒麟）。
    Ace: 'Supreme Overlord',
    Copy: 'Trace',
    Dragon: "Dragon's Maw",
    'Omni-Transform': 'Zero to Hero',
    'Nectar of the Gods': 'Supersweet Syrup',
    'Surfing Tail': 'Surge Surfer',
    Rumination: 'Cud Chew',
    // poch 源站写法（2026-12-21）：Megasolar 是超级大竺葵专属特性
    // Mega Sol（超级日光）的日文罗马音/异写。
    Megasolar: 'Mega Sol',
    // poch 日文直译（2026-12-23 Mark 批准）：Magicmirror（マジックミラー）
    // 出现在布莉姆温特性位 = Magic Bounce（魔法镜）。
    Magicmirror: 'Magic Bounce',
    // 源站拼写错误（2026-12-29 Mark 批准）：poch 雪妖女特性位。
    'Snow Warming': 'Snow Warning',
  },
  item: {
    King: "King's Rock",
    凸凹头盔: 'Rocky Helmet',
    // 超级石异写（pokemonchamp.club 等）：归一到图鉴种子里的正式英文名，
    // 中文名随之命中缓存（如 Golisopodite → Golisopite 具甲武者进化石）。
    Golisopodite: 'Golisopite',
    Staraptorite: 'Staraptite',
    'Flabébéite': 'Floettite',
    Baxcaliburite: 'Baxcalibrite',
    Clefableite: 'Clefablite',
    Glimmoraite: 'Glimmoranite',
    Dragalgeite: 'Dragalgite',
    Sableyeite: 'Sablenite',
    Scolipedeite: 'Scolipite',
    Feraligatrite: 'Feraligite',
    'Dragonite Mega Stone': 'Dragoninite',
    'Heatran Mega Stone': 'Heatranite',
    'Falinks Mega Stone': 'Falinksite',
    'Tatsugiri Mega Stone': 'Tatsugirinite',
    'Starmie Evolution Stone': 'Starminite',
    'Raichu Mega StoneX': 'Raichunite X',
    'Raichu Mega StoneY': 'Raichunite Y',
    'Charizard Mega StoneY': 'Charizardite Y',
    // 烈咬陆鲨没有 Y 石（只有普通石与 Z 石）；选手把 Z 写成 Y 且拼错石名
    // （2026-12-15 Mark 定按 Z 石改，特攻配置与种子内 Z 石配置一致）。
    'Garchomposite Y': 'Garchompite Z',
    // 源站拼写/机翻错误（2026-12-29 Mark 批准）：Choise Scarf 是 poch
    // 烈咬陆鲨道具位拼错 = Choice Scarf（讲究围巾）；Pretty Shell 是
    // pokemonchamp 超坏星道具位机翻，中文页为美丽空壳 = Shed Shell。
    'Choise Scarf': 'Choice Scarf',
    'Pretty Shell': 'Shed Shell',
  },
}

/**
 * PokeAPI 查不到中文名、但官方名确定的覆盖（查缓存前先看这里）：
 * Leek=大葱（PokeAPI 该道具 slug 是 stick，leek 查不到）；
 * Charizardite / Raichunite 是来源没写 X/Y 的超级石，只给不带 X/Y 的
 * 中文名，不替来源猜是哪一颗。
 */
const ZH_NAME_OVERRIDES = {
  item: {
    Leek: '大葱',
    Charizardite: '喷火龙进化石',
    Raichunite: '雷丘进化石',
  },
}

/** 物种异写归一（parseForm 之后）：Phalanx 是 pokemonchamp 对列阵兵的机翻名。 */
const SPECIES_FIXES = { Phalanx: 'Falinks' }

/** 洛托姆电器形态官方名（物种名写法统一成 "Rotom Wash" 等，立绘表有此键）。 */
const ROTOM_FORM_ZH = {
  'Rotom Heat': '加热洛托姆',
  'Rotom Wash': '清洗洛托姆',
  'Rotom Frost': '结冰洛托姆',
  'Rotom Fan': '旋转洛托姆',
  'Rotom Mow': '切割洛托姆',
}

/** 来源公布的能力点数无效（每项 0–32 但合计 ≠66，源站自己也标注数据存疑）时，
 *  不展示错误数值，改按“未公布”处理；计数汇总到 _sync-status.json。 */
const invalidPointsBySource = { metapulse: 0, poch: 0, pokemonchamp: 0, pikalytics: 0, limitless: 0, victoryroad: 0 }

/**
 * @param raw { speciesEn, dexNum?, itemEn?, abilityEn?, natureEn?, points?, pointsUnknown?, movesEn }
 */
async function buildMember(raw) {
  // 物种名先归一化（脏写法见 normalizeSpeciesEn），再推断形态。
  const parsed = parseForm(normalizeSpeciesEn(raw.speciesEn, await loadSpeciesNameTables()))
  const speciesEn = SPECIES_FIXES[parsed.speciesEn] ?? parsed.speciesEn
  const { form, isMega: megaFromName } = parsed
  const unmapped = []

  // 洛托姆电器形态用官方形态名（清洗洛托姆等），其余查 PokeAPI。
  const speciesZh =
    ROTOM_FORM_ZH[speciesEn] ?? (await zhSpeciesName(speciesEn, raw.dexNum)) ?? null
  if (!speciesZh) unmapped.push(raw.speciesEn)

  let itemZh
  // "Held Item:" / "None" 等是来源的无道具占位/解析残留，不是道具，直接丢弃。
  const rawItemEn =
    raw.itemEn && !/^(held item:?|none|nothing|no item)$/i.test(raw.itemEn.trim())
      ? raw.itemEn
      : undefined
  const itemEn = rawItemEn ? (NAME_FIXES.item[rawItemEn] ?? rawItemEn) : undefined
  if (itemEn) {
    itemZh = ZH_NAME_OVERRIDES.item[itemEn] ?? (await zhName('item', slugifyEnglish(itemEn)))
    if (!itemZh) unmapped.push(itemEn)
  }
  const abilityEn = raw.abilityEn ? (NAME_FIXES.ability[raw.abilityEn] ?? raw.abilityEn) : undefined
  let abilityZh
  if (abilityEn) {
    abilityZh = await zhName('ability', slugifyEnglish(abilityEn))
    if (!abilityZh) unmapped.push(abilityEn)
  }
  let natureZh
  if (raw.natureEn) {
    natureZh = await zhName('nature', slugifyEnglish(raw.natureEn))
    if (!natureZh) unmapped.push(raw.natureEn)
  }
  const movesEn = (raw.movesEn ?? []).map((mv) => NAME_FIXES.move[mv] ?? mv)
  const movesZh = []
  for (const mv of movesEn) {
    const zh = await zhName('move', slugifyEnglish(mv))
    movesZh.push(zh ?? mv)
    if (!zh) unmapped.push(mv)
  }

  // 超级进化：优先道具判定（道具名含 X/Y/Z 时能区分），其次物种名后缀。
  // 用修正后的道具名判定，异写/笔误（如 Garchomposite Y→Garchompite Z）
  // 才能推导出正确形态（超级进化Z 而非超级进化Y）。
  const megaForm = megaFromItem(itemEn)
  const isMega = Boolean(megaForm || megaFromName)
  const finalForm = megaForm ?? form

  const member = {
    speciesZh: speciesZh ?? speciesEn,
    speciesEn,
    ...(finalForm ? { form: finalForm } : {}),
    ...(itemEn ? { itemZh: itemZh ?? itemEn, itemEn } : {}),
    ...(abilityEn ? { abilityZh: abilityZh ?? abilityEn, abilityEn } : {}),
    ...(raw.natureEn
      ? { natureZh: natureZh ?? raw.natureEn, natureEn: raw.natureEn }
      : {}),
    points: raw.pointsUnknown ? { ...ZERO_POINTS } : raw.points,
    movesZh,
    movesEn: [...movesEn],
    ...(isMega ? { isMega: true } : {}),
    ...(raw.pointsUnknown ? { pointsUnknown: true } : {}),
    ...(unmapped.length > 0 ? { zhUnmapped: unmapped } : {}),
  }
  return member
}

/**
 * 组装一支队伍并校验。校验失败返回 null（调用方记入 failures）。
 * points 只在来源公布时校验；公布值无效（合计 ≠66）时该只按“未公布”处理，
 * 队伍本身保留——招式/道具/特性/性格仍是有效信息。
 */
async function buildTeam({ id, title, format, source, rank, winRate, battles, players, rating, rentalCode, regulation, updatedAt, rawMembers, player, tournament, record }) {
  if (!Array.isArray(rawMembers) || rawMembers.length !== 6) {
    fail(source, `${id}：成员数不是 6（${rawMembers?.length}），跳过`)
    return null
  }
  for (const [i, m] of rawMembers.entries()) {
    if (!m.speciesEn) {
      fail(source, `${id}：第 ${i + 1} 只无物种名，跳过`)
      return null
    }
    if (!Array.isArray(m.movesEn) || m.movesEn.length === 0 || m.movesEn.length > 4) {
      fail(source, `${id}：${m.speciesEn} 招式数异常（${m.movesEn?.length}），跳过`)
      return null
    }
    if (!m.pointsUnknown && !validPoints(m.points)) {
      invalidPointsBySource[source]++
      console.warn(
        `[sync-data:${source}] ${id}：${m.speciesEn} 能力点数 ${JSON.stringify(m.points)} 合计≠66，按未公布处理`,
      )
      m.pointsUnknown = true
      m.points = { ...ZERO_POINTS }
    }
  }
  const members = []
  for (const m of rawMembers) members.push(await buildMember(m))
  return {
    id,
    title,
    format,
    source,
    ...(rank ? { rank } : {}),
    ...(winRate != null ? { winRate } : {}),
    ...(battles != null ? { battles } : {}),
    ...(players != null ? { players } : {}),
    ...(rating != null ? { rating } : {}),
    ...(rentalCode ? { rentalCode } : {}),
    ...(regulation ? { regulation } : {}),
    // 选手 / 赛事 / 战绩原文（展示侧按此约定读；缺字段时回落解析原标题）。
    ...(player ? { player } : {}),
    ...(tournament ? { tournament } : {}),
    ...(record ? { record } : {}),
    members,
    updatedAt,
  }
}

// ---------------------------------------------------------------------------
// Showdown 文本解析（MetaPulse <pre id="paste">）
// ---------------------------------------------------------------------------

const SHOWDOWN_STAT = { HP: 'hp', Atk: 'atk', Def: 'def', SpA: 'spa', SpD: 'spd', Spe: 'spe' }

/** 解析一段 Showdown 文本为 rawMembers（pointsUnknown 表示来源未公布）。 */
function parseShowdownPaste(paste) {
  const blocks = paste
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean)
  const members = []
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean)
    if (lines.length === 0) continue
    // 首行：Species @ Item / Species / Nickname (Species) @ Item
    let first = lines[0]
    let speciesEn = first
    let itemEn
    const nickMatch = first.match(/^.*\(([^()]*)\)\s*@\s*(.+)$/)
    const atMatch = first.match(/^(.+?)\s*@\s*(.+)$/)
    if (nickMatch) {
      speciesEn = nickMatch[1].trim()
      itemEn = nickMatch[2].trim()
    } else if (atMatch) {
      speciesEn = atMatch[1].trim()
      itemEn = atMatch[2].trim()
    }
    let abilityEn
    let natureEn
    let points
    let pointsUnknown = true
    const movesEn = []
    for (const line of lines.slice(1)) {
      if (line.startsWith('Ability:')) abilityEn = line.slice('Ability:'.length).trim()
      else if (/^(.+) Nature$/.test(line)) natureEn = line.replace(/ Nature$/, '').trim()
      else if (line.startsWith('EVs:')) {
        const p = { ...ZERO_POINTS }
        let ok = false
        for (const part of line.slice('EVs:'.length).split('/')) {
          const m = part.trim().match(/^(\d+)\s+(HP|Atk|Def|SpA|SpD|Spe)$/)
          if (m) {
            p[SHOWDOWN_STAT[m[2]]] = Number(m[1])
            ok = true
          }
        }
        if (ok) {
          points = p
          pointsUnknown = false
        }
      } else if (line.startsWith('- ')) {
        const mv = line.slice(2).trim()
        if (mv) movesEn.push(mv)
      }
      // Level / IVs / Shiny / Tera Type 等行忽略
    }
    members.push({
      speciesEn,
      ...(itemEn ? { itemEn } : {}),
      ...(abilityEn ? { abilityEn } : {}),
      ...(natureEn ? { natureEn } : {}),
      ...(pointsUnknown ? { pointsUnknown: true } : { points }),
      movesEn,
    })
  }
  return members
}

// ---------------------------------------------------------------------------
// 来源 1：MetaPulse
// ---------------------------------------------------------------------------

async function fetchMetapulse() {
  const teams = []
  // 列表页默认是近 7 天窗口；再拉近 24 小时窗口（两边队伍不同，合并去重）。
  // ?window=30d 经实测返回空列表，不拉。
  const slugWindow = new Map() // slug -> '7d' | '24h'
  for (const [window, listUrl] of [
    ['7d', 'https://metapulse.minim-labs.app/en/usage/vgc-reg-md/teams'],
    ['24h', 'https://metapulse.minim-labs.app/en/usage/vgc-reg-md/teams?window=24h'],
  ]) {
    let listHtml
    try {
      listHtml = await fetchText(listUrl)
    } catch (e) {
      fail('metapulse', `列表页（${window}）抓取失败：${e.message}`)
      continue
    }
    const found = [
      ...new Set(
        [...listHtml.matchAll(/href="\/en\/usage\/vgc-reg-md\/teams\/([a-z0-9-]+)"/g)].map(
          (m) => m[1],
        ),
      ),
    ]
    for (const s of found) if (!slugWindow.has(s)) slugWindow.set(s, window)
    console.log(`[sync-data:metapulse] 列表页（${window}）发现 ${found.length} 支队伍`)
  }
  const slugs = [...slugWindow.keys()]
  console.log(`[sync-data:metapulse] 合并去重后 ${slugs.length} 支队伍`)
  const descriptors = []
  for (const [i, slug] of slugs.entries()) {
    const detailUrl = `https://metapulse.minim-labs.app/en/usage/vgc-reg-md/teams/${slug}`
    try {
      const html = await fetchText(detailUrl)
      const pre = html.match(/<pre[^>]*id="paste"[^>]*>([\s\S]*?)<\/pre>/)
      if (!pre) {
        fail('metapulse', `${slug}：详情页无 <pre id="paste">，跳过`)
        continue
      }
      const paste = decodeEntities(pre[1])
      const rawMembers = parseShowdownPaste(paste)
      const winMatch = html.match(/(\d+(?:\.\d+)?)% win/)
      const gamesMatch = html.match(/(\d+)\s*players\s*·\s*(\d+)\s*games/)
      descriptors.push({
        id: `metapulse-${slug}`,
        title: '',
        format: 'double', // VGC 规则即双打
        source: 'metapulse',
        rank: i + 1,
        winRate: winMatch ? Number(winMatch[1]) : undefined,
        players: gamesMatch ? Number(gamesMatch[1]) : undefined,
        battles: gamesMatch ? Number(gamesMatch[2]) : undefined,
        regulation: 'M-D',
        updatedAt: generatedAt,
        rawMembers,
      })
    } catch (e) {
      fail('metapulse', `${slug}：详情页抓取失败：${e.message}`)
    }
  }
  return assembleTeams(descriptors)
}

/**
 * 预取一批原始队伍涉及的全部中文名（并发 5，命中磁盘缓存的不再请求），
 * 再逐支校验并组装。返回成功组装的 Team[]。
 */
async function prefetchZhNames(descriptors) {
  const speciesKeys = new Map() // key: speciesEn|dexNum
  const simpleKeys = new Set() // kind:key
  for (const d of descriptors) {
    for (const m of d.rawMembers ?? []) {
      if (m.speciesEn) speciesKeys.set(`${m.speciesEn}|${m.dexNum ?? ''}`, m)
      if (m.itemEn) simpleKeys.add(`item:${slugifyEnglish(m.itemEn)}`)
      if (m.abilityEn) simpleKeys.add(`ability:${slugifyEnglish(m.abilityEn)}`)
      if (m.natureEn) simpleKeys.add(`nature:${slugifyEnglish(m.natureEn)}`)
      for (const mv of m.movesEn ?? []) simpleKeys.add(`move:${slugifyEnglish(mv)}`)
    }
  }
  const tasks = [
    ...[...speciesKeys.values()].map((m) => ({ type: 'species', member: m })),
    ...[...simpleKeys].map((s) => {
      const [kind, key] = s.split(':')
      return { type: 'simple', kind, key }
    }),
  ]
  await runPool(tasks, 5, async (t) => {
    try {
      if (t.type === 'species') {
        await zhSpeciesName(t.member.speciesEn, t.member.dexNum)
      } else {
        await zhName(t.kind, t.key)
      }
    } catch (e) {
      console.warn(`[sync-data] 中文名预取失败 ${t.type}: ${e.message}`)
    }
  })
}

/** 校验 + 组装一批原始队伍描述。 */
async function assembleTeams(descriptors) {
  await prefetchZhNames(descriptors)
  const teams = []
  for (const d of descriptors) {
    const team = await buildTeam(d)
    if (team) {
      if (!team.title) team.title = team.members.map((m) => m.speciesZh).join('、')
      teams.push(team)
    }
  }
  return teams
}

// ---------------------------------------------------------------------------
// 来源 2：poch.ms（Next.js flight payload）
// ---------------------------------------------------------------------------

/** 从指定位置做花括号配对扫描，返回完整 JSON 对象文本（含字符串转义处理）。 */
function extractJsonObject(text, start) {
  let depth = 0
  let inStr = false
  let esc = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (inStr) {
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') inStr = false
    } else if (ch === '"') {
      inStr = true
    } else if (ch === '{') {
      depth++
    } else if (ch === '}') {
      depth--
      if (depth === 0) return text.slice(start, i + 1)
    }
  }
  return null
}

function pochMemberFromRaw(m) {
  return {
    speciesEn: m.name ?? m.slug ?? '',
    dexNum: typeof m.num === 'number' ? m.num : undefined,
    ...(m.item ? { itemEn: m.item } : {}),
    ...(m.ability ? { abilityEn: m.ability } : {}),
    ...(m.nature ? { natureEn: m.nature } : {}),
    pointsUnknown: true, // poch 不公布能力点数，绝不编造
    movesEn: Array.isArray(m.moves) ? m.moves.filter((x) => typeof x === 'string') : [],
  }
}

function pochSignature(rawMembers) {
  return rawMembers
    .map(
      (m) =>
        `${m.speciesEn}|${m.itemEn ?? ''}|${m.abilityEn ?? ''}|${m.natureEn ?? ''}|${m.movesEn.join(',')}`,
    )
    .join(';')
}

// 规则推断（2026-12-09，用户决定）：poch 只给锦标赛队伍公布规则（entry.format，
// 如 M-C），天梯队伍不公布规则。宝可梦 Champions 规则 M-D 于 2026-12-02 10:00
// （北京时间）开始，之后的天梯只有 M-D 一个规则，因此源头没给规则的队伍按日期
// 推断：日期 >= 2026-12-02 标 M-D，< 2026-12-02 标 M-C。注意这是按日期推断，
// 不是源头公布的数据；源头给了规则的一律以源头为准，不走这条。
const POCH_REGULATION_CUTOFF = '2026-12-02'
function inferPochRegulation(isoDateTime) {
  const day = typeof isoDateTime === 'string' ? isoDateTime.slice(0, 10) : ''
  return day >= POCH_REGULATION_CUTOFF ? 'M-D' : 'M-C'
}

async function fetchPoch() {
  const descriptors = []
  let html
  try {
    html = await fetchText('https://poch.ms/en/leaderboard')
  } catch (e) {
    fail('poch', `排行榜页抓取失败：${e.message}`)
    return { teams: [], rawEntries: 0, deduped: 0, rosterOnly: 0 }
  }
  // 解码 Next.js flight payload：self.__next_f.push([1,"..."]) 里的 JS 字符串。
  const chunks = []
  const chunkRe = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g
  for (const m of html.matchAll(chunkRe)) {
    try {
      chunks.push(JSON.parse(`"${m[1]}"`))
    } catch {
      // 损坏的 chunk 直接跳过
    }
  }
  const payload = chunks.join('')
  const entryRe = /\{"id":"[^"]+","(?:event|handle)":/g
  const seenEntryIds = new Set()
  let rawEntries = 0
  for (const m of payload.matchAll(entryRe)) {
    const objText = extractJsonObject(payload, m.index)
    if (!objText) continue
    let entry
    try {
      entry = JSON.parse(objText)
    } catch {
      continue
    }
    if (seenEntryIds.has(entry.id)) continue
    seenEntryIds.add(entry.id)
    const rawList = Array.isArray(entry.team)
      ? entry.team
      : Array.isArray(entry.mons)
        ? entry.mons
        : null
    if (!rawList || rawList.length !== 6) continue
    rawEntries++
    const rawMembers = rawList.map(pochMemberFromRaw)
    const isTournament = Array.isArray(entry.team)
    const rule = entry.rule === 'single' ? 'single' : 'double'
    let title
    if (isTournament) {
      const event = String(entry.event ?? '赛事').trim()
      title = `${event} · 第${entry.placement ?? '?'}名（${entry.player ?? '未知选手'}）`
    } else {
      const tier = entry.tier ? String(entry.tier) : '大师球'
      title = `${String(entry.displayName ?? entry.handle ?? '未知选手').trim()} · ${tier}${rule === 'single' ? '单打' : '双打'}`
    }
    const updatedAt = entry.date ? new Date(entry.date).toISOString() : generatedAt
    // 规则：来源给了（entry.format）以来源为准；没给的按日期推断（见 inferPochRegulation）。
    const regulation = entry.format ? String(entry.format) : inferPochRegulation(updatedAt)
    // 选手：锦标赛队伍用 entry.player，天梯队伍用 displayName/handle。
    const player = isTournament
      ? entry.player
      : (entry.displayName ?? entry.handle)
    descriptors.push({
      id: `poch-${entry.id}`,
      title: title.slice(0, 80),
      format: rule,
      source: 'poch',
      ...(player ? { player: String(player).trim() } : {}),
      ...(isTournament && entry.placement ? { rank: entry.placement } : {}),
      ...(!isTournament && typeof entry.rating === 'number' ? { rating: entry.rating } : {}),
      ...(entry.code ? { rentalCode: String(entry.code) } : {}),
      regulation,
      updatedAt,
      rawMembers,
      _signature: pochSignature(rawMembers),
      ...(entry.format ? {} : { _regulationInferred: true }),
    })
  }
  console.log(`[sync-data:poch] flight payload 解析出 ${rawEntries} 条队伍记录`)
  // 同一构筑去重：优先保留带租借码的记录。
  const bySignature = new Map()
  let deduped = 0
  for (const d of descriptors) {
    const prev = bySignature.get(d._signature)
    if (!prev) {
      bySignature.set(d._signature, d)
    } else {
      deduped++
      if (d.rentalCode && !prev.rentalCode) bySignature.set(d._signature, d)
    }
  }
  const unique = [...bySignature.values()]
  // 仅阵容队伍（X 帖只发了六只成员，未公布招式/特性/道具/性格）不是完整配置，
  // 不进种子，单独计数，不记为失败。
  let rosterOnly = 0
  const full = unique.filter((d) => {
    const ok = d.rawMembers.every((m) => Array.isArray(m.movesEn) && m.movesEn.length > 0)
    if (!ok) rosterOnly++
    return ok
  })
  // 推断规则的队伍计数（poch 阶段统计，跨来源去重前；来源公布规则的队不计入）。
  const inferredRegulation = { 'M-D': 0, 'M-C': 0 }
  for (const d of full) {
    if (d._regulationInferred) inferredRegulation[d.regulation]++
    delete d._signature
    delete d._regulationInferred
  }
  const teams = await assembleTeams(full)
  return { teams, rawEntries, deduped, rosterOnly, inferredRegulation }
}


// ---------------------------------------------------------------------------
// 来源 3：pokemonchamp.club（浏览器 UA；只爬公开 HTML 队伍页，绝不碰 /api/）
// ---------------------------------------------------------------------------

const PCC_BASE = 'https://www.pokemonchamp.club'
const PCC_LIST_META = /<article class="content-card team-list-card"[\s\S]*?<\/article>/g

function parsePccListCard(cardHtml) {
  const idMatch = cardHtml.match(/\/en\/teams\/(\d+)\//)
  if (!idMatch) return null
  const titleMatch = cardHtml.match(/<h3><a href="\/en\/teams\/\d+\/">([\s\S]*?)<\/a><\/h3>/)
  const formatMatch =
    cardHtml.match(/<span>Format<\/span><b>(Doubles|Singles)<\/b>/) ??
    cardHtml.match(/team-season-badge">M-\d+ · (Doubles|Singles)</)
  const rankMatch = cardHtml.match(/<span>Rank<\/span><(?:strong|b)>Rank (\d+)<\/(?:strong|b)>/)
  const updatedMatch = cardHtml.match(/<span>Updated<\/span><b>([\d-]+)<\/b>/)
  const rentalMatch = cardHtml.match(/team-rental[\s\S]*?<b>([A-Z0-9]{10})<\/b>/)
  const playerMatch = cardHtml.match(/team-list-card__player[\s\S]*?data-no-i18n>([^<]+)</)
  return {
    id: idMatch[1],
    title: titleMatch ? decodeEntities(titleMatch[1]).trim() : '',
    format: formatMatch ? (formatMatch[1] === 'Singles' ? 'single' : 'double') : null,
    rank: rankMatch ? Number(rankMatch[1]) : undefined,
    updated: updatedMatch ? updatedMatch[1] : undefined,
    rentalCode: rentalMatch ? rentalMatch[1] : undefined,
    player: playerMatch ? playerMatch[1].trim() : undefined,
  }
}

const PCC_EV_RE = {
  hp: /HP\s*(\d+)/,
  atk: /Attack\s*(\d+)/,
  def: /Defense\s*(\d+)/,
  spa: /Sp\. Atk\s*(\d+)/,
  spd: /Sp\. Def\s*(\d+)/,
  spe: /Speed\s*(\d+)/,
}

/** 解析详情页 HTML 为原始队伍描述（format/rank 等来自列表页元数据）。 */
function parsePccDetail(html, meta) {
  const heroMatch = html.match(/<section class="detail-hero team-hero"([^>]*)>/)
  const heroAttrs = heroMatch ? heroMatch[1] : ''
  const attr = (name) => {
    const m = heroAttrs.match(new RegExp(`data-team-${name}="([^"]*)"`))
    return m ? decodeEntities(m[1]) : undefined
  }
  const regulation = attr('regulation')
  const dateStr = attr('date')
  const winRateRaw = attr('win-rate')
  const rankingRaw = attr('ranking')

  const rentalMatch = html.match(/<div class="rental-box">[\s\S]*?<strong>([A-Z0-9]{10})<\/strong>/)
  const rentalCode = rentalMatch ? rentalMatch[1] : meta.rentalCode

  const titleRaw = attr('title') ?? meta.title
  const title = titleRaw.replace(/\s*\|\s*《Pokémon Champions》.*$/, '').trim()

  const rawMembers = []
  for (const card of html.matchAll(/<article class="member-card"[^>]*>([\s\S]*?)<\/article>/g)) {
    const body = card[1]
    const nameMatch = body.match(/<h2><a[^>]*>([^<]+)<\/a><\/h2>/)
    if (!nameMatch) continue
    const field = (label) => {
      const m = body.match(new RegExp(`<dt>${label}<\\/dt><dd>([^<]*)<\\/dd>`))
      return m ? decodeEntities(m[1]).trim() : ''
    }
    // 性格/特性有时带括号注解，如 "Adamant（Attack↑、Sp. Atk↓）"，只取名前半部分。
    const cleanName = (s) => s.replace(/\s*[（(].*$/, '').trim()
    const evText = field('EVs')
    let points
    let pointsUnknown = true
    if (evText) {
      const p = { ...ZERO_POINTS }
      let ok = true
      for (const k of STAT_KEYS) {
        const m = evText.match(PCC_EV_RE[k])
        if (!m) {
          ok = false
          break
        }
        p[k] = Number(m[1])
      }
      if (ok) {
        points = p
        pointsUnknown = false
      }
    }
    const movesMatch = body.match(/<div class="move-pills">([\s\S]*?)<\/div>/)
    const movesEn = movesMatch
      ? [...movesMatch[1].matchAll(/<span>([^<]+)<\/span>/g)]
          .map((m) => decodeEntities(m[1]).trim())
          // “None”是站内空招式位的占位符，不是招式，直接去掉
          .filter((mv) => mv && mv.toLowerCase() !== 'none')
      : []
    rawMembers.push({
      speciesEn: decodeEntities(nameMatch[1]).trim(),
      ...(field('Items') ? { itemEn: field('Items') } : {}),
      ...(field('Ability') ? { abilityEn: cleanName(field('Ability')) } : {}),
      ...(field('Nature') ? { natureEn: cleanName(field('Nature')) } : {}),
      ...(pointsUnknown ? { pointsUnknown: true } : { points }),
      movesEn,
    })
  }

  const format = meta.format ?? null
  if (!format) {
    // 最早的一批归档队伍站内未核验赛制（data-filter 显示“待核验”），无法确定则跳过。
    fail('pokemonchamp', `${meta.id}：赛制未公布（站内标注待核验），跳过`)
    return null
  }
  const updatedAt = dateStr
    ? new Date(`${dateStr}T00:00:00Z`).toISOString()
    : meta.updated
      ? new Date(`${meta.updated}T00:00:00Z`).toISOString()
      : generatedAt
  return {
    id: `pokemonchamp-${meta.id}`,
    title,
    format,
    source: 'pokemonchamp',
    rank: rankingRaw && Number(rankingRaw) > 0 ? Number(rankingRaw) : meta.rank,
    winRate: winRateRaw && Number(winRateRaw) > 0 ? Number(winRateRaw) : undefined,
    rentalCode,
    regulation,
    updatedAt,
    rawMembers,
  }
}

async function fetchPokemonchamp() {
  // 枚举列表页：/en/teams/ 与 /en/teams/page/N/，直到 404 或无队伍卡片。
  const metas = new Map()
  let page = 1
  let totalPages = 0
  for (;;) {
    const url = page === 1 ? `${PCC_BASE}/en/teams/` : `${PCC_BASE}/en/teams/page/${page}/`
    let html
    try {
      html = await fetchText(url)
    } catch (e) {
      if (page > 1 && /HTTP 404/.test(e.message)) break // 翻到头了
      fail('pokemonchamp', `列表页 ${url} 抓取失败：${e.message}`)
      break
    }
    const cards = [...html.matchAll(PCC_LIST_META)]
    if (cards.length === 0) break
    totalPages = page
    for (const c of cards) {
      const meta = parsePccListCard(c[0])
      if (meta && !metas.has(meta.id)) metas.set(meta.id, meta)
    }
    console.log(`[sync-data:pokemonchamp] 列表页 ${page}：${cards.length} 支队伍`)
    page++
    if (page > 50) break // 安全上限
    await sleep(200)
  }
  console.log(`[sync-data:pokemonchamp] 共 ${totalPages} 页，${metas.size} 个队伍 id`)

  // 逐个拉详情页（并发 3，带间隔，礼貌爬取）。
  const descriptors = []
  const metaList = [...metas.values()]
  let done = 0
  await runPool(metaList, 3, async (meta) => {
    try {
      const html = await fetchText(`${PCC_BASE}/en/teams/${meta.id}/`)
      const d = parsePccDetail(html, meta)
      if (d) descriptors.push(d)
    } catch (e) {
      fail('pokemonchamp', `${meta.id}：详情页抓取失败：${e.message}`)
    } finally {
      done++
      if (done % 25 === 0) console.log(`[sync-data:pokemonchamp] 详情页进度 ${done}/${metaList.length}`)
      await sleep(120)
    }
  })
  const teams = await assembleTeams(descriptors)
  return { teams, pages: totalPages, ids: metas.size }
}

// ---------------------------------------------------------------------------
// 来源 4：PokeFeed（Next.js RSC payload；robots.txt 允许 /teams）
// ---------------------------------------------------------------------------

const POKEFEED_BASE = 'https://pokefeed.app'

/** 解码 Next.js flight payload：self.__next_f.push([1,"..."]) 里的 JS 字符串。 */
function decodeRscPayload(html) {
  const chunks = []
  const chunkRe = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g
  for (const m of html.matchAll(chunkRe)) {
    try {
      chunks.push(JSON.parse(`"${m[1]}"`))
    } catch {
      // 损坏的 chunk 直接跳过
    }
  }
  return chunks.join('')
}

/** 首字母大写（slug 回退用，如 "tapu-koko" → "Tapu Koko"）。 */
function titleCaseSlug(slug) {
  return slug
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

/**
 * PokeFeed 一支队伍的 slot → rawMember。names 是详情页 payload 自带的
 * slug→英文显示名映射（如 "lifeorb" → "Life Orb"）；缺失时用 slug 回退。
 */
function pokefeedMemberFromSlot(slot, names) {
  const disp = (slug) => (slug ? (names[slug] ?? titleCaseSlug(slug)) : undefined)
  // 超级进化：优先用 megaEvolvesTo 的显示名（"Mega Charizard Y"），
  // buildMember 的 parseForm 会把它拆回物种 + 形态。
  let speciesEn = disp(slot.species)
  if (slot.megaEvolvesTo && names[slot.megaEvolvesTo]) {
    speciesEn = names[slot.megaEvolvesTo]
  }
  const sp = slot.sp ?? {}
  const points = {
    hp: sp.hp ?? 0,
    atk: sp.atk ?? 0,
    def: sp.def ?? 0,
    spa: sp.spa ?? 0,
    spd: sp.spd ?? 0,
    spe: sp.spe ?? 0,
  }
  // 点数全为 0 = 来源未公布；含点数但合计≠66 时交给 buildTeam 按“未公布”处理。
  const pointsUnknown = Object.values(points).every((v) => v === 0)
  return {
    speciesEn,
    ...(slot.heldItem ? { itemEn: disp(slot.heldItem) } : {}),
    ...(slot.ability ? { abilityEn: disp(slot.ability) } : {}),
    ...(slot.nature ? { natureEn: disp(slot.nature) } : {}),
    ...(pointsUnknown ? { pointsUnknown: true } : { points }),
    movesEn: (slot.moves ?? []).filter(Boolean).map((mv) => disp(mv)),
  }
}

async function fetchPokeFeed() {
  const descriptors = []
  const byRegulation = {}
  // 按规则分页枚举（列表默认按投票排序，位次即投票名次）。
  for (const reg of ['m-d', 'm-c', 'm-b']) {
    let page = 1
    let totalPages = 1
    for (;;) {
      const url = `${POKEFEED_BASE}/teams?regulation=${reg}&page=${page}`
      let html
      try {
        html = await fetchText(url)
      } catch (e) {
        fail('pokefeed', `列表页 ${url} 抓取失败：${e.message}`)
        break
      }
      const payload = decodeRscPayload(html)
      const tc = payload.match(/"totalCount":(\d+)/)
      if (tc) totalPages = Math.max(1, Math.ceil(Number(tc[1]) / 10))
      const hrefs = [
        ...new Set([...html.matchAll(/href="(\/teams\/[^"]+)"/g)].map((m) => m[1])),
      ]
      console.log(`[sync-data:pokefeed] 列表页 ${reg} 第 ${page}/${totalPages} 页：${hrefs.length} 支`)
      if (hrefs.length === 0) break
      hrefs.forEach((h, i) => {
        descriptors.push({
          slug: h.replace('/teams/', ''),
          regulationId: reg,
          voteRank: (page - 1) * 10 + i + 1,
          url: `${POKEFEED_BASE}${h}`,
        })
      })
      if (page >= totalPages) break
      page++
      if (page > 40) break // 安全上限
      await sleep(150)
    }
  }
  // 详情页逐个拉（并发 3，带间隔，礼貌爬取）。
  const teams = []
  const seenSlug = new Set()
  await runPool(descriptors, 3, async (d) => {
    if (seenSlug.has(d.slug)) return
    seenSlug.add(d.slug)
    try {
      const html = await fetchText(d.url)
      const payload = decodeRscPayload(html)
      const key = '"team":{"regulationId"'
      const idx = payload.indexOf(key)
      if (idx < 0) {
        fail('pokefeed', `${d.slug}：详情页无配队 JSON，跳过`)
        return
      }
      const start = payload.lastIndexOf('{"team"', idx)
      const objText = extractJsonObject(payload, start)
      if (!objText) {
        fail('pokefeed', `${d.slug}：配队 JSON 提取失败，跳过`)
        return
      }
      let obj
      try {
        obj = JSON.parse(objText)
      } catch {
        fail('pokefeed', `${d.slug}：配队 JSON 解析失败，跳过`)
        return
      }
      const inner = obj.team ?? obj
      const names = obj.names ?? {}
      const slots = inner?.team?.slots
      if (!Array.isArray(slots) || slots.length !== 6) {
        fail('pokefeed', `${d.slug}：配队成员数不是 6（${slots?.length}），跳过`)
        return
      }
      const codeM = payload.match(/"code"\s*:\s*"([A-Z0-9]{10})"/)
      // 标题取 HTML <title>（payload 里的 "title" 字段常命中无关卡片）。
      // 格式如 "Hyper Offense Regidrago + Dengo | PokeFeed"。
      const htmlTitleM = html.match(/<title>([^<]+)<\/title>/)
      let teamTitle = htmlTitleM ? htmlTitleM[1].replace(/\s*\|\s*PokeFeed.*$/, '').trim() : ''
      if (teamTitle === 'PokeFeed' || teamTitle.length < 2) teamTitle = ''
      const dateM = payload.match(/"(?:createdAt|updatedAt|publishedAt)"\s*:\s*"([^"]+)"/)
      const rawMembers = slots.map((s) => pokefeedMemberFromSlot(s, names))
      const regulation = `M-${d.regulationId.slice(2).toUpperCase()}`
      byRegulation[regulation] = (byRegulation[regulation] ?? 0) + 1
      const team = await buildTeam({
        id: `pokefeed-${d.slug}`,
        title: teamTitle,
        format: inner.format === 'singles' ? 'single' : 'double',
        source: 'pokefeed',
        rank: d.voteRank,
        ...(codeM ? { rentalCode: codeM[1] } : {}),
        regulation,
        updatedAt: dateM ? new Date(dateM[1]).toISOString() : generatedAt,
        rawMembers,
      })
      if (team) {
        if (!team.title) team.title = team.members.map((m) => m.speciesZh).join('、')
        teams.push(team)
      }
    } catch (e) {
      fail('pokefeed', `${d.slug}：详情页抓取失败：${e.message}`)
    } finally {
      await sleep(120)
    }
  })
  return { teams, byRegulation }
}

// ---------------------------------------------------------------------------
// 来源 5：Pikalytics（真实锦标赛队伍表；不接 Showdown 使用率、不合成能力点）
// ---------------------------------------------------------------------------

const PIK_BASE = 'https://www.pikalytics.com'
const PIK_MIN_TOURNAMENT_PLAYERS = 32 // 只取 32 人以上的赛事
const PIK_TOP_TEAMS_PER_TOURNAMENT = 8 // 每场赛事只取前 8 名

/** 从锦标赛页 HTML 里提取 window.__TOURNAMENTS_DATA__ JSON。 */
function extractTournamentsBlob(html) {
  const key = 'window.__TOURNAMENTS_DATA__ = '
  const start = html.indexOf(key)
  if (start < 0) return null
  const objText = extractJsonObject(html, html.indexOf('{', start + key.length))
  if (!objText) return null
  try {
    return JSON.parse(objText)
  } catch {
    return null
  }
}

/** 战绩 "9-2" / "9-2-0" → { winRate, battles }（真实赛事战绩）。 */
function parseTournamentRecord(record) {
  const parts = String(record ?? '').split('-').map(Number)
  if (parts.length < 2 || parts.some((n) => !Number.isFinite(n) || n < 0)) return {}
  const [w, l, t = 0] = parts
  if (w + l === 0) return { battles: w + l + t }
  return { winRate: Math.round((w / (w + l)) * 100), battles: w + l + t }
}

/**
 * 解析 Limitless 队伍表页。首选 <script> 里的 Showdown 文本
 * （const teamlist = `...`，\n 是字面转义），拿不到时回退到
 * <div class="pkmn"> 结构。返回 parseShowdownPaste 格式的 rawMembers
 * （无 EVs 行 → 全部 pointsUnknown），或 null。
 */
function parseLimitlessTeamlist(html) {
  const scriptMatch = html.match(/const teamlist = `([\s\S]*?)`\n/)
  if (scriptMatch) {
    const paste = scriptMatch[1]
      .replace(/\\n/g, '\n')
      .replace(/\\`/g, '`')
      .replace(/\\\$/g, '$')
    const members = parseShowdownPaste(paste)
    if (members.length === 6) return members
  }
  const members = []
  for (const block of html.matchAll(/<div class="pkmn">([\s\S]*?)<\/ul><\/div>/g)) {
    const body = block[1]
    const nameMatch = body.match(/<div class="name">[\s\S]*?<span>([^<]+)<\/span>/)
    if (!nameMatch) continue
    const itemMatch = body.match(/<div class="item">([^<]+)<\/div>/)
    const abilityMatch = body.match(/<div class="ability">Ability:\s*([^<]+)<\/div>/)
    const natureMatch = body.match(/<div class="nature">([^<]+) Nature<\/div>/)
    const movesMatch = body.match(/<ul class="attacks">([\s\S]*?)<\/ul>/)
    const movesEn = movesMatch
      ? [...movesMatch[1].matchAll(/<li>([^<]+)<\/li>/g)].map((m) => m[1].trim())
      : []
    members.push({
      speciesEn: decodeEntities(nameMatch[1]).trim(),
      ...(itemMatch ? { itemEn: decodeEntities(itemMatch[1]).trim() } : {}),
      ...(abilityMatch ? { abilityEn: decodeEntities(abilityMatch[1]).trim() } : {}),
      ...(natureMatch ? { natureEn: natureMatch[1].trim() } : {}),
      pointsUnknown: true,
      movesEn,
    })
  }
  return members.length === 6 ? members : null
}

/**
 * Pikalytics 队伍名里的形态后缀 → 超级进化判定。返回 ''（非超级进化）
 * 或 'X' / 'Y' / 'Z' / 'plain'。Limitless 的物种名本身不带超级进化信息，
 * 靠这个后缀补；超级石道具名带 Z 时 megaFromItem 认不出来，也靠它。
 */
function pikMegaSuffix(pikName) {
  const m = (pikName ?? '').match(/-Mega-([XYZ])$/)
  if (m) return m[1]
  if (/-Mega$/.test(pikName ?? '')) return 'plain'
  return ''
}

/** 米立龙形态（Curly/Droopy/Stretchy）在种子里不区分，统一去掉。 */
function stripTatsugiriForm(speciesEn) {
  return speciesEn.replace(/^Tatsugiri-(Curly|Droopy|Stretchy)$/, 'Tatsugiri')
}

/**
 * 交叉核对用：把两边的物种名化成可比的基础名（去掉超级进化/地区形态/
 * 性别/米立龙形态后缀）。花叶蒂特殊：Pikalytics 只写 "Floette-Mega"，
 * Limitless 那边是 "Floette-Eternal" 或 "Floette"，都算同一物种。
 * 注意两边的写法不统一：Pikalytics 有 "Indeedee-F"（Limitless 的 parseForm
 * 会把 -F 拆成性别，只留 "Indeedee"）、"Tatsugiri Droopy Form"（空格写法，
 * Limitless 是 "Tatsugiri-Droopy"）、"Lycanroc-Dusk"（Limitless 的 parseForm
 * 不认 -Dusk 后缀），比对时两边都要剥干净，只比基础物种。
 */
function pikNameBaseForCompare(pikName) {
  return (pikName ?? '')
    .replace(/^(Hisuian|Galarian|Alolan|Paldean)\s+/, '')
    .replace(/^Tatsugiri (Curly|Droopy|Stretchy) Form$/, 'Tatsugiri')
    .replace(/-(Mega-[XYZ]|Mega|Hisui|Alola|Galar|Paldea|Dusk)$/, '')
    .replace(/-(Curly|Droopy|Stretchy)(-Mega)?$/, '')
    .replace(/-[FM]$/, '')
    .toLowerCase()
}
function pasteSpeciesBaseForCompare(speciesEn) {
  const base = stripTatsugiriForm(parseForm(speciesEn).speciesEn)
  return base.replace(/-Dusk$/, '').toLowerCase()
}
function speciesBasesMatch(pikName, pasteSpeciesEn) {
  const a = pikNameBaseForCompare(pikName)
  const b = pasteSpeciesBaseForCompare(pasteSpeciesEn)
  if (a === b) return true
  if (a === 'floette' && b === 'floette-eternal') return true
  return false
}

async function fetchPikalytics() {
  const stats = {
    tournamentsSeen: 0,
    qualified: 0,
    top8: 0,
    limitlessOk: 0,
    limitlessFail: 0,
    mismatchSkipped: 0,
  }
  // 枚举：先拉赛事列表页取最新一个赛事 slug，再拉它的详情页拿到
  // 最近 50 场赛事的 manifest（每页详情都带同一份 manifest）。
  let manifest = null
  try {
    const listHtml = await fetchText(`${PIK_BASE}/tournaments`)
    const listBlob = extractTournamentsBlob(listHtml)
    const firstSlug = listBlob?.manifest?.tournaments?.[0]?.slug
    if (!firstSlug) {
      fail('pikalytics', '赛事列表页无 manifest，跳过')
      return { teams: [], ...stats }
    }
    const seedHtml = await fetchText(`${PIK_BASE}/tournaments/limitless/${firstSlug}`)
    manifest = extractTournamentsBlob(seedHtml)?.manifest?.tournaments ?? null
  } catch (e) {
    fail('pikalytics', `枚举失败：${e.message}`)
    return { teams: [], ...stats }
  }
  if (!manifest?.length) {
    fail('pikalytics', '赛事 manifest 为空，跳过')
    return { teams: [], ...stats }
  }
  console.log(`[sync-data:pikalytics] 最近赛事 manifest ${manifest.length} 场`)

  const descriptors = []
  for (const entry of manifest) {
    let blob
    try {
      blob = extractTournamentsBlob(
        await fetchText(`${PIK_BASE}/tournaments/limitless/${entry.slug}`),
      )
    } catch (e) {
      fail('pikalytics', `${entry.slug}：详情页抓取失败：${e.message}`)
      continue
    }
    if (!blob?.tournament) continue
    stats.tournamentsSeen++
    const tn = blob.tournament
    if (
      tn.format !== 'Regulation M-D' ||
      tn.status !== 'finished' ||
      (tn.decklistCount ?? 0) < PIK_MIN_TOURNAMENT_PLAYERS
    ) {
      continue
    }
    stats.qualified++
    const teams = [...(blob.teams ?? [])]
      .sort((a, b) => (a.ranking ?? 999) - (b.ranking ?? 999))
      .slice(0, PIK_TOP_TEAMS_PER_TOURNAMENT)
    for (const team of teams) {
      stats.top8++
      const author = String(team.author ?? '').trim()
      if (!author || !team.link) {
        fail('pikalytics', `${entry.slug}：队伍缺选手或详情链接，跳过`)
        continue
      }
      let rawMembers
      try {
        const html = await fetchText(team.link)
        rawMembers = parseLimitlessTeamlist(html)
      } catch (e) {
        stats.limitlessFail++
        fail('pikalytics', `${entry.slug}/${author}：Limitless 队伍表抓取失败：${e.message}`)
        continue
      }
      if (!rawMembers) {
        stats.limitlessFail++
        fail('pikalytics', `${entry.slug}/${author}：Limitless 队伍表解析失败，跳过`)
        continue
      }
      // 交叉核对：六只物种顺序与 Pikalytics 队伍名一致才采信；
      // 对不上说明两边数据错位，整支跳过（不猜）。
      let mismatch = false
      for (let i = 0; i < 6; i++) {
        if (!speciesBasesMatch(team.pokemon?.[i]?.name, rawMembers[i].speciesEn)) {
          mismatch = true
          break
        }
      }
      if (mismatch) {
        stats.mismatchSkipped++
        fail(
          'pikalytics',
          `${entry.slug}/${author}：物种与 Pikalytics 队伍表对不上，跳过`,
        )
        continue
      }
      stats.limitlessOk++
      // 成员：物种与性格等明细以 Limitless 为准（Pikalytics 那份有截断与笔误，
      // 如 "Fake"、"Dazzing Gleam"、空特性）；超级进化形态以 Pikalytics
      // 队伍名后缀为准（Limitless 物种名不带超级进化信息）；能力点一律未知。
      const members = rawMembers.map((m, i) => {
        let speciesEn = stripTatsugiriForm(m.speciesEn)
        const mega = pikMegaSuffix(team.pokemon?.[i]?.name)
        if (mega) speciesEn = mega === 'plain' ? `Mega ${speciesEn}` : `Mega ${speciesEn} ${mega}`
        let itemEn = m.itemEn
        if (itemEn && /^(nothing|no item)$/i.test(itemEn)) itemEn = undefined // 无道具
        return {
          speciesEn,
          ...(itemEn ? { itemEn } : {}),
          ...(m.abilityEn ? { abilityEn: m.abilityEn } : {}),
          ...(m.natureEn ? { natureEn: m.natureEn } : {}),
          pointsUnknown: true, // Pikalytics 不公布能力点数，绝不编造
          movesEn: m.movesEn,
        }
      })
      const record = parseTournamentRecord(team.record)
      const eventName = String(tn.name ?? entry.slug).trim()
      descriptors.push({
        id: `pikalytics-${entry.slug}-${slugifyEnglish(author)}`,
        title: `${author} · ${eventName} · ${team.record ?? ''}`.slice(0, 80),
        format: 'double', // VGC 锦标赛即双打
        source: 'pikalytics',
        // 选手 / 赛事 / 战绩原文（展示侧按此约定读；缺字段时回落解析原标题）。
        player: author,
        tournament: eventName,
        ...(team.record ? { record: String(team.record).trim() } : {}),
        ...(typeof team.ranking === 'number' && team.ranking > 0 ? { rank: team.ranking } : {}),
        ...record,
        regulation: 'M-D',
        updatedAt: tn.date
          ? new Date(tn.date).toISOString()
          : entry.updatedAt
            ? new Date(entry.updatedAt).toISOString()
            : generatedAt,
        rawMembers: members,
      })
      await sleep(150)
    }
    await sleep(200)
  }
  const teams = await assembleTeams(descriptors)
  return { teams, ...stats }
}


// ---------------------------------------------------------------------------
// 来源 6：Limitless VGC 官方大赛（limitlessvgc.com，2026-12-13 接入）
// ---------------------------------------------------------------------------
//
// 官方 Regional / International / Worlds 的完整队伍表（数据源自述为
// rk9.gg / playlatam.net 的公开队伍单），SSR 直出、无需登录，
// robots.txt 为 User-agent: * / Disallow:（空，全放行）。
// 枚举：/tournaments 列表页第一页（最近 25 场官方大赛）；逐场拉
// /tournaments/<id>/teams 一页含全部已公布队伍（Day2 全量，如拉斯维加斯
// 984 人公布 282 支），页头有明确 Regulation Set 与日期。
// 只收宝冠军规则（M-A 到 M-D）的场次，每场取前 32 名；能力点不公布，
// 一律 pointsUnknown 显示“未公布”，绝不编造。
// 与 pikalytics 的区别：pikalytics 是 Limitless 社区赛（play.limitlesstcg.com）
// 前 8 名，这里是官方大赛本体，补上 RK9 大赛拉不到的缺口。

const LV_BASE = 'https://limitlessvgc.com'
const LV_MAX_TOURNAMENTS = 15 // 列表页最近 15 场官方大赛
const LV_TOP_TEAMS_PER_TOURNAMENT = 32 // 每场取前 32 名
const LV_REGULATIONS = new Set(['M-A', 'M-B', 'M-C', 'M-D'])

/** Limitless 物种展示名 → 种子口径（地区形态/性别/永恒之花改后缀写法）。 */
function lvSpeciesEn(name) {
  const s = decodeEntities(name).trim()
  const regional = s.match(/^(Hisuian|Alolan|Galarian|Paldean)\s+(.+)$/)
  if (regional) {
    const suffix = { Hisuian: 'Hisui', Alolan: 'Alola', Galarian: 'Galar', Paldean: 'Paldea' }[regional[1]]
    return `${regional[2]}-${suffix}`
  }
  const gender = s.match(/^(Female|Male)\s+(.+)$/)
  if (gender) return `${gender[2]}-${gender[1] === 'Female' ? 'F' : 'M'}`
  if (s === 'Eternal Flower Floette') return 'Floette-Eternal'
  return s
}

/** 解析官方大赛 teams 页：返回 { regulation, dateText, teams: [{rank, player, rawMembers}] }。 */
function parseLimitlessOfficialTeams(html) {
  const regMatch = html.match(/Regulation Set (M-[A-D])/)
  const regulation = regMatch ? regMatch[1] : null
  const dateMatch = html.match(/(\d{1,2}(?:st|nd|rd|th)?\s+[A-Z][a-z]+\s+\d{4})\s*•/)
  const teams = []
  for (const block of html.split('<div class="tournament-decklist">').slice(1)) {
    const head = block.match(/teamlist-toggle"[^>]*>(\d+)(?:st|nd|rd|th)\s+([^<]+)</)
    if (!head) continue
    const rank = Number(head[1])
    const player = decodeEntities(head[2]).trim()
    const rawMembers = []
    for (const pm of block.matchAll(/<div class="pkmn"[^>]*>([\s\S]*?)(?=<div class="pkmn"|<\/section>|$)/g)) {
      const body = pm[1]
      const nameMatch = body.match(/<div class="name">\s*<a[^>]*>([^<]+)<\/a>/)
      if (!nameMatch) continue
      const itemMatch = body.match(/<div class="item">([^<]+)<\/div>/)
      const abilityMatch = body.match(/<div class="ability">Ability:\s*([^<]+)<\/div>/)
      const natureMatch = body.match(/<div class="nature">([^<]+) Nature<\/div>/)
      const movesMatch = body.match(/<ul class="moves">([\s\S]*?)<\/ul>/)
      const movesEn = movesMatch
        ? [...movesMatch[1].matchAll(/<li>([^<]+)<\/li>/g)].map((m) => decodeEntities(m[1]).trim())
        : []
      let itemEn = itemMatch ? decodeEntities(itemMatch[1]).trim() : undefined
      if (itemEn && /^(nothing|no item)$/i.test(itemEn)) itemEn = undefined
      rawMembers.push({
        speciesEn: lvSpeciesEn(nameMatch[1]),
        ...(itemEn ? { itemEn } : {}),
        ...(abilityMatch ? { abilityEn: decodeEntities(abilityMatch[1]).trim() } : {}),
        ...(natureMatch ? { natureEn: natureMatch[1].trim() } : {}),
        pointsUnknown: true, // 官方队伍表不公布能力点，绝不编造
        movesEn,
      })
      if (rawMembers.length === 6) break
    }
    if (rawMembers.length === 6) teams.push({ rank, player, rawMembers })
  }
  return { regulation, dateText: dateMatch ? dateMatch[1] : null, teams }
}

async function fetchLimitlessOfficial() {
  const stats = { tournamentsSeen: 0, qualified: 0, candidates: 0, skippedRegulation: 0 }
  let listHtml
  try {
    listHtml = await fetchText(`${LV_BASE}/tournaments`)
  } catch (e) {
    fail('limitless', `赛事列表抓取失败：${e.message}`)
    return { teams: [], ...stats }
  }
  const entries = []
  const seen = new Set()
  for (const m of listHtml.matchAll(/href="\/tournaments\/(\d+)"[^>]*>([^<]+)</g)) {
    const id = m[1]
    const name = decodeEntities(m[2]).trim()
    if (!name || seen.has(id)) continue
    seen.add(id)
    entries.push({ id, name })
    if (entries.length >= LV_MAX_TOURNAMENTS) break
  }
  console.log(`[sync-data:limitless] 官方大赛列表 ${entries.length} 场`)
  const descriptors = []
  for (const entry of entries) {
    let parsed
    try {
      parsed = parseLimitlessOfficialTeams(
        await fetchText(`${LV_BASE}/tournaments/${entry.id}/teams`),
      )
    } catch (e) {
      fail('limitless', `${entry.name}：teams 页抓取失败：${e.message}`)
      continue
    }
    stats.tournamentsSeen++
    if (!parsed.regulation || !LV_REGULATIONS.has(parsed.regulation)) {
      stats.skippedRegulation++
      continue
    }
    if (parsed.teams.length === 0) continue
    stats.qualified++
    const date = parsed.dateText ? new Date(parsed.dateText.replace(/(\d+)(st|nd|rd|th)/, '$1')) : null
    const updatedAt = date && Number.isFinite(date.getTime()) ? date.toISOString() : generatedAt
    const top = parsed.teams
      .sort((a, b) => a.rank - b.rank)
      .slice(0, LV_TOP_TEAMS_PER_TOURNAMENT)
    for (const team of top) {
      stats.candidates++
      descriptors.push({
        id: `limitless-${entry.id}-${team.rank}-${slugifyEnglish(team.player)}`,
        title: `${team.player} · ${entry.name} · 第${team.rank}名`.slice(0, 80),
        format: 'double',
        source: 'limitless',
        player: team.player,
        tournament: entry.name,
        record: `第${team.rank}名`,
        rank: team.rank,
        regulation: parsed.regulation,
        updatedAt,
        rawMembers: team.rawMembers,
      })
    }
    await sleep(300)
  }
  const teams = await assembleTeams(descriptors)
  return { teams, ...stats }
}

// ---------------------------------------------------------------------------
// 来源 7：Victory Road 官方大赛（香港 / 新加坡 Premier Ball League）
// ---------------------------------------------------------------------------
//
// 2026-12-25 Mark 决定收录：香港 PBL 大师组前 16（M-C，2026-12-05）+
// 新加坡 PBL 大师组有 OTS 的 13 支（M-D，2026-12-12；第 3/4/12 名无 OTS
// 不收）。两场都是已完赛的历史赛事，硬编码事件清单，不做发现机制；以后
// 新增同类赛事往 VR_EVENTS 里加一条即可（只取大师组成绩表，青少年组不收）。
//
// 数据链：Victory Road 页走 WP REST 正文（content.rendered），解析第一张
// 带 OTS/Replica 表头的成绩表（名次/战绩/选手/OTS 链接/租借码）；配置走
// vrpastes 前端自己的公开后端 API（vrpaste-backend.vercel.app，2026-12-25
// 实测：物种/道具/特性/性格/四招式齐全，无能力点、无租借码）。
// 能力点未公布，恒 pointsUnknown，显示“未公布”，绝不编造。
// vrpastes robots 要求 Crawl-delay 1，逐支间隔 1 秒。
// 密码保护的 paste 直接跳过，不尝试验证。

const VR_EVENTS = [
  {
    slug: '2027-hong-kong-pbl',
    tournament: '2027 Hong Kong Premier Ball League',
    regulation: 'M-C',
    date: '2026-12-05',
  },
  {
    slug: '2027-singapore-pbl',
    tournament: '2027 Singapore Premier Ball League',
    regulation: 'M-D',
    date: '2026-12-12',
  },
]

/** 去标签取纯文本（选手名可能带 x.com 链接、HTML 实体）。 */
function vrCellText(html) {
  return decodeEntities(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
}

/**
 * 解析大师组成绩表：第一张表头含 OTS 与 Replica 的表。
 * 列序固定：# | Swiss | Flag | Player | Prize | Team | OTS | Replica。
 * 返回 [{rank, record, player, otsId|null, rentalCode|null}]；结构对不上
 * 返回 null（调用方记 failure，不静默收错）。
 */
function parseVictoryRoadMasters(html) {
  const tables = html.match(/<table[\s\S]*?<\/table>/gi) ?? []
  for (const table of tables) {
    if (!/>\s*OTS\s*</.test(table) || !/>\s*Replica\s*</.test(table)) continue
    const rows = table.match(/<tr[\s\S]*?<\/tr>/gi) ?? []
    const out = []
    for (const row of rows.slice(1)) {
      const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1])
      if (cells.length < 8) continue
      const rank = Number(vrCellText(cells[0]))
      if (!Number.isInteger(rank) || rank < 1) continue
      const otsMatch = cells[6].match(/vrpastes\.com\/([A-Za-z0-9]{6,})/)
      const replica = vrCellText(cells[7]).replace(/\s+/g, '')
      out.push({
        rank,
        record: vrCellText(cells[1]),
        player: vrCellText(cells[3]),
        otsId: otsMatch ? otsMatch[1] : null,
        rentalCode: replica || null,
      })
    }
    if (out.length > 0) return out
  }
  return null
}

async function fetchVictoryRoad() {
  const stats = { tournamentsSeen: 0, candidates: 0, withOts: 0, otsOk: 0, otsFail: 0 }
  const descriptors = []
  for (const event of VR_EVENTS) {
    stats.tournamentsSeen++
    let masters
    try {
      const url = `https://victoryroad.pro/wp-json/wp/v2/pages?slug=${event.slug}&_fields=content`
      const data = await fetchJson(url)
      const html = Array.isArray(data) ? data[0]?.content?.rendered : null
      if (!html) throw new Error('WP REST 正文为空')
      masters = parseVictoryRoadMasters(html)
      if (!masters) throw new Error('大师组成绩表解析失败（结构可能已变）')
    } catch (e) {
      fail('victoryroad', `${event.tournament} 页面抓取失败：${e.message}`)
      continue
    }
    // 断言：大师组前 16，行数不对说明页面结构变了，宁可整场不收也不收错。
    if (masters.length !== 16) {
      fail('victoryroad', `${event.tournament} 大师表行数 ${masters.length} ≠ 16，整场跳过`)
      continue
    }
    for (const entry of masters) {
      stats.candidates++
      if (!entry.otsId) continue // 无 OTS 不收（新加坡第 3/4/12 名）
      stats.withOts++
      let paste
      try {
        paste = await fetchJson(
          `https://vrpaste-backend.vercel.app/api/paste/${entry.otsId}?lang=english`,
        )
      } catch (e) {
        stats.otsFail++
        fail('victoryroad', `${event.tournament} 第${entry.rank}名 OTS 拉取失败：${e.message}`)
        await sleep(1000)
        continue
      }
      await sleep(1000) // vrpastes robots Crawl-delay: 1
      if (!paste || paste.hasPassword || paste.is_encrypted || !Array.isArray(paste.teams)) {
        stats.otsFail++
        fail('victoryroad', `${event.tournament} 第${entry.rank}名 OTS 不可用（密码保护或结构异常），跳过`)
        continue
      }
      // 规则交叉校验：API format 与事件标注不一致就跳过，不猜。
      const regMatch = String(paste.format ?? '').match(/Regulation Set (M-[A-D])/)
      if (!regMatch || regMatch[1] !== event.regulation) {
        stats.otsFail++
        fail(
          'victoryroad',
          `${event.tournament} 第${entry.rank}名 OTS 规则 ${paste.format ?? '未知'} 与标注 ${event.regulation} 不一致，跳过`,
        )
        continue
      }
      const rawMembers = paste.teams.map((m) => ({
        speciesEn: m.species,
        itemEn: m.item || undefined,
        abilityEn: m.ability || undefined,
        natureEn: m.nature || undefined,
        pointsUnknown: true,
        movesEn: Array.isArray(m.moves) ? m.moves : [],
      }))
      if (rawMembers.length !== 6 || rawMembers.some((m) => !m.speciesEn || m.movesEn.length !== 4)) {
        stats.otsFail++
        fail('victoryroad', `${event.tournament} 第${entry.rank}名 OTS 成员不完整，跳过`)
        continue
      }
      stats.otsOk++
      descriptors.push({
        id: `victoryroad-${event.slug}-${entry.rank}-${entry.otsId}`,
        title: `${entry.player} · ${event.tournament} · 第${entry.rank}名`.slice(0, 80),
        format: 'double',
        source: 'victoryroad',
        rank: entry.rank,
        ...(entry.rentalCode ? { rentalCode: entry.rentalCode } : {}),
        regulation: event.regulation,
        updatedAt: new Date(`${event.date}T00:00:00Z`).toISOString(),
        player: entry.player,
        tournament: event.tournament,
        record: `第${entry.rank}名`,
        rawMembers,
      })
    }
  }
  const teams = await assembleTeams(descriptors)
  return { teams, ...stats }
}

// ---------------------------------------------------------------------------
// 附加：上榜宝可梦中文名 / 图鉴编号（供使用率页签离线显示中文名）
// ---------------------------------------------------------------------------

/** 拉当前赛季双打+单打榜单，生成 names.json（{slug, nameEn, nameZh, id}）。 */
async function fetchRankedNames() {
  const seen = new Set()
  const pokemon = []
  for (const format of ['Doubles', 'Singles']) {
    let data
    try {
      const res = await fetch(
        `https://championsbattledata.com/api/rankings?format=${format}&season=Current`,
      )
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      data = await res.json()
    } catch (e) {
      console.warn(`[sync-data] 上榜名单（${format}）拉取失败：${e.message}`)
      continue
    }
    const rankings = Array.isArray(data.rankings) ? data.rankings : []
    const tasks = rankings
      .filter((r) => typeof r.slug === 'string' && !seen.has(r.slug))
      .map((r) => {
        seen.add(r.slug)
        return r
      })
    await runPool(tasks, 5, async (r) => {
      try {
        // 用 slug 查物种（name 里的特殊字符如 Flabébé 的 é 会干扰 slug 化）
        const info = await speciesInfo(r.slug)
        pokemon.push({
          slug: r.slug,
          nameEn: r.name,
          nameZh: info.zh,
          id: info.id,
        })
      } catch (e) {
        console.warn(`[sync-data] ${r.slug} 物种信息查询失败：${e.message}`)
        pokemon.push({ slug: r.slug, nameEn: r.name, nameZh: null, id: 0 })
      }
    })
  }
  pokemon.sort((a, b) => a.slug.localeCompare(b.slug))
  return pokemon
}

// ---------------------------------------------------------------------------
// 跨来源去重 + 新旧排序（用户要求：新规则、新赛季在前，从新到旧往下排）
// ---------------------------------------------------------------------------

/** 规则新旧 rank：M-D 最新。 */
const REGULATION_RANK = { 'M-D': 4, 'M-C': 3, 'M-B': 2, 'M-A': 1 }

/**
 * 队伍完整配置签名（不含能力点数——poch 不公布点数，含点数会把同一队
 * 判成两队）。成员先按物种+道具+特性+性格+招式（招式内排序）排好再拼。
 */
function teamConfigSignature(team) {
  return team.members
    .map((m) => {
      const moves = [...(m.movesEn ?? [])].sort().join(',')
      return [
        m.speciesEn,
        m.form ?? '',
        m.itemEn ?? '',
        m.abilityEn ?? '',
        m.natureEn ?? '',
        moves,
      ].join('|')
    })
    .sort()
    .join(';')
}

/** 数据完整度评分（去重保留更完整的一条时用）。 */
function teamCompleteness(team) {
  let score = 0
  if (team.rentalCode) score += 2
  if (team.winRate != null) score += 1
  if (team.battles != null) score += 1
  if (team.members.some((m) => !m.pointsUnknown)) score += 1
  return score
}

/**
 * 全局去重：先按租借码，再按完整配置签名；保留更完整、更新的一条。
 * 返回 { teams, codeDupes, sigDupes }。
 */
function dedupeTeams(teams) {
  const byCode = new Map()
  const bySig = new Map()
  let codeDupes = 0
  let sigDupes = 0
  const kept = []
  for (const team of teams) {
    const code = team.rentalCode
    const sig = teamConfigSignature(team)
    const prevCode = code ? byCode.get(code) : undefined
    const prevSig = bySig.get(sig)
    const prev = prevCode ?? prevSig
    if (prev) {
      if (prevCode) codeDupes++
      else sigDupes++
      const better =
        teamCompleteness(team) > teamCompleteness(prev) ||
        (teamCompleteness(team) === teamCompleteness(prev) &&
          String(team.updatedAt ?? '') > String(prev.updatedAt ?? ''))
      if (better) {
        const idx = kept.indexOf(prev)
        if (idx >= 0) kept[idx] = team
        if (code) byCode.set(code, team)
        bySig.set(sig, team)
      }
      continue
    }
    kept.push(team)
    if (code) byCode.set(code, team)
    bySig.set(sig, team)
  }
  return { teams: kept, codeDupes, sigDupes }
}

/** 新旧排序：新规则在前，同规则内按更新时间从新到旧。 */
function sortTeamsNewestFirst(teams) {
  return [...teams].sort((a, b) => {
    const ra = REGULATION_RANK[a.regulation] ?? 0
    const rb = REGULATION_RANK[b.regulation] ?? 0
    if (ra !== rb) return rb - ra
    const da = String(a.updatedAt ?? '')
    const db = String(b.updatedAt ?? '')
    if (da !== db) return db.localeCompare(da)
    return 0 // 稳定排序，保留原有来源顺序
  })
}

/**
 * 能力点数必须完整：六只成员的能力点数必须全部公布。
 * pointsUnknown 表示来源未公布（或公布的数值不合法），绝不编造。
 * 注（2026-12-09，用户决定）：poch.ms 与 pikalytics 不公布能力点数，
 * 整支都没有点数，按放宽规则进种子（能力点显示“未公布”），所以
 * hasCompletePoints 只对 poch / pikalytics 以外来源执行；两家的豁免
 * 写在主流程的过滤里，不写进这个函数，免得以后有人误以为
 * “没能力点也能过”适用于所有来源。
 */
function hasCompletePoints(team) {
  return (
    Array.isArray(team.members) &&
    team.members.length === 6 &&
    team.members.every((m) => !m.pointsUnknown && m.points)
  )
}

/**
 * 道具条款 + 物种条款（宝冠军规则，M-A 到 M-D 各规则都写明 Species + Item 条款）：
 * 同一队伍里不能有两只宝可梦带相同道具，也不能有两只相同宝可梦。
 * 道具比对不区分大小写；没带道具的成员不计入；不同超级石是不同道具名，不会误伤。
 * 注意（2026-12-09）：此前 v1.1.5 起曾对 metapulse 放宽道具重复检查，理由是
 * MetaPulse 的队是按“每只最热门道具”拼出来的合成队，8 支里 8 支都因道具重复
 * 被剔除、胜率榜整个来源是空的。但放宽后 15 支重复道具的队伍漏进了种子
 * （如两只带生命宝珠），排位里根本用不了。现取消放宽：所有来源一视同仁，
 * MetaPulse 19 支里仍有 4 支道具不重复的能留下，胜率榜不断源。
 */
function hasLegalItemsAndSpecies(team) {
  if (!Array.isArray(team.members) || team.members.length !== 6) return false
  const items = new Map()
  const species = new Map()
  for (const m of team.members) {
    const item = (m.itemEn ?? '').trim().toLowerCase()
    if (item) {
      items.set(item, (items.get(item) ?? 0) + 1)
      if (items.get(item) >= 2) return false
    }
    const sp = (m.speciesEn ?? '').trim().toLowerCase()
    if (sp) {
      species.set(sp, (species.get(sp) ?? 0) + 1)
      if (species.get(sp) >= 2) return false
    }
  }
  return true
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

console.log(`[sync-data] 开始同步（generatedAt: ${generatedAt}）`)
await mkdir(seedDir, { recursive: true })
await loadNameCache()

const metapulseTeams = await fetchMetapulse()
console.log(`[sync-data:metapulse] 成功 ${metapulseTeams.length} 支`)
const pochResult = await fetchPoch()
console.log(
  `[sync-data:poch] 成功 ${pochResult.teams.length} 支（原始 ${pochResult.rawEntries} 条，去重 ${pochResult.deduped} 条，仅阵容跳过 ${pochResult.rosterOnly} 条，规则按日期推断 M-D ${pochResult.inferredRegulation['M-D']} / M-C ${pochResult.inferredRegulation['M-C']}）`,
)
const pccResult = await fetchPokemonchamp()
console.log(`[sync-data:pokemonchamp] 成功 ${pccResult.teams.length} 支（${pccResult.pages} 页，${pccResult.ids} 个 id）`)
const pokefeedResult = await fetchPokeFeed()
console.log(
  `[sync-data:pokefeed] 成功 ${pokefeedResult.teams.length} 支（${Object.entries(pokefeedResult.byRegulation)
    .map(([r, n]) => `${r} ${n}`)
    .join(' / ')}）`,
)
const pikalyticsResult = await fetchPikalytics()
console.log(
  `[sync-data:pikalytics] 成功 ${pikalyticsResult.teams.length} 支（${pikalyticsResult.tournamentsSeen} 场赛事，` +
    `${pikalyticsResult.qualified} 场达标，取前 8 名 ${pikalyticsResult.top8} 支，` +
    `Limitless 明细 ${pikalyticsResult.limitlessOk} 支成功 / ${pikalyticsResult.limitlessFail} 支失败，` +
    `物种对不上跳过 ${pikalyticsResult.mismatchSkipped} 支）`,
)

const limitlessResult = await fetchLimitlessOfficial()
console.log(
  `[sync-data:limitless] 成功 ${limitlessResult.teams.length} 支（${limitlessResult.tournamentsSeen} 场官方大赛，` +
    `${limitlessResult.qualified} 场宝冠军规则，候选前 32 名 ${limitlessResult.candidates} 支，` +
    `非宝冠军规则跳过 ${limitlessResult.skippedRegulation} 场）`,
)
const victoryroadResult = await fetchVictoryRoad()
console.log(
  `[sync-data:victoryroad] 成功 ${victoryroadResult.teams.length} 支（${victoryroadResult.tournamentsSeen} 场官方大赛，` +
    `候选 ${victoryroadResult.candidates} 支，有 OTS ${victoryroadResult.withOts} 支，` +
    `OTS 成功 ${victoryroadResult.otsOk} 支 / 失败 ${victoryroadResult.otsFail} 支）`,
)

// 整源失败保险（2026-12-16，Mark 决定）：某个数据源整源抓取失败、0 支时
// （如 pikalytics 对 GitHub 同步机器返回 403），沿用仓库现有种子里该源的
// 队伍补回，而不是让总数一夜掉两百支。沿用的队伍保留来源标记，走正常
// 跨来源去重合并；状态文件里以 carriedOver 标注。只在整源 0 支时触发，
// 部分失败（有队但少了几支）照旧用新数据。
const carriedOver = {}
{
  const sourceTeams = {
    metapulse: metapulseTeams,
    poch: pochResult.teams,
    pokemonchamp: pccResult.teams,
    pokefeed: pokefeedResult.teams,
    pikalytics: pikalyticsResult.teams,
    limitless: limitlessResult.teams,
    victoryroad: victoryroadResult.teams,
  }
  const emptySources = Object.entries(sourceTeams)
    .filter(([, teams]) => teams.length === 0)
    .map(([source]) => source)
  if (emptySources.length > 0) {
    let prevTeams = []
    try {
      prevTeams = JSON.parse(await readFile(join(seedDir, 'teams.json'), 'utf8'))
    } catch (e) {
      console.warn(`[sync-data] 读取现有种子失败，整源失败保险无法沿用：${e.message}`)
    }
    for (const source of emptySources) {
      const carried = prevTeams.filter((t) => t.source === source)
      if (carried.length > 0) {
        sourceTeams[source].push(...carried)
        carriedOver[source] = carried.length
        fail(source, `整源抓取失败（0 支），沿用现有种子该源 ${carried.length} 支`)
        console.log(`[sync-data:${source}] 整源 0 支，沿用现有种子 ${carried.length} 支`)
      }
    }
  }
}

const mergedRaw = [
  ...metapulseTeams,
  ...pochResult.teams,
  ...pccResult.teams,
  ...pokefeedResult.teams,
  ...pikalyticsResult.teams,
  ...limitlessResult.teams,
  ...victoryroadResult.teams,
]
const deduped = dedupeTeams(mergedRaw)
console.log(
  `[sync-data] 跨来源去重：合并 ${mergedRaw.length} 支，租借码重复 ${deduped.codeDupes} 条，配置重复 ${deduped.sigDupes} 条，剩余 ${deduped.teams.length} 支`,
)
// 能力点规则（2026-12-09 起）：没能力点的队伍直接不要（六只成员的能力点数
// 必须全部公布），但 poch.ms、pikalytics 与 limitless 官方大赛例外——都不公布能力点数，
// 整支都没有点数，按用户决定放宽进种子，能力点显示“未公布”，绝不编造。
// 其他来源照旧。
const droppedNoPoints = {}
for (const t of deduped.teams) {
  if (t.source !== 'poch' && t.source !== 'pikalytics' && t.source !== 'limitless' && t.source !== 'victoryroad' && !hasCompletePoints(t))
    droppedNoPoints[t.source] = (droppedNoPoints[t.source] ?? 0) + 1
}
const withPoints = deduped.teams.filter(
  (t) => t.source === 'poch' || t.source === 'pikalytics' || t.source === 'limitless' || t.source === 'victoryroad' || hasCompletePoints(t),
)
console.log(
  `[sync-data] 剔除没能力点的队伍 ${deduped.teams.length - withPoints.length} 支（${Object.entries(droppedNoPoints)
    .map(([s, n]) => `${s} ${n}`)
    .join(' / ')}），剩余 ${withPoints.length} 支`,
)
// 道具条款 + 物种条款：同一队伍里相同道具（或相同宝可梦）出现 2 次及以上就整支剔除。
const droppedIllegal = {}
for (const t of withPoints) {
  if (!hasLegalItemsAndSpecies(t)) droppedIllegal[t.source] = (droppedIllegal[t.source] ?? 0) + 1
}
const legalTeams = withPoints.filter(hasLegalItemsAndSpecies)
console.log(
  `[sync-data] 剔除违反道具/物种条款的队伍 ${withPoints.length - legalTeams.length} 支（${Object.entries(droppedIllegal)
    .map(([s, n]) => `${s} ${n}`)
    .join(' / ')}），剩余 ${legalTeams.length} 支`,
)
const allTeams = sortTeamsNewestFirst(legalTeams)
console.log(`[sync-data] 已按新规则/新赛季在前排好序（M-D 最先）`)

// 汇总未找到中文译名的英文名（去重，供复核）。
const zhUnmappedSet = new Set()
for (const t of allTeams) {
  for (const m of t.members) {
    for (const s of m.zhUnmapped ?? []) zhUnmappedSet.add(s)
  }
}
const zhUnmapped = [...zhUnmappedSet].sort()

await writeFile(join(seedDir, 'teams.json'), JSON.stringify(allTeams) + '\n', 'utf8')

const rankedNames = await fetchRankedNames()
await writeFile(
  join(seedDir, 'names.json'),
  JSON.stringify({ generatedAt, pokemon: rankedNames }, null, 2) + '\n',
  'utf8',
)
console.log(`[sync-data] 上榜宝可梦中文名 ${rankedNames.length} 条 → src/data/seed/names.json`)

const status = {
  generatedAt,
  season: 'M9',
  regulation: 'M-D',
  status:
    failures.metapulse.length +
      failures.poch.length +
      failures.pokemonchamp.length +
      failures.pokefeed.length +
      failures.pikalytics.length +
      failures.limitless.length +
      failures.victoryroad.length >
    0
      ? 'partial'
      : 'ok',
  sources: {
    metapulse: { teams: metapulseTeams.length, ...(carriedOver.metapulse ? { carriedOver: carriedOver.metapulse } : {}), failures: failures.metapulse },
    poch: {
      teams: pochResult.teams.length, ...(carriedOver.poch ? { carriedOver: carriedOver.poch } : {}),
      rawEntries: pochResult.rawEntries,
      deduped: pochResult.deduped,
      rosterOnlySkipped: pochResult.rosterOnly,
      /** 规则标注口径（2026-12-09）：来源公布规则的队伍以来源为准；天梯队不公布规则，按日期推断（>= 2026-12-02 为 M-D，< 2026-12-02 为 M-C；M-D 于 2026-12-02 10:00 北京时间开始）。计数为 poch 阶段统计（跨来源去重前）。 */
      regulationInferred: pochResult.inferredRegulation,
      failures: failures.poch,
    },
    pokemonchamp: {
      teams: pccResult.teams.length, ...(carriedOver.pokemonchamp ? { carriedOver: carriedOver.pokemonchamp } : {}),
      pages: pccResult.pages,
      ids: pccResult.ids,
      failures: failures.pokemonchamp,
    },
    pokefeed: {
      teams: pokefeedResult.teams.length, ...(carriedOver.pokefeed ? { carriedOver: carriedOver.pokefeed } : {}),
      byRegulation: pokefeedResult.byRegulation,
      failures: failures.pokefeed,
    },
    pikalytics: {
      teams: pikalyticsResult.teams.length, ...(carriedOver.pikalytics ? { carriedOver: carriedOver.pikalytics } : {}),
      tournamentsSeen: pikalyticsResult.tournamentsSeen,
      qualifiedTournaments: pikalyticsResult.qualified,
      top8Candidates: pikalyticsResult.top8,
      limitlessOk: pikalyticsResult.limitlessOk,
      limitlessFail: pikalyticsResult.limitlessFail,
      mismatchSkipped: pikalyticsResult.mismatchSkipped,
      failures: failures.pikalytics,
    },
    limitless: {
      teams: limitlessResult.teams.length, ...(carriedOver.limitless ? { carriedOver: carriedOver.limitless } : {}),
      tournamentsSeen: limitlessResult.tournamentsSeen,
      qualifiedTournaments: limitlessResult.qualified,
      candidates: limitlessResult.candidates,
      skippedRegulation: limitlessResult.skippedRegulation,
      failures: failures.limitless,
    },
    victoryroad: {
      teams: victoryroadResult.teams.length, ...(carriedOver.victoryroad ? { carriedOver: carriedOver.victoryroad } : {}),
      tournamentsSeen: victoryroadResult.tournamentsSeen,
      candidates: victoryroadResult.candidates,
      withOts: victoryroadResult.withOts,
      otsOk: victoryroadResult.otsOk,
      otsFail: victoryroadResult.otsFail,
      failures: failures.victoryroad,
    },
  },
  /** 跨来源去重汇总（租借码优先，其次完整配置签名）。 */
  deduped: {
    mergedRaw: mergedRaw.length,
    byRentalCode: deduped.codeDupes,
    byConfig: deduped.sigDupes,
  },
  /** 没能力点的队伍直接剔除（六只成员的能力点数必须全部公布），按来源计；poch 与 pikalytics 除外（2026-12-09 用户决定放宽：这两家不公布能力点数，队伍进种子、能力点显示“未公布”）。 */
  droppedNoPoints: {
    total: deduped.teams.length - withPoints.length,
    bySource: droppedNoPoints,
  },
  /** 违反道具/物种条款剔除的队伍，按来源计（2026-12-09 起所有来源都查道具重复，含 metapulse）。 */
  droppedIllegal: {
    total: withPoints.length - legalTeams.length,
    bySource: droppedIllegal,
  },
  /** 排序规则：新规则在前（M-D > M-C > M-B > M-A），同规则内按更新时间从新到旧。 */
  ordering: 'regulation desc, updatedAt desc',
  totalTeams: allTeams.length,
  rankedNames: rankedNames.length,
  /** 来源公布的能力点数合计≠66、已按“未公布”处理的成员数（非 poch / pikalytics 来源里这类成员所在的队伍已在 droppedNoPoints 里剔除；poch 与 pikalytics 队伍按放宽规则保留）。 */
  invalidPointsMembers: invalidPointsBySource,
  zhUnmapped: { count: zhUnmapped.length, sample: zhUnmapped.slice(0, 100) },
}
await writeFile(join(seedDir, '_sync-status.json'), JSON.stringify(status, null, 2) + '\n', 'utf8')
await saveNameCache()

// 队伍标题汉化映射也跟着刷新（新队伍可能带新宝可梦名）；
// 失败不影响同步本身（映射缺失时标题里新名字暂留英文）。
try {
  const { execFile } = await import('node:child_process')
  await new Promise((resolve) => {
    execFile(
      process.execPath,
      [join(root, 'scripts', 'gen-title-names.mjs')],
      { timeout: 60_000 },
      (err) => {
        if (err) console.log(`[sync-data] 标题汉化映射刷新失败（不影响同步）：${err.message}`)
        resolve(undefined)
      },
    )
  })
} catch (e) {
  console.log(`[sync-data] 标题汉化映射刷新失败（不影响同步）：${e instanceof Error ? e.message : String(e)}`)
}

console.log(`[sync-data] 完成：共 ${allTeams.length} 支队伍 → src/data/seed/teams.json`)
console.log(`[sync-data] 未找到中文译名：${zhUnmapped.length} 个（见 _sync-status.json）`)
console.log(
  `[sync-data] 失败记录：MetaPulse ${failures.metapulse.length} / poch ${failures.poch.length} / pokemonchamp ${failures.pokemonchamp.length} / pokefeed ${failures.pokefeed.length} / pikalytics ${failures.pikalytics.length} / limitless ${failures.limitless.length} / victoryroad ${failures.victoryroad.length}`,
)
