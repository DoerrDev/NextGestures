/**
 * 浮层窗口（托盘菜单、截图框选、标注工具栏、贴图、录屏条）的皮肤。
 *
 * 浮层不加载 styles.css，只用 float.css 里的 --float-* 令牌。主窗口套皮肤时，
 * 从皮肤里摘出浮层用得到的部分写进 localStorage，浮层窗口读出来注入，并监听 storage 事件实时跟随：
 * - :root / [data-theme] 块里的 CSS 变量：老皮肤的 --surface、--accent 等会被 float.css 自动映射过来；
 *   新皮肤也可以直接写 --float-bg 之类的令牌单独定制浮层。
 * - 选择器以 [data-float] 开头的规则：专门给浮层写的样式（主窗口没有 data-float，不受影响）。
 * - @keyframes / @font-face：上面的规则可能用到。
 */
import { sanitizeCss } from './sanitize'

export type FloatKind = 'tray' | 'capture' | 'toolbar' | 'pin' | 'recorder' | 'ai'

export const FLOAT_KEY = 'ng-float-skin'
const STYLE_ID = 'ng-float-skin'
const GUARD_ID = 'ng-float-guard'

/** 浮层窗口都是透明窗口：皮肤不能给页面铺底色，也要服从减少动态效果 */
const GUARD = `:root[data-float], :root[data-float] body { background: transparent !important; }
@media (prefers-reduced-motion: reduce) { :root *, :root *::before, :root *::after { animation: none !important; transition: none !important; } }`

const THEME_SELECTOR = /^(?::root)?(?:\[data-theme\s*=\s*['"]?(?:light|dark)['"]?\])?$/
/** [data-float…] 开头，前面可以带 :root 和明暗，如 :root[data-theme='dark'][data-float] .tm */
const FLOAT_SELECTOR = /^(?::root)?(?:\[data-theme[^\]]*\])?\[data-float[\]=~|^$*\s]/

const has = (name: string) => typeof (globalThis as Record<string, unknown>)[name] === 'function'
const is = (rule: CSSRule, name: string) =>
  has(name) && rule instanceof ((globalThis as unknown as Record<string, new () => CSSRule>)[name])

function selectors(text: string): string[] {
  return text.split(',').map((s) => s.trim()).filter(Boolean)
}

function pick(rules: CSSRuleList): string[] {
  const out: string[] = []
  for (const rule of Array.from(rules)) {
    if (is(rule, 'CSSStyleRule')) {
      const r = rule as CSSStyleRule
      const list = selectors(r.selectorText)
      if (list.length && list.every((s) => FLOAT_SELECTOR.test(s))) {
        out.push(r.cssText)
      } else if (list.length && list.every((s) => THEME_SELECTOR.test(s.replace(/\s+/g, '')))) {
        const vars: string[] = []
        for (let i = 0; i < r.style.length; i++) {
          const p = r.style[i]
          if (p.startsWith('--')) vars.push(`${p}:${r.style.getPropertyValue(p)}`)
        }
        if (vars.length) out.push(`${r.selectorText}{${vars.join(';')}}`)
      }
    } else if (is(rule, 'CSSKeyframesRule') || is(rule, 'CSSFontFaceRule')) {
      out.push(rule.cssText)
    } else if (is(rule, 'CSSMediaRule') || is(rule, 'CSSSupportsRule')) {
      const g = rule as CSSMediaRule
      const inner = pick(g.cssRules)
      if (inner.length) out.push(`@${is(rule, 'CSSMediaRule') ? 'media' : 'supports'} ${g.conditionText}{${inner.join('\n')}}`)
    }
  }
  return out
}

/** 从（已安全过滤的）皮肤 CSS 里摘出浮层用得到的部分 */
export function floatCss(safeCss: string): string {
  if (!safeCss.trim() || !has('CSSStyleSheet') || !('replaceSync' in CSSStyleSheet.prototype)) return ''
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(safeCss)
  return pick(sheet.cssRules).join('\n')
}

/** 主窗口调用：把当前皮肤的浮层部分写给其他窗口 */
export function persistFloatSkin(safeCss: string, tone: 'light' | 'dark') {
  try {
    const value = JSON.stringify({ css: floatCss(safeCss), tone })
    if (localStorage.getItem(FLOAT_KEY) !== value) localStorage.setItem(FLOAT_KEY, value)
  } catch {
    // 存储不可用时浮层保持默认外观
  }
}

function styleEl(id: string): HTMLStyleElement {
  let el = document.getElementById(id) as HTMLStyleElement | null
  if (!el) {
    el = document.createElement('style')
    el.id = id
  }
  document.head.appendChild(el)
  return el
}

function read(): { css: string; tone: 'light' | 'dark' | null } {
  try {
    // 关掉皮肤时主窗口会写入默认皮肤（空 CSS），明暗仍然跟随主窗口
    const v = JSON.parse(localStorage.getItem(FLOAT_KEY) ?? 'null') as { css?: unknown; tone?: unknown } | null
    const tone = v?.tone === 'dark' || v?.tone === 'light' ? v.tone : null
    return { css: typeof v?.css === 'string' ? v.css : '', tone }
  } catch {
    return { css: '', tone: null }
  }
}

/** 浮层窗口启动时调用：标记窗口类型、套上皮肤，并跟随主窗口切换皮肤和明暗 */
export function initFloatSkin(kind: FloatKind) {
  const root = document.documentElement
  root.dataset.float = kind
  const system = matchMedia('(prefers-color-scheme: dark)')
  const apply = () => {
    const { css, tone } = read()
    root.dataset.theme = tone ?? (system.matches ? 'dark' : 'light')
    // 写入前再过滤一遍：localStorage 里的内容不一定是本程序写的
    const safe = sanitizeCss(css).css
    const el = styleEl(STYLE_ID)
    if (el.textContent !== safe) el.textContent = safe
    const guard = styleEl(GUARD_ID)
    if (guard.textContent !== GUARD) guard.textContent = GUARD
  }
  apply()
  window.addEventListener('storage', (event) => {
    if (event.key === null || event.key === FLOAT_KEY) apply()
  })
  system.addEventListener('change', apply)
}
