/**
 * 更新公告：每版一条（版本号 + 几条简短改动），新版在前。
 * v1.0.6 / v1.0.5 写细则；更早的版本只列版本号（notes 为空）。
 * 往后加新版时在数组最前面加一条即可。
 */
import { APP_VERSION } from '../config'

export interface ChangelogEntry {
  version: string
  notes: string[]
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: '1.0.6',
    notes: [
      '留言板回来了（腾讯云开发）',
      '玩家投稿回来了',
      '租借码复制统计回来了',
      '相克表说明改成「左侧是攻击属性，顶部是防御属性」',
      '属性图标改成方块',
    ],
  },
  { version: '1.0.5', notes: ['队伍数据同步到 519 支'] },
  { version: '1.0.4', notes: [] },
  { version: '1.0.3', notes: [] },
  { version: '1.0.2', notes: [] },
  { version: '1.0.1', notes: [] },
  { version: '1.0.0', notes: [] },
]

/** 当前版本的公告条目（没有则返回 undefined）。 */
export function currentChangelogEntry(): ChangelogEntry | undefined {
  return CHANGELOG.find((e) => e.version === APP_VERSION)
}

const SEEN_KEY_PREFIX = 'pca:changelog-seen:'

export function hasSeenChangelog(version: string): boolean {
  try {
    return localStorage.getItem(SEEN_KEY_PREFIX + version) === '1'
  } catch {
    return false
  }
}

export function markChangelogSeen(version: string): void {
  try {
    localStorage.setItem(SEEN_KEY_PREFIX + version, '1')
  } catch {
    /* 忽略 */
  }
}
