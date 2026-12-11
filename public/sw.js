/* 宝冠军绘卷 — Service Worker
 * 策略：
 *  - App Shell（/, /index.html, /assets/*, manifest, 图标）: cache-first
 *  - 属性图标（本地 public/icons/types/*.svg，18 个标准属性）:
 *    安装时预取进壳缓存（v1.1.4 起不再走 OP.GG CDN），同源秒出。
 *  - 图鉴图片（PokeAPI 精灵图，走 jsDelivr / raw.githubusercontent.com）:
 *    cache-first（运行时缓存，独立 pca-img-v1）。jsDelivr 对原画只给
 *    max-age=60 的 HTTP 缓存头，且偶发 403 "Package size exceeded 50 MB"，
 *    光靠浏览器缓存不够：第一次打开走网络、写进缓存，第二次打开直接读
 *    缓存，基本秒出。只把 200 写进缓存；用 cors 模式拉取（jsDelivr 带
 *    access-control-allow-origin: *，能看到真实状态码），403 不缓存，
 *    交给页面 img onerror 回落（像素图）；403 时换另一 jsDelivr 域名
 *    （fastly.jsdelivr.net）重试一次。fetch 抛错时返回 504 空响应、
 *    不 reject，避免 Safari 把 FetchEvent 错误抛到页面上。
 *  - 道具图（PokeAPI sprites 仓库 items/，走 jsDelivr）：与精灵图同路
 *    cache-first（v1.1.4 起；以前只拦 /sprites/pokemon/，道具图每次
 *    都走网络，常用资料标题图标和计算器工具图标在安卓上出得慢）。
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
const CACHE_VERSION = 'v1.3.10'
const CACHE_NAME = `pca-shell-${CACHE_VERSION}`
const IMG_CACHE_NAME = 'pca-img-v1'
/* 运行时队伍数据缓存（v1.1.10，见 src/lib/remote-data.ts）：不跟 App 版本
 * 走，换版时 activate 白名单里留着它，数据不丢、不用重新拉。 */
const DATA_CACHE_NAME = 'pca-data-v1'
/* 图片缓存上限（v1.2.3 由 1200 提到 3000）：全量原画预取要存 1025 只
 * 官方原画（约 100MB）+ 队伍立绘/像素图/道具图；上限太小会按 FIFO
 * 把原画挤出去，全量缓存就永远完不成。 */
const IMG_CACHE_MAX_ENTRIES = 3000

const SHELL_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  // 红白球占位（朱紫官方包包图，v1.2.0）：未选格子 / 空槽位用，同源秒出。
  './icons/poke-ball-sv.png',
  // 属性图标（v1.1.4 起本地化）：安装时预取，首屏药丸图标不再等网络。
  './icons/types/normal.svg',
  './icons/types/fire.svg',
  './icons/types/water.svg',
  './icons/types/electric.svg',
  './icons/types/grass.svg',
  './icons/types/ice.svg',
  './icons/types/fighting.svg',
  './icons/types/poison.svg',
  './icons/types/ground.svg',
  './icons/types/flying.svg',
  './icons/types/psychic.svg',
  './icons/types/bug.svg',
  './icons/types/rock.svg',
  './icons/types/ghost.svg',
  './icons/types/dragon.svg',
  './icons/types/dark.svg',
  './icons/types/steel.svg',
  './icons/types/fairy.svg',
  // 精灵球图标（v1.1.5 起本地化）：安装时预取，球图鉴页不再等网络。
  './balls/master-ball.png',
  './balls/ultra-ball.png',
  './balls/great-ball.png',
  './balls/poke-ball.png',
  './balls/safari-ball.png',
  './balls/park-ball.png',
  './balls/sport-ball.png',
  './balls/lastrange-ball.png',
  './balls/lapoke-ball.png',
  './balls/lagreat-ball.png',
  './balls/laultra-ball.png',
  './balls/laheavy-ball.png',
  './balls/laleaden-ball.png',
  './balls/lagigaton-ball.png',
  './balls/lafeather-ball.png',
  './balls/lawing-ball.png',
  './balls/lajet-ball.png',
  './balls/laorigin-ball.png',
  './balls/net-ball.png',
  './balls/dive-ball.png',
  './balls/nest-ball.png',
  './balls/repeat-ball.png',
  './balls/timer-ball.png',
  './balls/luxury-ball.png',
  './balls/premier-ball.png',
  './balls/dusk-ball.png',
  './balls/heal-ball.png',
  './balls/quick-ball.png',
  './balls/cherish-ball.png',
  './balls/dream-ball.png',
  './balls/beast-ball.png',
  './balls/lure-ball.png',
  './balls/level-ball.png',
  './balls/moon-ball.png',
  './balls/heavy-ball.png',
  './balls/fast-ball.png',
  './balls/friend-ball.png',
  './balls/love-ball.png',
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
            .filter(
              (key) =>
                key !== CACHE_NAME && key !== IMG_CACHE_NAME && key !== DATA_CACHE_NAME,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      // v1.3.6 清毒：旧版把 Pikalytics 403 的 opaque 响应也写进了
      // pca-img-v1，cache-first 此后永远喂空图。只删
      // cdn.pikalytics.com 的条目，不动已缓存的好原画（不改缓存名，
      // 不丢全量 jsDelivr 原画）。
      .then(async () => {
        const cache = await caches.open(IMG_CACHE_NAME)
        const keys = await cache.keys()
        await Promise.all(
          keys
            .filter((key) => key.url.includes('cdn.pikalytics.com'))
            .map((key) => cache.delete(key)),
        )
      })
      .catch(() => {})
      .then(() => self.clients.claim()),
  )
})

