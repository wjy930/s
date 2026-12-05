#!/usr/bin/env node
/**
 * 全量特性详情表生成（v1.0.13 数据层）。
 *
 * 从 PokeAPI 拉全部特性（/ability?limit=400），逐个取详情，提取：
 *  - zh：names[] 里 zh-hans（无则回落 zh-hant，无则 null）；
 *  - effect：优先 effect_entries 里 zh-hans 的 short_effect，无则同条 effect；
 *    再无则取 flavor_text_entries 里最新的 zh-hans（优先 scarlet-violet，
 *    否则取数组里最后一条）；中文全无则取英文 short_effect（effectLang 'en'）。
 *  - effectLang: 'zh' | 'en' | null；effectSource: 'effect' | 'flavor' | null。
 *  - pinyin：zh 名的全拼（无声调、连写，如 威吓 -> weihe），无 zh 名则 null。
 *  - owners：拥有该特性的宝可梦（PokeAPI ability.pokemon[] 顺序，约按图鉴序），
 *    每项 { pokemon, species, zh, hidden }：
 *      pokemon：宝可梦 slug（形态 slug 如 tatsugiri-droopy 如在名册内也保留）；
 *      species：该宝可梦所属物种 slug（/pokemon/{slug} 的 species.name）；
 *      zh：物种中文名（查 all-species-names.json，无则 null）；
 *      hidden：是否为隐藏特性。
 *    只保留 pokemon slug 在 all-species-names.json 名册（App 图鉴已知物种/形态，
 *    1025 条）里的条目——被移除/宝冠军不可用的宝可梦会被滤掉。
 *    同一 pokemon slug 只保留一条；不同形态可各占一条。
 * 效果文本归一化：换行 / 换页符 / 连续空白折成单个空格并 trim。
 *
 * 输出：src/data/seed/ability-details.json（扁平对象，键按字母序）
 *   { "<slug>": { zh, effect, effectLang, effectSource, pinyin, owners } }
 *
 * 用法：node scripts/gen-ability-details.mjs
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pinyin as pinyinPro } from 'pinyin-pro'

const BASE = 'https://pokeapi.co/api/v2'
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'src', 'data', 'seed', 'ability-details.json')
const SPECIES_NAMES_FILE = join(ROOT, 'src', 'data', 'seed', 'all-species-names.json')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * 手动补丁（PokeAPI 数据缺口，重新生成时不要丢）：
 *  - embody-aspect（面影辉映）：PokeAPI 的 pokemon[] 是空数组，实际拥有者是
 *    厄诡椪（4 个形态，都是普通特性）。渲染时按物种去重，只显示一次“厄诡椪”。
 */
const MANUAL_OWNERS = {
  'embody-aspect': [
    { pokemon: 'ogerpon', species: 'ogerpon', zh: '厄诡椪', hidden: false },
    { pokemon: 'ogerpon-wellspring-mask', species: 'ogerpon', zh: '厄诡椪', hidden: false },
    { pokemon: 'ogerpon-hearthflame-mask', species: 'ogerpon', zh: '厄诡椪', hidden: false },
    { pokemon: 'ogerpon-cornerstone-mask', species: 'ogerpon', zh: '厄诡椪', hidden: false },
  ],
}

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

function normalize(text) {
  if (typeof text !== 'string') return null
  // 折叠空白后，再去掉中文标点前后的空格（PokeAPI 文本常在标点后断行，
  // 直接折叠会留下“， 让”这种半角空格）。
  const t = text
    .replace(/[\s\u00a0]+/g, ' ')
    .replace(/([，。、；：！？]) /g, '$1')
    .replace(/ ([，。、；：！？])/g, '$1')
    // 游戏文本里的换行常断在句子中间（如“招式\n威力”），折叠后会残留
    // 汉字间的空格；中文里汉字之间本无空格，直接去掉。英文文本无汉字，
    // 不受影响；数字/拉丁字母与汉字的空格保留。
    .replace(/([\u4e00-\u9fff]) ([\u4e00-\u9fff])/g, '$1$2')
    .trim()
  return t || null
}

