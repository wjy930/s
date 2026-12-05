/**
 * 用户上传队伍的本地存储 + 云端合并。
 * 云端（CloudBase）未配置或不可用时，上传只保存在本机，界面必须明确说明，
 * 绝不伪造“已同步”状态。
 */

import { cloudbaseConfigured, listUserTeams } from './cloudbase'
import type { UserTeam } from './types'

const LOCAL_USER_TEAMS_KEY = 'pca:userTeams'

function isUserTeam(value: unknown): value is UserTeam {
  if (!value || typeof value !== 'object') return false
  const t = value as Record<string, unknown>
  return (
    typeof t.id === 'string' &&
    typeof t.title === 'string' &&
    (t.format === 'double' || t.format === 'single') &&
    Array.isArray(t.members) &&
    t.members.length === 6
  )
}

/** 本机保存的用户队伍（全部来自 localStorage）。 */
export function getLocalUserTeams(): UserTeam[] {
  try {
    const raw = localStorage.getItem(LOCAL_USER_TEAMS_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isUserTeam)
  } catch {
    return []
  }
}

export function saveLocalUserTeam(team: UserTeam): void {
  try {
    const list = getLocalUserTeams().filter((t) => t.id !== team.id)
    list.unshift(team)
    localStorage.setItem(LOCAL_USER_TEAMS_KEY, JSON.stringify(list))
  } catch {
    // 存储满 / 隐私模式：静默失败，由调用方提示
  }
}

export function deleteLocalUserTeam(id: string): void {
  try {
    const list = getLocalUserTeams().filter((t) => t.id !== id)
    localStorage.setItem(LOCAL_USER_TEAMS_KEY, JSON.stringify(list))
  } catch {
    // 静默失败
  }
}

/**
 * 合并云端与本机用户队伍：云端优先（同 id 以云端为准），本机独有的追加。
 * 云端未配置时只返回本机队伍；云端请求失败时回退到本机队伍。
 */
export async function getAllUserTeams(): Promise<{
  teams: UserTeam[]
  cloud: 'ok' | 'not-configured' | 'failed'
}> {
  const local = getLocalUserTeams()
  if (!cloudbaseConfigured()) return { teams: local, cloud: 'not-configured' }
  try {
    const cloud = await listUserTeams()
    const seen = new Set(cloud.map((t) => t.id))
    const merged = [...cloud, ...local.filter((t) => !seen.has(t.id))]
    return { teams: merged, cloud: 'ok' }
  } catch {
    return { teams: local, cloud: 'failed' }
  }
}
