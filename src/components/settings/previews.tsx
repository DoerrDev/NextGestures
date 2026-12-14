import { useEffect, useRef, useState } from 'react'
import { TRIGGERS, type Point, type Settings, type TriggerButton, type VirtualScreenSize } from '../../api'
import { TRIGGER_SHORT } from '../../gestureMeta'
import { t, type Key } from '../../i18n'
import { isPageActive, onPageActiveChange } from '../../pageActive'

import { hintDecoration, resolveTrail, type Appearance, type TrailStyle } from '../../skins/appearance'
import { drawStroke, effectiveLifetime, strokeAlive, type BrushStyle, type Stroke, type TrailPoint } from '../../skins/brushes'
import { ScriptTrail } from '../../skins/scriptTrail'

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
  const { brush, color, accent, width, lifetime, waveAmplitude, waveLength, waveSpeed, missColor, glowBlur, glowColor } = trail

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const style = { brush, color, accent, width, lifetime, waveAmplitude, waveLength, waveSpeed }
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
  }, [brush, color, accent, width, lifetime, waveAmplitude, waveLength, waveSpeed, missColor, miss])

  const filter = !miss && glowBlur > 0 ? `drop-shadow(0 0 ${glowBlur}px ${glowColor})` : undefined
  return <canvas ref={ref} style={{ filter }} />
}

/* ---------- 外观页：皮肤手势预览板 ---------- */

/** 演示路径：e∈[0,1] 时笔尖在 W×H 画板里的位置 */
type DemoPath = (e: number, W: number, H: number) => [number, number]

const polyline = (pts: Point[]): DemoPath => (e, W, H) => {
  const P = pts.map(([x, y]) => [x * W, y * H])
  const lens = P.slice(1).map((p, i) => Math.hypot(p[0] - P[i][0], p[1] - P[i][1]))
  let d = e * lens.reduce((a, b) => a + b, 0)
  for (let i = 0; i < lens.length; i++) {
    if (d <= lens[i] || i === lens.length - 1) {
      const k = lens[i] ? Math.min(1, d / lens[i]) : 0
      return [P[i][0] + (P[i + 1][0] - P[i][0]) * k, P[i][1] + (P[i + 1][1] - P[i][1]) * k]
    }
    d -= lens[i]
  }
  return [P[0][0], P[0][1]]
}

const DEMOS: [DemoPath, Key][] = [
  [(e, W, H) => {
    const r = Math.min(W, H) * 0.28
    const a = -Math.PI / 2 + e * Math.PI * 2.08
    return [W / 2 + r * 1.15 * Math.cos(a), H * 0.44 + r * Math.sin(a)]
  }, 'setPvDemoAi'],
  [polyline([[0.32, 0.14], [0.32, 0.66], [0.72, 0.66]]), 'setPvDemoClose'],
  [polyline([[0.26, 0.16], [0.5, 0.7], [0.74, 0.16]]), 'setPvDemoLaunch'],
  [(e, W, H) => [W * (0.16 + 0.68 * e), H * (0.42 + 0.05 * Math.sin(e * Math.PI))], 'setPvDemoNext'],
]
const DEMO_MS = 800
/** 留痕为 0 的笔刷（实线）演示时，画完先停一下再清除 */
const DEMO_HOLD_MS = 700
/** 停在一个皮肤上时，隔多久重画一次 */
const DEMO_REPEAT_MS = 2400
/** 自己画完后，多久不碰才恢复自动演示 */
const DEMO_IDLE_MS = 3000
/** 手绘时移动超过这个距离才记一个方向 */
const DIR_STEP = 24
const ARROWS = { R: '→', L: '←', U: '↑', D: '↓' } as const
type Dir = keyof typeof ARROWS
type PadStroke = Stroke & { matched: boolean }

/**
 * 预览板的绘制：和桌面浮层一样用 drawStroke，最多保留几笔正在消退的笔画。
 * 不放进 React 状态，每帧只动画布和提示框的 DOM。
 */
class GesturePad {
  style: BrushStyle
  miss = ''
  readonly script = new ScriptTrail()
  source?: string
  strokes: PadStroke[] = []
  cur: PadStroke | null = null
  demo: { path: DemoPath; label: string; t0: number; shown: boolean; done: boolean } | null = null
  demoIndex = 0
  dirs: Dir[] = []
  anchor: Point = [0, 0]
  /** 最近一次手绘的时刻，自动演示据此让路 */
  touched = 0
  raf = 0
  hideTimer = 0
  reduced = matchMedia('(prefers-reduced-motion: reduce)')

