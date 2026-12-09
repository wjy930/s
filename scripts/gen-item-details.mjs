#!/usr/bin/env node
/**
 * 全量道具详情表生成（v1.2.8 数据层）。
 *
 * 从 PokeAPI 拉全部道具（/item?limit=3000，2223 个），逐个取详情，提取：
 *  - zh：names[] 里 zh-hans（无则回落 zh-hant，无则 null）；
 *  - en：names[] 里 en 的显示名（Title Case）；
 *  - id：PokeAPI 编号；
 *  - category：PokeAPI 分类 slug（如 evolution / held-items）；
 *  - categoryZh：分类中文名（下表，无则留英文 slug、不编造）；
 *  - group：四组主分组（用户 2026-12-09 定，v1.2.9 起招式学习组直接删掉，
 *    v1.2.10 起贵重物品和剧情道具组直接删掉）：
 *      held（携带道具）/ evolution（进化道具）/ berry（树果）/
 *      medicine（恢复药品）；
 *    分组以 category 映射，树果另以 /berry/ 端口为准（树果在 PokeAPI 里
 *    分类很散：文柚果是 medicine、苹野果是 healing，不能只看 category）；
 *    精灵球三类（standard-balls / special-balls / apricorn-balls）不收，
 *    精灵球图鉴已有了，不重复。招式学习类（all-machines，TM/HM/TR）
 *    整个排除，不进道具图鉴（用户 2026-12-09 原话“学习器直接删掉”）。
 *    掉落材料类（tm-materials，222 条）整个排除，不进道具图鉴
 *    （v1.2.9，朱紫里打完宝可梦掉的材料）。
 *    贵重物品和剧情道具（group 为 other 的全部，1073 条，如金珠、珍珠、
 *    星星碎片、彗星碎片这类卖钱的和剧情里用的）整个排除，不进道具图鉴
 *    （v1.2.10，用户 2026-12-09 原话“贵重物品也删了吧”）。
 *  - champions：是否宝冠军可携带（scripts/champions-items.json，
 *    2026-12-09 抓的 Serebii 宝冠军道具页：携带道具 64 + Mega 石 81 +
 *    树果 28 = 173 个；票券类不能携带，不进）。这是跨六组的标记，
 *    Mega 石在 evolution 组、树果在 berry 组，筛选时跨组生效。
 *  - flavor：flavor_text_entries 里最新的 zh-hans（优先 scarlet-violet，
 *    否则取数组里最后一条 zh-hans）；无中文则 null，不翻译、不编造。
 *  - effect：effect_entries 里 en 的 short_effect（PokeAPI 效果只有英文，
 *    不要自己翻译）；effectLang 恒为 'en'，无则 null。
 *  - pinyin：zh 名的全拼（无声调、连写），无 zh 名则 null。
 *  - sprite：PokeAPI 物品图（jsDelivr，与 dexArtworkUrl 同源）。
 * 效果文本归一化：换行 / 换页符 / 连续空白折成单个空格并 trim（与
 * gen-move-details.mjs 同一套 normalize，含中文标点去空格）。
 *
 * 输出：src/data/seed/item-details.json（扁平对象，键按字母序）
 *   { "<slug>": { zh, en, id, category, categoryZh, group, champions,
 *                  flavor, effect, effectLang, pinyin, sprite } }
 *
 * 用法：node scripts/gen-item-details.mjs
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pinyin as pinyinPro } from 'pinyin-pro'

const BASE = 'https://pokeapi.co/api/v2'
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'src', 'data', 'seed', 'item-details.json')
const CHAMPIONS_FILE = join(ROOT, 'scripts', 'champions-items.json')

/** 精灵球三类：不收进道具图鉴（精灵球图鉴已有了）。 */
const BALL_CATEGORIES = new Set(['standard-balls', 'special-balls', 'apricorn-balls'])

/** 招式学习类：整个排除，不进道具图鉴（v1.2.9，用户原话“学习器直接删掉”）。
 * 掉落材料类：整个排除，不进道具图鉴（v1.2.9，朱紫里打完宝可梦掉的、
 * 用来做招式学习器的材料，如 aipom-hair、azurill-fur、applin-juice）。 */
