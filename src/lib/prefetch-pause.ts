/**
 * 后台图片预取暂停信号（v1.3.4）+ 全站预取节流（v1.3.6 性能修复）。
 *
 * 根因：图鉴原画全量预取（dex-prefetch.ts）与队伍/使用率立绘预取
 * （sprite-prefetch.ts）一直在后台拉图——用户打字、翻页时也在跑，
 * 跟输入抢带宽与主线程，图鉴搜索框打“冰”时联想都出来了操作还卡。
 *
 * 做法：用户一打字、滚动、点按，就把所有预取暂停；停下 5s 后再续跑
 * （v1.3.6：1.5s 太短，滚停后立刻反扑、继续跟可见图抢网）。
 *
 * v1.3.6 新增——三泵抢网的让路机制（诊断根因 2/5）：
 * - 全站共享信号量：所有预取泵加起来同时最多 2 个在途 fetch
 *   （原来各跑各的并发 4，三泵 + 可见图 + 网格重试共享每域名 6 连接，
 *   jsDelivr 排队 p95 5–8 秒）。可见图（img 标签）不走信号量，天然优先。
 * - 起跑门：预取先等首屏可见图全部 complete（或 10s 超时），再静默 3s
 *   才启动——首屏图先走，预取不跟首屏抢。
 * - 验缓存轮询 + 消费响应体（诊断根因 3 的配套工具，见 pollCacheFor）：
 *   fetch 只在响应头到时 resolve，100KB 原画 body 在弱网下还要再流
 *   几秒；SW 的 cache.put 要等 body 流完。旧代码固定等 300ms 就验一次，
 *   验不到就把该 id 从队列里丢掉——泵空转、计数与缓存双双冻结。
 *   这里提供“消费 body + 多次退避轮询”的标准流程，两泵共用。
 */

const RESUME_DELAY_MS = 5000

let paused = false
let resumeTimer: number | null = null

/** 预取泵每轮循环前查：true = 现在别拉图，等一会再看。 */
export function isPrefetchPaused(): boolean {
  return paused
}

/** 用户有动作（打字/滚动/点按）时调用：暂停预取，停下 5s 后自动恢复。 */
export function noteUserActivity(): void {
  paused = true
  if (resumeTimer !== null) window.clearTimeout(resumeTimer)
  resumeTimer = window.setTimeout(() => {
    resumeTimer = null
    paused = false
  }, RESUME_DELAY_MS)
}

let installed = false

/** 在 App 启动时调一次：全局监听输入与滚动，驱动暂停信号。 */
export function installPrefetchPauseListeners(): void {
  if (installed) return
  installed = true
  // input：每敲一个字都暂停（联想搜索时预取不抢带宽）；
  // scroll / wheel / touchmove：翻页时暂停；
  // pointerdown：点按时暂停（切页、点开详情那一下）。
  window.addEventListener('input', noteUserActivity, { capture: true, passive: true })
  window.addEventListener('scroll', noteUserActivity, { capture: true, passive: true })
  window.addEventListener('wheel', noteUserActivity, { capture: true, passive: true })
  window.addEventListener('touchmove', noteUserActivity, { capture: true, passive: true })
  window.addEventListener('pointerdown', noteUserActivity, { capture: true, passive: true })
}

/* ------------------------------------------------------------------ */
/* v1.3.6：全站预取共享信号量（最多 2 个在途预取 fetch）              */
/* ------------------------------------------------------------------ */

/** 全站预取并发上限：dex 泵 + 立绘泵共享，任一时刻最多 2 个在途。 */
export const PREFETCH_MAX_INFLIGHT = 2

let inflight = 0
const slotWaiters: Array<() => void> = []

/**
 * 取一个预取位（FIFO 排队）。调用方拿到 release 后必须在 finally 里调用，
 * 否则信号量永久漏掉一位。可见图不走这里，天然优先于预取。
 */
export function acquirePrefetchSlot(): Promise<() => void> {
  if (inflight < PREFETCH_MAX_INFLIGHT) {
    inflight++
    let released = false
    return Promise.resolve(() => {
      if (released) return
      released = true
      inflight--
      const next = slotWaiters.shift()
      if (next) {
        inflight++
        next()
      }
    })
  }
  return new Promise<() => void>((resolve) => {
    slotWaiters.push(() => {
      let released = false
      resolve(() => {
        if (released) return
        released = true
        inflight--
        const next = slotWaiters.shift()
        if (next) {
          inflight++
          next()
        }
      })
    })
  })
}

/* ------------------------------------------------------------------ */
/* v1.3.6：起跑门——首屏可见图先沉降，预取再启动                      */
/* ------------------------------------------------------------------ */

const GATE_TIMEOUT_MS = 10_000
const GATE_QUIET_MS = 3000

function visibleImagesSettled(): boolean {
  const imgs = [...document.images]
  for (const im of imgs) {
    const src = im.currentSrc || im.getAttribute('src') || ''
    if (!src) continue
    const r = im.getBoundingClientRect()
    if (r.width === 0 || r.bottom <= 0 || r.top >= window.innerHeight) continue
    if (!im.complete) return false
  }
  return true
}

/**
 * 等首屏可见图全部 complete（最多 10s，超时也放行，避免某张 hanging 图
 * 把预取永久堵死），再静默 3s 后返回。预取泵起跑前调一次。
 */
export async function waitForPrefetchStartGate(): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < GATE_TIMEOUT_MS) {
    if (visibleImagesSettled()) break
    await new Promise((r) => window.setTimeout(r, 400))
  }
  await new Promise((r) => window.setTimeout(r, GATE_QUIET_MS))
}

/* ------------------------------------------------------------------ */
/* v1.3.6：消费响应体 + 轮询验缓存（根因 3 修复，两泵共用）            */
/* ------------------------------------------------------------------ */

/**
 * 把响应体消费掉（不关心内容）。预取 fetch 不读 body 时，SW 那边
 * cache.put 的克隆体要独自把 body 流完；读掉本端能释放分流背压、
 * 让 SW 的 put 尽快完成。opaque 响应读出来是空的也无妨。
 */
export async function consumeResponseBody(res: Response): Promise<void> {
  try {
    await res.arrayBuffer()
  } catch {
    /* 读不到也继续走轮询验证 */
  }
}

/** 查某 URL 是否已进 SW 图片缓存（直接验缓存，不靠推测）。 */
export async function isUrlCached(url: string): Promise<boolean> {
  try {
    const cache = await caches.open('pca-img-v1')
    return !!(await cache.match(url))
  } catch {
    return false
  }
}

const VERIFY_DELAYS_MS = [0, 400, 900, 1600, 2600]

/**
 * 轮询验缓存：SW 的 cache.put 是异步的、且要等 body 流完，固定 300ms
 * 验一次必然在弱网下系统性 miss。按退避多次验（总跨度约 5.5s），
 * 任一次命中即返回 true；全部 miss 返回 false（调用方把该条目重新
 * 排队，而不是丢掉——旧代码验一次失败就丢，是泵空转的直接原因）。
 */
export async function pollCacheFor(url: string): Promise<boolean> {
  for (let i = 0; i < VERIFY_DELAYS_MS.length; i++) {
    if (i > 0) await new Promise((r) => window.setTimeout(r, VERIFY_DELAYS_MS[i]))
    if (await isUrlCached(url)) return true
  }
  return false
}
