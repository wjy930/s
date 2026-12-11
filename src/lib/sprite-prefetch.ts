/**
 * 队伍/使用率立绘后台预取（v1.3.3）。
 *
 * 用户要求：所有要显示图片的地方都要提前缓存。图鉴原画已有全量预取
 * （dex-prefetch.ts），队伍立绘（sprites.json + 回落地址）与使用率
 * 立绘（usage-sprites.json）之前没有任何主动预取——第一次离线打开
 * 队伍/使用率页基本无图。这里补上同一套后台引擎：
 *
 * - 只在队伍/使用率页挂载后、首屏渲染完才启动（延迟 2s），并发 4、
 *   每次挂载预算 120s、页面隐藏时暂停、可续跑（localStorage 记进度）；
 * - 只在线且非省流量时跑；等 SW 接管再开始（否则 fetch 直连网络、
 *   拿 200 却没进缓存，进度会谎报）；
 * - 图鉴原画 1–1025 号已由图鉴预取覆盖，这里跳过，不重复拉；
 *   只拉 Pikalytics 3D 立绘、形态原画（id > 1025）、像素图；
 * - Pikalytics 用 no-cors 拉（v1.3.6：加 referrerPolicy: 'no-referrer'，
 *   否则带 Referer 拿到的全是 403；SW 只缓存经 no-referrer cors 重验
 *   为 200 的响应，opaque 绝不缓存——旧代码把 403 opaque 当好图缓存，
 *   是投毒根因），jsDelivr 用 cors；验到进了 pca-img-v1 才标记完成。
 * - v1.3.6：全站预取共享信号量（最多 2 个在途），起跑前等首屏可见图
 *   沉降 + 静默 3s；响应体要消费掉、验缓存用退避轮询、验不到重新排队
 *   （不丢弃，见 dex-prefetch.ts 根因 3 的同一套修复）。
 *
 * 不打包进 APK：图只进 SW 运行时缓存，包大小不受影响（见 150MB 约束）。
 */
import { waitForSWReady } from './dex-prefetch'
import {
  acquirePrefetchSlot,
  consumeResponseBody,
  isPrefetchPaused,
  pollCacheFor,
  PREFETCH_MAX_INFLIGHT_IDLE,
  registerPrefetchAbort,
  setPrefetchMaxInflight,
  unregisterPrefetchAbort,
  waitForPrefetchStartGate,
} from './prefetch-pause'
import spritesUrl from '../data/seed/sprites.json?url'
import spriteFallbacksUrl from '../data/seed/sprite-fallbacks.json?url'

interface SpriteFallback {
  artwork?: string
  pixel?: string
}

async function loadJsonMap(url: string): Promise<Record<string, string>> {
  try {
    const res = await fetch(url)
    if (!res.ok) return {}
    const data: unknown = await res.json()
    return data && typeof data === 'object' ? (data as Record<string, string>) : {}
  } catch {
    return {}
  }
}

async function loadFallbackMap(): Promise<Record<string, SpriteFallback>> {
  try {
    const res = await fetch(spriteFallbacksUrl)
    if (!res.ok) return {}
    const data: unknown = await res.json()
    return data && typeof data === 'object' ? (data as Record<string, SpriteFallback>) : {}
  } catch {
    return {}
  }
}

/**
 * 每轮取出的批大小（v1.3.7：从 4 改到 IDLE 上限 6，见 dex-prefetch.ts）。
 * 真正限制在途数的是共享信号量（门内 2、门外 6）。
 */
const CONCURRENCY = PREFETCH_MAX_INFLIGHT_IDLE
/** 每次挂载最多跑这么久后让出（避免一次占带宽太久），下次进页续跑。 */
const RUN_BUDGET_MS = 120_000

function canPrefetch(): boolean {
  if (!navigator.onLine) return false
  const conn = (
    navigator as unknown as {
      connection?: { saveData?: boolean }
    }
  ).connection
  if (conn?.saveData) return false
  return true
}

/** 图鉴预取已覆盖的原画（1–1025 号，同一 jsDelivr 地址）：跳过不重复拉。 */
function isDexCoveredArtwork(url: string): boolean {
  const m = /\/official-artwork\/(\d+)\.png$/.exec(url)
  return !!m && Number(m[1]) <= 1025
}

function isPikalytics(url: string): boolean {
  return url.includes('cdn.pikalytics.com')
}

interface PrefetchJob {
  key: string
  urls: string[]
  doneSet: Set<string>
  queue: string[]
  running: boolean
  /** 每 URL 每轮验证失败重排次数（上限 3 次，超过本轮放弃）。 */
  attempts: Map<string, number>
}

