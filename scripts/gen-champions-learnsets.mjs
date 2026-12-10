// 由 HoopaDex 的冠军招式池导出生成宝冠军招式表（M-D，reg-md）。
// 来源：https://github.com/willhoop/hoopadex（app/champions-learnsets.json），
// 生成器将 Showdown Champions mod 数据按规则钉死在提交上并对照官方补丁说明核对。
// 本脚本只取 reg-md 的条目，按物种 sid 聚合为招式 key 列表。
// 招式 key = 英文名小写、去掉空格与标点（如 Acid Spray -> acidspray），
// 与 src/lib/champions-learnsets.ts 的 championsMoveKey 口径一致；生成时逐项
// 核对：导出里的每个 key 都能在 App 的 move-details.json 里找到对应招式。
// 白皮书明确：导出里没有的招式当“未知”处理、不能当不可学。导出缺失的
// 4 招（spore、softboiled、powershift、struggle）记在 unknownMoves 里，
// 运行时不给它们贴“宝冠军不可学”标签。
// 用法：node scripts/gen-champions-learnsets.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.dirname(fileURLToPath(import.meta.url)) + '/..'
const EXPORT_URL = 'https://raw.githubusercontent.com/willhoop/hoopadex/main/app/champions-learnsets.json'
const COMMITS_URL = 'https://api.github.com/repos/willhoop/hoopadex/commits?path=app/champions-learnsets.json&per_page=1'
const COMMITS_HTML_URL = 'https://github.com/willhoop/hoopadex/commits/main/app/champions-learnsets.json'

// 查导出文件最后一次提交：首选 GitHub API；api.github.com 常被共享出口 IP
// 限流（403）时回退到提交列表 HTML 页解析第一条提交。
async function fetchSourceCommit() {
  try {
    const r = await fetch(COMMITS_URL, { headers: { 'User-Agent': 'baoguanjun-gen/1.0', Accept: 'application/vnd.github+json' } })
    if (r.ok) {
      const c = await r.json()
      if (c.length) return { sha: c[0].sha, date: c[0].commit.committer.date, via: 'api' }
    }
    console.warn(`[gen-champions-learnsets] GitHub API 查提交失败（HTTP ${r.status}），改用 HTML 页`)
  } catch (e) {
    console.warn(`[gen-champions-learnsets] GitHub API 查提交异常（${e.message}），改用 HTML 页`)
  }
  const htmlRes = await fetch(COMMITS_HTML_URL, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36' },
  })
  if (!htmlRes.ok) throw new Error(`查询导出文件提交记录失败：API 与 HTML 页都失败（HTML HTTP ${htmlRes.status}）`)
  const html = await htmlRes.text()
  const sha = html.match(/\/willhoop\/hoopadex\/commit\/([0-9a-f]{40})/)?.[1]
  const dt = html.match(/"authoredDate":"(\d{4}-\d{2}-\d{2}T[^"]+)"/)?.[1]
  if (!sha || !dt) throw new Error('HTML 提交列表页解析不到提交 SHA 或日期')
  return { sha, date: new Date(dt).toISOString(), via: 'html' }
}

const { sha: sourceCommit, date: sourceCommitDate, via: commitVia } = await fetchSourceCommit()
console.log(`[gen-champions-learnsets] 来源提交 ${sourceCommit.slice(0, 8)}（${sourceCommitDate}，via ${commitVia}）`)

const res = await fetch(EXPORT_URL, { headers: { 'User-Agent': 'baoguanjun-gen/1.0' } })
if (!res.ok) throw new Error(`拉取 HoopaDex 导出失败：HTTP ${res.status} ${EXPORT_URL}`)
const raw = await res.json()

const REG = 'reg-md'
const species = new Map()
let pairs = 0
for (const [key, rec] of Object.entries(raw)) {
  if (!/^[a-z0-9]+$/.test(key)) throw new Error(`招式 key 格式异常：${key}`)
  for (const e of rec.learnedBy ?? []) {
    if (!e.legalIn?.includes(REG)) continue
    let set = species.get(e.sid)
    if (!set) {
      set = new Set()
      species.set(e.sid, set)
    }
    if (!set.has(key)) {
      set.add(key)
      pairs++
    }
  }
}
if (species.size < 250) throw new Error(`reg-md 物种数异常：${species.size}`)
if (pairs < 10000) throw new Error(`reg-md 招式对数异常：${pairs}`)

// 定点核对：这几项是人工交叉核实过的事实，变了说明源数据结构或口径变了，
// 必须先弄清原因再改脚本，绝不能静默放过。
const mustHave = (sid, move) => {
  if (!species.get(sid)?.has(move)) throw new Error(`核对失败：${sid} 应会 ${move}`)
}
const mustNotHave = (sid, move) => {
  if (species.get(sid)?.has(move)) throw new Error(`核对失败：${sid} 不应会 ${move}`)
}
mustHave('garchomp', 'surf')
mustNotHave('garchomp', 'waterfall')
mustHave('rillaboom', 'fakeout')
mustNotHave('incineroar', 'knockoff')
mustHave('incineroar', 'darkestlariat')
for (const sid of ['latias', 'latios', 'heatran', 'tatsugiri']) {
  if (!species.has(sid)) throw new Error(`核对失败：M-D 新增 ${sid} 不在导出里`)
}

// 导出里的每个招式 key 都要在 App 的招式种子里找得到对应招式，
// 否则运行时的 moveEn -> key 映射会对不上。只警告、不中断：
// 新规则可能新增 App 种子里还没有的招式，补种子是另一个任务。
const moveDetails = JSON.parse(readFileSync(path.join(root, 'src/data/seed/move-details.json'), 'utf8'))
const appKeys = new Set(Object.values(moveDetails).map((v) => v.en.toLowerCase().replace(/[^a-z0-9]/g, '')))
const missing = Object.keys(raw).filter((k) => !appKeys.has(k))
if (missing.length) console.warn(`[gen-champions-learnsets] 警告：以下 ${missing.length} 个导出招式在 App 招式种子里没有对应招式：${missing.join(', ')}`)

const out = {
  generatedAt: new Date().toISOString(),
  source: 'willhoop/hoopadex',
  sourcePath: 'app/champions-learnsets.json',
  sourceCommit,
  sourceCommitDate,
  regulation: REG,
  speciesCount: species.size,
  pairs,
  unknownMoves: ['spore', 'softboiled', 'powershift', 'struggle'],
  species: Object.fromEntries([...species.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([sid, set]) => [sid, [...set].sort()])),
}
writeFileSync(path.join(root, 'src/data/seed/champions-learnsets.json'), JSON.stringify(out) + '\n')
console.log(`[gen-champions-learnsets] 完成：${species.size} 物种、${pairs} 对（${REG}），来源提交 ${sourceCommit.slice(0, 8)}（${sourceCommitDate}）`)
