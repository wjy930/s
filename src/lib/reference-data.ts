/**
 * 常用资料静态数据 — 属性相克 / 性格 / 能力等级 / 优先度 / 状态 / 天气 / 场地 / 规则速记。
 * 全部为第九世代标准规则。属性相克以 18 个标准属性为准（无 Stellar）。
 *
 * 招式合法性说明（重要）：
 * - CHAMPIONS_CORE_MOVES 是手工整理的「核心招式参考表」，约 130 个在公开
 *   对战数据中常见的招式。界面上只能标注为「核心表收录」，绝不能写成
 *   「宝冠军可学」——本站未逐一在游戏内验证，表中没有的招式不代表不可学。
 * - 更强的验证来自运行时：pokeapi.ts 的 fetchChampionsMoves() 会拉取
 *   championsbattledata.com 的当前赛季实战数据（该宝可梦前 10 招式），
 *   出现在其中的招式可标注「M{当前赛季} 实战出现」。
 */

export interface TypeInfo {
  en: string
  zh: string
  /** 属性图标：OP.GG 宝冠军字形 SVG，已下载到本地 public/icons/types/（v1.1.4）：
   * 同源文件，SW 壳缓存安装时预取，不走网络、不依赖 CDN，安卓上秒出。
   * 只有 18 个标准属性有图标；暗影 shadow、星晶 stellar 没有图标文件。 */
  icon: string
}

/** 本地属性图标（public/icons/types/，与 TYPES 的 18 个标准属性一一对应）。 */
const LOCAL_TYPE_ICON = (t: string): string => `icons/types/${t}.svg`

/** 取某属性的本地图标地址；没有本地图标的属性（暗影、星晶）返回 null，
 * 调用方不要发请求（OP.GG 上也没有 shadow.svg，发了只会报错）。 */
export function typeIconUrl(typeEn: string): string | null {
  return TYPES.some((t) => t.en === typeEn) ? LOCAL_TYPE_ICON(typeEn) : null
}

export const TYPES: TypeInfo[] = [
  { en: 'normal', zh: '一般', icon: LOCAL_TYPE_ICON('normal') },
  { en: 'fire', zh: '火', icon: LOCAL_TYPE_ICON('fire') },
  { en: 'water', zh: '水', icon: LOCAL_TYPE_ICON('water') },
  { en: 'electric', zh: '电', icon: LOCAL_TYPE_ICON('electric') },
  { en: 'grass', zh: '草', icon: LOCAL_TYPE_ICON('grass') },
  { en: 'ice', zh: '冰', icon: LOCAL_TYPE_ICON('ice') },
  { en: 'fighting', zh: '格斗', icon: LOCAL_TYPE_ICON('fighting') },
  { en: 'poison', zh: '毒', icon: LOCAL_TYPE_ICON('poison') },
  { en: 'ground', zh: '地面', icon: LOCAL_TYPE_ICON('ground') },
  { en: 'flying', zh: '飞行', icon: LOCAL_TYPE_ICON('flying') },
  { en: 'psychic', zh: '超能力', icon: LOCAL_TYPE_ICON('psychic') },
  { en: 'bug', zh: '虫', icon: LOCAL_TYPE_ICON('bug') },
  { en: 'rock', zh: '岩石', icon: LOCAL_TYPE_ICON('rock') },
  { en: 'ghost', zh: '幽灵', icon: LOCAL_TYPE_ICON('ghost') },
  { en: 'dragon', zh: '龙', icon: LOCAL_TYPE_ICON('dragon') },
  { en: 'dark', zh: '恶', icon: LOCAL_TYPE_ICON('dark') },
  { en: 'steel', zh: '钢', icon: LOCAL_TYPE_ICON('steel') },
  { en: 'fairy', zh: '妖精', icon: LOCAL_TYPE_ICON('fairy') },
]

export const TYPE_ZH: Record<string, string> = Object.fromEntries(
  TYPES.map((t) => [t.en, t.zh]),
)

/**
 * 属性色（与空间一致的官方属性色，用于相克表图标圆底与汇总徽章）。
 * 所有选择格常驻属性色（用户明确要求）；TYPE_GREY 仅作汇总徽章
 * 未知属性的回退色（#8d99a6）。
 */
/**
 * 属性色板：宝冠军色板（2026-12-05 从 OP.GG 宝冠军站 op.gg/pokemon-champions/types
 * 实测提取：每色与对应属性图标的 background-color 逐一核对，每个属性只对应
 * 唯一一色）。OP.GG 属性图标 SVG 本身就是宝冠军字形（全是白色 fill，颜色全靠
 * 底盘），所以只换这张色板，所有用到 TYPE_COLORS 的地方（相克表选择器、矩阵
 * 行列头、三组克制汇总、弱点/抗性/免疫 chips、属性徽标）都会跟着变。
 * 注意：这不是正传第九世代色板（飞行在宝冠军里是浅蓝 #95c9ff，不是紫色）。
 */
export const TYPE_COLORS: Record<string, string> = {
  normal: '#999999',
  fire: '#ff612c',
  water: '#2992ff',
  electric: '#ffdb00',
  grass: '#42bf24',
  ice: '#42d8ff',
  fighting: '#ffa202',
  poison: '#994dcf',
  ground: '#ab7939',
  flying: '#95c9ff',
  psychic: '#ff637f',
  bug: '#9fa424',
  rock: '#bcb889',
  ghost: '#6e4570',
  dragon: '#5462d6',
  dark: '#4f4747',
  steel: '#6aaed3',
  fairy: '#ffb1ff',
}

export const TYPE_GREY = '#8d99a6'

/**
 * 属性徽标深色（药丸左半图标底盘）：宝冠军色板每色加深一档，
 * 白色字形图标贴在上面，与右半属性色底盘区分（参考图样式，v1.1.3）。
 */
