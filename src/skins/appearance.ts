import { BRUSH_DEFAULTS, BRUSH_IDS, MAX_LIFETIME, RETIRED_BRUSHES, type BrushId, type WaveOptions } from './brushes'

const hex = '#RGB / #RGBA / #RRGGBB / #RRGGBBAA'
export const WAVE_BOUNDS = {
  waveAmplitude: [0, 32], waveLength: [36, 240], waveSpeed: [0, 2], trailLifetime: [0, MAX_LIFETIME],
} as const
export type WaveTuning = Partial<Record<keyof typeof WAVE_BOUNDS, number>>

/** Per-skin edits can override only these four fields, never the rest of the manifest. */
export function waveTuning(raw: unknown): WaveTuning {
  const { appearance } = parseAppearance(raw)
  return Object.fromEntries(Object.entries(appearance).filter(([key]) => Object.hasOwn(WAVE_BOUNDS, key)))
}

const fields = {
  trailBrush: BRUSH_IDS, trailAccent: hex, ...WAVE_BOUNDS,
  navArtHeight: [0, 240], toolbarArtHeight: [0, 16], paneArtHeight: [0, 16], settingsArtHeight: [0, 16],
  trailColor: hex, missColor: hex, glowColor: hex, trailWidth: [1, 16], glowBlur: [0, 40],
  hintColor: hex, hintBackground: hex, hintBorder: hex, hintRadius: [0, 32], hintShadow: [0, 40],
  hintFont: ['sans-serif', 'serif', 'monospace', 'system-ui'], hintSize: [12, 48],
  hintMotion: ['slide', 'fade', 'none'],
  canvasBackground: hex, gridColor: hex, gridSize: [8, 48], strokeColor: hex,
  strokeWidth: [1, 16], glyphColor: hex, rowHeight: [40, 80], cardPadding: [0, 20],
} as const

type Field = keyof typeof fields
type Value<T> = T extends readonly number[] ? number : T extends readonly string[] ? T[number] : string
export type Appearance = { [K in Field]?: Value<typeof fields[K]> }
export const APPEARANCE_KEY = 'ng-skin-appearance'
export const ENABLED_KEY = 'skinEnabled'

export function parseAppearance(raw: unknown) {
  const appearance: Appearance = {}
  const warnings: string[] = []
  if (raw === undefined) return { appearance, warnings }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { appearance, warnings: ['appearance (JSON object)'] }
  for (const [name, given] of Object.entries(raw)) {
    const retired = name === 'trailBrush' && typeof given === 'string' && Object.hasOwn(RETIRED_BRUSHES, given)
    const value = retired ? RETIRED_BRUSHES[given] : given
    if (!Object.hasOwn(fields, name)) {
      warnings.push(name)
      continue
    }
    const rule = fields[name as Field]
    let valid: boolean
    if (rule === hex) valid = typeof value === 'string' && /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)
    else if (typeof rule[0] === 'number') valid = typeof value === 'number' && Number.isFinite(value) && value >= rule[0] && value <= Number(rule[1])
    else valid = (rule as readonly unknown[]).includes(value)
    if (valid) Object.assign(appearance, { [name]: value })
    else warnings.push(name + ' (' + (typeof rule === 'string' ? rule : rule.join(typeof rule[0] === 'number' ? '–' : ' / ')) + ')')
  }
  return { appearance, warnings }
}

export function appearanceGuide() {
  return Object.entries(fields).map(([key, rule]) => key + '  ' + (typeof rule === 'string' ? rule : rule.join(typeof rule[0] === 'number' ? '–' : ' | '))).join('\n')
}

const trailKeys = ['trailColor', 'missColor', 'trailWidth', 'trailAccent', 'glowColor', 'glowBlur',
  'trailLifetime', 'waveAmplitude', 'waveLength', 'waveSpeed'] as const
export type TrailPatch = Pick<Appearance, typeof trailKeys[number]>

