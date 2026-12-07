import { useEffect, useRef, useState } from 'react'
import { TRIGGERS, type Point, type Settings, type TriggerButton, type VirtualScreenSize } from '../../api'
import { TRIGGER_SHORT } from '../../gestureMeta'
import { t } from '../../i18n'
import { isPageActive, onPageActiveChange } from '../../pageActive'

import { hintDecoration, resolveTrail, type Appearance, type TrailStyle } from '../../skins/appearance'
import { drawStroke, effectiveLifetime, type Stroke, type TrailPoint } from '../../skins/brushes'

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
      {s.show_trail && !s.quiet_mode && <BrushPreview trail={trail} miss={miss} />}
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

/** 「2」字轨迹按 1 个单位等距加密，回放时按距离匀速前进，长直线段不会一步画完 */
const PREVIEW_DENSE: Point[] = (() => {
  const out: Point[] = [PREVIEW_STROKE[0]]
  for (let i = 1; i < PREVIEW_STROKE.length; i++) {
    const [x0, y0] = PREVIEW_STROKE[i - 1]
    const [x1, y1] = PREVIEW_STROKE[i]
    const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0)))
    for (let k = 1; k <= n; k++) out.push([x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n])
  }
  return out
})()
/** 画完一笔的时长 */
const DRAW_MS = 1000
/** 留痕为 0 时，松手前停留展示的时长 */
const HOLD_MS = 700
/** 一轮结束到下一笔开始的间隔 */
const GAP_MS = 450

/**
 * 循环演示「画一笔 → 松手 → 留痕消退」，与桌面浮层调用同一个 drawStroke，
 * 辉光同样用 CSS drop-shadow。只在可见时播放。
 */
function BrushPreview({ trail, miss }: { trail: TrailStyle; miss: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const { brush, color, accent, width, lifetime, missColor, glowBlur, glowColor } = trail

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const style = { brush, color, accent, width, lifetime }
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
    const start = performance.now()
    let raf = 0
    let inView = false

    const draw = (now: number) => {
      const dpr = window.devicePixelRatio || 1
      const W = canvas.clientWidth
      const H = canvas.clientHeight
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr)
        canvas.height = Math.round(H * dpr)
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      const reduced = reducedMotion.matches
      const life = effectiveLifetime(style, reduced)
      const linger = life > 0 ? life * 1.35 : HOLD_MS
      const cycle = DRAW_MS + linger + GAP_MS
      const cycleStart = now - ((now - start) % cycle)
      const t = now - cycleStart
      if (t > DRAW_MS + linger) return
      const pad = 22
      const scale = Math.min((W - pad * 2) / 84, (H - pad * 2) / 90)
      const offX = (W - 84 * scale) / 2 - 8 * scale
      const offY = (H - 90 * scale) / 2 - 2 * scale
      const last = PREVIEW_DENSE.length - 1
      const shown = Math.min(last, Math.floor((Math.min(t, DRAW_MS) / DRAW_MS) * last))
      const points: TrailPoint[] = PREVIEW_DENSE.slice(0, shown + 1).map(([x, y], i) => ({
        x: x * scale + offX,
        y: y * scale + offY,
        t: cycleStart + (i / last) * DRAW_MS,
      }))
      const down = t < DRAW_MS || life === 0
      const stroke: Stroke = { points, down, end: cycleStart + DRAW_MS, style }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      drawStroke(ctx, stroke, now, reduced, miss ? missColor : undefined)
    }

    const tick = (now: number) => {
      draw(now)
      raf = requestAnimationFrame(tick)
    }
    const update = () => {
      const run = inView && isPageActive()
      if (run && !raf) raf = requestAnimationFrame(tick)
      else if (!run && raf) {
        cancelAnimationFrame(raf)
        raf = 0
      }
    }
    draw(start + DRAW_MS)
    const io = new IntersectionObserver((entries) => {
      inView = entries.some((e) => e.isIntersecting)
      update()
    })
    io.observe(canvas)
    const off = onPageActiveChange(update)
    return () => {
      io.disconnect()
      off()
      cancelAnimationFrame(raf)
    }
  }, [brush, color, accent, width, lifetime, missColor, miss])

  const filter = !miss && glowBlur > 0 ? `drop-shadow(0 0 ${glowBlur}px ${glowColor})` : undefined
  return <canvas ref={ref} style={{ filter }} />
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