const EXCLUDED_CATEGORIES = new Set(['all-machines', 'tm-materials'])

/** PokeAPI 分类 → 五组。树果不走这里（以 /berry/ 端口为准）。 */
const GROUP_BY_CATEGORY = {
  // 携带道具
  'held-items': 'held',
  choice: 'held',
  'type-enhancement': 'held',
  'type-protection': 'held',
  'species-specific': 'held',
  'bad-held-items': 'held',
  'effort-training': 'held',
  training: 'held',
  plates: 'held',
  scarves: 'held',
  jewels: 'held',
  memories: 'held',
  // 进化道具
  evolution: 'evolution',
  'mega-stones': 'evolution',
  'z-crystals': 'evolution',
  'tera-shard': 'evolution',
  // 恢复药品
  medicine: 'medicine',
  healing: 'medicine',
  'pp-recovery': 'medicine',
  revival: 'medicine',
  'status-cures': 'medicine',
  vitamins: 'medicine',
  'nature-mints': 'medicine',
}

/** PokeAPI 分类中文名（只列实际出现的；缺失时留英文 slug）。 */
const CATEGORY_ZH = {
  'stat-boosts': '能力提升',
  'effort-drop': '努力值下降树果',
  medicine: '伤药',
  other: '其他',
  'in-a-pinch': '危机时发动树果',
  'picky-healing': '挑食回复树果',
  'type-protection': '属性抗性树果',
  'baking-only': '咖喱食材',
  collectibles: '收藏品',
  evolution: '进化道具',
  spelunking: '探险用品',
  'held-items': '携带道具',
  choice: '专爱系列',
  'effort-training': '努力值训练',
  'bad-held-items': '负面携带道具',
  training: '训练道具',
  plates: '石板',
  'species-specific': '特定宝可梦道具',
  'type-enhancement': '属性强化',
  'event-items': '活动道具',
  gameplay: '游戏道具',
  'plot-advancement': '剧情道具',
  unused: '未使用',
  loot: '贵重物品',
  'all-mail': '邮件',
  vitamins: '营养饮料',
  healing: '回复道具',
  'pp-recovery': 'PP 回复',
  revival: '复活道具',
  'status-cures': '状态回复',
  mulch: '树果土',
  'special-balls': '特殊精灵球',
  'standard-balls': '标准精灵球',
  'dex-completion': '图鉴完成',
  scarves: '围巾',
  flutes: '笛子',
  'apricorn-balls': '橡果精灵球',
  'apricorn-box': '橡果盒',
  'data-cards': '数据卡',
  jewels: '宝石',
  'miracle-shooter': '奇迹发射器',
  'mega-stones': 'Mega 石',
  memories: '记忆碟',
  'z-crystals': 'Z 纯晶',
  'species-candies': '宝可梦糖果',
  'catching-bonus': '捕获加成',
  'dynamax-crystals': '极巨化结晶',
  'nature-mints': '薄荷',
  'curry-ingredients': '咖喱食材',
  'tera-shard': '太晶碎块',
  'sandwich-ingredients': '三明治食材',
  picnic: '野餐用品',
  'tm-materials': '招式学习器材料',
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function fetchJson(url, attempt = 0) {
  const res = await fetch(url, { headers: { 'User-Agent': 'pokemon-champions-app/1.0 (seed generation)' } })
  if (res.status === 429 || res.status >= 500) {
    if (attempt >= 5) throw new Error(`HTTP ${res.status}: ${url}`)
    await sleep(1000 * 2 ** attempt)
    return fetchJson(url, attempt + 1)
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`)
  return res.json()
}

function pickZhName(names) {
  return (
    names?.find((n) => n.language?.name === 'zh-hans')?.name ??
    names?.find((n) => n.language?.name === 'zh-hant')?.name ??
    null
  )
}

function pickEnName(names, slug) {
  const en = names?.find((n) => n.language?.name === 'en')?.name
  if (en) return en
  return slug
    .split('-')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ')
}

function normalize(text) {
  if (typeof text !== 'string') return null
  const t = text
    .replace(/[\s\u00a0]+/g, ' ')
    .replace(/([，。、；：！？]) /g, '$1')
    .replace(/ ([，。、；：！？])/g, '$1')
    .replace(/([\u4e00-\u9fff]) ([\u4e00-\u9fff])/g, '$1$2')
    .trim()
  return t || null
}

function pickFlavor(d) {
  // 注意：道具的 flavor_text_entries 用的是 `text` 字段，不是招式/物种的
  // `flavor_text`——写错字段会让全部 flavor 都落空（v1.2.8 生成时踩过）。
  const zhFlavors = (d.flavor_text_entries ?? []).filter((e) => e.language?.name === 'zh-hans')
  if (!zhFlavors.length) return null
  const sv = zhFlavors.find((e) => e.version_group?.name === 'scarlet-violet')
  const pick = sv ?? zhFlavors[zhFlavors.length - 1]
  return normalize(pick.text)
}

function pickEffect(d) {
  const enEffect = (d.effect_entries ?? []).find((e) => e.language?.name === 'en')
  if (enEffect?.short_effect) return { effect: normalize(enEffect.short_effect), effectLang: 'en' }
  if (enEffect?.effect) return { effect: normalize(enEffect.effect), effectLang: 'en' }
  return { effect: null, effectLang: null }
}

function toPinyin(zh) {
  if (!zh) return null
  return pinyinPro(zh, { toneType: 'none', type: 'array' }).join('')
}

/** Serebii 展示名 → PokeAPI slug（King's Rock -> kings-rock）。 */
function slugifyDisplayName(name) {
  return name
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/**
 * Serebii 名 → PokeAPI slug 的特例：大葱在 Serebii 叫 Leek，PokeAPI 里
 * 是旧名 stick（en 名就是 Leek、zh-hans 大葱，同一道具，见 item/stick）。
 */
const CHAMPIONS_SLUG_ALIASES = { leek: 'stick' }

async function main() {
  const championsData = JSON.parse(await readFile(CHAMPIONS_FILE, 'utf8'))
  const championsSlugs = new Set()
  for (const section of ['hold-items', 'mega-stones', 'berries']) {
    for (const it of championsData.sections?.[section] ?? []) {
      const slug = slugifyDisplayName(it.name)
      championsSlugs.add(CHAMPIONS_SLUG_ALIASES[slug] ?? slug)
    }
  }
  console.log(`[gen-item-details] champions slugs from Serebii: ${championsSlugs.size}`)

  console.log('[gen-item-details] fetching item list…')
  const list = await fetchJson(`${BASE}/item?limit=3000`)
  const items = list.results
  console.log(`[gen-item-details] ${items.length} items on PokeAPI`)

  console.log('[gen-item-details] fetching berry list…')
  const berryList = await fetchJson(`${BASE}/berry?limit=200`)
  const berryItemSlugs = new Set(berryList.results.map((b) => b.name))
  // /berry/ 的 name 是树果名（如 oran），对应道具 slug 是 oran-berry；
  // 用道具详情里的 name 反查更稳：先拉一份 berry 详情取 item.name。
  const berrySlugs = new Set()
  {
    let idx = 0
    const CONC = 8
    async function worker() {
      while (idx < berryList.results.length) {
        const b = berryList.results[idx++]
        try {
          const d = await fetchJson(b.url)
          if (d.item?.name) berrySlugs.add(d.item.name)
        } catch (e) {
          console.log(`[gen-item-details] berry fetch failed: ${b.name}: ${e.message}`)
        }
      }
    }
    await Promise.all(Array.from({ length: CONC }, worker))
  }
  console.log(`[gen-item-details] berries: ${berrySlugs.size} (names: ${berryItemSlugs.size})`)

  const out = {}
  const failed = []
  const skippedBalls = []
  const skippedMachines = []
  const skippedMaterials = []
  const skippedOther = []
  const championsMissing = []
  let done = 0
  const CONCURRENCY = 8
  let idx = 0
  async function worker() {
    while (idx < items.length) {
      const m = items[idx++]
      try {
        const d = await fetchJson(m.url)
        const category = d.category?.name ?? 'other'
        if (BALL_CATEGORIES.has(category)) {
          skippedBalls.push(m.name)
          done++
          continue
        }
        if (EXCLUDED_CATEGORIES.has(category)) {
          if (category === 'tm-materials') skippedMaterials.push(m.name)
          else skippedMachines.push(m.name)
          done++
          continue
        }
        const isBerry = berrySlugs.has(m.name)
        const group = isBerry ? 'berry' : (GROUP_BY_CATEGORY[category] ?? 'other')
        if (group === 'other') {
          // v1.2.10：贵重物品和剧情道具组整个排除（金珠、珍珠、星星碎片、
          // 彗星碎片这类卖钱的和剧情里用的，共 1073 条）。
          skippedOther.push(m.name)
          done++
          continue
        }
        const zh = pickZhName(d.names)
        out[m.name] = {
          zh,
          en: pickEnName(d.names, m.name),
          id: d.id ?? null,
          category,
          categoryZh: CATEGORY_ZH[category] ?? category,
          group,
          champions: championsSlugs.has(m.name),
          flavor: pickFlavor(d),
          ...pickEffect(d),
          pinyin: toPinyin(zh),
          sprite: `https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/items/${m.name}.png`,
        }
      } catch (e) {
        failed.push(`${m.name}: ${e.message}`)
      }
      done++
      if (done % 400 === 0) console.log(`[gen-item-details] ${done}/${items.length}`)
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))

  for (const slug of championsSlugs) {
    if (!(slug in out)) championsMissing.push(slug)
  }

  const sorted = {}
  for (const slug of Object.keys(out).sort()) sorted[slug] = out[slug]
  await writeFile(OUT, JSON.stringify(sorted, null, 2) + '\n', 'utf8')

  const slugs = Object.keys(sorted)
  const groups = {}
  for (const s of slugs) groups[sorted[s].group] = (groups[sorted[s].group] ?? 0) + 1
  const championsCount = slugs.filter((s) => sorted[s].champions).length
  const championsByGroup = {}
  for (const s of slugs) {
    if (sorted[s].champions) {
      championsByGroup[sorted[s].group] = (championsByGroup[sorted[s].group] ?? 0) + 1
    }
  }
  const noZh = slugs.filter((s) => !sorted[s].zh)
  const noFlavor = slugs.filter((s) => !sorted[s].flavor)
  const noEffect = slugs.filter((s) => !sorted[s].effect)
  const unknownCategory = [...new Set(slugs.map((s) => sorted[s].category).filter((c) => !(c in GROUP_BY_CATEGORY) && !BALL_CATEGORIES.has(c) && !['effort-drop', 'in-a-pinch', 'picky-healing', 'type-protection'].includes(c)))]

  console.log(`[gen-item-details] wrote ${OUT}`)
  console.log(`[gen-item-details] total=${slugs.length} groups=${JSON.stringify(groups)} champions=${championsCount} championsByGroup=${JSON.stringify(championsByGroup)} skippedBalls=${skippedBalls.length} skippedMachines=${skippedMachines.length} skippedMaterials=${skippedMaterials.length} skippedOther=${skippedOther.length} failed=${failed.length}`)
  console.log(`[gen-item-details] noZhName=${noZh.length} noFlavor=${noFlavor.length} noEffect=${noEffect.length}`)
  console.log(`[gen-item-details] CHAMPIONS_MISSING_FROM_POKEAPI: ${JSON.stringify(championsMissing)}`)
  console.log(`[gen-item-details] UNKNOWN_CATEGORY_FALLBACK_OTHER: ${JSON.stringify(unknownCategory)}`)
  console.log(`[gen-item-details] NO_ZH_NAME: ${JSON.stringify(noZh)}`)
  console.log(`[gen-item-details] FAILED: ${JSON.stringify(failed)}`)
  if (failed.length) process.exitCode = 1
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
