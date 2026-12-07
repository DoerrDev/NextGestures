/**
 * 皮肤特效的实现：动态背景、点击涟漪、切页动画。
 * 都是程序自己的代码，皮肤只提供种类和参数（见 effects.ts），所以不需要也不允许皮肤带脚本。
 *
 * 性能约束（和 pageActive.ts 一致）：窗口看不见时背景停止绘制；系统开启「减少动态效果」时全部不做。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { isPageActive, onPageActiveChange } from '../pageActive'
import type { SkinEffects } from './effects'

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** 把 var(--x)、颜色名等解析成浏览器算好的 rgb() */
function resolveColor(value: string, fallback = 'rgb(128, 128, 128)'): string {
  const probe = document.createElement('span')
  probe.style.display = 'none'
  probe.style.color = fallback
  probe.style.color = value
  document.body.appendChild(probe)
  const c = getComputedStyle(probe).color
  probe.remove()
  return c || fallback
}

function cssVar(name: string): string {
  return resolveColor(`var(${name})`)
}

/** 在页面主题或皮肤变化时回调（data-theme / data-skin 改变） */
function onThemeChange(fn: () => void): () => void {
  const mo = new MutationObserver(fn)
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-skin'] })
  return () => mo.disconnect()
}

// ---------------------------------------------------------------- 动态背景

interface Dot {
  x: number
  y: number
  vx: number
  vy: number
  r: number
  phase: number
}

function BackgroundFx({ fx }: { fx: NonNullable<SkinEffects['background']> }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const content = document.querySelector<HTMLElement>('.content')
    const ctx = canvas?.getContext('2d')
    if (!canvas || !content || !ctx) return
    const root = document.documentElement
    root.toggleAttribute('data-fx-bg', true)

    let w = 0
    let h = 0
    let dpr = 1
    let dots: Dot[] = []
    let color = ''
    let bg = ''
    const rand = (a: number, b: number) => a + Math.random() * (b - a)

    const spawn = (anywhere: boolean): Dot => {
      const s = fx.speed
      switch (fx.type) {
        case 'bubbles':
          return { x: rand(0, w), y: anywhere ? rand(0, h) : h + 20, vx: rand(-0.1, 0.1) * s, vy: -rand(0.2, 0.6) * s, r: rand(3, 12), phase: rand(0, 6.28) }
        case 'stars':
          return { x: rand(0, w), y: rand(0, h), vx: rand(-0.03, 0.03) * s, vy: rand(-0.03, 0.03) * s, r: rand(0.6, 2), phase: rand(0, 6.28) }
        default:
          return { x: rand(0, w), y: rand(0, h), vx: rand(-0.3, 0.3) * s, vy: rand(-0.3, 0.3) * s, r: rand(1, 2.4), phase: 0 }
      }
    }

    const layout = () => {
      const r = content.getBoundingClientRect()
      dpr = Math.min(window.devicePixelRatio || 1, 1.5)
      w = Math.max(1, r.width)
      h = Math.max(1, r.height)
      Object.assign(canvas.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${w}px`, height: `${h}px` })
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      if (dots.length !== fx.count) dots = Array.from({ length: fx.count }, () => spawn(true))
      for (const d of dots) {
        if (d.x > w) d.x = rand(0, w)
        if (d.y > h && fx.type !== 'bubbles') d.y = rand(0, h)
      }
      draw(0)
    }

    const colors = () => {
      color = resolveColor(fx.color)
      bg = cssVar('--bg')
    }

    let t = 0
    const draw = (dt: number) => {
      t += dt
      ctx.globalAlpha = 1
      ctx.fillStyle = bg
      ctx.fillRect(0, 0, w, h)
      ctx.fillStyle = color
      ctx.strokeStyle = color
      for (const d of dots) {
        d.x += d.vx * dt
        d.y += d.vy * dt
        if (fx.type === 'bubbles') {
          d.x += Math.sin(t / 900 + d.phase) * 0.15 * fx.speed * (dt / 16)
          if (d.y < -20) Object.assign(d, spawn(false))
        } else {
          if (d.x < -5) d.x = w + 5
          if (d.x > w + 5) d.x = -5
          if (d.y < -5) d.y = h + 5
          if (d.y > h + 5) d.y = -5
        }
      }
      if (fx.type === 'particles') {
        // 相近的点之间连一条淡线
        const max = 110
        ctx.lineWidth = 1
        for (let i = 0; i < dots.length; i++) {
          for (let j = i + 1; j < dots.length; j++) {
            const dx = dots[i].x - dots[j].x
            const dy = dots[i].y - dots[j].y
            const dist = Math.hypot(dx, dy)
            if (dist > max) continue
            ctx.globalAlpha = fx.opacity * 0.5 * (1 - dist / max)
            ctx.beginPath()
            ctx.moveTo(dots[i].x, dots[i].y)
            ctx.lineTo(dots[j].x, dots[j].y)
            ctx.stroke()
          }
        }
      }
      for (const d of dots) {
        let a = fx.opacity
        if (fx.type === 'stars') a *= 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t / 700 + d.phase))
        ctx.globalAlpha = a
        ctx.beginPath()
        ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2)
        if (fx.type === 'bubbles') ctx.stroke()
        else ctx.fill()
      }
    }

    // 背景动得慢，30 帧足够，也更省电
    let raf = 0
    let last = 0
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop)
      if (now - last < 32) return
      const dt = last ? Math.min(now - last, 100) : 16
      last = now
      draw(dt)
    }
    const sync = () => {
      cancelAnimationFrame(raf)
      raf = 0
      last = 0
      if (isPageActive()) raf = requestAnimationFrame(loop)
    }

    // 皮肤样式和本组件在同一次提交里生效，颜色要等样式落地后再读
    const first = requestAnimationFrame(() => {
      colors()
      layout()
      sync()
    })
    const ro = new ResizeObserver(layout)
    ro.observe(content)
    window.addEventListener('resize', layout)
    const offActive = onPageActiveChange(sync)
    const offTheme = onThemeChange(() => {
      colors()
      draw(0)
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(raf)
      ro.disconnect()
      window.removeEventListener('resize', layout)
      offActive()
      offTheme()
      root.removeAttribute('data-fx-bg')
    }
  }, [fx])

  return <canvas ref={ref} className="ng-fx-bg" aria-hidden="true" />
}

// ---------------------------------------------------------------- 点击涟漪

const RIPPLE_TARGETS = 'button:not(:disabled), [role="button"], .g-row'
const MAX_RIPPLES = 6

function useRipple(fx: SkinEffects['click'], on: boolean) {
  useEffect(() => {
    if (!fx || !on) return
    const layer = document.createElement('div')
    layer.className = 'ng-fx-click'
    layer.setAttribute('aria-hidden', 'true')
    document.body.appendChild(layer)

    const down = (e: PointerEvent) => {
      if (e.button !== 0 || reducedMotion() || layer.childElementCount >= MAX_RIPPLES) return
      const el = (e.target as Element | null)?.closest?.(RIPPLE_TARGETS) as HTMLElement | null
      if (!el) return
      const r = el.getBoundingClientRect()
      if (r.width < 4 || r.height < 4) return
      const cs = getComputedStyle(el)
      const color = fx.color === 'currentColor' ? cs.color : resolveColor(fx.color, cs.color)
      const clip = document.createElement('div')
      Object.assign(clip.style, {
        left: `${r.left}px`,
        top: `${r.top}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
        borderRadius: cs.borderRadius,
      })
      const x = e.clientX - r.left
      const y = e.clientY - r.top
      const size = 2 * Math.hypot(Math.max(x, r.width - x), Math.max(y, r.height - y))
      const dot = document.createElement('span')
      Object.assign(dot.style, { left: `${x - size / 2}px`, top: `${y - size / 2}px`, width: `${size}px`, height: `${size}px`, background: color })
      clip.appendChild(dot)
      layer.appendChild(clip)
      const anim = dot.animate(
        [
          { transform: 'scale(0)', opacity: 0.32 },
          { transform: 'scale(1)', opacity: 0 },
        ],
        { duration: 480, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
      )
      const done = () => clip.remove()
      anim.onfinish = done
      anim.oncancel = done
    }
    document.addEventListener('pointerdown', down, true)
    return () => {
      document.removeEventListener('pointerdown', down, true)
      layer.remove()
    }
  }, [fx, on])
}

