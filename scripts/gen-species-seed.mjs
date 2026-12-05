#!/usr/bin/env node
/**
 * 全量物种种子生成 — 从 PokeAPI 拉全国图鉴物种表（id / slug），与
 * src/data/seed/all-species-names.json 里的中文名拼起来，写入
 * src/data/seed/species.json，供图鉴世代网格离线渲染（不再为取某世代的
 * 物种列表现调 PokeAPI 世代接口）。
 *
 * 物种表极少变（只有新作加新宝可梦时才变），生成一次即可；日常自动同步
 * 不跑它，需要时手动跑：npm run sync-species。
 * 用法：node scripts/gen-species-seed.mjs
 */

import { readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const seedDir = join(root, 'src', 'data', 'seed')
const OUT = join(seedDir, 'species.json')

const FETCH_TIMEOUT_MS = 30_000

async function fetchJson(url) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: ctrl.signal })
    if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`)
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

function idFromUrl(url) {
  const parts = url.split('/').filter(Boolean)
  return Number(parts[parts.length - 1])
}

async function main() {
  const allNames = JSON.parse(await readFile(join(seedDir, 'all-species-names.json'), 'utf8'))
  const zhBySlug = new Map()
  for (const [slug, v] of Object.entries(allNames.names ?? {})) {
    if (v?.zh) zhBySlug.set(slug, v.zh)
  }
  const data = await fetchJson('https://pokeapi.co/api/v2/pokemon-species?limit=2000')
  const results = Array.isArray(data.results) ? data.results : []
  if (results.length < 1000) throw new Error(`species list too short: ${results.length}`)
  const species = results
    .map((s) => ({ id: idFromUrl(s.url), slug: s.name, zh: zhBySlug.get(s.name) ?? null }))
    .filter((s) => Number.isFinite(s.id) && s.id > 0)
    .sort((a, b) => a.id - b.id)
  const noZh = species.filter((s) => !s.zh).length
  if (noZh > 0) console.warn(`[gen-species-seed] ${noZh} species without zh name`)
  const seed = { generatedAt: new Date().toISOString(), count: species.length, species }
  const tmp = `${OUT}.tmp`
  await writeFile(tmp, `${JSON.stringify(seed)}\n`, 'utf8')
  await rename(tmp, OUT)
  console.log(
    `[gen-species-seed] wrote ${OUT} (${species.length} species, id ${species[0].id}–${species[species.length - 1].id}, ${noZh} without zh)`,
  )
}

main().catch((e) => {
  console.error(`[gen-species-seed] FAILED: ${e instanceof Error ? e.message : String(e)}`)
  process.exit(1)
})
