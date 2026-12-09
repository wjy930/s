/**
 * 能力点数常用分配（六项合计 66，单项 ≤32）。
 * 队员编辑器与投稿表单共用同一份定义，不要各写一套。
 */
import type { EffortPoints } from './types'

export interface PointsPreset {
  label: string
  points: EffortPoints
}

export const POINTS_PRESETS: PointsPreset[] = [
  { label: '满攻满速', points: { hp: 2, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 } },
  { label: '满特攻满速', points: { hp: 2, atk: 0, def: 0, spa: 32, spd: 0, spe: 32 } },
  { label: '满血满攻', points: { hp: 32, atk: 32, def: 0, spa: 0, spd: 0, spe: 2 } },
  { label: '满血满防', points: { hp: 32, atk: 0, def: 32, spa: 0, spd: 2, spe: 0 } },
  { label: '满血满特防', points: { hp: 32, atk: 0, def: 2, spa: 0, spd: 32, spe: 0 } },
  { label: '满血满速', points: { hp: 32, atk: 2, def: 0, spa: 0, spd: 0, spe: 32 } },
]
