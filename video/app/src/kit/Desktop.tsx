// 虚拟 Windows 桌面：壁纸、任务栏、通用窗口外壳、浏览器。全部是自绘的通用样式，不使用任何真实产品的标识。
import React from 'react'
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from 'remotion'
import { k, easeOut, easeInOut } from './anim'
import { C, FONT } from './theme'

export const Wallpaper: React.FC<{ dark?: boolean; hue?: number }> = ({ dark, hue = 0 }) => {
  const frame = useCurrentFrame()
  const drift = Math.sin(frame / 160) * 3
  return (
    <AbsoluteFill
      style={{
        background: dark
          ? `radial-gradient(60% 70% at ${30 + drift}% 35%, hsl(${222 + hue} 70% 32%), transparent 70%),
             radial-gradient(55% 60% at ${75 - drift}% 70%, hsl(${280 + hue} 55% 28%), transparent 70%),
             linear-gradient(160deg, #0b0f1c, #111827 55%, #0c0a16)`
          : `radial-gradient(60% 70% at ${28 + drift}% 30%, hsl(${214 + hue} 90% 80%), transparent 70%),
             radial-gradient(55% 60% at ${78 - drift}% 72%, hsl(${268 + hue} 70% 85%), transparent 70%),
             radial-gradient(40% 40% at 60% 20%, hsl(${190 + hue} 80% 88%), transparent 70%),
             linear-gradient(160deg, #e9eef8, #eef0f7 55%, #f2eef7)`,
      }}
    />
  )
}

export const Taskbar: React.FC<{ dark?: boolean; active?: string[]; clock?: string; ngGlow?: number }> = ({ dark, active = [], clock = '10:24', ngGlow = 0 }) => {
  const apps: [string, string][] = [
    ['files', '#f2b632'],
    ['browser', '#3b82f6'],
    ['notes', '#10b981'],
    ['code', '#6366f1'],
    ['music', '#ef4444'],
  ]
  const fg = dark ? '#e7eaf0' : '#1b1f27'
  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        height: 56,
        background: dark ? 'rgba(18,22,32,0.82)' : 'rgba(243,245,250,0.85)',
        backdropFilter: 'blur(20px)',
        borderTop: `1px solid ${dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.07)'}`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
      }}
    >
      <div style={{ width: 38, height: 38, borderRadius: 8, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 3, padding: 9 }}>
        {[0, 1, 2, 3].map((i) => (
          <i key={i} style={{ background: C.accent, borderRadius: 2, opacity: 0.85 }} />
        ))}
      </div>
      {apps.map(([id, c]) => (
        <div key={id} style={{ position: 'relative', width: 40, height: 40, borderRadius: 9, display: 'grid', placeItems: 'center', background: active.includes(id) ? (dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)') : 'transparent' }}>
          <div style={{ width: 24, height: 24, borderRadius: 6, background: `linear-gradient(140deg, ${c}, ${c}aa)` }} />
          {active.includes(id) && <i style={{ position: 'absolute', bottom: 2, width: 14, height: 3, borderRadius: 2, background: C.accent }} />}
        </div>
      ))}
      <div style={{ position: 'absolute', right: 18, display: 'flex', alignItems: 'center', gap: 16, font: `400 15px ${FONT.sans}`, color: fg }}>
        <div style={{ position: 'relative', width: 26, height: 26 }}>
          <div style={{ position: 'absolute', inset: -8, borderRadius: 10, background: C.accent, opacity: ngGlow * 0.25 }} />
          <Img src={staticFile('icon.svg')} style={{ width: 26, height: 26, position: 'relative' }} />
        </div>
        <span style={{ textAlign: 'right', lineHeight: 1.25 }}>
          {clock}
          <br />
          <span style={{ fontSize: 12, opacity: 0.7 }}>2026/12/10</span>
        </span>
      </div>
    </div>
  )
}

/** 通用窗口外壳：标题栏 + 最小化/最大化/关闭 */
export const Win: React.FC<{
  x: number
  y: number
  w: number
  h: number
  title?: string
  icon?: React.ReactNode
  dark?: boolean
  children?: React.ReactNode
  style?: React.CSSProperties
  bar?: boolean
}> = ({ x, y, w, h, title, icon, dark, children, style, bar = true }) => (
  <div
    style={{
      position: 'absolute',
      left: x,
      top: y,
      width: w,
      height: h,
      borderRadius: 12,
      overflow: 'hidden',
      background: dark ? '#161a22' : '#ffffff',
      boxShadow: dark ? '0 0 0 1px rgba(255,255,255,0.08), 0 30px 70px -20px rgba(0,0,0,0.7)' : '0 0 0 1px rgba(15,23,42,0.08), 0 30px 70px -24px rgba(30,40,70,0.45)',
      display: 'flex',
      flexDirection: 'column',
      ...style,
    }}
  >
    {bar && (
      <div style={{ height: 40, flex: 'none', display: 'flex', alignItems: 'center', gap: 10, padding: '0 0 0 14px', background: dark ? '#10131a' : '#f3f4f7', font: `400 14px ${FONT.sans}`, color: dark ? '#cfd4de' : '#3b4252' }}>
        {icon}
        <span style={{ flex: 1 }}>{title}</span>
        {['—', '☐', '✕'].map((s) => (
          <span key={s} style={{ width: 46, textAlign: 'center', fontSize: s === '☐' ? 13 : 14, opacity: 0.75 }}>
            {s}
          </span>
        ))}
      </div>
    )}
    <div style={{ position: 'relative', flex: 1, overflow: 'hidden' }}>{children}</div>
  </div>
)