export const TYPE_COLORS_DARK: Record<string, string> = {
  normal: '#737373',
  fire: '#d14e1e',
  water: '#1473d6',
  electric: '#c9a800',
  grass: '#2f8f18',
  ice: '#17a9d1',
  fighting: '#d98200',
  poison: '#7a37a6',
  ground: '#8a5f2b',
  flying: '#5f9fe0',
  psychic: '#e04367',
  bug: '#7c811c',
  rock: '#a29d68',
  ghost: '#553356',
  dragon: '#3f4cb3',
  dark: '#383232',
  steel: '#4d8fb8',
  fairy: '#d97ad9',
}

function escAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/**
 * 属性徽标（圆角药丸，参考图样式，全 App 统一）：
 * 左半白色属性图标（深色底盘）+ 右半白色中文属性名（属性色底盘），
 * 整个药丸就是徽标，药丸外不再套框、加底色。图标加载失败时左半隐藏，
 * 只剩名字段（仍是药丸，不出破图）。
 * mult：弱点/抗性组用的倍率（如 ×2），以纯文字跟在药丸后面。
 */
export function typePillHtml(typeEn: string, mult?: number): string {
  const zh = TYPE_ZH[typeEn] ?? typeEn
  const bg = TYPE_COLORS[typeEn] ?? '#888888'
  const dark = TYPE_COLORS_DARK[typeEn] ?? '#666666'
  // 有本地图标才放 <img>（18 个标准属性）；没有的（暗影、星晶）只显示名字、
  // 不发请求（以前会去 OP.GG 拉不存在的 shadow.svg，触发 ORB 报错）。
  const iconUrl = typeIconUrl(typeEn)
  const ico = iconUrl
    ? `<span class="type-pill-ico"><img src="${iconUrl}" width="12" height="12" alt="" loading="lazy" decoding="async" onerror="this.parentElement.style.display='none'"></span>`
    : ''
  return `<span class="type-pill" style="--tc:${bg};--tcd:${dark}">${ico}<span class="type-pill-name">${escAttr(zh)}</span></span>${mult !== undefined ? `<span class="type-pill-mult">×${mult}</span>` : ''}`
}

export const TYPE_EN_LIST: string[] = TYPES.map((t) => t.en)

/** 攻击方属性 → 2 倍 / 0.5 倍 / 无效的防守方属性（第九世代标准相克表）。 */
const SUPER: Record<string, string[]> = {
  normal: [],
  fire: ['bug', 'steel', 'grass', 'ice'],
  water: ['ground', 'rock', 'fire'],
  electric: ['flying', 'water'],
  grass: ['ground', 'rock', 'water'],
  ice: ['flying', 'ground', 'grass', 'dragon'],
  fighting: ['normal', 'rock', 'steel', 'ice', 'dark'],
  poison: ['grass', 'fairy'],
  ground: ['poison', 'rock', 'steel', 'fire', 'electric'],
  flying: ['fighting', 'bug', 'grass'],
  psychic: ['fighting', 'poison'],
  bug: ['grass', 'psychic', 'dark'],
  rock: ['flying', 'bug', 'fire', 'ice'],
  ghost: ['ghost', 'psychic'],
  dragon: ['dragon'],
  dark: ['ghost', 'psychic'],
  steel: ['rock', 'ice', 'fairy'],
  fairy: ['fighting', 'dragon', 'dark'],
}

const NOT_VERY: Record<string, string[]> = {
  normal: ['rock', 'steel'],
  fire: ['rock', 'fire', 'water', 'dragon'],
  water: ['water', 'grass', 'dragon'],
  electric: ['grass', 'electric', 'dragon'],
  grass: ['flying', 'poison', 'bug', 'steel', 'fire', 'grass', 'dragon'],
  ice: ['steel', 'fire', 'water', 'ice'],
  fighting: ['flying', 'poison', 'bug', 'psychic', 'fairy'],
  poison: ['poison', 'ground', 'rock', 'ghost'],
  ground: ['bug', 'grass'],
  flying: ['rock', 'steel', 'electric'],
  psychic: ['steel', 'psychic'],
  bug: ['fighting', 'flying', 'poison', 'ghost', 'steel', 'fire', 'fairy'],
  rock: ['fighting', 'ground', 'steel'],
  ghost: ['dark'],
  dragon: ['steel'],
  dark: ['fighting', 'dark', 'fairy'],
  steel: ['steel', 'fire', 'water', 'electric'],
  fairy: ['poison', 'steel', 'fire'],
}

const NO_EFFECT: Record<string, string[]> = {
  normal: ['ghost'],
  fire: [],
  water: [],
  electric: ['ground'],
  grass: [],
  ice: [],
  fighting: ['ghost'],
  poison: ['steel'],
  ground: ['flying'],
  flying: [],
  psychic: ['dark'],
  bug: [],
  rock: [],
  ghost: ['normal'],
  dragon: ['fairy'],
  dark: [],
  steel: [],
  fairy: [],
}

/** 完整 18×18 相克表：TYPE_CHART[攻击][防守] = 倍率。 */
export const TYPE_CHART: Record<string, Record<string, number>> = {}
for (const atk of TYPE_EN_LIST) {
  TYPE_CHART[atk] = {}
  for (const def of TYPE_EN_LIST) {
    let m = 1
    if (SUPER[atk]?.includes(def)) m = 2
    else if (NOT_VERY[atk]?.includes(def)) m = 0.5
    else if (NO_EFFECT[atk]?.includes(def)) m = 0
    TYPE_CHART[atk][def] = m
  }
}

/** 单属性攻击对（至多双属性）防守方的总倍率。 */
export function typeEffectiveness(
  attackType: string,
  defenderTypes: string[],
): number {
  let m = 1
  for (const def of defenderTypes) {
    m *= TYPE_CHART[attackType]?.[def] ?? 1
  }
  return m
}

/* ------------------------------------------------------------------ */
/* 性格                                                                  */
/* ------------------------------------------------------------------ */

