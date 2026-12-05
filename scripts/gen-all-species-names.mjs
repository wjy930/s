#!/usr/bin/env node
/**
 * 生成全量宝可梦中文名 + 拼音种子表（一次性工具，不随 App 发布逻辑跑）。
 *
 * 从 PokeAPI 拉全部物种（Gen 1-9，共 1025 个）：
 *  - 中文名：species.names 里优先 zh-hans，没有再回落 zh-hant；
 *  - 拼音：pinyin-pro 算全拼（无声调、小写、连写，如 米立龙 -> mililong）；
 *  - 形态：每个物种的 varieties[].pokemon.name（形态 slug）都映射到该物种中文名，
 *    这样形态 slug（如 tatsugiri-droopy）也能查到中文名。
 *
 * 输出：src/data/seed/all-species-names.json
 *   { generatedAt, speciesCount, names: { slug: { zh, pinyin } } }
 * 其中 pinyin 是按音节分开的字符串（如 米立龙 -> "mi li long"），供搜索
 * 按音节边界加权；直接拼合即全拼。
 * 该文件由 App 启动时加载（src/lib/names.ts loadSeedNames），供联想搜索用；
 * 日常同步脚本（sync-data.mjs）不写这个文件，不会被覆盖。
 *
 * 用法：node scripts/gen-all-species-names.mjs
 */
import { writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pinyin as pinyinPro } from 'pinyin-pro'

const BASE = 'https://pokeapi.co/api/v2'
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'data', 'seed', 'all-species-names.json')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function fetchJson(url, attempt = 0) {
  const res = await fetch(url, { headers: { 'User-Agent': 'pokemon-champions-app/1.0 (seed generation)' } })
  if (res.status === 429 || res.status >= 500) {
    if (attempt >= 4) throw new Error(`HTTP ${res.status}: ${url}`)
    await sleep(500 * 2 ** attempt)
    return fetchJson(url, attempt + 1)
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`)
  return res.json()
}

function pickZhName(names) {
  return (
    names?.find((n) => n.language?.name === 'zh-hans')?.name ??
    names?.find((n) => n.language?.name === 'zh-hant')?.name ??
    undefined
  )
}

function toPinyin(zh) {
  // 按音节分开、用空格连接（如 米立龙 -> "mi li long"），供搜索按音节边界
  // 加权：输 xi 命中席（xi）算最高档，命中 xiao（小）的前半截降一档。
  return pinyinPro(zh, { toneType: 'none', type: 'array' }).join(' ')
}

async function main() {
  console.log('[gen-names] fetching species list…')
  const list = await fetchJson(`${BASE}/pokemon-species?limit=3000`)
  const species = list.results
  console.log(`[gen-names] ${species.length} species`)

  const names = {}
  const missing = []
  const failed = []
  let done = 0
  const CONCURRENCY = 12
  let idx = 0
  async function worker() {
    while (idx < species.length) {
      const s = species[idx++]
      try {
        const d = await fetchJson(s.url)
        const zh = pickZhName(d.names)
        if (!zh) {
          missing.push(s.name)
        } else {
          const py = toPinyin(zh)
          const entry = { zh, pinyin: py }
          names[s.name] = entry
          for (const v of d.varieties ?? []) {
            const formSlug = v.pokemon?.name
            if (formSlug && !names[formSlug]) names[formSlug] = entry
          }
        }
      } catch (e) {
        failed.push(`${s.name}: ${e.message}`)
      }
      done++
      if (done % 200 === 0) console.log(`[gen-names] ${done}/${species.length}`)
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))

  const out = {
    generatedAt: new Date().toISOString(),
    speciesCount: species.length,
    names,
  }
  await writeFile(OUT, JSON.stringify(out, null, 2) + '\n', 'utf8')
  console.log(`[gen-names] wrote ${OUT}`)
  console.log(`[gen-names] species: ${species.length}, map entries: ${Object.keys(names).length}`)
  console.log(`[gen-names] missing zh: ${missing.length}`, missing.slice(0, 20))
  console.log(`[gen-names] failed: ${failed.length}`, failed.slice(0, 20))

  // 抽查：用户反馈的四只 + 米立龙/席多蓝恩
  for (const slug of ['luxio', 'uxie', 'bruxish', 'xurkitree', 'tatsugiri', 'heatran', 'luxray']) {
    console.log(`[gen-names] check ${slug}:`, JSON.stringify(names[slug]))
  }
  if (missing.length || failed.length) process.exitCode = 1
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
