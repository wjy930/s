#!/usr/bin/env node
/**
 * 全量招式中文名审计 + 生成（v1.0.13 数据层）。
 *
 * 从 PokeAPI 拉全部招式（/move?limit=2000），逐个取详情，从 names[] 里取
 * zh-hans（无则回落 zh-hant，无中文则 null），与现有缓存对比后，把完整
 * 的 move 映射写回 src/data/seed/_zh-name-cache.json 的 move 一节。
 * 其余四节（species / item / ability / nature）原样保留，只重排 move 的键。
 *
 * 背景：缓存由 scripts/sync-data.mjs 增量攒出，只含队伍配置里出现过的招式，
 * 所以图鉴升级招式里没见过的招式一直缺中文名。跑完本脚本后全部招式都有名。
 *
 * 注意：PokeAPI 的个别中文名与现行官方译名有出入（见 verify/out-v1013-data/report.md
 * 的核查结论，例 tickle / noble-roar）。本脚本以 PokeAPI 为准，不做手工覆盖；
 * 如需覆盖，在 MANUAL_OVERRIDES 里加一条并在报告里写明依据。
 *
 * 用法：node scripts/gen-move-names.mjs
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const BASE = 'https://pokeapi.co/api/v2'
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CACHE_FILE = join(ROOT, 'src', 'data', 'seed', '_zh-name-cache.json')

// 手工覆盖（slug -> 简体中文名）：PokeAPI 译名与官方不一致时用。当前为空，
// 依据见报告；加覆盖时务必在报告里写明来源。
const MANUAL_OVERRIDES = {
  // tickle: '瘙痒',       // 用户称应为瘙痒；但 52poke 朱/紫简体列表与 PokeAPI 同为 挠痒，未覆盖
  // 'noble-roar': '贵族吼声', // 用户称应为贵族吼声；52poke / Bulbapedia 均为 战吼，未覆盖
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

async function main() {
  const oldCache = JSON.parse(await readFile(CACHE_FILE, 'utf8'))
  const oldMove = oldCache.move ?? {}
  console.log(`[gen-move-names] cache before: ${Object.keys(oldMove).length} moves`)

  console.log('[gen-move-names] fetching move list…')
  const list = await fetchJson(`${BASE}/move?limit=2000`)
  const moves = list.results
  console.log(`[gen-move-names] ${moves.length} moves on PokeAPI`)

  const fresh = {}
  const failed = []
  let done = 0
  const CONCURRENCY = 8
  let idx = 0
  async function worker() {
    while (idx < moves.length) {
      const m = moves[idx++]
      try {
        const d = await fetchJson(m.url)
        let zh = pickZhName(d.names)
        if (MANUAL_OVERRIDES[m.name]) zh = MANUAL_OVERRIDES[m.name]
        fresh[m.name] = zh
      } catch (e) {
        failed.push(`${m.name}: ${e.message}`)
      }
      done++
      if (done % 200 === 0) console.log(`[gen-move-names] ${done}/${moves.length}`)
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))

  const missing = []
  const wrong = []
  const noZh = []
  for (const [slug, zh] of Object.entries(fresh)) {
    if (zh === null) noZh.push(slug)
    if (!(slug in oldMove)) missing.push(slug)
    else if (oldMove[slug] !== zh) wrong.push({ slug, old: oldMove[slug], next: zh })
  }
  const stale = Object.keys(oldMove).filter((slug) => !(slug in fresh))

  const sortedMove = {}
  for (const slug of Object.keys(fresh).sort()) sortedMove[slug] = fresh[slug]
  const nextCache = { ...oldCache, move: sortedMove }
  await writeFile(CACHE_FILE, JSON.stringify(nextCache, null, 2) + '\n', 'utf8')

  console.log(`[gen-move-names] wrote ${CACHE_FILE}`)
  console.log(`[gen-move-names] total=${moves.length} before=${Object.keys(oldMove).length} after=${Object.keys(sortedMove).length}`)
  console.log(`[gen-move-names] missing=${missing.length} wrong=${wrong.length} noZh=${noZh.length} staleInCache=${stale.length} failed=${failed.length}`)
  console.log('[gen-move-names] MISSING:', JSON.stringify(missing))
  console.log('[gen-move-names] WRONG:', JSON.stringify(wrong))
  console.log('[gen-move-names] NO_ZH:', JSON.stringify(noZh))
  console.log('[gen-move-names] STALE_IN_CACHE:', JSON.stringify(stale))
  console.log('[gen-move-names] FAILED:', JSON.stringify(failed))
  if (failed.length) process.exitCode = 1
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