export function trailPatch(raw: unknown): TrailPatch {
  const { appearance } = parseAppearance(raw)
  return Object.fromEntries(trailKeys.filter(k => appearance[k] !== undefined).map(k => [k, appearance[k]]))
}

export function withTrail(skin: Appearance, brush: BrushId | null, patch: TrailPatch = {}): Appearance {
  if (!brush) return { ...skin, ...patch }
  const result = { ...skin, trailBrush: brush }
  for (const key of trailKeys) delete result[key]
  return { ...result, ...patch }
}

export function readOverlayAppearance(): Appearance {
  try {
    const { appearance } = parseAppearance(JSON.parse(localStorage.getItem(APPEARANCE_KEY) ?? '{}'))
    // Disabling skins still allows the independently selected trail.
    return localStorage.getItem(ENABLED_KEY) === '0'
      ? { trailBrush: appearance.trailBrush, ...trailPatch(appearance) }
      : appearance
  } catch {
    return {}
  }
}

/** 未被皮肤或笔刷自定义覆盖的个人基础设置。 */
export interface PersonalTrail {
  color: string
  missColor: string
  width: number
  glowColor: string
  glowBlur: number
}

export interface TrailStyle extends PersonalTrail, WaveOptions {
  brush: BrushId
  accent: string
  /** 松手后的留痕毫秒数，0 表示立即清除 */
  lifetime: number
}

/**
 * 逐字段合并：皮肤 > 个人设置 > 内置默认。
 * 笔刷自带光效，所以非实线笔刷只在皮肤明确写了 glowBlur 时才加整体辉光，不沿用个人辉光。
 */
export function resolveTrail(base: PersonalTrail, a: Appearance): TrailStyle {
  const brush = a.trailBrush ?? 'solid'
  const defaults = BRUSH_DEFAULTS[brush]
  return {
    color: a.trailColor ?? base.color, missColor: a.missColor ?? base.missColor,
    width: a.trailWidth ?? base.width, glowColor: a.glowColor ?? base.glowColor,
    glowBlur: a.glowBlur ?? (brush === 'solid' ? base.glowBlur : 0),
    ...(brush === 'resonance' && { waveAmplitude: a.waveAmplitude, waveLength: a.waveLength, waveSpeed: a.waveSpeed }),
    brush, accent: a.trailAccent ?? defaults.accent, lifetime: a.trailLifetime ?? defaults.lifetime,
  }
}

export function hintDecoration(a: Appearance) {
  return {
    backgroundColor: a.hintBackground, borderColor: a.hintBorder, fontFamily: a.hintFont,
    borderRadius: a.hintRadius === undefined ? undefined : a.hintRadius + 'px',
    boxShadow: a.hintShadow === undefined ? undefined : '0 4px ' + a.hintShadow + 'px #0005',
  }
}

/** Values come exclusively from the validated manifest. */
export function appearanceCss(a: Appearance) {
  const vars = {
    'nav-flex': a.navArtHeight ? '0 1 auto' : undefined,
    'nav-height': a.navArtHeight,
    'toolbar-height': a.toolbarArtHeight,
    'pane-height': a.paneArtHeight,
    'settings-height': a.settingsArtHeight,
    'canvas-bg': a.canvasBackground, 'grid-color': a.gridColor, 'grid-size': a.gridSize,
    'stroke-color': a.strokeColor ?? a.trailColor, 'stroke-width': a.strokeWidth ?? a.trailWidth,
    'glyph-color': a.glyphColor ?? a.trailColor, 'row-height': a.rowHeight, 'card-padding': a.cardPadding,
  }
  const declarations = Object.entries(vars).filter(([, v]) => v !== undefined)
    .map(([key, value]) => '--skin-' + key + ':' + value + (typeof value === 'number' ? 'px' : '')).join(';')
  return declarations ? '\n:root{' + declarations + '}' : ''
}
