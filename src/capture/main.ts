import { screenshotSettings, showOcr } from '../ink/ocr'
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { InkEditor, type ToolbarCommandId } from '../ink'
import { Toolbar, toolbarSize } from '../toolbar/Toolbar'
import { fetchImage, position, uploadImage, type Monitor, type Rect } from '../common/image'
import { clamp, contains, dragRectangle, intersection, parentChain, resize, type Edge, type Point } from './geometry'
import { initLang } from '../langInit'
import './style.css'
import { initFloatSkin } from '../skins/float'

initFloatSkin('capture')

interface Target { id: number; rect: Rect }
interface ElementTarget { priority: number; rect: Rect }
interface Init { mode: 'screenshot' | 'record'; monitor: Monitor; windows: Target[]; frame_url?: string }

const win = getCurrentWebviewWindow()
const base = document.querySelector<HTMLCanvasElement>('#frame')!
const mask = document.querySelector<HTMLCanvasElement>('#mask')!
const editor = document.querySelector<HTMLElement>('#editor')!
const tools = document.querySelector<HTMLElement>('#tools')!
const grips = document.querySelector<HTMLElement>('#grips')!
const status = document.querySelector<HTMLElement>('#status')!
const edges: Edge[] = ['nw', 'n', 'ne', 'w', 'e', 'sw', 's', 'se']
for (const edge of edges) {
  const grip = document.createElement('i')
  grip.className = 'grip ' + edge
  grips.append(grip)
}

const diagnostic = navigator.userAgent.includes('Macintosh')
function trace(event: string) {
  if (diagnostic) void invoke('capture_trace', { event: `t=${performance.now().toFixed(1)} ${event}` }).catch(() => {})
}
function targetName(target: EventTarget | null) {
  if (!(target instanceof Element)) return 'none'
  return target.closest('button')?.dataset.id ?? target.closest('#tools,#editor,#grips')?.id ?? target.tagName
}
if (diagnostic) {
  window.addEventListener('error', event => trace(`error line=${event.lineno} column=${event.colno}`))
  window.addEventListener('unhandledrejection', () => trace('unhandledrejection'))
}

function showError(error: unknown) {
  trace('showError')
  status.textContent = String(error)
  status.hidden = false
}
function cancel(source: string) {
  trace(`capture_cancel source=${source}`)
  return invoke('capture_cancel').catch(showError)
}

interface SharedBufferEvent { getBuffer(): ArrayBuffer; additionalData: { w: number; h: number } }
interface WebView2Bridge {
  addEventListener(type: 'sharedbufferreceived', listener: (event: SharedBufferEvent) => void): void
  removeEventListener(type: 'sharedbufferreceived', listener: (event: SharedBufferEvent) => void): void
  releaseBuffer(buffer: ArrayBuffer): void
}

// WebView2 can hand the frame over through shared memory, which skips the slow
// custom-protocol copy. Other platforms, or failures, fall back to fetching frame_url.
async function paintFrame(url: string, paint: (image: ImageData) => void): Promise<void> {
  const bridge = (window as unknown as { chrome?: { webview?: WebView2Bridge } }).chrome?.webview
  if (bridge) {
    type Received = { buffer: ArrayBuffer; w: number; h: number }
    let listener: ((event: SharedBufferEvent) => void) | undefined
    const received = new Promise<Received | undefined>(resolve => {
      // The buffer is only valid while the event is being dispatched, so take it synchronously.
      listener = event => {
        try {
          const meta: unknown = event.additionalData
          const { w, h } = (typeof meta === 'string' ? JSON.parse(meta) : meta) as { w: number; h: number }
          resolve({ buffer: event.getBuffer(), w, h })
        } catch (error) {
          console.warn('shared buffer event failed', error)
          resolve(undefined)
        }
      }
      bridge.addEventListener('sharedbufferreceived', listener)
      window.setTimeout(() => resolve(undefined), 2000)
    })
    try {
      if (await invoke<boolean>('capture_frame_shared')) {
        const got = await received
        if (got) {
          const { buffer, w, h } = got
          // putImageData copies synchronously. Avoid another full-monitor RGBA allocation.
          try {
            paint(new ImageData(new Uint8ClampedArray(buffer), w, h))
          } finally {
            bridge.releaseBuffer(buffer)
          }
          return
        }
      }
    } catch (error) {
      console.warn('shared buffer failed', error)
    } finally {
      bridge.removeEventListener('sharedbufferreceived', listener!)
    }
  }
  paint(await fetchImage(url))
}

