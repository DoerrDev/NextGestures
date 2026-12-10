// 手势轨迹：直接调用应用自己的笔刷（src/vendor/brushes.ts，由 scripts/sync-app.mjs 复制），按帧号算时间，渲染确定。
import React, { useLayoutEffect, useRef } from 'react'
import { useCurrentFrame, useVideoConfig } from 'remotion'
import { useStage } from './stage'
import { BRUSH_DEFAULTS, drawStroke, type BrushId, type Stroke, type TrailPoint } from '../vendor/brushes'
import { DEFAULT_TRAIL } from './theme'

export type Pt = [number, number]
export interface TrailSpec {
  brush: string
  color: string
  accent?: string
  width?: number
  lifetime?: number
  glow?: string
  glowBlur?: number
}
export interface GestureStroke {
  /** 起笔帧（相对所在 Sequence） */
  at: number
  /** 拐点，画面像素坐标 */
  pts: Pt[]
  /** 画完用多少帧 */
  dur: number
  style?: Partial<TrailSpec>
  /** 未识别时整笔换成灰色 */
  miss?: boolean
}

/** Chaikin 圆角两次，让折线像手画的（改自文档站 trail.ts 的 humanize） */
export function humanize(pts: Pt[], seed = 1): Pt[] {
  let p = pts.map((q) => [q[0], q[1]] as Pt)
  if (p.length > 6) return p
  for (let it = 0; it < 2; it++) {
    const out: Pt[] = [p[0]]
    for (let i = 0; i < p.length - 1; i++) {
      const [a, b] = [p[i], p[i + 1]]
      out.push([a[0] * 0.82 + b[0] * 0.18, a[1] * 0.82 + b[1] * 0.18], [a[0] * 0.18 + b[0] * 0.82, a[1] * 0.18 + b[1] * 0.82])
    }
    out.push(p[p.length - 1])
    p = out
  }
  let r = seed * 9301 + 49297
  const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647 - 0.5) * 3
  return p.map(([x, y], i) => (i === 0 || i === p.length - 1 ? [x, y] : [x + rnd(), y + rnd()]))
}

/** 加密采样并按「起笔慢、行笔快、收笔慢」分配时间（毫秒） */
export function timed(pts: Pt[], durMs: number): TrailPoint[] {
  const dense: Pt[] = []
  for (let i = 0; i < pts.length - 1; i++) {
    const [a, b] = [pts[i], pts[i + 1]]
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3))
    for (let j = 0; j < n; j++) dense.push([a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n])
  }
  dense.push(pts[pts.length - 1])
  const acc = [0]
  for (let i = 1; i < dense.length; i++) acc.push(acc[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]))
  const len = acc[acc.length - 1] || 1
  return dense.map(([x, y], i) => {
    const s = acc[i] / len
    let lo = 0,
      hi = 1
    for (let it = 0; it < 18; it++) {
      const mid = (lo + hi) / 2
      if (mid * mid * (3 - 2 * mid) < s) lo = mid
      else hi = mid
    }
    return { x, y, t: ((lo + hi) / 2) * durMs }
  })
}

const cache = new WeakMap<GestureStroke, TrailPoint[]>()
const pointsOf = (g: GestureStroke, fps: number) => {
  let p = cache.get(g)
  if (!p) {
    p = timed(humanize(g.pts, g.pts.length), (g.dur / fps) * 1000)
    cache.set(g, p)
  }
  return p
}

/** 笔尖在第 frame 帧的位置（光标跟着它走） */
export function tipAt(g: GestureStroke, frame: number, fps: number): Pt {
  const pts = pointsOf(g, fps)
  const t = ((frame - g.at) / fps) * 1000
  if (t <= 0) return [pts[0].x, pts[0].y]
  let last = pts[0]
  for (const p of pts) {
    if (p.t > t) break
    last = p
  }
  return [last.x, last.y]
}

export const TrailLayer: React.FC<{ strokes: GestureStroke[]; style?: TrailSpec }> = ({ strokes, style }) => {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const { width, height } = useStage()
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const cv = ref.current
    if (!cv) return
    const ctx = cv.getContext('2d')!
    ctx.clearRect(0, 0, width, height)
    const now = (frame / fps) * 1000
    for (const g of strokes) {
      const start = (g.at / fps) * 1000
      if (now < start) continue
      const spec = { ...DEFAULT_TRAIL, ...style, ...g.style }
      const brush = spec.brush as BrushId
      const all = pointsOf(g, fps)
      const end = start + (g.dur / fps) * 1000
      const life = spec.lifetime ?? BRUSH_DEFAULTS[brush]?.lifetime ?? 600
      if (now > end + life * 1.4 + 50) continue
      const points = all.filter((p) => start + p.t <= now).map((p) => ({ x: p.x, y: p.y, t: start + p.t }))
      if (points.length < 2) continue
      const stroke: Stroke = {
        points,
        down: now < end,
        end,
        style: { brush, color: spec.color, accent: spec.accent ?? BRUSH_DEFAULTS[brush]?.accent ?? '#fff', width: spec.width ?? 6, lifetime: life },
      }
      ctx.save()
      if (spec.glowBlur && !g.miss) {
        ctx.shadowColor = spec.glow ?? spec.color
        ctx.shadowBlur = spec.glowBlur
      }
      drawStroke(ctx, stroke, now, false, g.miss ? '#a1a1a1' : undefined)
      ctx.restore()
    }
  }, [frame, fps, width, height, strokes, style])
  return <canvas ref={ref} width={width} height={height} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} />
}
