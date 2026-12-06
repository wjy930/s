/**
 * 队伍数据运行时拉取（v1.1.10）。
 *
 * 背景：队伍数据（teams.json / usage.json）以前只随发版更新——自动同步
 * 每次都要升版本号、发新版、用户下载新 APK，用户嫌烦。改成运行时拉取：
 * App 启动时在后台问一次服务器有没有新数据，有就缓存下来，下次打开
 * （或切回队伍页）即生效；拉不到（离线/失败）就用包里带的种子数据兜底，
 * 绝不空白、绝不报错打扰用户。版本号从此只在真正改代码/功能时才升。
 *
 * 拉取源：GitHub 仓库的种子文件——主源 raw.githubusercontent.com，
 * 备用 cdn.jsdelivr.net（GitHub 镜像）。两个都实测过：从
 * capacitor://localhost 发请求时都回 `access-control-allow-origin: *`，
 * PWA（同源自不用说）与安卓壳都能拉到。raw 的 Cache-Control 是
 * max-age=300（5 分钟就新鲜），jsDelivr 边上缓存最长 12 小时，只当
 * 备用。自动同步工作流只管往仓库推种子文件（见 .github/workflows/
 * auto-sync.yml），不用再升版发版。
 *
 * 新鲜度判断：先拉 3KB 的 _sync-status.json，对比 generatedAt——
 * 没变就不下载整份 teams.json（1.3MB）；变了再下载并写进 Cache
 * Storage（pca-data-v1，与图片缓存 pca-img-v1 一样不跟 App 版本走；
 * public/sw.js 的 activate 白名单里留了它，换版不会被清掉）。
 * usage.json 顺带一起：队伍刷新时一并拉（同一份同步一起跑出来的），
 * 用法页本来就有联网刷新兜底，这里只是让种子也保持新。
 *
 * 缓存键用固定合成地址（https://pca-data.local/...），与取自哪个源
 * 无关，换源不丢缓存。内存里再 memo 一份，同一会话内多次读缓存不
 * 重复解析。校验：写缓存前整份校验（队伍数组非空且每支都过 isTeam；
 * 使用率须有 rankings + details），不合格绝不写缓存、不覆盖旧数据。
 */
import syncStatusUrl from '../data/seed/_sync-status.json?url'
import { isTeam } from './types'
import type { Team } from './types'
import type { UsageSeed } from './api'

/** 远端种子根地址：主源 raw.githubusercontent，备用 jsDelivr 镜像。 */
const REMOTE_DATA_BASES = [
  'https://raw.githubusercontent.com/wjy930/s/main/src/data/seed',
  'https://cdn.jsdelivr.net/gh/wjy930/s@main/src/data/seed',
]

/** 运行时数据的 Cache Storage 名（不跟 App 版本走，见 public/sw.js 白名单）。 */
export const DATA_CACHE_NAME = 'pca-data-v1'

const TEAMS_CACHE_KEY = 'https://pca-data.local/teams.json'
const USAGE_CACHE_KEY = 'https://pca-data.local/usage.json'
const STATUS_CACHE_KEY = 'https://pca-data.local/_sync-status.json'

const STATUS_TIMEOUT_MS = 10000
const DATA_TIMEOUT_MS = 30000

export interface RemoteSyncStatus {
  generatedAt: string
  totalTeams?: number
}

/** 对 Date.parse 失败的 generatedAt 当 0 处理（宁可多拉一次，不丢新数据）。 */
function toTime(value: unknown): number {
  if (typeof value !== 'string') return 0
  const t = Date.parse(value)
  return Number.isFinite(t) ? t : 0
}

