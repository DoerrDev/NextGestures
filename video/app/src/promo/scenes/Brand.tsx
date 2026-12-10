// 品牌场景：Logo 揭示、片尾
import React from 'react'
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion'
import { Taskbar, Wallpaper } from '../../kit/Desktop'
import { Headline, Hint, Pill } from '../../kit/Text'
import { TrailLayer, type GestureStroke } from '../../kit/Trail'
import { easeInOut, easeOut, easeOutBack, k } from '../../kit/anim'
import { C, FONT } from '../../kit/theme'
import type { SceneProps } from './Desk'

/** 应用图标，N 的笔画按 progress 画出来 */
export const LogoMark: React.FC<{ size: number; progress: number; dot?: number; arrow?: number }> = ({ size, progress, dot = 1, arrow = 1 }) => (
  <svg width={size} height={size} viewBox="0 0 100 100">
    <rect x="4" y="4" width="92" height="92" rx="22" fill={C.cream} />
    <rect x="4.5" y="4.5" width="91" height="91" rx="21.5" fill="none" stroke={C.ink} strokeOpacity=".12" />
    <path d="M31 71 V31 L69 69 V40" fill="none" stroke={C.ink} strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - progress} />
    <path d="M59.5 42 L69 29.5 L78.5 42 Z" fill={C.ink} stroke={C.ink} strokeWidth="3" strokeLinejoin="round" opacity={arrow} style={{ transformOrigin: '69px 36px', scale: String(0.4 + 0.6 * arrow) }} />
    <circle cx="31" cy="72" r={7 * dot} fill={C.orange} />
  </svg>
)

const Night: React.FC = () => {
  const frame = useCurrentFrame()
  const d = Math.sin(frame / 90) * 4
  return (
    <AbsoluteFill
      style={{
        background: `radial-gradient(50% 60% at ${35 + d}% 40%, rgba(47,111,236,0.35), transparent 70%),
          radial-gradient(45% 55% at ${70 - d}% 70%, rgba(219,39,119,0.22), transparent 70%),
          linear-gradient(160deg, #0b0e17, #10141f 60%, #0d0b15)`,
      }}
    />
  )
}

export const Reveal: React.FC<SceneProps> = ({ t, L }) => {
  const frame = useCurrentFrame()
  const pop = k(frame, [2, 20], [0, 1], easeOutBack)
  const draw = k(frame, [10, 38], [0, 1], easeInOut)
  const arrow = k(frame, [36, 46], [0, 1], easeOutBack)
  const dot = k(frame, [4, 14], [0, 1], easeOutBack)
  const move = k(frame, [44, 64], [0, 1], easeInOut)
  const second = t.at(1) - 6
  const toTray = k(frame, [second, second + 18], [0, 1], easeInOut)
  return (
    <AbsoluteFill>
      <Night />
      <AbsoluteFill style={{ opacity: 1 - toTray, scale: String(1 + toTray * 0.08) }}>
        <div style={{ position: 'absolute', left: 960 - 130 - move * 420, top: 540 - 130 - move * 40, scale: String(pop) }}>
          <LogoMark size={260} progress={draw} arrow={arrow} dot={dot} />
        </div>
        <div style={{ position: 'absolute', left: 840, top: 330, opacity: move }}>
          <Headline text="NextGestures" at={52} size={124} color="#fff" stagger={1.2} align="left" />
          <Headline text={L.tagline} at={66} size={60} color="#c9d6ff" weight={600} stagger={1.8} align="left" style={{ marginTop: 18 }} />
          <div style={{ display: 'flex', gap: 16, marginTop: 34 }}>
            {L.badges.map((b, i) => (
              <Pill key={b} text={b} at={84 + i * 5} size={28} color="#8fb3ff" style={{ color: '#dbe5ff', background: 'rgba(143,179,255,0.12)' }} />
            ))}
          </div>
          <div style={{ marginTop: 26, font: `400 30px ${FONT.sans}`, color: '#9aa6bf', opacity: k(frame, [96, 110], [0, 1]) }}>{L.taglineSub}</div>
        </div>
      </AbsoluteFill>
      {toTray > 0 && <Tray at={second} L={L} opacity={toTray} />}
      {toTray > 0 && <QuickStrokes at={second + 46} L={L} />}
    </AbsoluteFill>
  )
}

