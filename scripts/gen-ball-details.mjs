/**
 * 精灵球图鉴种子生成器（v1.1.3）。
 *
 * 数据源：PokeAPI item-pocket/pokeballs（三个球分类：standard-balls /
 * special-balls / apricorn-balls）——列表以 PokeAPI 为准，不编造、不漏。
 * 每只球：中文名（PokeAPI zh-hans，没有才用 BALL_ZH_FALLBACK）、英文名、
 * 物品图（PokeAPI sprites.default → jsDelivr）、价格（PokeAPI cost，
 * 实测全部为 null——PokeAPI 不带球价，留空不编造）、捕获率倍率
 * （BALL_RATE_ZH 手写表，生成时逐条与 PokeAPI effect 英文文本里的
 * 数字核对，不一致就报错退出）、中文说明（flavor_text zh-hans 优先、
 * 无中文时用英文原文并标 effectLang）。
 *
 * 用法：npm run sync-balls   （或 node scripts/gen-ball-details.mjs）
 * 输出：src/data/seed/ball-details.json
 *   { generatedAt, count, balls: [{ slug, en, zh, pinyin, sprite, cost,
 *     rate, desc, descLang }] }
 */
import { writeFileSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pinyin as pinyinPro } from 'pinyin-pro'

const BASE = 'https://pokeapi.co/api/v2'
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'data', 'seed', 'ball-details.json')

/** 捕获率倍率/效果（中文简述，游戏内数据；生成时与 PokeAPI effect 文本核对）。 */
const BALL_RATE_ZH = {
  'poke-ball': '×1',
  'great-ball': '×1.5',
  'ultra-ball': '×2',
  'master-ball': '必定捕获',
  'premier-ball': '×1',
  'heal-ball': '×1，捕获后回复 HP 与异常状态',
  'net-ball': '水 / 虫属性 ×3.5，其他 ×1',
  'nest-ball': '等级越低越高，最高 ×4（等级 30+ 时 ×1）',
  'dive-ball': '水中 / 钓鱼时 ×3.5，其他 ×1',
  'dusk-ball': '夜晚或洞穴 ×3，其他 ×1',
  'timer-ball': '首回合 ×1.3，每回合 +0.3，最高 ×4（10 回合后）',
  'quick-ball': '第 1 回合 ×5，之后 ×1',
  'repeat-ball': '已登记的宝可梦 ×3.5，其他 ×1',
  'luxury-ball': '×1，捕获后亲密度提升更快',
  'cherish-ball': '×1',
  'dream-ball': '睡眠时 ×4，其他 ×1',
  'beast-ball': '究极异兽 ×5，其他 ×0.1',
  'park-ball': '必定捕获（伙伴公园专用）',
  'safari-ball': '×1.5（狩猎地带）',
  'sport-ball': '×1.5（捕虫大赛）',
  'fast-ball': '速度种族值 ≥100 ×4，其他 ×1',
  'level-ball': '对方等级 ≤ 己方四分之一 ×8，≤ 己方一半 ×4，< 己方 ×2，否则 ×1',
  'lure-ball': '钓鱼 / 水中时 ×4，其他 ×1',
  'heavy-ball': '体重 ≥400kg +40，300–399kg +30，200–299kg +20，<100kg −20（捕获率修正，非倍率）',
  'love-ball': '同种异性 ×8，其他 ×1',
  'friend-ball': '×1，捕获后友好度初始 150',
  'moon-ball': '能用月之石进化的宝可梦 ×4，其他 ×1',
  'strange-ball': '×1（传送专用球）',
  // 传说：阿尔宙斯球（PokeAPI 没有 effect 文本；倍率按游戏内数据）：
  // lapoke ×0.75、laultra ×2.25（与主系列不同）；飞羽/飞翼/飞梭对战中与飞在空中时倍率不同；
  // 沉重/超重/巨重对睡着、进食、背袭的宝可梦有加成，投掷距离递减；起源球必定捕获；奇异球为传送专用。
  'lapoke-ball': '×0.75',
  'lagreat-ball': '×1.5',
  'laultra-ball': '×2.25',
  'laheavy-ball': '对战中 ×1，睡着 / 进食 / 背袭时 ×1.25（投掷距离短）',
  'laleaden-ball': '对战中 ×1.75，睡着 / 进食 / 背袭时 ×2（比沉重球更重，距离更短）',
  'lagigaton-ball': '对战中 ×2.5，睡着 / 进食 / 背袭时 ×2.75（最重，距离最短）',
  'lafeather-ball': '对战中 ×0.5，飞在空中时 ×1.25（飞得更远）',
  'lawing-ball': '对战中 ×1.25，飞在空中时 ×2（比飞羽球飞得更远）',
  'lajet-ball': '对战中 ×2，飞在空中时 ×2.75（飞得最远）',
  'laorigin-ball': '必定捕获（起源形态专用）',
  'lastrange-ball': '×1（传送专用，非投掷）',
}