function pickEffect(d) {
  const zhEffects = (d.effect_entries ?? []).filter((e) => e.language?.name === 'zh-hans')
  const zhEffect = zhEffects[0]
  if (zhEffect?.short_effect) {
    return { effect: normalize(zhEffect.short_effect), effectLang: 'zh', effectSource: 'effect' }
  }
  if (zhEffect?.effect) {
    return { effect: normalize(zhEffect.effect), effectLang: 'zh', effectSource: 'effect' }
  }
  // 中文 flavor：优先 scarlet-violet，否则取数组里最后一条 zh-hans
  const zhFlavors = (d.flavor_text_entries ?? []).filter((e) => e.language?.name === 'zh-hans')
  if (zhFlavors.length) {
    const sv = zhFlavors.find((e) => e.version_group?.name === 'scarlet-violet')
    const pick = sv ?? zhFlavors[zhFlavors.length - 1]
    return { effect: normalize(pick.flavor_text), effectLang: 'zh', effectSource: 'flavor' }
  }
  const enEffect = (d.effect_entries ?? []).find((e) => e.language?.name === 'en')
  if (enEffect?.short_effect) {
    return { effect: normalize(enEffect.short_effect), effectLang: 'en', effectSource: 'effect' }
  }
  if (enEffect?.effect) {
    return { effect: normalize(enEffect.effect), effectLang: 'en', effectSource: 'effect' }
  }
  return { effect: null, effectLang: null, effectSource: null }
}

function toPinyin(zh) {
  if (!zh) return null
  // 全拼、无声调、连写（如 威吓 -> weihe）
  return pinyinPro(zh, { toneType: 'none', type: 'array' }).join('')
}