function loadDone(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return new Set()
    const arr = JSON.parse(raw) as unknown
    return Array.isArray(arr) ? new Set(arr.filter((u): u is string => typeof u === 'string')) : new Set()
  } catch {
    return new Set()
  }
}

function saveDone(key: string, done: Set<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify([...done].sort()))
  } catch {
    /* 写不进时忽略，下次重跑 */
  }
}

async function isCached(url: string): Promise<boolean> {
  // 退避轮询：SW 的 cache.put 要等 body 流完，固定 300ms 验一次在弱网下
  // 系统性 miss（根因 3，见 dex-prefetch.ts）。
  return pollCacheFor(url)
}

/* v1.3.7：后台验证队列（与 dex-prefetch.ts 的 verifyArtworkLater 同理）：
 * 批内只快查一次，命中即标记；未命中交给后台验证器慢慢轮询，不堵批。 */
const pendingVerifies = new Set<string>()
let activeVerifies = 0
const MAX_CONCURRENT_VERIFY = 8

async function verifySpriteLater(job: PrefetchJob, url: string): Promise<void> {
  if (pendingVerifies.has(url) || job.doneSet.has(url)) return
  pendingVerifies.add(url)
  while (activeVerifies >= MAX_CONCURRENT_VERIFY) {
    await new Promise((r) => window.setTimeout(r, 100))
  }
  activeVerifies++
  try {
    if (await isCached(url)) {
      job.attempts.delete(url)
      job.doneSet.add(url)
      return
    }
    requeue(job, url)
  } finally {
    activeVerifies--
    pendingVerifies.delete(url)
  }
}

const jobs = new Map<string, PrefetchJob>()

async function pump(job: PrefetchJob): Promise<void> {
  const startedAt = Date.now()
  // 暂停的时间不计入运行预算：用户一直打字时预算不被悄悄吃掉。
  let pausedMs = 0
  let saveTimer: number | null = null
  const saveSoon = () => {
    if (saveTimer !== null) return
    saveTimer = window.setTimeout(() => {
      saveTimer = null
      saveDone(job.key, job.doneSet)
    }, 2000)
  }
  while (job.queue.length > 0) {
    if (document.hidden || !canPrefetch()) {
      await new Promise((r) => window.setTimeout(r, 2000))
      continue
    }
    // v1.3.4：用户正在打字/滚动时暂停，停下 5s 后续跑（v1.3.6：1.5s 太短）。
    if (isPrefetchPaused()) {
      const p0 = Date.now()
      await new Promise((r) => window.setTimeout(r, 500))
      pausedMs += Date.now() - p0
      continue
    }
    if (Date.now() - startedAt - pausedMs > RUN_BUDGET_MS) break
    const batch = job.queue.splice(0, CONCURRENCY)
    let batchFailed = false
    await Promise.all(
      batch.map(async (url) => {
        // 位只占到 fetch + 消费 body 为止；轮询验缓存不占网，不卡信号量。
        // v1.3.7：每次 fetch 带自己的 AbortController 并注册，用户一动
        // 立刻 abort 在途预取；被 abort 的不计失败、直接重排队。
        const ctrl = new AbortController()
        registerPrefetchAbort(ctrl)
        let fetchOk = false
        let fetchUsable = false
        const release = await acquirePrefetchSlot()
        try {
          const res = await fetch(url, {
            mode: isPikalytics(url) ? 'no-cors' : 'cors',
            credentials: 'omit',
            // 根因 1：预取不带 Referer，否则 Pikalytics 全是 403。
            // index.html 的 referrer meta 是第二道防线，这里显式指定最稳妥。
            referrerPolicy: 'no-referrer',
            signal: ctrl.signal,
          })
          // no-cors 下 res.ok 恒为 false、type 为 opaque：这是正常的 200
          // 还是 403 从页面侧看不出来——以 SW 侧重验 + 轮询验缓存为准，
          // 这里只排除明确的非 ok cors 失败。
          if (!res.ok && res.type !== 'opaque') {
            batchFailed = true
            requeue(job, url)
            return
          }
          fetchUsable = true
          // 根因 3：把 body 消费掉（opaque 读出来是空的也无妨），再验缓存。
          await consumeResponseBody(res)
          fetchOk = true
        } catch {
          if (ctrl.signal.aborted) {
            job.queue.push(url)
            return
          }
          batchFailed = true
          requeue(job, url)
          return
        } finally {
          release()
          unregisterPrefetchAbort(ctrl)
        }
        if (!fetchOk || !fetchUsable) return
        // v1.3.7：批内只快查一次缓存（通常 SW 的 put 已落完），命中即标记；
        // 未命中不堵批，交给后台验证器慢慢轮询、命中再标记。
        if (await isUrlCachedOnce(url)) {
          job.attempts.delete(url)
          job.doneSet.add(url)
          saveSoon()
        } else {
          void verifySpriteLater(job, url)
        }
      }),
    )
    // 批间固定小延迟；本批有失败/未验到时退避 1.5s。requestIdleCallback
    // 在无头/弱网下不可靠（v1.3.6 改掉）。
    await new Promise((r) => window.setTimeout(r, batchFailed ? 1500 : 100))
  }
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer)
    saveTimer = null
  }
  saveDone(job.key, job.doneSet)
  job.running = false
}

