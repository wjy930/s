/**
 * v1.3.7 F3 图片秒开新场景（jsdom + Node vm，可进 jsdom 的修复点）：
 * 1. SW 图片缓存 handler：命中立即返回、不发网络；未命中走网络、200 才
 *    缓存；403 不缓存（v1.3.6 投毒防护回归锁）；修整 trim 最多 5 秒一次
 *    （泵满速时每秒 6 次 keys() 全量扫描纯属浪费）。
 * 2. prefetch-pause：默认信号量仍是 2（首屏图沉降前不跟首屏抢网）；
 *    起跑门过后可放宽到 6（setPrefetchMaxInflight），第 7 个 acquire 阻塞；
 *    noteUserActivity 会 abort 掉已注册的在途预取 fetch（用户一动立刻让路）。
 * 3. 两泵结构（源码断言）：批宽 = IDLE 上限、fetch 带 signal、被 abort 的
 *    重排队不计失败、验证从批内同步改成批外后台（verifyLater）、门过后
 *    调 setPrefetchMaxInflight(IDLE)。
 * 4. 首屏外图片懒挂 src（dex-images.ts observeLazySrcImages，jsdom 实测）：
 *    data-lazy-src 的图起初无 src、滚近（IntersectionObserver 触发）才挂
 *    src；已挂 src 的图不动；reset 断开观察器。
 * 5. 渲染层（源码断言）：图鉴网格前 18 张挂 src+eager、其余 data-lazy-src；
 *    使用率前 8 行挂 src+eager、其余 data-lazy-src；两处都调
 *    observeLazySrcImages；搜索联想下拉仍用自己的 data-src 空闲填充，
 *    不被懒挂观察器抢走（属性名已区分）。
 *
 * 用法：node verify/scenario-v137-instantimg.mjs
 * 结果：控制台 PASS/FAIL + verify/out-v137-img/results.json
 */
import * as esbuild from '/home/hatch/workspace/pokemon-champions-app/node_modules/esbuild/lib/main.js'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import vm from 'node:vm'
import { JSDOM } from '/home/hatch/workspace/pokemon-champions-app/node_modules/jsdom/lib/api.js'

const ROOT = '/home/hatch/workspace/pokemon-champions-app'
const OUT_DIR = `${ROOT}/verify/out-v137-img`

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

/* ================= 1. SW vm 实测 ================= */
const swSrc = readFileSync(`${ROOT}/public/sw.js`, 'utf8')