  constructor(private canvas: HTMLCanvasElement, private hint: HTMLDivElement, style: BrushStyle) {
    this.style = style
  }

  private size() {
    const dpr = window.devicePixelRatio || 1
    const W = this.canvas.clientWidth
    const H = this.canvas.clientHeight
    if (this.canvas.width !== Math.round(W * dpr) || this.canvas.height !== Math.round(H * dpr)) {
      this.canvas.width = Math.round(W * dpr)
      this.canvas.height = Math.round(H * dpr)
    }
    return { W, H, dpr }
  }

  private begin(): PadStroke {
    this.stopDemo()
    const stroke: PadStroke = { points: [], down: true, end: 0, style: { ...this.style }, matched: true }
    this.strokes = [...this.strokes.slice(-3), stroke]
    this.cur = stroke
    this.script.begin(this.canvas, this.source, stroke.points)
    this.kick()
    return stroke
  }

  private add(x: number, y: number) {
    this.cur?.points.push({ x, y, t: performance.now() })
  }

  private end(matched = true) {
    if (!this.cur) return
    this.cur.down = false
    this.cur.end = performance.now()
    this.cur.matched = matched
    this.script.end(matched)
    this.cur = null
  }

  private stopDemo() {
    if (!this.demo) return
    this.demo = null
    this.end()
    this.hideHint()
  }

  get busy() {
    return !!this.demo || !!this.cur
  }

  play() {
    const [path, key] = DEMOS[this.demoIndex++ % DEMOS.length]
    this.begin()
    this.demo = { path, label: t(key), t0: performance.now(), shown: false, done: false }
  }

  showHint(text: string) {
    this.script.name = text
    const el = this.hint
    window.clearTimeout(this.hideTimer)
    if (el.textContent === text && el.classList.contains('visible')) return
    el.textContent = text
    el.classList.remove('leaving', 'visible')
    void el.offsetWidth // 重新触发入场动画
    el.classList.add('visible')
  }

  hideHint(delay = 0) {
    window.clearTimeout(this.hideTimer)
    this.hideTimer = window.setTimeout(() => {
      if (!this.hint.classList.contains('visible')) return
      this.hint.classList.remove('visible')
      this.hint.classList.add('leaving')
    }, delay)
  }

  down(x: number, y: number) {
    this.touched = Infinity
    this.dirs = []
    this.anchor = [x, y]
    this.begin()
    this.add(x, y)
    this.hideHint()
  }

  move(x: number, y: number) {
    if (!this.cur || this.demo) return
    this.add(x, y)
    const dx = x - this.anchor[0]
    const dy = y - this.anchor[1]
    if (Math.hypot(dx, dy) >= DIR_STEP) {
      const dir: Dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'R' : 'L') : dy > 0 ? 'D' : 'U'
      if (dir !== this.dirs[this.dirs.length - 1]) {
        this.dirs.push(dir)
        if (this.dirs.length <= 4) this.showHint(this.dirs.map((d) => ARROWS[d]).join(' '))
        else this.hideHint()
      }
      this.anchor = [x, y]
    }
    this.kick()
  }

  /** 1～4 个方向算识别成功；太短或太乱按未识别处理，换成未识别色 */
  up() {
    if (!this.cur || this.demo) return
    const ok = this.dirs.length > 0 && this.dirs.length <= 4
    this.end(ok)
    this.hideHint(ok ? 800 : 0)
    this.touched = performance.now()
  }

  kick() {
    if (!this.raf) this.raf = requestAnimationFrame(this.tick)
  }

  private tick = (now: number) => {
    this.raf = 0
    const { W, H, dpr } = this.size()
    const reduced = this.reduced.matches
    const demo = this.demo
    if (demo) {
      const k = Math.min(1, (now - demo.t0) / DEMO_MS)
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2
      if (k < 1) this.add(...demo.path(e, W, H))
      else if (!demo.done) {
        demo.done = true
        this.add(...demo.path(1, W, H))
      }
      if (k > 0.4 && !demo.shown) {
        demo.shown = true
        this.showHint(demo.label)
      }
      const hold = effectiveLifetime(this.style, reduced) === 0 ? DEMO_HOLD_MS : 0
      if (now - demo.t0 >= DEMO_MS + hold) {
        this.demo = null
        this.end()
        this.hideHint(900)
      }
    }
    const ctx = this.canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    this.strokes = this.strokes.filter((s) => strokeAlive(s, now, reduced))
    for (const s of this.strokes) drawStroke(ctx, s, now, reduced, s.matched ? undefined : this.miss)
    if (this.strokes.length || this.demo) this.kick()
  }

  destroy() {
    this.script.stop()
    cancelAnimationFrame(this.raf)
    window.clearTimeout(this.hideTimer)
  }
}