// ---------------------------------------------------------------- 切页动画

function usePageTransition(kind: SkinEffects['transition'], on: boolean, page: string) {
  const prev = useRef(page)
  useEffect(() => {
    if (prev.current === page) return
    prev.current = page
    if (!kind || !on || reducedMotion()) return
    const content = document.querySelector('.content')
    if (!content) return
    const frames =
      kind === 'rise'
        ? [
            { opacity: 0, transform: 'translateY(10px)' },
            { opacity: 1, transform: 'none' },
          ]
        : [{ opacity: 0 }, { opacity: 1 }]
    for (const c of Array.from(content.children)) {
      if (c instanceof HTMLElement && !c.hidden && !c.classList.contains('ng-fx-bg')) {
        c.animate(frames, { duration: 220, easing: 'cubic-bezier(0.2, 0, 0, 1)' })
      }
    }
  }, [kind, on, page])
}

// ----------------------------------------------------------------

export function EffectsLayer({ effects, enabled, page }: { effects: SkinEffects; enabled: boolean; page: string }) {
  // 预设皮肤每次渲染都会生成新对象，按内容比较，免得特效反复重启
  const key = JSON.stringify(effects)
  const fx = useMemo(() => JSON.parse(key) as SkinEffects, [key])
  const motionOk = useReducedMotionOk()
  const on = enabled && motionOk
  useRipple(fx.click, on)
  usePageTransition(fx.transition, on, page)
  return on && fx.background ? <BackgroundFx fx={fx.background} /> : null
}

function useReducedMotionOk(): boolean {
  const [ok, setOk] = useState(() => !reducedMotion())
  useEffect(() => {
    const mq = matchMedia('(prefers-reduced-motion: reduce)')
    const fn = () => setOk(!mq.matches)
    mq.addEventListener('change', fn)
    return () => mq.removeEventListener('change', fn)
  }, [])
  return ok
}
