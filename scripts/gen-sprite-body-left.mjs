#!/usr/bin/env node
/**
 * 生成 src/lib/sprite-body-left.json：队伍卡片道具图标贴身定位表。
 *
 * 根因（v1.3.10 反馈）：道具图标钉在立绘图片框左下角（left:-7px），
 * 瘦立绘（大狃拉、奇麒麟等）在 128×128 框内左右留白多，图标就飘在
 * 身体外侧；宽立绘身体贴框边，图标反而贴身。修法不裁立绘、不挪宽
 * 立绘的图标，只按每张立绘下部 alpha 左缘把图标往身体方向推：
 *   left = clamp(-7px, 身体左缘占比 × 框宽 - 15px, 6px)
 * 本表存「下部（y ≥ 60% 高）alpha 左缘 / 图宽」，键是立绘 URL 的
 * 文件名（sprites.json 里 315 个唯一 URL 文件名无冲突）。只收占比
 * ≥ 0.15 的（再小公式算出来仍被 -7px 下限钳住，等于没挪，不用存）；
 * 没进表的立绘（宽体、回落原画、玩家上传）走默认 -7px。
 *
 * 数据源：src/data/seed/sprites.json 的唯一 URL（Pikalytics 128px
 * 立绘 + 少量 jsDelivr 475px 原画）。sprites.json 更新后重跑本脚本。
 * PNG 解码只支持 8-bit 非隔行、颜色类型 3（调色板+tRNS）/ 6（RGBA），
 * 这是当前两类图源的实际格式；遇到其它格式直接报错退出、不写文件。
 * 可选环境变量 SPRITE_ALPHA_CACHE_DIR：图片缓存目录（有就读、没有就
 * 下载后存进去），离线重跑/调试用。
 */
import { inflateSync } from 'node:zlib'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const spritesPath = join(root, 'src', 'data', 'seed', 'sprites.json')
const outPath = join(root, 'src', 'lib', 'sprite-body-left.json')
const cacheDir = process.env.SPRITE_ALPHA_CACHE_DIR || null
const MIN_FRAC = 0.15
const BAND_TOP = 0.6

/** 解 PNG 的 alpha 通道（8-bit 非隔行，颜色类型 3/6）。 */
function pngAlpha(buf) {
  if (buf.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('not png')
  let off = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  let trns = null
  const idat = []
  while (off < buf.length) {
    const len = buf.readUInt32BE(off)
    const type = buf.subarray(off + 4, off + 8).toString('ascii')
    const data = buf.subarray(off + 8, off + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
      interlace = data[12]
    } else if (type === 'tRNS') {
      trns = data
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') {
      break
    }
    off += 12 + len
  }
  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 3 && colorType !== 6)) {
    throw new Error(`unsupported png depth=${bitDepth} color=${colorType} interlace=${interlace}`)
  }
  const bpp = colorType === 6 ? 4 : 1
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * bpp
  const alpha = new Uint8Array(width * height)
  let prev = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const rowOff = y * (stride + 1)
    const filter = raw[rowOff]
    const row = raw.subarray(rowOff + 1, rowOff + 1 + stride)
    const out = new Uint8Array(stride)
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? out[i - bpp] : 0
      const b = prev[i]
      const c = i >= bpp ? prev[i - bpp] : 0
      let v = row[i]
      if (filter === 1) v += a
      else if (filter === 2) v += b
      else if (filter === 3) v += (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      } else if (filter !== 0) throw new Error(`bad filter ${filter}`)
      out[i] = v & 0xff
    }
    for (let x = 0; x < width; x++) {
      alpha[y * width + x] =
        colorType === 6 ? out[x * 4 + 3] : trns && out[x] < trns.length ? trns[out[x]] : 255
    }
    prev = out
  }
  return { alpha, width, height }
}

/** 下部 alpha 左缘占比；下部全透明返回 null。 */
function bodyLeftFrac(buf) {
  const { alpha, width, height } = pngAlpha(buf)
  const y0 = Math.floor(height * BAND_TOP)
  let minX = Infinity
  for (let y = y0; y < height; y++) {
    for (let x = 0; x < minX && x < width; x++) {
      if (alpha[y * width + x] > 10) minX = x
    }
  }
  return minX === Infinity ? null : minX / width
}

async function fetchPng(url, name) {
  if (cacheDir) {
    try {
      return await readFile(join(cacheDir, name))
    } catch {
      /* 缓存没有，下载 */
    }
  }
  let lastErr
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 20000)
      const res = await fetch(url, { signal: ctrl.signal })
      clearTimeout(timer)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const buf = Buffer.from(await res.arrayBuffer())
      if (cacheDir) await writeFile(join(cacheDir, name), buf)
      return buf
    } catch (e) {
      lastErr = e
    }
  }
  throw lastErr
}

const sprites = JSON.parse(await readFile(spritesPath, 'utf8'))
const urls = [...new Set(Object.values(sprites))].sort()
if (cacheDir) await mkdir(cacheDir, { recursive: true })

const table = {}
let failures = 0
let decoded = 0
let cursor = 0
async function worker() {
  while (cursor < urls.length) {
    const url = urls[cursor++]
    const name = new URL(url).pathname.split('/').pop()
    try {
      const frac = bodyLeftFrac(await fetchPng(url, name))
      decoded++
      if (frac !== null && frac >= MIN_FRAC) table[name] = Math.round(frac * 1000) / 1000
    } catch (e) {
      failures++
      console.error(`fail ${name}: ${e.message}`)
    }
  }
}
await Promise.all(Array.from({ length: 6 }, worker))

// 安全阀：失败太多说明图源/网络出问题，不写坏表。
if (failures > 5 || decoded < urls.length * 0.9) {
  console.error(`too many failures: ${failures}/${urls.length}, not writing`)
  process.exit(1)
}
const sorted = Object.fromEntries(Object.entries(table).sort(([a], [b]) => a.localeCompare(b)))
await writeFile(outPath, JSON.stringify(sorted) + '\n')
console.log(
  `sprites ${urls.length}, decoded ${decoded}, failures ${failures}, table entries ${Object.keys(sorted).length} -> ${outPath}`,
)