async function main() {
  const speciesData = JSON.parse(await readFile(SPECIES_NAMES_FILE, 'utf8'))
  // all-species-names.json 是 { generatedAt, speciesCount, names: {...} }
  const roster = speciesData.names ?? speciesData
  const rosterSet = new Set(Object.keys(roster))
  console.log(`[gen-ability-details] roster entries: ${rosterSet.size}`)

  console.log('[gen-ability-details] fetching ability list…')
  const list = await fetchJson(`${BASE}/ability?limit=400`)
  const abilities = list.results
  console.log(`[gen-ability-details] ${abilities.length} abilities on PokeAPI`)

  // 第一阶段：拉全部特性详情，攒出待查的 owner pokemon slug 集合
  const abilityDetails = {}
  const failed = []
  const ownerSlugs = new Set()
  let done = 0
  const CONCURRENCY = 8
  let idx = 0
  async function worker() {
    while (idx < abilities.length) {
      const a = abilities[idx++]
      try {
        const d = await fetchJson(a.url)
        abilityDetails[a.name] = d
        for (const p of d.pokemon ?? []) {
          const slug = p.pokemon?.name
          if (slug) ownerSlugs.add(slug)
        }
      } catch (e) {
        failed.push(`${a.name}: ${e.message}`)
      }
      done++
      if (done % 100 === 0) console.log(`[gen-ability-details] abilities ${done}/${abilities.length}`)
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  console.log(`[gen-ability-details] distinct owner pokemon slugs: ${ownerSlugs.size}`)

  // 第二阶段：每个 owner pokemon 只拉一次 /pokemon/{slug}，取 species.name
  const speciesByPokemon = {}
  const pokemonFailed = []
  const slugList = [...ownerSlugs]
  let pDone = 0
  let pIdx = 0
  async function pokemonWorker() {
    while (pIdx < slugList.length) {
      const slug = slugList[pIdx++]
      try {
        const d = await fetchJson(`${BASE}/pokemon/${slug}`)
        speciesByPokemon[slug] = d.species?.name ?? null
      } catch (e) {
        pokemonFailed.push(`${slug}: ${e.message}`)
      }
      pDone++
      if (pDone % 200 === 0) console.log(`[gen-ability-details] pokemon ${pDone}/${slugList.length}`)
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, pokemonWorker))

  // 第三阶段：组装（保持 PokeAPI 的 pokemon[] 顺序；只保留名册内的 pokemon slug）
  const out = {}
  let droppedOwners = 0
  const filteredPlaceholders = []
  for (const [slug, d] of Object.entries(abilityDetails)) {
    const zh = pickZhName(d.names)
    const owners = []
    const seen = new Set()
    for (const p of d.pokemon ?? []) {
      const pokemonSlug = p.pokemon?.name
      if (!pokemonSlug || seen.has(pokemonSlug)) continue
      seen.add(pokemonSlug)
      if (!rosterSet.has(pokemonSlug)) {
        droppedOwners++
        continue
      }
      const speciesSlug = speciesByPokemon[pokemonSlug] ?? null
      const zhName =
        (speciesSlug && roster[speciesSlug]?.zh) ?? roster[pokemonSlug]?.zh ?? null
      owners.push({
        pokemon: pokemonSlug,
        species: speciesSlug,
        zh: zhName,
        hidden: Boolean(p.is_hidden),
      })
    }
    const entry = { zh, ...pickEffect(d), pinyin: toPinyin(zh), owners }
    // 手动补丁（见文件顶部 MANUAL_OWNERS）：PokeAPI 缺了拥有者时补上，
    // 已有的不重复加（PokeAPI 以后补上缺口时也不会出现两条）。
    for (const o of MANUAL_OWNERS[slug] ?? []) {
      if (!entry.owners.some((x) => x.pokemon === o.pokemon)) entry.owners.push(o)
    }
    // 占位特性过滤：无中文名 + 无说明 + 无拥有者（游戏数据里预留/废弃的空编号，
    // 从不在任何宝可梦身上出现）——不写入种子表，特性图鉴只显示官方给过的特性。
    // 注意：面影辉映有中文名有说明，只是 PokeAPI 拥有者为空，已由 MANUAL_OWNERS
    // 补上，不受此过滤影响；只有英文说明的真实特性（有效果、有拥有者）也留着。
    if (!entry.zh && !entry.effect && entry.owners.length === 0) {
      filteredPlaceholders.push(slug)
      continue
    }
    out[slug] = entry
  }

  const sorted = {}
  for (const slug of Object.keys(out).sort()) sorted[slug] = out[slug]
  await writeFile(OUT, JSON.stringify(sorted, null, 2) + '\n', 'utf8')

  const slugs = Object.keys(sorted)
  const withZh = slugs.filter((s) => sorted[s].zh)
  const withZhEffect = slugs.filter((s) => sorted[s].effectLang === 'zh')
  const withEnEffect = slugs.filter((s) => sorted[s].effectLang === 'en')
  const noEffect = slugs.filter((s) => !sorted[s].effect)
  const noZhName = slugs.filter((s) => !sorted[s].zh)
  const flavorSrc = slugs.filter((s) => sorted[s].effectSource === 'flavor')
  const totalOwners = slugs.reduce((n, s) => n + sorted[s].owners.length, 0)
  const zeroOwners = slugs.filter((s) => sorted[s].owners.length === 0)

  console.log(`[gen-ability-details] wrote ${OUT}`)
  console.log(`[gen-ability-details] total=${slugs.length} withZhName=${withZh.length} withZhEffect=${withZhEffect.length} withEnFallback=${withEnEffect.length} flavorSource=${flavorSrc.length} noEffect=${noEffect.length} noZhName=${noZhName.length} failed=${failed.length} pokemonFailed=${pokemonFailed.length}`)
  console.log(`[gen-ability-details] totalOwners=${totalOwners} droppedOwners(not in roster)=${droppedOwners} zeroOwnerAbilities=${zeroOwners.length}`)
  console.log('[gen-ability-details] EN_FALLBACK:', JSON.stringify(withEnEffect))
  console.log('[gen-ability-details] NO_ZH_NAME:', JSON.stringify(noZhName))
  console.log('[gen-ability-details] NO_EFFECT:', JSON.stringify(noEffect))
  console.log('[gen-ability-details] ZERO_OWNERS:', JSON.stringify(zeroOwners))
  console.log('[gen-ability-details] FILTERED_PLACEHOLDERS:', JSON.stringify(filteredPlaceholders))
  console.log('[gen-ability-details] FAILED:', JSON.stringify(failed))
  console.log('[gen-ability-details] POKEMON_FAILED:', JSON.stringify(pokemonFailed))
  if (failed.length || pokemonFailed.length) process.exitCode = 1
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
