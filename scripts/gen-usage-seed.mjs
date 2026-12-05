#!/usr/bin/env node
/**
 * 使用率种子生成 — 从 championsbattledata.com 拉官方使用率数据（当前赛季
 * M-9/Current，双打 + 单打），写入 src/data/seed/usage.json，随 App 一起发。
 *
 * 用途：使用率页离线 / 不挂梯子时先用种子渲染，网络通时后台拉新的覆盖；
 * 种子只覆盖当前赛季（Current），往届赛季仍走实时接口。
 *
 * 内容：赛季列表 + 当前赛季号 + 双打/单打榜单（排名/中文名/图鉴编号/slug）
 * + 每只上榜宝可梦的使用详情（常见招式/道具/特性/性格及占比、最常见
 * 能力点数分配、常见队友）。详情里的名字存 API 原文（英文），UI 侧用
 * 现有的 zhForMany 翻译，与实时接口走同一条翻译路径。
 *
 * 中文名与图鉴编号：读 src/data/seed/names.json（288 个上榜物种）映射；
 * 映射不到的用英文原文、id 记 0，绝不编造。
 *
 * 用法：npm run sync-usage（自动同步每天跑一次）
 * 测试：node scripts/gen-usage-seed.mjs --limit 5（每赛制只取前 5 只详情）
 * 失败策略：榜单拉不到 → 整个脚本失败退出（不写文件）；单只详情失败 →
 * 记入警告、该只详情留空（App 侧对该只回落实时接口），不阻断整批。
 */

import { readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const seedDir = join(root, 'src', 'data', 'seed')
const OUT = join(seedDir, 'usage.json')

const BASE = 'https://championsbattledata.com/api'
const FETCH_TIMEOUT_MS = 30_000
const CONCURRENCY = 4
const DETAIL_RETRIES = 2

const limitIdx = process.argv.findIndex((a) => a === '--limit')
const limitArg = process.argv.find((a) => a.startsWith('--limit='))
const DETAIL_LIMIT =
  limitArg != null
    ? Number(limitArg.slice('--limit='.length))
    : limitIdx >= 0
      ? Number(process.argv[limitIdx + 1])
      : Infinity

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function fetchJson(url, { retries = 2 } = {}) {
  let lastError
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS)
      try {
        const res = await fetch(url, {
          headers: { Accept: 'application/json', 'User-Agent': 'pokemon-champions-app/1.0' },
          signal: ctrl.signal,
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return await res.json()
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

/** 并发受限的 map（保持输入顺序，单项失败返回 { __error } 占位）。 */
async function mapLimit(items, n, fn) {
  const out = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      try {
        out[i] = await fn(items[i], i)
      } catch (e) {
        out[i] = { __error: e instanceof Error ? e.message : String(e) }
      }
    }
  })
  await Promise.all(workers)
  return out
}

function shareItems(rows, category) {
  return rows
    .filter((r) => r.category === category && typeof r.name === 'string')
    .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))
    .map((r) => ({
      name: r.name,
      share: typeof r.percentage_value === 'number' ? r.percentage_value : 0,
    }))
}

function toPoints(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function processDetail(data) {
  if (!data || data.error || !Array.isArray(data.rows)) return null
  const rows = data.rows
  const topSpread = rows
    .filter((r) => r.category === 'stat_points')
    .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))[0]
  return {
    moves: shareItems(rows, 'move'),
    items: shareItems(rows, 'held_item'),
    abilities: shareItems(rows, 'ability'),
    natures: shareItems(rows, 'stat_alignment'),
    pointsDist: topSpread
      ? [
          toPoints(topSpread.hp_points),
          toPoints(topSpread.attack_points),
          toPoints(topSpread.defense_points),
          toPoints(topSpread.sp_atk_points),
          toPoints(topSpread.sp_def_points),
          toPoints(topSpread.speed_points),
        ]
      : undefined,
    teammates: rows
      .filter((r) => r.category === 'teammate' && typeof r.name === 'string')
      .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))
      .map((r) => r.name),
  }
}

