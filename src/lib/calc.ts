/**
 * 宝冠军计算器 — 纯函数（无网络、无 DOM），可单独测试。
 * 规则：50 级；能力点数每项 0–32、六项合计 66；无个体值。
 *
 * 公式（任务给定）：
 *   HP   = 种族值 + 75 + 点数
 *   其他 = (种族值 + 20 + 点数) × 性格修正（1.1 / 0.9 / 1），向下取整
 *
 * 自验（轰擂金刚猩，种族 100/125/90/60/70/85，固执，点数 32/32/0/0/0/2）：
 *   HP 207 / 攻击 194 / 防御 110 / 特攻 72 / 特防 90 / 速度 107。
 */

import type { BaseStats, EffortPoints } from './types'
import {
  NATURE_MAP,
  STAT_STAGE_MULT,
  TYPE_EN_LIST,
  typeEffectiveness,
} from './reference-data'

export interface FinalStats extends BaseStats {
  /** 性格修正后的速度（未计道具/场地等）。 */
  speed: number
}

export type StatKey = 'hp' | 'atk' | 'def' | 'spa' | 'spd' | 'spe'

export const STAT_KEYS: StatKey[] = ['hp', 'atk', 'def', 'spa', 'spd', 'spe']

export const STAT_ZH: Record<StatKey, string> = {
  hp: 'HP',
  atk: '攻击',
  def: '防御',
  spa: '特攻',
  spd: '特防',
  spe: '速度',
}

/** 性格对某一项的修正倍率（1.1 / 0.9 / 1）。 */
export function natureMultiplier(natureEn: string, stat: StatKey): number {
  const n = NATURE_MAP[natureEn]
  if (!n) return 1
  if (n.plus === stat) return 1.1
  if (n.minus === stat) return 0.9
  return 1
}

export function clampPoints(points: EffortPoints): EffortPoints {
  const out = {} as EffortPoints
  for (const k of STAT_KEYS) {
    const v = Math.round(points[k])
    out[k] = Number.isFinite(v) ? Math.min(32, Math.max(0, v)) : 0
  }
  return out
}

export function pointsTotal(points: EffortPoints): number {
  return STAT_KEYS.reduce((s, k) => s + points[k], 0)
}

export function validatePoints(points: EffortPoints): string[] {
  const errors: string[] = []
  for (const k of STAT_KEYS) {
    if (!Number.isInteger(points[k]) || points[k] < 0 || points[k] > 32) {
      errors.push(`${STAT_ZH[k]}点数须为 0–32 的整数`)
    }
  }
  const total = pointsTotal(points)
  if (total > 66) errors.push(`能力点数合计 ${total}，超过上限 66`)
  return errors
}

/** 按宝冠军 50 级公式算最终能力值。 */
export function calcStats(
  base: BaseStats,
  points: EffortPoints,
  natureEn: string,
): FinalStats {
  const p = clampPoints(points)
  const stat = (k: Exclude<StatKey, 'hp'>): number =>
    Math.floor((base[k] + 20 + p[k]) * natureMultiplier(natureEn, k))
  return {
    hp: base.hp + 75 + p.hp,
    atk: stat('atk'),
    def: stat('def'),
    spa: stat('spa'),
    spd: stat('spd'),
    spe: stat('spe'),
    speed: stat('spe'),
  }
}

/* ------------------------------------------------------------------ */
/* 伤害计算（第九世代标准公式，50 级）                                    */
/* ------------------------------------------------------------------ */

export interface DamageInput {
  /** 攻击方最终攻击/特攻（已含性格、点数、道具、等级提升）。 */
  attackStat: number
  /** 防守方最终防御/特防。 */
  defenseStat: number
  /** 招式威力。 */
  power: number
  /** 防守方最大 HP（用于算百分比）。 */
  defenderHp: number
  level?: number
  /** 本系加成。 */
  stab?: boolean
  /** 属性相克总倍率（由 typeEffectiveness 算出）。 */
  effectiveness?: number
  /** 会心一击。 */
  crit?: boolean
  /** 灼伤（仅物理招式伤害 ×0.5）。 */
  burn?: boolean
  /** 天气倍率（火/水在晴/雨天为 1.5 或 0.5）。 */
  weatherMult?: number
  /** 道具倍率（如生命宝珠 1.3）。 */
  itemMult?: number
  /** 其他倍率（特性、场地、光墙/反射壁等，调用方合并传入）。 */
  otherMult?: number
  /** 攻击方攻击/特攻等级提升（-6…+6）。 */
  attackStage?: number
  /** 防守方防御/特防等级提升（-6…+6）。 */
  defenseStage?: number
}

