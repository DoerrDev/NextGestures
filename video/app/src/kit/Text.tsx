import React from 'react'
import { AbsoluteFill, useCurrentFrame } from 'remotion'
import { useStage } from './stage'
import { easeInOut, easeOut, easeOutBack, k } from './anim'
import { C, FONT } from './theme'

/** 应用的命中提示：深色圆角条 + 手势名，从上方落下，停一会儿后淡出（与 overlay.html 的 #label 一致） */
export const Hint: React.FC<{ at: number; x: number; y: number; text: string; hold?: number; miss?: boolean; scale?: number }> = ({ at, x, y, text, hold = 38, miss, scale = 1 }) => {
  const frame = useCurrentFrame()
  const p = frame - at
  if (p < 0 || p > hold + 12) return null
  const inn = k(p, [0, 8], [0, 1], easeOut)
  const out = k(p, [hold, hold + 10], [1, 0])
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        translate: `-50% ${(1 - inn) * -22 + (1 - out) * 8}px`,
        opacity: inn * out,
        padding: `${10 * scale}px ${20 * scale}px`,
        borderRadius: 10 * scale,
        font: `600 ${22 * scale}px ${FONT.sans}`,
        color: miss ? '#e6e6e6' : '#fff',
        background: 'rgba(18,21,27,0.88)',
        border: '1px solid rgba(255,255,255,0.22)',
        boxShadow: '0 10px 30px rgba(0,0,0,0.28)',
        whiteSpace: 'nowrap',
      }}
    >
      {text}
    </div>
  )
}

export interface Sub {
  text: string
  /** 绝对帧 */
  from: number
  to: number
}

/** 烧录字幕：底部居中，半透明深色底，适合静音播放 */
export const Subtitles: React.FC<{ subs: Sub[]; bottom?: number; size?: number; maxWidth?: number }> = ({ subs, bottom = 64, size = 40, maxWidth = 1500 }) => {
  const frame = useCurrentFrame()
  const cur = subs.find((s) => frame >= s.from && frame < s.to)
  if (!cur) return null
  const a = k(frame, [cur.from, cur.from + 4, cur.to - 3, cur.to], [0, 1, 1, 0])
  return (
    <AbsoluteFill style={{ justifyContent: 'flex-end', alignItems: 'center', paddingBottom: bottom, pointerEvents: 'none' }}>
      <div
        style={{
          maxWidth,
          padding: `${size * 0.22}px ${size * 0.6}px`,
          borderRadius: size * 0.3,
          background: 'rgba(12,14,20,0.62)',
          color: '#fff',
          font: `600 ${size}px/1.35 ${FONT.sans}`,
          textAlign: 'center',
          opacity: a,
          letterSpacing: '0.01em',
          textShadow: '0 1px 2px rgba(0,0,0,0.4)',
        }}
      >
        {cur.text}
      </div>
    </AbsoluteFill>
  )
}

/** 大字标题：逐字上浮入场 */
export const Headline: React.FC<{
  text: string
  at?: number
  size?: number
  color?: string
  weight?: number
  stagger?: number
  align?: 'left' | 'center'
  style?: React.CSSProperties
}> = ({ text, at = 0, size = 96, color = C.text, weight = 700, stagger = 1.6, align = 'center', style }) => {
  const frame = useCurrentFrame()
  const chars = Array.from(text)
  return (
    <div style={{ font: `${weight} ${size}px/1.18 ${FONT.display}`, color, textAlign: align, letterSpacing: '-0.01em', ...style }}>
      {chars.map((ch, i) => {
        const p = k(frame, [at + i * stagger, at + i * stagger + 12], [0, 1], easeOut)
        return (
          <span key={i} style={{ display: 'inline-block', opacity: p, translate: `0px ${(1 - p) * size * 0.35}px`, filter: `blur(${(1 - p) * 8}px)`, whiteSpace: 'pre' }}>
            {ch}
          </span>
        )
      })}
    </div>
  )
}

/** 小标签（章节名、动作类型等） */
export const Pill: React.FC<{ text: string; color?: string; at?: number; size?: number; style?: React.CSSProperties; dark?: boolean }> = ({ text, color = C.accent, at = 0, size = 26, style, dark }) => {
  const frame = useCurrentFrame()
  const p = k(frame, [at, at + 12], [0, 1], easeOutBack)
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: size * 0.4,
        padding: `${size * 0.32}px ${size * 0.7}px`,
        borderRadius: 999,
        font: `600 ${size}px ${FONT.sans}`,
        color: dark ? '#fff' : color,
        background: dark ? `${color}` : `${color}18`,
        border: `1.5px solid ${color}55`,
        scale: String(0.6 + 0.4 * p),
        opacity: k(frame, [at, at + 6], [0, 1]),
        ...style,
      }}
    >
      {text}
    </span>
  )
}

/** 章节转场卡：编号 + 标题，覆盖在场景开头 */
export const ChapterCard: React.FC<{ no: string; title: string; sub?: string; dur?: number }> = ({ no, title, sub, dur = 40 }) => {
  const frame = useCurrentFrame()
  const { width } = useStage()
  const inn = k(frame, [0, 10], [0, 1], easeOut)
  const out = k(frame, [dur - 10, dur], [0, 1], easeInOut)
  if (frame > dur) return null
  return (
    <AbsoluteFill style={{ pointerEvents: 'none', justifyContent: 'center', alignItems: 'center' }}>
      <AbsoluteFill style={{ background: 'rgba(10,13,20,0.55)', opacity: inn * (1 - out), backdropFilter: `blur(${inn * (1 - out) * 10}px)` }} />
      <div style={{ translate: `${out * -width * 0.25}px 0px`, opacity: inn * (1 - out), textAlign: 'center', color: '#fff' }}>
        <div style={{ font: `600 30px ${FONT.mono}`, color: '#8fb3ff', letterSpacing: '0.2em', marginBottom: 14 }}>{no}</div>
        <div style={{ font: `700 92px ${FONT.display}` }}>{title}</div>
        {sub && <div style={{ font: `400 34px ${FONT.sans}`, opacity: 0.8, marginTop: 14 }}>{sub}</div>}
      </div>
    </AbsoluteFill>
  )
}