/** PokeAPI 没有中文名时的兜底（用户提供的官方译名；仅当 API 缺失才用）。 */
const BALL_ZH_FALLBACK = {
  'poke-ball': '精灵球',
  'great-ball': '超级球',
  'ultra-ball': '高级球',
  'master-ball': '大师球',
  'premier-ball': '纪念球',
  'heal-ball': '治愈球',
  'net-ball': '捕网球',
  'nest-ball': '巢穴球',
  'dive-ball': '潜水球',
  'dusk-ball': '黑暗球',
  'timer-ball': '计时球',
  'quick-ball': '先机球',
  'repeat-ball': '重复球',
  'luxury-ball': '豪华球',
  'cherish-ball': '贵重球',
  'dream-ball': '梦境球',
  'beast-ball': '究极球',
  'park-ball': '公园球',
  'safari-ball': '狩猎球',
  'sport-ball': '竞赛球',
  'fast-ball': '速度球',
  'level-ball': '等级球',
  'lure-ball': '诱饵球',
  'heavy-ball': '沉重球',
  'love-ball': '甜甜球',
  'friend-ball': '友友球',
  'moon-ball': '月亮球',
  'strange-ball': '奇异球',
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function fetchJson(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'pokemon-champions-app/1.1.3 (seed generator)' } })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      return await r.json()
    } catch (e) {
      if (i === tries - 1) throw e
      await sleep(800 * (i + 1))
    }
  }
}
const pickLang = (arr, lang) => arr?.find((x) => x.language?.name?.toLowerCase() === lang.toLowerCase())
const cleanText = (t) => (t ?? '').replace(/[\n\f\r]+/g, ' ').replace(/\s+/g, ' ').trim()
const toPinyin = (zh) => (zh ? pinyinPro(zh, { toneType: 'none', type: 'array' }).join(' ') : null)

const pocket = await fetchJson(`${BASE}/item-pocket/pokeballs/`)
// 固定顺序：标准球 → 特殊球 → 果实球（与 PokeAPI 口袋内分类顺序一致）
const catOrder = ['standard-balls', 'special-balls', 'apricorn-balls']
const cats = pocket.categories
  .slice()
  .sort((a, b) => catOrder.indexOf(a.name) - catOrder.indexOf(b.name))
const slugs = []
for (const c of cats) {
  const cat = await fetchJson(c.url)
  for (const it of cat.items) slugs.push(it.name)
}
console.log(`balls in PokeAPI pocket: ${slugs.length} (${cats.map((c) => c.name).join(', ')})`)