export interface NatureInfo {
  en: string
  zh: string
  /** 提升的能力（hp 除外），无则为 null（中性性格）。 */
  plus: string | null
  minus: string | null
}

export const NATURES: NatureInfo[] = [
  { en: 'Hardy', zh: '勤奋', plus: null, minus: null },
  { en: 'Lonely', zh: '怕寂寞', plus: 'atk', minus: 'def' },
  { en: 'Brave', zh: '勇敢', plus: 'atk', minus: 'spe' },
  { en: 'Adamant', zh: '固执', plus: 'atk', minus: 'spa' },
  { en: 'Naughty', zh: '顽皮', plus: 'atk', minus: 'spd' },
  { en: 'Bold', zh: '大胆', plus: 'def', minus: 'atk' },
  { en: 'Docile', zh: '坦率', plus: null, minus: null },
  { en: 'Relaxed', zh: '悠闲', plus: 'def', minus: 'spe' },
  { en: 'Impish', zh: '淘气', plus: 'def', minus: 'spa' },
  { en: 'Lax', zh: '乐天', plus: 'def', minus: 'spd' },
  { en: 'Timid', zh: '胆小', plus: 'spe', minus: 'atk' },
  { en: 'Hasty', zh: '急躁', plus: 'spe', minus: 'def' },
  { en: 'Serious', zh: '认真', plus: null, minus: null },
  { en: 'Jolly', zh: '爽朗', plus: 'spe', minus: 'spa' },
  { en: 'Naive', zh: '天真', plus: 'spe', minus: 'spd' },
  { en: 'Modest', zh: '内敛', plus: 'spa', minus: 'atk' },
  { en: 'Mild', zh: '慢吞吞', plus: 'spa', minus: 'def' },
  { en: 'Quiet', zh: '冷静', plus: 'spa', minus: 'spe' },
  { en: 'Bashful', zh: '害羞', plus: null, minus: null },
  { en: 'Rash', zh: '马虎', plus: 'spa', minus: 'spd' },
  { en: 'Calm', zh: '温和', plus: 'spd', minus: 'atk' },
  { en: 'Gentle', zh: '温顺', plus: 'spd', minus: 'def' },
  { en: 'Sassy', zh: '自大', plus: 'spd', minus: 'spe' },
  { en: 'Careful', zh: '慎重', plus: 'spd', minus: 'spa' },
  { en: 'Quirky', zh: '浮躁', plus: null, minus: null },
]

export const NATURE_MAP: Record<string, NatureInfo> = Object.fromEntries(
  NATURES.map((n) => [n.en, n]),
)

/* ------------------------------------------------------------------ */
/* 能力等级 / 优先度 / 异常状态 / 天气 / 场地                              */
/* ------------------------------------------------------------------ */

/** 能力等级 -6…+6 对攻击/防御/特攻/特防/速度的倍率（向下取整在计算器里做）。 */
export const STAT_STAGE_MULT: Record<number, number> = {
  '-6': 2 / 8,
  '-5': 2 / 7,
  '-4': 2 / 6,
  '-3': 2 / 5,
  '-2': 2 / 4,
  '-1': 2 / 3,
  '0': 1,
  '1': 3 / 2,
  '2': 4 / 2,
  '3': 5 / 2,
  '4': 6 / 2,
  '5': 7 / 2,
  '6': 8 / 2,
}

/** 命中率 / 闪避率等级倍率。 */
export const ACC_STAGE_MULT: Record<number, number> = {
  '-6': 3 / 9,
  '-5': 3 / 8,
  '-4': 3 / 7,
  '-3': 3 / 6,
  '-2': 3 / 5,
  '-1': 3 / 4,
  '0': 1,
  '1': 4 / 3,
  '2': 5 / 3,
  '3': 6 / 3,
  '4': 7 / 3,
  '5': 8 / 3,
  '6': 9 / 3,
}

/** PokeAPI 能力名 → 中文（招式 stat_changes / 特性数值共用）。
 * 注意：与 calc.ts 的 STAT_ZH（atk/def/spa/spd/spe 短键）不同，这里是
 * PokeAPI 的长 slug。 */
export const POKE_STAT_ZH: Record<string, string> = {
  attack: '攻击',
  defense: '防御',
  'special-attack': '特攻',
  'special-defense': '特防',
  speed: '速度',
  accuracy: '命中率',
  evasion: '闪避率',
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b)
}

/** 能力等级倍率（分数形式）：攻击/防御/特攻/特防/速度用 (2+n)/2 体系，
 * 命中率/闪避率用 (3+n)/3 体系（与 STAT_STAGE_MULT / ACC_STAGE_MULT 一致）。 */
function stageFraction(stat: string, change: number): [number, number] {
  if (change === 0) return [1, 1]
  if (stat === 'accuracy' || stat === 'evasion') {
    return change > 0 ? [3 + change, 3] : [3, 3 - change]
  }
  return change > 0 ? [2 + change, 2] : [2, 2 - change]
}

/** 能力等级倍率文字：+1 级 ×1.5、+2 级 ×2、+3 级 ×2.5、-1 级 ×2/3、
 * -2 级 ×1/2；命中率/闪避率 +1 级 ×4/3、-1 级 ×3/4。 */
export function stageMultiplierText(stat: string, change: number): string {
  let [num, den] = stageFraction(stat, change)
  const g = gcd(num, den)
  num /= g
  den /= g
  if (den === 1) return `×${num}`
  // 3/2、5/2、7/2 写成 ×1.5、×2.5、×3.5；其余写分数（×2/3、×1/2、×4/3）。
  if (den === 2 && num > 2 && num % 2 === 1) return `×${num / den}`
  return `×${num}/${den}`
}

/** 能力变化数值行：如“攻击 +2 级（×2）”“速度 -1 级（×2/3）”。 */
export function formatStatChange(stat: string, change: number): string {
  const zh = POKE_STAT_ZH[stat] ?? stat
  const sign = change > 0 ? '+' : ''
  return `${zh} ${sign}${change} 级（${stageMultiplierText(stat, change)}）`
}