export interface DamageResult {
  min: number
  max: number
  minPct: number
  maxPct: number
  /** 随机数 0.85–1.00 造成的伤害区间说明。 */
  hitsToKo: number | null
  /** 16 档随机数里能一击击败的占比（0–1）：按每档实际伤害算，不是区间估算。 */
  koChance: number
  effectiveness: number
}

/** 计算器天气选项的取值（'' = 无天气）。 */
export type WeatherKind = '' | 'sun' | 'rain' | 'sand' | 'snow'

export interface WeatherMoveAdjust {
  /** 按天气变化后的招式属性（气象球随天气变，其余不变）。 */
  type: string
  /** 按天气变化后的威力（气象球 50→100；日光束/日光刃非晴天减半）。 */
  power: number
  /** 按天气变化后的命中（暴风雪雪天必中；打雷/暴风雨天必中、晴天 50）。 */
  accuracy: number | null
  /** 天气对伤害的倍率（按变化后的属性算；蒸汽爆炸晴天不减反增 ×1.5）。 */
  weatherMult: number
}

/**
 * 天气对招式本身的影响（纯函数，可单独测）：
 * - 气象球：无天气一般属性威力 50；晴天火 / 雨天水 / 沙暴岩石 / 雪天冰，
 *   威力 100。变完属性再算天气倍率，所以晴天气象球是火系 ×1.5、
 *   雨天气象球是水系 ×1.5，叠加在威力翻倍之上。
 * - 日光束 / 日光刃：非晴天（雨/沙/雪）威力减半（向下取整，125→62）。
 * - 蒸汽爆炸：晴天 ×1.5（普通水系招式晴天是 ×0.5，它反过来）。
 * - 暴风雪雪天必中；打雷 / 暴风雨天必中、晴天命中 50。
 *   命中只影响结果卡显示，伤害公式本身不算命中率。
 * 回复类（晨光/月光/光合作用）计算器不算回复，不在这里处理。
 */
export function weatherAdjustedMove(
  moveEn: string,
  type: string,
  power: number,
  accuracy: number | null,
  weather: string,
): WeatherMoveAdjust {
  const key = moveEn.toLowerCase().replace(/[^a-z0-9]/g, '')
  let adjType = type
  let adjPower = power
  let adjAccuracy = accuracy
  if (key === 'weatherball') {
    const byWeather: Record<string, string> = {
      sun: 'fire',
      rain: 'water',
      sand: 'rock',
      snow: 'ice',
    }
    adjType = byWeather[weather] ?? 'normal'
    adjPower = byWeather[weather] ? 100 : 50
  } else if (key === 'solarbeam' || key === 'solarblade') {
    if (weather && weather !== 'sun') adjPower = Math.floor(power / 2)
  }
  if (key === 'blizzard' && weather === 'snow') adjAccuracy = 100
  if (key === 'thunder' || key === 'hurricane') {
    if (weather === 'rain') adjAccuracy = 100
    else if (weather === 'sun') adjAccuracy = 50
  }
  let weatherMult = 1
  if (weather === 'sun') {
    weatherMult =
      adjType === 'fire' || key === 'steameruption' ? 1.5 : adjType === 'water' ? 0.5 : 1
  } else if (weather === 'rain') {
    weatherMult = adjType === 'water' ? 1.5 : adjType === 'fire' ? 0.5 : 1
  }
  return { type: adjType, power: adjPower, accuracy: adjAccuracy, weatherMult }
}

export function calcDamage(input: DamageInput): DamageResult {
  const level = input.level ?? 50
  const atkStage = STAT_STAGE_MULT[input.attackStage ?? 0] ?? 1
  const defStage = STAT_STAGE_MULT[input.defenseStage ?? 0] ?? 1
  const attack = Math.max(1, Math.floor(input.attackStat * atkStage))
  const defense = Math.max(1, Math.floor(input.defenseStat * defStage))
  const eff = input.effectiveness ?? 1

  // 基础伤害：floor(floor(floor(2L/5+2) × 威力 × 攻/防)/50) + 2
  const base = Math.floor(
    (Math.floor(((2 * level) / 5 + 2) * input.power * (attack / defense)) / 50) +
      2,
  )

  let modifier = 1
  if (input.stab) modifier *= 1.5
  modifier *= eff
  if (input.crit) modifier *= 1.5
  if (input.burn) modifier *= 0.5
  modifier *= input.weatherMult ?? 1
  modifier *= input.itemMult ?? 1
  modifier *= input.otherMult ?? 1

  const max = Math.max(1, Math.floor(base * modifier))
  const min = Math.max(1, Math.floor(base * modifier * 0.85))
  const hp = Math.max(1, input.defenderHp)
  // 16 档随机数逐档算真实伤害（与 min/max 同一公式，min/max 即 85/100 两档），
  // 一击击败概率 = 伤害 ≥ HP 的档数 / 16。
  let koRolls = 0
  for (let r = 85; r <= 100; r++) {
    if (Math.max(1, Math.floor(base * modifier * (r / 100))) >= hp) koRolls++
  }
  const hitsToKo =
    min >= hp ? 1 : eff === 0 ? null : Math.ceil(hp / max)
  return {
    min,
    max,
    minPct: Math.round((min / hp) * 1000) / 10,
    maxPct: Math.round((max / hp) * 1000) / 10,
    hitsToKo,
    koChance: eff === 0 ? 0 : koRolls / 16,
    effectiveness: eff,
  }
}

