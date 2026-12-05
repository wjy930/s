/* 宝冠军绘卷 — Service Worker
 * 策略：
 *  - App Shell（/, /index.html, /assets/*, manifest, 图标）: cache-first
 *  - 图鉴图片（PokeAPI 精灵图，走 jsDelivr / raw.githubusercontent.com）:
 *    cache-first（运行时缓存，独立 pca-img-v1）。jsDelivr 对原画只给
 *    max-age=60 的 HTTP 缓存头，且偶发 403 "Package size exceeded 50 MB"，
 *    光靠浏览器缓存不够：第一次打开走网络、写进缓存，第二次打开直接读
 *    缓存，基本秒出。只把 200 写进缓存；用 cors 模式拉取（jsDelivr 带
 *    access-control-allow-origin: *，能看到真实状态码），403 不缓存，
 *    交给页面 img onerror 回落（像素图）；403 时换另一 jsDelivr 域名
 *    （fastly.jsdelivr.net）重试一次。fetch 抛错时返回 504 空响应、
 *    不 reject，避免 Safari 把 FetchEvent 错误抛到页面上。
 *  - API 调用（/api/* 及任何其他跨域请求）: 不拦截，浏览器原生请求，
 *    永不缓存实时数据（若用 event.respondWith(fetch(request)) 透传，
 *    fetch 失败时 Safari 会把 FetchEvent 的错误直接抛出来，页面上出现
 *    与 App 提示重复的红字报错）
 *  - 其他同源 GET 请求：stale-while-revalidate
 */

/* 发版时跟着 APP_VERSION 一起升（v1.0.11）：缓存名一变，旧壳缓存
 * 就会在新 SW 激活时被清掉、重新拉新壳；写死 'v1' 会导致已安装的
 * PWA 永远停在旧版（v1.0.6→v1.0.10 的教训）。图片缓存 pca-img-v1
 * 不跟版本走，图鉴图片跨版本保留。 */
const CACHE_VERSION = 'v1.0.14'
const CACHE_NAME = `pca-shell-${CACHE_VERSION}`
const IMG_CACHE_NAME = 'pca-img-v1'
const IMG_CACHE_MAX_ENTRIES = 1200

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
          keys
            .filter((key) => key !== CACHE_NAME && key !== IMG_CACHE_NAME)
            .map((key) => caches.delete(key)),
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

/** 是否为图鉴精灵图：PokeAPI 精灵图路径，走图片 CDN（jsDelivr 双域名 / GitHub raw）。 */
function isSpriteImageRequest(url) {
  if (!url.pathname.includes('/sprites/pokemon/')) return false
  return (
    url.hostname === 'cdn.jsdelivr.net' ||
    url.hostname === 'fastly.jsdelivr.net' ||
    url.hostname === 'raw.githubusercontent.com'
  )
}

/** cors 拉一张精灵图；网络抛错时返回 504 空响应（不 reject）。 */
async function fetchSprite(url) {
  try {
    return await fetch(url.toString(), { mode: 'cors', credentials: 'omit' })
  } catch {
    return new Response('', { status: 504, statusText: 'Gateway Timeout' })
  }
}

/** 图片缓存修整：超上限时删最旧的（先进先出近似），失败静默。 */
function trimImgCache(cache) {
  cache
    .keys()
    .then((keys) => {
      if (keys.length > IMG_CACHE_MAX_ENTRIES) {
        return Promise.all(
          keys
            .slice(0, keys.length - IMG_CACHE_MAX_ENTRIES)
            .map((key) => cache.delete(key)),
        )
      }
      return undefined
    })
    .catch(() => {})
}

/**
 * 图鉴图片 cache-first：
 * 命中缓存直接返回；未命中走网络，200 才写缓存；jsDelivr 403 时换域名重试一次。
 */
async function handleSpriteImage(request) {
  const cache = await caches.open(IMG_CACHE_NAME)
  const cached = await cache.match(request)
  if (cached) return cached

  const url = new URL(request.url)
  let res = await fetchSprite(url)
  if (res.ok) {
    cache.put(request, res.clone()).catch(() => {})
    trimImgCache(cache)
    return res
  }

  // 非 200（如 jsDelivr 偶发 403）：换另一 jsDelivr 域名重试一次
  if (url.hostname === 'cdn.jsdelivr.net' || url.hostname === 'fastly.jsdelivr.net') {
    const altUrl = new URL(url)
    altUrl.hostname =
      url.hostname === 'cdn.jsdelivr.net' ? 'fastly.jsdelivr.net' : 'cdn.jsdelivr.net'
    try {
      const altRes = await fetch(altUrl.toString(), {
        mode: 'cors',
        credentials: 'omit',
        signal: AbortSignal.timeout(8000),
      })
      if (altRes.ok) {
        cache.put(request, altRes.clone()).catch(() => {})
        trimImgCache(cache)
        return altRes
      }
    } catch {
      /* 重试失败：返回原失败响应，交给页面 img onerror 回落 */
    }
  }
  return res
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)

  // 图鉴图片：cache-first（跨域图片 CDN 专用通道；API 与其他跨域仍不拦截）
  if (isSpriteImageRequest(url)) {
    event.respondWith(handleSpriteImage(request))
    return
  }

  // API / 其他跨域：不拦截，让浏览器原生处理，永不写入缓存
  if (isApiRequest(url)) {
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