/** 数值行 HTML（详情卡说明文字下方；没有返回空串）。
 * 招式用 formatStatChange 生成行，特性用 ability-stat-changes.ts 的手核表。 */
export function statLinesHtml(lines: string[]): string {
  if (!lines || lines.length === 0) return ''
  return `<div class="dex-stat-lines">${lines.map((l) => `<div>${l}</div>`).join('')}</div>`
}

export interface PriorityRow {
  priority: number
  movesZh: string
  note: string
}

/** 招式优先度（第九世代）。同优先度内按速度决定出手顺序。 */
export const PRIORITY_TABLE: PriorityRow[] = [
  { priority: 5, movesZh: '帮助', note: '让队友本回合招式威力 ×1.5' },
  { priority: 4, movesZh: '守住 / 看穿 / 屏障类 / 广域防守 / 快速防守', note: '先制防御类招式' },
  { priority: 3, movesZh: '击掌奇袭', note: '仅出场首回合可用' },
  { priority: 2, movesZh: '神速 / 交换场地 / 看我嘛 / 愤怒粉 / 迎头一击', note: '迎头一击仅首回合可用' },
  { priority: 1, movesZh: '电光一闪 / 水流喷射 / 子弹拳 / 影子偷袭 / 冰砾 / 真空波 / 突袭', note: '突袭仅对手用攻击招式时成功' },
  { priority: 0, movesZh: '绝大多数招式', note: '按速度决定顺序' },
  { priority: -1, movesZh: '延后（雪崩 / 报复）', note: '受到伤害后威力翻倍' },
  { priority: -3, movesZh: '吸取拳', note: '蓄力后攻击' },
  { priority: -4, movesZh: '雪崩 / 报复', note: '受到伤害后威力翻倍的先制度 -4 招式' },
  { priority: -5, movesZh: '咒术 / 掉包', note: '咒术（非幽灵系为攻击+防御提升）；掉包交换双方道具' },
  { priority: -6, movesZh: '吼叫 / 吹飞', note: '强制对手换下场' },
  { priority: -7, movesZh: '戏法空间', note: '5 回合内速度慢的先出手' },
]

export interface StatusRow {
  nameZh: string
  nameEn: string
  effect: string
}

export const STATUS_TABLE: StatusRow[] = [
  { nameZh: '灼伤', nameEn: 'Burn', effect: '物理招式威力 ×0.5；每回合结束损失最大 HP 的 1/16' },
  { nameZh: '中毒', nameEn: 'Poison', effect: '每回合结束损失最大 HP 的 1/8' },
  { nameZh: '剧毒', nameEn: 'Badly Poisoned', effect: '每回合损失量递增（1/16、2/16、3/16……）' },
  { nameZh: '麻痹', nameEn: 'Paralysis', effect: '速度 ×0.5；每回合 12.5% 无法行动（宝冠军口径，主系列为 25%）' },
  { nameZh: '睡眠', nameEn: 'Sleep', effect: '第 1 回合无法行动，第 2 回合 33.3% 醒来，第 3 回合必定醒来（宝冠军口径）；睡着时可用梦话、打鼾' },
  { nameZh: '冰冻', nameEn: 'Freeze', effect: '无法行动；每次尝试行动 25% 解冻，第 3 回合必定解冻（宝冠军口径）；受到火属性招式攻击或使用火属性招式时也会解冻' },
  { nameZh: '混乱', nameEn: 'Confusion', effect: '1–4 回合，33% 概率攻击自己（威力 40 的无属性物理招式）' },
  { nameZh: '着迷', nameEn: 'Infatuation', effect: '50% 概率无法行动；换下场或对手离场后解除' },
  { nameZh: '畏缩', nameEn: 'Flinch', effect: '本回合无法行动；仅当对手后出手且招式带畏缩效果时触发' },
  { nameZh: '咒术（幽灵系）', nameEn: 'Curse', effect: '每回合损失最大 HP 的 1/4；换下场后解除' },
]

export interface WeatherRow {
  nameZh: string
  nameEn: string
  effect: string
  note: string
}

/**
 * 天气名称注意：「大晴天」是招式名，不是天气名。
 * 天气统一叫 晴天 / 雨天 / 沙暴 / 雪天；原始天气另列。
 */
export const WEATHER_TABLE: WeatherRow[] = [
  {
    nameZh: '晴天',
    nameEn: 'Harsh Sunlight / Sunny Day',
    effect: '火属性招式威力 ×1.5，水属性 ×0.5；日光束无需蓄力；太阳之力等特性触发',
    note: '由大晴天招式、干旱特性等引发，持续 5 回合（炽热岩石 8 回合）',
  },
  {
    nameZh: '雨天',
    nameEn: 'Rain',
    effect: '水属性招式威力 ×1.5，火属性 ×0.5；打雷、暴风必定命中；太阳之力等特性失效',
    note: '由求雨招式、降雨特性等引发，持续 5 回合（潮湿岩石 8 回合）',
  },
  {
    nameZh: '沙暴',
    nameEn: 'Sandstorm',
    effect: '岩石属性宝可梦特防 ×1.5；钢 / 岩石 / 地面属性以外每回合损失最大 HP 的 1/16',
    note: '由沙暴招式、扬沙特性等引发；太阳光束等不受影响',
  },
  {
    nameZh: '雪天',
    nameEn: 'Snow',
    effect: '冰属性宝可梦防御 ×1.5；冰雹伤害机制已改为雪天（第九世代）',
    note: '由雪景招式、降雪特性等引发；暴风雪在雪天必定命中',
  },
]

