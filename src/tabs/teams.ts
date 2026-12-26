/**
 * 队伍配置页签：种子队伍（MetaPulse / poch.ms / pokemonchamp.club）+
 * 玩家上传（云端 + 本机），来源筛选、双打/单打切换、中英文名搜索、
 * 收藏、展开看完整六只配置、胜率/对局数/使用人数、租借码复制。
 */

import './teams.css'
import { fetchTeams } from '../lib/api'
import {
  dailyDateKey,
  dailyDateLabel,
  isPremium,
  isTournamentTeam,
  pickDaily,
  premiumTeams,
} from '../lib/premium'
import { bestNameTier } from '../lib/search'
import { bindComposingSearch } from '../lib/composition'
import { displayTitle, hasLeftoverEnglish, localizeTitle } from '../lib/title'
import { getFavorites, toggleFavorite } from '../lib/store'
import { getCopyCounts, getPendingCopyCount, logRentalCodeCopy } from '../lib/cloudbase'
import { consumeTeamsQuery, consumeTeamsReturn, requestDexJump } from '../lib/nav-handoff'
import { resolveDexTarget } from '../lib/names'
import { itemSpriteUrl, knownPinyin, megaShortLabel, toSlug } from '../lib/pokeapi'
import { navigateTo } from '../lib/router'
import { prefetchTeamSprites } from '../lib/sprite-prefetch'
import { mountUpload } from './upload'
import { fillPendingTeamSprites, HD_BALL_URL, teamSpriteImgHtml } from '../lib/team-sprites'
import spriteBodyLeft from '../lib/sprite-body-left.json'
import type { Team, TeamMember } from '../lib/types'

/** 立绘下部 alpha 左缘占比（scripts/gen-sprite-body-left.mjs 生成，键为
 * 立绘文件名）：瘦立绘框内留白多，道具图标按此往身体方向推、贴着身体；
 * 没进表（宽体/回落原画/上传队）走 CSS 默认 -7px。 */
const SPRITE_BODY_LEFT = spriteBodyLeft as Record<string, number>

/**
 * 一只成员的立绘 img：有种子立绘直接用（带回落链）；没有的先放高清球占位、
 * 打上待补标记，由 fillPendingTeamSprites 按需查图鉴补上（玩家上传队伍
 * 的旧数据、种子立绘表里没有的形态会走到这里）。
 */
function memberSpriteHtml(m: TeamMember, cls: string): string {
  if (m.sprite) {
    return teamSpriteImgHtml({
      src: m.sprite,
      cls,
      artwork: m.spriteArtwork,
      pixel: m.spritePixel,
      speciesEn: m.speciesEn,
      form: m.form,
      isMega: m.isMega,
    })
  }
  return teamSpriteImgHtml({
    src: HD_BALL_URL,
    cls,
    artwork: m.spriteArtwork,
    pixel: m.spritePixel,
    speciesEn: m.speciesEn,
    form: m.form,
    isMega: m.isMega,
    pending: true,
  })
}

/**
 * 队员携带物小图标（v1.3.5 反馈修复）：叠在立绘左下角 20px；
 * 没带道具不显示；本地没有该图标时 onerror 直接移除，不占位、
 * 不编造、不远程拉。只用在队伍配置页的队员 chip 上。
 */
function memberItemIconHtml(m: TeamMember): string {
  if (!m.itemEn) return ''
  const file = m.sprite?.split('/').pop()?.split('?')[0] ?? ''
  const bodyLeft = SPRITE_BODY_LEFT[file]
  const style = bodyLeft ? ` style="--sprite-body-left:${bodyLeft}"` : ''
  return `<img class="member-item-icon" src="${itemSpriteUrl(toSlug(m.itemEn))}" alt="" loading="lazy" onerror="this.remove()"${style}>`
}

type SourceFilter = 'all' | 'metapulse' | 'poch' | 'pikalytics' | 'limitless' | 'victoryroad' | 'pokemonchamp' | 'pokefeed' | 'user' | 'favorites'
type FormatFilter = 'all' | 'double' | 'single'
/** 推荐筛选（与来源/赛制/收藏/搜索叠加）：none=不筛选，daily=今日推荐，premium=精品。 */
type PickFilter = 'none' | 'daily' | 'premium'
/** 队伍配置页视图：teams=主列表（完整能力点队伍），tournament=赛事入口（无能力点的赛事来源队）。 */
type TeamsView = 'teams' | 'tournament'
/** 赛事子筛选：all=全部，tourney=有赛事名次的锦标赛队伍，ladder=无名次的天梯队伍。 */
type TourneyFilter = 'all' | 'tourney' | 'ladder'
/** 赛事排序：default=种子原顺序，rank=名次升序（无名次的排后面），rating=天梯评分降序（无评分的排后面）。 */
type TourneySortKey = 'default' | 'rank' | 'rating'
/** 队伍排序：default=保持 fetchTeams 原顺序（赛制新在前 + 来源 rank，与空间一致）。 */
type SortKey = 'default' | 'winRate' | 'battles' | 'players'

const SORT_KEY = 'pca:teamsSort'

const SORT_OPTIONS: Array<{ key: SortKey; label: string }> = [
  { key: 'default', label: '默认' },
  { key: 'winRate', label: '胜率' },
  { key: 'battles', label: '对局' },
  { key: 'players', label: '玩家在用' },
]

function readSortKey(): SortKey {
  try {
    const v = localStorage.getItem(SORT_KEY)
    if (v === 'default' || v === 'winRate' || v === 'battles' || v === 'players') return v
  } catch {
    /* ignore */
  }
  return 'default'
}

/** 排序：默认保持原顺序；胜率/对局/玩家在用按对应数值降序，
 * 缺值的排后面、保持原有相对顺序（Array.sort 是稳定的）。
 * 胜率并列时按对局数降序。 */
function sortTeams(teams: Team[], sort: SortKey): Team[] {
  if (sort === 'default') return teams
  return teams.slice().sort((a, b) => {
    const av = a[sort]
    const bv = b[sort]
    if (av == null && bv == null) return 0
    if (av == null) return 1
    if (bv == null) return -1
    if (bv !== av) return bv - av
    if (sort === 'winRate') {
      const ab = a.battles ?? -1
      const bb = b.battles ?? -1
      return bb - ab
    }
    return 0
  })
}

/** 赛事排序：先按规则新旧分组（M-D 最上，其次 M-C、M-B、M-A，
 * 无规则的排最后），同规则内再按所选排序——默认保持原顺序、
 * 名次升序（无名次的排后面）、评分降序（无评分的排后面）。
 * Array.sort 是稳定的，同规则同排序键时保持原有相对顺序。 */
function sortTourneyTeams(teams: Team[], sort: TourneySortKey): Team[] {
  return teams.slice().sort((a, b) => {
    const ar = a.regulation ?? ''
    const br = b.regulation ?? ''
    if (ar !== br) {
      if (!ar) return 1
      if (!br) return -1
      return ar < br ? 1 : -1
    }
    if (sort === 'rank') {
      const av = a.rank ?? Infinity
      const bv = b.rank ?? Infinity
      return av - bv
    }
    if (sort === 'rating') {
      const av = a.rating ?? -1
      const bv = b.rating ?? -1
      return bv - av
    }
    return 0
  })
}

const SOURCE_LABELS: Record<Exclude<SourceFilter, 'all' | 'favorites'>, string> = {
  metapulse: 'MetaPulse',
  poch: 'poch.ms',
  pikalytics: 'Pikalytics',
  limitless: 'Limitless',
  victoryroad: '官方大赛 · Victory Road',
  pokemonchamp: 'pokemonchamp.club',
  pokefeed: 'PokeFeed',
  user: '玩家上传',
}

/** 主列表来源筛选标签（与空间一致：友好名，不带计数）。
 * 赛事来源队（poch / pikalytics / limitless）不在这里：它们只在赛事入口里看。 */
const SOURCE_FILTERS: Array<{ key: SourceFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'metapulse', label: '胜率榜' },
  { key: 'pokemonchamp', label: '高分租借' },
  { key: 'pokefeed', label: 'PokeFeed' },
  { key: 'user', label: '玩家上传' },
]

/** 赛事子筛选标签（按队伍类型分，不再按来源分——卡片上已有来源信息）。 */
const TOURNEY_FILTERS: Array<{ key: TourneyFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'tourney', label: '赛事' },
  { key: 'ladder', label: '天梯' },
]

/** 赛事排序选项。 */
const TOURNEY_SORT_OPTIONS: Array<{ key: TourneySortKey; label: string }> = [
  { key: 'default', label: '默认' },
  { key: 'rank', label: '名次' },
  { key: 'rating', label: '评分' },
]

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 搜索词高亮（中英文名搜索时标题与成员名里的匹配部分标红）。 */
function highlight(text: string, query: string): string {
  const safe = escapeHtml(text)
  const q = query.trim()
  if (!q) return safe
  const re = new RegExp(`(${escapeRegExp(q)})`, 'gi')
  return safe.replace(re, '<mark>$1</mark>')
}

function memberDisplayName(m: TeamMember): string {
  return m.form ? `${m.speciesZh}（${megaShortLabel(m.form)}）` : m.speciesZh
}

function pointsText(m: TeamMember): string {
  if (m.pointsUnknown) return '未公布'
  const labels: Array<[keyof TeamMember['points'], string]> = [
    ['hp', '体力'],
    ['atk', '攻击'],
    ['def', '防御'],
    ['spa', '特攻'],
    ['spd', '特防'],
    ['spe', '速度'],
  ]
  return labels
    .filter(([k]) => m.points[k] > 0)
    .map(([k, label]) => `${label}${m.points[k]}`)
    .join(' ')
}

/**
 * 赛事卡片选手/赛事/战绩（v1.3.8）：优先读 Team 新字段（player/tournament/record），
 * 老种子缺字段时回落解析原 title 按 " · " 切分——
 * Pikalytics 三段：选手 · 赛事 · 战绩（如 "TKL · HeroicTitan's VGC Battle Arena · 9-1"）；
 * poch 天梯两段：选手 · 段位（如 "glacy · Master Ball单打"，段位借 record 位）；
 * poch 赛事两段：赛事 · 第N名（选手）（如 "Pre-Vegas Reg MC #2 · 第1名（spudspud）"），
 * 选手在括号里、赛事在第一段。
 * 新字段与回落解析按位合并：字段只填了其中几项时，缺的位仍用解析结果补。
 */
