/**
 * 图鉴原画全量预取（v1.2.3）：后台渐进式把全部宝可梦的官方原画（475px）
 * 拉进 SW 图片缓存（pca-img-v1），缓存完后任意世代、任意宝可梦的图
 * 都从本地出，断网也能看图鉴。
 *
 * - 分批、并发 4、空闲时跑、不阻塞界面；在线且非省流量、非 2G 才做。
 * - 已缓存的不重复拉（localStorage 进度记录；每次进图鉴页续跑，
 *   直到全量完成；失败的不标记，下次继续补）。
 * - 优先当前世代，其余按 ID 顺序；页面隐藏时暂停。
 * - 每缓存完一张派发 dex-artwork-cached 事件（网格失败占位可即时恢复）。
 * - 进度回调 onProgress(done, total)，图鉴页角落显示「图鉴缓存 x/1025」。
 *
 * 量：1025 只 × ~100KB ≈ 100MB，全量进缓存；SW 图片缓存上限已提到
 * 3000 条（public/sw.js），不会把原画挤出去。
 */
import { dexArtworkUrl, getBundledSpeciesIds } from './pokeapi'
import {
  acquirePrefetchSlot,
  consumeResponseBody,
  isPrefetchPaused,
  isUrlCached,
  pollCacheFor,
  PREFETCH_MAX_INFLIGHT_IDLE,
  registerPrefetchAbort,
  setPrefetchMaxInflight,
  unregisterPrefetchAbort,
  waitForPrefetchStartGate,
} from './prefetch-pause'

const DONE_KEY = 'pca:dexArtworkDone'
/**
 * 每轮取出的批大小（v1.3.7：从 4 改到 IDLE 上限 6）。真正限制在途数的
 * 是共享信号量（门内 2、门外 6）；批只是“一次取多少个任务去争位”，
 * 取 6 个任务、信号量放 2 个时剩下 4 个在位上排队，不额外占网。
 */
const CONCURRENCY = PREFETCH_MAX_INFLIGHT_IDLE
/** 全部完成前，每次进图鉴页最多补跑这么久后让出（避免一直占带宽）。 */
const RUN_BUDGET_MS = 120_000

let doneSet = new Set<number>()
let total = 1025
let running = false
/** 泵是否进过本轮（区分“等待启动”和“进行中”，供诊断文案用）。 */
let pumpStarted = false
/** 页面直写缓存失败的累计次数（配额/异常；诊断用，见 getDexPrefetchStatus）。 */
let putFailures = 0
let queue: number[] = []
let onProgressCb: ((done: number, total: number) => void) | null = null
let saveTimer: number | null = null

function loadDone(): void {
  try {
    const raw = localStorage.getItem(DONE_KEY)
    if (!raw) return
    const arr = JSON.parse(raw) as number[]
    if (Array.isArray(arr)) {
      doneSet = new Set(arr.filter((n) => Number.isInteger(n) && n > 0))
    }
  } catch {
    /* 隐私模式等读不到时忽略 */
  }
}

function saveDone(): void {
  if (saveTimer !== null) return
  saveTimer = window.setTimeout(() => {
    saveTimer = null
    try {
      localStorage.setItem(DONE_KEY, JSON.stringify([...doneSet].sort((a, b) => a - b)))
    } catch {
      /* 写不进时忽略，下次重跑 */
    }
  }, 2000)
}

function saveDoneNow(): void {
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer)
    saveTimer = null
  }
  try {
    localStorage.setItem(DONE_KEY, JSON.stringify([...doneSet].sort((a, b) => a - b)))
  } catch {
    /* 忽略 */
  }
}

export function dexPrefetchDoneCount(): number {
  return doneSet.size
}

export function dexPrefetchTotal(): number {
  return total
}

export function dexPrefetchComplete(): boolean {
  return total > 0 && doneSet.size >= total
}

/* ------------------------------------------------------------------ */
/* v1.3.9：预取状态诊断——安卓真机上“图鉴缓存 x/1025”不动时，            */
/* 图鉴页第二行显示卡住的原因（只做诊断展示，不动计数数据本身）。        */
/* ------------------------------------------------------------------ */