/** 依次试两个源，返回第一个成功的 Response（带上是哪个源）；都失败返回 null。 */
async function fetchFromBases(
  path: string,
  timeoutMs: number,
  noStore = false,
): Promise<{ res: Response; base: string } | null> {
  for (const base of REMOTE_DATA_BASES) {
    try {
      const res = await fetch(`${base}/${path}`, {
        cache: noStore ? 'no-store' : 'default',
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (res.ok) return { res, base }
    } catch {
      /* 换下一个源 */
    }
  }
  return null
}

/** 拉远端 _sync-status.json（3KB，no-store 保证每次都真问服务器）。 */
async function fetchRemoteStatus(): Promise<RemoteSyncStatus | null> {
  const got = await fetchFromBases('_sync-status.json', STATUS_TIMEOUT_MS, true)
  if (!got) return null
  try {
    const data: unknown = await got.res.json()
    if (!data || typeof data !== 'object') return null
    const { generatedAt, totalTeams } = data as Record<string, unknown>
    if (typeof generatedAt !== 'string' || !generatedAt) return null
    return {
      generatedAt,
      totalTeams: typeof totalTeams === 'number' ? totalTeams : undefined,
    }
  } catch {
    return null
  }
}

/** 包里带的种子 _sync-status.json（兜底基准，只读一次）。 */
let bundledStatusPromise: Promise<RemoteSyncStatus | null> | null = null
export function getBundledSyncStatus(): Promise<RemoteSyncStatus | null> {
  if (!bundledStatusPromise) {
    bundledStatusPromise = (async () => {
      try {
        const res = await fetch(syncStatusUrl)
        if (!res.ok) return null
        const data: unknown = await res.json()
        if (!data || typeof data !== 'object') return null
        const { generatedAt, totalTeams } = data as Record<string, unknown>
        if (typeof generatedAt !== 'string' || !generatedAt) return null
        return {
          generatedAt,
          totalTeams: typeof totalTeams === 'number' ? totalTeams : undefined,
        }
      } catch {
        return null
      }
    })()
  }
  return bundledStatusPromise
}

/** 缓存里上次拉到的远端状态（读不到返回 null）。 */
async function getCachedStatus(): Promise<RemoteSyncStatus | null> {
  try {
    const cache = await caches.open(DATA_CACHE_NAME)
    const res = await cache.match(STATUS_CACHE_KEY)
    if (!res) return null
    const data: unknown = await res.json()
    if (!data || typeof data !== 'object') return null
    const { generatedAt } = data as Record<string, unknown>
    if (typeof generatedAt !== 'string' || !generatedAt) return null
    return data as RemoteSyncStatus
  } catch {
    return null
  }
}

async function putCache(key: string, body: string): Promise<void> {
  const cache = await caches.open(DATA_CACHE_NAME)
  await cache.put(
    key,
    new Response(body, { headers: { 'content-type': 'application/json' } }),
  )
}

function isValidTeamsData(data: unknown): data is Team[] {
  return Array.isArray(data) && data.length > 0 && data.every(isTeam)
}

function isValidUsageData(data: unknown): data is UsageSeed {
  if (!data || typeof data !== 'object') return false
  const seed = data as UsageSeed
  if (!seed.rankings || !seed.details) return false
  // 榜单至少一边非空：同步出问题拉回空榜单时宁可用包里带旧种子，别把榜单刷空。
  const d = Array.isArray(seed.rankings.double) ? seed.rankings.double.length : 0
  const s = Array.isArray(seed.rankings.single) ? seed.rankings.single.length : 0
  return d + s > 0
}

// ---------------------------------------------------------------------------
// 内存 memo（同一会话内不重复读 Cache Storage / 重复解析）
// ---------------------------------------------------------------------------

/** undefined = 还没读过缓存；null = 缓存里没有或不合格。 */
let remoteTeamsMemo: { teams: Team[]; generatedAt: string } | null | undefined
let remoteUsageMemo: UsageSeed | null | undefined

/** 缓存里的远端队伍（读不到/不合格返回 null；只认写缓存时校验过的数据）。 */
export async function loadRemoteTeams(): Promise<{
  teams: Team[]
  generatedAt: string
} | null> {
  if (remoteTeamsMemo !== undefined) return remoteTeamsMemo
  try {
    const cache = await caches.open(DATA_CACHE_NAME)
    const res = await cache.match(TEAMS_CACHE_KEY)
    if (!res) {
      remoteTeamsMemo = null
      return null
    }
    const data: unknown = await res.json()
    if (!isValidTeamsData(data)) {
      remoteTeamsMemo = null
      return null
    }
    const status = await getCachedStatus()
    remoteTeamsMemo = { teams: data, generatedAt: status?.generatedAt ?? '' }
    return remoteTeamsMemo
  } catch {
    remoteTeamsMemo = null
    return null
  }
}

/** 缓存里的远端使用率种子（读不到/不合格返回 null）。 */
export async function loadRemoteUsage(): Promise<UsageSeed | null> {
  if (remoteUsageMemo !== undefined) return remoteUsageMemo
  try {
    const cache = await caches.open(DATA_CACHE_NAME)
    const res = await cache.match(USAGE_CACHE_KEY)
    if (!res) {
      remoteUsageMemo = null
      return null
    }
    const data: unknown = await res.json()
    if (!isValidUsageData(data)) {
      remoteUsageMemo = null
      return null
    }
    remoteUsageMemo = data
    return data
  } catch {
    remoteUsageMemo = null
    return null
  }
}

// ---------------------------------------------------------------------------
// 后台检查（启动时调用一次，永不抛错）
// ---------------------------------------------------------------------------

let checkPromise: Promise<{ updated: boolean }> | null = null

/**
 * 后台检查远端有没有新队伍数据：有就下载并缓存（下次打开/切回队伍页
 * 即生效），没有或拉不到就什么都不做。调用方 fire-and-forget 即可。
 */
export function checkRemoteData(): Promise<{ updated: boolean }> {
  if (!checkPromise) {
    checkPromise = (async () => {
      try {
        const remote = await fetchRemoteStatus()
        if (!remote) return { updated: false }
        const [cached, bundled] = await Promise.all([
          getCachedStatus(),
          getBundledSyncStatus(),
        ])
        const localTime = Math.max(toTime(cached?.generatedAt), toTime(bundled?.generatedAt))
        if (toTime(remote.generatedAt) <= localTime) return { updated: false }

        // 远端更新了：先拉队伍（主菜），校验通过才写缓存。
        const teamsGot = await fetchFromBases('teams.json', DATA_TIMEOUT_MS)
        if (!teamsGot) return { updated: false }
        const teamsText = await teamsGot.res.text()
        let teamsData: unknown
        try {
          teamsData = JSON.parse(teamsText) as unknown
        } catch {
          return { updated: false }
        }
        if (!isValidTeamsData(teamsData)) return { updated: false }

        await putCache(TEAMS_CACHE_KEY, teamsText)
        await putCache(
          STATUS_CACHE_KEY,
          JSON.stringify({ generatedAt: remote.generatedAt, totalTeams: remote.totalTeams }),
        )
        remoteTeamsMemo = { teams: teamsData, generatedAt: remote.generatedAt }

        // 使用率顺带一起：同一份同步跑出来的，失败不影响队伍更新。
        try {
          const usageGot = await fetchFromBases('usage.json', DATA_TIMEOUT_MS)
          if (usageGot) {
            const usageText = await usageGot.res.text()
            const usageData: unknown = JSON.parse(usageText) as unknown
            if (isValidUsageData(usageData)) {
              await putCache(USAGE_CACHE_KEY, usageText)
              remoteUsageMemo = usageData
            }
          }
        } catch {
          /* 使用率拉不到就留旧的，不影响队伍更新 */
        }
        return { updated: true }
      } catch {
        return { updated: false }
      }
    })()
  }
  return checkPromise
}
