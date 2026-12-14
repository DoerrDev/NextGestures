/**
 * 皮肤：覆盖 styles.css 里的设计令牌（CSS 变量）。
 * 预设写在 presets.ts；用户皮肤放在配置目录的 skins/ 下，由后端读出原文，这里解析元信息并校验。
 * 选中的皮肤注入到 <style id="ng-skin">，放在所有样式之后，切换时只替换内容，不用重启。
 * 注入前一律经过 sanitizeCss：去掉外部资源引用和不支持的 @规则。
 */
import { appearanceCss, parseAppearance, ENABLED_KEY, type Appearance } from './appearance'
import { NO_EFFECTS, parseEffects, type SkinEffects } from './effects'
import { sanitizeCss } from './sanitize'
import { persistFloatSkin } from './float'

export type Tone = 'light' | 'dark'
export type ThemeMode = 'system' | Tone

export interface Skin {
  script?: { source: string; digest: string }
  /** preset:<id> 或 user:<目录名/文件名> */
  id: string
  name: string
  author: string
  description: string
  source: 'preset' | 'dir' | 'file'
  /** 支持的明暗；只有一种时忽略明暗模式设置 */
  tones: Tone[]
  css: string
  error: SkinError | null
  /** 程序内置的特效（点击涟漪、动态背景、切页动画），皮肤只能选用 */
  effects: SkinEffects
  /** 被安全过滤去掉的外部引用和不支持的 @规则数，大于 0 时在皮肤卡片上提示 */
  appearance: Appearance
  warnings: string[]
  removed: number
}

export type SkinError =
  | { code: 'missing_css' | 'too_large' | 'json' }
  | { code: 'read'; detail: string }
  | { code: 'unclosed' | 'extra' | 'comment'; line: number }

/** 后端 list_skins 的返回 */
export interface RawSkin {
  script?: Skin['script'] | null
  id: string
  kind: 'dir' | 'file'
  css: string | null
  manifest: string | null
  error: 'missing_css' | 'too_large' | 'read' | null
  detail: string | null
}

export const DEFAULT_SKIN = 'preset:default'

/** 检查大括号和注释是否配对；返回第一个问题所在行，没有问题返回 null */
export function validateCss(css: string): SkinError | null {
  let line = 1
  const open: number[] = []
  let quote = ''
  for (let i = 0; i < css.length; i++) {
    const c = css[i]
    if (c === '\n') line++
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = ''
      continue
    }
    if (c === '/' && css[i + 1] === '*') {
      const start = line
      const end = css.indexOf('*/', i + 2)
      if (end < 0) return { code: 'comment', line: start }
      for (let j = i; j < end; j++) if (css[j] === '\n') line++
      i = end + 1
    } else if (c === '"' || c === "'") quote = c
    else if (c === '{') open.push(line)
    else if (c === '}') {
      if (!open.length) return { code: 'extra', line }
      open.pop()
    }
  }
  return open.length ? { code: 'unclosed', line: open[open.length - 1] } : null
}

/** 单文件皮肤的元信息写在开头注释里：@name 午夜 @base dark @author xx @description ... */
export function parseHeader(css: string): Record<string, string> {
  const m = /^\s*\/\*([\s\S]*?)\*\//.exec(css)
  const out: Record<string, string> = {}
  if (!m) return out
  for (const [, k, v] of m[1].matchAll(/@(\w+)[ \t]+([^@\r\n]*)/g)) out[k.toLowerCase()] = v.replace(/\*+$/, '').trim()
  return out
}

