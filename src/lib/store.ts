/**
 * 本地存储：收藏。
 * 全部 JSON 安全（try/catch），损坏数据直接丢弃不抛错。
 * 注意：页签 / 图鉴浏览状态不持久化——v1.1.2 起退出重进永远从初始状态进，
 * 上次的页签、路由、世代、搜索、展开详情一律不恢复。
 */

const KEYS = {
  favorites: 'pca:favorites',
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
