/**
 * 宝冠军招式池（M-D，reg-md），数据来自 HoopaDex 导出。
 * 种子由 scripts/gen-champions-learnsets.mjs 从 willhoop/hoopadex 的
 * app/champions-learnsets.json 生成（导出本身由 Showdown Champions mod 数据生成，
 * 按规则钉死提交并对照官方补丁说明核对过；见生成脚本注释）。
 * 白皮书规则：导出里没有的招式当“未知”处理、不能当不可学。
 * UNKNOWN_CHAMPIONS_MOVES 就是导出里缺失的那几招——运行时遇到它们不贴标签。
 */
import championsLearnsetsUrl from '../data/seed/champions-learnsets.json?url'

export interface ChampionsLearnsets {
  generatedAt: string
  source: string
  sourcePath: string
  sourceCommit: string
  sourceCommitDate: string
  regulation: string
  speciesCount: number
  pairs: number
  unknownMoves: string[]
  species: Record<string, string[]>
}

/** 导出里缺失、按白皮书规则当“未知”处理的招式（key 口径同 championsMoveKey）。 */
export const UNKNOWN_CHAMPIONS_MOVES: ReadonlySet<string> = new Set(['spore', 'softboiled', 'powershift', 'struggle'])

let cache: Promise<ChampionsLearnsets | null> | null = null

export function loadChampionsLearnsets(): Promise<ChampionsLearnsets | null> {
  if (!cache) {
    cache = (async () => {
      try {
        const res = await fetch(championsLearnsetsUrl)
        if (!res.ok) return null
        const data = (await res.json()) as ChampionsLearnsets
        if (!data || typeof data.species !== 'object') return null
        return data
      } catch {
        return null
      }
    })()
  }
  return cache
}

let movesCache: Map<string, ReadonlySet<string>> | null = null

/** 取一只宝可梦在宝冠军里能学的招式 key 集合；种子未加载或物种不在导出里返回 undefined。 */
export async function getChampionsMoves(sid: string): Promise<ReadonlySet<string> | undefined> {
  const data = await loadChampionsLearnsets()
  if (!data) return undefined
  if (!movesCache) {
    movesCache = new Map(Object.entries(data.species).map(([s, moves]) => [s, new Set(moves)]))
  }
  return movesCache.get(sid)
}

/** 招式英文展示名 -> 导出 key：小写、去掉空格与标点（如 Acid Spray -> acidspray）。 */
export function championsMoveKey(moveEn: string): string {
  return moveEn.toLowerCase().replace(/[^a-z0-9]/g, '')
}

/** 物种英文名（slug 口径）-> 导出 sid：去掉连字符等标点；HoopaDex 的两个特殊 sid 单独处理。 */
export function championsSidFromSpecies(speciesSlug: string): string {
  if (speciesSlug === 'farfetchd') return 'farfetchu2019d'
  if (speciesSlug === 'sirfetchd') return 'sirfetchu2019d'
  return speciesSlug.toLowerCase().replace(/[^a-z0-9]/g, '')
}

/**
 * 当前形态在导出里的 sid。
 * - 导出只按物种/形态分行：地区形态、形态名（如 arcanine-hisui、lycanroc-dusk）
 *   各自有一行，先按形态名查；
 * - 超级进化与小形态（多龙巴鲁托的三种体型共用一行、甲贺忍蛙-羁绊与普通忍蛙共用
 *   一行）没有独立行，用基础物种的招式表；
 * - 默认形态（形态名即物种名）直接用物种 sid；
 * - 其它非常规形态不猜：返回 null，调用方保持现状不分流。
 */
