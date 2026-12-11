// 各平台封面：真实界面截图 + 应用自己的笔刷画一笔 + 大标题。用 renderStill 取第 COVER_FRAME 帧。
import React from 'react'
import { AbsoluteFill, Img, staticFile, useVideoConfig } from 'remotion'
import { TrailLayer, type GestureStroke, type Pt } from '../kit/Trail'
import { LogoMark } from './scenes/Brand'
import { C, FONT } from '../kit/theme'

export const COVER_FRAME = 40

export interface CoverProps {
  kicker: string
  /** \n 换行，*包起来* 的部分用强调色 */
  title: string
  sub: string
  shot: string
  brush: string
  color: string
  dark?: boolean
  titleSize?: number
}

const rich = (s: string, accent: string) =>
  s.split('\n').map((line, i) => (
    <div key={i}>
      {line.split('*').map((seg, j) => (
        <span key={j} style={{ color: j % 2 ? accent : undefined }}>
          {seg}
        </span>
      ))}
    </div>
  ))

export const Cover: React.FC<CoverProps> = ({ kicker, title, sub, shot, brush, color, dark = true, titleSize }) => {
  const { width, height } = useVideoConfig()
  const portrait = height > width
  const accent = dark ? '#7fa6ff' : C.accent
  const fg = dark ? '#fff' : C.text
  // 截图位置
  const sw = portrait ? 980 : 1120
  const sx = portrait ? 50 : 760
  const sy = portrait ? 700 : 250
  const sh = (sw * 900) / 1440
  const curve = (n: number): Pt[] => Array.from({ length: n }, (_, i) => [i / (n - 1), Math.sin((i / (n - 1)) * Math.PI * 1.6) * 0.5] as Pt)
  const stroke: GestureStroke = {
    at: 0,
    dur: 34,
    pts: curve(36).map(([u, v]) => [sx + 80 + u * (sw - 160), sy + sh * 0.5 + v * sh * 0.55] as Pt),
    style: { brush, color, width: portrait ? 14 : 16, lifetime: 3000, glowBlur: 0 },
  }
  return (
    <AbsoluteFill
      style={{
        background: dark
          ? 'radial-gradient(55% 60% at 75% 55%, rgba(47,111,236,0.35), transparent 70%), radial-gradient(40% 50% at 15% 85%, rgba(219,39,119,0.18), transparent 70%), linear-gradient(160deg, #0b0e17, #111624 60%, #0d0b15)'
          : 'linear-gradient(160deg, #f4f1ea, #e9eefb)',
        fontFamily: FONT.sans,
      }}
    >
      <div style={{ position: 'absolute', left: sx, top: sy, width: sw, height: sh, rotate: portrait ? '0deg' : '-3deg' }}>
        <Img src={staticFile(`ui/${shot}.png`)} style={{ width: sw, height: sh, borderRadius: 18, boxShadow: '0 50px 110px -30px rgba(0,0,0,0.75)', display: 'block' }} />
        <div style={{ position: 'absolute', inset: 0, borderRadius: 18, background: 'linear-gradient(180deg, rgba(10,14,24,0.15), rgba(10,14,24,0.45))' }} />
      </div>
      <TrailLayer strokes={[stroke]} />
      <div style={{ position: 'absolute', left: portrait ? 64 : 90, top: portrait ? 70 : 90, display: 'flex', alignItems: 'center', gap: 18 }}>
        <LogoMark size={portrait ? 78 : 84} progress={1} />
        <span style={{ font: `800 ${portrait ? 42 : 44}px ${FONT.sans}`, color: fg }}>NextGestures</span>
      </div>
      <div style={{ position: 'absolute', left: portrait ? 64 : 90, top: portrait ? 200 : 240, width: portrait ? 960 : 760 }}>
        <div style={{ font: `600 ${portrait ? 36 : 34}px ${FONT.sans}`, color: dark ? '#aab4c8' : C.text2, marginBottom: 22 }}>{kicker}</div>
        <div style={{ font: `900 ${titleSize ?? (portrait ? 112 : 104)}px/1.12 ${FONT.sans}`, color: fg, letterSpacing: -1 }}>{rich(title, accent)}</div>
        {!portrait && <div style={{ marginTop: 34, font: `600 32px/1.5 ${FONT.sans}`, color: dark ? '#cdd5e3' : C.text2 }}>{sub}</div>}
      </div>
      {portrait && <div style={{ position: 'absolute', left: 64, right: 64, bottom: 70, font: `600 36px/1.5 ${FONT.sans}`, color: dark ? '#cdd5e3' : C.text2 }}>{sub}</div>}
    </AbsoluteFill>
  )
}

export const COVERS: { id: string; portrait?: boolean; props: CoverProps }[] = [
  { id: 'cover-a', props: { kicker: '免费开源 · Windows / macOS 鼠标手势', title: '按住右键\n*画一笔*\n就够了', sub: '自建手势 · 按程序区分 · AI · 截图录屏', shot: 'zh-CN/main', brush: 'comet', color: '#6f9bff' } },
  { id: 'cover-b', portrait: true, props: { kicker: '免费开源 · Windows / macOS', title: '按住右键\n*画一笔*就够了', sub: '后退、关标签、开软件、AI 翻译、截图录屏，全都一笔搞定', shot: 'zh-CN/main', brush: 'petalstorm', color: '#f697ce' } },
  { id: 'cover-c', props: { kicker: 'Free & open source · Windows & macOS', title: 'Hold right-click.\n*Draw a stroke.*', titleSize: 76, sub: 'Custom gestures · per-app sets · AI · capture', shot: 'en/main', brush: 'comet', color: '#6f9bff' } },
  { id: 'cover-d', props: { kicker: '设计与实现 · 深度版', title: '一个手势软件\n是*怎么做*出来的', titleSize: 92, sub: 'Tauri 2 · Rust 钩子 · 手势识别 · 笔刷引擎', shot: 'zh-CN/settings-trail', brush: 'galaxy', color: '#d8b255' } },
  { id: 'cover-e', props: { kicker: '皮肤与笔刷 · NextGestures', title: '37 种笔刷\n*33 套*皮肤', sub: '还能让 AI 帮你写一套自己的', shot: 'zh-CN/skin-crt-amber-main', brush: 'tube', color: '#ffb000' } },
  { id: 'cover-e-xhs', portrait: true, props: { kicker: '皮肤与笔刷 · NextGestures', title: '鼠标轨迹\n也能*这么好看*', sub: '37 种笔刷 · 33 套皮肤 · AI 帮你做自己的皮肤', shot: 'zh-CN/skin-glass-tiffany-main', brush: 'ember', color: '#e8a23a' } },
]
