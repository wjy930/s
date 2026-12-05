/**
 * 页签间一次性跳转（纯内存，不进 localStorage / sessionStorage）：
 * 刷新 / 退出重进后全部失效，符合“退出后重置到初始状态”（v1.1.2）。
 * 之前 dex → 队伍的搜索词走 sessionStorage，杀掉重进会残留，改到这里。
 */

export interface DexJump {
  speciesSlug: string
  formKey?: string
  returnTo: { teamId: string; expanded: boolean }
}

export interface TeamsReturn {
  teamId: string
  expanded: boolean
}

let dexJump: DexJump | null = null
let teamsReturn: TeamsReturn | null = null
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

/** 图鉴详情页“看带它的队伍”→ 队伍页搜索词。 */
export function requestTeamsQuery(q: string): void {
  teamsQuery = q
}

export function consumeTeamsQuery(): string | null {
  const q = teamsQuery
  teamsQuery = null
  return q
}
