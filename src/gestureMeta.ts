import type { Action, Gesture, Point, Region, TriggerButton } from './api'
import { hasHotkey } from './api'
import { score } from './conflicts'
import { t } from './i18n'

/* ---------- 轨迹方向 ---------- */

export type Dir = 'U' | 'D' | 'L' | 'R'
export const DIRS: Dir[] = ['U', 'R', 'D', 'L']
export const ARROW: Record<Dir, string> = { U: '↑', D: '↓', L: '←', R: '→' }
/** 屏幕坐标系里各方向的角度（y 轴向下） */
export const DIR_ANGLE: Record<Dir, number> = { U: -90, R: 0, D: 90, L: 180 }

export interface Run {
  d: Dir
  len: number
}

function bbox(pts: Point[]) {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x)
    y0 = Math.min(y0, y)
    x1 = Math.max(x1, x)
    y1 = Math.max(y1, y)
  }
  return { x0, y0, x1, y1 }
}

function densify(pts: Point[], step: number): Point[] {
  const out: Point[] = [pts[0]]
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step))
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])
  }
  return out
}

/** 把轨迹量化成上 / 下 / 左 / 右的笔段，过短的抖动段会被并入相邻笔段 */
export function runsOf(pts: Point[]): Run[] {
  if (pts.length < 2) return []
  const b = bbox(pts)
  const diag = Math.hypot(b.x1 - b.x0, b.y1 - b.y0)
  if (diag < 1e-6) return []
  const step = diag * 0.07
  const runs: Run[] = []
  let anchor = pts[0]
  for (const p of densify(pts, step / 3)) {
    const dx = p[0] - anchor[0]
    const dy = p[1] - anchor[1]
    const len = Math.hypot(dx, dy)
    if (len < step) continue
    const d: Dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'R' : 'L') : dy > 0 ? 'D' : 'U'
    const last = runs[runs.length - 1]
    if (last && last.d === d) last.len += len
    else runs.push({ d, len })
    anchor = p
  }
  if (!runs.length) return []
  const max = Math.max(...runs.map((r) => r.len))
  const merged: Run[] = []
  for (const r of runs) {
    if (r.len < max * 0.2) continue
    const last = merged[merged.length - 1]
    if (last && last.d === r.d) last.len += r.len
    else merged.push({ ...r })
  }
  return merged
}

/** 方向序列，例如 "DR" 表示先下后右 */
export const seqOf = (pts: Point[]): string => runsOf(pts).map((r) => r.d).join('')
export const arrows = (seq: string): string => [...seq].map((c) => ARROW[c as Dir] ?? '').join('')

/** 等比缩放到 [x, y, w, h] 框内并居中 */
export function fitPoints(pts: Point[], x: number, y: number, w: number, h: number): Point[] {
  const b = bbox(pts)
  const s = Math.min(w / Math.max(b.x1 - b.x0, 1e-3), h / Math.max(b.y1 - b.y0, 1e-3))
  const ox = x + (w - (b.x1 - b.x0) * s) / 2 - b.x0 * s
  const oy = y + (h - (b.y1 - b.y0) * s) / 2 - b.y0 * s
  return pts.map(([px, py]) => [px * s + ox, py * s + oy])
}

/* ---------- 与后端一致的模板归一化（crates/core/src/recognizer.rs） ---------- */

const NUM_POINTS = 64
const SQUARE_SIZE = 250

function resample(pts: Point[], n: number): Point[] {
  let total = 0
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  const interval = total / (n - 1)
  const out: Point[] = [pts[0]]
  let prev = pts[0]
  let acc = 0
  let i = 1
  while (i < pts.length && out.length < n) {
    const cur = pts[i]
    const seg = Math.hypot(cur[0] - prev[0], cur[1] - prev[1])
    if (acc + seg >= interval && seg > 0) {
      const t = Math.min(1, Math.max(0, (interval - acc) / seg))
      const np: Point = [prev[0] + t * (cur[0] - prev[0]), prev[1] + t * (cur[1] - prev[1])]
      out.push(np)
      prev = np
      acc = 0
    } else {
      acc += seg
      prev = cur
      i++
    }
  }
  while (out.length < n) out.push(pts[pts.length - 1])
  return out
}

/** 重采样 → 等比缩放 → 质心平移，与后端保存的模板格式相同 */
export function normalizeStroke(raw: Point[]): Point[] | null {
  const pts = raw.filter((p, i) => i === 0 || Math.hypot(p[0] - raw[i - 1][0], p[1] - raw[i - 1][1]) > 1e-4)
  if (pts.length < 2) return null
  const out = resample(pts, NUM_POINTS)
  const b = bbox(out)
  const m = Math.max(b.x1 - b.x0, b.y1 - b.y0)
  if (m <= 1e-4) return null
  const s = SQUARE_SIZE / m
  const cx = out.reduce((a, p) => a + p[0] * s, 0) / out.length
  const cy = out.reduce((a, p) => a + p[1] * s, 0) / out.length
  return out.map(([x, y]) => [Math.round((x * s - cx) * 100) / 100, Math.round((y * s - cy) * 100) / 100])
}