function isApiRequest(url) {
  return (
    url.pathname.startsWith('/api/') ||
    url.origin !== self.location.origin
  )
}

/** 是否为图鉴精灵图或道具图：PokeAPI 精灵图/道具图路径，走图片 CDN
 *（jsDelivr 双域名 / GitHub raw）。道具图 URL 是
 * cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/items/*.png，
 * 路径里同样有 /sprites/items/。
 * 队伍 3D 立绘（Pikalytics，cdn.pikalytics.com）：与图鉴图同路
 * cache-first（v1.2.2：之前不拦截，每次都走网络；队伍页一屏 30 张
 * 卡 × 6 张图反复拉，慢网下图出不来、翻页也卡；立绘 URL 固定不变，
 * 可放心缓存）。v1.3.6：只缓存经 no-referrer cors 重验为 200 的响应，
 * opaque（不可验状态，实为带 Referer 时的 403）绝不缓存；旧毒条目
 * 在 activate 时按域名清掉（见 activate）。 */
function isSpriteImageRequest(url) {
  if (
    url.hostname === 'cdn.pikalytics.com' &&
    url.pathname.startsWith('/images/championssprites/')
  ) {
    return true
  }
  const isSpritePath =
    url.pathname.includes('/sprites/pokemon/') ||
    url.pathname.includes('/sprites/items/')
  if (!isSpritePath) return false
  return (
    url.hostname === 'cdn.jsdelivr.net' ||
    url.hostname === 'fastly.jsdelivr.net' ||
    url.hostname === 'raw.githubusercontent.com'
  )
}

/** cors 拉一张精灵图；网络抛错时返回 504 空响应（不 reject）。
 * 带 30s 超时：jsDelivr 国内间歇性卡住时不等它无限挂起，快速失败、
 * 让页面 img 走重试（带退避）或换域名重试。30s 是折中：慢网下一张
 * 118KB 原画也要十几秒，超时太短会把“慢”误判成“失败”、反而全灭
 * （12s 实测在慢中继下全灭，改 30s）。 */
async function fetchSprite(url) {
  try {
    return await fetch(url.toString(), {
      mode: 'cors',
      credentials: 'omit',
      signal: AbortSignal.timeout(30000),
    })
  } catch {
    return new Response('', { status: 504, statusText: 'Gateway Timeout' })
  }
}

/**
 * 进行中的精灵图请求去重（v1.2.3）：同一张图并发请求时只发一次网络，
 * 其余等待者共用这一次的结果（各拿一个克隆）。
 * 根因：网格 135 张图 + 全量预取同时拉同一张原画时，两个请求都
 * cache-miss、都走网络，白白占满浏览器每域名并发、还互相拖慢。
 */

