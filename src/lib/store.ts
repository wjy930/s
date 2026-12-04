/**
 * 本地存储：收藏、最近页签、图鉴滚动/筛选状态。
 * 全部 JSON 安全（try/catch），损坏数据直接丢弃不抛错。
 */

type TabId = 'teams' | 'usage' | 'dex' | 'calculator' | 'reference'

const KEYS = {
  favorites: 'pca:favorites',
  lastTab: 'pca:lastTab',
  dexState: 'pca:dexState',
} as const

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // 存储满 / 隐私模式：静默失败，不影响主流程
  }
}

/** 收藏的队伍 id 列表。 */
export function getFavorites(): string[] {
  const list = readJson<string[]>(KEYS.favorites)
  return Array.isArray(list) ? list.filter((id) => typeof id === 'string') : []
}

export function setFavorites(ids: string[]): void {
  writeJson(KEYS.favorites, ids)
}

export function toggleFavorite(id: string): string[] {
  const list = getFavorites()
  const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id]
  setFavorites(next)
  return next
}

export function isFavorite(id: string): boolean {
  return getFavorites().includes(id)
}

/** 上次打开的页签（main.ts 路由恢复用）。 */
export function getLastTab(): TabId | null {
  const tab = readJson<TabId>(KEYS.lastTab)
  return tab && ['teams', 'usage', 'dex', 'calculator', 'reference'].includes(tab)
    ? tab
    : null
}

export function setLastTab(tab: TabId): void {
  writeJson(KEYS.lastTab, tab)
}

/** 图鉴页的滚动位置与筛选条件（由 dex 页签读写）。 */
export interface DexState {
  scrollY?: number
  query?: string
  generation?: number
  typeFilter?: string
}

export function getDexState(): DexState {
  return readJson<DexState>(KEYS.dexState) ?? {}
}

export function setDexState(state: DexState): void {
  writeJson(KEYS.dexState, state)
}
