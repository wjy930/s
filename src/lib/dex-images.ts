/**
 * 图鉴图片回落（网格 + 详情共用同一套，v1.2.3）：
 * 官方原画 475px → 失败重试 2 次（退避 600ms / 1800ms）→ 96px 像素图
 * → 失败重试 1 次（900ms）→「暂无图片」占位。绝不留空白格。
 *
 * 间歇性失败才是常态（懒加载 + 快速滚动时请求被取消、jsDelivr 国内
 * 间歇性慢/超时），所以主修是“失败重试 + 滚回视野再触发”，回落链
 * 只是兜底。网格坚持用官方原画（用户 2026-12-05 否掉像素网格），
 * 像素图只做回落兜底，不是替换。
 *
 * 占位保留原画地址；滚动回视野时观察器会重新尝试原画（每占位最多
 * 自动重试 2 次，避免失败循环；预取缓存完某只后会派发事件即时恢复）。
 * img 内联 onerror 调 window 上的两个全局入口（本模块安装）。
 */

export const DEX_ARTWORK_RETRIES = 2
export const DEX_PIXEL_RETRIES = 1

const ARTWORK_DELAYS = [600, 1800]
const PIXEL_DELAY = 900
/** 滚动回视野时，每个占位最多自动重试的次数。 */
const OBSERVER_RETRIES = 2

function artworkUrlOf(img: HTMLImageElement): string {
  return img.dataset.artwork || img.src
}

/** 观察器：监听失败占位，滚回视野时重新尝试原画（单例，renderGrid 重渲染时重置）。 */
let gridRetryObserver: IntersectionObserver | null = null

function getGridRetryObserver(): IntersectionObserver {
  if (gridRetryObserver) return gridRetryObserver
  gridRetryObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        const ph = entry.target as HTMLElement
        gridRetryObserver?.unobserve(ph)
        retryPlaceholder(ph)
      }
    },
    { rootMargin: '200px' },
  )
  return gridRetryObserver
}

/**
 * 把一个失败占位换回 img，重新尝试原画（走同一套回落链）。
 * 预算：每占位最多自动重试 OBSERVER_RETRIES 次（data-oretries 跨重建保留）。
 */
export function retryPlaceholder(ph: HTMLElement): void {
  const oretries = Number(ph.dataset.oretries ?? '0')
  if (oretries >= OBSERVER_RETRIES) return
  const artwork = ph.dataset.artwork
  if (!artwork) return
  ph.dataset.oretries = String(oretries + 1)
  const img = document.createElement('img')
  img.src = artwork
  img.dataset.artwork = artwork
  img.dataset.full = ph.dataset.full || ''
  img.dataset.stage = '0'
  img.dataset.retries = '0'
  img.dataset.oretries = String(oretries + 1)
  img.alt = ph.dataset.alt || ''
  img.loading = 'eager'
  img.decoding = 'async'
  img.setAttribute('onerror', 'window.__dexImgFallback(this)')
  ph.replaceWith(img)
}

/** renderGrid 重渲染前调用：断开旧观察器（旧占位随 innerHTML 一起销毁，避免泄漏）。 */
export function resetDexGridRetry(): void {
  gridRetryObserver?.disconnect()
  gridRetryObserver = null
}

/** 预取缓存完某只原画后调用：把当前页里该只的失败占位换回图（即时恢复）。 */
export function retryDexGridPlaceholderForArtwork(container: HTMLElement, artworkUrl: string): void {
  container.querySelectorAll('.dex-cell-no-art').forEach((ph) => {
    const el = ph as HTMLElement
    if (el.dataset.artwork === artworkUrl) retryPlaceholder(el)
  })
}

function showGridPlaceholder(img: HTMLImageElement): void {
  if (img.dataset.stage === '2') return
  img.dataset.stage = '2'
  img.onerror = null
  const ph = document.createElement('div')
  ph.className = 'dex-no-art dex-cell-no-art'
  ph.textContent = '暂无图片'
  ph.dataset.artwork = artworkUrlOf(img)
  ph.dataset.full = img.dataset.full || ''
  ph.dataset.alt = img.alt || ''
  ph.dataset.oretries = img.dataset.oretries ?? '0'
  img.replaceWith(ph)
  getGridRetryObserver().observe(ph)
}

function showDetailPlaceholder(img: HTMLImageElement): void {
  if (img.dataset.stage === '2') return
  img.dataset.stage = '2'
  img.onerror = null
  const ph = document.createElement('div')
  ph.className = 'dex-no-art'
  ph.textContent = '暂无图片'
  img.replaceWith(ph)
}

function scheduleRetry(img: HTMLImageElement, url: string, delay: number): void {
  window.setTimeout(() => {
    if (!img.isConnected) return
    // 同 URL 重设：上次是网络错误，浏览器会重新发起请求
    //（SW 不缓存失败响应，所以重拉是真重试，不是读失败缓存）。
    img.src = url
  }, delay)
}

