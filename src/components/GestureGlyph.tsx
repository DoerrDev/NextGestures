import type { CSSProperties } from 'react'
import { isHotkeyOnly, type Gesture, type Point, type Region } from '../api'
import { fitPoints } from '../gestureMeta'
import { t } from '../i18n'
import { keyLabel } from '../keyLabels'

const fx = (n: number) => Math.round(n * 10) / 10

export const polyPath = (pts: Point[]) => 'M' + pts.map((p) => `${fx(p[0])} ${fx(p[1])}`).join(' L')

/** 终点箭头：沿最后一段的方向画一个 V */
export function arrowHead(pts: Point[], len = 7): string {
  const e = pts[pts.length - 1]
  let p: Point | null = null
  for (let i = pts.length - 2; i >= 0; i--) {
    if (Math.hypot(pts[i][0] - e[0], pts[i][1] - e[1]) > 1) {
      p = pts[i]
      break
    }
  }
  if (!p) return ''
  const a = Math.atan2(e[1] - p[1], e[0] - p[0])
  const w1 = a + Math.PI * 0.82
  const w2 = a - Math.PI * 0.82
  return `M${fx(e[0] + len * Math.cos(w1))} ${fx(e[1] + len * Math.sin(w1))} L${fx(e[0])} ${fx(e[1])} L${fx(e[0] + len * Math.cos(w2))} ${fx(e[1] + len * Math.sin(w2))}`
}

/** 列表缩略图：悬停时沿 stroke-dashoffset 重画一遍 */
function PathGlyph({ points, size }: { points: Point[]; size: number }) {
  const pts = fitPoints(points, 6, 6, 28, 28)
  const d = polyPath(pts)
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <path className="p-ghost" d={d} />
      <path className="p-main" d={d} pathLength={1} />
      <circle className="p-start" cx={fx(pts[0][0])} cy={fx(pts[0][1])} r={2.8} />
      <path className="p-head" d={arrowHead(pts)} />
    </svg>
  )
}

/** 地图节点里的轨迹符号，以 (0,0) 为中心 */
export function MapGlyph({ points, size }: { points: Point[]; size: number }) {
  const pts = fitPoints(points, -size / 2, -size / 2, size, size)
  return (
    <g fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
      <path d={polyPath(pts)} />
      <path d={arrowHead(pts, size * 0.22)} />
      <circle cx={fx(pts[0][0])} cy={fx(pts[0][1])} r={2.4} fill="currentColor" stroke="none" />
    </g>
  )
}

const ZONE_MARK: Record<Region, string> = {
  TopLeft: 'M7 15 V9 Q7 7 9 7 H15',
  TopRight: 'M25 7 H31 Q33 7 33 9 V15',
  BottomRight: 'M33 25 V31 Q33 33 31 33 H25',
  BottomLeft: 'M15 33 H9 Q7 33 7 31 V25',
  Top: 'M14 7 H26',
  Bottom: 'M14 33 H26',
  Left: 'M7 14 V26',
  Right: 'M33 14 V26',
}

function ZoneGlyph({ g, size }: { g: Gesture; size: number }) {
  const region = g.region!
  const dir = g.wheel[0]
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke="currentColor"
      strokeLinecap="round" strokeLinejoin="round">
      <rect x={6} y={6} width={28} height={28} rx={4} strokeWidth={1.3} opacity={0.35} />
      <path d={ZONE_MARK[region]} strokeWidth={3.2} />
      <rect x={16} y={14} width={8} height={12} rx={4} strokeWidth={1.5} />
      {dir ? (
        <path className="wa" style={{ '--dy': dir === 'Down' ? '2px' : '-2px' } as CSSProperties} strokeWidth={1.6}
          d={dir === 'Down' ? 'M20 16.5v3M18.6 18.3 20 19.7l1.4-1.4' : 'M20 19.5v-3M18.6 17.7 20 16.3l1.4 1.4'} />
      ) : (
        <path d="M20 14v4" strokeWidth={1.5} />
      )}
    </svg>
  )
}

/** 按住某键再滚轮、但没有画轨迹 */
function WheelGlyph({ g, size }: { g: Gesture; size: number }) {
  const down = g.wheel[0] !== 'Up'
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke="currentColor"
      strokeLinecap="round" strokeLinejoin="round">
      <rect x={12} y={7} width={16} height={26} rx={8} strokeWidth={1.6} />
      {g.trigger === 'Right' && <path d="M20 7a8 8 0 0 1 8 8v2h-8z" fill="currentColor" fillOpacity={0.35} stroke="none" />}
      <path d="M20 7v10M12 17h16" strokeWidth={1.3} />
      <path className="wa" style={{ '--dy': down ? '2px' : '-2px' } as CSSProperties} strokeWidth={1.7}
        d={down ? 'M33 12v9M30.5 18.5 33 21l2.5-2.5' : 'M33 21v-9M30.5 14.5 33 12l2.5 2.5'} />
    </svg>
  )
}

export function GestureGlyph({ g, size = 32 }: { g: Gesture; size?: number }) {
  if (isHotkeyOnly(g)) {
    const keys = g.hotkey ?? []
    return <span className="gcap">{keyLabel(keys[keys.length - 1] ?? '').slice(0, 5)}</span>
  }
  if (g.region) return <ZoneGlyph g={g} size={size} />
  if (g.points.length >= 2) return <PathGlyph points={g.points} size={size} />
  if (g.wheel.length > 0) return <WheelGlyph g={g} size={size} />
  return <span className="pending">{t('notRecorded')}</span>
}