export const PRIMAL_WEATHER_TABLE: WeatherRow[] = [
  {
    nameZh: '大日照',
    nameEn: 'Extremely Harsh Sunlight',
    effect: '水属性招式完全无效；火属性招式威力 ×1.5',
    note: '原始固拉多的终结之地特性引发的原始天气，不会被普通天气覆盖',
  },
  {
    nameZh: '大雨',
    nameEn: 'Heavy Rain',
    effect: '火属性招式完全无效；水属性招式威力 ×1.5',
    note: '原始盖欧卡的始源之海特性引发的原始天气',
  },
  {
    nameZh: '乱流',
    nameEn: 'Strong Winds',
    effect: '飞行属性宝可梦不受效果绝佳的招式克制影响（无视弱点）',
    note: '原始烈空坐的气闸特性引发的原始天气；离场即消失',
  },
]

export interface TerrainRow {
  nameZh: string
  nameEn: string
  effect: string
}

export const TERRAIN_TABLE: TerrainRow[] = [
  { nameZh: '电气场地', nameEn: 'Electric Terrain', effect: '地面上的宝可梦电属性招式威力 ×1.3，且不会陷入睡眠' },
  { nameZh: '青草场地', nameEn: 'Grassy Terrain', effect: '地面上的宝可梦草属性招式威力 ×1.3，每回合恢复最大 HP 的 1/16；地震等招式威力 ×0.5' },
  { nameZh: '薄雾场地', nameEn: 'Misty Terrain', effect: '地面上的宝可梦不会陷入异常状态；龙属性招式威力 ×0.5' },
  { nameZh: '精神场地', nameEn: 'Psychic Terrain', effect: '地面上的宝可梦超能力招式威力 ×1.3，且不会受到优先度招式攻击' },
]

export interface RuleRow {
  title: string
  body: string
}

/**
 * 宝冠军规则速记：赛季号按调用方传入的当前赛季生成（M10 来了自动变）；
 * 规则（M-D）是另一回事，只在确认后才改，绝不随赛季号自动改。
 */
export function buildChampionsRules(seasonNum: number): RuleRow[] {
  return [
    { title: '等级', body: '对战统一按 50 级计算（宝可梦实际等级高于 50 级时下调，低于时不变）。' },
    { title: '能力点数', body: '每项 0–32 点，六项合计 66 点；无个体值。HP = 种族值 + 75 + 点数；其他 = (种族值 + 20 + 点数) × 性格修正（1.1 / 0.9 / 1）。' },
    { title: '赛季 / 规则', body: `当前赛季 M${seasonNum}，规则 M-D（规则与禁赛名单以游戏内公告为准）。` },
    { title: '超级进化', body: '每场对战至多一只宝可梦可以超级进化；超级进化后种族值、属性、特性按 Mega 形态计算。' },
    { title: '排位形式', body: '排位以双打为主，另有单打；使用率数据来自 Pokémon HOME 官方排位数据。' },
    { title: '习得表', body: '图鉴习得表按宝冠军招式池分流：池内宝可梦分“宝冠军可学 / 不可学”，未进宝冠军的只列主系列习得表并标注；招式合法性请以游戏内为准。' },
  ]
}

/* ------------------------------------------------------------------ */
/* 计算器用道具                                                          */
/* ------------------------------------------------------------------ */

export interface HeldItemInfo {
  en: string
  zh: string
  /** 计算器里的作用类别。 */
  kind:
    | 'none'
    | 'damage-mult' // 伤害倍率（如生命宝珠）
    | 'atk-mult' // 攻击类倍率（讲究头带）
    | 'spa-mult'
    | 'spe-mult'
    | 'spd-mult' // 突击背心
    | 'def-mult' // 进化奇石（仅未进化）
    | 'other'
  mult: number
  desc: string
  /** 非宝冠军池内道具：只为计算器保留老存档值，资料页不列。 */
  legacyOnly?: boolean
}

export const HELD_ITEMS: HeldItemInfo[] = [
  { en: '', zh: '无道具', kind: 'none', mult: 1, desc: '—' },
  { en: 'Life Orb', zh: '生命宝珠', kind: 'damage-mult', mult: 1.3, desc: '招式威力 ×1.3，每次攻击后损失最大 HP 的 1/10' },
  { en: 'Choice Band', zh: '讲究头带', kind: 'atk-mult', mult: 1.5, desc: '物攻 ×1.5，只能使用同一个招式' },
  { en: 'Choice Specs', zh: '讲究眼镜', kind: 'spa-mult', mult: 1.5, desc: '特攻 ×1.5，只能使用同一个招式' },
  { en: 'Choice Scarf', zh: '讲究围巾', kind: 'spe-mult', mult: 1.5, desc: '速度 ×1.5，只能使用同一个招式' },
  { en: 'Assault Vest', zh: '突击背心', kind: 'spd-mult', mult: 1.5, desc: '特防 ×1.5，只能使用攻击招式' },
  { en: 'Eviolite', zh: '进化奇石', kind: 'def-mult', mult: 1.5, desc: '未进化的宝可梦防御、特防 ×1.5', legacyOnly: true },
  { en: 'Expert Belt', zh: '达人带', kind: 'damage-mult', mult: 1.2, desc: '效果绝佳时招式威力 ×1.2（计算器按效果绝佳时估算）' },
  { en: 'Muscle Band', zh: '力量头带', kind: 'damage-mult', mult: 1.1, desc: '物理招式威力 ×1.1' },
  { en: 'Wise Glasses', zh: '博识眼镜', kind: 'damage-mult', mult: 1.1, desc: '特殊招式威力 ×1.1' },
  { en: 'Focus Sash', zh: '气势披带', kind: 'other', mult: 1, desc: '满 HP 时受到致命伤害保留 1 点 HP' },
  { en: 'Leftovers', zh: '吃剩的东西', kind: 'other', mult: 1, desc: '每回合恢复最大 HP 的 1/16' },
  { en: 'Rocky Helmet', zh: '凸凸头盔', kind: 'other', mult: 1, desc: '受到接触类招式攻击时，对手损失最大 HP 的 1/6' },
  { en: 'Weakness Policy', zh: '弱点保险', kind: 'other', mult: 1, desc: '受到效果绝佳招式攻击时，攻击、特攻各 +2 级' },
  { en: 'Light Clay', zh: '光之黏土', kind: 'other', mult: 1, desc: '光墙、反射壁持续时间延长至 8 回合' },
  { en: 'Safety Goggles', zh: '防尘护目镜', kind: 'other', mult: 1, desc: '不受天气伤害与粉末类招式影响', legacyOnly: true },
  { en: 'Mental Herb', zh: '心灵香草', kind: 'other', mult: 1, desc: '一次性解除挑衅、着迷、再来一次等状态' },
  { en: 'Sitrus Berry', zh: '文柚果', kind: 'other', mult: 1, desc: 'HP 低于一半时恢复最大 HP 的 1/4' },
]

