/**
 * 特性能力数值表（v1.0.14，手核表）。
 *
 * 只收真正改变能力（攻击/防御/特攻/特防/速度/命中率/闪避率）的特性。
 * 每条都按 PokeAPI 英文效果说明 + Bulbapedia 逐条核对过（2026-12-05）；
 * 没核实的宁可不写，不要猜数字。
 *
 * 核对中纠正过的三处（不要改回去）：
 *  - 碎裂铠甲（Weak Armor）：速度 +1 级，不是 +2 级；
 *  - 雪隐/沙隐（Snow Cloak / Sand Veil）：闪避率 ×1.25，不是 ×1.2；
 *  - 蹒跚（Tangled Feet）：混乱时闪避率 ×2，不是 +1 级。
 * 伤害类修正不在此表：毛皮大衣/冰鳞粉改的是受击伤害（物理/特殊伤害减半），
 * 大将（Supreme Overlord）改的是招式威力（每倒下一个队友 +10%，最高 +50%），
 * 都不是能力数值本身。
 *
 * 展示格式与招式数值行一致，如“攻击 +1 级（×1.5）”“速度 ×2”。
 */
export const ABILITY_STAT_LINES: Record<string, string[]> = {
  'intimidate': ['对手攻击 -1 级（×2/3）'],
  'moxie': ['攻击 +1 级（×1.5）'],
  'speed-boost': ['速度 +1 级（×1.5）'],
  'download': ['攻击 +1 级（×1.5）或特攻 +1 级（×1.5）'],
  'beast-boost': ['最高一项能力 +1 级（×1.5）'],
  'soul-heart': ['特攻 +1 级（×1.5）'],
  'competitive': ['特攻 +2 级（×2）'],
  'defiant': ['攻击 +2 级（×2）'],
  'weak-armor': ['防御 -1 级（×2/3）', '速度 +1 级（×1.5）'],
  'rattled': ['速度 +1 级（×1.5）'],
  'justified': ['攻击 +1 级（×1.5）'],
  'steadfast': ['速度 +1 级（×1.5）'],
  'anger-point': ['攻击 +6 级（×4，已满）'],
  'stamina': ['防御 +1 级（×1.5）'],
  'berserk': ['特攻 +1 级（×1.5）'],
  'dauntless-shield': ['防御 +1 级（×1.5）'],
  'intrepid-sword': ['攻击 +1 级（×1.5）'],
  'chilling-neigh': ['攻击 +1 级（×1.5）'],
  'grim-neigh': ['特攻 +1 级（×1.5）'],
  'as-one-glastrier': ['攻击 +1 级（×1.5）'],
  'as-one-spectrier': ['特攻 +1 级（×1.5）'],
  'well-baked-body': ['防御 +2 级（×2）'],
  'thermal-exchange': ['攻击 +1 级（×1.5）'],
  'steam-engine': ['速度 +6 级（×4，已满）'],
  'wind-rider': ['攻击 +1 级（×1.5）'],
  'water-compaction': ['防御 +2 级（×2）'],
  'motor-drive': ['速度 +1 级（×1.5）'],
  'lightning-rod': ['特攻 +1 级（×1.5）'],
  'storm-drain': ['特攻 +1 级（×1.5）'],
  'sap-sipper': ['攻击 +1 级（×1.5）'],
  'gooey': ['对手速度 -1 级（×2/3）'],
  'tangling-hair': ['对手速度 -1 级（×2/3）'],
  'cotton-down': ['其他宝可梦速度 -1 级（×2/3）'],
  'flower-gift': ['攻击 ×1.5', '特防 ×1.5'],
  'slow-start': ['攻击 ×0.5', '速度 ×0.5'],
  'defeatist': ['攻击 ×0.5', '特攻 ×0.5'],
  'hustle': ['攻击 ×1.5', '物理招式命中率 ×0.8'],
  'gorilla-tactics': ['攻击 ×1.5'],
  'solar-power': ['特攻 ×1.5'],
  'swift-swim': ['速度 ×2'],
  'chlorophyll': ['速度 ×2'],
  'sand-rush': ['速度 ×2'],
  'slush-rush': ['速度 ×2'],
  'surge-surfer': ['速度 ×2'],
  'quick-feet': ['速度 ×1.5'],
  'marvel-scale': ['防御 ×1.5'],
  'huge-power': ['攻击 ×2'],
  'pure-power': ['攻击 ×2'],
  'guts': ['攻击 ×1.5'],
  'protosynthesis': ['最高一项能力 ×1.3（速度则 ×1.5）'],
  'quark-drive': ['最高一项能力 ×1.3（速度则 ×1.5）'],
  'orichalcum-pulse': ['攻击 ×4/3'],
  'hadron-engine': ['特攻 ×4/3'],
  'compound-eyes': ['命中率 ×1.3'],
  'victory-star': ['自身与队友命中率 ×1.1'],
  'snow-cloak': ['闪避率 ×1.25'],
  'sand-veil': ['闪避率 ×1.25'],
  'tangled-feet': ['闪避率 ×2'],
  'wonder-skin': ['对手变化招式命中率变为 50%'],
}

/** 取某特性的数值行（没有返回空数组，详情卡不显示数值行）。 */
export function abilityStatLines(slug: string): string[] {
  return ABILITY_STAT_LINES[slug] ?? []
}