function makeFakeCaches() {
  const stores = new Map()
  const keysCalls = { n: 0 }
  const store = (name) => {
    if (!stores.has(name)) stores.set(name, new Map())
    return stores.get(name)
  }
  const api = {
    _stores: stores,
    _keysCalls: keysCalls,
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
        keys: async () => {
          keysCalls.n++
          return [...m.keys()].map((url) => ({ url }))
        },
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
      location: { origin: 'http://127.0.0.1:18131' },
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

const JD = (id) =>
  `https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/other/official-artwork/${id}.png`
const PIKA = 'https://cdn.pikalytics.com/images/championssprites/rillaboom.png'

/* 1a. 缓存命中立即返回，不发网络 */
{
  let fetches = 0
  const { handlers, fakeCaches } = await loadSw({
    fetchStub: async () => {
      fetches++
      return fakeRes({ ok: true, status: 200, type: 'cors' })
    },
  })
  const cache = await fakeCaches.open('pca-img-v1')
  await cache.put(JD(25), fakeRes({ ok: true, status: 200, type: 'cors' }))
  const res = await swFetch(handlers, JD(25), 'cors')
  check('SW：图片缓存命中立即返回，不发网络请求', fetches === 0 && res.ok === true, `fetches=${fetches} resOk=${res.ok}`)
}

/* 1b. 缓存未命中走网络，200 写缓存，下次命中 */
{
  let fetches = 0
  const { handlers, fakeCaches } = await loadSw({
    fetchStub: async () => {
      fetches++
      return fakeRes({ ok: true, status: 200, type: 'cors' })
    },
  })
  const res1 = await swFetch(handlers, JD(150), 'cors')
  const stored = await (await fakeCaches.open('pca-img-v1')).match(JD(150))
  const before = fetches
  const res2 = await swFetch(handlers, JD(150), 'cors')
  check(
    'SW：未命中时走网络、200 写缓存，第二次直接命中',
    res1.ok === true && !!stored && fetches === before && res2.ok === true,
    `fetches=${fetches} stored=${!!stored}`,
  )
}

/* 1c. 403 不缓存（v1.3.6 投毒防护回归锁） */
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
  const storeMap = (await fakeCaches.open('pca-img-v1')) && fakeCaches._stores.get('pca-img-v1')
  const origSet = storeMap.set.bind(storeMap)
  storeMap.set = (k, v) => {
    puts++
    return origSet(k, v)
  }
  const res = await swFetch(handlers, PIKA)
  const stored = await (await fakeCaches.open('pca-img-v1')).match(PIKA)
  check(
    'SW：Pikalytics 重验 403 时不缓存 opaque（投毒根因已修）',
    puts === 0 && !stored && res.type === 'opaque',
    `puts=${puts} stored=${!!stored} resType=${res.type}`,
  )
}

/* 1d. trim 节流：连续两次 put 只做一次 keys() 全量扫描 */
{
  const { handlers, fakeCaches } = await loadSw({
    fetchStub: async () => fakeRes({ ok: true, status: 200, type: 'cors' }),
  })
  await swFetch(handlers, JD(1), 'cors')
  await swFetch(handlers, JD(2), 'cors')
  // trim 的 keys() 是异步链，让 microtask 跑完
  await sleep(50)
  check(
    'SW：trimImgCache 最多 5 秒一次（连续两次 put 只扫描一次 keys）',
    fakeCaches._keysCalls.n <= 1,
    `keysCalls=${fakeCaches._keysCalls.n}`,
  )
}

/* 1e. 源码锁：图片缓存名不跟版本走（pca-img-v1 固定）；CACHE_VERSION 随发版升到 v1.3.9 */
check(
  'SW：图片缓存仍是 pca-img-v1（不跟版本走），CACHE_VERSION 已随发版升到 v1.3.9',
  /const IMG_CACHE_NAME = 'pca-img-v1'/.test(swSrc) &&
    /const CACHE_VERSION = 'v1\.3\.9'/.test(swSrc),
)
check(
  'SW：Pikalytics 仍走 no-referrer cors 重验（绝不改成 CORS 重拉之外的透传）',
  /referrerPolicy: 'no-referrer'/.test(swSrc) && /cdn\.pikalytics\.com/.test(swSrc),
)

/* ================= 2. prefetch-pause 运行时实测（jsdom） ================= */
await esbuild.build({
  entryPoints: [`${ROOT}/src/lib/prefetch-pause.ts`],
  bundle: true,
  format: 'iife',
  globalName: 'PrefetchPause',
  outfile: '/tmp/jsdom-verify/prefetch-pause-v137.iife.js',
  logLevel: 'silent',
})
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://127.0.0.1:18131/',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
})
const { window } = dom
window.eval(readFileSync('/tmp/jsdom-verify/prefetch-pause-v137.iife.js', 'utf8') + '\nwindow.PrefetchPause = PrefetchPause;')
const PP = window.PrefetchPause
check('信号量默认上限仍为 2（门内不跟首屏抢网）', PP.PREFETCH_MAX_INFLIGHT === 2, `max=${PP.PREFETCH_MAX_INFLIGHT}`)
check('空闲上限为 6（门外满速跑）', PP.PREFETCH_MAX_INFLIGHT_IDLE === 6, `idle=${PP.PREFETCH_MAX_INFLIGHT_IDLE}`)

// 默认 2：2 个在途时第 3 个 acquire 阻塞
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
  check('信号量默认 2：2 个在途时第 3 个 acquire 阻塞，释放后才拿到', blocked && thirdResolved, `blocked=${blocked}`)
}

// 放宽到 6：6 个在途都拿到，第 7 个阻塞；调回 2 后新 acquire 按 2 限流
{
  PP.setPrefetchMaxInflight(6)
  check('setPrefetchMaxInflight(6) 后当前上限为 6', PP.getPrefetchMaxInflight() === 6, `max=${PP.getPrefetchMaxInflight()}`)
  const rs = []
  for (let i = 0; i < 6; i++) rs.push(await PP.acquirePrefetchSlot())
  let seventhResolved = false
  const p7 = PP.acquirePrefetchSlot().then((r) => {
    seventhResolved = true
    return r
  })
  await sleep(150)
  const blocked7 = !seventhResolved
  rs[0]()
  const r7 = await p7
  rs.slice(1).forEach((r) => r())
  r7()
  check('信号量放宽到 6：6 个在途都拿到，第 7 个阻塞', blocked7 && seventhResolved, `blocked7=${blocked7}`)
  PP.setPrefetchMaxInflight(2)
  check('调回 2 后当前上限为 2', PP.getPrefetchMaxInflight() === 2, `max=${PP.getPrefetchMaxInflight()}`)
}