/** 网格图 onerror 入口（挂 window.__dexImgFallback）。 */
export function dexGridImgFallback(img: HTMLImageElement): void {
  const stage = img.dataset.stage ?? '0'
  const retries = Number(img.dataset.retries ?? '0')
  if (stage === '0') {
    if (retries < DEX_ARTWORK_RETRIES) {
      img.dataset.retries = String(retries + 1)
      scheduleRetry(img, artworkUrlOf(img), ARTWORK_DELAYS[retries] ?? 1800)
      return
    }
    if (img.dataset.full) {
      img.dataset.stage = '1'
      img.dataset.retries = '0'
      img.src = img.dataset.full
      return
    }
    showGridPlaceholder(img)
    return
  }
  if (stage === '1') {
    if (retries < DEX_PIXEL_RETRIES) {
      img.dataset.retries = String(retries + 1)
      scheduleRetry(img, img.dataset.full || '', PIXEL_DELAY)
      return
    }
    showGridPlaceholder(img)
    return
  }
  showGridPlaceholder(img)
}

/** 详情大图 onerror 入口（挂 window.__dexDetailImgFallback）。 */
export function dexDetailImgFallback(img: HTMLImageElement): void {
  const stage = img.dataset.stage ?? '0'
  const retries = Number(img.dataset.retries ?? '0')
  if (stage === '0') {
    if (retries < DEX_ARTWORK_RETRIES) {
      img.dataset.retries = String(retries + 1)
      scheduleRetry(img, artworkUrlOf(img), ARTWORK_DELAYS[retries] ?? 1800)
      return
    }
    if (img.dataset.full) {
      img.dataset.stage = '1'
      img.dataset.retries = '0'
      img.src = img.dataset.full
      return
    }
    showDetailPlaceholder(img)
    return
  }
  if (stage === '1') {
    if (retries < DEX_PIXEL_RETRIES) {
      img.dataset.retries = String(retries + 1)
      scheduleRetry(img, img.dataset.full || '', PIXEL_DELAY)
      return
    }
    showDetailPlaceholder(img)
    return
  }
  showDetailPlaceholder(img)
}

/** 安装两个 window 全局（供 img 内联 onerror 调用）。 */
export function installDexImgFallbacks(): void {
  const w = window as unknown as {
    __dexImgFallback: (img: HTMLImageElement) => void
    __dexDetailImgFallback: (img: HTMLImageElement) => void
  }
  w.__dexImgFallback = dexGridImgFallback
  w.__dexDetailImgFallback = dexDetailImgFallback
}

/* ------------------------------------------------------------------ */
/* v1.3.7：首屏外图片懒挂 src——可见图优先                            */
/* ------------------------------------------------------------------ */

/**
 * 首屏外图片不直接挂 src（v1.3.7 图片秒开）：
 *
 * 实测（v1.3.6，390px）：图鉴网格首屏只显示 12 张图，但浏览器原生
 * lazy 会把视口上下约 1250px 内的图全拉起来——第一世代一屏 39 张
 * 118–180KB 原画同时抢带宽，首屏 12 张反而要 4–8 秒才出完；使用率
 * 榜单同理，首屏 7 行却拉了 32 张。改：首屏外 img 只留 data-lazy-src，
 * 交给这里的 IntersectionObserver（rootMargin 200px）滚近再挂 src，
 * 首屏图独占带宽、1 秒内出；滚下去的图进视野前 200px 才开始拉。
 *
 * 用法：渲染时首屏 img 照常挂 src（eager），首屏外 img 只写 data-lazy-src
 * 不写 src；渲染完调 observeLazySrcImages(container)。重渲染前调
 * 本函数会先断开旧观察器（旧 img 已随 innerHTML 销毁），不泄漏。
 * 挂上 src 后 img 走同一套 onerror 回落链（属性原样保留）。
 * 注意：用 data-lazy-src 而不用 data-src——搜索联想下拉已在用 data-src
 * 做它自己的空闲填充（dex.ts fetchSuggestions），两者不能抢同一个属性。
 */
let lazySrcObserver: IntersectionObserver | null = null

export function observeLazySrcImages(container: HTMLElement): void {
  lazySrcObserver?.disconnect()
  lazySrcObserver = null
  const imgs = container.querySelectorAll<HTMLImageElement>('img[data-lazy-src]')
  if (typeof IntersectionObserver === 'undefined') {
    // 极老环境（无 IntersectionObserver）：没有观察器就直接挂 src，
    // 退回旧行为（图全出），绝不能让图永久无 src。
    imgs.forEach((img) => {
      const src = img.dataset.lazySrc
      if (src && !img.getAttribute('src')) img.src = src
    })
    return
  }
  lazySrcObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        const img = entry.target as HTMLImageElement
        lazySrcObserver?.unobserve(img)
        const src = img.dataset.lazySrc
        if (src && !img.getAttribute('src')) img.src = src
      }
    },
    { rootMargin: '200px' },
  )
  imgs.forEach((img) => lazySrcObserver!.observe(img))
}

/** 断开懒挂观察器（重渲染时 observeLazySrcImages 会自动先断开；这里供不需要时调用）。 */
export function resetLazySrcObserver(): void {
  lazySrcObserver?.disconnect()
  lazySrcObserver = null
}
