/**
 * PWA service worker 注册。
 * 只在生产环境且浏览器支持时注册；开发环境跳过，避免缓存干扰调试。
 * 新 SW 接管后自动刷新一次页面，让已安装的 PWA 立刻用上新版
 * （只在更新时触发，首次安装不触发；refreshing 守卫防循环）。
 */
export function registerSW(): void {
  if (!('serviceWorker' in navigator)) return
  if (!import.meta.env.PROD) return
  let refreshing = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return
    refreshing = true
    window.location.reload()
  })
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err: unknown) => {
      console.warn('[pwa] service worker 注册失败', err)
    })
  })
}