async function run() {
  const [{ monitor, windows, mode, frame_url }, settings] = await Promise.all([invoke<Init>('capture_init'), screenshotSettings()])
  const { bounds, css_scale: css } = monitor
  let pixelX = monitor.pixel_per_unit
  let pixelY = monitor.pixel_per_unit
  const ctx = mask.getContext('2d')!
  function setScale(width: number, height: number) {
    mask.width = width
    mask.height = height
    pixelX = width / bounds.w
    pixelY = height / bounds.h
    ctx.setTransform(pixelX, 0, 0, pixelY, 0, 0)
  }
  async function freeze(url: string) {
    await paintFrame(url, frozen => {
      setScale(frozen.width, frozen.height)
      base.width = frozen.width
      base.height = frozen.height
      base.getContext('2d')!.putImageData(frozen, 0, 0)
    })
  }
  if (frame_url) await freeze(frame_url)
  else setScale(Math.round(bounds.w * pixelX), Math.round(bounds.h * pixelY))
  const ink = new InkEditor()
  let toolbar: Toolbar | undefined
  let crop: Rect | undefined
  let cleanBase: ImageData | undefined
  let background = false
  let selecting = false
  let busy = false
  let pointer: Point | undefined
  let drag: { start: Point; rect?: Rect; pointerId: number } | undefined
  let adjustment: { start: Point; rect: Rect; edge: Edge; pointerId: number } | undefined
  let drawing: number | undefined
  let releasePoint: Point | undefined
  if (diagnostic && mode === 'screenshot') {
    window.addEventListener('blur', () => trace('window blur'))
    window.addEventListener('focus', () => trace('window focus'))
    document.addEventListener('visibilitychange', () => trace(`visibility=${document.visibilityState}`))
    let lastMove = -Infinity
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu']) {
      document.addEventListener(type, e => {
        const event = e as MouseEvent
        if (type === 'pointermove') {
          if (!event.buttons || event.timeStamp - lastMove < 150) return
          lastMove = event.timeStamp
        }
        if (type === 'pointerup' && event.button === 0) releasePoint = { x: event.clientX, y: event.clientY }
        const phase = adjustment?.edge ?? (drag ? 'select' : drawing !== undefined ? 'draw' : crop ? 'edit' : 'hover')
        trace(`${type} ${phase} target=${targetName(event.target)} button=${event.button} buttons=${event.buttons} detail=${event.detail} xy=${event.clientX},${event.clientY}`)
      }, true)
    }
  }
  let refreshing = 0
  let loaded = false
  let initialLayout = ''
  let queued = false
  const cache = new Map<number, ElementTarget[]>()
  let querying = false
  // Wheel-up steps the hover selection out to enclosing parents; it resets once the hovered element changes.
  let expand = { key: '', level: 0 }

  const point = (event: PointerEvent | MouseEvent): Point => ({
    x: bounds.x + Math.round(event.clientX * css), y: bounds.y + Math.round(event.clientY * css),
  })
  const cssRect = (rect: Rect): Rect => ({
    x: (rect.x - bounds.x) / css, y: (rect.y - bounds.y) / css,
    w: rect.w / css, h: rect.h / css,
  })

  function hoverChain(p: Point): Rect[] {
    const target = windows.find(item => contains(item.rect, p))
    if (!target) return [bounds]
    const items = cache.get(target.id)?.filter(item => contains(item.rect, p)) ?? []
    // Priority 3 marks containers, which are only reachable by expanding with the wheel.
    const hit = items.filter(item => item.priority < 3).sort(
      (a, b) => a.priority - b.priority || a.rect.w * a.rect.h - b.rect.w * b.rect.h,
    )[0]
    const base = intersection(hit?.rect ?? target.rect, bounds) ?? bounds
    return parentChain(base, [...items.map(item => item.rect), target.rect, bounds], bounds)
  }

  function fallback(p: Point): Rect {
    const chain = hoverChain(p)
    const base = chain[0]
    const key = [base.x, base.y, base.w, base.h].join(',')
    if (expand.key !== key) expand = { key, level: 0 }
    return chain[Math.min(expand.level, chain.length - 1)]
  }

  function query(p: Point) {
    const target = windows.find(item => contains(item.rect, p))
    if (querying || !target || cache.has(target.id)) return
    querying = true
    void invoke<ElementTarget[] | null>('capture_elements', { windowId: target.id })
      .then(items => { if (items) cache.set(target.id, items) })
      .catch(() => { cache.set(target.id, []) })
      .finally(() => { querying = false; schedule() })
  }

  function paint() {
    refreshing = 0
    const rect = background ? undefined : drag?.rect ?? crop ?? (pointer && fallback(pointer))
    const w = bounds.w
    const h = bounds.h
    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = 'rgba(0,0,0,.565)'
    ctx.beginPath()
    ctx.rect(0, 0, w, h)
    if (rect) ctx.rect(rect.x - bounds.x, rect.y - bounds.y, rect.w, rect.h)
    ctx.fill('evenodd')
    if (rect && (!crop || adjustment || drag?.rect)) {
      const width = 2 / pixelX
      ctx.strokeStyle = '#55d2ff'
      ctx.lineWidth = width
      ctx.strokeRect(rect.x - bounds.x + width / 2, rect.y - bounds.y + width / 2, rect.w - width, rect.h - width)
    }
    if (crop) layout(crop)
  }

  function schedule() {
    if (!refreshing) refreshing = requestAnimationFrame(paint)
  }

  function layout(rect: Rect) {
    const box = cssRect(rect)
    position(editor, box)
    position(grips, box)
    grips.hidden = !!ink.state().marked || ink.state().editing || busy || !!drag?.rect
    editor.style.visibility = adjustment || drag?.rect ? 'hidden' : 'visible'
    tools.style.visibility = adjustment || drag?.rect ? 'hidden' : 'visible'
    const size = toolbarSize('stage')
    const scale = Math.min(1, (innerWidth - 8) / size.width)
    const width = size.width * scale
    const height = size.height * scale
    const x = clamp(box.x + (box.w - width) / 2, 4, innerWidth - width - 4)
    const availableBelow = box.y + box.h + height + 8 <= innerHeight
    const y = availableBelow ? box.y + box.h + 8 : clamp(box.y - height - 8, 4, innerHeight - height - 4)
    position(tools, { x, y, w: size.width, h: size.height })
    tools.style.transform = 'scale(' + scale + ')'
    if (releasePoint) {
      const point = releasePoint
      releasePoint = undefined
      const inside = point.x >= x && point.x < x + width && point.y >= y && point.y < y + height
      trace(`layout tools=${[x,y,width,height].map(Math.round)} releaseInside=${inside}`)
      if (inside) requestAnimationFrame(() => trace(`releaseHit=${targetName(document.elementFromPoint(point.x, point.y))}`))
    }
  }

  function updateCrop(rect: Rect) {
    crop = rect
    const x = Math.round((rect.x - bounds.x) * pixelX)
    const y = Math.round((rect.y - bounds.y) * pixelY)
    const right = Math.round((rect.x + rect.w - bounds.x) * pixelX)
    const bottom = Math.round((rect.y + rect.h - bounds.y) * pixelY)
    cleanBase = base.getContext('2d')!.getImageData(x, y, right - x, bottom - y)
    ink.mount(editor, cleanBase, { scale: pixelX * css, settings })
    schedule()
  }

  async function exportImage(action: 'copy' | 'save' | 'pin', source: string) {
    if (!crop || !cleanBase || busy || adjustment || drag) return
    trace(`export=${action} source=${source}`)
    busy = true
    updateToolbar()
    try {
      ink.settle()
      const { rgba, w, h, shapes } = ink.export()
      await uploadImage('capture_export', { action, rect: crop, w, h, shapes: action === 'pin' ? shapes : [] },
        action === 'pin' ? cleanBase.data : rgba)
    } catch (error) {
      showError(error)
    } finally {
      busy = false
      updateToolbar()
    }
  }

  function updateToolbar() {
    toolbar?.update({ ...ink.state(), busy })
    schedule()
  }

  function command(id: ToolbarCommandId) {
    trace(`command=${id} busy=${busy}`)
    if (busy) return
    if (id === 'ocr' && cleanBase) {
      ink.settle()
      busy = true
      updateToolbar()
      void showOcr(cleanBase, tools.getBoundingClientRect()).catch(showError).finally(() => {
        busy = false
        updateToolbar()
      })
    } else if (id === 'close') {
      ink.command('close')
    } else if (id === 'copy' || id === 'save' || id === 'pin') {
      void exportImage(id, 'toolbar')
    } else {
      ink.command(id)
    }
  }

  async function stage(rect: Rect) {
    if (selecting || background || crop) return
    selecting = true
    try {
      if (mode === 'record') {
        await invoke('capture_done', { rect })
        return
      }
      if (!frame_url) {
        try {
          await freeze(await invoke<string>('capture_live_frame', { rect }))
        } catch (error) {
          showError(error)
          window.setTimeout(() => void cancel('live-frame-error'), 1800)
          return
        }
      }
      toolbar = new Toolbar(tools, { mode: 'stage', onCommand: command })
      tools.hidden = false
      editor.hidden = false
      document.body.classList.add('editing')
      updateCrop(rect)
      ink.on('state', updateToolbar)
      ink.on('change', updateToolbar)
      ink.on('copy', () => void exportImage('copy', 'ink-shortcut'))
      ink.on('save', () => void exportImage('save', 'ink-shortcut'))
      ink.on('pin', () => void exportImage('pin', 'ink-shortcut'))
      ink.on('close', () => void cancel('ink-close'))
      updateToolbar()
      const pinRequested = await invoke<boolean>('capture_stage', { rect })
      trace(`stage returned pin=${pinRequested} queued=${queued}`)
      if (pinRequested || queued) void exportImage('pin', 'pending-pin')
    } catch (error) {
      showError(error)
    } finally {
      selecting = false
    }
  }

  function hitEdge(rect: Rect, p: Point): Edge | undefined {
    const margin = 5 * css
    if (p.x < rect.x - margin || p.x > rect.x + rect.w + margin
      || p.y < rect.y - margin || p.y > rect.y + rect.h + margin) return
    const horizontal = Math.abs(p.x - rect.x) <= margin ? 'w' : Math.abs(p.x - rect.x - rect.w) <= margin ? 'e' : ''
    const vertical = Math.abs(p.y - rect.y) <= margin ? 'n' : Math.abs(p.y - rect.y - rect.h) <= margin ? 's' : ''
    return (vertical + horizontal || 'move') as Edge
  }

  function sendInk(type: 'down' | 'move' | 'up' | 'leave' | 'right' | 'cancel', p: Point, shiftKey: boolean) {
    if (crop) ink.pointer({ type, x: (p.x - crop.x) * pixelX, y: (p.y - crop.y) * pixelY, shiftKey })
  }

  const inTools = (event: Event) => event.composedPath().includes(tools)
  const textInput = (event: Event) => event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement

  document.addEventListener('pointerdown', event => {
    if (inTools(event) || textInput(event) || busy || selecting) return
    const p = point(event)
    if (event.button === 2) {
      if (crop && ink.state().tool) sendInk('right', p, event.shiftKey)
      else void cancel('right')
      return
    }
    if (event.button !== 0) return
    if (background) {
      void invoke('capture_focus').catch(showError)
      return
    }
    if (crop) {
      const state = ink.state()
      const edge = !state.marked && !state.editing ? hitEdge(crop, p) : undefined
      if (edge && (!state.tool || edge !== 'move')) {
        adjustment = { start: p, rect: crop, edge, pointerId: event.pointerId }
      } else if (state.tool) {
        if (!contains(crop, p)) return
        event.preventDefault()
        drawing = event.pointerId
        sendInk('down', p, event.shiftKey)
      } else if (!state.marked && !state.editing) {
        drag = { start: p, pointerId: event.pointerId }
      } else {
        return
      }
    } else {
      drag = { start: p, pointerId: event.pointerId }
    }
    document.body.setPointerCapture(event.pointerId)
    schedule()
  })

  document.addEventListener('pointermove', event => {
    if (background || busy) return
    const p = point(event)
    pointer = p
    if (adjustment) {
      const { rect, start, edge } = adjustment
      crop = resize(rect, bounds, edge, p.x - start.x, p.y - start.y)
    } else if (drag) {
      if (drag.rect || Math.max(Math.abs(drag.start.x - p.x), Math.abs(drag.start.y - p.y)) >= 6) {
        drag.rect = dragRectangle(drag.start, p, bounds)
      }
    } else if (!crop) {
      query(p)
    }
    if (crop && !adjustment) {
      const state = ink.state()
      const edge = !state.marked && !state.editing ? hitEdge(crop, p) : undefined
      document.body.style.cursor = edge && (!state.tool || edge !== 'move')
        ? (edge === 'move' ? 'move' : edge + '-resize')
        : !state.marked && !state.tool && !contains(crop, p) ? 'crosshair' : 'default'
      if (state.tool && (drawing !== undefined || !inTools(event))) sendInk('move', p, event.shiftKey)
    }
    schedule()
  })

  document.addEventListener('pointerup', event => {
    const p = point(event)
    if (adjustment?.pointerId === event.pointerId) {
      const { rect, start, edge } = adjustment
      adjustment = undefined
      updateCrop(resize(rect, bounds, edge, p.x - start.x, p.y - start.y))
    } else if (drag?.pointerId === event.pointerId) {
      const { start } = drag
      const moved = !!drag.rect || Math.max(Math.abs(start.x - p.x), Math.abs(start.y - p.y)) >= 6
      drag = undefined
      const rect = moved ? dragRectangle(start, p, bounds) : crop ? undefined : fallback(p)
      trace(`selection moved=${moved} valid=${!!rect && rect.w >= 16 && rect.h >= 16}`)
      if (rect && rect.w >= 16 && rect.h >= 16) {
        if (crop) updateCrop(rect)
        else void stage(rect)
      }
    } else if (drawing === event.pointerId) {
      drawing = undefined
      sendInk('up', p, event.shiftKey)
    }
    schedule()
  })

  document.addEventListener('lostpointercapture', event => {
    if (drawing === event.pointerId) {
      drawing = undefined
      sendInk('cancel', point(event), false)
    }
    if (drag?.pointerId === event.pointerId) drag = undefined
    if (adjustment?.pointerId === event.pointerId) {
      crop = adjustment.rect
      adjustment = undefined
    }
    schedule()
  })

  document.addEventListener('pointerleave', event => {
    if (crop) sendInk('leave', point(event), false)
  })
  document.addEventListener('dblclick', event => {
    if (crop && !ink.state().tool && !inTools(event) && contains(crop, point(event))) void exportImage('copy', 'double-click')
  })
  document.addEventListener('contextmenu', event => event.preventDefault())
  document.addEventListener('wheel', event => {
    if (!crop && !busy && !background && !drag && event.deltaY) {
      event.preventDefault()
      const p = point(event)
      pointer = p
      const top = hoverChain(p).length - 1
      fallback(p)
      expand.level = clamp(Math.min(expand.level, top) + (event.deltaY < 0 ? 1 : -1), 0, top)
      schedule()
      return
    }
    if (crop && !busy && !inTools(event) && ink.wheel(event.deltaY)) event.preventDefault()
  }, { passive: false })
  document.addEventListener('keydown', event => {
    if (busy || event.defaultPrevented || event.target instanceof HTMLInputElement) return
    if (diagnostic && crop && !textInput(event)) {
      if (event.key === 'Escape') trace('keydown escape')
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c') {
        trace(`keydown copy meta=${event.metaKey} ctrl=${event.ctrlKey} repeat=${event.repeat} trusted=${event.isTrusted}`)
      }
    }
    if (crop && ink.key(event)) return
    if (event.key === 'Escape') { event.preventDefault(); void cancel('escape') }
    if (!crop || textInput(event) || !(event.ctrlKey || event.metaKey)) return
    const action = ({ c: 'copy', s: 'save', t: 'pin' } as const)[event.key.toLowerCase() as 'c' | 's' | 't']
    if (action) { event.preventDefault(); void exportImage(action, 'shortcut') }
  })

  await win.listen('capture:pin', () => {
    if (!crop) queued = true
    else void exportImage('pin', 'pin-event')
  })
  await win.listen('capture:background', () => {
    background = true
    drag = undefined
    document.body.style.cursor = 'default'
    schedule()
  })
  const layoutSignature = () => [innerWidth, innerHeight, window.devicePixelRatio].join(':')
  window.addEventListener('resize', () => {
    if (loaded && initialLayout !== layoutSignature()) void cancel('resize')
  })
  window.setInterval(() => {
    if (!crop && !background && pointer) query(pointer)
  }, 32)
  paint()
  // A hidden WKWebView may defer animation frames until the native window is shown.
  await invoke('capture_ready')
  initialLayout = layoutSignature()
  loaded = true
}

// Selection windows are pooled: a loaded page waits idle until the backend starts a
// session for it, and is reloaded after each session to reset its state.
async function boot() {
  let running = false
  const start = () => {
    if (running) return
    running = true
    void run().catch(error => { showError(error); window.setTimeout(() => void cancel('startup-error'), 1000) })
  }
  await win.listen('capture:start', start)
  if (await invoke<boolean>('capture_attach')) start()
}

void initLang()
void boot()
