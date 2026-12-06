/**
 * 输入法组字（composition）感知的搜索框绑定。
 *
 * 背景：安卓输入法打拼音时，字母留在输入法候选区、处于组字状态，
 * 输入框的 value 仍是空串——只监听 input 事件的话，组字期间拿到的
 * query 永远是空串，联想/过滤永远不出（iOS 输入法会先把字母放进
 * value，所以 iOS 正常、安卓不行）。
 *
 * 绑定后：
 * - 组字中（compositionstart → compositionend 之间）：input 事件跳过，
 *   改由 compositionupdate 的 e.data（当前拼音串，如 "lei"）驱动查询；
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
  const onCompositionStart = (): void => {
    composing = true
  }
  const onCompositionUpdate = (e: CompositionEvent): void => {
    onQuery(e.data ?? '', true)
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
