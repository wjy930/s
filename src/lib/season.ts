/**
 * 当前赛季号：从 championsbattledata 榜单响应自带的 seasons 数组取
 * （如 ["Current","M9","M8",…]，第一项非 Current 的 M 赛季即当前赛季）。
 * M10、M11 来了不用改代码：列表与标签都按接口返回生成。
 * 接口失败时用本地缓存的上次成功值，再失败用写死的兜底（当前 M9）。
 * 规则（M-D）与赛季号是两回事：规则只在确认后才改，绝不随赛季号自动改。
 */
import { fetchSeasons } from './api'

export const FALLBACK_SEASONS = ['Current', 'M9', 'M8', 'M7', 'M6', 'M5', 'M4', 'M3', 'M2', 'M1']
export const FALLBACK_CURRENT_SEASON = 9

const LIST_KEY = 'pca:season-list:v1'

let rawCache: string[] | null = null
let listInflight: Promise<string[]> | null = null

function validList(list: unknown): list is string[] {
  return (
    Array.isArray(list) &&
    list.length >= 2 &&
    list[0] === 'Current' &&
    list.some((s) => typeof s === 'string' && /^M\d+$/i.test(s))
  )
}

/** 接口原始赛季列表（第一项 'Current'，其后含当季的 M 赛季，如 M9）。 */
function getRawList(): Promise<string[]> {
  if (rawCache) return Promise.resolve(rawCache)
  if (!listInflight) {
    listInflight = (async () => {
      try {
        const list = await fetchSeasons()
        if (validList(list)) {
          rawCache = list
          try {
            localStorage.setItem(LIST_KEY, JSON.stringify(list))
          } catch {
            /* 忽略 */
          }
          return list
        }
      } catch {
        /* 忽略，走兜底 */
      }
      try {
        const stored = JSON.parse(localStorage.getItem(LIST_KEY) ?? 'null') as unknown
        if (validList(stored)) {
          rawCache = stored
          return stored
        }
      } catch {
        /* 忽略 */
      }
      rawCache = [...FALLBACK_SEASONS]
      return rawCache
    })()
  }
  return listInflight
}

/**
 * 赛季选择器的按钮列表：第一项 'Current'，其后为往届赛季。
 * 接口列表同时含 'Current' 与当季的 'M9'（两者是同一赛季），去掉重复的
 * 当季 M 项，按钮只留「M-9 · 当前」+ 往届赛季。
 */
export async function getSeasonList(): Promise<string[]> {
  const raw = await getRawList()
  const cur = raw.find((s) => /^M\d+$/i.test(s))
  return cur ? raw.filter((s) => s !== cur) : raw
}

/** 当前赛季号（如 9 表示 M9）。 */
export async function getCurrentSeason(): Promise<number> {
  const raw = await getRawList()
  const cur = raw.find((s) => /^M\d+$/i.test(s))
  return cur ? Number(cur.slice(1)) : FALLBACK_CURRENT_SEASON
}

/** 赛季按钮文案：'Current' → 'M-9 · 当前'，'M8' → 'M-8'。 */
export function seasonLabel(season: string, current: number): string {
  if (season === 'Current') return `M-${current} · 当前`
  const n = Number(season.replace(/^M/i, ''))
  return Number.isFinite(n) && n > 0 ? `M-${n}` : season
}