export interface DexPrefetchStatus {
  done: number
  total: number
  running: boolean
  queueLength: number
  swSupported: boolean
  swControlled: boolean
  online: boolean
  saveData: boolean
  hidden: boolean
  paused: boolean
  putFailures: number
  started: boolean
}

export function getDexPrefetchStatus(): DexPrefetchStatus {
  const conn = (
    navigator as unknown as {
      connection?: { saveData?: boolean }
    }
  ).connection
  return {
    done: doneSet.size,
    total,
    running,
    queueLength: queue.length,
    swSupported: 'serviceWorker' in navigator,
    swControlled: !!navigator.serviceWorker?.controller,
    online: navigator.onLine,
    saveData: !!conn?.saveData,
    hidden: document.hidden,
    paused: isPrefetchPaused(),
    putFailures,
    started: pumpStarted,
  }
}

/**
 * 一行诊断文案（图鉴页“图鉴缓存 x/1025”下面显示）。优先级：已完成 >
 * 离线 / 省流量 / 后台 / 操作中（启动门挡住）> 进行中（注明 SW 是否接管）
 * > 写入失败 > 等待启动（注明 SW 是否接管）。SW 未接管不是错误——
 * v1.3.9 起页面直写缓存兜底，预取仍能跑；文案写出来是为让真机反馈
 * 能定位到“SW 接管”这一层，而不是只看到一个不动的数字。
 */
export function dexPrefetchStatusText(): string {
  const s = getDexPrefetchStatus()
  if (s.done >= s.total && s.total > 0) return '已完成'
  if (!s.online) return '离线，预取暂停'
  if (s.saveData) return '省流量模式已开，预取暂停'
  if (s.hidden) return '页面在后台，预取暂停'
  if (s.paused) return '操作中，预取稍后继续'
  if (s.running)
    return s.swControlled ? '预取进行中' : '预取进行中（SW 未接管，走页面直写缓存）'
  if (s.putFailures > 0 && s.done === 0) return `缓存写入失败 ${s.putFailures} 次`
  if (!s.swControlled) return '等待启动（SW 未接管，走页面直写缓存）'
  return '等待启动'
}

function canPrefetch(): boolean {
  if (!navigator.onLine) return false
  const conn = (
    navigator as unknown as {
      connection?: { saveData?: boolean }
    }
  ).connection
  // 只拦省流量模式；不拦慢网（effectiveType 在弱网/测试中继下常误判 2G，
  // 会把预取整个堵死——慢网宁可拉得慢，也不要不拉）。
  if (conn?.saveData) return false
  return true
}

/**
 * 等 SW 接管页面再开始：预取的 fetch 必须走 SW 才能进图片缓存；如果 SW
 * 还没接管就开始拉，fetch 直连网络、res.ok 却没进缓存，进度记录会
 * 谎称“已缓存”（实测教训：计数涨到 496，缓存里却没有）。
 * 等的是 navigator.serviceWorker.controller（真正接管），不只是 ready
 *（ready 只表示 SW 已激活，claim 可能还没生效）。最多等 15s，超时
 * 也继续（直连能加载图，只是本次不保证进缓存）。
 */
export async function waitForSWReady(timeoutMs = 15000): Promise<void> {
  if (!('serviceWorker' in navigator)) return
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (navigator.serviceWorker.controller) {
      await new Promise((r) => window.setTimeout(r, 300))
      return
    }
    await new Promise((r) => window.setTimeout(r, 500))
  }
}

async function buildQueue(priorityIds: number[]): Promise<void> {
  // v1.3.3：队列用包内 species.json 种子建，不现网调 PokeAPI 的物种
  // 列表；种子不可用才回落 1–1025 固定列表。
  let all: number[]
  try {
    all = await getBundledSpeciesIds()
    if (all.length === 0) throw new Error('empty species seed')
  } catch {
    all = Array.from({ length: 1025 }, (_, i) => i + 1)
  }
  total = all.length
  const pending = all.filter((id) => !doneSet.has(id))
  const prio = priorityIds.filter((id) => pending.includes(id))
  const rest = pending.filter((id) => !prio.includes(id))
  queue = [...prio, ...rest]
}