export interface Tab {
  id: string
  title: string
  color: string
  /** 关闭动画开始帧 */
  closeAt?: number
  /** 打开动画开始帧 */
  openAt?: number
}

/** 浏览器：标签栏 + 地址栏 + 页面骨架。active 可随帧变化，由调用方计算 */
export const Browser: React.FC<{
  x: number
  y: number
  w: number
  h: number
  tabs: Tab[]
  active: string
  url: string
  page?: React.ReactNode
  dark?: boolean
}> = ({ x, y, w, h, tabs, active, url, page, dark }) => {
  const frame = useCurrentFrame()
  const bar = dark ? '#0f1219' : '#e9ecf2'
  const sel = dark ? '#1b2030' : '#ffffff'
  const fg = dark ? '#dfe3ea' : '#2b3140'
  return (
    <Win x={x} y={y} w={w} h={h} dark={dark} bar={false}>
      <div style={{ height: 46, display: 'flex', alignItems: 'flex-end', gap: 4, padding: '0 10px', background: bar }}>
        {tabs.map((t) => {
          const closing = t.closeAt !== undefined ? k(frame, [t.closeAt, t.closeAt + 9], [1, 0], easeInOut) : 1
          const opening = t.openAt !== undefined ? k(frame, [t.openAt, t.openAt + 9], [0, 1], easeOut) : 1
          const f = Math.min(closing, opening)
          if (f <= 0.001) return null
          const on = t.id === active
          return (
            <div
              key={t.id}
              style={{
                width: 220 * f,
                height: 38,
                flex: 'none',
                overflow: 'hidden',
                opacity: f,
                borderRadius: '10px 10px 0 0',
                background: on ? sel : 'transparent',
                display: 'flex',
                alignItems: 'center',
                gap: 9,
                padding: '0 12px',
                font: `400 14px ${FONT.sans}`,
                color: fg,
                whiteSpace: 'nowrap',
              }}
            >
              <i style={{ width: 16, height: 16, flex: 'none', borderRadius: 4, background: t.color }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', flex: 1 }}>{t.title}</span>
              <span style={{ opacity: 0.5, fontSize: 12 }}>✕</span>
            </div>
          )
        })}
        <span style={{ alignSelf: 'center', marginLeft: 6, font: `300 22px ${FONT.sans}`, color: fg, opacity: 0.6 }}>+</span>
      </div>
      <div style={{ height: 48, display: 'flex', alignItems: 'center', gap: 14, padding: '0 16px', background: sel, borderBottom: `1px solid ${dark ? '#262c3a' : '#e3e6ec'}` }}>
        {['←', '→', '↻'].map((s) => (
          <span key={s} style={{ font: `400 18px ${FONT.sans}`, color: fg, opacity: 0.6, width: 18 }}>
            {s}
          </span>
        ))}
        <div style={{ flex: 1, height: 32, borderRadius: 16, background: dark ? '#10131b' : '#f1f3f6', display: 'flex', alignItems: 'center', padding: '0 16px', font: `400 15px ${FONT.sans}`, color: dark ? '#b9c0cc' : '#4a5263' }}>
          {url}
        </div>
      </div>
      <div style={{ position: 'absolute', top: 94, left: 0, right: 0, bottom: 0, background: sel }}>{page}</div>
    </Win>
  )
}

/** 网页骨架：一个标题 + 若干段落灰条 + 一张图；seed 让不同页面看起来不一样 */
export const PageSkeleton: React.FC<{ title: string; color: string; seed?: number; dark?: boolean; offset?: number }> = ({ title, color, seed = 1, dark, offset = 0 }) => {
  const sk = dark ? '#262c3a' : '#e7eaf0'
  const widths = [0.92, 0.86, 0.95, 0.7, 0.88, 0.62, 0.9, 0.8].map((w, i) => w - ((seed * 7 + i * 3) % 5) * 0.04)
  return (
    <div style={{ position: 'absolute', inset: 0, padding: '44px 90px', translate: `${offset}px 0px` }}>
      <div style={{ font: `700 38px ${FONT.display}`, color: dark ? '#eef1f6' : '#1b1f27', marginBottom: 22 }}>{title}</div>
      <div style={{ display: 'flex', gap: 36 }}>
        <div style={{ flex: 1 }}>
          {widths.map((w, i) => (
            <div key={i} style={{ height: 14, width: `${w * 100}%`, borderRadius: 7, background: sk, marginBottom: 18 }} />
          ))}
        </div>
        <div style={{ width: '34%', height: 230, borderRadius: 14, background: `linear-gradient(135deg, ${color}55, ${color}22)` }} />
      </div>
    </div>
  )
}
