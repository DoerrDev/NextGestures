// 桌面演示场景：开场钩子、基础手势
import React from 'react'
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion'
import { Browser, PageSkeleton, Taskbar, Wallpaper, type Tab } from '../../kit/Desktop'
import { Cursor, MouseBadge, cursorPos, type CursorKey } from '../../kit/Cursor'
import { TrailLayer, type GestureStroke } from '../../kit/Trail'
import { Hint, Pill } from '../../kit/Text'
import { easeOut, easeOutBack, k } from '../../kit/anim'
import { C, FONT } from '../../kit/theme'
import type { SceneT } from '../../kit/timeline'
import type { Copy } from '../copy'

export interface SceneProps {
  t: SceneT
  L: Copy
}

const BX = 150,
  BY = 64,
  BW = 1620,
  BH = 900
const TAB_COLORS = ['#3b82f6', '#a855f7', '#2f6fec', '#ef4444']
/** 标签 i 上「✕」的位置 */
const tabClose = (i: number): [number, number] => [BX + 10 + i * 224 + 200, BY + 27]

const tabsOf = (L: Copy, over: Partial<Record<number, Partial<Tab>>> = {}): Tab[] =>
  L.tabs.map((title, i) => ({ id: String(i), title, color: TAB_COLORS[i], ...over[i] }))

/** 开场：光标满屏乱跑去找按钮，然后一笔解决 */
export const Hook: React.FC<SceneProps> = ({ t, L }) => {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const a1 = t.at(0),
    a2 = t.at(1),
    a3 = t.at(2)
  // 第一、二句：光标在各个角落之间来回
  const spots: [number, number][] = [
    [1300, 620],
    tabClose(1),
    [BX + 22, BY + 70],
    [740, 1050],
    [BX + 520, BY + 70],
    [1880, 1050],
    tabClose(3),
    [BX + 70, BY + 70],
    [800, 1050],
    [1500, 400],
  ]
  const step = Math.max(14, Math.floor((a3 - a1 - 10) / spots.length))
  const keys: CursorKey[] = spots.map(([x, y], i) => ({ f: a1 + i * step, x, y }))
  const clicks = spots.slice(1, -1).map((_, i) => ({ f: a1 + (i + 1) * step + 2 }))
  const stroke: GestureStroke = { at: a3 + 28, pts: [[860, 360], [860, 650], [1160, 650]], dur: 24 }
  keys.push({ f: a3 + 10, x: 860, y: 360 })
  const closeAt = stroke.at + stroke.dur + 3
  // 光标走过的路径：一条越来越长的虚线
  const travel: string[] = []
  for (let f = a1; f <= Math.min(frame, a3); f += 2) {
    const [x, y] = cursorPos(f, fps, keys)
    travel.push(`${x.toFixed(0)},${y.toFixed(0)}`)
  }
  const travelFade = k(frame, [a3, a3 + 14], [1, 0])
  const keycaps = ['Ctrl + W', 'Alt + ←', 'Win + D', 'Ctrl + Shift + T', 'Ctrl + Tab', 'Win + ↓']
  const capPos: [number, number][] = [
    [420, 300],
    [1380, 260],
    [600, 760],
    [1220, 780],
    [300, 560],
    [1500, 560],
  ]
  return (
    <AbsoluteFill>
      <Wallpaper />
      <Browser
        x={BX}
        y={BY}
        w={BW}
        h={BH}
        tabs={tabsOf(L, { 3: { closeAt } })}
        active={frame >= closeAt + 4 ? '2' : '3'}
        url={frame >= closeAt + 4 ? L.urls[2] : L.urls[3]}
        page={frame >= closeAt + 4 ? <PageSkeleton title={L.pages[2]} color={TAB_COLORS[2]} seed={2} /> : <PageSkeleton title={L.pages[3]} color={TAB_COLORS[3]} seed={3} />}
      />
      <Taskbar active={['browser']} />
      <svg width={1920} height={1080} style={{ position: 'absolute', inset: 0, opacity: travelFade * 0.75 }}>
        <polyline points={travel.join(' ')} fill="none" stroke={C.orange} strokeWidth={3} strokeDasharray="2 10" strokeLinecap="round" />
      </svg>
      {keycaps.map((kc, i) => {
        const at = a2 + 8 + i * Math.max(6, Math.floor((a3 - a2 - 20) / keycaps.length))
        const p = k(frame, [at, at + 10], [0, 1], easeOutBack)
        const out = k(frame, [a3, a3 + 10], [1, 0])
        if (frame < at) return null
        return (
          <div
            key={kc}
            style={{
              position: 'absolute',
              left: capPos[i][0],
              top: capPos[i][1],
              scale: String(p),
              opacity: out,
              rotate: `${(i % 2 ? 1 : -1) * (3 + i)}deg`,
              padding: '14px 22px',
              borderRadius: 12,
              background: '#fff',
              boxShadow: '0 2px 0 #c9ced8, 0 16px 30px -12px rgba(20,30,60,0.35)',
              border: '1px solid #d9dde5',
              font: `600 34px ${FONT.mono}`,
              color: C.text,
            }}
          >
            {kc}
          </div>
        )
      })}
      <TrailLayer strokes={[stroke]} />
      <Hint at={stroke.at + stroke.dur + 1} x={1160} y={690} text={L.closeTab} hold={50} />
      <MouseBadge pressed={[{ from: stroke.at - 2, to: stroke.at + stroke.dur, button: 'right' }]} x={1740} y={150} />
      <Cursor keys={keys} strokes={[stroke]} clicks={clicks} />
    </AbsoluteFill>
  )
}

