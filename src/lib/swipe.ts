/**
 * 横向滑动手势（v1.3.5，反馈修复新增）。
 * 只认横向滑动：横向位移 >50px 且明显大于竖向位移（>1.5 倍）才算；
 * 点按、竖滑都不触发。手势从可横向滚动的元素（或输入框/下拉框）上起手时
 * 不触发，不破坏已有的横向滚动。
 * 回调返回 true 表示已处理：祖先容器上的滑动处理不再重复触发
 * （如详情页滑动切宝可梦时，页签切换不再跟进）。
 */
export interface HorizontalSwipeHandlers {
  onSwipeLeft?: () => boolean | void
  onSwipeRight?: () => boolean | void
  /**
   * 起手判定：返回 false 则这次触摸完全不跟踪（用于详情页打开时
   * 禁掉祖先的页签滑动等场景）。默认跟踪。
   */
  shouldTrack?: (e: TouchEvent) => boolean
}

const SWIPE_MIN_DX = 50
const SWIPE_DIRECTION_RATIO = 1.5

function startsOnScrollable(el: HTMLElement, target: EventTarget | null): boolean {
  let n = target as HTMLElement | null
  while (n && n !== el) {
    if (n instanceof HTMLElement && n.scrollWidth > n.clientWidth + 1) return true
    n = n.parentElement
  }
  return false
}

export function attachHorizontalSwipe(
  el: HTMLElement,
  handlers: HorizontalSwipeHandlers,
): () => void {
  let startX = 0
  let startY = 0
  let tracking = false

  const onStart = (e: TouchEvent): void => {
    if (e.touches.length !== 1) {
      tracking = false
      return
    }
    const target = e.target as HTMLElement | null
    if (target?.closest?.('input, select, textarea, [contenteditable]')) {
      tracking = false
      return
    }
    if (startsOnScrollable(el, e.target)) {
      tracking = false
      return
    }
    if (handlers.shouldTrack && !handlers.shouldTrack(e)) {
      tracking = false
      return
    }
    const t = e.touches[0]
    startX = t.clientX
    startY = t.clientY
    tracking = true
  }

  const onEnd = (e: TouchEvent): void => {
    if (!tracking) return
    tracking = false
    const t = e.changedTouches[0]
    if (!t) return
    const dx = t.clientX - startX
    const dy = t.clientY - startY
    if (Math.abs(dx) <= SWIPE_MIN_DX) return
    if (Math.abs(dx) <= Math.abs(dy) * SWIPE_DIRECTION_RATIO) return
    const handled = dx < 0 ? handlers.onSwipeLeft?.() : handlers.onSwipeRight?.()
    if (handled) e.stopPropagation()
  }

  const onCancel = (): void => {
    tracking = false
  }

  el.addEventListener('touchstart', onStart, { passive: true })
  el.addEventListener('touchend', onEnd)
  el.addEventListener('touchcancel', onCancel)
  return () => {
    el.removeEventListener('touchstart', onStart)
    el.removeEventListener('touchend', onEnd)
    el.removeEventListener('touchcancel', onCancel)
  }
}
