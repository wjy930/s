/**
 * v1.3.6 性能修复新场景（jsdom + Node vm，可进 jsdom 的修复点）：
 * 1. SW 不再缓存 Pikalytics opaque 响应（403 投毒根因）：vm 实测
 *    fetchSpriteAndCache——重验 403 时透传不缓存；重验 200 时缓存 cors 响应。
 * 2. SW activate 清掉 pca-img-v1 里的 Pikalytics 毒条目，jsDelivr 好条目保留。
 * 3. 预取 fetch 带 referrerPolicy: 'no-referrer'（sprite/dex 两泵）+
 *    index.html 有 referrer meta（源码断言）。
 * 4. 全站预取共享信号量上限 2、暂停恢复 5s、起跑门（运行时实测，
 *    esbuild 打包 prefetch-pause.ts 进 jsdom）。
 * 5. 回归锁：verifyDexArtworkCache 必须真有全量 cache.match 扫描循环
 *    （2026-12-11 曾因一次回退把循环整个删掉、verify 变空操作，drive
 *    发现计数永不纠正后才找回——此检查锁死它）。
 * 6. pollCacheFor：缓存里已有时立即命中；缺失时按退避多次查（不只 300ms 一次）。
 *
 * 用法：node verify/scenario-v136-perf.mjs
 * 结果：控制台 PASS/FAIL + verify/out-v136-perf/results.json
 */
import * as esbuild from '/home/hatch/workspace/pokemon-champions-app/node_modules/esbuild/lib/main.js'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import vm from 'node:vm'
import { JSDOM } from '/home/hatch/workspace/pokemon-champions-app/node_modules/jsdom/lib/api.js'

const ROOT = '/home/hatch/workspace/pokemon-champions-app'
const OUT_DIR = `${ROOT}/verify/out-v136-perf`