interface TourneyInfo {
  player?: string
  tournament?: string
  record?: string
}

function tourneyInfo(team: Team): TourneyInfo {
  const fromFields: TourneyInfo = {
    player: team.player?.trim() || undefined,
    tournament: team.tournament?.trim() || undefined,
    record: team.record?.trim() || undefined,
  }
  const parts = team.title.split(' · ').map((s) => s.trim()).filter(Boolean)
  let fallback: TourneyInfo = {}
  if (team.source === 'pikalytics' || team.source === 'limitless' || team.source === 'victoryroad') {
    if (parts.length >= 3) fallback = { player: parts[0], tournament: parts[1], record: parts[2] }
  } else if (team.source === 'poch') {
    if (parts.length >= 2) {
      // 赛事名次形："赛事名 · 第N名（选手）"
      const m = parts[1].match(/^第(\d+)名[（(](.+)[）)]$/)
      if (m) fallback = { player: m[2].trim(), tournament: parts[0], record: `第${m[1]}名` }
      // 天梯形："选手 · 段位"，段位借 record 位（显示时就是第二段）。
      else fallback = { player: parts[0], record: parts[1] }
    }
  }
  return {
    player: fromFields.player ?? fallback.player,
    tournament: fromFields.tournament ?? fallback.tournament,
    record: fromFields.record ?? fallback.record,
  }
}

/**
 * 赛事卡片上那一行要显示的文字：
 * Pikalytics：选手 · 赛事 · 战绩（无战绩时用名次，如第1名）；
 * poch 赛事队：选手 · 赛事 · 第N名；poch 天梯队：选手 · 段位。
 * 拼不出任何一段时返回 ''，卡片不渲染这一行。
 */
function tourneyLineText(team: Team): string {
  const info = tourneyInfo(team)
  const parts =
    team.source === 'pikalytics' || team.source === 'limitless' || team.source === 'victoryroad'
      ? [info.player, info.tournament, info.record ?? (team.rank != null ? `第${team.rank}名` : undefined)]
      : [info.player, info.tournament, info.record]
  return parts.filter(Boolean).join(' · ')
}

/**
 * 配队总结（v1.3.8）：卡片标题从六只队员名改成“{类型}队 · 围绕{核心名}”，
 * 六只名仍留在下面的队员行里，卡片不丢信息。
 * 只写队伍本身有证据的类型，定不出就返回 null、调用方回落 displayTitle，
 * 绝不让卡片没标题、绝不编造。优先级：空间 > 天气 > 顺风。
 * 天气种类由队员顺序里第一个开天气者定；该种类没有受益打手时再看
 * 下一个开天气者——都没有受益打手就不定天气类型。
 * 核心就是开天气 / 开空间 / 开顺风的那只（队员顺序里第一只）。
 */
interface WeatherKind {
  kind: string
  abilities: string[]
  moves: string[]
  beneficiaries: string[]
  /** 该天气下直接受益的招式（如雨天打雷/暴风必中、晴天日光束免蓄力、雪天暴风雪必中）。 */
  beneficiaryMoves: string[]
}

const WEATHER_KINDS: WeatherKind[] = [
  {
    kind: '雨天',
    abilities: ['Drizzle', '降雨'],
    moves: ['Rain Dance', '求雨'],
    beneficiaries: ['Swift Swim', '悠游自如', 'Rain Dish', '雨盘', 'Dry Skin', '干燥皮肤', 'Hydration', '湿润之躯', 'Storm Drain', '引水'],
    beneficiaryMoves: ['Thunder', '打雷', 'Hurricane', '暴风'],
  },
  {
    kind: '晴天',
    abilities: ['Drought', '干旱'],
    moves: ['Sunny Day', '大晴天'],
    beneficiaries: ['Chlorophyll', '叶绿素', 'Solar Power', '太阳之力', 'Flower Gift', '花之礼'],
    beneficiaryMoves: ['Solar Beam', '日光束', 'Weather Ball', '气象球'],
  },
  {
    kind: '沙暴',
    abilities: ['Sand Stream', '扬沙'],
    moves: ['Sandstorm', '沙暴'],
    beneficiaries: ['Sand Rush', '拨沙', 'Sand Veil', '沙隐', 'Sand Force', '沙之力'],
    beneficiaryMoves: [],
  },
  {
    kind: '雪天',
    abilities: ['Snow Warning', '降雪'],
    moves: ['Snowscape', '雪景', 'Hail', '冰雹'],
    beneficiaries: ['Slush Rush', '拨雪', 'Snow Cloak', '雪隐'],
    beneficiaryMoves: ['Blizzard', '暴风雪'],
  },
]

/** 场地：开场地者（特性 / 招式）+ 吃场地加成的打手（场地强化招式）。 */
interface TerrainKind {
  kind: string
  abilities: string[]
  moves: string[]
  beneficiaryMoves: string[]
}

const TERRAIN_KINDS: TerrainKind[] = [
  {
    kind: '青草场地',
    abilities: ['Grassy Surge', '青草制造者'],
    moves: ['Grassy Terrain', '青草场地'],
    beneficiaryMoves: ['Grassy Glide', '青草滑梯', 'Wood Hammer', '木槌', 'Leaf Blade', '叶刃', 'Power Whip', '强力鞭打', 'Seed Bomb', '种子炸弹', 'Energy Ball', '能量球', 'Leaf Storm', '飞叶风暴', 'Giga Drain', '超级吸取', 'Horn Leech', '木角', 'Solar Blade', '日光刃'],
  },
  {
    kind: '电气场地',
    abilities: ['Electric Surge', '电气制造者'],
    moves: ['Electric Terrain', '电气场地'],
    beneficiaryMoves: ['Rising Voltage', '上升电压', 'Thunderbolt', '十万伏特', 'Volt Switch', '伏特替换', 'Electroweb', '电网', 'Thunder', '打雷'],
  },
  {
    kind: '精神场地',
    abilities: ['Psychic Surge', '精神制造者'],
    moves: ['Psychic Terrain', '精神场地'],
    beneficiaryMoves: ['Expanding Force', '广域战力', 'Psychic', '精神强念', 'Psyshock', '精神冲击'],
  },
  {
    kind: '薄雾场地',
    abilities: ['Misty Surge', '薄雾制造者'],
    moves: ['Misty Terrain', '薄雾场地'],
    beneficiaryMoves: ['Misty Explosion', '薄雾炸裂'],
  },
]

/** 屏障手招式：极光幕 / 光墙 / 反射壁。 */
const SCREEN_MOVES = ['Aurora Veil', '极光幕', 'Light Screen', '光墙', 'Reflect', '反射壁']

/** 强化招式：屏障掩护下站场强化的打手。 */
const SETUP_MOVES = ['Swords Dance', '剑舞', 'Dragon Dance', '龙之舞', 'Calm Mind', '冥想', 'Nasty Plot', '诡计', 'Quiver Dance', '蝶舞', 'Shell Smash', '破壳', 'Bulk Up', '健美', 'Agility', '高速移动', 'Iron Defense', '铁壁', 'Cosmic Power', '宇宙力量', 'Coil', '盘蜷', 'Curse', '诅咒']

/** 降速性格：空间队要求至少一只队员是以下性格。 */
const SLOW_NATURES = ['Brave', '勇敢', 'Quiet', '冷静', 'Relaxed', '悠闲', 'Sassy', '慎重']

/** 加速性格：顺风队受益打手的性格。 */
const FAST_NATURES = ['Timid', '胆小', 'Jolly', '开朗', 'Hasty', '急躁', 'Naive', '天真']

function fieldHas(value: string | string[] | undefined, candidates: string[]): boolean {
  if (!value) return false
  return Array.isArray(value) ? value.some((v) => candidates.includes(v)) : candidates.includes(value)
}

function weatherKindOf(m: TeamMember): WeatherKind | undefined {
  return WEATHER_KINDS.find(
    (w) => fieldHas(m.abilityZh, w.abilities) || fieldHas(m.abilityEn, w.abilities) || fieldHas(m.movesZh, w.moves) || fieldHas(m.movesEn, w.moves),
  )
}

function terrainKindOf(m: TeamMember): TerrainKind | undefined {
  return TERRAIN_KINDS.find(
    (t) => fieldHas(m.abilityZh, t.abilities) || fieldHas(m.abilityEn, t.abilities) || fieldHas(m.movesZh, t.moves) || fieldHas(m.movesEn, t.moves),
  )
}

function summaryWithCore(kind: string, core: TeamMember | undefined): string {
  const name = core?.speciesZh?.trim()
  return name ? `${kind}队 · 围绕${name}` : `${kind}队`
}

export function teamSummary(team: Team): string | null {
  const members = team.members ?? []
  // 空间：有戏法空间招式 + 至少一只降速性格队员。
  const trickRoomer = members.find((m) => fieldHas(m.movesZh, ['Trick Room', '戏法空间']) || fieldHas(m.movesEn, ['Trick Room', '戏法空间']))
  if (
    trickRoomer &&
    members.some((m) => fieldHas(m.natureZh, SLOW_NATURES) || fieldHas(m.natureEn, SLOW_NATURES))
  ) {
    return summaryWithCore('空间', trickRoomer)
  }
  // 天气：按队员顺序看开天气者，每种天气只看第一次出现；有受益打手才定。
  const seenKinds = new Set<string>()
  for (const m of members) {
    const w = weatherKindOf(m)
    if (!w || seenKinds.has(w.kind)) continue
    seenKinds.add(w.kind)
    if (
      members.some((x) => fieldHas(x.abilityZh, w.beneficiaries) || fieldHas(x.abilityEn, w.beneficiaries))
    ) {
      return summaryWithCore(w.kind, m)
    }
  }
  // 顺风：有顺风招式即可。
  const tailwinder = members.find((m) => fieldHas(m.movesZh, ['Tailwind', '顺风']) || fieldHas(m.movesEn, ['Tailwind', '顺风']))
  if (tailwinder) return summaryWithCore('顺风', tailwinder)
  return null
}

