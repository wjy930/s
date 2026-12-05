#!/usr/bin/env node
/**
 * 亚形态立绘种子生成 — PokeAPI 里一个 variety 下挂多个 form 的 28 个物种
 * （彩粉蝶花纹、未知图腾字母、霜奶仙奶油×糖饰、阿尔宙斯属性、银伴战兽属性、
 * 盖诺赛克特卡带、花蓓蓓/花叶蒂/花洁夫人颜色、四季鹿/萌芽鹿季节、虫宝包/结草儿
 * 蓑衣、樱花宝阴天/晴天、东海/西海、雌雄、刺耳皮丘、哲尔尼亚斯模式、
 * 赝品/真品茶、霜奶仙……），其亚形态不是独立 variety，图鉴详情页的形态切换
 * 原来只列 varieties，会漏掉它们。此脚本拉全部亚形态的 pokemon-form 资源，
 * 把立绘（像素图，官方原画只有默认形态才有）存成种子，随 App 一起发、离线可用。
 *
 * 用法：node scripts/gen-sub-forms-seed.mjs
 * 物种/形态极少变，生成一次即可；需要时手动跑。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const seedDir = join(root, 'src', 'data', 'seed')
const OUT = join(seedDir, 'sub-forms.json')
// 亚形态立绘内置到 App 里（public/，随包发布）：jsDelivr 对
// sprites/pokemon/ 目录会 403（"Package size exceeded the configured limit
// of 50 MB"，同一 URL 时 200 时 403），像素图走它不可靠；
// raw.githubusercontent.com 在安卓 WebView 下又慢。内置本地最稳、离线也能看。
const SPRITE_DIR = join(root, 'public', 'sub-form-sprites')

const FETCH_TIMEOUT_MS = 30_000
const CONC = 20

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

const toJsDelivr = (u) =>
  typeof u === 'string'
    ? u.replace(
        'https://raw.githubusercontent.com/PokeAPI/sprites/master/',
        'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/',
      )
    : null

// 从 raw.githubusercontent.com 下一张像素图（直连可靠）；存本地，失败重试 3 次。
async function downloadSprite(url, dest) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS)
      const res = await fetch(url, { signal: ctrl.signal })
      clearTimeout(timer)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const buf = Buffer.from(await res.arrayBuffer())
      await writeFile(dest, buf)
      return true
    } catch (e) {
      if (attempt === 2) console.error('DOWNLOAD FAIL', url, e.message)
      await new Promise((r) => setTimeout(r, 800))
    }
  }
  return false
}

// 28 个多形态物种（取默认 variety 的 pokemon 名；雌雄种的默认 variety 是 -male）
const SPECIES = [
  'alcremie', 'unown', 'vivillon', 'scatterbug', 'spewpa', 'arceus', 'silvally',
  'furfrou', 'floette', 'florges', 'genesect', 'flabebe', 'sawsbuck', 'deerling',
  'burmy', 'mothim', 'pichu', 'gastrodon', 'cherrim', 'shellos', 'jellicent-male',
  'pyroar-male', 'frillish-male', 'xerneas', 'sinistea', 'polteageist', 'sinistcha', 'poltchageist',
]

// 各物种默认形态（即 variety 本身的立绘所对应的 form；种子里不存它）
const DEFAULT_FORM = {
  alcremie: 'alcremie-vanilla-cream-strawberry-sweet',
  unown: 'unown-a',
  vivillon: 'vivillon-meadow',
  scatterbug: 'scatterbug-icy-snow',
  spewpa: 'spewpa-icy-snow',
  arceus: 'arceus-normal',
  silvally: 'silvally-normal',
  furfrou: 'furfrou-natural',
  floette: 'floette-red',
  florges: 'florges-red',
  genesect: 'genesect',
  flabebe: 'flabebe-red',
  sawsbuck: 'sawsbuck-spring',
  deerling: 'deerling-spring',
  burmy: 'burmy-plant',
  mothim: 'mothim-plant',
  pichu: 'pichu',
  gastrodon: 'gastrodon-west',
  cherrim: 'cherrim-overcast',
  shellos: 'shellos-west',
  'jellicent-male': 'jellicent-male',
  'pyroar-male': 'pyroar-male',
  'frillish-male': 'frillish-male',
  xerneas: 'xerneas-active',
  sinistea: 'sinistea-phony',
  polteageist: 'polteageist-phony',
  sinistcha: 'sinistcha-unremarkable',
  poltchageist: 'poltchageist-counterfeit',
}

const formNames = new Set()
for (const sp of SPECIES) {
  const mon = await fetchJson(`https://pokeapi.co/api/v2/pokemon/${sp}/`)
  for (const f of mon.forms ?? []) {
    if (f.name !== DEFAULT_FORM[sp]) formNames.add(f.name)
  }
}
const names = [...formNames].sort()
console.log('sub-forms to fetch:', names.length)

const out = {}
let done = 0
await mkdir(SPRITE_DIR, { recursive: true })
async function worker(items) {
  for (const name of items) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const j = await fetchJson(`https://pokeapi.co/api/v2/pokemon-form/${name}/`)
        const raw = j.sprites?.front_default ?? null
        const rawShiny = j.sprites?.front_shiny ?? null
        // 有立绘的才下到本地；没有的（粉蝶虫/粉蝶蛹花纹、结草儿蓑衣）
        // 种子里留 null，运行时用主形态立绘兜底。
        let sprite = null
        let shiny = null
        if (raw) {
          const dest = join(SPRITE_DIR, `${name}.png`)
          if (await downloadSprite(raw, dest)) sprite = `sub-form-sprites/${name}.png`
        }
        if (rawShiny) {
          const dest = join(SPRITE_DIR, `${name}-shiny.png`)
          if (await downloadSprite(rawShiny, dest)) shiny = `sub-form-sprites/${name}-shiny.png`
        }
        out[name] = { sprite, shiny }
        break
      } catch (e) {
        if (attempt === 2) console.error('FAIL', name, e.message)
        await new Promise((r) => setTimeout(r, 800))
      }
    }
    done++
    if (done % 50 === 0) console.log('done', done)
  }
}
const chunks = Array.from({ length: CONC }, (_, i) => names.filter((_, j) => j % CONC === i))
await Promise.all(chunks.map(worker))

const noSprite = names.filter((n) => !out[n]?.sprite)
const noShiny = names.filter((n) => !out[n]?.shiny)
console.log('no sprite:', noSprite)
console.log('no shiny:', noShiny.length, noShiny.slice(0, 10))

const payload = {
  generatedAt: new Date().toISOString(),
  count: names.length,
  forms: out,
}
await writeFile(OUT, JSON.stringify(payload, null, 1) + '\n')
console.log('wrote', OUT, names.length, 'forms')
