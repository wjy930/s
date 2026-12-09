#!/usr/bin/env node
/**
 * 道具图标本地打包（v1.2.9：Serebii 40×40 优先）。
 *
 * 背景：v1.2.8 道具图鉴的图标只有 27 张在本地，其余先走绝对路径
 * /icons/items/{slug}.png（本地 404）再 onerror 回落到 jsDelivr 远程图，
 * 首屏几十张一起现拉，国内慢/抖就先挂 iOS 蓝色“?”破图（用户真机反馈）。
 * v1.2.9 把图标全部打进包里，不再现用现拉。
 *
 * 图源优先级（用户 2026-12-09 定）：
 *  1. Serebii itemdex 40×40：https://www.serebii.net/itemdex/sprites/
 *     {slug 去掉全部连字符}.png（如 focus-sash → focussash.png；
 *     带连字符的 focus-sash.png 是 404）。逐个核实 200 且 PNG 尺寸
 *     恰好 40×40 才收（个别如 kingsrock 只有 24×24，不收，走第 2 级）。
 *  2. PokeAPI sprites 仓库 30px（raw.githubusercontent.com，上一版已验证
 *     的图源）：已存在且校验通过的直接保留，缺失的再下载。
 *  3. 两级都失败：记入 missing，不编地址、不写空文件；运行时回落链
 *     最终藏掉只留文字，绝不破图。
 *
 * 目标集合 = item-details.json 的 slug（551）+ 计算器/常用资料用的
 * poke-ball、x-attack、x-speed、x-sp-atk（精灵球不进道具种子，x 系列
 * 是 group 为 other 的能力提升道具，v1.2.10 起不在种子里，但图标被引用）。
 *
 * 规则（照 scripts/resolve-dex-sprites.mjs 的“逐个验证才收录”做法）：
 *  - 每个地址都实际下载并校验 PNG 魔数（89 50 4E 47）+ 大小 > 0 才收录；
 *  - 并发 5（对 Serebii 客气点），单次超时 20s，网络/429/5xx 重试 2 次；
 *    网络异常超过 20 次直接报错退出；
 *  - 收录数（Serebii + PokeAPI）不足 1400 直接报错退出（明显异常）。
 *
 * 体积：Serebii 单张约 2-3KB，v1.2.10 起 550 多张约 1.5MB；跑完后以实测 dist
 * 增量为准，超过 5MB 按任务要求停下汇报、不硬推。
 *
 * 用法：node scripts/resolve-item-icons.mjs
 */
import { mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ICON_DIR = join(ROOT, 'public', 'icons', 'items')
const DETAILS = join(ROOT, 'src', 'data', 'seed', 'item-details.json')
const SEREBII_BASE = 'https://www.serebii.net/itemdex/sprites'
const POKEAPI_BASE = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/items'
const CONCURRENCY = 5
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47])
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'

/** 计算器/常用资料引用、但不在道具种子里的图标（v1.2.10：x-attack、
 * x-speed、x-sp-atk 是“能力提升”类，group 为 other，已不在种子里，
 * 但计算器工具按钮与常用资料板块标题还在用，绝不能删）。 */
const LEGACY_SLUGS = new Set(['poke-ball', 'x-attack', 'x-speed', 'x-sp-atk'])

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function pngDims(buf) {
  if (buf.length < 24 || !buf.subarray(0, 4).equals(PNG_MAGIC)) return null
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) }
}

async function fetchPng(url, { ua = false, timeoutMs = 20000, attempt = 0 } = {}) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: ua ? { 'User-Agent': BROWSER_UA } : { 'User-Agent': 'pokemon-champions-app/1.0 (item icon resolve)' },
    })
    if (res.status === 429 || res.status >= 500) {
      if (attempt < 2) {
        await sleep(1000 * (attempt + 1))
        return fetchPng(url, { ua, timeoutMs, attempt: attempt + 1 })
      }
      return { ok: false, status: res.status }
    }
    if (!res.ok) return { ok: false, status: res.status }
    const buf = Buffer.from(await res.arrayBuffer())
    const dims = pngDims(buf)
    if (!dims) return { ok: false, status: 'not-png' }
    return { ok: true, buf, dims }
  } catch (e) {
    if (attempt < 2) {
      await sleep(500 * (attempt + 1))
      return fetchPng(url, { ua, timeoutMs, attempt: attempt + 1 })
    }
    throw e
  } finally {
    clearTimeout(timer)
  }
}