// 用户活动 abort 在途预取 fetch
{
  const c1 = new window.AbortController()
  const c2 = new window.AbortController()
  PP.registerPrefetchAbort(c1)
  PP.registerPrefetchAbort(c2)
  PP.noteUserActivity()
  check(
    'noteUserActivity 会 abort 已注册的在途预取 fetch',
    c1.signal.aborted === true && c2.signal.aborted === true,
    `c1=${c1.signal.aborted} c2=${c2.signal.aborted}`,
  )
  check('noteUserActivity 后预取暂停', PP.isPrefetchPaused() === true, '')
  await sleep(5500)
  check('暂停 5s 后恢复', PP.isPrefetchPaused() === false, '')
}

// 起跑门：无可见图时约 3s 静默后放行（v1.3.6 行为不变）
{
  const t0 = Date.now()
  await PP.waitForPrefetchStartGate()
  const ms = Date.now() - t0
  check('起跑门：无可见图时约 3s 静默后放行（不永久堵死）', ms >= 2500 && ms < 8000, `${ms}ms`)
}

/* ================= 3. 两泵结构（源码断言） ================= */
const dexPrefetchSrc = readFileSync(`${ROOT}/src/lib/dex-prefetch.ts`, 'utf8')
const spritePrefetchSrc = readFileSync(`${ROOT}/src/lib/sprite-prefetch.ts`, 'utf8')
check(
  'dex 泵：批宽 = IDLE 上限（不再是 4）',
  /const CONCURRENCY = PREFETCH_MAX_INFLIGHT_IDLE/.test(dexPrefetchSrc),
)
check(
  '立绘泵：批宽 = IDLE 上限（不再是 4）',
  /const CONCURRENCY = PREFETCH_MAX_INFLIGHT_IDLE/.test(spritePrefetchSrc),
)
check(
  'dex 泵：fetch 带 AbortSignal（用户活动可中断）',
  /signal: ctrl\.signal/.test(dexPrefetchSrc) && /registerPrefetchAbort\(ctrl\)/.test(dexPrefetchSrc),
)
check(
  '立绘泵：fetch 带 AbortSignal（用户活动可中断）',
  /signal: ctrl\.signal/.test(spritePrefetchSrc) && /registerPrefetchAbort\(ctrl\)/.test(spritePrefetchSrc),
)
check(
  'dex 泵：被 abort 的重排队、不计失败次数',
  /if \(ctrl\.signal\.aborted\)/.test(dexPrefetchSrc) && /queue\.push\(id\)/.test(dexPrefetchSrc),
)
check(
  '立绘泵：被 abort 的重排队、不计失败次数',
  /if \(ctrl\.signal\.aborted\)/.test(spritePrefetchSrc) && /job\.queue\.push\(url\)/.test(spritePrefetchSrc),
)
check(
  'dex 泵：验证从批内同步改成批外后台（verifyArtworkLater，不堵批）',
  /verifyArtworkLater/.test(dexPrefetchSrc) && /void verifyArtworkLater\(id\)/.test(dexPrefetchSrc),
)
check(
  '立绘泵：验证从批内同步改成批外后台（verifySpriteLater，不堵批）',
  /verifySpriteLater/.test(spritePrefetchSrc) && /void verifySpriteLater\(job, url\)/.test(spritePrefetchSrc),
)
check(
  'dex 泵：批内只做单次快查（isArtworkCached 改成一次 cache.match，不轮询）',
  /async function isArtworkCached\(id: number\): Promise<boolean> \{\s*return isUrlCached\(dexArtworkUrl\(id\)\)\s*\}/.test(dexPrefetchSrc),
)
check(
  'dex 泵：轮询验缓存只留在后台验证器 verifyArtworkLater 里（不堵批）',
  /async function verifyArtworkLater[\s\S]*?await pollCacheFor\(dexArtworkUrl\(id\)\)/.test(dexPrefetchSrc),
)
check(
  '立绘泵：批内不再 await pollCacheFor（慢验证不拖整批）',
  !/if \(!\(await isCached\(url\)\)\)/.test(spritePrefetchSrc),
)
check(
  'dex 泵：起跑门过后把并发放宽到 6',
  /waitForPrefetchStartGate\(\)[\s\S]*?setPrefetchMaxInflight\(PREFETCH_MAX_INFLIGHT_IDLE\)/.test(dexPrefetchSrc),
)
check(
  '立绘泵：起跑门过后把并发放宽到 6',
  /waitForPrefetchStartGate\(\)[\s\S]*?setPrefetchMaxInflight\(PREFETCH_MAX_INFLIGHT_IDLE\)/.test(spritePrefetchSrc),
)
check(
  '两泵：仍用共享信号量 acquirePrefetchSlot（可见图不走信号量，天然优先）',
  /acquirePrefetchSlot\(\)/.test(dexPrefetchSrc) && /acquirePrefetchSlot\(\)/.test(spritePrefetchSrc),
)
check(
  '两泵：起跑门仍在（首屏可见图先沉降，门内只拿 2 个位）',
  /waitForPrefetchStartGate\(\)/.test(dexPrefetchSrc) && /waitForPrefetchStartGate\(\)/.test(spritePrefetchSrc),
)
check(
  '两泵：预取 fetch 仍带 referrerPolicy no-referrer',
  /referrerPolicy:\s*'no-referrer'/.test(dexPrefetchSrc) && /referrerPolicy:\s*'no-referrer'/.test(spritePrefetchSrc),
)
check(
  'dex 泵：verify 全量扫描循环仍在（防空操作回归，v1.3.6 锁）',
  /cache!\.match\(dexArtworkUrl\(id\)\)/.test(dexPrefetchSrc) && /doneSet\.delete\(id\)/.test(dexPrefetchSrc),
)