/** 托盘出现后，在桌面上连画三笔，各自弹出命中提示 */
const QuickStrokes: React.FC<{ at: number; L: SceneProps['L'] }> = ({ at, L }) => {
  const strokes: GestureStroke[] = [
    { at, dur: 18, pts: [[360, 260], [360, 520], [620, 520]], style: { brush: 'comet', color: '#6f9bff', accent: '#ffffff', glowBlur: 0 } },
    { at: at + 26, dur: 18, pts: [[860, 560], [860, 300]], style: { brush: 'aurora', color: '#5ef2b0', accent: '#b07cff', glowBlur: 0 } },
    { at: at + 52, dur: 22, pts: [[1180, 260], [1480, 260], [1180, 520], [1480, 520]], style: { brush: 'ember', color: '#ff6a2b', accent: '#ffd36b', glowBlur: 0 } },
  ]
  const names = [L.closeTab, L.aiTranslate, L.actions[7][0]]
  return (
    <>
      <TrailLayer strokes={strokes} />
      {strokes.map((g, i) => {
        const e = g.pts[g.pts.length - 1]
        return <Hint key={i} at={g.at + g.dur} x={e[0]} y={e[1] + 40} text={names[i]} hold={34} />
      })}
    </>
  )
}

/** 托盘特写：任务栏右下角放大，图标发光并弹出提示 */
const Tray: React.FC<{ at: number; L: SceneProps['L']; opacity: number }> = ({ at, L, opacity }) => {
  const frame = useCurrentFrame()
  const p = frame - at
  const glow = 0.5 + 0.5 * Math.sin(p / 6)
  const tip = k(p, [24, 34], [0, 1], easeOut)
  return (
    <AbsoluteFill style={{ opacity }}>
      <Wallpaper dark />
      <AbsoluteFill style={{ scale: String(k(p, [0, 40], [1.6, 2.4], easeInOut)), transformOrigin: '100% 100%' }}>
        <Taskbar dark ngGlow={glow} />
        <div
          style={{
            position: 'absolute',
            right: 40,
            bottom: 72,
            padding: '8px 14px',
            borderRadius: 8,
            background: 'rgba(32,36,46,0.95)',
            border: '1px solid rgba(255,255,255,0.1)',
            font: `400 15px ${FONT.sans}`,
            color: '#e7eaf0',
            opacity: tip,
            translate: `0px ${(1 - tip) * 8}px`,
            whiteSpace: 'nowrap',
          }}
        >
          {L.trayTip}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  )
}

export const Outro: React.FC<SceneProps> = ({ t, L }) => {
  const frame = useCurrentFrame()
  const { durationInFrames } = useVideoConfig()
  const pop = k(frame, [0, 18], [0, 1], easeOutBack)
  const urls = k(frame, [t.at(1) - 4, t.at(1) + 10], [0, 1], easeOut)
  const fadeOut = k(frame, [durationInFrames - 20, durationInFrames], [1, 0])
  return (
    <AbsoluteFill style={{ opacity: fadeOut }}>
      <Night />
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', flexDirection: 'column', gap: 26 }}>
        <div style={{ scale: String(pop) }}>
          <LogoMark size={190} progress={k(frame, [4, 30], [0, 1], easeInOut)} arrow={k(frame, [28, 36], [0, 1], easeOutBack)} />
        </div>
        <Headline text="NextGestures" at={10} size={110} color="#fff" stagger={1.2} />
        <Headline text={L.tagline} at={22} size={54} color="#c9d6ff" weight={600} />
        <div style={{ marginTop: 30, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, opacity: urls, translate: `0px ${(1 - urls) * 20}px` }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
            <span style={{ padding: '10px 22px', borderRadius: 12, background: C.accent, color: '#fff', font: `700 32px ${FONT.sans}` }}>{L.outroCta}</span>
            <span style={{ font: `500 36px ${FONT.mono}`, color: '#fff' }}>{L.outroUrl}</span>
          </div>
          <span style={{ font: `400 28px ${FONT.mono}`, color: '#9aa6bf' }}>{L.docsUrl}</span>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  )
}