/* ------------------------------------------------------------------ */
/* 速度线                                                                */
/* ------------------------------------------------------------------ */

/** 给定种族速度、点数、性格倍率，算最终速度（未计围巾/顺风等）。 */
export function calcSpeed(
  baseSpe: number,
  points: number,
  natureMult: number,
  itemMult = 1,
): number {
  return Math.floor(
    (baseSpe + 20 + Math.min(32, Math.max(0, Math.round(points)))) *
      natureMult *
      itemMult,
  )
}

/** 超过目标速度至少需要多少速度点数（0–32；超不出返回 null）。 */
export function pointsToOutspeed(
  targetSpeed: number,
  baseSpe: number,
  natureMult: number,
): number | null {
  for (let p = 0; p <= 32; p++) {
    if (calcSpeed(baseSpe, p, natureMult) > targetSpeed) return p
  }
  return null
}

/** 常见速度线速查：给定目标最终速度，列出各性格下需要的点数。 */
export function speedLineTable(
  targetSpeed: number,
  baseSpe: number,
): { natureZh: string; mult: number; pointsNeeded: number | null }[] {
  return [
    { natureZh: '加速性格（+速度）', mult: 1.1, pointsNeeded: pointsToOutspeed(targetSpeed, baseSpe, 1.1) },
    { natureZh: '中性性格', mult: 1, pointsNeeded: pointsToOutspeed(targetSpeed, baseSpe, 1) },
    { natureZh: '减速性格（−速度）', mult: 0.9, pointsNeeded: pointsToOutspeed(targetSpeed, baseSpe, 0.9) },
  ]
}

/* ------------------------------------------------------------------ */
/* 速度线速查表（v1.3.6，M-D）                                           */
/* ------------------------------------------------------------------ */

/** 50 级速度三档（M-D 速度线速查表用）：0努力 / 满速（加速性格 + 32 点）/
 * 极速（满速 × 讲究围巾 1.5）。整数运算：floor((种族值+52) × 1.1) 与
 * floor(满速 × 1.5)，不直接乘 1.1 / 1.5，避免浮点尾差。 */
export function speedTiers(baseSpe: number): { zero: number; full: number; scarf: number } {
  const zero = baseSpe + 20
  const full = Math.floor(((baseSpe + 52) * 11) / 10)
  const scarf = Math.floor((full * 3) / 2)
  return { zero, full, scarf }
}

/** Handy 原图版式速查表的每只四数（M-D，50 级；v1.3.9 按 Handy
 * “M-D宝可梦速度线速查表”原图重做）：种族值 / 无努力（中性 + 0 点）/
 * 满速（中性 + 32 点）/ 极速（加速性格 + 32 点）。顶部“会受特性影响
 * 提速”一节的数是这四数里的无努力 / 满速 / 极速 ×2，“常见围巾”一节
 * 是满速 / 极速 × 讲究围巾（scarfNeutral / scarfMax）。
 * 全部由种族值现算（整数运算，不直接乘 1.1 / 1.5，避免浮点尾差）。
 * 自验（雷吉艾勒奇，种族 200）：无努力 220 / 满速 252 / 极速 277；
 * 喷火龙（种族 100）：120 / 152 / 167；
 * 超级阿勃梭鲁 Z（种族 151）：171 / 203 / 223。 */
export interface SpeedTierColumns {
  /** 极速：加速性格 + 32 点。 */
  maxPlus: number
  /** 满速：中性性格 + 32 点。 */
  neutral32: number
  /** 0努力：中性性格 + 0 点。 */
  zero: number
  /** 减速：减速性格 + 0 点（空间队最低速）。 */
  min: number
  /** 围巾极速：极速 × 1.5。 */
  scarfMax: number
  /** 围巾满速：满速 × 1.5。 */
  scarfNeutral: number
}

