/**
 * Supabase 接入（用户上传队伍的云端同步）。
 * 只读 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY（见 src/config.ts）。
 * 永远不要在这里引用 service_role key——它只属于服务端。
 *
 * 用原生 fetch 调 PostgREST，不引 supabase-js。
 * 期望的表结构（建表时按此建，Supabase 项目与表尚未创建）：
 *
 *   create table public.user_teams (
 *     id text primary key,
 *     title text not null,
 *     format text not null check (format in ('double','single')),
 *     source text not null default 'user',
 *     rank int,
 *     win_rate numeric,
 *     battles int,
 *     players int,
 *     rental_code text,
 *     regulation text,
 *     members jsonb not null,
 *     updated_at timestamptz not null,
 *     created_at timestamptz not null default now()
 *   );
 *   -- RLS：公开读 + 匿名写
 *   alter table public.user_teams enable row level security;
 *   create policy "public read" on public.user_teams for select using (true);
 *   create policy "anon insert" on public.user_teams for insert with check (true);
 *
 * members 存完整 TeamMember[6]（中英文名、道具/特性/性格/能力点数/招式）。
 * 行里缺少可选列时按缺失处理，不抛错。
 */

import { SUPABASE_ANON_KEY, SUPABASE_URL } from '../config'
import type { TeamMember, UserTeam } from './types'

export function supabaseConfigured(): boolean {
  return SUPABASE_URL.length > 0 && SUPABASE_ANON_KEY.length > 0
}

function requireConfigured(): void {
  if (!supabaseConfigured()) {
    throw new Error(
      'Supabase not configured: set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY',
    )
  }
}

function restHeaders(): Record<string, string> {
  return {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    'Content-Type': 'application/json',
  }
}

function postgrestErrorMessage(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>
    if (typeof b.message === 'string' && b.message) return b.message
  }
  return fallback
}

function isTeamMember(value: unknown): value is TeamMember {
  if (!value || typeof value !== 'object') return false
  const m = value as Record<string, unknown>
  return (
    typeof m.speciesZh === 'string' &&
    typeof m.speciesEn === 'string' &&
    Array.isArray(m.movesZh) &&
    Array.isArray(m.movesEn) &&
    m.points !== null &&
    typeof m.points === 'object'
  )
}

/** PostgREST 行 → UserTeam；members 可能是 jsonb（已解析）或字符串。 */
function rowToUserTeam(row: unknown): UserTeam | null {
  if (!row || typeof row !== 'object') return null
  const r = row as Record<string, unknown>
  if (typeof r.id !== 'string' || typeof r.title !== 'string') return null
  let members: unknown = r.members
  if (typeof members === 'string') {
    try {
      members = JSON.parse(members)
    } catch {
      return null
    }
  }
  if (!Array.isArray(members) || members.length !== 6 || !members.every(isTeamMember)) {
    return null
  }
  const format = r.format === 'single' ? 'single' : 'double'
  return {
    id: r.id,
    title: r.title,
    format,
    source: 'user',
    ...(typeof r.rank === 'number' ? { rank: r.rank } : {}),
    ...(typeof r.win_rate === 'number' ? { winRate: r.win_rate } : {}),
    ...(typeof r.battles === 'number' ? { battles: r.battles } : {}),
    ...(typeof r.players === 'number' ? { players: r.players } : {}),
    ...(typeof r.rental_code === 'string' && r.rental_code
      ? { rentalCode: r.rental_code }
      : {}),
    ...(typeof r.regulation === 'string' && r.regulation
      ? { regulation: r.regulation }
      : {}),
    members: members as [TeamMember, TeamMember, TeamMember, TeamMember, TeamMember, TeamMember],
    updatedAt:
      typeof r.updated_at === 'string' && r.updated_at
        ? r.updated_at
        : new Date().toISOString(),
  }
}

