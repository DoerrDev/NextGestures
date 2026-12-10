// 光标：在关键帧之间走缓动曲线（不会瞬移），画手势时贴着笔尖走，点击有涟漪。
// 思路来自 Mason-Levyy/product-launch-video（MIT）的 kit/Cursor.tsx。
import React from 'react'
import { useCurrentFrame, useVideoConfig } from 'remotion'
import { easeInOut, k } from './anim'
import { tipAt, type GestureStroke, type Pt } from './Trail'
import { C, FONT } from './theme'

export interface CursorKey {
  f: number
  x: number
  y: number
}
export type Button = 'left' | 'right' | 'middle'

export function cursorPos(frame: number, fps: number, keys: CursorKey[], strokes: GestureStroke[] = []): Pt {
  for (const g of strokes) if (frame >= g.at && frame <= g.at + g.dur) return tipAt(g, frame, fps)
  const all = [...keys]
  for (const g of strokes) {
    all.push({ f: g.at, x: g.pts[0][0], y: g.pts[0][1] })
    const e = g.pts[g.pts.length - 1]
    all.push({ f: g.at + g.dur, x: e[0], y: e[1] })
  }
  all.sort((a, b) => a.f - b.f)
  const fs = all.map((p) => p.f)
  return [k(frame, fs, all.map((p) => p.x), easeInOut), k(frame, fs, all.map((p) => p.y), easeInOut)]
}

export const Cursor: React.FC<{
  keys: CursorKey[]
  strokes?: GestureStroke[]
  clicks?: { f: number; button?: Button }[]
  /** 光标缩放（画面里模拟的屏幕比实际大/小时调整） */
  scale?: number
  appear?: number
  hideAfter?: number
}> = ({ keys, strokes = [], clicks = [], scale = 1, appear = 0, hideAfter }) => {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const [x, y] = cursorPos(frame, fps, keys, strokes)
  const opacity = k(frame, [appear, appear + 6], [0, 1]) * (hideAfter === undefined ? 1 : k(frame, [hideAfter, hideAfter + 6], [1, 0]))
  const pressing = clicks.some((c) => frame >= c.f && frame < c.f + 5)
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      {clicks.map((c) => {
        const p = frame - c.f
        if (p < 0 || p > 20) return null
        const [cx, cy] = cursorPos(c.f, fps, keys, strokes)
        const size = k(p, [0, 20], [12, 86], easeInOut) * scale
        return (
          <div
            key={c.f}
            style={{
              position: 'absolute',
              left: cx - size / 2,
              top: cy - size / 2,
              width: size,
              height: size,
              borderRadius: '50%',
              border: `${3 * scale}px solid ${c.button === 'right' ? C.orange : C.accent}`,
              opacity: k(p, [0, 20], [0.85, 0]),
            }}
          />
        )
      })}
      <svg
        width={30 * scale}
        height={36 * scale}
        viewBox="0 0 22 26"
        style={{
          position: 'absolute',
          left: x - 2.5 * scale,
          top: y - 2 * scale,
          opacity,
          scale: pressing ? '0.86' : '1',
          transformOrigin: '3px 2px',
          filter: 'drop-shadow(0 3px 5px rgba(0,0,0,0.35))',
        }}
      >
        <path d="M2 2 L2 21 L7 16.5 L10.5 24 L14 22.5 L10.5 15 L17 15 Z" fill="#111317" stroke="#ffffff" strokeWidth={1.5} strokeLinejoin="round" />
      </svg>
    </div>
  )
}

/** 画面角落的鼠标示意：按住哪个键就点亮哪个键 */
export const MouseBadge: React.FC<{
  pressed: { from: number; to: number; button: Button }[]
  x: number
  y: number
  label?: string
  scale?: number
  dark?: boolean
}> = ({ pressed, x, y, label, scale = 1, dark }) => {
  const frame = useCurrentFrame()
  const cur = pressed.find((p) => frame >= p.from && frame <= p.to)
  const glow = (b: Button) => (cur?.button === b ? 1 : 0)
  const line = dark ? 'rgba(255,255,255,0.7)' : 'rgba(20,24,32,0.55)'
  const body = dark ? 'rgba(20,24,32,0.75)' : 'rgba(255,255,255,0.9)'
  const press = cur ? k(frame, [cur.from, cur.from + 4], [0, 1]) : 0
  return (
    <div style={{ position: 'absolute', left: x, top: y, display: 'flex', alignItems: 'center', gap: 14 * scale, scale: String(1 + press * 0.05) }}>
      {label && cur && (
        <span style={{ font: `600 ${22 * scale}px ${FONT.sans}`, color: dark ? '#fff' : C.text, opacity: press, whiteSpace: 'nowrap' }}>{label}</span>
      )}
      <svg width={54 * scale} height={80 * scale} viewBox="0 0 54 80">
        <rect x="2" y="2" width="50" height="76" rx="25" fill={body} stroke={line} strokeWidth="3" />
        <path d="M27 2 V32 M2 32 H52" stroke={line} strokeWidth="2.5" />
        <path d="M27 3.5 H29 A23.5 23.5 0 0 1 50.5 27 V30.5 H27 Z" fill={C.orange} opacity={glow('right')} />
        <path d="M27 3.5 H25 A23.5 23.5 0 0 0 3.5 27 V30.5 H27 Z" fill={C.accent} opacity={glow('left')} />
        <rect x="23" y="10" width="8" height="14" rx="4" fill={glow('middle') ? C.accent : line} />
      </svg>
    </div>
  )
}
