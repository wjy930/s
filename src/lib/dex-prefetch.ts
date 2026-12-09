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
import { isPrefetchPaused } from './prefetch-pause'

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
  try {
    const cache = await caches.open('pca-img-v1')
    return !!(await cache.match(dexArtworkUrl(id)))
  } catch {
    return false
  }
}

async function pump(): Promise<void> {
  const startedAt = Date.now()
  // 暂停的时间不计入运行预算：用户一直打字时预算不被悄悄吃掉。
  let pausedMs = 0
  while (queue.length > 0) {
    if (document.hidden || !canPrefetch()) {
      await new Promise((r) => window.setTimeout(r, 2000))
      continue
    }
    // v1.3.4：用户正在打字/滚动时暂停，停下 1.5s 后续跑。
    if (isPrefetchPaused()) {
      const p0 = Date.now()
      await new Promise((r) => window.setTimeout(r, 500))
      pausedMs += Date.now() - p0
      continue
    }
    // 本次运行预算用完就停，下次进图鉴页续跑（避免一次占带宽太久）。
    if (Date.now() - startedAt - pausedMs > RUN_BUDGET_MS) break
    const batch = queue.splice(0, CONCURRENCY)
    await Promise.all(
      batch.map(async (id) => {
        try {
          const res = await fetch(dexArtworkUrl(id), {
            mode: 'cors',
            credentials: 'omit',
          })
          if (!res.ok) return
          // 只有真正进了 SW 缓存才算“已缓存”：fetch 可能直连网络（SW 未接管时）
          // 拿到 200 却没进缓存，标记了就是谎报进度。SW 的 cache.put 是异步
          // 的，等 300ms 再验，验到才标记；验不到不标记，下次续跑。
          await new Promise((r) => window.setTimeout(r, 300))
          if (!(await isArtworkCached(id))) return
          doneSet.add(id)
          saveDone()
          onProgressCb?.(doneSet.size, total)
          window.dispatchEvent(
            new CustomEvent('dex-artwork-cached', { detail: { id } }),
          )
          // 失败或未进缓存时不标记，下次续跑
        } catch {
          /* 失败不标记 */
        }
      }),
    )
    // 批间让出主线程：空闲时继续，否则等一会
    await new Promise<void>((resolve) => {
      if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(() => resolve(), { timeout: 1500 })
      } else {
        window.setTimeout(resolve, 300)
      }
    })
  }
  saveDoneNow()
  onProgressCb?.(doneSet.size, total)
  running = false
}

/**
 * 启动全量预取（幂等：已在跑时只把优先世代提到队首并刷新进度）。
 * 首次启动等 2s 让首屏图先走，再开始后台预取。
 */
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
      .then(() => {
        onProgressCb?.(doneSet.size, total)
        return pump()
      })
      .catch(() => {
        running = false
      })
  }, 2000)
}