function teamToRow(team: UserTeam): Record<string, unknown> {
  return {
    id: team.id,
    title: team.title,
    format: team.format,
    source: 'user',
    ...(team.rank != null ? { rank: team.rank } : {}),
    ...(team.winRate != null ? { win_rate: team.winRate } : {}),
    ...(team.battles != null ? { battles: team.battles } : {}),
    ...(team.players != null ? { players: team.players } : {}),
    ...(team.rentalCode ? { rental_code: team.rentalCode } : {}),
    ...(team.regulation ? { regulation: team.regulation } : {}),
    members: team.members,
    updated_at: team.updatedAt,
  }
}

/** 公开读 user_teams 表，按创建时间倒序，最多 200 条。 */
export async function listUserTeams(): Promise<UserTeam[]> {
  requireConfigured()
  const url = `${SUPABASE_URL}/rest/v1/user_teams?select=*&order=created_at.desc&limit=200`
  let res: Response
  try {
    res = await fetch(url, { headers: restHeaders() })
  } catch (e) {
    throw new Error(`无法连接 Supabase：${e instanceof Error ? e.message : String(e)}`)
  }
  if (!res.ok) {
    let body: unknown = null
    try {
      body = await res.json()
    } catch {
      // 非 JSON 错误体，忽略
    }
    throw new Error(
      `Supabase 读取失败（HTTP ${res.status}）：${postgrestErrorMessage(body, '请检查 user_teams 表与 RLS 策略')}`,
    )
  }
  const rows: unknown = await res.json()
  if (!Array.isArray(rows)) return []
  const teams: UserTeam[] = []
  for (const row of rows) {
    const team = rowToUserTeam(row)
    if (team) teams.push(team)
  }
  return teams
}

/** 提交一条用户上传的队伍（匿名写）。返回服务端回显的队伍。 */
export async function submitUserTeam(team: UserTeam): Promise<UserTeam> {
  requireConfigured()
  const url = `${SUPABASE_URL}/rest/v1/user_teams`
  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { ...restHeaders(), Prefer: 'return=representation' },
      body: JSON.stringify(teamToRow(team)),
    })
  } catch (e) {
    throw new Error(`无法连接 Supabase：${e instanceof Error ? e.message : String(e)}`)
  }
  if (!res.ok) {
    let body: unknown = null
    try {
      body = await res.json()
    } catch {
      // 非 JSON 错误体，忽略
    }
    throw new Error(
      `Supabase 提交失败（HTTP ${res.status}）：${postgrestErrorMessage(body, '请检查 user_teams 表与 RLS 策略')}`,
    )
  }
  const rows: unknown = await res.json()
  if (Array.isArray(rows) && rows.length > 0) {
    const saved = rowToUserTeam(rows[0])
    if (saved) return saved
  }
  return team
}

/** ── 组队码复制统计（team_copy_events 表）──
 * 只记队伍（team_key / rental_code）和一个匿名设备 id，不记人、不记 IP。
 * 表可能尚未创建（用户还没跑 supabase-copy-events.sql），请求失败时静默。
 */

const DEVICE_ID_KEY = 'pkm-device-id'

/** 每台设备生成一次 device_id，存 localStorage 后复用。 */
function getDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY)
    if (existing) return existing
  } catch {
    // 读不到存储时仍生成一个临时的 id，本次统计照常用
  }
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  try {
    localStorage.setItem(DEVICE_ID_KEY, id)
  } catch {
    // 写不进存储也不影响统计
  }
  return id
}

/** 组队码复制记一行（fire-and-forget）：
 * 未配置 Supabase 时静默跳过；请求失败静默（不弹错、不重试）。
 * 不 await、不返回值，调用方不要等它。 */
export function logRentalCodeCopy(teamKey: string, rentalCode: string): void {
  if (!supabaseConfigured()) return
  const url = `${SUPABASE_URL}/rest/v1/team_copy_events`
  void fetch(url, {
    method: 'POST',
    headers: { ...restHeaders(), Prefer: 'return=minimal' },
    body: JSON.stringify({
      team_key: teamKey,
      rental_code: rentalCode,
      device_id: getDeviceId(),
    }),
  }).catch(() => {
    // 统计失败（表不存在、网络不通等）静默，不影响复制本身
  })
}