/** 把这些 ID 提到队首（切到某世代时调用，优先缓存当前世代）。 */
export function prioritizeDexArtworkPrefetch(ids: number[]): void {
  if (queue.length === 0) return
  const prio = ids.filter((id) => queue.includes(id))
  if (prio.length === 0) return
  const rest = queue.filter((id) => !prio.includes(id))
  queue = [...prio, ...rest]
}

/**
 * 查某只原画是否已在 SW 图片缓存里（直接验缓存，不靠推测）。
 * v1.3.7：单次快查（isUrlCached，一次 cache.match），不轮询——
 * 批内只做快查，轮询验缓存是后台验证器 verifyArtworkLater 的事。
 */
async function isArtworkCached(id: number): Promise<boolean> {
  return isUrlCached(dexArtworkUrl(id))
}

/** 每条目每轮最多验证失败重排几次（超过则本轮放弃，下次进页再试）。 */
const MAX_VERIFY_ATTEMPTS = 3
const verifyAttempts = new Map<number, number>()

/** 标记一只原画已进缓存：记进度、报进度、通知网格占位即时恢复。 */
function markArtworkDone(id: number): void {
  if (doneSet.has(id)) return
  verifyAttempts.delete(id)
  doneSet.add(id)
  saveDone()
  onProgressCb?.(doneSet.size, total)
  window.dispatchEvent(new CustomEvent('dex-artwork-cached', { detail: { id } }))
}

/* ------------------------------------------------------------------ */
/* v1.3.7：后台验证队列——fetch 完不堵批，等 SW 的 cache.put 慢慢落    */
/* ------------------------------------------------------------------ */

/**
 * fetch 完 + body 消费完后，SW 的 cache.put 还在异步落盘：旧泵在批内
 * 用 pollCacheFor 等它（最长 5.5s），一批里有一张慢验证就拖住整批，
 * 泵有效速率只剩 ~3 张/秒。改：批内只做一次快查，命中即标记；未命中
 * 交给这里的后台验证器慢慢轮询（不占泵的批、不占信号量），命中再标记、
 * 始终验不到才重排队（上限 3 次）。正确性不变——标记前一定验到过缓存，
 * 只是“验”从批内同步改成批外异步。
 */
const pendingVerifies = new Set<number>()
let activeVerifies = 0
/** 同时跑的后台验证器上限（cache.match 便宜，但别一次几百个并发）。 */
const MAX_CONCURRENT_VERIFY = 8

async function verifyArtworkLater(id: number): Promise<void> {
  if (pendingVerifies.has(id) || doneSet.has(id)) return
  pendingVerifies.add(id)
  while (activeVerifies >= MAX_CONCURRENT_VERIFY) {
    await new Promise((r) => window.setTimeout(r, 100))
  }
  activeVerifies++
  try {
    if (await pollCacheFor(dexArtworkUrl(id))) {
      markArtworkDone(id)
      return
    }
    const n = (verifyAttempts.get(id) ?? 0) + 1
    verifyAttempts.set(id, n)
    if (n < MAX_VERIFY_ATTEMPTS) queue.push(id)
  } finally {
    activeVerifies--
    pendingVerifies.delete(id)
  }
}

/**
 * v1.3.9：页面直写缓存——预取不再只依赖 SW 拦截写缓存。
 * 根因（安卓真机“图鉴缓存 x/1025”一直不涨）：Capacitor WebView 里 SW
 * 可能迟迟不接管页面，预取 fetch 直连网络、响应正常，但 sw.js 的
 * cache.put 永远走不到；页面侧验缓存永远 miss，每只重排 3 次后静默
 * 丢弃，计数永远不涨（网格 <img> 直连仍能出图，所以只看到计数不动）。
 * 页面自己把响应写进同一份 Cache Storage（与 SW 共享，SW 的
 * cache-first 随后也能命中），SW 接管与否都能进缓存。SW 自己的 put
 * 与这里双写同一 URL、同内容，无害。写失败只计数、不谎报已缓存，
 * 交给原有的轮询验证 + 重排队兜底。
 * 注意：必须在 consumeResponseBody 消费原响应之前 clone，否则 body
 * 已耗尽、put 无物可写。
 */