/** 单次快查某 URL 是否已进 SW 图片缓存（不轮询，批内用）。 */
async function isUrlCachedOnce(url: string): Promise<boolean> {
  try {
    const cache = await caches.open('pca-img-v1')
    return !!(await cache.match(url))
  } catch {
    return false
  }
}

/** 验证失败/抛错时重新排队（上限 3 次），而不是悄悄丢掉。 */
function requeue(job: PrefetchJob, url: string): void {
  const n = (job.attempts.get(url) ?? 0) + 1
  job.attempts.set(url, n)
  if (n < 3) job.queue.push(url)
}

/**
 * 启动一队立绘预取（幂等：已在跑时把新地址并进队列，不丢；已跑完的
 * 地址不再拉）。
 * @param key 进度记录键（localStorage），队伍与使用率各用各的键。
 * @param urls 本次要预取的全部图片地址（去重、跳过图鉴已覆盖的原画后传入）。
 */
export function startSpritePrefetch(key: string, urls: string[]): void {
  let job = jobs.get(key)
  const doneSet = job?.doneSet ?? loadDone(key)
  const pending = [...new Set(urls)].filter(
    (u) => u && !doneSet.has(u) && !isDexCoveredArtwork(u) && !job?.queue.includes(u),
  )
  if (pending.length === 0) return
  if (!job) {
    job = { key, urls, doneSet, queue: [], running: false, attempts: new Map() }
    jobs.set(key, job)
  }
  // 已在跑时把新地址并进队列：调用方可能分两次传地址（使用率页先传
  // 原画、映射表到了再传形态 3D），直接返回会丢掉第二批；pump 的循环
  // 会接着处理新并进的队列。
  job.queue.push(...pending)
  job.urls = [...new Set([...(job.urls ?? []), ...urls])]
  job.doneSet = doneSet
  if (job.running) return
  job.running = true
  // 首屏先走：延迟 2s、等 SW 接管后再开始后台预取；起跑前再等首屏
  // 可见图沉降 + 静默 3s（v1.3.6 起跑门），不跟首屏抢网。
  // v1.3.7：门过之后把全站预取并发从 2 放宽到 6（见 dex-prefetch.ts）。
  window.setTimeout(() => {
    void waitForSWReady()
      .then(() => waitForPrefetchStartGate())
      .then(() => {
        setPrefetchMaxInflight(PREFETCH_MAX_INFLIGHT_IDLE)
        if (job) void pump(job)
      })
  }, 2000)
}

/** 队伍立绘预取：主图 + 回落原画/像素（图鉴已覆盖的 1–1025 号原画跳过）。 */
export async function prefetchTeamSprites(): Promise<void> {
  const [sprites, fallbacks] = await Promise.all([loadJsonMap(spritesUrl), loadFallbackMap()])
  const urls: string[] = []
  for (const u of Object.values(sprites)) urls.push(u)
  for (const fb of Object.values(fallbacks)) {
    if (fb.artwork) urls.push(fb.artwork)
    if (fb.pixel) urls.push(fb.pixel)
  }
  startSpritePrefetch('pca:teamSpritePrefetchDone', urls)
}

/**
 * 使用率立绘预取：调用方传入当前榜单要显示的图片地址（usage.ts 的
 * warmUsageArtwork，榜单到手后调；形态条目的 3D/形态原画放前面优先）。
 * 1–1025 号原画已被图鉴预取覆盖，引擎会跳过不重复拉；形态 3D 立绘和
 * 1025 号以后的形态原画（如 10250）不在图鉴覆盖内，会正常拉进缓存。
 * 不阻塞首屏、不打进包里。
 */
export async function prefetchUsageSprites(urls: string[]): Promise<void> {
  startSpritePrefetch('pca:usageSpritePrefetchDone', urls)
}
