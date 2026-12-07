import { useEffect, useRef, useState } from 'react'
import { TRIGGERS, type Point, type Settings, type TriggerButton, type VirtualScreenSize } from '../../api'
import { TRIGGER_SHORT } from '../../gestureMeta'
import { t } from '../../i18n'
import { StrokeCanvas } from '../StrokeCanvas'

import { hintDecoration, resolveTrail, type Appearance } from '../../skins/appearance'

/** 预览用的「2」字轨迹 */
const PREVIEW_STROKE: Point[] = (() => {
  const pts: Point[] = []
  for (let i = 0; i <= 40; i++) {
    const rad = ((200 - (215 * i) / 40) * Math.PI) / 180
    pts.push([50 + 42 * Math.cos(rad), 32 - 30 * Math.sin(rad)])
  }
  pts.push([12, 92], [95, 92])
  return pts
})()

export function TrailPreview({ s, appearance }: { s: Settings; appearance: Appearance }) {
  const trail = resolveTrail({ color: s.trail_color, missColor: s.miss_color, width: s.trail_width, glowColor: s.glow_color, glowBlur: s.glow_blur }, appearance)
  const [miss, setMiss] = useState(false)
  return (
    <div className="sp-desk">
      {s.show_trail && !s.quiet_mode && (
        <StrokeCanvas
          points={PREVIEW_STROKE}
          color={miss ? trail.missColor : trail.color}
          width={trail.width}
          glowColor={trail.glowColor}
          glowBlur={miss ? 0 : trail.glowBlur}
        />
      )}
      <div className="seg sp-desk-seg">
        <button type="button" className={miss ? '' : 'on'} onClick={() => setMiss(false)}>
          {t('setPvHit')}
        </button>
        <button type="button" className={miss ? 'on' : ''} onClick={() => setMiss(true)}>
          {t('setPvMiss')}
        </button>
      </div>
      {s.quiet_mode && <div className="sp-desk-note">{t('setPvQuiet')}</div>}
    </div>
  )
}

/** 屏幕缩略图：拖动提示文字直接改 X/Y 偏移（以屏幕中心为原点） */
export function HintScreen({
  s,
  screen,
  appearance,
  onMove,
}: {
  s: Settings
  appearance: Appearance
  screen: VirtualScreenSize
  onMove: (x: number, y: number) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  const halfW = Math.floor(screen.width / 2)
  const halfH = Math.floor(screen.height / 2)
  const scale = w / Math.max(1, screen.width)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const drag = (e: React.PointerEvent<HTMLSpanElement>) => {
    const box = ref.current?.getBoundingClientRect()
    if (!box) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => {
      const fx = Math.min(1, Math.max(0, (ev.clientX - box.left) / box.width))
      const fy = Math.min(1, Math.max(0, (ev.clientY - box.top) / box.height))
      onMove(Math.round((fx - 0.5) * screen.width), Math.round((fy - 0.5) * screen.height))
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <div
      ref={ref}
      className="sp-screen"
      style={{ aspectRatio: `${screen.width} / ${screen.height}` }}
    >
      <span className="sp-screen-win" />
      <span
        className="sp-screen-hint"
        onPointerDown={drag}
        style={{
          left: `${50 + (Math.max(-halfW, Math.min(halfW, s.gesture_hint_offset_x)) / screen.width) * 100}%`,
          top: `${50 + (Math.max(-halfH, Math.min(halfH, s.gesture_hint_offset_y)) / screen.height) * 100}%`,
          ...hintDecoration(appearance),
          color: appearance.hintColor ?? s.gesture_hint_color,
          // 缩略图里的字号按屏幕比例缩小，太小会看不清，给个下限
          fontSize: Math.max(9, (appearance.hintSize ?? s.gesture_hint_font_size) * scale * 1.6),
          zIndex: s.gesture_hint_topmost ? 2 : 0,
        }}
      >
        {t('hintSample')}
      </span>
    </div>
  )
}

/** 鼠标示意图：启用的触发键高亮，点击按键切换 */
export function MousePreview({ on, onToggle }: { on: TriggerButton[]; onToggle: (b: TriggerButton) => void }) {
  const fill = (b: TriggerButton) => (on.includes(b) ? 'var(--accent)' : 'var(--surface-2)')
  const part = (b: TriggerButton) => ({
    fill: fill(b),
    stroke: 'var(--line-strong)',
    role: 'button',
    'aria-label': TRIGGER_SHORT[b],
    'aria-pressed': on.includes(b),
    className: 'sp-mouse-btn',
    onClick: () => onToggle(b),
  })
  return (
    <div className="sp-mouse">
      <svg viewBox="0 0 100 140" aria-hidden={false}>
        <path d="M50 8C24 8 14 30 14 56v36c0 26 16 42 36 42s36-16 36-42V56C86 30 76 8 50 8Z" fill="var(--surface)" stroke="var(--line-strong)" strokeWidth="2" />
        <path d="M48 10C27 11 17 30 16 56h32Z" fill="var(--surface-2)" stroke="var(--line)" />
        <path d="M52 10c21 1 31 20 32 46H52Z" {...part('Right')} />
        <rect x="45" y="20" width="10" height="20" rx="5" {...part('Middle')} />
        <rect x="9" y="66" width="8" height="16" rx="3" {...part('X1')} />
        <rect x="9" y="86" width="8" height="16" rx="3" {...part('X2')} />
      </svg>
      <div className="sp-mouse-legend">
        <b>{t('setPvTriggerTitle')}</b>
        {TRIGGERS.map((b) => (
          <span key={b} className={on.includes(b) ? '' : 'off'}>
            <i style={{ background: fill(b) }} />
            {TRIGGER_SHORT[b]}
            {!on.includes(b) && <em>{t('setPvOff')}</em>}
          </span>
        ))}
      </div>
    </div>
  )
}

/** 最小距离示意：虚线圈半径跟着阈值变 */
export function ThresholdPreview({ move }: { move: number }) {
  const r = Math.min(40, 4 + move * 0.6)
  return (
    <div className="sp-thresh">
      <svg viewBox="0 0 120 90" aria-hidden="true">
        <circle cx="42" cy="45" r={r} fill="var(--accent-soft)" stroke="var(--accent)" strokeDasharray="3 3" />
        <circle cx="42" cy="45" r="3" fill="var(--accent)" />
        <path d="M42 45 106 28" stroke="var(--text-3)" strokeWidth="1.5" strokeDasharray="2 3" />
        <circle cx="106" cy="28" r="3" fill="var(--text-3)" />
      </svg>
      <p>{t('setPvThreshold')}</p>
    </div>
  )
}
