/**
 * 输入法组字（composition）感知的搜索框绑定。
 *
 * 背景：打拼音时未上屏的字母处于组字状态，各平台表现不同：
 * - 安卓输入法：组字字母留在输入法候选区，输入框 value 只有已提交
 *   的文字（甚至是空串）——只监听 input 事件的话，组字期间拿到的
 *   query 缺了正在打的拼音，联想/过滤不出；
 * - iOS 输入法：组字字母直接进 value（如已提交「拉帝」+ 组字中
 *   「ya」，value 就是「拉帝ya」），但 compositionupdate 的 e.data
 *   只有组字段「ya」。
 *
 * 所以组字中的查询串要把「已提交文字 + 组字段」拼回完整串
 * （「拉帝ya」），再交给匹配层做汉字+拼音组合匹配。之前只把
 * e.data 当查询（12-06 为修安卓组字搜不到引入），已提交的汉字
 * 被丢掉：输入「拉帝ya」联想只按 ya 出鸭嘴火兽等，与本意无关。
 *
 * 绑定后：
 * - 组字中（compositionstart → compositionend 之间）：input 事件跳过，
 *   改由 compositionupdate 驱动查询，查询串按下面规则拼完整；
 * - 组字结束：用输入框的最终值再查一次；
 * - 非组字输入：走原来的 input 路径，行为不变。
 *
 * onQuery 的第二个参数 composing 表示这次查询是否发生在组字中，
 * 调用方据此决定要不要重渲染列表（图鉴网格不要在组字中逐字重渲染，
 * 只在组字结束后按最终值渲染一次；联想则组字中也要跑）。
 */
export function bindComposingSearch(
  input: HTMLInputElement,
  onQuery: (q: string, composing: boolean) => void,
): () => void {
  let composing = false
  /** 组字开始时输入框的已提交文字与光标位置（组字段要插回这里）。 */
  let baseValue = ''
  let baseCaret = 0
  const onCompositionStart = (): void => {
    composing = true
    baseValue = input.value
    baseCaret = input.selectionStart ?? baseValue.length
  }
  const onCompositionUpdate = (e: CompositionEvent): void => {
    onQuery(composingQuery(input, e.data ?? '', baseValue, baseCaret), true)
  }
  const onCompositionEnd = (): void => {
    composing = false
    onQuery(input.value, false)
  }
  const onInput = (): void => {
    if (composing) return
    onQuery(input.value, false)
  }
  input.addEventListener('compositionstart', onCompositionStart)
  input.addEventListener('compositionupdate', onCompositionUpdate)
  input.addEventListener('compositionend', onCompositionEnd)
  input.addEventListener('input', onInput)
  return () => {
    input.removeEventListener('compositionstart', onCompositionStart)
    input.removeEventListener('compositionupdate', onCompositionUpdate)
    input.removeEventListener('compositionend', onCompositionEnd)
    input.removeEventListener('input', onInput)
  }
}

/**
 * 组字中的完整查询串 = 已提交文字 + 未上屏的组字段（e.data），
 * 不重复不丢失，等于用户在框里看到的完整输入。
 *
 * 不能靠光标位置判断组字段进没进 value：iOS 上 compositionupdate
 * 触发时 selectionStart 可能还停在组字开始处（从空框打「la di」，
 * value 已是「la di」、光标却还是 0），旧写法按光标前比对失败，
 * 把 e.data 再插一遍拼成「la dila di」，归一化 ladiladi 对不上
 * 任何拼音，联想一条都不出（Mark 真机 beta.4 截图）。value 也
 * 可能比 e.data 滞后一步（value「la d」、data「la di」），同样
 * 不能直接拼接。
 *
 * 改为按组字开始时的已提交前缀/后缀切 value 的中段来比对：
 * - value 与组字开始时一样（安卓：组字段没进 value）：
 *   把 e.data 插回组字开始时的光标处。如 value「拉帝」+ data「ya」
 *   →「拉帝ya」；value 空 + data「lei」→「lei」。
 * - 中段与 e.data 只差音节分隔符（空格/撇号）：组字段已进 value
 *   （iOS），value 本身就是完整串。
 * - 中段是 e.data 的前缀（value 滞后一步）或反过来（删字时 value
 *   还没跟上）：以 e.data 为准拼回。
 * - value 以 e.data 结尾但中段更长：组字中途部分上屏（如打
 *   「ladiya」先选了「拉帝」、剩下「ya」继续组字，value「拉帝ya」），
 *   value 本身就是完整串。
 * - 其余（安卓部分上屏、value 只有已提交文字）：把 e.data 插到
 *   当前光标处；光标没跟上 value 增长时插到已提交文字末尾
 *   （后缀之前），不拼到最前面。
 */
export function composingQuery(
  input: Pick<HTMLInputElement, 'value' | 'selectionStart'>,
  data: string,
  baseValue: string,
  baseCaret: number,
): string {
  const value = input.value
  if (!data) return value
  const stripSep = (t: string): string => t.replace(/[\s'’‘`´]/g, '')
  const flatData = stripSep(data)
  const basePos = Math.max(0, Math.min(baseCaret, baseValue.length))
  const prefix = baseValue.slice(0, basePos)
  const suffix = baseValue.slice(basePos)
  if (value === baseValue) {
    return prefix + data + suffix
  }
  if (
    value.length >= prefix.length + suffix.length &&
    value.startsWith(prefix) &&
    value.endsWith(suffix)
  ) {
    const middle = value.slice(prefix.length, value.length - suffix.length)
    const flatMiddle = stripSep(middle)
    if (flatMiddle === flatData) return value
    // value 滞后一步（中段是组字段的前缀）或删字未跟上（反过来，
    // 且中段是纯组字字母）：以 e.data 为准。
    if (flatData.startsWith(flatMiddle) || (!/[^\x00-\x7f]/.test(middle) && flatMiddle.startsWith(flatData))) {
      return prefix + data + suffix
    }
  }
  // 部分上屏且组字段已进 value：value 以组字段结尾（只比字母，
  // 容忍音节空格/撇号差异），本身就是完整串。
  if (flatData && stripSep(value).endsWith(flatData)) {
    return value
  }
  // 安卓部分上屏：value 只有已提交文字，把组字段插回光标处。
  let caret = input.selectionStart ?? value.length
  caret = Math.max(0, Math.min(caret, value.length))
  if (caret <= basePos && value.length > baseValue.length && value.endsWith(suffix)) {
    // 光标还停在组字开始处、没跟上已提交文字的增长：插到后缀之前，
    // 别拼成「ya拉帝」。
    caret = value.length - suffix.length
  }
  return value.slice(0, caret) + data + value.slice(caret)
}
