/**
 * 页签间一次性跳转（纯内存，不进 localStorage / sessionStorage）：
 * 刷新 / 退出重进后全部失效，符合“退出后重置到初始状态”（v1.1.2）。
 * 之前 dex → 队伍的搜索词走 sessionStorage，杀掉重进会残留，改到这里。
 */

export interface DexJump {
  speciesSlug: string
  formKey?: string
  /** 跳过来的页签（队伍页 / 使用率页），决定详情页悬浮返回按钮去哪。 */
  from: 'teams' | 'usage'
  /** 从队伍页跳过来时回跳信息（详情页 FAB“← 返回队伍”用）。 */
  returnTo: TeamsReturn | null
  /** 从使用率页跳过来时回跳信息（详情页 FAB“← 返回使用率”用）。 */
  returnToUsage?: { scrollY: number; season: string; format: 'double' | 'single' }
}

export interface TeamsReturn {
  teamId: string
  expanded: boolean
  /** 跳走那一刻的滚动位置（返回时精确恢复；只存 scrollY，不存元素位置）。 */
  scrollY: number
}

export interface UsageReturn {
  scrollY: number
  season: string
  format: 'double' | 'single'
}

let dexJump: DexJump | null = null
let teamsReturn: TeamsReturn | null = null
let usageReturn: UsageReturn | null = null
let teamsQuery: string | null = null

/** 队伍页点队员 → 图鉴详情。 */
export function requestDexJump(j: DexJump): void {
  dexJump = j
}

export function consumeDexJump(): DexJump | null {
  const j = dexJump
  dexJump = null
  return j
}

/** 图鉴详情页返回 → 队伍页（回到刚才那支队伍的位置）。 */
export function requestTeamsReturn(r: TeamsReturn): void {
  teamsReturn = r
}

export function consumeTeamsReturn(): TeamsReturn | null {
  const r = teamsReturn
  teamsReturn = null
  return r
}

/**
 * 丢弃待用的队伍回跳（v1.3.3）：从图鉴详情里走别的路离开时（点顶栏去
 * 其他页签、回图鉴网格、切招式/道具等子页签、又打开一只图鉴内宝可梦），
 * 之后再进队伍页不应再滚回那支旧队伍。
 */
export function clearTeamsReturn(): void {
  teamsReturn = null
}

/** 图鉴详情页返回 → 使用率页（回到刚才那一行的位置）。 */
export function requestUsageReturn(r: UsageReturn): void {
  usageReturn = r
}

export function consumeUsageReturn(): UsageReturn | null {
  const r = usageReturn
  usageReturn = null
  return r
}

/** 丢弃待用的使用率回跳（v1.3.3，与 clearTeamsReturn 同理）。 */
export function clearUsageReturn(): void {
  usageReturn = null
}

/** 图鉴详情页“看带它的队伍”→ 队伍页搜索词。 */
export function requestTeamsQuery(q: string): void {
  teamsQuery = q
}

export function consumeTeamsQuery(): string | null {
  const q = teamsQuery
  teamsQuery = null
  return q
}
