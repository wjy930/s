/**
 * 深色模式（v1.1.4）：默认跟随系统（prefers-color-scheme），更多页可手动
 * 改成浅色 / 深色 / 跟随系统；手动选择存 localStorage，下次打开仍用它。
 * 主题只由 <html data-theme="light|dark"> 决定，配色全在 styles.css 的
 * :root / [data-theme="dark"] 两套令牌里，这里不写任何颜色。
 */
import { Capacitor } from '@capacitor/core'
import { StatusBar, Style } from '@capacitor/status-bar'

export type ThemePreference = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

const KEY = 'pca:theme'

/** 各主题下页面底色（与 styles.css 的 --bg 同步）：安卓状态栏背景用。 */
const BG: Record<ResolvedTheme, string> = { light: '#F5F6F8', dark: '#121417' }

const mq = (): MediaQueryList | null =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null

export function getThemePreference(): ThemePreference {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'light' || v === 'dark' || v === 'system') return v
  } catch {
    /* ignore */
  }
  return 'system'
}

export function resolveTheme(pref: ThemePreference): ResolvedTheme {
  if (pref === 'light') return 'light'
  if (pref === 'dark') return 'dark'
  return mq()?.matches ? 'dark' : 'light'
}

/** 把主题写到 <html> + theme-color meta + 安卓状态栏（原生壳才有）。 */
export function applyTheme(pref: ThemePreference = getThemePreference()): ResolvedTheme {
  const theme = resolveTheme(pref)
  document.documentElement.dataset.theme = theme
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (meta) meta.content = theme === 'dark' ? '#121417' : '#E8382A'
  if (Capacitor.isNativePlatform()) {
    void (async () => {
      try {
        await StatusBar.setBackgroundColor({ color: BG[theme] })
        await StatusBar.setStyle({ style: theme === 'dark' ? Style.Dark : Style.Light })
      } catch {
        /* 插件不可用时 CSS 安全区兜底 */
      }
    })()
  }
  return theme
}

export function setThemePreference(pref: ThemePreference): ResolvedTheme {
  try {
    localStorage.setItem(KEY, pref)
  } catch {
    /* ignore */
  }
  return applyTheme(pref)
}

let mqListenerAttached = false

/** 启动时调用一次：按保存的选择（或系统）落主题；跟随系统时系统切换自动跟。 */
export function initTheme(): ResolvedTheme {
  const theme = applyTheme()
  const m = mq()
  if (m && !mqListenerAttached) {
    mqListenerAttached = true
    const onChange = (): void => {
      if (getThemePreference() === 'system') applyTheme('system')
    }
    if (typeof m.addEventListener === 'function') m.addEventListener('change', onChange)
    else if (typeof m.addListener === 'function') m.addListener(onChange)
  }
  return theme
}