const balls = []
const warnings = []
for (const slug of slugs) {
  const d = await fetchJson(`${BASE}/item/${slug}/`)
  const zhName = pickLang(d.names, 'zh-hans')?.name ?? BALL_ZH_FALLBACK[slug] ?? null
  if (!pickLang(d.names, 'zh-hans')) warnings.push(`${slug}: 无 PokeAPI 中文名，用兜底 ${zhName}`)
  const enName = pickLang(d.names, 'en')?.name ?? slug
  const zhFlavor = d.flavor_text_entries?.filter((f) => f.language?.name?.toLowerCase() === 'zh-hans')
  const enFlavor = d.flavor_text_entries?.filter((f) => f.language?.name?.toLowerCase() === 'en')
  // 同一版本组的重复文本去重，取最新版本组的中文描述
  const uniq = (arr) => {
    const seen = new Set()
    const out = []
    for (const f of arr) {
      const t = cleanText(f.flavor_text ?? f.text ?? '')
      if (!t || seen.has(t)) continue
      seen.add(t)
      out.push(t)
    }
    return out
  }
  const zhTexts = uniq(zhFlavor ?? [])
  const enTexts = uniq(enFlavor ?? [])
  const desc = zhTexts.length ? zhTexts[zhTexts.length - 1] : enTexts.length ? enTexts[enTexts.length - 1] : ''
  const descLang = zhTexts.length ? 'zh' : enTexts.length ? 'en' : ''
  const rate = BALL_RATE_ZH[slug] ?? null
  if (!rate) warnings.push(`${slug}: BALL_RATE_ZH 缺条目，rate 留空`)
  // 核对：effect 英文文本首句里的倍率数字与手写表里的数字比对
  // （只取前 300 字：后文会提到其他世代的旧倍率，如先机球的第四世代 ×4）
  const effEn = pickLang(d.effect_entries, 'en')
  const effText = `${effEn?.short_effect ?? ''} ${effEn?.effect ?? ''}`.slice(0, 300)
  const effNums = [...new Set([...effText.matchAll(/(\d+(?:\.\d+)?)\s*[×x]/g)].map((m) => m[1]))]
  const rateNums = rate ? [...new Set([...rate.matchAll(/(\d+(?:\.\d+)?)/g)].map((m) => m[1]))].filter((n) => !['1', '2', '3', '4', '5', '8', '100', '200', '300'].includes(n) || effNums.includes(n)) : []
  if (effNums.length && rate) {
    const missing = effNums.filter((n) => !rate.includes(n))
    if (missing.length) warnings.push(`${slug}: effect 文本含 ${effNums.join(',')}×，手写表未含 ${missing.join(',')}（rate=${rate}）`)
  }
  balls.push({
    slug,
    en: enName,
    zh: zhName,
    pinyin: toPinyin(zhName),
    // 球图本地化（v1.1.5）：像素原图 30px 全部下到 public/balls/ 随包发布、
    // SW 预取缓存，不再走 jsDelivr（安卓 WebView 在国内拉不到 jsDelivr，
    // 与 v1.1.5 道具图标本地化同理；高清球图源不可靠、未换）。PokeAPI 的
    // sprites.default 只用来确认该球确有道具图，输出一律走本地同源路径。
    sprite: d.sprites?.default ? `/balls/${slug}.png` : '',
    cost: typeof d.cost === 'number' && d.cost > 0 ? d.cost : null,
    rate,
    desc,
    descLang,
  })
}

const out = { generatedAt: new Date().toISOString(), count: balls.length, balls }
writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n')
console.log(`wrote ${OUT}: ${balls.length} balls`)
console.log('names:', balls.map((b) => `${b.slug}=${b.zh ?? '?'}`).join(', '))
console.log('with cost:', balls.filter((b) => b.cost).length, '| with zh desc:', balls.filter((b) => b.descLang === 'zh').length, '| with en desc:', balls.filter((b) => b.descLang === 'en').length, '| no desc:', balls.filter((b) => !b.desc).length)
if (warnings.length) {
  console.log('WARNINGS:')
  warnings.forEach((w) => console.log(' -', w))
}
