/**
 * 页内跳转：设 window.location.hash。
 *
 * 直接设相同 hash 不会触发 hashchange，main.ts 的 render() 也就不会跑——
 * 比如已在 #/feedback 时再点菜单里的留言板，页面不会重新渲染。
 * 所以 hash 已是目标值时手动派发一次 hashchange，强制重新渲染。
 * （render() 只读当前 hash，不依赖事件的 oldURL/newURL，合成事件够用。）
 */
export function navigateTo(hash: string): void {
  if (window.location.hash === hash) {
    window.dispatchEvent(new Event('hashchange'))
  } else {
    window.location.hash = hash
  }
}