export function speedTierColumns(baseSpe: number): SpeedTierColumns {
  const maxPlus = Math.floor(((baseSpe + 52) * 11) / 10)
  const neutral32 = baseSpe + 52
  const zero = baseSpe + 20
  const min = Math.floor(((baseSpe + 20) * 9) / 10)
  const scarfMax = Math.floor((maxPlus * 3) / 2)
  const scarfNeutral = Math.floor((neutral32 * 3) / 2)
  return { maxPlus, neutral32, zero, min, scarfMax, scarfNeutral }
}

/** Handy 原图的速度分档（按种族速度分档，档内按种族值从高到低排；
 * 档名与档位词照原图：120以上极快 … 40以下极慢）。只渲染有宝可梦的档。 */
export const SPEED_TIER_BANDS: ReadonlyArray<{ min: number; label: string; tier: string }> = [
  { min: 120, label: '120以上', tier: '极快' },
  { min: 110, label: '110-119', tier: '高速' },
  { min: 100, label: '100-109', tier: '高速' },
  { min: 90, label: '90-99', tier: '中速' },
  { min: 80, label: '80-89', tier: '中速' },
  { min: 70, label: '70-79', tier: '中速' },
  { min: 60, label: '60-69', tier: '中低速' },
  { min: 40, label: '40-59', tier: '慢速' },
  { min: 0, label: '40以下', tier: '极慢' },
]

/** 种族速度所属的分档。 */
export function speedTierBand(baseSpe: number): { min: number; label: string; tier: string } {
  return (
    SPEED_TIER_BANDS.find((b) => baseSpe >= b.min) ??
    SPEED_TIER_BANDS[SPEED_TIER_BANDS.length - 1]
  )
}

/* ------------------------------------------------------------------ */
/* 打击联防盲点                                                          */
/* ------------------------------------------------------------------ */

export interface CoverageMember {
  nameZh: string
  types: string[]
  /** 已选特性的 PokeAPI slug；没选不传，不假设特性影响。 */
  abilitySlug?: string
}

/** 联防分级（主流配队工具口径）：弱 0–1 只没事；弱 2 只有人抗/免
 * =有换挡；弱 2 只无人抗/免=注意；弱 ≥3 只且抗/免 ≤1=共同弱点。 */
export type CoverageLevel = 'ok' | 'switch' | 'watch' | 'common'

export interface CoverageRow {
  attackType: string
  /** 全队中最差（最高）的被克倍率。 */
  maxMult: number
  /** 吃到该最高倍率的成员。 */
  worstMembers: string[]
  /** 全队是否人人都 ≥2 倍弱点。 */
  allWeak: boolean
  /** 被克（≥2 倍）的成员数。 */
  weakCount: number
  /** 抵抗（0<倍率≤0.5）的成员数，可换挡。 */
  resistCount: number
  /** 免疫（0 倍）的成员数，可换挡。 */
  immuneCount: number
  level: CoverageLevel
  /** 每只成员吃该攻击属性的倍率（展开明细用，顺序同传入）。 */
  memberMults: Array<{ nameZh: string; mult: number }>
}

/** 特性对防守倍率的影响（只在成员选了该特性时计入）：
 * 免疫类直接归零，减伤类乘系数。条件型（满血多重鳞片等）不计。 */
const ABILITY_DEFENSE: Record<string, Record<string, number>> = {
  levitate: { ground: 0 },
  'earth-eater': { ground: 0 },
  'flash-fire': { fire: 0 },
  'well-baked-body': { fire: 0 },
  'water-absorb': { water: 0 },
  'storm-drain': { water: 0 },
  'dry-skin': { water: 0, fire: 1.25 },
  'volt-absorb': { electric: 0 },
  'lightning-rod': { electric: 0 },
  'motor-drive': { electric: 0 },
  'sap-sipper': { grass: 0 },
  'thick-fat': { fire: 0.5, ice: 0.5 },
  heatproof: { fire: 0.5 },
}

/** 效果绝佳时减伤的特性（×0.75）。 */
const ABILITY_SUPER_EFFECTIVE_CUT = new Set(['filter', 'solid-rock', 'prism-armor'])

