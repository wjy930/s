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
  pollCacheFor,
  waitForPrefetchStartGate,
} from './prefetch-pause'

const DONE_KEY = 'pca:dexArtworkDone'
const CONCURRENCY = 4
/** 全部完成前，每次进图鉴页最多补跑这么久后让出（避免一直占带宽）。 */
const RUN_BUDGET_MS = 120_000

let doneSet = new Set<number>()
let total = 1025
let running = false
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

/** 查某只原画是否已在 SW 图片缓存里（直接验缓存，不靠推测）。 */
async function isArtworkCached(id: number): Promise<boolean> {
  return pollCacheFor(dexArtworkUrl(id))
}

/** 每条目每轮最多验证失败重排几次（超过则本轮放弃，下次进页再试）。 */
const MAX_VERIFY_ATTEMPTS = 3
const verifyAttempts = new Map<number, number>()

async function pump(): Promise<void> {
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
        // 位只占到 fetch + 消费 body 为止：随后的轮询验缓存不占网，
        // 不应卡着信号量。
        let fetchOk = false
        const release = await acquirePrefetchSlot()
        try {
          const res = await fetch(dexArtworkUrl(id), {
            mode: 'cors',
            credentials: 'omit',
            // Pikalytics 同理：预取不带 Referer（见 sprite-prefetch）。
            referrerPolicy: 'no-referrer',
          })
          if (!res.ok) {
            batchFailed = true
            return
          }
          // 根因 3 修复之一：把 body 消费掉。fetch 在响应头到时就 resolve，
          // 100KB 原画 body 在弱网下还要再流几秒；不读 body，SW 的
          // cache.put 要独自流完 body，固定 300ms 的验证必然系统性 miss。
          await consumeResponseBody(res)
          fetchOk = true
        } catch {
          batchFailed = true
          const n = (verifyAttempts.get(id) ?? 0) + 1
          verifyAttempts.set(id, n)
          if (n < MAX_VERIFY_ATTEMPTS) queue.push(id)
          return
        } finally {
          release()
        }
        if (!fetchOk) return
        // 根因 3 修复之二：退避轮询验缓存（总跨度约 5.5s），不是固定
        // 300ms 验一次。验不到也不丢：重新排队（上限 3 次），下次再试。
        if (!(await isArtworkCached(id))) {
          batchFailed = true
          const n = (verifyAttempts.get(id) ?? 0) + 1
          verifyAttempts.set(id, n)
          if (n < MAX_VERIFY_ATTEMPTS) queue.push(id)
          return
        }
        verifyAttempts.delete(id)
        doneSet.add(id)
        saveDone()
        onProgressCb?.(doneSet.size, total)
        window.dispatchEvent(
          new CustomEvent('dex-artwork-cached', { detail: { id } }),
        )
        // 失败或未进缓存时不标记，下次续跑
      }),
    )
    // 批间让出：固定小延迟；本批有失败/未验到时退避 1.5s 再继续，
    // 别在弱网下拿满并发去撞墙。requestIdleCallback 在无头/弱网下
    // 不可靠（v1.3.6 改掉）。
    await new Promise((r) => window.setTimeout(r, batchFailed ? 1500 : 400))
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