/* ------------------------------------------------------------------ */
/* 核心招式参考表（手工整理）                                            */
/* ------------------------------------------------------------------ */

export interface CoreMove {
  en: string
  zh: string
}

export const CHAMPIONS_CORE_MOVES: CoreMove[] = [
  { en: 'Protect', zh: '守住' },
  { en: 'Fake Out', zh: '击掌奇袭' },
  { en: 'Follow Me', zh: '看我嘛' },
  { en: 'Rage Powder', zh: '愤怒粉' },
  { en: 'Tailwind', zh: '顺风' },
  { en: 'Trick Room', zh: '戏法空间' },
  { en: 'Wide Guard', zh: '广域防守' },
  { en: 'Helping Hand', zh: '帮助' },
  { en: 'Ally Switch', zh: '交换场地' },
  { en: 'Taunt', zh: '挑衅' },
  { en: 'Encore', zh: '再来一次' },
  { en: 'Will-O-Wisp', zh: '鬼火' },
  { en: 'Thunder Wave', zh: '电磁波' },
  { en: 'Toxic', zh: '剧毒' },
  { en: 'Spore', zh: '蘑菇孢子' },
  { en: 'Sleep Powder', zh: '催眠粉' },
  { en: 'Yawn', zh: '哈欠' },
  { en: 'Leech Seed', zh: '寄生种子' },
  { en: 'Substitute', zh: '替身' },
  { en: 'Swords Dance', zh: '剑舞' },
  { en: 'Nasty Plot', zh: '诡计' },
  { en: 'Dragon Dance', zh: '龙之舞' },
  { en: 'Calm Mind', zh: '冥想' },
  { en: 'Bulk Up', zh: '健美' },
  { en: 'Quiver Dance', zh: '蝶舞' },
  { en: 'Agility', zh: '高速移动' },
  { en: 'Iron Defense', zh: '铁壁' },
  { en: 'Shell Smash', zh: '破壳' },
  { en: 'Belly Drum', zh: '腹鼓' },
  { en: 'Shift Gear', zh: '换挡' },
  { en: 'Recover', zh: '自我再生' },
  { en: 'Roost', zh: '羽栖' },
  { en: 'Slack Off', zh: '偷懒' },
  { en: 'Synthesis', zh: '光合作用' },
  { en: 'Moonlight', zh: '月光' },
  { en: 'Morning Sun', zh: '晨光' },
  { en: 'Wish', zh: '祈愿' },
  { en: 'Pollen Puff', zh: '花粉团' },
  { en: 'Draining Kiss', zh: '吸取之吻' },
  { en: 'Giga Drain', zh: '终极吸取' },
  { en: 'Leech Life', zh: '汲取' },
  { en: 'Drain Punch', zh: '吸取拳' },
  { en: 'Horn Leech', zh: '木角' },
  { en: 'Wood Hammer', zh: '木槌' },
  { en: 'Grassy Glide', zh: '青草滑梯' },
  { en: 'Leaf Blade', zh: '叶刃' },
  { en: 'Power Whip', zh: '强力鞭打' },
  { en: 'Seed Bomb', zh: '种子炸弹' },
  { en: 'Energy Ball', zh: '能量球' },
  { en: 'Leaf Storm', zh: '飞叶风暴' },
  { en: 'Solar Beam', zh: '日光束' },
  { en: 'Grass Knot', zh: '打草结' },
  { en: 'Bullet Seed', zh: '种子机关枪' },
  { en: 'Flare Blitz', zh: '闪焰冲锋' },
  { en: 'Fire Blast', zh: '大字爆炎' },
  { en: 'Flamethrower', zh: '喷射火焰' },
  { en: 'Fire Punch', zh: '火焰拳' },
  { en: 'Heat Wave', zh: '热风' },
  { en: 'Overheat', zh: '过热' },
  { en: 'Lava Plume', zh: '喷烟' },
  { en: 'Flame Charge', zh: '蓄能焰袭' },
  { en: 'Hydro Pump', zh: '水炮' },
  { en: 'Surf', zh: '冲浪' },
  { en: 'Scald', zh: '热水' },
  { en: 'Waterfall', zh: '攀瀑' },
  { en: 'Liquidation', zh: '水流裂破' },
  { en: 'Aqua Jet', zh: '水流喷射' },
  { en: 'Flip Turn', zh: '快速折返' },
  { en: 'Muddy Water', zh: '浊流' },
  { en: 'Origin Pulse', zh: '根源波动' },
  { en: 'Thunderbolt', zh: '十万伏特' },
  { en: 'Thunder', zh: '打雷' },
  { en: 'Volt Switch', zh: '伏特替换' },
  { en: 'Wild Charge', zh: '疯狂伏特' },
  { en: 'Thunder Punch', zh: '雷电拳' },
  { en: 'Electroweb', zh: '电网' },
  { en: 'Discharge', zh: '放电' },
  { en: 'Ice Beam', zh: '冰冻光束' },
  { en: 'Blizzard', zh: '暴风雪' },
  { en: 'Ice Punch', zh: '冰冻拳' },
  { en: 'Icicle Crash', zh: '冰柱坠击' },
  { en: 'Ice Shard', zh: '冰砾' },
  { en: 'Freeze-Dry', zh: '冷冻干燥' },
  { en: 'Triple Axel', zh: '三旋击' },
  { en: 'Icicle Spear', zh: '冰锥' },
  { en: 'Earthquake', zh: '地震' },
  { en: 'Earth Power', zh: '大地之力' },
  { en: 'High Horsepower', zh: '十万马力' },
  { en: 'Bulldoze', zh: '重踏' },
  { en: 'Drill Run', zh: '直冲钻' },
  { en: 'Stomping Tantrum', zh: '跺脚' },
  { en: 'Close Combat', zh: '近身战' },
  { en: 'Brick Break', zh: '劈瓦' },
  { en: 'Low Kick', zh: '踢倒' },
  { en: 'Superpower', zh: '蛮力' },
  { en: 'Body Press', zh: '扑击' },
  { en: 'Focus Blast', zh: '真气弹' },
  { en: 'Aura Sphere', zh: '波导弹' },
  { en: 'Vacuum Wave', zh: '真空波' },
  { en: 'Mach Punch', zh: '音速拳' },
  { en: 'Brave Bird', zh: '勇鸟猛攻' },
  { en: 'Hurricane', zh: '暴风' },
  { en: 'Air Slash', zh: '空气之刃' },
  { en: 'Acrobatics', zh: '杂技' },
  { en: 'Dual Wingbeat', zh: '双翼' },
  { en: 'Drill Peck', zh: '啄钻' },
  { en: 'Psychic', zh: '精神强念' },
  { en: 'Psyshock', zh: '精神冲击' },
  { en: 'Zen Headbutt', zh: '意念头锤' },
  { en: 'Expanding Force', zh: '广域战力' },
  { en: 'Stored Power', zh: '辅助力量' },
  { en: 'Trick', zh: '戏法' },
  { en: 'Light Screen', zh: '光墙' },
  { en: 'Reflect', zh: '反射壁' },
  { en: 'Shadow Ball', zh: '暗影球' },
  { en: 'Shadow Claw', zh: '暗影爪' },
  { en: 'Shadow Sneak', zh: '影子偷袭' },
  { en: 'Phantom Force', zh: '潜灵奇袭' },
  { en: 'Poltergeist', zh: '灵骚' },
  { en: 'Draco Meteor', zh: '流星群' },
  { en: 'Dragon Claw', zh: '龙爪' },
  { en: 'Dragon Pulse', zh: '龙之波动' },
  { en: 'Outrage', zh: '逆鳞' },
  { en: 'Dragon Darts', zh: '龙箭' },
  { en: 'Dragon Tail', zh: '龙尾' },
  { en: 'Crunch', zh: '咬碎' },
  { en: 'Knock Off', zh: '拍落' },
  { en: 'Sucker Punch', zh: '突袭' },
  { en: 'Throat Chop', zh: '深渊突刺' },
  { en: 'Dark Pulse', zh: '恶之波动' },
  { en: 'Foul Play', zh: '移花接木' },
  { en: 'Lash Out', zh: '泄愤' },
  { en: 'Iron Head', zh: '铁头' },
  { en: 'Flash Cannon', zh: '加农光炮' },
  { en: 'Steel Beam', zh: '铁蹄光线' },
  { en: 'Gyro Ball', zh: '陀螺球' },
  { en: 'Heavy Slam', zh: '重磅冲撞' },
  { en: 'Moonblast', zh: '月亮之力' },
  { en: 'Dazzling Gleam', zh: '魔法闪耀' },
  { en: 'Play Rough', zh: '嬉闹' },
  { en: 'Spirit Break', zh: '灵魂冲击' },
  { en: 'Rock Slide', zh: '岩崩' },
  { en: 'Stone Edge', zh: '尖石攻击' },
  { en: 'Rock Blast', zh: '岩石爆击' },
  { en: 'Power Gem', zh: '力量宝石' },
  { en: 'Stealth Rock', zh: '隐形岩' },
  { en: 'Sludge Bomb', zh: '污泥炸弹' },
  { en: 'Sludge Wave', zh: '污泥波' },
  { en: 'Gunk Shot', zh: '垃圾射击' },
  { en: 'Poison Jab', zh: '毒击' },
  { en: 'Toxic Spikes', zh: '毒菱' },
  { en: 'Bug Buzz', zh: '虫鸣' },
  { en: 'X-Scissor', zh: '十字剪' },
  { en: 'U-turn', zh: '急速折返' },
  { en: 'First Impression', zh: '迎头一击' },
  { en: 'Lunge', zh: '猛扑' },
  { en: 'Extreme Speed', zh: '神速' },
  { en: 'Quick Attack', zh: '电光一闪' },
  { en: 'Double-Edge', zh: '舍身冲撞' },
  { en: 'Body Slam', zh: '泰山压顶' },
  { en: 'Hyper Voice', zh: '巨声' },
  { en: 'Boomburst', zh: '爆音波' },
  { en: 'Explosion', zh: '大爆炸' },
  { en: 'Self-Destruct', zh: '自爆' },
  { en: 'Hyper Beam', zh: '破坏光线' },
  { en: 'Giga Impact', zh: '终极冲击' },
  { en: 'Meteor Beam', zh: '流星光束' },
  { en: 'Thunder Fang', zh: '雷电牙' },
  { en: 'Fire Fang', zh: '火焰牙' },
  { en: 'Ice Fang', zh: '冰冻牙' },
  { en: 'Poison Fang', zh: '剧毒牙' },
  { en: 'Psychic Fangs', zh: '精神之牙' },
  { en: 'Fire Spin', zh: '火焰旋涡' },
  { en: 'Whirlpool', zh: '潮旋' },
  { en: 'Infestation', zh: '纠缠不休' },
  { en: 'Sand Tomb', zh: '流沙深渊' },
  { en: 'Wrap', zh: '紧束' },
  { en: 'Perish Song', zh: '灭亡之歌' },
  { en: 'Destiny Bond', zh: '同命' },
  { en: 'Haze', zh: '黑雾' },
  { en: 'Clear Smog', zh: '清除之烟' },
  { en: 'Rapid Spin', zh: '高速旋转' },
  { en: 'Parting Shot', zh: '抛下狠话' },
  { en: 'Memento', zh: '临别礼物' },
  { en: 'Healing Wish', zh: '治愈之愿' },
  { en: 'Lunar Dance', zh: '新月舞' },
  { en: 'Skill Swap', zh: '特性互换' },
  { en: 'Role Play', zh: '扮演' },
  { en: 'Worry Seed', zh: '烦恼种子' },
  { en: 'Gastro Acid', zh: '胃液' },
  { en: 'Soak', zh: '浸水' },
  { en: 'Magic Room', zh: '魔法空间' },
  { en: 'Wonder Room', zh: '奇妙空间' },
  { en: 'Gravity', zh: '重力' },
  { en: 'Sunny Day', zh: '大晴天' },
  { en: 'Rain Dance', zh: '求雨' },
  { en: 'Sandstorm', zh: '沙暴' },
  { en: 'Snowscape', zh: '雪景' },
  { en: 'Electric Terrain', zh: '电气场地' },
  { en: 'Grassy Terrain', zh: '青草场地' },
  { en: 'Misty Terrain', zh: '薄雾场地' },
  { en: 'Psychic Terrain', zh: '精神场地' },
]