/** 卡片标题（v1.3.9）：来源标题已是干净中文两只名时原样显示；
 * 否则用两只核心名（发动机 + 受益打手）；定不出核心时用队伍前两只
 * 队员兜底，不再回落六只名标题（v1.3.9 修复：#17 内测反馈）。 */
export function teamSummaryTitle(team: Team): string {
  const loc = localizeTitle(team.title)
  if (!hasLeftoverEnglish(loc) && CLEAN_TWO_NAME_TITLE_RE.test(loc)) return loc
  return teamTwoNameTitle(team) ?? displayTitle(team.title, team.members)
}

/** 来源标题本身就是干净中文两只名（“千针鱼 + 肯泰罗队”）时原样保留。 */
const CLEAN_TWO_NAME_TITLE_RE = /^\S+ \+ \S+队$|^\S+＋\S+队$/

/** 核心队员名：沿用 memberTitle 的“超级”前缀规则。 */
function coreMemberName(m: TeamMember): string {
  const base = (m.speciesZh ?? m.speciesEn ?? '').trim()
  return base ? `${m.isMega ? '超级' : ''}${base}` : ''
}

/**
 * 两只核心（v1.3.9）：[体系发动机，主要受益打手]，检测复用 teamSummary
 * 的优先级与逻辑（空间 > 天气 > 顺风），受益打手排除发动机本身。
 * 某类配不出对子时继续试下一类（与 teamSummary 的贯通逻辑一致）；
 * 之后再试扩宽的体系：天气（招式受益，如雨天打雷）> 场地 >
 * 屏障 + 强化手（极光幕/光墙/反射壁 + 剑舞/冥想等强化打手）。
 * 全都配不出返回 null、调用方（teamTwoNameTitle）用前两只队员兜底，
 * 绝不编造、绝不回落六只名。
 * 根因（#17 实测）：旧判定只认空间/天气（特性受益）/顺风三类，
 * 雪妖女极光幕 + 拉帝亚斯冥想、轰擂金刚猩青草场地这类队没有任何一类
 * 命中，566 支队回落六只名。
 */
export function teamTwoNameCore(team: Team): [TeamMember, TeamMember] | null {
  const members = team.members ?? []
  // 空间：戏法空间手 + 队员顺序里第一只降速性格队员（排除自身）。
  const trickRoomer = members.find((m) => fieldHas(m.movesZh, ['Trick Room', '戏法空间']) || fieldHas(m.movesEn, ['Trick Room', '戏法空间']))
  if (trickRoomer) {
    const bene = members.find((m) => m !== trickRoomer && (fieldHas(m.natureZh, SLOW_NATURES) || fieldHas(m.natureEn, SLOW_NATURES)))
    if (bene) return [trickRoomer, bene]
  }
  // 天气：按队员顺序看开天气者，每种天气只看第一次出现；有受益打手才定。
  const seenKinds = new Set<string>()
  for (const m of members) {
    const w = weatherKindOf(m)
    if (!w || seenKinds.has(w.kind)) continue
    seenKinds.add(w.kind)
    const bene = members.find((x) => x !== m && (fieldHas(x.abilityZh, w.beneficiaries) || fieldHas(x.abilityEn, w.beneficiaries)))
    if (bene) return [m, bene]
  }
  // 顺风：顺风手 + 队员顺序里第一只加速性格队员（排除自身）。
  const tailwinder = members.find((m) => fieldHas(m.movesZh, ['Tailwind', '顺风']) || fieldHas(m.movesEn, ['Tailwind', '顺风']))
  if (tailwinder) {
    const bene = members.find((m) => m !== tailwinder && (fieldHas(m.natureZh, FAST_NATURES) || fieldHas(m.natureEn, FAST_NATURES)))
    if (bene) return [tailwinder, bene]
  }
  // 天气（招式受益）：开天气者 + 带该天气受益招式的队员（排除自身），
  // 如雨天打雷/暴风、晴天日光束、雪天暴风雪。特性受益已在上面试过，
  // 这里只补招式受益，不改已有 523 支的配对结果。
  const seenMoveKinds = new Set<string>()
  for (const m of members) {
    const w = weatherKindOf(m)
    if (!w || seenMoveKinds.has(w.kind) || !w.beneficiaryMoves.length) continue
    seenMoveKinds.add(w.kind)
    const bene = members.find((x) => x !== m && (fieldHas(x.movesZh, w.beneficiaryMoves) || fieldHas(x.movesEn, w.beneficiaryMoves)))
    if (bene) return [m, bene]
  }
  // 场地：开场地者 + 带场地强化招式的队员（排除自身），如青草场地
  // 轰擂金刚猩 + 青草滑梯/木槌手、精神场地爱管侍 + 广域战力手。
  for (const m of members) {
    const t = terrainKindOf(m)
    if (!t) continue
    const bene = members.find((x) => x !== m && (fieldHas(x.movesZh, t.beneficiaryMoves) || fieldHas(x.movesEn, t.beneficiaryMoves)))
    if (bene) return [m, bene]
  }
  // 屏障 + 强化手：极光幕/光墙/反射壁手 + 带强化招式的队员（排除自身），
  // 如 #17 雪妖女极光幕 + 拉帝亚斯冥想。
  const screener = members.find((m) => fieldHas(m.movesZh, SCREEN_MOVES) || fieldHas(m.movesEn, SCREEN_MOVES))
  if (screener) {
    const bene = members.find((m) => m !== screener && (fieldHas(m.movesZh, SETUP_MOVES) || fieldHas(m.movesEn, SETUP_MOVES)))
    if (bene) return [screener, bene]
  }
  return null
}

/** 两只名标题（v1.3.9）：“{发动机} + {受益打手}队”，配不出核心时
 * 用队伍前两只队员兜底；只有队员不足两只有名队员时才返回 null、
 * 调用方回落 displayTitle。六只名标题不再出现。 */
export function teamTwoNameTitle(team: Team): string | null {
  const core = teamTwoNameCore(team) ?? firstTwoNamedMembers(team.members ?? [])
  if (!core) return null
  const [engine, bene] = core
  const a = coreMemberName(engine)
  const b = coreMemberName(bene)
  return a && b ? `${a} + ${b}队` : null
}

/** 兜底对子：队员顺序里前两只有名字的队员（超级进化沿用“超级”前缀）。 */
function firstTwoNamedMembers(members: TeamMember[]): [TeamMember, TeamMember] | null {
  const named = members.filter((m) => (m.speciesZh ?? m.speciesEn ?? '').trim())
  return named.length >= 2 ? [named[0], named[1]] : null
}

function teamMatches(team: Team, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  // 宝可梦名按子序列匹配（跳字可命中，如「布拨」→ 巴布土拨），
  // 带拼音走汉字+拼音组合匹配（组字中「拉帝ya」也要能筛出拉帝亚斯队）；
  // 道具/特性/性格/招式仍按连续包含匹配。
  if (
    team.members.some(
      (m) => bestNameTier(q, m.speciesZh, m.speciesEn, knownPinyin(toSlug(m.speciesEn))) >= 0,
    )
  ) {
    return true
  }
  const info = tourneyInfo(team)
  const haystacks = [
    team.title,
    displayTitle(team.title, team.members),
    // 配队总结（v1.3.8）：搜“雨天”“空间”“顺风”等能命中对应队。
    teamSummary(team) ?? '',
    teamSummaryTitle(team),
    // 选手/赛事/战绩：新字段（title 里不一定有）与回落解析出的分段都进搜索，
    // 搜 "vegas"、选手名、赛事名都能命中对应队伍。
    team.player ?? '',
    team.tournament ?? '',
    team.record ?? '',
    info.player ?? '',
    info.tournament ?? '',
    info.record ?? '',
    ...team.members.flatMap((m) => [
      m.itemZh ?? '',
      m.itemEn ?? '',
      m.abilityZh ?? '',
      m.abilityEn ?? '',
      m.natureZh ?? '',
      m.natureEn ?? '',
      ...(m.movesZh ?? []),
      ...(m.movesEn ?? []),
    ]),
  ]
  return haystacks.some((h) => h.toLowerCase().includes(q))
}

function statsBlock(team: Team): string {
  const parts: Array<{ label: string; value: string; gold?: boolean }> = []
  if (team.winRate != null) parts.push({ label: '胜率', value: `${team.winRate}%`, gold: true })
  if (team.battles != null) parts.push({ label: '对局', value: String(team.battles) })
  if (team.players != null) parts.push({ label: '玩家在用', value: String(team.players) })
  // 赛事入口的天梯队没有胜率/对局数，评分是它的主要成绩信号。
  if (team.rating != null) parts.push({ label: '评分', value: String(team.rating), gold: true })
  if (parts.length === 0) return ''
  return `<div class="team-stats">${parts.map((p) => `<span><span class="stat-v${p.gold ? ' gold' : ''}">${escapeHtml(p.value)}</span><span class="stat-l">${escapeHtml(p.label)}</span></span>`).join('')}</div>`
}

function memberDetailHtml(m: TeamMember, query: string): string {
  const moves = m.movesZh.map((mv, i) => {
    const en = m.movesEn[i]
    const title = en && en !== mv ? ` title="${escapeHtml(en)}"` : ''
    return `<span class="move-chip"${title}>${highlight(mv, query)}</span>`
  })
  const unmappedNote = m.zhUnmapped?.length
    ? `<p class="member-unmapped">部分名称暂无中文译名，已显示英文原文：${m.zhUnmapped.map(escapeHtml).join('、')}</p>`
    : ''
  return `
    <div class="member-detail">
      <div class="member-detail-head">
        <button type="button" class="member-detail-jump" data-jump-species="${escapeHtml(m.speciesEn)}" data-jump-form="${escapeHtml(m.form ?? '')}" aria-label="查看${escapeHtml(memberDisplayName(m))}的图鉴">
          ${memberSpriteHtml(m, 'member-detail-sprite')}
          <strong>${highlight(memberDisplayName(m), query)}</strong>
        </button>
        ${m.isMega ? '<span class="mega-tag">超级进化</span>' : ''}
        <span class="member-en">${escapeHtml(m.speciesEn)}</span>
      </div>
      <dl class="member-fields">
        <div><dt>道具</dt><dd>${escapeHtml(m.itemZh ?? '—')}${m.itemEn && m.itemEn !== m.itemZh ? ` <span class="member-en">${escapeHtml(m.itemEn)}</span>` : ''}</dd></div>
        <div><dt>特性</dt><dd>${escapeHtml(m.abilityZh ?? '—')}${m.abilityEn && m.abilityEn !== m.abilityZh ? ` <span class="member-en">${escapeHtml(m.abilityEn)}</span>` : ''}</dd></div>
        <div><dt>性格</dt><dd>${escapeHtml(m.natureZh ?? '—')}${m.natureEn && m.natureEn !== m.natureZh ? ` <span class="member-en">${escapeHtml(m.natureEn)}</span>` : ''}</dd></div>
        <div><dt>能力点数</dt><dd>${m.pointsUnknown ? '<span class="points-unknown">未公布</span>' : escapeHtml(pointsText(m))}</dd></div>
      </dl>
      <div class="member-moves">${moves.join('')}</div>
      ${unmappedNote}
    </div>
  `
}