/* ================= 4. 懒挂 src 助手（jsdom 实测） ================= */
await esbuild.build({
  entryPoints: [`${ROOT}/src/lib/dex-images.ts`],
  bundle: true,
  format: 'iife',
  globalName: 'DexImages',
  outfile: '/tmp/jsdom-verify/dex-images-v137.iife.js',
  logLevel: 'silent',
})
const dom2 = new JSDOM('<!doctype html><html><body><div id="c"></div></body></html>', {
  url: 'http://127.0.0.1:18131/',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
})
const w2 = dom2.window
// 桩 IntersectionObserver：记录观察对象，测试手动触发相交
const observed = []
let disconnects = 0
w2.IntersectionObserver = class {
  constructor(cb, opts) {
    this.cb = cb
    this.opts = opts
  }
  observe(el) {
    observed.push({ el, obs: this })
  }
  unobserve(el) {
    const i = observed.findIndex((o) => o.el === el)
    if (i >= 0) observed.splice(i, 1)
  }
  disconnect() {
    disconnects++
    observed.length = 0
  }
}
w2.eval(readFileSync('/tmp/jsdom-verify/dex-images-v137.iife.js', 'utf8') + '\nwindow.DexImages = DexImages;')
const DI = w2.DexImages
const ART = 'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/other/official-artwork/25.png'
const ART2 = 'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/other/official-artwork/26.png'
w2.document.getElementById('c').innerHTML =
  `<img data-lazy-src="${ART}" alt="x"><img src="${ART2}" data-lazy-src="${ART2}" alt="y">`