/** 核心表按英文名索引（去重后约 190 条，以导出集合为准）。 */
export const CHAMPIONS_CORE_MOVE_SET: Set<string> = new Set(
  CHAMPIONS_CORE_MOVES.map((m) => m.en.toLowerCase()),
)

export const CHAMPIONS_CORE_MOVE_ZH: Record<string, string> = {}
for (const m of CHAMPIONS_CORE_MOVES) {
  if (!CHAMPIONS_CORE_MOVE_ZH[m.en]) CHAMPIONS_CORE_MOVE_ZH[m.en] = m.zh
}

/**
 * 图鉴习得表补名（PokeAPI move 接口 zh-hans，喷火龙全表核对过）：
 * 核心表（202 条）之外的招式中文名。只并入中文名映射，不进
 * CHAMPIONS_CORE_MOVES / CHAMPIONS_CORE_MOVE_SET，只补中文名。
 * 例外：Inferno 在 PokeAPI zh-hans 里错写成“烈火深渊”，官方简体译名是
 * “炼狱”（zh-hant「煉獄」佐证），这里直接用炼狱。
 */
export const DEX_MOVE_ZH: Record<string, string> = {
  'Aerial Ace': '燕返',
  'Air Cutter': '空气利刃',
  Attract: '迷人',
  'Blast Burn': '爆炸烈焰',
  'Breaking Swipe': '广域破坏',
  'Brutal Swing': '狂舞挥打',
  Confide: '密语',
  Defog: '清除浓雾',
  Dig: '挖洞',
  'Double Edge': '舍身冲撞',
  'Double Team': '影子分身',
  'Dragon Breath': '龙息',
  'Dragon Cheer': '龙声鼓舞',
  'Dragon Rage': '龙之怒',
  'Echoed Voice': '回声',
  Ember: '火花',
  Endure: '挺住',
  Facade: '硬撑',
  'Fire Pledge': '火之誓约',
  'Flame Burst': '烈焰溅射',
  Fling: '投掷',
  Fly: '飞翔',
  'Focus Punch': '真气拳',
  Frustration: '迁怒',
  Growl: '叫声',
  'Heat Crash': '高温重压',
  'Hidden Power': '觉醒力量',
  Inferno: '炼狱',
  'Iron Tail': '铁尾',
  Rest: '睡觉',
  Return: '报恩',
  Roar: '吼叫',
  'Rock Tomb': '岩石封锁',
  Round: '轮唱',
  'Scary Face': '可怕面孔',
  'Scorching Sands': '热沙大地',
  Scratch: '抓',
  'Sky Drop': '自由落体',
  Slash: '劈开',
  'Sleep Talk': '梦话',
  Smokescreen: '烟幕',
  Snore: '打鼾',
  'Steel Wing': '钢翼',
  Swagger: '虚张声势',
  Swift: '高速星星',
  'Take Down': '猛撞',
  'Temper Flare': '豁出去',
  'Tera Blast': '太晶爆发',
  'Weather Ball': '气象球',
  'Will O Wisp': '鬼火',
  'Wing Attack': '翅膀攻击',
  'Work Up': '自我激励',
}
for (const [en, zh] of Object.entries(DEX_MOVE_ZH)) {
  if (!CHAMPIONS_CORE_MOVE_ZH[en]) CHAMPIONS_CORE_MOVE_ZH[en] = zh
}

/**
 * 招式中文名纠错表（key 是 PokeAPI slug）。
 * 根因：PokeAPI 的 zh-hans 里个别招式中文名错用了台版/旧名（zh-hant 一栏
 * 反而是大陆官方名，两栏写反了），种子与持久化映射都被带偏：
 * Will-O-Wisp“磷火”→鬼火、Shift Gear“换档”→换挡（大陆用“挡”）、
 * Self-Destruct“玉石俱碎”（第一世代旧名）→自爆、Perish Song“终焉之歌”→灭亡之歌、
 * Inferno“烈火深渊”→炼狱（Bulbapedia 各招式页 Mandarin 一栏核对）。
 * 用法：loadSeedNames() 启动时强制写回持久化映射（修老用户本地旧值）；
 * getMoveDetail() 读种子详情与 PokeAPI 回落时都先查这张表。
 * 只增不减：新发现的同类错误往里加，不要改种子文件本身。
 */
export const MOVE_ZH_CORRECTIONS: Record<string, string> = {
  'will-o-wisp': '鬼火',
  'shift-gear': '换挡',
  'self-destruct': '自爆',
  'perish-song': '灭亡之歌',
  inferno: '炼狱',
}
