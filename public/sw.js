/* 宝冠军绘卷 — Service Worker
 * 策略：
 *  - App Shell（/, /index.html, /assets/*, manifest, 图标）: cache-first
 *  - API 调用（/api/* 及任何跨域请求）: network-first，永不缓存实时数据
 *  - 其他同源 GET 请求：stale-while-revalidate
 */

const CACHE_VERSION = 'v1'
const CACHE_NAME = `pca-shell-${CACHE_VERSION}`

const SHELL_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_URLS))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

function isApiRequest(url) {
  return (
    url.pathname.startsWith('/api/') ||
    url.origin !== self.location.origin
  )
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)

  // API / 跨域：network-first，永不写入缓存
  if (isApiRequest(url)) {
    event.respondWith(fetch(request))
    return
  }

  // App Shell：cache-first
  const isShell =
    url.pathname === '/' ||
    url.pathname.endsWith('/index.html') ||
    url.pathname.startsWith('/assets/') ||
    url.pathname.endsWith('/manifest.webmanifest') ||
    url.pathname.includes('/icons/')
  if (isShell) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ??
          fetch(request).then((response) => {
            const copy = response.clone()
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy))
            return response
          }),
      ),
    )
    return
  }

  // 其余同源 GET：stale-while-revalidate
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request).then((response) => {
        const copy = response.clone()
        caches.open(CACHE_NAME).then((cache) => cache.put(request, copy))
        return response
      })
      return cached ?? network
    }),
  )
})