DI.observeLazySrcImages(w2.document.getElementById('c'))
const lazyImg = w2.document.querySelector('img[data-lazy-src]')
const eagerImg = w2.document.querySelector('img[src]')
check(
  '懒挂：data-lazy-src 的图起初不挂 src（不占连接/带宽）',
  lazyImg && !lazyImg.getAttribute('src') && observed.some((o) => o.el === lazyImg),
  `src=${lazyImg?.getAttribute('src')} observed=${observed.length}`,
)
check(
  '懒挂：已挂 src 的图不被观察器动',
  eagerImg && eagerImg.getAttribute('src') === ART2,
  `src=${eagerImg?.getAttribute('src')}`,
)
// 手动触发相交：回调应把 src 挂上
{
  const entry = observed.find((o) => o.el === lazyImg)
  entry.obs.cb([{ isIntersecting: true, target: lazyImg }])
  check(
    '懒挂：滚近（相交）时把 data-lazy-src 挂成 src',
    lazyImg.getAttribute('src') === ART,
    `src=${lazyImg.getAttribute('src')}`,
  )
  check('懒挂：挂上 src 后取消观察（只触发一次）', !observed.some((o) => o.el === lazyImg), `observed=${observed.length}`)
}
// 未相交时不挂 src
{
  w2.document.getElementById('c').innerHTML = `<img data-lazy-src="${ART}" alt="z">`
  DI.observeLazySrcImages(w2.document.getElementById('c'))
  const img3 = w2.document.querySelector('img[data-lazy-src]')
  const e3 = observed.find((o) => o.el === img3)
  e3.obs.cb([{ isIntersecting: false, target: img3 }])
  check('懒挂：未相交时不挂 src', !img3.getAttribute('src'), `src=${img3.getAttribute('src')}`)
}
{
  const d0 = disconnects
  DI.resetLazySrcObserver()
  check('懒挂：reset 断开观察器', disconnects > d0, `disconnects=${disconnects}`)
}

// 无 IntersectionObserver 的环境（jsdom / 极老浏览器）：直接挂 src，不丢图
{
  const dom3 = new JSDOM('<!doctype html><html><body><div id="c"></div></body></html>', {
    url: 'http://127.0.0.1:18131/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  })
  const w3 = dom3.window
  w3.eval(readFileSync('/tmp/jsdom-verify/dex-images-v137.iife.js', 'utf8') + '\nwindow.DexImages = DexImages;')
  w3.document.getElementById('c').innerHTML = `<img data-lazy-src="${ART}" alt="x">`
  w3.DexImages.observeLazySrcImages(w3.document.getElementById('c'))
  const img = w3.document.querySelector('img')
  check(
    '懒挂：无 IntersectionObserver 时直接挂 src（退回旧行为，不丢图）',
    img?.getAttribute('src') === ART,
    `src=${img?.getAttribute('src')}`,
  )
}

/* ================= 5. 渲染层（源码断言） ================= */
const dexTs = readFileSync(`${ROOT}/src/tabs/dex.ts`, 'utf8')
const usageTs = readFileSync(`${ROOT}/src/tabs/usage.ts`, 'utf8')
check(
  '图鉴网格：前 18 张挂 src+eager+fetchpriority，其余 data-lazy-src',
  /i < 18[\s\S]*?loading="eager" fetchpriority="high"/.test(dexTs) &&
    /data-lazy-src="\$\{s\.sprite\}"/.test(dexTs),
)
check(
  '图鉴网格：renderGrid 后调 observeLazySrcImages',
  /observeLazySrcImages\(body\)/.test(dexTs),
)
check(
  '使用率：前 8 行挂 src+eager+fetchpriority，其余 data-lazy-src',
  /i < 8 \? `src="\$\{usageSprite\(e\)\}" loading="eager" fetchpriority="high"`/.test(usageTs) &&
    /data-lazy-src="\$\{usageSprite\(e\)\}"/.test(usageTs),
)
check(
  '使用率：render 后调 observeLazySrcImages',
  /observeLazySrcImages\(el\)/.test(usageTs),
)
check(
  '搜索联想下拉：仍用自己的 data-src 空闲填充，不与懒挂抢属性',
  /data-src="\$\{r\.sprite\}"/.test(dexTs) && /fillSuggestImgs/.test(dexTs) && !/observeLazySrcImages\(suggestBox\)/.test(dexTs),
)
check(
  '图鉴网格：回落链 onerror 还在（data-artwork/data-full 原样保留）',
  /data-artwork="\$\{s\.sprite\}" data-full="\$\{s\.spriteFull/.test(dexTs),
)
check(
  '使用率：回落链 onerror + data-pixel 还在',
  /__usageSpriteFallback/.test(usageTs) && /data-pixel="\$\{spriteUrl\(e\.id\)\}"/.test(usageTs),
)

console.log(`\n${passed} passed, ${failed} failed`)
mkdirSync(OUT_DIR, { recursive: true })
writeFileSync(
  `${OUT_DIR}/results.json`,
  JSON.stringify({ passed, failed, checks }, null, 2),
)
process.exit(failed ? 1 : 0)
