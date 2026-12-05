/**
 * 页内跳转。
 *
 * 直接设相同 hash 不会触发 hashchange，main.ts 的 render() 也就不会跑——
 * 比如已在 #/feedback 时再点菜单里的留言板，页面不会重新渲染。
 * 所以 hash 已是目标值时手动派发一次 hashchange，强制重新渲染。
 * （render() 只读当前 hash，不依赖事件的 oldURL/newURL，合成事件够用。）
 *
 * 跳转不用 location.hash 赋值，改用 history.pushState：实测 Chrome / Safari
 * 对 location.hash 赋值也会触发 popstate（回声），main.ts 的 popstate 处理
 * （左滑回首页）会把回声误认成返回手势、把刚打开的页又弹回首页；
 * pushState 不触发 popstate 也不触发 hashchange，所以手动派发 hashchange
 * 渲染——程序内跳转从此不再产生 popstate，popstate 只来自真实前进/后退手势。
 */
export function navigateTo(hash: string): void {
  if (window.location.hash === hash) {
    window.dispatchEvent(new Event('hashchange'))
  } else {
    history.pushState(null, '', hash)
    window.dispatchEvent(new Event('hashchange'))
  }
}
