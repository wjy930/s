/**
 * 后台图片预取暂停信号（v1.3.4）。
 *
 * 根因：图鉴原画全量预取（dex-prefetch.ts）与队伍/使用率立绘预取
 * （sprite-prefetch.ts）一直在后台拉图——用户打字、翻页时也在跑，
 * 跟输入抢带宽与主线程，图鉴搜索框打“冰”时联想都出来了操作还卡。
 *
 * 做法：用户一打字、滚动、点按，就把所有预取暂停；停下 1.5s 后再续跑。
 * 预取泵每次循环都查这个信号，暂停时不耗运行预算（暂停的时间不计入
 * 120s 预算，见各泵里的 pausedMs）。
 */

const RESUME_DELAY_MS = 1500

let paused = false
let resumeTimer: number | null = null

/** 预取泵每轮循环前查：true = 现在别拉图，等一会再看。 */
export function isPrefetchPaused(): boolean {
  return paused
}

/** 用户有动作（打字/滚动/点按）时调用：暂停预取，停下 1.5s 后自动恢复。 */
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