function tonesOf(css: string, base: unknown): Tone[] {
  const main: Tone = base === 'dark' ? 'dark' : 'light'
  const tones = new Set<Tone>([main])
  if (/\[data-theme\s*=\s*['"]?dark/.test(css)) tones.add('dark')
  if (/\[data-theme\s*=\s*['"]?light/.test(css)) tones.add('light')
  return (['light', 'dark'] as const).filter((t) => tones.has(t))
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

export function parseUserSkin(raw: RawSkin): Skin {
  const fallbackName = raw.kind === 'file' ? raw.id.replace(/\.css$/i, '') : raw.id
  const skin: Skin = {
    id: `user:${raw.id}`,
    script: raw.kind === 'dir' ? raw.script ?? undefined : undefined,
    name: fallbackName,
    author: '',
    description: '',
    source: raw.kind,
    tones: ['light'],
    css: raw.css ?? '',
    error: null,
    effects: NO_EFFECTS,
    appearance: {}, warnings: [], removed: 0,
  }
  if (raw.error) {
    skin.error = raw.error === 'read' ? { code: 'read', detail: raw.detail ?? '' } : { code: raw.error }
    return skin
  }
  let meta: Record<string, unknown> = {}
  if (raw.kind === 'dir' && raw.manifest != null) {
    try {
      const parsed: unknown = JSON.parse(raw.manifest)
      if (parsed && typeof parsed === 'object') meta = parsed as Record<string, unknown>
    } catch {
      skin.error = { code: 'json' }
    }
  } else if (raw.kind === 'file') meta = parseHeader(skin.css)
  skin.name = str(meta.name) || fallbackName
  skin.author = str(meta.author)
  skin.description = str(meta.description)
  skin.tones = tonesOf(skin.css, meta.base)
  skin.effects = parseEffects(raw.kind === 'dir' ? meta.effects : meta)
  Object.assign(skin, parseAppearance(meta.appearance))
  skin.css += appearanceCss(skin.appearance)
  skin.error ??= validateCss(skin.css)
  if (!skin.error) skin.removed = sanitizeCss(skin.css).removed
  return skin
}

export function resolveTone(skin: Skin | undefined, mode: ThemeMode, systemDark: boolean): Tone {
  const want: Tone = mode === 'system' ? (systemDark ? 'dark' : 'light') : mode
  if (!skin || skin.tones.includes(want)) return want
  return skin.tones[0]
}

/** 缩略图用的几种颜色：先取皮肤里写的变量，没写的用明暗基础色 */
const BASE: Record<Tone, Record<string, string>> = {
  light: { bg: '#f5f6f8', surface: '#ffffff', line: '#e6e8ec', text: '#1b1f27', accent: '#2f6fec', mica: '#eef0f4', 'c-ai': '#db2777' },
  dark: { bg: '#0f1115', surface: '#16191f', line: '#262b34', text: '#e7eaf0', accent: '#5b8ff9', mica: '#0b0d11', 'c-ai': '#f472b6' },
}

export function thumbColors(css: string, tone: Tone): Record<string, string> {
  const out = { ...BASE[tone] }
  // 只看对应明暗的块：深色优先读 [data-theme=dark] 块，其次 :root
  const blocks = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)]
  const pick = (sel: (s: string) => boolean) => {
    for (const [, s, body] of blocks) {
      if (!sel(s)) continue
      for (const [, k, v] of body.matchAll(/--([\w-]+)\s*:\s*([^;]+);?/g)) if (k in out) out[k] = v.trim()
    }
  }
  pick((s) => /:root/.test(s) && !/data-theme/.test(s))
  pick((s) => new RegExp(`data-theme\\s*=\\s*['"]?${tone}`).test(s))
  return out
}

const STYLE_ID = 'ng-skin'
const GUARD_ID = 'ng-skin-guard'
const CACHE = 'ng-skin-applied'

/**
 * 放在皮肤之后的保底规则：窗口看不见时暂停动画、系统要求减少动态效果时关掉动画。
 * styles.css 里也有同样的规则，但皮肤在它之后注入，可以用 !important 盖掉，这里再压一层。
 */
const GUARD = `:root[data-inactive] *, :root[data-inactive] *::before, :root[data-inactive] *::after { animation-play-state: paused !important; }
@media (prefers-reduced-motion: reduce) { :root *, :root *::before, :root *::after { animation: none !important; transition: none !important; } }`

function styleEl(id: string): HTMLStyleElement {
  let el = document.getElementById(id) as HTMLStyleElement | null
  if (!el) {
    el = document.createElement('style')
    el.id = id
  }
  // 始终放在 head 末尾，保证覆盖之后才插入的样式
  document.head.appendChild(el)
  return el
}

/**
 * 应用皮肤，并缓存一份，下次启动在 React 渲染前先套上，避免闪一下默认皮肤。
 * 悬停预览传 persist=false：只换样式，不写缓存，预览中途关窗也不会把预览的皮肤带到下次启动。
 */
export function applySkin(skinId: string, css: string, tone: Tone, persist = true) {
  const root = document.documentElement
  root.dataset.theme = tone
  root.dataset.skin = skinId
  const safe = sanitizeCss(css).css
  const el = styleEl(STYLE_ID)
  if (el.textContent !== safe) el.textContent = safe
  const guard = styleEl(GUARD_ID)
  if (guard.textContent !== GUARD) guard.textContent = GUARD
  if (!persist) return
  persistFloatSkin(safe, tone)
  try {
    localStorage.setItem(CACHE, JSON.stringify({ skinId, css: safe, tone }))
  } catch {
    // 存储不可用时只是启动时少了缓存
  }
}

export function applyCachedSkin() {
  try {
    if ((localStorage.getItem(ENABLED_KEY) ?? localStorage.getItem('skinEffects')) === '0') return
    const v = JSON.parse(localStorage.getItem(CACHE) ?? 'null') as { skinId: string; css: string; tone: Tone } | null
    if (v && typeof v.css === 'string') applySkin(v.skinId, v.css, v.tone === 'dark' ? 'dark' : 'light')
  } catch {
    // 缓存损坏就忽略，等皮肤列表加载后再应用
  }
}
