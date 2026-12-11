/**
 * 数据对比的图视图：柱形图 / 雷达图，纯 SVG 手画，不引 chart.js。
 * 只在对比面板切到图视图时调用渲染，不要预渲染；数据直接用表格算好的
 * 六项最终值（50 级，按用户选的性格/能力点），这里不另算。
 *
 * 标尺（Mark 22:50 指出比例怪后定）：六项共用同一把尺子，上限取
 * 两只六项最大值向上取整到 50 的倍数、最低 200，柱形/雷达/表格红条
 * 三处一致，跨行可比。总和约为单项的四五倍，同尺会把六项压扁、
 * 另起尺子又误导（775 的总和柱和 175 的 HP 一样长），所以总和
 * 只标数字、不画柱。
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

/** 统一标尺上限：两只六项最大值向上取整到 50，最低 200。 */
export function compareScaleMax(a: CompareSeries, b: CompareSeries): number {
  const maxVal = Math.max(1, ...a.values, ...b.values)
  return Math.max(200, Math.ceil(maxVal / 50) * 50)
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
 * 柱形图：六项横向成对条形，统一标尺 + 每 50 一条网格线标数值；
 * 每行两条（A 在上、B 在下），条末标数值；总和只标数字不画柱。
 */
export function compareBarSvg(a: CompareSeries, b: CompareSeries): string {
  const W = 360
  const LABEL_X = 36
  const BAR_X = 40
  const BAR_MAX_W = 252
  const ROW_H = 34
  const BAR_H = 10
  const TOP = 18 // 顶部留给标尺刻度数字
  const scale = compareScaleMax(a, b)
  const totalA = a.values.reduce((s, v) => s + v, 0)
  const totalB = b.values.reduce((s, v) => s + v, 0)
  const H = TOP + ROW_H * 6 + 30

  const bar = (y: number, v: number, color: string): string => {
    const w = Math.max(2, (v / scale) * BAR_MAX_W)
    return `<rect x="${BAR_X}" y="${y}" width="${fmt(w)}" height="${BAR_H}" rx="5" fill="${color}"/><text x="${BAR_X + w + 5}" y="${y + 9}" font-size="11" style="fill:var(--text)">${v}</text>`
  }

  // 网格线 + 刻度：0 / 50 / 100 / … / scale，贯穿六行。
  const gridBottom = TOP + ROW_H * 6 - 6
  let grid = ''
  for (let t = 0; t <= scale; t += 50) {
    const x = BAR_X + (t / scale) * BAR_MAX_W
    grid += `<line x1="${fmt(x)}" y1="${TOP - 4}" x2="${fmt(x)}" y2="${gridBottom}" style="stroke:var(--border)" stroke-width="1"/>
      <text x="${fmt(x)}" y="${TOP - 8}" font-size="9" style="fill:var(--muted)" text-anchor="middle">${t}</text>`
  }

  const rows = COMPARE_AXIS_LABELS.map((label, i) => {
    const y = TOP + i * ROW_H
    return `<text x="${LABEL_X}" y="${y + 15}" font-size="12" style="fill:var(--muted)" text-anchor="end">${label}</text>
      ${bar(y + 2, a.values[i], COMPARE_COLOR_A)}
      ${bar(y + 16, b.values[i], COMPARE_COLOR_B)}`
  }).join('')

  const ty = TOP + 6 * ROW_H
  const totalRow = `<line x1="0" y1="${ty - 2}" x2="${W}" y2="${ty - 2}" style="stroke:var(--border)" stroke-width="1"/>
    <text x="${LABEL_X}" y="${ty + 18}" font-size="12" font-weight="700" style="fill:var(--text)" text-anchor="end">总和</text>
    <text x="${BAR_X}" y="${ty + 18}" font-size="13"><tspan font-weight="700" fill="${COMPARE_COLOR_A}">${totalA}</tspan><tspan style="fill:var(--muted)"> / </tspan><tspan font-weight="700" fill="${COMPARE_COLOR_B}">${totalB}</tspan></text>`

  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(a.name)}与${esc(b.name)}的能力对比柱形图，50级最终值，标尺0到${scale}">
    ${grid}
    ${rows}
    ${totalRow}
  </svg>`
}

/**
 * 雷达图：六维，HP 在上、顺时针依次为攻击/防御/特攻/特防/速度。
 * 与柱形图同一标尺（上限 compareScaleMax），网格圈每 50 一圈
 * （刻度数值写在图例旁，不在圈上标，免得和顶点数值撞）。两只
 * 宝可梦各一个多边形 + 半透明填充，顶点标数值：都标在顶点外，
 * A 沿轴线切向偏一侧、B 偏另一侧，同一轴上两值接近时也不重叠。
 */
export function compareRadarSvg(a: CompareSeries, b: CompareSeries): string {
  const W = 360
  const H = 330
  const CX = 180
  const CY = 168
  const R = 112
  const scale = compareScaleMax(a, b)

  const angle = (i: number): number => (Math.PI / 3) * i - Math.PI / 2
  const pt = (i: number, r: number): [number, number] => [
    CX + r * Math.cos(angle(i)),
    CY + r * Math.sin(angle(i)),
  ]
  const pts = (values: number[]): string =>
    values
      .map((v, i) => {
        const [x, y] = pt(i, (v / scale) * R)
        return `${fmt(x)},${fmt(y)}`
      })
      .join(' ')

  // 网格：每 50 一圈六边形 + 六条轴线。
  let rings = ''
  for (let t = 50; t <= scale; t += 50) {
    const hex = Array.from({ length: 6 }, (_, i) => pt(i, (t / scale) * R))
      .map(([x, y]) => `${fmt(x)},${fmt(y)}`)
      .join(' ')
    rings += `<polygon points="${hex}" fill="none" style="stroke:var(--border)" stroke-width="1"/>`
  }
  const axes = Array.from({ length: 6 }, (_, i) => {
    const [x, y] = pt(i, R)
    return `<line x1="${CX}" y1="${CY}" x2="${fmt(x)}" y2="${fmt(y)}" style="stroke:var(--border)" stroke-width="1"/>`
  }).join('')
  const axisLabels = COMPARE_AXIS_LABELS.map((label, i) => {
    const [x, y] = pt(i, R + 40)
    return `<text x="${fmt(x)}" y="${fmt(y + 4)}" font-size="12" style="fill:var(--muted)" text-anchor="middle">${label}</text>`
  }).join('')

  const series = (s: CompareSeries, color: string, side: number): string => {
    const dots = s.values
      .map((v, i) => {
        const [x, y] = pt(i, (v / scale) * R)
        return `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="3" fill="${color}"/>`
      })
      .join('')
    const labels = s.values
      .map((v, i) => {
        const [x, y] = pt(i, (v / scale) * R + 12)
        // 沿轴线切向错开：A 偏一侧、B 偏另一侧，数值接近也不叠。
        const tx = -Math.sin(angle(i)) * side * 11
        const ty = Math.cos(angle(i)) * side * 11
        return `<text x="${fmt(x + tx)}" y="${fmt(y + ty + 3)}" font-size="10" font-weight="700" fill="${color}" text-anchor="middle">${v}</text>`
      })
      .join('')
    return `<polygon points="${pts(s.values)}" fill="${color}" fill-opacity="0.14" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>${dots}${labels}`
  }

  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(a.name)}与${esc(b.name)}的能力对比雷达图，50级最终值，标尺0到${scale}">
    ${rings}
    ${axes}
    ${axisLabels}
    ${series(b, COMPARE_COLOR_B, -1)}
    ${series(a, COMPARE_COLOR_A, 1)}
  </svg>`
}