async function putArtworkInCache(id: number, res: Response): Promise<boolean> {
  try {
    const cache = await caches.open('pca-img-v1')
    await cache.put(dexArtworkUrl(id), res)
    return true
  } catch {
    putFailures++
    return false
  }
}

async function pump(): Promise<void> {
  pumpStarted = true
  const startedAt = Date.now()
  // 暂停的时间不计入运行预算：用户一直打字时预算不被悄悄吃掉。
  let pausedMs = 0
  while (queue.length > 0) {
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
    // 本次运行预算用完就停，下次进图鉴页续跑（避免一次占带宽太久）。
    if (Date.now() - startedAt - pausedMs > RUN_BUDGET_MS) break
    const batch = queue.splice(0, CONCURRENCY)
    let batchFailed = false
    await Promise.all(
      batch.map(async (id) => {
        // 位只占到 fetch + 消费 body 为止：随后的验证不占网、不卡信号量。
        // v1.3.7：每次 fetch 带自己的 AbortController 并注册——用户一动，
        // noteUserActivity 立刻 abort 在途预取（而不是等本批跑完），
        // 被 abort 的不计失败、直接重排队。
        const ctrl = new AbortController()
        registerPrefetchAbort(ctrl)
        let fetchOk = false
        const release = await acquirePrefetchSlot()
        try {
          const res = await fetch(dexArtworkUrl(id), {
            mode: 'cors',
            credentials: 'omit',
            // Pikalytics 同理：预取不带 Referer（见 sprite-prefetch）。
            referrerPolicy: 'no-referrer',
            signal: ctrl.signal,
          })
          if (!res.ok) {
            batchFailed = true
            return
          }
          // v1.3.9：先 clone 再消费 body，随后页面直写缓存（见
          // putArtworkInCache）——不依赖 SW 拦截，SW 未接管时也能进缓存。
          const copy = res.clone()
          // 根因 3 修复之一：把 body 消费掉。fetch 在响应头到时就 resolve，
          // 100KB 原画 body 在弱网下还要再流几秒；不读 body，SW 的
          // cache.put 要独自流完 body，固定 300ms 的验证必然系统性 miss。
          await consumeResponseBody(res)
          await putArtworkInCache(id, copy)
          fetchOk = true
        } catch {
          // 被用户活动 abort：不是图的错，不计失败次数，直接重排队。
          if (ctrl.signal.aborted) {
            queue.push(id)
            return
          }
          batchFailed = true
          const n = (verifyAttempts.get(id) ?? 0) + 1
          verifyAttempts.set(id, n)
          if (n < MAX_VERIFY_ATTEMPTS) queue.push(id)
          return
        } finally {
          release()
          unregisterPrefetchAbort(ctrl)
        }
        if (!fetchOk) return
        // v1.3.7：批内只快查一次缓存（通常 SW 的 put 已落完），命中即标记；
        // 未命中不堵批，交给后台验证器慢慢轮询、命中再标记（见 verifyArtworkLater）。
        if (await isArtworkCached(id)) markArtworkDone(id)
        else void verifyArtworkLater(id)
      }),
    )
    // 批间让出：固定小延迟；本批有失败/未验到时退避 1.5s 再继续，
    // 别在弱网下拿满并发去撞墙。requestIdleCallback 在无头/弱网下
    // 不可靠（v1.3.6 改掉）。
    await new Promise((r) => window.setTimeout(r, batchFailed ? 1500 : 100))
  }
  saveDoneNow()
  onProgressCb?.(doneSet.size, total)
  running = false
}