/** 图片缓存修整：超上限时删最旧的（先进先出近似），失败静默。
 * 图鉴原画最后删（v1.3.5）：原画是 1025 张全量预取的成果，丢了要重拉
 * 很久；先删最旧的队伍/使用率立绘与像素回落图，还不够再删原画。
 * v1.3.7：修整最多 5 秒做一次——每次 put 都调 cache.keys() 全量扫描，
 * 泵满速（6 路）时每秒 6 次扫描纯属浪费；上限是 3000 条，5 秒内多进
 * 几十条不会撑爆，下一次修整会补删。 */
let lastTrimAt = 0
function trimImgCache(cache) {
  const now = Date.now()
  if (now - lastTrimAt < 5000) return
  lastTrimAt = now
  cache
    .keys()
    .then((keys) => {
      if (keys.length > IMG_CACHE_MAX_ENTRIES) {
        const over = keys.length - IMG_CACHE_MAX_ENTRIES
        const isDexArtwork = (key) => key.url.includes('/sprites/pokemon/other/official-artwork/')
        const others = keys.filter((k) => !isDexArtwork(k))
        const artworks = keys.filter((k) => isDexArtwork(k))
        const victims = [
          ...others.slice(0, over),
          ...artworks.slice(0, Math.max(0, over - others.length)),
        ]
        return Promise.all(victims.map((key) => cache.delete(key)))
      }
      return undefined
    })
    .catch(() => {})
}

const inflightSprites = new Map()

/**
 * 图鉴图片 cache-first：
 * 命中缓存直接返回；未命中走网络，200 才写缓存；jsDelivr 403 时换域名重试一次。
 * Pikalytics 立绘：先用 no-referrer 的 cors 请求重验真实状态——带 Referer
 * 时它回 403（且 403 响应无 CORS 头，cors 模式直接抛错）；旧代码直接透传
 * 原请求、把 403 的 opaque 响应当好图缓存，是投毒根因（v1.3.6）。
 * 重验 200 才缓存（存的是可验状态的 cors 响应）；重验失败/非 200 时只透传
 * 不缓存——403 只有几十毫秒，下次再拉也不贵，绝不再把不可验的 opaque 写进缓存。
 * 同 URL 并发时只发一次网络（inflightSprites 去重），各等待者拿克隆。
 * 另：缓存里的 opaque 响应绝不喂给 cors 模式的请求（浏览器会直接 TypeError），
 * 命中 opaque 时当未命中、重新走网络。
 */
async function handleSpriteImage(request) {
  const cache = await caches.open(IMG_CACHE_NAME)
  const cached = await cache.match(request)
  if (cached && !(cached.type === 'opaque' && request.mode === 'cors')) return cached

  const key = request.url
  let p = inflightSprites.get(key)
  if (!p) {
    p = fetchSpriteAndCache(request, cache).finally(() => {
      if (inflightSprites.get(key) === p) inflightSprites.delete(key)
    })
    inflightSprites.set(key, p)
  }
  const res = await p
  return res.clone()
}

/** 拉一张精灵图并在 200 时写缓存（供 handleSpriteImage 去重包装调用）。 */
async function fetchSpriteAndCache(request, cache) {
  const url = new URL(request.url)
  if (url.hostname === 'cdn.pikalytics.com') {
    // 先重验：no-referrer + cors 才能看到真实状态码。200 → 缓存并返回；
    // 非 200 / 抛错 → 透传原请求、不缓存（绝不缓存 opaque）。
    try {
      const check = await fetch(url.toString(), {
        mode: 'cors',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(15000),
      })
      if (check.ok) {
        cache.put(request, check.clone()).catch(() => {})
        trimImgCache(cache)
        return check
      }
    } catch {
      /* 重验失败：下面透传原请求，不缓存 */
    }
    try {
      return await fetch(request)
    } catch {
      return new Response('', { status: 504, statusText: 'Gateway Timeout' })
    }
  }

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
        signal: AbortSignal.timeout(15000),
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