/** 合成模板的时间轴：匀速画完 */
export const evenTimes = (n: number): number[] => Array.from({ length: n }, (_, i) => Math.round((i / Math.max(1, n - 1)) * 700))

/** 由方向序列合成一条折线模板，用于在地图空位上直接新建 */
export function templateFromSeq(seq: string): { points: Point[]; times: number[] } | null {
  const V: Record<Dir, Point> = { U: [0, -1], D: [0, 1], L: [-1, 0], R: [1, 0] }
  const OPP: Record<Dir, Dir> = { U: 'D', D: 'U', L: 'R', R: 'L' }
  let p: Point = [0, 0]
  let prev: Dir | '' = ''
  const out: Point[] = [p]
  for (const c of seq as Iterable<Dir>) {
    let [vx, vy] = V[c]
    // 折返笔画稍微错开，否则来回两段重叠成一条线
    if (prev && OPP[prev] === c) {
      if (vx === 0) vx = 0.35
      else vy = 0.35
    }
    p = [p[0] + vx * 100, p[1] + vy * 100]
    out.push(p)
    prev = c
  }
  const points = normalizeStroke(out)
  return points ? { points, times: evenTimes(points.length) } : null
}

/* ---------- 触发方式 ---------- */

export type TriggerKind = 'path' | 'edge' | 'hotkey' | 'none'

export function triggerKind(g: Gesture): TriggerKind {
  if (g.region) return 'edge'
  if (g.points.length > 0 || g.wheel.length > 0) return 'path'
  if (hasHotkey(g)) return 'hotkey'
  return 'none'
}

/** 用 getter 惰性取文案：切换语言后无需重建对象 */
export const TRIGGER_SHORT: Record<TriggerButton, string> = {
  get Right() { return t('trigRight') },
  get Middle() { return t('trigMiddle') },
  get X1() { return t('trigX1') },
  get X2() { return t('trigX2') },
}

export const REGION_ARROW: Record<Region, string> = {
  TopLeft: '↖',
  Top: '↑',
  TopRight: '↗',
  Right: '→',
  BottomRight: '↘',
  Bottom: '↓',
  BottomLeft: '↙',
  Left: '←',
}

/* ---------- 动作分类 ---------- */

export type ActCat = 'key' | 'url' | 'app' | 'tool' | 'ai' | 'other'

export function actionCat(action: Action): ActCat {
  switch (action.kind) {
    case 'hotkey':
    case 'key_sequence':
      return 'key'
    case 'open_url':
    case 'http_request':
      return 'url'
    case 'launch_app':
    case 'command':
      return 'app'
    case 'screenshot':
    case 'pin':
    case 'record_region':
      return 'tool'
    case 'ai_custom':
      return 'ai'
    default:
      return 'other'
  }
}

export const CAT_COLOR: Record<ActCat, string> = {
  key: 'var(--c-key)',
  url: 'var(--c-url)',
  app: 'var(--c-app)',
  tool: 'var(--c-tool)',
  ai: 'var(--c-ai)',
  other: 'var(--text-3)',
}

export const CAT_LABEL: Record<ActCat, string> = {
  get key() { return t('catKey') },
  get url() { return t('catUrl') },
  get app() { return t('catApp') },
  get tool() { return t('catTool') },
  get ai() { return t('catAi') },
  get other() { return t('catOther') },
}

/** 列表分组标题，顺序即分组顺序 */
export const catGroups = (): [ActCat, string][] => [
  ['key', t('grpKey')],
  ['url', t('grpUrl')],
  ['app', t('grpApp')],
  ['tool', t('grpTool')],
  ['ai', t('grpAi')],
  ['other', t('catOther')],
]

/* ---------- 试一试：用与后端相同的打分规则匹配一笔 ---------- */

export interface MatchResult {
  seq: string
  ranked: { g: Gesture; s: number }[]
}

/** 只比对纯轨迹手势（无滚轮），左键收尾的手势单独标记，由调用方提示 */
export function matchStroke(raw: Point[], gestures: Gesture[], trigger: TriggerButton): MatchResult | null {
  const norm = normalizeStroke(raw)
  if (!norm) return null
  const ranked = gestures
    .filter((g) => g.enabled && g.action.kind !== 'unsupported' && !g.region && g.trigger === trigger
      && g.wheel.length === 0 && g.points.length === norm.length)
    .map((g) => ({ g, s: Math.max(0, Math.min(1, score(g.points, norm))) }))
    .sort((a, b) => b.s - a.s)
  return { seq: seqOf(raw), ranked }
}
