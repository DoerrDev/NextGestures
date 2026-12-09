import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { InkEditor, type Shape, type ToolbarCommandId } from '../ink'
import { fetchImage, uploadImage, position, type Rect, type Monitor } from '../common/image'
import { clamp } from '../capture/geometry'
import { renderText } from './text'
import './style.css'
import { initFloatSkin } from '../skins/float'

initFloatSkin('pin')

interface View { zoom: number; alpha: number; folded: boolean; shapes: Shape[] }
interface Init { host?: Rect; url?: string; text?: string; rtf?: number[]; view: View; rect: Rect; monitor: Monitor }
interface Update { view: View; rect?: Rect; toolbar?: Record<string, unknown> }

const maxImagePixels = 32 * 1024 * 1024
const win = getCurrentWebviewWindow()
const picture = document.querySelector<HTMLElement>('#picture')!
const editor = document.querySelector<HTMLElement>('#editor')!
const clip = document.querySelector<HTMLElement>('#clip')!
const badge = document.querySelector<HTMLOutputElement>('#zoom')!
const errorBox = document.querySelector<HTMLOutputElement>('#error')!

function showError(error: unknown) {
  errorBox.textContent = String(error)
  errorBox.hidden = false
}

async function run() {
  const init = await invoke<Init>('pin_init')
  const { monitor, view } = init
  const density = monitor.pixel_per_unit
  const source = init.url
    ? await fetchImage(init.url)
    : renderText(init.text ?? '', init.rtf ?? undefined, density * monitor.css_scale)
  let rect = init.rect
  if (!init.url) {
    rect = await uploadImage<Rect>('pin_text_image', { action: 'text', w: source.width, h: source.height }, source.data)
  }
  let expanded = { w: rect.w, h: rect.h }
  const baseWidth = rect.w / view.zoom
  const baseHeight = rect.h / view.zoom
  let zoomTimer: number | undefined
  const ink = new InkEditor()
  ink.mount(editor, source, { scale: density * monitor.css_scale, shapes: view.shapes })
  let editing = false
  let selected = false
  let busy = false
  let closed = false
  let pointerId: number | undefined
  let dragStart: { id: number; x: number; y: number; origin: Rect } | undefined
  let dragging = false
  let wheel = 0
  let control = false
  let flash = false
  let flashTimer: number | undefined
  let feedbackTimer: number | undefined
  let copied = false
  let pending: Update | undefined
  let inFlight: Promise<void> | undefined
  let stateFrame = 0
  let stateDirty = false

  function draw() {
    if (init.host) {
      const unit = devicePixelRatio
      position(picture, { x: (rect.x - init.host.x) / unit, y: (rect.y - init.host.y) / unit,
        w: rect.w / unit, h: rect.h / unit })
    }
    clip.style.opacity = String(view.alpha / 255 * (flash ? .5 : 1))
    document.body.classList.toggle('selected', selected)
    document.body.classList.toggle('folded', view.folded)
    document.body.classList.toggle('editing', editing)
    if (view.folded) {
      const unit = navigator.platform.startsWith('Win') ? devicePixelRatio : 1
      editor.style.setProperty('--expanded-width', expanded.w / unit + 'px')
      editor.style.setProperty('--expanded-height', expanded.h / unit + 'px')
    }
  }

  function update(next?: Rect) {
    if (closed) return
    if (next) rect = next
    if (stateDirty) {
      view.shapes = ink.shapesSnapshot()
      stateDirty = false
    }
    pending = {
      view: { ...view },
      rect: next ?? pending?.rect,
      toolbar: editing && !view.folded && !busy
        ? { ...ink.state(), alpha: view.alpha, feedback: copied ? 'copy' : undefined }
        : undefined,
    }
    draw()
    flush()
  }

  function flush() {
    if (!pending || inFlight) return
    const packet = pending
    pending = undefined
    inFlight = invoke<void>('pin_update', packet as unknown as Record<string, unknown>)
      .catch(showError)
      .finally(() => { inFlight = undefined; flush() })
  }

  function schedule() {
    if (stateFrame) return
    stateFrame = requestAnimationFrame(() => {
      stateFrame = 0
      update()
    })
  }

  function setEditing(on: boolean) {
    editing = on
    if (!on) ink.clearTool()
    update()
  }

  function toggleFold() {
    if (busy || dragging) return
    const fold = !view.folded
    setEditing(false)
    if (fold) expanded = { w: rect.w, h: rect.h }
    const side = Math.round(64 * monitor.css_scale)
    const w = fold ? side : expanded.w
    const h = fold ? side : expanded.h
    const next = {
      x: rect.x + Math.round((rect.w - w) / 2),
      y: rect.y + Math.round((rect.h - h) / 2), w, h,
    }
    view.folded = fold
    update(next)
  }

  const longest = Math.max(source.width, source.height)
  const minZoom = clamp(32 / longest, .125, 1)
  const maxZoom = Math.max(1, Math.min(16384 / longest, Math.sqrt(maxImagePixels / (source.width * source.height)), 4))

  function showZoom() {
    badge.value = Math.round(view.zoom * 100) + '%'
    badge.hidden = false
    window.clearTimeout(zoomTimer)
    zoomTimer = window.setTimeout(() => { badge.hidden = true }, 850)
  }

  function anchoredZoom(zoom: number, origin: Rect, ax: number, ay: number) {
    const next = clamp(zoom, minZoom, maxZoom)
    if (next !== view.zoom) {
      const w = Math.max(1, Math.round(baseWidth * next))
      const h = Math.max(1, Math.round(baseHeight * next))
      expanded = { w, h }
      view.zoom = next
      update({ x: origin.x + Math.round(ax * (origin.w - w)), y: origin.y + Math.round(ay * (origin.h - h)), w, h })
    }
    showZoom()
  }

  function zoomBy(event: WheelEvent) {
    wheel -= wheelDelta(event)
    const steps = Math.trunc(wheel / 120)
    wheel %= 120
    if (!steps && badge.hidden) return
    const box = picture.getBoundingClientRect()
    anchoredZoom(view.zoom * 1.1 ** steps, rect, clamp((event.clientX - box.left) / box.width, 0, 1),
      clamp((event.clientY - box.top) / box.height, 0, 1))
  }

  // A side pivots around the opposite side's midpoint. A corner pivots around the opposite corner.
  const handles = document.createElement('div')
  handles.id = 'resize-handles'
  handles.setAttribute('aria-hidden', 'true')
  picture.append(handles)
  for (const [row, names] of [['nw', 'n', 'ne'], ['w', '', 'e'], ['sw', 's', 'se']].entries()) {
    for (const [col, name] of names.entries()) {
      if (!name) continue
      const handle = document.createElement('div')
      Object.assign(handle.style, { gridArea: `${row + 1} / ${col + 1}`, cursor: name + '-resize' })
      handles.append(handle)
      handle.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0 || busy || editing || view.folded || dragging) return
        event.stopPropagation()
        event.preventDefault()
        control = false
        const id = event.pointerId
        const origin = rect
        const zoom = view.zoom
        const unit = init.host ? devicePixelRatio : 1
        const startX = init.host ? event.clientX : event.screenX
        const startY = init.host ? event.clientY : event.screenY
        const vx = (col - 1) * origin.w
        const vy = (row - 1) * origin.h
        const move = (e: PointerEvent) => {
          if (e.pointerId !== id) return
          const dx = ((init.host ? e.clientX : e.screenX) - startX) * unit
          const dy = ((init.host ? e.clientY : e.screenY) - startY) * unit
          // Project the drag onto the resize direction to preserve the aspect ratio.
          const factor = 1 + (dx * vx + dy * vy) / (vx * vx + vy * vy)
          anchoredZoom(zoom * factor, origin, 1 - col / 2, 1 - row / 2)
        }
        const cleanup = () => {
          dragging = false
          handle.removeEventListener('pointermove', move)
          window.removeEventListener('blur', cleanup)
          if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id)
          handle.removeEventListener('lostpointercapture', cleanup)
        }
        dragging = true
        handle.setPointerCapture(id)
        handle.addEventListener('pointermove', move)
        handle.addEventListener('lostpointercapture', cleanup)
        window.addEventListener('blur', cleanup)
      })
    }
  }

  async function close() {
    if (closed || busy) return
    ink.settle()
    update()
    while (inFlight) await inFlight
    closed = true
    try { await invoke('pin_close') }
    catch (error) { closed = false; showError(error) }
  }

  async function exportImage(action: 'copy' | 'save') {
    if (busy || closed) return
    busy = true
    update()
    try {
      const width = Math.max(1, Math.round(source.width * view.zoom))
      const height = Math.min(Math.max(1, Math.round(source.height * view.zoom)), Math.floor(maxImagePixels / width))
      const { rgba, w, h } = ink.export(action === 'copy' ? { w: width, h: height } : undefined)
      await uploadImage('pin_export', { action, w, h }, rgba)
      if (action === 'copy') {
        copied = true
        window.clearTimeout(feedbackTimer)
        feedbackTimer = window.setTimeout(() => { copied = false; update() }, 2000)
      }
    } catch (error) { showError(error) }
    finally { busy = false; update() }
  }

  function command(id: ToolbarCommandId) {
    if (busy) return
    if (id === 'copy' || id === 'save') { void exportImage(id); return }
    if (id === 'done') { setEditing(false); return }
    if (id === 'less' || id === 'more') {
      view.alpha = clamp(view.alpha + (id === 'less' ? -13 : 13), 50, 255)
      update()
      return
    }
    ink.command(id)
  }

  function send(type: 'down' | 'move' | 'up' | 'leave' | 'right' | 'cancel', event: PointerEvent) {
    const box = picture.getBoundingClientRect()
    ink.pointer({
      type, x: (event.clientX - box.left) / box.width * source.width,
      y: (event.clientY - box.top) / box.height * source.height, shiftKey: event.shiftKey,
    })
  }

  ink.on('change', () => { stateDirty = true; schedule() })
  ink.on('state', schedule)
  ink.on('copy', () => void exportImage('copy'))
  ink.on('save', () => void exportImage('save'))

  document.addEventListener('contextmenu', event => event.preventDefault())
  document.addEventListener('pointerdown', event => {
    control = false
    if (busy || event.target instanceof HTMLTextAreaElement) return
    if (event.button === 2) {
      if (ink.state().tool && !view.folded) send('right', event)
      else void close()
      return
    }
    if (event.button !== 0 || !event.isPrimary) return
    if (editing && ink.state().tool && !view.folded) {
      event.preventDefault()
      pointerId = event.pointerId
      document.body.setPointerCapture(event.pointerId)
      send('down', event)
      return
    }
    dragStart = { id: event.pointerId, x: event.clientX, y: event.clientY, origin: rect }
    if (init.host) document.body.setPointerCapture(event.pointerId)
  })
  document.addEventListener('pointermove', event => {
    if (!(event.buttons & 1)) dragStart = undefined
    if (dragStart?.id === event.pointerId &&
      (dragging || Math.max(Math.abs(event.clientX - dragStart.x), Math.abs(event.clientY - dragStart.y)) >= 4)) {
      if (init.host) {
        dragging = true
        update({ ...dragStart.origin,
          x: dragStart.origin.x + Math.round((event.clientX - dragStart.x) * devicePixelRatio),
          y: dragStart.origin.y + Math.round((event.clientY - dragStart.y) * devicePixelRatio) })
        return
      }
      dragStart = undefined
      dragging = true
      void win.startDragging().catch(showError).finally(() => { dragging = false })
      return
    }
    if (!busy && editing && !view.folded) send('move', event)
  })
  document.addEventListener('pointerup', event => {
    dragStart = undefined
    dragging = false
    if (pointerId !== event.pointerId) return
    pointerId = undefined
    send('up', event)
  })
  document.addEventListener('pointercancel', () => { dragStart = undefined; dragging = false })
  document.addEventListener('lostpointercapture', event => {
    if (dragStart?.id === event.pointerId) { dragStart = undefined; dragging = false }
    if (pointerId !== event.pointerId) return
    pointerId = undefined
    send('cancel', event)
  })
  document.addEventListener('pointerleave', event => send('leave', event))
  document.addEventListener('dblclick', () => { if (!ink.state().tool) void close() })
  document.addEventListener('wheel', event => {
    control = false
    if (!busy && !dragging && !view.folded && selected) {
      if (!editing || !ink.wheel(wheelDelta(event))) zoomBy(event)
      event.preventDefault()
    }
  }, { passive: false })

  window.addEventListener('keydown', event => {
    if (busy || event.defaultPrevented) return
    const primary = event.ctrlKey || event.metaKey
    if (event.key === 'Control') {
      if (!event.repeat && !event.shiftKey && !event.altKey && !event.metaKey && pointerId === undefined && !dragging) control = true
      return
    }
    control = false
    if (!editing && !primary && event.key.toLowerCase() === 'e') return
    if (primary && /^[1-6]$/.test(event.key) && !editing && !event.repeat) {
      if (view.folded) toggleFold()
      setEditing(true)
    }
    if (ink.key(event)) return
    if (event.key === ' ' && !event.repeat) {
      event.preventDefault()
      if (view.folded) toggleFold()
      setEditing(!editing)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      if (editing) setEditing(false)
      else void close()
    }
  })
  window.addEventListener('keyup', event => {
    if (event.key === 'Control' && control) toggleFold()
    control = false
  })
  window.addEventListener('blur', () => { control = false; dragStart = undefined; dragging = false })

  await win.listen<Rect>('pin:frame', ({ payload }) => {
    if (!pending?.rect && !inFlight) rect = payload
  })
  await win.listen<boolean>('pin:focus', ({ payload }) => { selected = payload; if (!payload) control = false; draw() })
  await win.listen<ToolbarCommandId>('toolbar:command', ({ payload }) => command(payload))
  await win.listen('pin:flash', () => {
    flash = true
    draw()
    window.clearTimeout(flashTimer)
    flashTimer = window.setTimeout(() => { flash = false; draw() }, 500)
  })
  draw()
  // A hidden WKWebView may defer animation frames until the native window is shown.
  await invoke('pin_ready')
  selected = true
  draw()
}

function wheelDelta(event: WheelEvent) {
  return event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 40 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 120 : 1)
}

void run().catch(error => {
  showError(error)
  window.setTimeout(() => void invoke('pin_close').catch(console.error), 1000)
})
