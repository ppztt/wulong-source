// 主题：浅色 / 深色 / 跟随系统
// 颜色全部收在 style.css 的 CSS 变量里，这里只负责在 <html> 上挂 data-theme，
// 并在“跟随系统”时监听系统偏好变化。index.html 里有一段同样的内联逻辑，
// 用于首帧前就定好主题，避免浅色闪一下再变深。

const KEY = 'bk_theme'
const MODES = ['system', 'light', 'dark']

let media = null
let onChange = null

export function getThemeMode() {
  const v = localStorage.getItem(KEY)
  return MODES.includes(v) ? v : 'system'
}

function systemDark() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches
}

function apply() {
  const mode = getThemeMode()
  const dark = mode === 'dark' || (mode === 'system' && systemDark())
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', dark ? '#0B1220' : '#2F6BFF')
}

export function setThemeMode(mode) {
  if (!MODES.includes(mode)) return
  localStorage.setItem(KEY, mode)
  apply()
}

export function initTheme() {
  apply()
  if (typeof matchMedia !== 'function') return
  media = matchMedia('(prefers-color-scheme: dark)')
  onChange = () => { if (getThemeMode() === 'system') apply() }
  if (media.addEventListener) media.addEventListener('change', onChange)
  else if (media.addListener) media.addListener(onChange)
}