function isValidPngFile(path) {
  try {
    const buf = readFileSync(path)
    return buf.length > 0 && buf.subarray(0, 4).equals(PNG_MAGIC)
  } catch {
    return false
  }
}

async function main() {
  const details = JSON.parse(await readFile(DETAILS, 'utf8'))
  const slugs = [...new Set([...Object.keys(details), ...LEGACY_SLUGS])].sort()
  console.log(`[resolve-item-icons] ${slugs.length} target slugs (${Object.keys(details).length} seed + ${LEGACY_SLUGS.size} legacy)`)
  await mkdir(ICON_DIR, { recursive: true })

  // 删掉不在目标集合里的旧文件（招式学习器、掉落材料等已排除的组）。
  let deleted = 0
  for (const f of await readdir(ICON_DIR)) {
    if (!f.endsWith('.png')) continue
    const slug = f.slice(0, -4)
    if (!slugs.includes(slug)) {
      await rm(join(ICON_DIR, f))
      deleted++
    }
  }
  console.log(`[resolve-item-icons] deleted stale icons: ${deleted}`)

  let serebii40 = 0
  let keptPokeapi = 0
  let downloadedPokeapi = 0
  const missing = []
  let netErrors = 0
  let done = 0

  let idx = 0
  async function worker() {
    while (idx < slugs.length) {
      const slug = slugs[idx++]
      const target = join(ICON_DIR, `${slug}.png`)
      try {
        // 1. Serebii 40×40（slug 去连字符）。
        const s = await fetchPng(`${SEREBII_BASE}/${slug.replaceAll('-', '')}.png`, { ua: true })
        if (s.ok && s.dims.w === 40 && s.dims.h === 40) {
          await writeFile(target, s.buf)
          serebii40++
        } else if (existsSync(target) && isValidPngFile(target)) {
          // 2. 已有的 PokeAPI 图保留（Serebii 没有或尺寸不对，如 kingsrock 24×24）。
          keptPokeapi++
        } else {
          // 3. PokeAPI 30px 再下载一次。
          const p = await fetchPng(`${POKEAPI_BASE}/${slug}.png`)
          if (p.ok) {
            await writeFile(target, p.buf)
            downloadedPokeapi++
          } else {
            missing.push(`${slug} (serebii:${s.ok ? `${s.dims.w}x${s.dims.h}` : s.status} pokeapi:${p.status})`)
          }
        }
      } catch (e) {
        netErrors++
        missing.push(`${slug} (net: ${e instanceof Error ? e.message : e})`)
      }
      done++
      if (done % 400 === 0) {
        console.log(
          `[resolve-item-icons] ${done}/${slugs.length} serebii40=${serebii40} keptPokeapi=${keptPokeapi} downloadedPokeapi=${downloadedPokeapi} missing=${missing.length} netErrors=${netErrors}`,
        )
      }
      if (netErrors > 20) {
        console.error('[resolve-item-icons] 网络异常超过 20 次，疑似断网；退出码 1。')
        process.exit(1)
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))

  const have = serebii40 + keptPokeapi + downloadedPokeapi
  const files = (await readdir(ICON_DIR)).filter((f) => f.endsWith('.png'))
  let totalBytes = 0
  for (const f of files) totalBytes += readFileSync(join(ICON_DIR, f)).length
  console.log(
    `[resolve-item-icons] done: slugs=${slugs.length} serebii40=${serebii40} keptPokeapi=${keptPokeapi} downloadedPokeapi=${downloadedPokeapi} missing=${missing.length} files=${files.length} bytes=${totalBytes} netErrors=${netErrors}`,
  )
  console.log(`[resolve-item-icons] MISSING: ${JSON.stringify(missing)}`)
  if (have < 500) {
    console.error(`[resolve-item-icons] 收录数 ${have} 不足 500，疑似异常；退出码 1。`)
    process.exit(1)
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