type PadBg = 'desk' | 'light' | 'app'
const PAD_BG_KEY = 'skinPadBg'
const PAD_BGS: [PadBg, Key][] = [['desk', 'setPvBgDesk'], ['light', 'setPvBgLight'], ['app', 'setPvBgApp']]

function readPadBg(): PadBg {
  try {
    const v = localStorage.getItem(PAD_BG_KEY)
    return v === 'light' || v === 'app' ? v : 'desk'
  } catch {
    return 'desk'
  }
}

/**
 * 外观页右侧的手势预览板：换皮肤（包括悬停预览）时立刻用新皮肤画一笔并弹出提示框，
 * 停在一个皮肤上会隔一会儿重画；也可以按住左键自己画。
 */
export function SkinGesturePad({ s, appearance, skinKey, source }: { s: Settings; appearance: Appearance; skinKey: string; source?: string }) {
  const trail = resolveTrail({ color: s.trail_color, missColor: s.miss_color, width: s.trail_width, glowColor: s.glow_color, glowBlur: s.glow_blur }, appearance)
  const { brush, color, accent, width, lifetime, waveAmplitude, waveLength, waveSpeed, missColor, glowBlur, glowColor } = trail
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const hintRef = useRef<HTMLDivElement>(null)
  const pad = useRef<GesturePad | null>(null)
  const [bg, setBg] = useState<PadBg>(readPadBg)

  useEffect(() => {
    const canvas = canvasRef.current
    const hint = hintRef.current
    if (!canvas || !hint) return
    const p = new GesturePad(canvas, hint, { brush, color, accent, width, lifetime, waveAmplitude, waveLength, waveSpeed })
    pad.current = p
    let inView = true
    const io = new IntersectionObserver((entries) => {
      inView = entries.some((e) => e.isIntersecting)
    })
    io.observe(canvas)
    const timer = window.setInterval(() => {
      if (!inView || !isPageActive() || p.busy || p.reduced.matches) return
      if (performance.now() - p.touched < DEMO_IDLE_MS) return
      p.play()
    }, DEMO_REPEAT_MS)
    return () => {
      io.disconnect()
      window.clearInterval(timer)
      p.destroy()
      pad.current = null
    }
    // 只建一次；笔刷样式由下一个 effect 同步
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 换皮肤或改了轨迹设置：同步样式并马上重画一笔（自己正在画时不打断）
  useEffect(() => {
    const p = pad.current
    if (!p) return
    p.style = { brush, color, accent, width, lifetime, waveAmplitude, waveLength, waveSpeed }
    p.miss = missColor
    if (p.source !== source) p.script.stop()
    p.source = source
    if (p.cur && !p.demo) return
    const id = window.setTimeout(() => p.play(), 60)
    return () => window.clearTimeout(id)
  }, [skinKey, source, brush, color, accent, width, lifetime, waveAmplitude, waveLength, waveSpeed, missColor])

  const pos = (e: React.PointerEvent<HTMLDivElement>): Point => {
    const r = e.currentTarget.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
  }
  const pickBg = (v: PadBg) => {
    setBg(v)
    try {
      localStorage.setItem(PAD_BG_KEY, v)
    } catch {
      // 存不了就只在本次生效
    }
  }

  return (
    <div
      className={`sp-desk sp-gpad bg-${bg}`}
      onPointerDown={(e) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return
        e.currentTarget.setPointerCapture(e.pointerId)
        pad.current?.down(...pos(e))
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) pad.current?.move(...pos(e))
      }}
      onPointerUp={() => pad.current?.up()}
      onPointerCancel={() => pad.current?.up()}
    >
      <canvas ref={canvasRef} style={{ filter: glowBlur > 0 ? `drop-shadow(0 0 ${glowBlur}px ${glowColor})` : undefined }} />
      <div
        ref={hintRef}
        className="sp-gpad-hint"
        data-motion={appearance.hintMotion ?? 'slide'}
        style={{
          ...hintDecoration(appearance),
          color: appearance.hintColor ?? s.gesture_hint_color,
          fontSize: Math.max(12, (appearance.hintSize ?? s.gesture_hint_font_size) * 0.8),
        }}
      />
      <div className="seg sp-desk-seg">
        {PAD_BGS.map(([v, key]) => (
          <button key={v} type="button" className={bg === v ? 'on' : ''} onClick={() => pickBg(v)}>
            {t(key)}
          </button>
        ))}
      </div>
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
