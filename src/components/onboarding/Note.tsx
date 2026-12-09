import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export const target = (id: string) => document.querySelector<HTMLElement>(`[data-tour="${CSS.escape(id)}"]`)
export function Note({
  id,
  step,
  secondary,
  warn,
  children,
  missing,
}: {
  id?: string
  step: string
  secondary?: string
  warn?: boolean
  children: ReactNode
  missing: ReactNode
}) {
  const note = useRef<HTMLDivElement>(null)
  const [host, setHost] = useState<Element>(document.body)
  const [found, setFound] = useState(false)
  const ring = useRef<SVGPathElement>(null)
  const arrow = useRef<SVGPathElement>(null)
  const extra = useRef<SVGRectElement>(null)
  useLayoutEffect(() => {
    let frame = 0,
      last: Element | null = null
    let previousVisible: boolean | undefined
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
            gap = 26
          const positions = [
            [r.left - w - gap, clamp(cy - h / 2, H - h)],
            [clamp(cx - w / 2, W - w), r.bottom + gap],
            [clamp(cx - w / 2, W - w), r.top - h - gap],
            [r.right + gap, clamp(cy - h / 2, H - h)],
          ]
          ;[x, y] =
            positions.find(([a, b]) => a >= 10 && b >= 10 && a + w <= W - 10 && b + h <= H - 10) ??
            positions[0]
          x = clamp(x, W - w)
          y = clamp(y, H - h)
          const l = r.left - 5,
            t = r.top - 4,
            b = r.bottom + 4,
            right = r.right + 5
          const rx = Math.min((right - l) / 2, 36),
            ry = Math.min((b - t) / 2, 22)
          ring.current?.setAttribute(
            'd',
            `M ${l + rx} ${t} Q ${cx} ${t - 3} ${right - rx} ${t} Q ${right + 2} ${t} ${right} ${t + ry} L ${right} ${b - ry} Q ${right} ${b + 2} ${right - rx} ${b} Q ${cx} ${b + 3} ${l + rx} ${b} Q ${l - 2} ${b} ${l} ${b - ry} L ${l} ${t + ry} Q ${l} ${t - 2} ${l + rx + 4} ${t}`,
          )
          const sx = Math.max(x, Math.min(cx, x + w)),
            sy = Math.max(y, Math.min(cy, y + h))
          const ex = Math.max(l, Math.min(sx, right)),
            ey = Math.max(t, Math.min(sy, b))
          arrow.current?.setAttribute(
            'd',
            `M${sx} ${sy} Q${(sx + ex) / 2 + 9} ${(sy + ey) / 2 - 9} ${ex} ${ey}`,
          )
          const box = secondary && target(secondary)?.getBoundingClientRect()
          if (box && extra.current)
            for (const [k, v] of Object.entries({
              x: box.x - 3,
              y: box.y - 3,
              width: box.width + 6,
              height: box.height + 6,
            }))
              extra.current.setAttribute(k, String(v))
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
    <div className={'coach ' + (!id ? 'centered' : '')} data-coach-step={step}>
      {id && (
        <svg style={{ display: found ? 'block' : 'none' }} className="coach-ink">
          <defs>
            <marker
              id="coach-tip"
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="5"
              markerHeight="5"
              orient="auto"
            >
              <path d="M1 1L7 4L1 7" />
            </marker>
          </defs>
          <path key={step} ref={ring} className="coach-ring" pathLength="1" />
          <path ref={arrow} markerEnd="url(#coach-tip)" />
          {secondary && <rect ref={extra} rx="6" strokeDasharray="5 4" />}
        </svg>
      )}
      <div ref={note} role="region" className={'coach-note' + (warn ? ' warn' : '')} aria-live="polite">
        {id && !found ? missing : children}
      </div>
    </div>,
    host,
  )
}
