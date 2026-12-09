/**
 * 数据对比的图视图：柱形图 / 雷达图，纯 SVG 手画，不引 chart.js。
 * 只在对比面板切到图视图时调用渲染，不要预渲染；数据直接用表格算好的
 * 六项最终值（调用方传入），这里不另算。
 */

/** 六项顺序与表格一致：HP / 攻击 / 防御 / 特攻 / 特防 / 速度。 */
export const COMPARE_AXIS_LABELS = ['HP', '攻击', '防御', '特攻', '特防', '速度']

/** A = 品牌红（与 --brand #e8382a 同色），B = 深灰蓝，与 Modern Minimal 协调。 */
export const COMPARE_COLOR_A = '#e8382a'
export const COMPARE_COLOR_B = '#64748b'

export interface CompareSeries {
  name: string
  /** 六项最终值，顺序与 COMPARE_AXIS_LABELS 一致。 */
  values: number[]
}

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1)
}

/**
 * 柱形图：六项横向成对条形 + 总和行。
 * 每行两条（A 在上、B 在下），条末标数值；总和行用六项和、单独按总和最大值缩放。
 */
export function compareBarSvg(a: CompareSeries, b: CompareSeries): string {
  const W = 360
  const LABEL_X = 36
  const BAR_X = 40
  const BAR_MAX_W = 252
  const ROW_H = 34
  const BAR_H = 10
  const maxVal = Math.max(1, ...a.values, ...b.values)
  const totalA = a.values.reduce((s, v) => s + v, 0)
  const totalB = b.values.reduce((s, v) => s + v, 0)
  const maxTotal = Math.max(1, totalA, totalB)
  const H = 8 + ROW_H * 7 + 10

  const bar = (
    y: number,
    v: number,
    max: number,
    color: string,
  ): string => {
    const w = Math.max(2, (v / max) * BAR_MAX_W)
    return `<rect x="${BAR_X}" y="${y}" width="${fmt(w)}" height="${BAR_H}" rx="5" fill="${color}"/><text x="${BAR_X + w + 5}" y="${y + 9}" font-size="11" style="fill:var(--text)">${v}</text>`
  }

  const rows = COMPARE_AXIS_LABELS.map((label, i) => {
    const y = 8 + i * ROW_H
    return `<text x="${LABEL_X}" y="${y + 15}" font-size="12" style="fill:var(--muted)" text-anchor="end">${label}</text>
      ${bar(y + 2, a.values[i], maxVal, COMPARE_COLOR_A)}
      ${bar(y + 16, b.values[i], maxVal, COMPARE_COLOR_B)}`
  }).join('')

  const ty = 8 + 6 * ROW_H
  const totalRow = `<line x1="0" y1="${ty - 2}" x2="${W}" y2="${ty - 2}" style="stroke:var(--border)" stroke-width="1"/>
    <text x="${LABEL_X}" y="${ty + 15}" font-size="12" font-weight="700" style="fill:var(--text)" text-anchor="end">总和</text>
    ${bar(ty + 2, totalA, maxTotal, COMPARE_COLOR_A)}
    ${bar(ty + 16, totalB, maxTotal, COMPARE_COLOR_B)}`

  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(a.name)}与${esc(b.name)}的能力对比柱形图">
    ${rows}
    ${totalRow}
  </svg>`
}

/**
 * 雷达图：六维，HP 在上、顺时针依次为攻击/防御/特攻/特防/速度。
 * 两只宝可梦各一个多边形 + 半透明填充，顶点标数值（A 的标在顶点外 12px、
 * B 的标在顶点外 24px，同一轴上两值接近时也不重叠）。
 */
export function compareRadarSvg(a: CompareSeries, b: CompareSeries): string {
  const W = 360
  const H = 330
  const CX = 180
  const CY = 168
  const R = 112
  const maxVal = Math.max(1, ...a.values, ...b.values)

  const angle = (i: number): number => (Math.PI / 3) * i - Math.PI / 2
  const pt = (i: number, r: number): [number, number] => [
    CX + r * Math.cos(angle(i)),
    CY + r * Math.sin(angle(i)),
  ]
  const pts = (values: number[]): string =>
    values
      .map((v, i) => {
        const [x, y] = pt(i, (v / maxVal) * R)
        return `${fmt(x)},${fmt(y)}`
      })
      .join(' ')

  // 网格：25% / 50% / 75% / 100% 四圈六边形 + 六条轴线。
  const rings = [0.25, 0.5, 0.75, 1]
    .map((f) => {
      const hex = Array.from({ length: 6 }, (_, i) => pt(i, R * f))
        .map(([x, y]) => `${fmt(x)},${fmt(y)}`)
        .join(' ')
      return `<polygon points="${hex}" fill="none" style="stroke:var(--border)" stroke-width="1"/>`
    })
    .join('')
  const axes = Array.from({ length: 6 }, (_, i) => {
    const [x, y] = pt(i, R)
    return `<line x1="${CX}" y1="${CY}" x2="${fmt(x)}" y2="${fmt(y)}" style="stroke:var(--border)" stroke-width="1"/>`
  }).join('')
  const axisLabels = COMPARE_AXIS_LABELS.map((label, i) => {
    const [x, y] = pt(i, R + 40)
    return `<text x="${fmt(x)}" y="${fmt(y + 4)}" font-size="12" style="fill:var(--muted)" text-anchor="middle">${label}</text>`
  }).join('')

  const series = (s: CompareSeries, color: string, labelOut: number): string => {
    const dots = s.values
      .map((v, i) => {
        const [x, y] = pt(i, (v / maxVal) * R)
        return `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="3" fill="${color}"/>`
      })
      .join('')
    const labels = s.values
      .map((v, i) => {
        const [x, y] = pt(i, (v / maxVal) * R + labelOut)
        return `<text x="${fmt(x)}" y="${fmt(y + 3)}" font-size="10" font-weight="700" fill="${color}" text-anchor="middle">${v}</text>`
      })
      .join('')
    return `<polygon points="${pts(s.values)}" fill="${color}" fill-opacity="0.14" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>${dots}${labels}`
  }

  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(a.name)}与${esc(b.name)}的能力对比雷达图">
    ${rings}
    ${axes}
    ${axisLabels}
    ${series(b, COMPARE_COLOR_B, 26)}
    ${series(a, COMPARE_COLOR_A, 14)}
  </svg>`
}
