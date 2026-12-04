#!/usr/bin/env node
/**
 * 图鉴网格官方原画解析脚本 — 构建时把全国图鉴 1–1025 号的官方原画
 * （PokeAPI other/official-artwork，475px）逐个验证后写入
 * src/data/seed/dex-sprites.json，供图鉴各世代网格缩略图用。
 *
 * 规则：
 *  - 每个地址都实际请求确认 200 才收录（HEAD，405/501 时改 GET）；
 *    不编造地址，没有官方原画的 id 记入 fallbackIds，运行时回落像素图。
 *  - 只覆盖网格用的物种号（1–1025）；形态不进网格，不处理。
 *  - 并发 10；网络异常超过 5 次直接报错退出且不写任何文件；
 *    收录数不足 500 直接报错退出（明显异常），避免把坏数据提交出去。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const seedDir = join(root, 'src', 'data', 'seed')
const ARTWORK_BASE =
  'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork'

const TOTAL = 1025
const CONCURRENCY = 10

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

let prevArtworkCount = 0
try {
  const prev = JSON.parse(await readFile(join(seedDir, 'dex-sprites.json'), 'utf8'))
  prevArtworkCount = (prev.artworkIds ?? []).length
} catch {
  prevArtworkCount = 0
}

let netErrors = 0
const artworkIds = []
const fallbackIds = []

async function checkOne(id) {
  try {
    const ok = await urlOk(`${ARTWORK_BASE}/${id}.png`)
    if (ok) artworkIds.push(id)
    else fallbackIds.push(id)
  } catch (e) {
    netErrors++
    console.error(`[resolve-dex-sprites] 网络异常 id=${id}:`, e instanceof Error ? e.message : e)
  }
}

const ids = Array.from({ length: TOTAL }, (_, i) => i + 1)
for (let i = 0; i < ids.length; i += CONCURRENCY) {
  await Promise.all(ids.slice(i, i + CONCURRENCY).map(checkOne))
  if ((i + CONCURRENCY) % 200 === 0 || i + CONCURRENCY >= ids.length) {
    console.log(
      `[resolve-dex-sprites] ${Math.min(i + CONCURRENCY, ids.length)}/${ids.length} artwork=${artworkIds.length} fallback=${fallbackIds.length} netErrors=${netErrors}`,
    )
  }
}

if (netErrors > 5) {
  console.error(`[resolve-dex-sprites] 网络异常 ${netErrors} 次，疑似断网；不写文件，退出码 1。`)
  process.exit(1)
}
if (artworkIds.length < 500) {
  console.error(
    `[resolve-dex-sprites] 收录数 ${artworkIds.length} 不足 500，疑似异常；不写文件，退出码 1。`,
  )
  process.exit(1)
}
if (prevArtworkCount > 0 && artworkIds.length < prevArtworkCount * 0.5) {
  console.error(
    `[resolve-dex-sprites] 收录数 ${artworkIds.length} 不足旧文件 ${prevArtworkCount} 的一半，疑似异常；不写文件，退出码 1。`,
  )
  process.exit(1)
}

artworkIds.sort((a, b) => a - b)
fallbackIds.sort((a, b) => a - b)

await mkdir(seedDir, { recursive: true })
await writeFile(
  join(seedDir, 'dex-sprites.json'),
  // indent 2：文件约 10KB，超过 Vite 默认 4096 内联阈值，打包时作为独立
  // 资产输出（与其他种子 JSON 一致），避免被内联成 data: URL。
  JSON.stringify(
    { generatedAt: new Date().toISOString(), artworkIds },
    null,
    2,
  ) + '\n',
  'utf8',
)
await writeFile(
  join(seedDir, '_dex-sprite-status.json'),
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      total: TOTAL,
      artwork: artworkIds.length,
      fallback: fallbackIds.length,
      fallbackIds,
    },
    null,
    2,
  ) + '\n',
  'utf8',
)
console.log(
  `[resolve-dex-sprites] done: artwork ${artworkIds.length}/${TOTAL}，fallback ${fallbackIds.length}（${fallbackIds.join(', ') || '无'}）; netErrors ${netErrors}`,
)