/**
 * 启动全量预取（幂等：已在跑时只把优先世代提到队首并刷新进度）。
 * 首次启动等 2s 让首屏图先走，再开始后台预取。
 */
let verifyPromise: Promise<{ verified: number; missing: number }> | null = null
export function startDexArtworkPrefetch(
  priorityIds: number[],
  onProgress?: (done: number, total: number) => void,
): void {
  loadDone()
  if (onProgress) onProgressCb = onProgress
  if (running) {
    prioritizeDexArtworkPrefetch(priorityIds)
    onProgressCb?.(doneSet.size, total)
    return
  }
  // 先实核缓存再决定要不要跑：计数可能谎报（缓存被系统清理后计数还在，
  // 1025/1025 但图全没了）。先报当前计数，核完缺失再报纠正后的数、启动补跑。
  onProgressCb?.(doneSet.size, total)
  if (!verifyPromise) {
    verifyPromise = verifyDexArtworkCache().finally(() => {
      verifyPromise = null
    })
  }
  void verifyPromise.then(() => {
    if (running) return
    if (dexPrefetchComplete()) {
      onProgressCb?.(doneSet.size, total)
      return
    }
    if (!canPrefetch()) {
      onProgressCb?.(doneSet.size, total)
      return
    }
    running = true
    window.setTimeout(() => {
      void waitForSWReady()
        .then(() => buildQueue(priorityIds))
        // v1.3.6 起跑门：首屏可见图先沉降 + 静默 3s，预取不跟首屏抢网。
        .then(() => waitForPrefetchStartGate())
        .then(() => {
          // v1.3.7：门过之后（首屏图已出、用户空闲）把全站预取并发从
          // 2 放宽到 6，泵满速跑；用户一动就 abort 在途预取 + 暂停，
          // 所以高并发不会拖住随后出现的可见图（见 prefetch-pause）。
          setPrefetchMaxInflight(PREFETCH_MAX_INFLIGHT_IDLE)
          onProgressCb?.(doneSet.size, total)
          return pump()
        })
        .catch(() => {
          running = false
        })
    }, 2000)
  })
}

/**
 * 实核图片缓存（v1.3.5，根因修）：进度计数只存在 localStorage，
 * 缓存本身可能被 iOS 清理 / SW 淘汰——计数 1025/1025 时缓存可能
 * 是空的，之后预取还因为“已完成”直接返回、永远不补。进图鉴页时
 * 对照真实缓存验一遍，缺的从计数里划掉、重新排队拉。
 * 分批验（每批 100 个），避免一次占主线程太久。
 */
export async function verifyDexArtworkCache(): Promise<{ verified: number; missing: number }> {
  loadDone()
  if (doneSet.size === 0) return { verified: 0, missing: 0 }
  let cache: Cache | null = null
  try {
    cache = await caches.open('pca-img-v1')
  } catch {
    return { verified: 0, missing: 0 }
  }
  const ids = [...doneSet].sort((a, b) => a - b)
  // v1.3.6：刻意不做抽样验证——10/1025 的稀疏缺失会被 50 张抽样以约 60%
  // 的概率漏掉（scenario-ag-dex 的 1025→1015 纠正就是这种情况），而全量
  // 扫描本身很便宜（实测 100 张 3–65ms）。补跑风暴的根因在泵（消费 body、
  // 轮询验缓存、重排队、并发上限），不在 verify，见 pump。
  let missing = 0
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100)
    const found = await Promise.all(
      batch.map(async (id) => {
        try {
          return !!(await cache!.match(dexArtworkUrl(id)))
        } catch {
          return false
        }
      }),
    )
    batch.forEach((id, k) => {
      if (!found[k]) {
        doneSet.delete(id)
        missing++
      }
    })
    // 让出主线程，避免 1025 次查缓存卡住界面。
    await new Promise((r) => window.setTimeout(r, 0))
  }
  if (missing > 0) saveDoneNow()
  return { verified: doneSet.size, missing }
}