let passed = 0
let failed = 0
const checks = []
function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail: String(detail ?? '') })
  if (ok) {
    passed++
    console.log(`PASS ${name} ${detail}`)
  } else {
    failed++
    console.log(`FAIL ${name} ${detail}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/* ================= 1+2. SW vm 实测 ================= */
const swSrc = readFileSync(`${ROOT}/public/sw.js`, 'utf8')

function makeFakeCaches() {
  const stores = new Map()
  const store = (name) => {
    if (!stores.has(name)) stores.set(name, new Map())
    return stores.get(name)
  }
  const api = {
    _stores: stores,
    open: async (name) => {
      const m = store(name)
      return {
        match: async (req) => {
          const url = typeof req === 'string' ? req : req.url
          return m.get(url)
        },
        put: async (req, res) => {
          const url = typeof req === 'string' ? req : req.url
          m.set(url, res)
        },
        delete: async (req) => {
          const url = typeof req === 'string' ? req : req.url
          return m.delete(url)
        },
        keys: async () => [...m.keys()].map((url) => ({ url })),
      }
    },
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
  }
  return api
}

function fakeRes({ ok, status, type }) {
  return {
    ok,
    status,
    type,
    clone() {
      return this
    },
  }
}

async function loadSw({ fetchStub }) {
  const handlers = {}
  const fakeCaches = makeFakeCaches()
  const sandbox = {
    self: {
      location: { origin: 'http://127.0.0.1:18111' },
      addEventListener: (type, fn) => {
        handlers[type] = fn
      },
      skipWaiting: () => {},
      clients: { claim: () => Promise.resolve() },
    },
    caches: fakeCaches,
    fetch: fetchStub,
    Response,
    AbortSignal,
    URL,
    console,
  }
  sandbox.self.skipWaiting = () => {}
  vm.createContext(sandbox)
  vm.runInContext(swSrc, sandbox, { filename: 'sw.js' })
  return { handlers, fakeCaches, sandbox }
}

const PIKA = 'https://cdn.pikalytics.com/images/championssprites/rillaboom.png'

async function swFetch(handlers, url, mode = 'no-cors') {
  let responsePromise = null
  const event = {
    request: { url, method: 'GET', mode },
    respondWith(p) {
      responsePromise = p
    },
  }
  handlers.fetch(event)
  return responsePromise
}

/* 1a. 重验 403 → 透传 opaque，不缓存 */
{
  let puts = 0
  const { handlers, fakeCaches } = await loadSw({
    fetchStub: async (input, init) => {
      if (typeof input === 'string' && init?.mode === 'cors') {
        return fakeRes({ ok: false, status: 403, type: 'cors' })
      }
      return fakeRes({ ok: false, status: 0, type: 'opaque' })
    },
  })
  // 统计 put：在底层 Map 上计数（见 1b 注释）
  const cache = await fakeCaches.open('pca-img-v1')
  const storeMap = fakeCaches._stores.get('pca-img-v1')
  const origSet = storeMap.set.bind(storeMap)
  storeMap.set = (k, v) => {
    puts++
    return origSet(k, v)
  }
  const res = await swFetch(handlers, PIKA)
  const stored = await cache.match(PIKA)
  check(
    'SW：Pikalytics 重验 403 时不缓存 opaque（投毒根因已修）',
    puts === 0 && !stored && res.type === 'opaque',
    `puts=${puts} stored=${!!stored} resType=${res.type}`,
  )
}

/* 1b. 重验 200 → 缓存 cors 响应并返回 */
{
  let puts = 0
  const { handlers, fakeCaches } = await loadSw({
    fetchStub: async (input, init) => {
      if (typeof input === 'string' && init?.mode === 'cors') {
        if (init.referrerPolicy !== 'no-referrer') throw new Error('revalidation must be no-referrer')
        return fakeRes({ ok: true, status: 200, type: 'cors' })
      }
      return fakeRes({ ok: false, status: 0, type: 'opaque' })
    },
  })
  const cache = await fakeCaches.open('pca-img-v1')
  // 在底层 Map 上计数：SW 每次 caches.open 都拿新句柄，包句柄的 put 拦不到
  const storeMap = fakeCaches._stores.get('pca-img-v1')
  const origSet = storeMap.set.bind(storeMap)
  storeMap.set = (k, v) => {
    puts++
    return origSet(k, v)
  }
  const res = await swFetch(handlers, PIKA)
  const stored = await cache.match(PIKA)
  check(
    'SW：Pikalytics 重验 200 时缓存 cors 响应（可验状态才缓存）',
    puts === 1 && !!stored && stored.type === 'cors' && res.ok === true,
    `puts=${puts} storedType=${stored?.type} resOk=${res.ok}`,
  )
  // 命中缓存后不再发网络：第二次请求直接返回缓存
  let fetches = 0
  const { handlers: h2 } = await loadSw({
    fetchStub: async () => {
      fetches++
      return fakeRes({ ok: true, status: 200, type: 'cors' })
    },
  })
  // 注意：h2 用的是全新空缓存，这里只验证“缓存命中不发请求”的分支在同一实例内成立：
  // 用 1b 的 handlers 再请求一次（缓存里已有），fetch 不应再被调用
  // （fetchStub 计数通过闭包外的 puts 无法区分，改用新实例 + 预置缓存）
  const { handlers: h3, fakeCaches: c3 } = await loadSw({
    fetchStub: async () => {
      fetches++
      return fakeRes({ ok: true, status: 200, type: 'cors' })
    },
  })
  const c3img = await c3.open('pca-img-v1')
  await c3img.put(PIKA, fakeRes({ ok: true, status: 200, type: 'cors' }))
  const before = fetches
  await swFetch(h3, PIKA)
  check('SW：Pikalytics 已缓存时不再发网络请求', fetches === before, `fetchesBefore=${before} after=${fetches}`)
  void h2
}

/* 2. activate 清毒：只删 Pikalytics 条目，jsDelivr 与壳/数据缓存保留 */
{
  const { handlers, fakeCaches } = await loadSw({
    fetchStub: async () => fakeRes({ ok: true, status: 200, type: 'cors' }),
  })
  const img = await fakeCaches.open('pca-img-v1')
  await img.put(PIKA, fakeRes({ ok: false, status: 0, type: 'opaque' }))
  await img.put(
    'https://cdn.pikalytics.com/images/championssprites/snorlax.png',
    fakeRes({ ok: false, status: 0, type: 'opaque' }),
  )
  await img.put(
    'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/other/official-artwork/25.png',
    fakeRes({ ok: true, status: 200, type: 'cors' }),
  )
  const shell = await fakeCaches.open('pca-shell-v1.3.8') // 2026-12-11 v1.3.8：壳缓存名跟 CACHE_VERSION 走，当前壳是保留项
  await shell.put('http://127.0.0.1:18111/index.html', fakeRes({ ok: true, status: 200, type: 'basic' }))
  const data = await fakeCaches.open('pca-data-v1')
  await data.put('https://pca-data.local/teams.json', fakeRes({ ok: true, status: 200, type: 'basic' }))
  let waitP = null
  handlers.activate({ waitUntil: (p) => (waitP = p) })
  await waitP
  const keys = await (await fakeCaches.open('pca-img-v1')).keys()
  const jdKept = !!(await (
    await fakeCaches.open('pca-img-v1')
  ).match('https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/other/official-artwork/25.png'))
  const shellKeys = await (await fakeCaches.open('pca-shell-v1.3.8')).keys()
  const dataKeys = await (await fakeCaches.open('pca-data-v1')).keys()
  check(
    'SW activate：清掉全部 Pikalytics 毒条目，好原画与壳/数据缓存保留',
    keys.length === 1 && jdKept && shellKeys.length === 1 && dataKeys.length === 1,
    `imgKeys=${keys.length} jdKept=${jdKept} shellKeys=${shellKeys.length} dataKeys=${dataKeys.length}`,
  )
}

/* ================= 3. 源码断言：no-referrer ================= */
const spritePrefetchSrc = readFileSync(`${ROOT}/src/lib/sprite-prefetch.ts`, 'utf8')
const dexPrefetchSrc = readFileSync(`${ROOT}/src/lib/dex-prefetch.ts`, 'utf8')
const indexHtml = readFileSync(`${ROOT}/index.html`, 'utf8')
check(
  'sprite-prefetch：预取 fetch 带 referrerPolicy no-referrer',
  /referrerPolicy:\s*'no-referrer'/.test(spritePrefetchSrc),
)
check(
  'dex-prefetch：预取 fetch 带 referrerPolicy no-referrer',
  /referrerPolicy:\s*'no-referrer'/.test(dexPrefetchSrc),
)
check(
  'index.html：referrer meta no-referrer（第二道防线，img 与 fetch 全覆盖）',
  /<meta name="referrer" content="no-referrer"/.test(indexHtml),
)
check(
  'SW：不再有“opaque 也缓存”的分支',
  !/res\.ok \|\| res\.type === 'opaque'/.test(swSrc) && !/if \(res\.ok \|\| res\.type/.test(swSrc),
)

/* ================= 5. 回归锁：verify 全量扫描循环 ================= */
check(
  'verifyDexArtworkCache：有全量 cache.match 扫描循环（防空操作回归）',
  /cache!\.match\(dexArtworkUrl\(id\)\)/.test(dexPrefetchSrc) && /doneSet\.delete\(id\)/.test(dexPrefetchSrc),
  'loop + delete present',
)
check(
  'dex pump：验不到重排队而非丢弃（根因 3）',
  /queue\.push\(id\)/.test(dexPrefetchSrc) && /MAX_VERIFY_ATTEMPTS/.test(dexPrefetchSrc),
)
check(
  'sprite pump：验不到重排队而非丢弃（根因 3）',
  /requeue\(job, url\)/.test(spritePrefetchSrc),
)
check(
  '两泵共用共享信号量 acquirePrefetchSlot',
  /acquirePrefetchSlot\(\)/.test(dexPrefetchSrc) && /acquirePrefetchSlot\(\)/.test(spritePrefetchSrc),
)
check(
  '两泵起跑前等首屏可见图沉降（waitForPrefetchStartGate）',
  /waitForPrefetchStartGate\(\)/.test(dexPrefetchSrc) && /waitForPrefetchStartGate\(\)/.test(spritePrefetchSrc),
)

/* ================= 4+6. prefetch-pause 运行时实测（jsdom） ================= */
await esbuild.build({
  entryPoints: [`${ROOT}/src/lib/prefetch-pause.ts`],
  bundle: true,
  format: 'iife',
  globalName: 'PrefetchPause',
  outfile: '/tmp/jsdom-verify/prefetch-pause-v136.iife.js',
  logLevel: 'silent',
})
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://127.0.0.1:18111/',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
})
const { window } = dom
window.eval(readFileSync('/tmp/jsdom-verify/prefetch-pause-v136.iife.js', 'utf8') + '\nwindow.PrefetchPause = PrefetchPause;')
const PP = window.PrefetchPause
check('prefetch 共享信号量上限为 2', PP.PREFETCH_MAX_INFLIGHT === 2, `max=${PP.PREFETCH_MAX_INFLIGHT}`)

// 信号量：第 3 个 acquire 必须等前两个释放
{
  const r1 = await PP.acquirePrefetchSlot()
  const r2 = await PP.acquirePrefetchSlot()
  let thirdResolved = false
  const p3 = PP.acquirePrefetchSlot().then((r) => {
    thirdResolved = true
    return r
  })
  await sleep(150)
  const blocked = !thirdResolved
  r1()
  const r3 = await p3
  r2()
  r3()
  check('信号量：2 个在途时第 3 个 acquire 阻塞，释放后才拿到', blocked && thirdResolved, `blocked=${blocked}`)
}

// 暂停恢复：noteUserActivity 后 5s 内仍暂停（旧值 1.5s 太短，滚停即反扑）
{
  PP.noteUserActivity()
  const pausedNow = PP.isPrefetchPaused()
  await sleep(2000)
  const stillPaused = PP.isPrefetchPaused()
  await sleep(3500)
  const resumed = !PP.isPrefetchPaused()
  check('暂停信号：活动后立即暂停，2s 后仍暂停，5s 后恢复', pausedNow && stillPaused && resumed, `now=${pausedNow} at2s=${stillPaused} resumed=${resumed}`)
}

// 起跑门：无可见图时应快速通过（不被某张 hanging 图永久堵死）
{
  const t0 = Date.now()
  await PP.waitForPrefetchStartGate()
  const ms = Date.now() - t0
  check('起跑门：无可见图时约 3s 静默后放行（不永久堵死）', ms >= 2500 && ms < 8000, `${ms}ms`)
}

// pollCacheFor：已有命中立即返回；缺失时多次退避查询后返回 false
{
  const fakeCache = new Set()
  window.caches = {
    open: async () => ({
      match: async (url) => (fakeCache.has(String(url)) ? { ok: true } : undefined),
    }),
  }
  const hitUrl = 'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/other/official-artwork/25.png'
  fakeCache.add(hitUrl)
  const t0 = Date.now()
  const hit = await PP.pollCacheFor(hitUrl)
  const hitMs = Date.now() - t0
  const missUrl = 'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/other/official-artwork/999.png'
  const t1 = Date.now()
  const miss = await PP.pollCacheFor(missUrl)
  const missMs = Date.now() - t1
  check('pollCacheFor：已缓存立即命中（不空等）', hit === true && hitMs < 500, `hit=${hit} ${hitMs}ms`)
  check('pollCacheFor：缺失时退避轮询约 5s 后才判 miss（非 300ms 一次）', miss === false && missMs >= 4000 && missMs < 8000, `miss=${miss} ${missMs}ms`)
  // 轮询中途进缓存也能命中：300ms 后补一个条目，应在第 2~3 次轮询命中
  const lateUrl = 'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/other/official-artwork/26.png'
  setTimeout(() => fakeCache.add(lateUrl), 500)
  const t2 = Date.now()
  const late = await PP.pollCacheFor(lateUrl)
  const lateMs = Date.now() - t2
  check('pollCacheFor：轮询中途进缓存也能命中', late === true && lateMs >= 300 && lateMs < 4000, `late=${late} ${lateMs}ms`)
}

console.log(`\n${passed} passed, ${failed} failed`)
mkdirSync(OUT_DIR, { recursive: true })
writeFileSync(
  `${OUT_DIR}/results.json`,
  JSON.stringify({ passed, failed, checks }, null, 2),
)
process.exit(failed ? 1 : 0)
