import bridge from './trailSandbox.html?raw'
import type { TrailPoint } from './brushes'

export function motion(points: TrailPoint[]) {
  const last = points.at(-1)
  if (!last) return { x: 0, y: 0, speed: 0, direction: 0 }
  let i = points.length - 2
  while (i > 0 && points[i].t === last.t) i--
  const prev = points[i] ?? last
  const dx = last.x - prev.x, dy = last.y - prev.y
  return { x: last.x, y: last.y, direction: Math.atan2(dy, dx),
    speed: 1000 * Math.hypot(dx, dy) / Math.max(1, last.t - prev.t) }
}

// One isolated worker per stroke. Keep the normal canvas underneath until the
// first frame completes. Never queue a backlog of pointer events in the worker.
export class ScriptTrail {
  private dispose?: () => void
  private failed = ''
  name: string | null = null
  result: string | null = null
  private released = 0

  stop() {
    this.dispose?.()
    this.dispose = undefined
  }

  end(success = this.result !== null) {
    if (!this.dispose || this.released) return
    if (!success) this.result = null
    else this.result ??= this.name ?? ''
    this.released = performance.now()
    window.setTimeout(this.dispose, 2000)
  }

  begin(base: HTMLCanvasElement, source: string | undefined, points: TrailPoint[]) {
    this.stop()
    this.name = this.result = null
    this.released = 0
    if (!source || source === this.failed || typeof OffscreenCanvas === 'undefined') return
    const width = base.clientWidth, height = base.clientHeight
    if (!width || !height) return
    const layer = document.createElement('canvas')
    const renderer = layer.getContext('bitmaprenderer')
    if (!renderer) return
    layer.width = width
    layer.height = height
    layer.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;'
    const iframe = document.createElement('iframe')
    iframe.hidden = true
    iframe.sandbox.add('allow-scripts')
    const { port1, port2 } = new MessageChannel()
    const start = performance.now()
    let raf = 0, first = true, ended = false, count = 0
    const dispose = () => {
      if (this.dispose !== dispose) return
      this.dispose = undefined
      clearTimeout(timer)
      cancelAnimationFrame(raf)
      port1.close()
      iframe.remove()
      layer.remove()
      base.style.visibility = ''
    }
    this.dispose = dispose
    const fail = () => {
      if (this.dispose !== dispose) return
      this.failed = source
      dispose()
      console.warn('skin.js: renderer stopped; using built-in trail')
    }
    let timer = window.setTimeout(fail, 1200)
    const tick = () => {
      if (this.dispose !== dispose) return
      const now = performance.now()
      if (this.released && now - this.released >= 2000) return dispose()
      if (!points.length && !this.released) {
        raf = requestAnimationFrame(tick)
        return
      }
      const phase = first ? 'start' : this.released && !ended ? 'end'
        : !this.released && count !== points.length ? 'move' : 'frame'
      if (phase === 'end') ended = true
      count = points.length
      const recent = points.slice(-1024)
      const frame = { phase, width, height, ...motion(recent), points: recent, now,
        elapsed: now - start, released: ended, after: ended ? now - this.released : 0,
        name: ended ? this.result : this.name, success: ended ? this.result !== null : null }
      try {
        port1.postMessage(frame)
        clearTimeout(timer)
        timer = window.setTimeout(fail, first ? 800 : 150)
        first = false
      } catch { fail() }
    }
    port1.onmessage = ({ data }) => {
      if (this.dispose !== dispose) return
      if (!(data instanceof ImageBitmap) || data.width !== width || data.height !== height) return fail()
      renderer.transferFromImageBitmap(data)
      clearTimeout(timer)
      base.style.visibility = 'hidden'
      raf = requestAnimationFrame(tick)
    }
    iframe.onload = () => {
      if (this.dispose !== dispose) return
      iframe.contentWindow?.postMessage(source, '*', [port2])
      tick()
    }
    iframe.srcdoc = bridge
    base.after(layer)
    document.body.appendChild(iframe)
  }
}
