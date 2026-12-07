/**
 * 皮肤 CSS 的安全过滤：皮肤可能来自网络，不能让它向外发请求。
 * 外部请求是 CSS 唯一的「外传」通道（属性选择器 + url() 可以把页面内容逐字发出去），
 * 所以只放行 data: 和 #片段 引用；@import 和其它不认识的 @规则 一律丢掉。
 *
 * 不用正则硬扫原文：CSS 允许转义（\75 rl( 就是 url(），手写解析很容易漏。
 * 这里让浏览器自己解析成 CSSOM，逐条声明检查后再序列化回去，注入页面的只有序列化结果。
 */

/** 去掉 CSS 转义，得到浏览器实际看到的文字 */
export function decodeEscapes(s: string): string {
  return s
    .replace(/\\([0-9a-fA-F]{1,6})[ \t\n\r\f]?/g, (_, hex: string) => {
      const n = parseInt(hex, 16)
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '�'
    })
    .replace(/\\(.)/gs, '$1')
}

const SAFE_REF = /^(data:|#)/i

/** 一个属性值（或一段声明）里是否引用了外部资源 */
export function unsafeValue(value: string): boolean {
  const v = decodeEscapes(value).replace(/\/\*[\s\S]*?\*\//g, '').toLowerCase()
  // url() / src()：参数必须是 data: 或 #片段
  for (const m of v.matchAll(/(?:url|src)\(\s*(['"]?)([^'")]*)/g)) {
    if (!SAFE_REF.test(m[2].trim())) return true
  }
  // image-set() / cross-fade() 可以直接写字符串地址，也可能把地址藏在 var() 里
  if (/image-set\(|cross-fade\(/.test(v)) {
    if (/var\(/.test(v)) return true
    for (const m of v.matchAll(/(["'])(.*?)\1/g)) if (!SAFE_REF.test(m[2].trim())) return true
  }
  return false
}

/** 粗查整段文字，用于浏览器不支持 CSSOM 构造时的兜底 */
function unsafeText(css: string): boolean {
  return unsafeValue(css) || /@import/i.test(decodeEscapes(css))
}

type Style = CSSStyleDeclaration

function cleanStyle(st: Style): number {
  let removed = 0
  for (let i = st.length - 1; i >= 0; i--) {
    const p = st[i]
    if (unsafeValue(st.getPropertyValue(p))) {
      st.removeProperty(p)
      removed++
    }
  }
  // 含 var() 的简写属性在展开前没有长属性值可查，整块再看一遍，还有问题就清空这条规则
  if (unsafeValue(st.cssText)) {
    st.cssText = ''
    removed++
  }
  return removed
}

const has = (name: string) => typeof (globalThis as Record<string, unknown>)[name] === 'function'
const is = (rule: CSSRule, name: string) =>
  has(name) && rule instanceof ((globalThis as unknown as Record<string, new () => CSSRule>)[name])

/** 清理一组规则，返回去掉的声明/规则数 */
function cleanRules(list: CSSRuleList, owner: { deleteRule(i: number): void }): number {
  let removed = 0
  for (let i = list.length - 1; i >= 0; i--) {
    const rule = list[i]
    if (is(rule, 'CSSStyleRule')) {
      const r = rule as CSSStyleRule
      removed += cleanStyle(r.style)
      // CSS 嵌套：样式规则里还可以有子规则
      const kids = (r as unknown as { cssRules?: CSSRuleList }).cssRules
      if (kids?.length) removed += cleanRules(kids, r as unknown as { deleteRule(i: number): void })
    } else if (is(rule, 'CSSFontFaceRule')) {
      removed += cleanStyle((rule as CSSFontFaceRule).style)
    } else if (is(rule, 'CSSKeyframesRule')) {
      const kf = (rule as CSSKeyframesRule).cssRules
      for (let j = 0; j < kf.length; j++) removed += cleanStyle((kf[j] as CSSKeyframeRule).style)
    } else if (
      is(rule, 'CSSMediaRule') ||
      is(rule, 'CSSSupportsRule') ||
      is(rule, 'CSSLayerBlockRule') ||
      is(rule, 'CSSContainerRule')
    ) {
      const g = rule as CSSGroupingRule
      removed += cleanRules(g.cssRules, g)
    } else if (is(rule, 'CSSLayerStatementRule')) {
      // @layer a, b; 只声明顺序，没有内容
    } else if (is(rule, 'CSSPropertyRule') && !unsafeValue((rule as CSSPropertyRule).initialValue ?? '')) {
      // @property：初始值也可能是图片
    } else {
      // @import、@namespace、@page 以及以后新增的 @规则：不认识的一律不要
      owner.deleteRule(i)
      removed++
    }
  }
  return removed
}

export interface Sanitized {
  css: string
  /** 被去掉的外部引用和不支持的规则数 */
  removed: number
}

const cache = new Map<string, Sanitized>()

export function sanitizeCss(css: string): Sanitized {
  if (!css.trim()) return { css: '', removed: 0 }
  const hit = cache.get(css)
  if (hit) return hit
  let out: Sanitized
  if (has('CSSStyleSheet') && 'replaceSync' in CSSStyleSheet.prototype) {
    const sheet = new CSSStyleSheet()
    // 构造出来的样式表本身就不执行 @import，也不会因为解析而发请求（只在规则生效时才加载资源）
    sheet.replaceSync(css)
    // 构造的样式表直接丢弃 @import，不会出现在 cssRules 里，单独计数好提示用户
    const imports = decodeEscapes(css).match(/@import\b/gi)?.length ?? 0
    const removed = cleanRules(sheet.cssRules, sheet) + imports
    out = { css: Array.from(sheet.cssRules, (r) => r.cssText).join('\n'), removed }
  } else {
    // 极老的 WebView：没法安全解析，含外部引用就整套不用
    out = unsafeText(css) ? { css: '', removed: 1 } : { css, removed: 0 }
  }
  if (cache.size > 32) cache.clear()
  cache.set(css, out)
  return out
}
