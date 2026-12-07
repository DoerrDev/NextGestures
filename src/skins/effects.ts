/**
 * 皮肤特效：由程序自己实现，皮肤只能选择种类和调参数，不能带脚本。
 * 文件夹皮肤写在 skin.json 的 "effects" 里；单文件皮肤写在开头注释：@click ripple @background stars @transition fade
 */

export type BackgroundKind = 'particles' | 'stars' | 'bubbles'
export type TransitionKind = 'fade' | 'rise'

export interface SkinEffects {
  click: { type: 'ripple'; color: string } | null
  background: { type: BackgroundKind; color: string; count: number; speed: number; opacity: number } | null
  transition: TransitionKind | null
}

export const NO_EFFECTS: SkinEffects = { click: null, background: null, transition: null }

const BACKGROUNDS: BackgroundKind[] = ['particles', 'stars', 'bubbles']
const TRANSITIONS: TransitionKind[] = ['fade', 'rise']

const clamp = (v: unknown, min: number, max: number, dflt: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : dflt

/** 只接受颜色值本身（#hex、rgb()、hsl()、颜色名、var(--变量)），不接受任何可能发请求的写法 */
export function safeColor(v: unknown, dflt: string): string {
  if (typeof v !== 'string') return dflt
  const s = v.trim()
  if (!s || s.length > 64 || !/^[#a-z0-9(),.%\s/+-]+$/i.test(s) || /url|image|src|\\/i.test(s)) return dflt
  return s
}

/** "ripple" 或 { "type": "ripple", ... } 两种写法都认 */
function typed(v: unknown): Record<string, unknown> | null {
  if (typeof v === 'string') return { type: v.trim().toLowerCase() }
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, unknown>
    return { ...o, type: typeof o.type === 'string' ? o.type.trim().toLowerCase() : '' }
  }
  return null
}

export function parseEffects(raw: unknown): SkinEffects {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return NO_EFFECTS
  const r = raw as Record<string, unknown>
  const out: SkinEffects = { click: null, background: null, transition: null }

  const click = typed(r.click)
  if (click?.type === 'ripple') out.click = { type: 'ripple', color: safeColor(click.color, 'currentColor') }

  const bg = typed(r.background)
  if (bg && BACKGROUNDS.includes(bg.type as BackgroundKind)) {
    out.background = {
      type: bg.type as BackgroundKind,
      color: safeColor(bg.color, 'var(--accent)'),
      count: Math.round(clamp(bg.count, 5, 80, 36)),
      speed: clamp(bg.speed, 0.1, 3, 1),
      opacity: clamp(bg.opacity, 0.05, 1, 0.5),
    }
  }

  const tr = typeof r.transition === 'string' ? r.transition.trim().toLowerCase() : ''
  if (TRANSITIONS.includes(tr as TransitionKind)) out.transition = tr as TransitionKind
  return out
}
