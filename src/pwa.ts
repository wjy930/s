/**
 * PWA service worker 注册。
 * 只在生产环境且浏览器支持时注册；开发环境跳过，避免缓存干扰调试。
 */
export function registerSW(): void {
  if (!('serviceWorker' in navigator)) return
  if (!import.meta.env.PROD) return
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err: unknown) => {
      console.warn('[pwa] service worker 注册失败', err)
    })
  })
}
