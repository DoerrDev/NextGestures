import zhCN from './locales/zh-CN.json'
import zhTW from './locales/zh-TW.json'
import en from './locales/en.json'

/**
 * 多语言：每种语言一份 src/locales/<code>.json。
 * zh-CN 是基准（全量），其它语言缺少的 key 回退到 zh-CN，所以可以逐步补翻译。
 * 新增语言：加一份 json，再在 LANGS 里登记一行。
 */
export type Key = keyof typeof zhCN
type Dict = Partial<Record<Key, string>>

export const LANGS = [
  { code: 'zh-CN', label: '简体中文' },
  { code: 'zh-TW', label: '繁體中文（台灣）' },
  { code: 'en', label: 'English' },
] as const

export type Lang = (typeof LANGS)[number]['code']

/** settings.language 的取值：具体语言，或 auto（跟随系统） */
export const AUTO = 'auto'

const dicts: Record<Lang, Dict> = { 'zh-CN': zhCN, 'zh-TW': zhTW, en }
const FALLBACK: Lang = 'zh-CN'

/** 把系统语言（navigator.language）映射到支持的语言，没有匹配项时用 zh-CN */
export function detectLang(tag: string = navigator.language): Lang {
  const s = tag.toLowerCase()
  if (s.startsWith('zh')) return /-(tw|hk|mo)|hant/.test(s) ? 'zh-TW' : 'zh-CN'
  if (s.startsWith('en')) return 'en'
  return FALLBACK
}

export function resolveLang(setting: string): Lang {
  if (setting === AUTO || !setting) return detectLang()
  return setting in dicts ? (setting as Lang) : FALLBACK
}

/** 各窗口同源，localStorage 让独立窗口启动时同步拿到上次的语言，不必等 get_config */
const STORE = 'ng-lang'

function stored(): string {
  try {
    return localStorage.getItem(STORE) ?? FALLBACK
  } catch {
    return FALLBACK
  }
}

let current: Lang = resolveLang(stored())

export function setLang(setting: string) {
  current = resolveLang(setting)
  try {
    localStorage.setItem(STORE, setting)
  } catch {
    // 个别 WebView 禁用存储，忽略
  }
  document.documentElement.lang = current
}

export function getLang(): Lang {
  return current
}

/** 取文案；带 {name} 占位符的文案用 params 填充，如 t('toastDeleted', { name })；英文单复数写成 {n?item:items} */
export function t(key: Key, params?: Record<string, string | number>): string {
  const text = dicts[current][key] ?? zhCN[key]
  if (!params) return text
  // 英文单复数：{n?gesture:gestures} 在 n 为 1 时取前者
  return text
    .replace(/\{(\w+)\?([^:}]*):([^}]*)\}/g, (m, k: string, one: string, many: string) => (k in params ? (Number(params[k]) === 1 ? one : many) : m))
    .replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m))
}