function memberMult(atk: string, m: CoverageMember): number {
  let mult = typeEffectiveness(atk, m.types)
  const mod = m.abilitySlug ? ABILITY_DEFENSE[m.abilitySlug]?.[atk] : undefined
  if (mod !== undefined) mult = mod === 0 ? 0 : mult * mod
  if (mult > 1 && m.abilitySlug && ABILITY_SUPER_EFFECTIVE_CUT.has(m.abilitySlug)) {
    mult *= 0.75
  }
  return mult
}

export function teamCoverage(members: CoverageMember[]): CoverageRow[] {
  return TYPE_EN_LIST.map((atk) => {
    let max = 0
    let worst: string[] = []
    let allWeak = members.length > 0
    let weakCount = 0
    let resistCount = 0
    let immuneCount = 0
    const memberMults: CoverageRow['memberMults'] = []
    for (const m of members) {
      const mult = memberMult(atk, m)
      memberMults.push({ nameZh: m.nameZh, mult })
      if (mult > max) {
        max = mult
        worst = [m.nameZh]
      } else if (mult === max) {
        worst.push(m.nameZh)
      }
      if (mult < 2) allWeak = false
      if (mult >= 2) weakCount++
      else if (mult === 0) immuneCount++
      else if (mult <= 0.5) resistCount++
    }
    const switchCount = resistCount + immuneCount
    const level: CoverageLevel =
      weakCount >= 3 && switchCount <= 1
        ? 'common'
        : weakCount === 2 && switchCount === 0
          ? 'watch'
          : weakCount >= 2 && switchCount > 0
            ? 'switch'
            : 'ok'
    return {
      attackType: atk,
      maxMult: max,
      worstMembers: worst,
      allWeak,
      weakCount,
      resistCount,
      immuneCount,
      level,
      memberMults,
    }
  })
}

/* ------------------------------------------------------------------ */
/* 打击面（进攻端）：队伍招式对各防守属性的最高倍率                        */
/* ------------------------------------------------------------------ */

export interface OffenseMember {
  nameZh: string
  /** 已选招式：{ type（属性英文 slug）, label（展示名，中文优先） }。 */
  moves: Array<{ type: string; label: string }>
}

export interface OffenseRow {
  defType: string
  /** 队伍招式对该防守属性能打出的最高倍率（0 = 全队招式都被免疫）。 */
  maxMult: number
  /** 打出该最高倍率的招式展示名（去重，最多列 3 个）。 */
  bestMoves: string[]
}

/**
 * 进攻端打击面：对 18 个防守属性，算队伍已选招式能打出的最高倍率。
 * 最高只有 ×1 及以下的属性，就是整体队伍的打击漏洞（打不出克制）。
 */
export function teamOffense(members: OffenseMember[]): OffenseRow[] {
  return TYPE_EN_LIST.map((def) => {
    let max = 0
    const best: string[] = []
    for (const m of members) {
      for (const mv of m.moves) {
        const mult = typeEffectiveness(mv.type, [def])
        if (mult > max) {
          max = mult
          best.length = 0
          best.push(mv.label)
        } else if (mult === max && mult > 0 && !best.includes(mv.label)) {
          best.push(mv.label)
        }
      }
    }
    return { defType: def, maxMult: max, bestMoves: best.slice(0, 3) }
  })
}

/* ------------------------------------------------------------------ */
/* Showdown 导出                                                         */
/* ------------------------------------------------------------------ */

export interface ShowdownMember {
  speciesEn: string
  /** 形态后缀，如 '-Mega'（导出名 Tyranitar-Mega）。 */
  formSuffix?: string
  itemEn?: string
  abilityEn?: string
  natureEn?: string
  points: EffortPoints
  movesEn: string[]
}

const SHOWDOWN_STAT: Record<StatKey, string> = {
  hp: 'HP',
  atk: 'Atk',
  def: 'Def',
  spa: 'SpA',
  spd: 'SpD',
  spe: 'Spe',
}

export function exportShowdown(members: ShowdownMember[]): string {
  return members
    .map((m) => {
      const lines: string[] = []
      const name = `${m.speciesEn}${m.formSuffix ?? ''}`
      lines.push(m.itemEn ? `${name} @ ${m.itemEn}` : name)
      if (m.abilityEn) lines.push(`Ability: ${m.abilityEn}`)
      const evParts = STAT_KEYS.filter((k) => m.points[k] > 0).map(
        (k) => `${m.points[k]} ${SHOWDOWN_STAT[k]}`,
      )
      if (evParts.length > 0) lines.push(`EVs: ${evParts.join(' / ')}`)
      if (m.natureEn) lines.push(`${m.natureEn} Nature`)
      for (const mv of m.movesEn) lines.push(`- ${mv}`)
      return lines.join('\n')
    })
    .join('\n\n')
}