async function main() {
  const t0 = Date.now()
  // 中文名映射：names.json（上榜物种 slug → 中文名 / 图鉴编号）。
  const namesRaw = JSON.parse(await readFile(join(seedDir, 'names.json'), 'utf8'))
  const nameMap = new Map()
  for (const p of namesRaw.pokemon ?? []) {
    if (p?.slug) nameMap.set(p.slug, { nameZh: p.nameZh ?? p.nameEn ?? p.slug, id: p.id ?? 0 })
  }
  console.log(`[gen-usage-seed] names.json: ${nameMap.size} slugs`)

  // 1) 榜单（双打 + 单打，当前赛季）。
  const [doubles, singles] = await Promise.all([
    fetchJson(`${BASE}/rankings?format=Doubles&season=Current`),
    fetchJson(`${BASE}/rankings?format=Singles&season=Current`),
  ])
  const seasons = Array.isArray(doubles.seasons) ? doubles.seasons : []
  const currentSeason = Number((seasons.find((s) => /^M\d+$/i.test(s)) ?? 'M9').slice(1)) || 9
  console.log(`[gen-usage-seed] seasons: ${seasons.join(',')} (current M${currentSeason})`)

  const rankings = {}
  const jobs = []
  for (const [format, data] of [
    ['double', doubles],
    ['single', singles],
  ]) {
    const list = Array.isArray(data.rankings) ? data.rankings : []
    if (list.length === 0) throw new Error(`rankings empty for ${format}`)
    const entries = []
    for (const r of list) {
      if (typeof r.position !== 'number' || typeof r.name !== 'string' || typeof r.slug !== 'string') continue
      const mapped = nameMap.get(r.slug)
      if (!mapped) console.warn(`[gen-usage-seed] no zh name for slug: ${r.slug}`)
      entries.push({
        rank: r.position,
        nameZh: mapped?.nameZh ?? r.name,
        nameEn: r.name,
        id: mapped?.id ?? 0,
        slug: r.slug,
      })
      jobs.push({ format, slug: r.slug })
    }
    entries.sort((a, b) => a.rank - b.rank)
    rankings[format] = entries
    console.log(`[gen-usage-seed] ${format}: ${entries.length} ranked`)
  }

  // 2) 每只上榜宝可梦的使用详情（并发受限，单只失败不阻断）。
  const todo = Number.isFinite(DETAIL_LIMIT) ? jobs.slice(0, DETAIL_LIMIT * 2) : jobs
  console.log(`[gen-usage-seed] fetching ${todo.length} battle details (concurrency ${CONCURRENCY})...`)
  const details = {}
  let failed = 0
  const results = await mapLimit(todo, CONCURRENCY, async ({ format, slug }) => {
    const data = await fetchJson(
      `${BASE}/battle/${format === 'single' ? 'Singles' : 'Doubles'}/${encodeURIComponent(slug)}?season=Current`,
      { retries: DETAIL_RETRIES },
    )
    return { format, slug, detail: processDetail(data) }
  })
  for (const r of results) {
    if (r?.__error || !r?.detail) {
      failed++
      console.warn(`[gen-usage-seed] detail failed: ${r?.format}/${r?.slug} ${r?.__error ?? 'empty'}`)
      continue
    }
    details[`${r.format}|${r.slug}`] = r.detail
  }
  console.log(`[gen-usage-seed] details ok: ${Object.keys(details).length}, failed: ${failed}`)

  // 3) 写文件（先写临时文件再改名，避免中断留下半个文件）。
  const seed = {
    generatedAt: new Date().toISOString(),
    seasons,
    currentSeason,
    rankings,
    details,
  }
  const tmp = `${OUT}.tmp`
  await writeFile(tmp, `${JSON.stringify(seed)}\n`, 'utf8')
  await rename(tmp, OUT)
  const bytes = JSON.stringify(seed).length
  console.log(
    `[gen-usage-seed] wrote ${OUT} (${(bytes / 1024).toFixed(0)} KB, ` +
      `double ${rankings.double.length} + single ${rankings.single.length} ranked, ` +
      `${Object.keys(details).length} details) in ${((Date.now() - t0) / 1000).toFixed(1)}s`,
  )
}

main().catch((e) => {
  console.error(`[gen-usage-seed] FAILED: ${e instanceof Error ? e.message : String(e)}`)
  process.exit(1)
})
