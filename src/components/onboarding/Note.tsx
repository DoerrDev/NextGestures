import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** 没法直接加 data-tour 的目标（如列表第一行）用选择器指定 */
const ALIAS: Record<string, string> = { firstRow: '.list .g-row' }
export const target = (id: string) =>
  document.querySelector<HTMLElement>(ALIAS[id] ?? `[data-tour="${CSS.escape(id)}"]`)

export function Note({
  id,
  step,
  secondary,
  warn,
  wide,
  optional,
  children,
  missing,
}: {
  id?: string
  step: string
  secondary?: string
  warn?: boolean
  /** 居中的大卡片（章节选择、完成页） */
  wide?: boolean
  /** 目标不在屏幕上时（窄窗口里被隐藏）也照常显示讲解，而不是提示返回 */
  optional?: boolean
  children: ReactNode
  missing: ReactNode
}) {
  const note = useRef<HTMLDivElement>(null)
  const [host, setHost] = useState<Element>(document.body)
  const [found, setFound] = useState(false)
  const ring = useRef<SVGRectElement>(null)
  const pulse = useRef<SVGRectElement>(null)
  const dim = useRef<SVGPathElement>(null)
  const arrow = useRef<SVGPathElement>(null)
  const extra = useRef<SVGRectElement>(null)
  useLayoutEffect(() => {
    let frame = 0,
      last: Element | null = null
    let previousVisible: boolean | undefined
    const box = (el: SVGRectElement | null, x: number, y: number, w: number, h: number) => {
      if (!el) return
      el.setAttribute('x', String(x))
      el.setAttribute('y', String(y))
      el.setAttribute('width', String(Math.max(0, w)))
      el.setAttribute('height', String(Math.max(0, h)))
    }
    const tick = () => {
      const el = id ? target(id) : null
      const modal = document.querySelector('dialog[open]')
      if (host !== (modal ?? document.body)) setHost(modal ?? document.body)
      const visible = !!el?.getClientRects().length && (!modal || modal.contains(el))
      if (visible !== previousVisible) {
        previousVisible = visible
        setFound(visible)
      }
      const n = note.current
      if (el && visible && el !== last) el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      last = visible ? el : null
      if (n && !id) {
        n.style.left = ''
        n.style.top = ''
      }
      if (n && id) {
        const w = n.offsetWidth,
          h = n.offsetHeight,
          W = innerWidth,
          H = innerHeight
        const clamp = (x: number, max: number) => Math.max(12, Math.min(x, max - 12))
        let x = (W - w) / 2,
          y = H - h - 18
        if (el && visible) {
          const r = el.getBoundingClientRect(),
            cx = r.left + r.width / 2,
            cy = r.top + r.height / 2,
            gap = 30
          const below = [clamp(cx - w / 2, W - w), r.bottom + gap]
          const positions = [
            ...(r.width > W / 2 ? [below] : []),
            [r.right + gap, clamp(cy - h / 2, H - h)],
            below,
            [r.left - w - gap, clamp(cy - h / 2, H - h)],
            [clamp(cx - w / 2, W - w), r.top - h - gap],
          ]
          ;[x, y] =
            positions.find(([a, b]) => a >= 10 && b >= 10 && a + w <= W - 10 && b + h <= H - 10) ??
            positions[1]
          x = clamp(x, W - w)
          y = clamp(y, H - h)
          const pad = 5
          const l = Math.max(2, r.left - pad),
            t = Math.max(2, r.top - pad),
            right = Math.min(W - 2, r.right + pad),
            b = Math.min(H - 2, r.bottom + pad)
          box(ring.current, l, t, right - l, b - t)
          box(pulse.current, l, t, right - l, b - t)
          const rr = 10
          dim.current?.setAttribute(
            'd',
            `M0 0H${W}V${H}H0Z M${l + rr} ${t}H${right - rr}Q${right} ${t} ${right} ${t + rr}V${b - rr}Q${right} ${b} ${right - rr} ${b}H${l + rr}Q${l} ${b} ${l} ${b - rr}V${t + rr}Q${l} ${t} ${l + rr} ${t}Z`,
          )
          // 箭头从便签边缘指向高亮框边缘；两者重叠时不画
          const sx = Math.max(x, Math.min(cx, x + w)),
            sy = Math.max(y, Math.min(cy, y + h))
          const ex = Math.max(l, Math.min(sx, right)),
            ey = Math.max(t, Math.min(sy, b))
          const far = Math.hypot(ex - sx, ey - sy) > 16
          arrow.current?.setAttribute(
            'd',
            far ? `M${sx} ${sy} Q${(sx + ex) / 2 + (ey - sy) * 0.18} ${(sy + ey) / 2 - (ex - sx) * 0.18} ${ex} ${ey}` : '',
          )
          const second = secondary && target(secondary)?.getBoundingClientRect()
          if (second) box(extra.current, second.x - 3, second.y - 3, second.width + 6, second.height + 6)
        }
        n.style.left = x + 'px'
        n.style.top = y + 'px'
      }
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [id, secondary, host, step])
  return createPortal(
    <div className={'coach' + (!id ? ' centered' : '') + (wide ? ' wide' : '')} data-coach-step={step}>
      {id && (
        <svg style={{ display: found ? 'block' : 'none' }} className="coach-ink">
          <defs>
            <marker
              id="coach-tip"
              viewBox="0 0 8 8"
              refX="6"
              refY="4"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M1 1L7 4L1 7" />
            </marker>
          </defs>
          <path ref={dim} className="coach-dim" fillRule="evenodd" />
          <rect ref={pulse} className="coach-pulse" rx="10" />
          <rect key={step} ref={ring} className="coach-ring" rx="10" pathLength="1" />
          <path ref={arrow} className="coach-arrow" markerEnd="url(#coach-tip)" />
          {secondary && <rect ref={extra} className="coach-extra" rx="6" />}
        </svg>
      )}
      <div ref={note} role="region" className={'coach-note' + (warn ? ' warn' : '')} aria-live="polite">
        <div key={step + String(found)} className="coach-body">
          {id && !found && !optional ? missing : children}
        </div>
      </div>
    </div>,
    host,
  )
}