/** 基础手势：后退、前进、关闭、重开、未识别提示 */
export const Basics: React.FC<SceneProps> = ({ t, L }) => {
  const frame = useCurrentFrame()
  const cx = 960,
    cy = 520
  const g = (at: number, pts: [number, number][], dur = 20): GestureStroke => ({ at, pts, dur })
  const s: GestureStroke[] = [
    g(t.at(0) + 4, [[cx + 160, cy], [cx - 160, cy]], 16),
    g(t.at(0) + Math.round((t.end(0) - t.at(0)) * 0.55), [[cx - 160, cy], [cx + 160, cy]], 16),
    g(t.at(1) + 4, [[cx - 120, cy - 150], [cx - 120, cy + 120], [cx + 170, cy + 120]], 22),
    g(t.at(1) + Math.round((t.end(1) - t.at(1)) * 0.52), [[cx - 120, cy + 140], [cx - 120, cy - 130], [cx + 170, cy - 130]], 22),
  ]
  const missAt = t.at(3) + 6
  const miss: GestureStroke = { at: missAt, pts: [[cx - 140, cy - 140], [cx - 100, cy + 100], [cx + 40, cy + 150], [cx + 120, cy + 60]], dur: 24, miss: true }
  const names = [L.back, L.forward, L.closeTab, L.reopenTab]
  const done = (i: number) => s[i].at + s[i].dur
  // 页面状态：后退时页面右滑，前进时左滑；关闭标签后切到前一个，重开后回来
  const slide = k(frame, [done(0), done(0) + 8], [0, 1], easeOut) - k(frame, [done(1), done(1) + 8], [0, 1], easeOut)
  const closed = frame >= done(2) + 3 && frame < done(3) + 3
  const pageTitle = slide > 0.5 ? L.pages[1] : L.pages[0]
  // 第三句：四个手势缩成卡片排在下方
  const cardsAt = t.at(2)
  const cardsOut = t.at(3) - 4
  const glyphs: [number, number][][] = [
    [[1, 0.5], [0, 0.5]],
    [[0, 0.5], [1, 0.5]],
    [[0.15, 0], [0.15, 1], [1, 1]],
    [[0.15, 1], [0.15, 0], [1, 0]],
  ]
  return (
    <AbsoluteFill>
      <Wallpaper />
      <Browser
        x={BX}
        y={BY}
        w={BW}
        h={BH}
        tabs={tabsOf(L, { 0: closed ? { closeAt: done(2) + 3 } : frame >= done(3) + 3 ? { openAt: done(3) + 3 } : {} })}
        active={closed ? '1' : '0'}
        url={closed ? L.urls[1] : L.urls[0]}
        page={<PageSkeleton title={closed ? L.pages[1] : pageTitle} color={TAB_COLORS[closed ? 1 : 0]} seed={slide > 0.5 ? 5 : 1} offset={(slide > 0.5 ? 1 - slide : -slide) * 60} />}
      />
      <Taskbar active={['browser']} />
      <TrailLayer strokes={[...s, miss]} />
      {s.map((x, i) => (
        <Hint key={i} at={x.at + x.dur + 1} x={x.pts[x.pts.length - 1][0]} y={x.pts[x.pts.length - 1][1] + 40} text={names[i]} hold={30} />
      ))}
      <Hint at={miss.at + miss.dur + 2} x={cx + 120} y={cy + 110} text={L.missNearest} hold={t.dur - (miss.at + miss.dur) - 6} miss />
      {frame >= cardsAt && frame < cardsOut + 12 && (
        <AbsoluteFill style={{ background: `rgba(12,16,28,${0.5 * k(frame, [cardsAt, cardsAt + 10, cardsOut, cardsOut + 10], [0, 1, 1, 0])})`, justifyContent: 'center', alignItems: 'center' }}>
          <div style={{ display: 'flex', gap: 34 }}>
            {glyphs.map((gl, i) => {
              const p = k(frame, [cardsAt + i * 5, cardsAt + i * 5 + 14], [0, 1], easeOutBack)
              const out = k(frame, [cardsOut, cardsOut + 10], [1, 0])
              return (
                <div key={i} style={{ width: 300, height: 300, borderRadius: 28, background: '#fff', boxShadow: '0 30px 60px -20px rgba(0,0,0,0.5)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 24, scale: String(p), opacity: out }}>
                  <svg width={130} height={130} viewBox="-0.15 -0.15 1.3 1.3">
                    <polyline points={gl.map(([x, y]) => `${x},${y}`).join(' ')} fill="none" stroke={C.accent} strokeWidth={0.09} strokeLinecap="round" strokeLinejoin="round" />
                    <circle cx={gl[0][0]} cy={gl[0][1]} r={0.08} fill={C.orange} />
                  </svg>
                  <div style={{ font: `700 34px ${FONT.sans}`, color: C.text }}>{names[i]}</div>
                </div>
              )
            })}
          </div>
          <div style={{ marginTop: 50, opacity: k(frame, [cardsAt + 22, cardsAt + 32, cardsOut, cardsOut + 10], [0, 1, 1, 0]) }}>
            <Pill text={L.oneStroke} at={cardsAt + 22} size={34} dark color={C.accent} />
          </div>
        </AbsoluteFill>
      )}
      <MouseBadge pressed={[...s, miss].map((x) => ({ from: x.at - 2, to: x.at + x.dur, button: 'right' as const }))} x={1740} y={150} />
      <Cursor keys={[{ f: 0, x: 1300, y: 700 }, { f: s[0].at - 6, x: s[0].pts[0][0], y: s[0].pts[0][1] }]} strokes={[...s, miss]} />
    </AbsoluteFill>
  )
}