export function championsSidFor(formKey: string, speciesSlug: string, isMega: boolean, isSubForm: boolean): string | null {
  const baseSid = championsSidFromSpecies(speciesSlug)
  if (formKey === speciesSlug) return baseSid
  if (isMega || isSubForm) return baseSid
  const suffix = formKey.startsWith(`${speciesSlug}-`) ? formKey.slice(speciesSlug.length + 1) : ''
  if (!suffix) return null
  // 默认形态：形态名是物种名 + 一个默认后缀（如 tatsugiri-curly），
  // 导出里没有独立行，用基础物种 sid。
  if (DEFAULT_FORM_SUFFIXES.has(suffix)) return baseSid
  return `${baseSid}-${suffix.replace(/[^a-z0-9]/g, '')}`
}

/**
 * 默认形态的后缀：形态名 = 物种名 + 该后缀时，导出里没有独立行。
 * （PokeAPI 里这些是默认形态；其它形态如 hisui、dusk、paldea-aqua 在导出里有独立行。）
 */
export const DEFAULT_FORM_SUFFIXES: ReadonlySet<string> = new Set([
  'curly', 'plant', 'red-striped', 'standard', 'male', 'amped', 'green-plumage',
  'zero', 'two-segment', 'single-strike', 'normal', 'altered', 'land', 'incarnate',
  'solo', 'red-meteor', 'disguised', 'ice', 'full-belly', '50', 'average', 'baile',
  'midday', 'teal-mask',
  // v1.3.9：以下形态在导出里也没有独立行，与基础物种共用一行——不加的话
  // championsSidFor 会算出一个池子里没有的 sid，分流直接失效（图鉴只显示
  // 未分流的“习得表（主系列）”）。核对过导出：这些后缀都没有独立行。
  // 米立龙：'curly' 已在上面，补 'droopy' / 'stretchy'。
  'droopy', 'stretchy',
  // 甲贺忍蛙-羁绊与普通忍蛙共用一行。
  'bond',
  // 噬沙堡爷：三只/四只家庭共用一行。
  'three', 'four',
  // 南瓜怪人尺寸形态共用一行（'average' 已在上面）。
  'large', 'small', 'super',
  // 怒鹦哥羽色形态共用一行（'green-plumage' 已在上面）。
  'blue-plumage', 'yellow-plumage', 'white-plumage',
  // 彩粉蝶花纹形态共用一行（20 种花纹，PokeAPI 形式名即花纹名）。
  'archipelago', 'continental', 'elegant', 'fancy', 'garden', 'high-plains',
  'icy-snow', 'jungle', 'marine', 'meadow', 'modern', 'monsoon', 'ocean',
  'polar', 'river', 'sandstorm', 'savanna', 'sun', 'tundra', 'poke-ball',
])

export interface PartitionedLearnset<T extends { moveEn: string } = { moveEn: string }> {
  /** 宝冠军能学的招式（按原顺序） */
  champions: T[]
  /** 宝冠军学不了、但主系列能学的招式 */
  nonChampions: T[]
  /** 导出里没有、按白皮书规则当“未知”处理的招式 */
  unknown: T[]
}

/**
 * 把主系列习得表按宝冠军招式池切成三组。同一招式在不同习得方式里出现多次时
 * 只保留第一次出现（习得表按属性分组渲染时重复出现是旧显示问题，分流时顺带去重）。
 * champions 为空（物种不在导出里）时返回 null，调用方保持现状不分流。
 */
export function partitionLearnset<T extends { moveEn: string }>(entries: T[], championsMoves: ReadonlySet<string> | undefined): PartitionedLearnset<T> | null {
  if (!championsMoves) return null
  const out: PartitionedLearnset<T> = { champions: [], nonChampions: [], unknown: [] }
  const seen = new Set<string>()
  for (const e of entries) {
    const key = championsMoveKey(e.moveEn)
    if (seen.has(key)) continue
    seen.add(key)
    if (UNKNOWN_CHAMPIONS_MOVES.has(key)) {
      out.unknown.push(e)
    } else if (championsMoves.has(key)) {
      out.champions.push(e)
    } else {
      out.nonChampions.push(e)
    }
  }
  return out
}