function teamCardHtml(
  team: Team,
  query: string,
  expanded: boolean,
  favorite: boolean,
  opts?: { displayRank?: number; top1?: boolean },
): string {
  const sourceLabel = SOURCE_LABELS[team.source as keyof typeof SOURCE_LABELS] ?? team.source
  // 显示名次：胜率榜上是当前排序下的位置（见 prepareList）；其他来源用种子 rank。
  const rankNum = opts?.displayRank ?? team.rank
  const isTop1 = rankNum === 1
  const rankBlock = rankNum ? `<span class="rank-block${isTop1 ? ' top1' : ''}">#${rankNum}</span>` : ''
  const regulationChip = team.regulation
    ? `<span class="team-chip">${escapeHtml(team.regulation)}</span>`
    : ''
  const formatChip = `<span class="team-chip">${team.format === 'single' ? '单打' : '双打'}</span>`
  // 租借码放卡片头右上角（v1.3.5 反馈修复）：之前是标题下一行的全宽粉色
  // 横条，太占地方；现在收紧凑放进卡片头，收藏星挪到标题后面紧贴标题。
  // 卡片头允许换行：标题短时租借码就贴在标题行右上角，标题长时换到下一行
  // 右对齐，始终不挤标题。
  // v1.3.6：窄屏（<768px）下头不换行、码 + 复制留在标题行——CSS 里把
  // .team-rental-head 的“租借码”标签（.rental-label）与复制次数
  // （.copy-count）隐藏，只留码 + 复制按钮；复制次数同时进展开详情
  // （.team-copy-count），桌面端收起态的卡片头与原来完全一致。
  // 复制次数跟在复制按钮后面小字显示（窄屏下隐藏，见上）。
  const favBtnHtml = `<button type="button" class="fav-btn ${favorite ? 'fav-active' : ''}" data-fav="${escapeHtml(team.id)}" aria-label="收藏">${favorite ? '★' : '☆'}</button>`
  const rentalHeadHtml = team.rentalCode
    ? `<div class="team-rental-head">
         <span class="rental-code"><span class="rental-label">租借码</span> <code>${escapeHtml(team.rentalCode)}</code></span>
         <button type="button" class="secondary team-copy" data-copy="${escapeHtml(team.rentalCode)}" data-team="${escapeHtml(team.id)}">复制</button>
         <span class="copy-count" data-copy-count="${escapeHtml(team.id)}"></span>
       </div>`
    : `<div class="team-rental-head"><span class="rental-code rental-code--none">租借码 暂无</span></div>`
  // “当前胜率第一”徽标只贴给按胜率排出的真正胜率冠军（见 winRateChampionId），
  // 不再认种子 rank——MetaPulse 的 rank 是站内顺序，40% 胜率的队伍也会是 rank 1。
  const top1Banner = opts?.top1
    ? `<div class="team-top1">🏆 当前胜率第一 · ${escapeHtml(team.regulation ?? '')} ${team.format === 'single' ? '单打' : '双打'}</div>`
    : ''
  // 赛事入口卡片（poch / Pikalytics）选手+赛事行（v1.3.8）：标题走 teamSummaryTitle
  // 时选手/赛事名常因未进映射表被回落成队员名而藏起来，这里单独一行显示。
  // 主列表（MetaPulse/pokemonchamp/PokeFeed/user）绝不加这一行。
  const tourneyLine = isTournamentTeam(team) ? tourneyLineText(team) : ''
  return `
    <article class="card team-card${opts?.top1 ? ' team-card-top1' : ''}" data-team-id="${escapeHtml(team.id)}">
      ${top1Banner}
      <div class="team-card-head">
        ${rankBlock}
        <div class="team-card-title">
          <h3>${highlight(teamSummaryTitle(team), query)} ${favBtnHtml}</h3>
          <div class="team-meta">
            <span class="source-badge source-${escapeHtml(team.source)}">${escapeHtml(sourceLabel)}</span>
            ${regulationChip}${formatChip}
          </div>
          ${tourneyLine ? `<div class="team-tourney-line" data-tourney-line>${highlight(tourneyLine, query)}</div>` : ''}
        </div>
        ${rentalHeadHtml}
      </div>
      ${statsBlock(team)}
      <div class="team-members">
        ${team.members
          .map(
            (m) => `<button type="button" class="member-chip" data-jump-species="${escapeHtml(m.speciesEn)}" data-jump-form="${escapeHtml(m.form ?? '')}" aria-label="查看${escapeHtml(memberDisplayName(m))}的图鉴"><span class="member-sprite-wrap">${memberSpriteHtml(m, 'member-sprite')}${memberItemIconHtml(m)}</span><span class="member-name">${highlight(m.speciesZh, query)}</span></button>`,
          )
          .join('')}
      </div>
      <div class="team-actions">
        <button type="button" class="team-expand" data-expand="${escapeHtml(team.id)}">${expanded ? '收起详情 ▴' : '看完整配置（道具 · 特性 · 性格 · 能力点 · 招式） ▾'}</button>
      </div>
      ${expanded ? `<div class="team-detail">${team.members.map((m) => memberDetailHtml(m, query)).join('')}${team.rentalCode ? `<p class="team-copy-count" data-copy-count="${escapeHtml(team.id)}"></p>` : ''}<button type="button" class="secondary team-detail-close" data-expand="${escapeHtml(team.id)}">关闭</button></div>` : ''}
    </article>
  `
}

/**
 * 队伍页状态（v1.3.3：从挂载闭包提升到模块级）。
 * 根因：每次切页签都会重新 mountTeams，视图/筛选/排序/搜索/展开/
 * 分页/来源明细开关全是挂载内局部变量，切走再回来就回到初始状态——
 * 从图鉴详情返回（点“← 返回队伍”或左滑手势）时也一样丢。
 * 提升到模块级后同一会话内状态保留；冷启动模块重新加载，仍从默认
 * 值开始。视图与排序另有 localStorage 记忆，挂载时以它为准。
 */
const PAGE_SIZE = 30
const VIEW_KEY = 'pca:teamsView'
let sourceFilter: SourceFilter = 'all'
let formatFilter: FormatFilter = 'all'
let pickFilter: PickFilter = 'none'
/** 规则筛选（v1.3.5，AG 反馈）：主列表默认 'latest' = 只看最新规则的队伍；
 * 点别的芯片切到指定规则，'all' 看全部规则。两视图各记各的（v1.4.2）：
 * 赛事入口默认 'all'——官方大赛队多是已结束的旧规则（M-C/M-A/M-B），
 * 跟主列表一样默认最新规则会把刚收录的大赛队全藏起来；主列表默认不动。 */
let regulationFilterTeams: string = 'latest'
let regulationFilterTourney: string = 'all'
let view: TeamsView = 'teams'
let tourneyFilter: TourneyFilter = 'all'
let tourneySort: TourneySortKey = 'default'
let sortKey: SortKey = 'default'
let query = ''
let expandedId: string | null = null
let visibleCount = PAGE_SIZE
let statusOpen = false
/** 搜索防抖定时器（v1.2.2）：挂载时清掉上一次的，避免旧挂载的回调
 * 在新挂载上重建列表。 */
let searchTimer: number | undefined

/** 队伍页挂载代次（见 mountTeams 里的说明：el.isConnected 不能当守卫）。 */
let teamsMountSeq = 0

export function mountTeams(el: HTMLElement): void {
  /**
   * 挂载代次（与使用率页同一根因）：闭包状态是各次挂载私有的，loadTeams
   * 是异步的——fetchTeams 回来时若已切走，不能调本挂载的 render()，
   * render() 往 el（#view 本体）里重写整页，会把当前页整页盖掉。
   * el.isConnected 不能当守卫：el 就是 #view，永远连在文档上。
   */
  const myMount = ++teamsMountSeq
  const isCurrentMount = () => myMount === teamsMountSeq && window.location.hash === '#/teams'

  el.innerHTML = `
    <section class="card"><h2>队伍配置</h2><p>正在加载高手队伍……</p></section>
  `

  let allTeams: Team[] = []
  let seedOk = true
  // 视图/筛选/排序/搜索/展开/分页/来源明细开关是模块级状态（v1.3.3），
  // 挂载时不重置；只在下面按需恢复——视图与排序以本地记忆为准，
  // 搜索词被图鉴“看带它的队伍”带过来时覆盖，防抖定时器清掉上一次的。
  try {
    view = localStorage.getItem(VIEW_KEY) === 'tournament' ? 'tournament' : 'teams'
  } catch {
    view = 'teams'
  }
  sortKey = readSortKey()
  window.clearTimeout(searchTimer)
  searchTimer = undefined
  // 从图鉴详情页“看带它的队伍”跳过来时带搜索词（内存一次性传递，刷新即失效）。
  const prefill = consumeTeamsQuery()
  if (prefill) query = prefill
  let favorites = new Set(getFavorites())
  /** 租借码复制次数缓存（teamKey → team_copy_events 行数）：已查过的复用，
   * 列表每次渲染后只补查当前页还没查过的有租借码队伍。 */
  let copyCounts = new Map<string, number>()
  /** 最近一次列表渲染的筛选结果（v1.4.5）：展开/收藏/显示更多直接用它
   * 做单卡局部更新，不再重过滤 1500+ 支队、重建全部可见卡。 */
  let lastFiltered: Team[] = []
  let lastChampId: string | null = null

  /** 列表渲染后批量补读当前页的复制次数并填进卡片：
   * 显示数 = 服务器次数 + 本设备还没同步的次数（v1.3.5，复制统计攒着
   * 批量同步）：复制完立刻 +1、看着是实时的；同步成功后待同步数归零、
   * 批量计数补上，总数不回落、不重复记。读不到（集合不存在、网络不
   * 通）就静默不显示，不报错。 */
  const refreshCopyCounts = (): void => {
    const fillSpans = (): void => {
      for (const s of el.querySelectorAll<HTMLElement>('[data-copy-count]')) {
        const key = s.dataset.copyCount as string
        const server = copyCounts.get(key)
        const pending = getPendingCopyCount(key)
        if (server == null && pending === 0) continue
        s.textContent = `已被复制 ${(server ?? 0) + pending} 次`
      }
    }
    fillSpans()
    const missing = [...el.querySelectorAll<HTMLElement>('[data-copy-count]')]
      .map((s) => s.dataset.copyCount as string)
      .filter((id) => !copyCounts.has(id))
    if (missing.length === 0) return
    void getCopyCounts(missing).then((counts) => {
      for (const k of missing) copyCounts.set(k, counts.get(k) ?? 0)
      fillSpans()
    })
  }

  /** 今日推荐缓存（按日期+盐值）与「换一批」盐值（当天内 sessionStorage 记忆）。 */
  const dateKey = dailyDateKey()
  const saltKey = `pca:daily-salt:${dateKey}`
  let dailySalt = 0
  try {
    dailySalt = Number(sessionStorage.getItem(saltKey) ?? 0) || 0
  } catch {
    /* ignore */
  }
  let dailyCache: { key: string; teams: Team[] } | null = null
  const getDailyPicks = (): Team[] => {
    // 每日推荐从当前规则的精品池里抽（默认最新规则）：规则外的精品队
    // 不进当日批次，否则默认视图里当日推荐会少于 20 支。
    const key = `${dateKey}:${dailySalt}:${effectiveRegulation('teams')}`
    if (dailyCache?.key === key) return dailyCache.teams
    const teams = pickDaily(premiumTeams(viewTeamsList()), dateKey, dailySalt)
    dailyCache = { key, teams }
    return teams
  }

  /** 视图分流（v1.3.2）：主列表只留完整能力点队伍（赛事来源队除外）；
   * 赛事视图只看无能力点的赛事来源队（见 premium.ts 的 TOURNAMENT_SOURCES；
   * 以后再有同类来源加进那个表，这里不用改）。 */
  const matchesView = (t: Team): boolean =>
    view === 'tournament' ? isTournamentTeam(t) : !isTournamentTeam(t)

  /** 赛事子筛选（v1.3.2）：赛事 = 有名次的锦标赛队伍（rank），天梯 = 无名次
   * 的天梯帖（rank 为空；poch 天梯帖本来就没有数字评分，只写段位）。
   * 实测 2026-12-09：rank 的 154 支全是 M-C 锦标赛队，无 rank 的 210 支
   * 全是天梯帖（标题含段位），没有第?名的脏数据。 */
  const matchesTourney = (t: Team): boolean => {
    if (tourneyFilter === 'tourney') return t.rank != null
    if (tourneyFilter === 'ladder') return t.rank == null
    return true
  }

  /** 所有筛选共用的谓词（来源/赛制/推荐/收藏/搜索叠加）。
   * 分层（与空间的计数口径一致）：
   *   view：视图——主列表 / 赛事入口；
   *   tourney：赛事子筛选（只在赛事视图生效）；
   *   base：来源 + 搜索 + 收藏；
   *   pick：精品 / 今日推荐（只在主列表生效）；
   *   format：赛制。 */
  const matchesBase = (t: Team): boolean => {
    if (sourceFilter === 'favorites' && !favorites.has(t.id)) return false
    if (sourceFilter !== 'all' && sourceFilter !== 'favorites' && t.source !== sourceFilter) return false
    return teamMatches(t, query)
  }

  const matchesPick = (t: Team): boolean => {
    if (pickFilter === 'premium' && !isPremium(t)) return false
    if (pickFilter === 'daily' && !getDailyPicks().some((d) => d.id === t.id)) return false
    return true
  }

  const applyFilters = (t: Team): boolean => {
    if (!matchesView(t)) return false
    if (view === 'tournament' && !matchesTourney(t)) return false
    if (!matchesBase(t)) return false
    if (view === 'teams' && !matchesPick(t)) return false
    // 规则筛选（v1.3.5）：默认只看最新规则；'all' 不筛。
    // v1.3.8：有搜索词时放宽到全部规则——搜 "vegas" 要能找到 M-C 的 Pre-Vegas 队；
    // 计数口径（viewTeamsList / 顶部计数）不动，仍按所选规则算；清空搜索即恢复。
    if (query.trim() === '' && !matchesRegulation(t)) return false
    return formatFilter === 'all' || t.format === formatFilter
  }

  /** 某视图当前选中的规则筛选（两视图各记各的，见模块级状态注释）。 */
  const regulationFilterFor = (v: TeamsView): string =>
    v === 'tournament' ? regulationFilterTourney : regulationFilterTeams
  const currentRegulationFilter = (): string => regulationFilterFor(view)

  /** 规则谓词（v1.3.5）：列表与计数口径共用——芯片上的数必须和点开后
   * 的列表一致（精品 50 支但默认只看 M-D 时列表只有 30 支，就不能再写 50）。
   * v1.4.2：可指定按哪个视图的筛选算（顶部两页签计数各按自己视图的默认/
   * 所选规则，赛事页签默认全部规则就写全量，不再被主列表的最新规则压小）。 */
  const matchesRegulation = (t: Team, v: TeamsView = view): boolean => {
    const effReg = effectiveRegulation(v)
    return effReg === 'all' || (t.regulation ?? '') === effReg
  }

  /** 最新规则（v1.3.5）：数据里最大的规则号（M-D > M-C > M-B）；默认只看最新规则。
   * v1.3.7：按 allTeams 引用缓存——之前每次 matchesRegulation 都全量扫一遍，
   * 每支队伍的筛选都要调一次，render 里是 O(n²)（约 8M 次比较、占 prepare
   * 大头）；现在同一批数据只算一次。 */
  let latestRegCache: { teams: Team[]; latest: string } | null = null
  const latestRegulation = (): string => {
    if (latestRegCache?.teams === allTeams) return latestRegCache.latest
    let latest = ''
    for (const t of allTeams) {
      if (t.regulation && t.regulation > latest) latest = t.regulation
    }
    latestRegCache = { teams: allTeams, latest }
    return latest
  }
  /** 某视图当前生效的规则筛选值：'latest' 解析成最新规则，'all' 不筛。 */
  const effectiveRegulation = (v: TeamsView = view): string => {
    const f = regulationFilterFor(v)
    return f === 'latest' ? latestRegulation() : f
  }
  /** 数据里出现过的规则（降序）：切换芯片用。 */
  const availableRegulations = (): string[] => {
    const set = new Set<string>()
    for (const t of allTeams) if (t.regulation) set.add(t.regulation)
    return [...set].sort().reverse()
  }
  /** 规则切换芯片（最新规则单独一颗、标“最新规则”，其余规则各一颗、最后“全部规则”）。 */
  const regulationChipsHtml = (): string => {
    const latest = latestRegulation()
    const chips: Array<{ key: string; label: string }> = [
      { key: 'latest', label: latest ? `最新规则 ${latest}` : '最新规则' },
      ...availableRegulations()
        .filter((r) => r !== latest)
        .map((r) => ({ key: r, label: r })),
      { key: 'all', label: '全部规则' },
    ]
    return chips
      .map(
        (c) =>
          `<button type="button" class="filter-chip ${currentRegulationFilter() === c.key ? 'active' : ''}" data-regulation="${c.key}">${c.label}</button>`,
      )
      .join('')
  }

  const computeCounts = (): Map<SourceFilter, number> => {
    const m = new Map<SourceFilter, number>()
    for (const t of allTeams) {
      m.set(t.source as SourceFilter, (m.get(t.source as SourceFilter) ?? 0) + 1)
      if (favorites.has(t.id)) m.set('favorites', (m.get('favorites') ?? 0) + 1)
    }
    return m
  }

  /** 底部统计行（与空间一致）：各来源「● 友好名：N 队」+ 更新于最新队伍时间。
   * 计数是全量（不受当前筛选影响）；种子加载失败时种子来源标红「拉取失败」。 */
  const STATUS_SOURCE_LABELS: Array<{ key: SourceFilter; label: string }> = [
    { key: 'metapulse', label: '胜率榜 · MetaPulse' },
    { key: 'poch', label: '天梯·赛事 · poch.ms' },
    { key: 'pikalytics', label: '赛事 · Pikalytics' },
    { key: 'limitless', label: '官方大赛 · Limitless' },
    { key: 'victoryroad', label: '官方大赛 · Victory Road' },
    { key: 'pokemonchamp', label: '高分租借 · 口袋训练家图鉴' },
    { key: 'pokefeed', label: '玩家分享 · PokeFeed' },
    { key: 'user', label: '玩家上传' },
  ]

  /** 来源明细更新时间（与状态行同一时间；收起态的开关上也显示它）。 */
  const updatedText = (): string => {
    const times = allTeams
      .map((t) => new Date(t.updatedAt).getTime())
      .filter((n) => Number.isFinite(n) && n > 0)
    return times.length > 0
      ? new Date(Math.max(...times)).toLocaleString('zh-CN', { hour12: false })
      : ''
  }

  const statusHtml = (): string => {
    const counts = computeCounts()
    const src = (k: SourceFilter): number => counts.get(k) ?? 0
    const items = STATUS_SOURCE_LABELS.map(({ key, label }) => {
      const failed = !seedOk && key !== 'user'
      const dot = failed ? '<span style="color:var(--brand)">●</span>' : '<span style="color:var(--success)">●</span>'
      const text = failed ? '拉取失败' : `${src(key)} 队`
      return `<span class="teams-status-item">${dot} ${escapeHtml(label)}：${text}</span>`
    })
    const updated = updatedText()
    return `${items.join('')}${updated ? `<span class="teams-status-item">更新于 ${updated}</span>` : ''}`
  }

  /** 来源明细默认收起（v1.1.4：状态行 5 行占高，收起后工具栏省约 90px，
   * 首屏多露队伍卡片；开关上仍显示更新时间，展开状态会记住）。 */
  const STATUS_OPEN_KEY = 'pca:teamsStatusOpen'
  try {
    statusOpen = localStorage.getItem(STATUS_OPEN_KEY) === '1'
  } catch {
    /* ignore */
  }

  /** 胜率榜的默认排序：MetaPulse 榜按胜率降序（胜率并列按对局数降序，
   * 沿用 sortTeams 的 winRate 逻辑）；用户显式选了其他排序时按用户选择。
   * 其他来源的“默认”仍保持 fetchTeams 原顺序。 */
  const effectiveSortKey = (): SortKey =>
    sourceFilter === 'metapulse' && sortKey === 'default' ? 'winRate' : sortKey

  /** 当前筛选列表的胜率冠军（胜率最高，胜率并列对局数最多）：
   * 只在按胜率排序时用于贴“当前胜率第一”徽标；按对局/玩家在用
   * 排序时不贴（排第一的未必是胜率最高的）。 */
  const winRateChampionId = (list: Team[], effSort: SortKey): string | null => {
    if (effSort !== 'winRate') return null
    let best: Team | null = null
    for (const t of list) {
      if (t.winRate == null) continue
      if (
        !best ||
        t.winRate > (best.winRate ?? -1) ||
        (t.winRate === best.winRate && (t.battles ?? -1) > (best.battles ?? -1))
      ) {
        best = t
      }
    }
    return best?.id ?? null
  }

  /** 当前筛选 + 排序后的列表、生效排序、胜率冠军 id（供 render 与
   * renderListOnly 共用）。胜率榜上显示的名次 = 当前排序下的位置
   * （1-based），而不是种子里的 MetaPulse 原名次（那是站内顺序，
   * 40% 胜率的队伍会顶着 #1——正是用户报的 bug）。
   * 赛事视图不贴胜率冠军徽标（赛事队没有胜率数据）。 */
  const prepareList = (): { filtered: Team[]; effSort: SortKey; champId: string | null } => {
    const filtered0 = allTeams.filter(applyFilters)
    if (view === 'tournament') {
      return {
        filtered: sortTourneyTeams(filtered0, tourneySort),
        effSort: 'default',
        champId: null,
      }
    }
    const effSort = effectiveSortKey()
    const filtered = sortTeams(filtered0, effSort)
    return { filtered, effSort, champId: winRateChampionId(filtered, effSort) }
  }

  /** 当前视图生效的排序键（工具栏排序组的高亮用；赛事视图用赛事排序）。 */
  const currentSortKey = (): string => (view === 'tournament' ? tourneySort : effectiveSortKey())

  /** 视图口径计数（v1.3.2）：顶部赛制计数、精品计数、收藏计数只按当前
   * 视图 + 赛制算，与搜索/来源/推荐筛选无关——筛空了也不再全显 0，
   * 看着像没数据。来源明细行的各来源队数本来就是全量口径，不动。
   * （v1.3.5）规则筛选是视图层面的默认状态，也进计数口径：默认 M-D 时
   * 精品芯片写 30 而不是 50，否则芯片数和点开后的列表对不上。 */
  const viewTeamsList = (): Team[] => allTeams.filter(matchesView).filter((t) => matchesRegulation(t))
  const viewFormatCounts = (): { all: number; double: number; single: number } => {
    const list = viewTeamsList()
    const double = list.filter((t) => t.format === 'double').length
    return { all: list.length, double, single: list.length - double }
  }
  const viewPremiumCount = (): number => viewTeamsList().filter(isPremium).length
  const viewFavoritesCount = (): number => viewTeamsList().filter((t) => favorites.has(t.id)).length
  const tourneyCounts = (): { all: number; tourney: number; ladder: number } => {
    const list = viewTeamsList()
    const tourney = list.filter((t) => t.rank != null).length
    return { all: list.length, tourney, ladder: list.length - tourney }
  }

  /** 空状态（v1.3.2）：写清是哪层筛空的，别笼统说“暂无符合条件的队伍”。 */
  const emptyStateHtml = (): string => {
    // 视图本身没数据（任何规则都没有）才说没数据；某个规则下没队时
    // 走下面的筛选分支，别说成“赛事里还没有队伍”。
    if (allTeams.filter(matchesView).length === 0) {
      return view === 'tournament'
        ? '<section class="card"><p>赛事里还没有队伍。赛事队伍每天早上同步，稍后再来看看。</p></section>'
        : '<section class="card"><p>暂无队伍数据，请检查网络后刷新重试。</p></section>'
    }
    if (query.trim()) {
      return `<section class="card"><p>没有找到与「${escapeHtml(query.trim())}」相关的队伍，换个关键词试试。</p></section>`
    }
    const filterActive =
      sourceFilter !== 'all' ||
      pickFilter !== 'none' ||
      formatFilter !== 'all' ||
      currentRegulationFilter() !== (view === 'tournament' ? 'all' : 'latest') ||
      (view === 'tournament' && tourneyFilter !== 'all')
    if (filterActive) {
      return '<section class="card"><p>当前筛选下暂无队伍，换个规则、来源、赛制或类型试试。</p></section>'
    }
    return '<section class="card"><p>暂无符合条件的队伍。</p></section>'
  }

  /** 只同步工具栏状态（v1.3.2）：筛选/排序/收藏点按后只改芯片高亮、
   * 计数与“换一批”显隐，不重建整个工具栏——搜索框不丢焦点，也不重复建 DOM。
   * 计数只按视图口径算（见 viewFormatCounts 等），筛选变了也不动。 */
  const syncToolbar = () => {
    const fc = viewFormatCounts()
    const tc = tourneyCounts()
    const teamsViewCount = allTeams.filter((t) => !isTournamentTeam(t) && matchesRegulation(t, 'teams')).length
    const setCount = (key: string, value: number) => {
      const span = el.querySelector(`[data-count="${key}"]`)
      if (span) span.textContent = String(value)
    }
    setCount('view-teams', teamsViewCount)
    setCount('view-tournament', allTeams.filter((t) => isTournamentTeam(t) && matchesRegulation(t, 'tournament')).length)
    setCount('format-all', fc.all)
    setCount('format-double', fc.double)
    setCount('format-single', fc.single)
    setCount('tourney-all', tc.all)
    setCount('tourney-tourney', tc.tourney)
    setCount('tourney-ladder', tc.ladder)
    setCount('premium', viewPremiumCount())
    setCount('favorites', viewFavoritesCount())
    const sortKeyNow = currentSortKey()
    el.querySelectorAll<HTMLElement>('[data-view]').forEach((b) => {
      b.classList.toggle('active', b.dataset.view === view)
    })
    el.querySelectorAll<HTMLElement>('[data-format]').forEach((b) => {
      b.classList.toggle('active', b.dataset.format === formatFilter)
    })
    el.querySelectorAll<HTMLElement>('[data-source]').forEach((b) => {
      b.classList.toggle('active', b.dataset.source === sourceFilter)
    })
    el.querySelectorAll<HTMLElement>('[data-pick]').forEach((b) => {
      b.classList.toggle('active', b.dataset.pick === pickFilter)
    })
    el.querySelectorAll<HTMLElement>('[data-sort]').forEach((b) => {
      b.classList.toggle('active', b.dataset.sort === sortKeyNow)
    })
    el.querySelectorAll<HTMLElement>('[data-regulation]').forEach((b) => {
      b.classList.toggle('active', b.dataset.regulation === currentRegulationFilter())
    })
    el.querySelectorAll<HTMLElement>('[data-tourney]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tourney === tourneyFilter)
    })
    const reshuffle = el.querySelector<HTMLElement>('[data-reshuffle]')
    if (reshuffle) reshuffle.hidden = pickFilter !== 'daily'
  }

  const render = () => {
    const updated = updatedText()
    // v1.3.7：计数一次扫完——之前 viewFormatCounts / tourneyCounts /
    // viewPremiumCount / viewFavoritesCount 各全量 filter 一遍，外加两遍
    // 视图计数，render 里 6 遍全量扫描；现在视图列表一遍、两视图计数一遍。
    const viewList = viewTeamsList()
    let doubleCount = 0
    let premCount = 0
    let favCount = 0
    let tourneyCount = 0
    for (const t of viewList) {
      if (t.format === 'double') doubleCount++
      if (isPremium(t)) premCount++
      if (favorites.has(t.id)) favCount++
      if (t.rank != null) tourneyCount++
    }
    const fc = { all: viewList.length, double: doubleCount, single: viewList.length - doubleCount }
    const tc = { all: viewList.length, tourney: tourneyCount, ladder: viewList.length - tourneyCount }
    let teamsViewCount = 0
    let tourneyViewCount = 0
    for (const t of allTeams) {
      // 两页签计数各按自己视图的规则筛选（赛事默认全部规则写全量）。
      if (isTournamentTeam(t)) {
        if (matchesRegulation(t, 'tournament')) tourneyViewCount++
      } else if (matchesRegulation(t, 'teams')) teamsViewCount++
    }
    const { filtered, effSort, champId } = prepareList()
    lastFiltered = filtered
    lastChampId = champId
    el.innerHTML = `
      <section class="card teams-toolbar">
        <div class="teams-segmented teams-segmented--2col" role="group" aria-label="队伍视图">
          <button type="button" class="filter-chip ${view === 'teams' ? 'active' : ''}" data-view="teams">队伍<span class="teams-count" data-count="view-teams">${teamsViewCount}</span></button>
          <button type="button" class="filter-chip ${view === 'tournament' ? 'active' : ''}" data-view="tournament">赛事<span class="teams-count" data-count="view-tournament">${tourneyViewCount}</span></button>
        </div>
        <div class="teams-segmented" role="group" aria-label="赛制">
          ${(['all', 'double', 'single'] as FormatFilter[])
            .map(
              (f) =>
                `<button type="button" class="filter-chip ${formatFilter === f ? 'active' : ''}" data-format="${f}">${
                  f === 'all' ? '全部对战' : f === 'double' ? '双打' : '单打'
                }<span class="teams-count" data-count="format-${f}">${f === 'all' ? fc.all : f === 'double' ? fc.double : fc.single}</span></button>`,
            )
            .join('')}
        </div>
        <div class="teams-toolbar-row">
          <input type="search" class="teams-search" placeholder="${view === 'tournament' ? '搜宝可梦 / 赛事名 / 选手' : '搜宝可梦 / 道具 / 招式'}" value="${escapeHtml(query)}" aria-label="搜索队伍" />
          <button type="button" class="teams-refresh" data-refresh>↻ 刷新</button>
        </div>
        <div class="filter-group" role="group" aria-label="规则筛选">
          ${regulationChipsHtml()}
        </div>
        <div class="teams-filters">
          ${
            view === 'teams'
              ? `<div class="filter-group" role="group" aria-label="数据来源筛选">
            ${SOURCE_FILTERS.map(
              (s) =>
                `<button type="button" class="filter-chip ${sourceFilter === s.key ? 'active' : ''}" data-source="${s.key}">${s.label}</button>`,
            ).join('')}
            <button type="button" class="filter-chip fav ${sourceFilter === 'favorites' ? 'active' : ''}" data-source="favorites" aria-label="只看收藏的队伍">★ 收藏<span class="teams-count" data-count="favorites">${favCount}</span></button>
            <button type="button" class="filter-chip ${pickFilter === 'premium' ? 'active' : ''}" data-pick="premium" aria-label="只看精品队伍">精品<span class="teams-count" data-count="premium">${premCount}</span></button>
            <button type="button" class="filter-chip ${pickFilter === 'daily' ? 'active' : ''}" data-pick="daily" aria-label="只看今日推荐队伍，${dailyDateLabel(dateKey)}">今日推荐</button>
            <span class="teams-daily-date">${dailyDateLabel(dateKey)}</span>
            <button type="button" class="teams-reshuffle" data-reshuffle aria-label="换一批今日推荐队伍" ${pickFilter === 'daily' ? '' : 'hidden'}>↻ 换一批</button>
          </div>
          <div class="filter-group" role="group" aria-label="排序">
            ${SORT_OPTIONS.map(
              (s) =>
                `<button type="button" class="filter-chip ${effSort === s.key ? 'active' : ''}" data-sort="${s.key}">${s.label}</button>`,
            ).join('')}
          </div>`
              : `<div class="filter-group" role="group" aria-label="赛事类型筛选">
            ${TOURNEY_FILTERS.map(
              (s) =>
                `<button type="button" class="filter-chip ${tourneyFilter === s.key ? 'active' : ''}" data-tourney="${s.key}">${s.label}<span class="teams-count" data-count="tourney-${s.key}">${tc[s.key]}</span></button>`,
            ).join('')}
            <button type="button" class="filter-chip fav ${sourceFilter === 'favorites' ? 'active' : ''}" data-source="favorites" aria-label="只看收藏的队伍">★ 收藏<span class="teams-count" data-count="favorites">${favCount}</span></button>
          </div>
          <div class="filter-group" role="group" aria-label="排序">
            ${TOURNEY_SORT_OPTIONS.map(
              (s) =>
                `<button type="button" class="filter-chip ${tourneySort === s.key ? 'active' : ''}" data-sort="${s.key}">${s.label}</button>`,
            ).join('')}
          </div>`
          }
        </div>
        <button type="button" class="teams-upload"><span class="teams-upload-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4"/><path d="M12 4L7 9"/><path d="M12 4l5 5"/><path d="M4 20h16"/></svg></span><span class="teams-upload-text"><span class="teams-upload-title">上传我的队伍</span><span class="teams-upload-sub">逐只填写或粘贴配置，公开发布</span></span><svg class="teams-upload-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
        ${!seedOk ? '<p class="teams-warn">种子数据加载失败，仅显示玩家上传的队伍。请检查网络后刷新重试。</p>' : ''}
        <div class="teams-status-wrap">
          <button type="button" class="teams-status-toggle" data-status-toggle aria-expanded="${statusOpen ? 'true' : 'false'}">来源明细${updated ? ` · 更新于 ${updated}` : ''} ${statusOpen ? '▴' : '▾'}</button>
          <p class="teams-status" ${statusOpen ? '' : 'hidden'}>${statusHtml()}</p>
        </div>
      </section>
      <div class="teams-list">
        ${filtered.length === 0
          ? emptyStateHtml()
          : filtered
              .slice(0, visibleCount)
              .map((t, i) =>
                teamCardHtml(t, query, expandedId === t.id, favorites.has(t.id), {
                  displayRank: sourceFilter === 'metapulse' ? i + 1 : undefined,
                  top1: champId === t.id,
                }),
              )
              .join('')}
        ${filtered.length > visibleCount ? `<button type="button" class="teams-more" data-show-more>显示更多（还剩 ${filtered.length - visibleCount} 支）</button>` : ''}
      </div>
    `

    const searchInput = el.querySelector('.teams-search') as HTMLInputElement
    bindComposingSearch(searchInput, (q) => {
      window.clearTimeout(searchTimer)
      searchTimer = window.setTimeout(() => {
        query = q
        visibleCount = PAGE_SIZE
        renderListOnly()
      }, 200)
    })

    // 来源明细收起/展开（不整页重绘，只翻开关与状态行；选择会记住）。
    el.querySelector('[data-status-toggle]')?.addEventListener('click', () => {
      statusOpen = !statusOpen
      try {
        localStorage.setItem(STATUS_OPEN_KEY, statusOpen ? '1' : '0')
      } catch {
        /* ignore */
      }
      const btn = el.querySelector('[data-status-toggle]') as HTMLButtonElement | null
      const p = el.querySelector('.teams-status') as HTMLElement | null
      if (btn) {
        btn.setAttribute('aria-expanded', statusOpen ? 'true' : 'false')
        btn.textContent = `来源明细${updated ? ` · 更新于 ${updated}` : ''} ${statusOpen ? '▴' : '▾'}`
      }
      if (p) p.hidden = !statusOpen
    })

    el.querySelector('.teams-upload')?.addEventListener('click', () => {
      mountUpload(el, {
        onDone: () => mountTeams(el),
        onCancel: () => mountTeams(el),
      })
    })

    el.querySelector('[data-refresh]')?.addEventListener('click', () => {
      void loadTeams(true)
    })

    el.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = (btn as HTMLElement).dataset.view as TeamsView
        if (next === view) return
        view = next
        try {
          localStorage.setItem(VIEW_KEY, view)
        } catch {
          /* ignore */
        }
        // 切视图时各视图的筛选互不带过去（精品/今日推荐只在主列表生效）。
        sourceFilter = 'all'
        pickFilter = 'none'
        tourneyFilter = 'all'
        tourneySort = 'default'
        visibleCount = PAGE_SIZE
        expandedId = null
        render()
      })
    })
    el.querySelectorAll('[data-format]').forEach((btn) => {
      btn.addEventListener('click', () => {
        formatFilter = (btn as HTMLElement).dataset.format as FormatFilter
        visibleCount = PAGE_SIZE
        syncToolbar()
        renderListOnly()
      })
    })
    el.querySelectorAll('[data-regulation]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextRegulation = (btn as HTMLElement).dataset.regulation as string
        if (view === 'tournament') regulationFilterTourney = nextRegulation
        else regulationFilterTeams = nextRegulation
        visibleCount = PAGE_SIZE
        syncToolbar()
        renderListOnly()
      })
    })
    el.querySelectorAll('[data-source]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = (btn as HTMLElement).dataset.source as SourceFilter
        // 点已选中的来源项取消回全部（v1.3.2）。
        sourceFilter = sourceFilter === next ? 'all' : next
        visibleCount = PAGE_SIZE
        syncToolbar()
        renderListOnly()
      })
    })
    el.querySelectorAll('[data-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = (btn as HTMLElement).dataset.pick as PickFilter
        pickFilter = pickFilter === next ? 'none' : next
        visibleCount = PAGE_SIZE
        syncToolbar()
        renderListOnly()
      })
    })
    el.querySelectorAll('[data-tourney]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = (btn as HTMLElement).dataset.tourney as TourneyFilter
        // 点已选中的类型取消回全部（与来源项同一规则）。
        tourneyFilter = tourneyFilter === next ? 'all' : next
        visibleCount = PAGE_SIZE
        syncToolbar()
        renderListOnly()
      })
    })
    el.querySelectorAll('[data-sort]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = (btn as HTMLElement).dataset.sort as string
        if (view === 'tournament') {
          tourneySort = next as TourneySortKey
        } else {
          sortKey = next as SortKey
          try {
            localStorage.setItem(SORT_KEY, sortKey)
          } catch {
            /* ignore */
          }
        }
        visibleCount = PAGE_SIZE
        syncToolbar()
        renderListOnly()
      })
    })
    el.querySelector('[data-reshuffle]')?.addEventListener('click', () => {
      dailySalt++
      try {
        sessionStorage.setItem(saltKey, String(dailySalt))
      } catch {
        /* ignore */
      }
      dailyCache = null
      visibleCount = PAGE_SIZE
      syncToolbar()
      renderListOnly()
    })

    bindListEvents()
  }

  /** 只重绘列表（搜索输入时保持输入框焦点）。状态行是全量统计，与筛选无关，不用重绘。 */
  const renderListOnly = () => {
    const list = el.querySelector('.teams-list')
    if (!list) return
    const { filtered, champId } = prepareList()
    lastFiltered = filtered
    lastChampId = champId
    list.innerHTML =
      filtered.length === 0
        ? emptyStateHtml()
        : filtered
            .slice(0, visibleCount)
            .map((t, i) =>
              teamCardHtml(t, query, expandedId === t.id, favorites.has(t.id), {
                displayRank: sourceFilter === 'metapulse' ? i + 1 : undefined,
                top1: champId === t.id,
              }),
            )
            .join('') +
          (filtered.length > visibleCount
            ? `<button type="button" class="teams-more" data-show-more>显示更多（还剩 ${filtered.length - visibleCount} 支）</button>`
            : '')
    bindListEvents()
    // 无种子立绘的成员（如玩家上传的旧队伍、立绘表里没有的形态）按需补图。
    void fillPendingTeamSprites(el)
  }

  /** 单卡展开/收起局部更新（v1.4.5）：只动这一张卡的详情块与按钮文字。 */
  const setCardExpanded = (card: HTMLElement, team: Team, expand: boolean): void => {
    const btn = card.querySelector('.team-expand')
    if (btn) {
      btn.textContent = expand
        ? '收起详情 ▴'
        : '看完整配置（道具 · 特性 · 性格 · 能力点 · 招式） ▾'
    }
    card.querySelector('.team-detail')?.remove()
    if (!expand) return
    const div = document.createElement('div')
    div.className = 'team-detail'
    div.innerHTML = `${team.members.map((m) => memberDetailHtml(m, query)).join('')}${team.rentalCode ? `<p class="team-copy-count" data-copy-count="${escapeHtml(team.id)}"></p>` : ''}<button type="button" class="secondary team-detail-close" data-expand="${escapeHtml(team.id)}">关闭</button>`
    card.appendChild(div)
    bindCardEvents(div)
    refreshCopyCounts()
  }

  const bindListEvents = () => {
    el.querySelector('[data-show-more]')?.addEventListener('click', (e) => {
      // 显示更多只追加下一页卡片（v1.4.5），不重建已显示的卡。
      const moreBtn = e.currentTarget as HTMLElement
      const list = el.querySelector('.teams-list')
      if (!list || lastFiltered.length === 0) {
        visibleCount += PAGE_SIZE
        renderListOnly()
        return
      }
      const start = visibleCount
      visibleCount += PAGE_SIZE
      const slice = lastFiltered.slice(start, visibleCount)
      moreBtn.insertAdjacentHTML(
        'beforebegin',
        slice
          .map((t, j) =>
            teamCardHtml(t, query, expandedId === t.id, favorites.has(t.id), {
              displayRank: sourceFilter === 'metapulse' ? start + j + 1 : undefined,
              top1: lastChampId === t.id,
            }),
          )
          .join(''),
      )
      const cards = [...list.querySelectorAll<HTMLElement>('[data-team-id]')].slice(-slice.length)
      cards.forEach((c) => bindCardEvents(c))
      if (lastFiltered.length > visibleCount) {
        moreBtn.textContent = `显示更多（还剩 ${lastFiltered.length - visibleCount} 支）`
      } else {
        moreBtn.remove()
      }
      void fillPendingTeamSprites(el)
      refreshCopyCounts()
    })
    bindCardEvents(el)
    // 列表每次渲染后补读当前页的复制次数（有缓存的不再请求）。
    refreshCopyCounts()
  }

  /** 给一个范围内的卡片绑事件（整列表 / 新追加的卡 / 新展开的详情块共用）。 */
  const bindCardEvents = (scope: HTMLElement) => {
    // 点队员头像 / 名字跳图鉴详情页（卡片队员行与展开后的队员详情块都一样）。
    // 招式 chips 不绑跳转，保持现状。
    scope.querySelectorAll('[data-jump-species]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const b = btn as HTMLElement
        const target = await resolveDexTarget(
          b.dataset.jumpSpecies ?? '',
          b.dataset.jumpForm || undefined,
        )
        if (!target) return
        const card = b.closest('[data-team-id]') as HTMLElement | null
        const teamId = card?.dataset.teamId ?? ''
        requestDexJump({
          speciesSlug: target.speciesSlug,
          formKey: target.formKey,
          from: 'teams',
          returnTo: { teamId, expanded: expandedId === teamId, scrollY: window.scrollY },
        })
        navigateTo('#/dex')
      })
    })
    scope.querySelectorAll('[data-expand]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = (btn as HTMLElement).dataset.expand as string
        const prevId = expandedId
        expandedId = prevId === id ? null : id
        // 只动被点卡与此前展开卡（v1.4.5），不重过滤、不重建整列表。
        if (prevId && prevId !== id) {
          const prevCard = el.querySelector<HTMLElement>(
            `[data-team-id="${CSS.escape(prevId)}"]`,
          )
          const prevTeam = lastFiltered.find((t) => t.id === prevId)
          if (prevCard && prevTeam) setCardExpanded(prevCard, prevTeam, false)
        }
        const card = (btn as HTMLElement).closest<HTMLElement>('[data-team-id]')
        const team = lastFiltered.find((t) => t.id === id) ?? allTeams.find((t) => t.id === id)
        if (card && team) setCardExpanded(card, team, expandedId === id)
        else renderListOnly()
      })
    })
    scope.querySelectorAll('[data-fav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = (btn as HTMLElement).dataset.fav as string
        favorites = new Set(toggleFavorite(id))
        const fav = favorites.has(id)
        // 星标局部更新（v1.4.5）：只改这一颗星与工具栏收藏计数，
        // 不重过滤 1500+ 支队、不重建全部可见卡。
        const b = btn as HTMLElement
        b.classList.toggle('fav-active', fav)
        b.textContent = fav ? '★' : '☆'
        const team = lastFiltered.find((t) => t.id === id) ?? allTeams.find((t) => t.id === id)
        if (team && matchesView(team) && matchesRegulation(team)) {
          const span = el.querySelector('[data-count="favorites"]')
          if (span) span.textContent = String(Number(span.textContent ?? 0) + (fav ? 1 : -1))
        }
        // 收藏视图里取消收藏：这张卡应消失。后面还有未显示的卡要补位时
        // 回落列表重渲染，否则直接摘掉这一张。
        if (sourceFilter === 'favorites' && !fav) {
          if (expandedId === id) expandedId = null
          if (el.querySelector('[data-show-more]')) {
            renderListOnly()
          } else {
            lastFiltered = lastFiltered.filter((t) => t.id !== id)
            b.closest('[data-team-id]')?.remove()
            if (lastFiltered.length === 0) renderListOnly()
          }
        }
      })
    })
    scope.querySelectorAll('[data-copy]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const code = (btn as HTMLElement).dataset.copy as string
        const teamId = (btn as HTMLElement).dataset.team as string
        const done = () => {
          const b = btn as HTMLButtonElement
          b.textContent = '已复制'
          window.setTimeout(() => {
            b.textContent = '复制'
          }, 1500)
          // 组队码复制统计：只进本地队列、攒着批量同步，不影响复制本身与提示
          logRentalCodeCopy(teamId, code)
          // 本地先 +1：服务器次数 + 本设备还没同步的次数，立刻显示、看着
          // 是实时的。注意不改 copyCounts 缓存（它是服务器数）：同步成功
          // 后待同步数归零、批量计数补上，总数不回落、不重复记。
          // v1.3.6：同一队伍的计数可能出现两处（卡片头 + 展开详情），都更新。
          const spans = el.querySelectorAll<HTMLElement>(
            `[data-copy-count="${CSS.escape(teamId)}"]`,
          )
          for (const span of spans) {
            const server = copyCounts.get(teamId)
            const pending = getPendingCopyCount(teamId)
            if (server != null || pending > 0) {
              span.textContent = `已被复制 ${(server ?? 0) + pending} 次`
            }
          }
        }
        try {
          await navigator.clipboard.writeText(code)
          done()
        } catch {
          const ta = document.createElement('textarea')
          ta.value = code
          document.body.appendChild(ta)
          ta.select()
          try {
            document.execCommand('copy')
            done()
          } catch {
            // 复制失败时保持原样，用户可手动长按复制
          }
          document.body.removeChild(ta)
        }
      })
    })
  }

  const loadTeams = async (isRefresh = false): Promise<void> => {
    try {
      const { teams, status } = await fetchTeams()
      // 已切走（比如点了跳图鉴）：别碰页面，旧挂载的状态也不写。
      if (!isCurrentMount()) return
      allTeams = teams
      seedOk = status.source !== 'unavailable'
      // 从图鉴详情页返回：先消费回跳信息、把分页展开到目标队伍，
      // 再一次渲染（之前是 render 后再 renderListOnly，同一批卡片建两遍，
      // 返回时主线程多堵一次）。展开状态也恢复，不要回到列表顶部。
      const ret = consumeTeamsReturn()
      let retIdx = -1
      if (ret) {
        const { filtered } = prepareList()
        retIdx = filtered.findIndex((t) => t.id === ret.teamId)
        if (retIdx >= 0) {
          visibleCount = Math.max(visibleCount, Math.ceil((retIdx + 1) / PAGE_SIZE) * PAGE_SIZE)
          if (ret.expanded) expandedId = ret.teamId
        }
      }
      render()
      // render 只建页面骨架，列表无图成员的补图原来由 renderListOnly 做，
      // 这里同样补一次（不重复建卡片）。
      void fillPendingTeamSprites(el)
      if (ret && retIdx >= 0) {
        // 精确恢复跳走时的 scrollY（不是居中到卡片）。屏外卡片的
        // content-visibility 估算高度会在渲染后变成真实高度，scrollHeight
        // 变化时重定位，直到连续两帧稳定（最多 40 帧，避免无限循环）。
        const y = ret.scrollY
        let lastH = -1
        let stable = 0
        let frames = 0
        const tick = () => {
          if (!isCurrentMount()) return
          frames++
          const h = document.documentElement.scrollHeight
          if (h === lastH) stable++
          else {
            stable = 0
            lastH = h
          }
          window.scrollTo(0, y)
          if (stable < 2 && frames < 40) requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }
    } catch {
      // 已切走：别碰页面。
      if (!isCurrentMount()) return
      if (!isRefresh) {
        el.innerHTML = `
        <section class="card">
          <h2>队伍配置</h2>
          <p>队伍数据加载失败，请检查网络后刷新重试。</p>
        </section>
      `
      }
    }
  }

  void loadTeams()
  // 队伍立绘后台预取（v1.3.3）：首屏渲染完、空闲时把立绘与回落图拉进
  // SW 图片缓存，下次离线打开也有图；不阻塞首屏、不打进包里。
  void prefetchTeamSprites()
}
