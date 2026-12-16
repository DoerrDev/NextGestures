import { defaults, numberLabel, type ScreenshotSettings } from './numbering'
import { previewSolid } from './preview'
import { drawShape, ellipse, rectangle } from './raster'
import type { Pixels, Rect } from './raster'
import { TextLayout } from './text'
import { t } from '../i18n'
import { clamp, SWATCHES } from './types'
import type { InkMode, InkState, NormalizedPointer, Point, Shape, TextShape, Tool, ToolButton, ToolbarCommandId } from './types'

export type { InkState, NormalizedPointer, Shape, Tool, ToolButton, ToolbarCommandId } from './types'

const sizes: Record<ToolButton, readonly [initial: number, min: number, max: number]> = {
  number: [30, 16, 96],
  rect: [3, 1, 40],
  line: [3, 1, 40],
  pen: [3, 1, 40],
  marker: [16, 4, 80],
  mosaic: [24, 6, 120],
  text: [20, 10, 120],
  eraser: [20, 4, 120],
}

const shortcuts: Record<string, ToolbarCommandId> = {
  '1': 'rect', '2': 'line', '3': 'pen', '4': 'marker', '5': 'mosaic', '6': 'text', '7': 'number',
  c: 'copy', s: 'save', t: 'pin', z: 'undo',
}

type Action = 'copy' | 'save' | 'pin' | 'close' | 'done' | 'less' | 'more'
type EditorEvent = Action | 'change' | 'state'
type Undo = { index: number; remove: boolean; restore?: Shape }
type TextEdit = {
  shape: TextShape
  original?: { shape: TextShape; index: number }
  drag?: { from: Point; left: number; top: number }
}

function buttonFor(tool: Tool): ToolButton {
  if (tool === 'ellipse') return 'rect'
  if (tool === 'arrow') return 'line'
  return tool
}

function isTool(command: ToolbarCommandId): command is ToolButton {
  return Object.hasOwn(sizes, command)
}

function isBrush(tool: Tool | null) {
  return tool === 'pen' || tool === 'marker' || tool === 'mosaic' || tool === 'eraser'
}

function blockSize(width: number) {
  return clamp(Math.round(width * 0.42), 4, 48)
}

function nearestEnd(from: Point, to: Point, tool: Tool, shift: boolean): Point {
  if (!shift || isBrush(tool)) return to
  const dx = to[0] - from[0]
  const dy = to[1] - from[1]
  if (tool === 'rect' || tool === 'ellipse') {
    const side = Math.max(Math.abs(dx), Math.abs(dy))
    return [from[0] + (dx < 0 ? -side : side), from[1] + (dy < 0 ? -side : side)]
  }
  const step = Math.PI / 4
  const direction = Math.round(Math.atan2(dy, dx) / step) * step
  const length = Math.hypot(dx, dy)
  return [from[0] + length * Math.cos(direction), from[1] + length * Math.sin(direction)]
}

function hit([x, y]: Point, box: Rect, pad: number) {
  return x >= box.left - pad && y >= box.top - pad
    && x <= box.left + box.width + pad && y <= box.top + box.height + pad
}

function layer() {
  const node = document.createElement('canvas')
  node.setAttribute('aria-hidden', 'true')
  Object.assign(node.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' })
  return node
}

export class InkEditor {
  private host?: HTMLElement
  private wrapper?: HTMLDivElement
  private base: Pixels = { width: 0, height: 0, data: new Uint8ClampedArray(0) }
  private committed: ImageData | undefined
  private surface?: CanvasRenderingContext2D
  private preview?: CanvasRenderingContext2D
  private previousPreview?: Rect
  private textLayout?: TextLayout
  private textarea?: HTMLTextAreaElement
  private caretTimer?: number
  private caretVisible = false
  private frame = 0
  private scale = 1
  private shapes: Shape[] = []
  private history: Undo[] = []
  private draft?: Point[]
  private edit?: TextEdit
  private composing = false
  private hover?: Point
  private tool: Tool | null = null
  private numbering = defaults
  private numberColor = defaults.color
  private color: string = SWATCHES[0]
  private last?: { index: number; tool: Tool }
  private wheelRemainder = 0
  private readonly listeners = new Map<EditorEvent, Set<() => void>>()
  private readonly toolSizes: Partial<Record<ToolButton, number>> = {}

  mount(host: HTMLElement, base: ImageData | ImageBitmap, options: { scale: number; shapes?: Shape[]; settings?: ScreenshotSettings }) {
    this.unmount()
    this.numbering = options.settings ?? defaults
    this.numberColor = this.numbering.color
    this.toolSizes.number = clamp(this.numbering.size, 16, 96)
    this.host = host
    this.scale = Math.max(options.scale, 1)
    this.shapes = options.shapes ? structuredClone(options.shapes) : []
    this.history = this.shapes.map((_, index) => ({ index, remove: true }))
    const wrapper = document.createElement('div')
    Object.assign(wrapper.style, { position: 'absolute', inset: '0', overflow: 'hidden', pointerEvents: 'none' })
    const main = layer()
    const preview = layer()
    main.width = preview.width = base.width
    main.height = preview.height = base.height
    this.surface = main.getContext('2d')!
    this.preview = preview.getContext('2d')!
    this.textLayout = new TextLayout()
    if (base instanceof ImageData) {
      this.base = base
    } else {
      this.surface.drawImage(base, 0, 0)
      this.base = this.surface.getImageData(0, 0, base.width, base.height)
    }
    this.committed = new ImageData(base.width, base.height)
    wrapper.append(main, preview)
    host.append(wrapper)
    this.wrapper = wrapper
    this.rebuild()
    this.updateCursor()
  }

  on(event: EditorEvent, callback: () => void) {
    let listeners = this.listeners.get(event)
    if (!listeners) {
      listeners = new Set()
      this.listeners.set(event, listeners)
    }
    listeners.add(callback)
    return () => { listeners.delete(callback) }
  }

  state(): InkState {
    return {
      tool: this.tool ? buttonFor(this.tool) : null,
      alt: this.tool === 'ellipse' || this.tool === 'line',
      color: this.tool === 'number' ? this.numberColor : this.color,
      marked: Boolean(this.shapes.length || this.draft || this.edit),
      editing: Boolean(this.edit),
    }
  }

  shapesSnapshot() {
    return structuredClone(this.shapes)
  }

  export(size = { w: this.base.width, h: this.base.height }) {
    this.settle()
    const { w, h } = size
    let rgba: ImageData['data']
    if (this.surface && (w !== this.base.width || h !== this.base.height)) {
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const context = canvas.getContext('2d')
      if (!context) throw new Error('无法缩放图片')
      context.imageSmoothingQuality = 'high'
      context.drawImage(this.surface.canvas, 0, 0, w, h)
      rgba = context.getImageData(0, 0, w, h).data
    } else {
      rgba = new Uint8ClampedArray(this.committed?.data ?? [])
    }
    return {
      rgba,
      w,
      h,
      shapes: structuredClone(this.shapes),
    }
  }

  settle() {
    this.finishText()
    this.finishDraft()
  }

  clearTool() {
    this.settle()
    this.tool = null
    this.last = undefined
    this.wheelRemainder = 0
    this.changed()
  }

  dispose() {
    this.unmount()
    this.listeners.clear()
  }

  command(id: ToolbarCommandId) {
    if (isTool(id)) {
      this.settle()
      if (id === 'rect') this.tool = this.tool === 'rect' ? 'ellipse' : 'rect'
      else if (id === 'line') this.tool = this.tool === 'arrow' ? 'line' : 'arrow'
      else this.tool = this.tool === id ? null : id
      this.last = undefined
      this.wheelRemainder = 0
      this.changed()
      return
    }
    if (id.startsWith('color:')) {
      const color = id.slice(6).toLowerCase()
      if (!/^#[0-9a-f]{6}$/.test(color)) return
      if (this.tool === 'number') this.numberColor = color
      else this.color = color
      if (this.edit) this.edit.shape.color = color
      this.changed()
      return
    }
    switch (id) {
      case 'undo':
        this.undo()
        break
      case 'close':
        if (!this.escapeEdit()) this.emit(id)
        break
      case 'copy':
      case 'save':
      case 'pin':
      case 'done':
        this.settle()
        this.emit(id)
        break
      case 'less':
      case 'more':
        this.emit(id)
        break
    }
  }

  key(event: KeyboardEvent): boolean {
    const key = event.key.toLowerCase()
    const primary = event.ctrlKey || event.metaKey
    if (this.edit && (this.composing || event.isComposing || event.keyCode === 229)) {
      // IME owns keystrokes while its candidate window is open.
      return true
    }
    let id: ToolbarCommandId | undefined
    if (this.edit) {
      if (key === 'enter' && !event.shiftKey) {
        event.preventDefault()
        this.finishText()
        return true
      }
      if (key !== 'escape' && (!primary || key === 'v' || ['control', 'meta', 'alt', 'shift'].includes(key))) return true
      if (primary && key !== 'z' && key !== 'escape') this.finishText()
    }
    if (!event.altKey) {
      if (primary) id = shortcuts[key]
      else if (key === 'e') id = 'eraser'
      else if (key === 'escape') {
        if (!this.escapeEdit()) return false
        event.preventDefault()
        return true
      }
    }
    if (!id) return false
    event.preventDefault()
    if (!event.repeat) this.command(id)
    return true
  }

  wheel(delta: number): boolean {
    const tool = this.tool
    if (!tool) return false
    const button = buttonFor(tool)
    const [initial, min, max] = sizes[button]
    let size = this.toolSizes[button] ?? initial
    this.wheelRemainder -= delta
    const steps = Math.trunc(this.wheelRemainder / 120)
    this.wheelRemainder %= 120
    for (let index = 0; index < Math.abs(steps); index++) {
      const next = clamp(size + Math.sign(steps) * Math.max(Math.round(size * 0.1), 1), min, max)
      if (next === size) break
      size = next
    }
    if (size === (this.toolSizes[button] ?? initial)) return true
    this.toolSizes[button] = size
    if (this.edit) this.edit.shape.size = this.brushSize(tool)
    if (this.last?.tool === tool) {
      const { index } = this.last
      const shape = this.shapes[index]
      const width = this.brushSize(tool)
      if (shape?.kind === 'number') this.shapes[index] = { ...shape, size: width }
      if (shape?.kind === 'arrow') this.shapes[index] = { ...shape, width }
      if (shape?.kind === 'path') {
        this.shapes[index] = { ...shape, width, block: shape.ink === 'mosaic' ? blockSize(width) : undefined }
      }
      this.rebuild()
      this.emit('change')
    }
    this.changed()
    return true
  }

  pointer(event: NormalizedPointer) {
    const point: Point = [event.x, event.y]
    switch (event.type) {
      case 'leave':
        this.hover = undefined
        this.schedulePreview()
        break
      case 'cancel':
        if (this.edit) this.edit.drag = undefined
        this.draft = undefined
        this.hover = undefined
        this.changed()
        break
      case 'right':
        if (this.draft) this.finishDraft()
        else if (this.edit) this.finishText()
        else if (this.tool) this.clearTool()
        else this.emit('close')
        break
      case 'down':
        this.hover = point
        if (this.tool === 'number') {
          const n = this.numbering.start + this.shapes.filter(s => s.kind === 'number').length
          this.commit({ kind: 'number', x: point[0], y: point[1], size: this.brushSize('number'),
            color: this.numberColor, shape: this.numbering.shape, label: numberLabel(n, this.numbering.format) })
          this.last = { index: this.shapes.length - 1, tool: 'number' }
          this.emit('change')
          this.changed()
        } else if (this.tool === 'text') this.textDown(point)
        else if (this.tool) {
          this.draft = isBrush(this.tool) ? [point] : [point, point]
          this.changed()
        }
        break
      case 'move':
        this.move(point, Boolean(event.shiftKey))
        break
      case 'up':
        this.move(point, Boolean(event.shiftKey))
        if (this.edit) this.edit.drag = undefined
        this.finishDraft()
        break
    }
  }

  private unmount() {
    this.removeInput()
    cancelAnimationFrame(this.frame)
    this.frame = 0
    this.wrapper?.remove()
    if (this.host) this.host.style.cursor = ''
    this.host = undefined
    this.wrapper = undefined
    this.surface = undefined
    this.preview = undefined
    this.previousPreview = undefined
    this.textLayout = undefined
    this.committed = undefined
    this.base = { width: 0, height: 0, data: new Uint8ClampedArray(0) }
    this.shapes = []
    this.history = []
    this.draft = undefined
    this.edit = undefined
    this.hover = undefined
    this.last = undefined
  }

  private emit(event: EditorEvent) {
    this.listeners.get(event)?.forEach(callback => callback())
  }

  private changed() {
    this.updateCursor()
    this.schedulePreview()
    this.emit('state')
  }

  private brushSize(tool: Tool) {
    const button = buttonFor(tool)
    return (this.toolSizes[button] ?? sizes[button][0]) * this.scale
  }

  private rebuild() {
    if (!this.surface || !this.committed) return
    this.committed.data.set(this.base.data)
    for (const shape of this.shapes) drawShape(shape, this.committed, this.base, this.textLayout?.rasterize)
    this.surface.putImageData(this.committed, 0, 0)
  }

  private commit(shape: Shape) {
    if (!this.surface || !this.committed) return
    this.history.push({ index: this.shapes.length, remove: true })
    this.shapes.push(shape)
    const dirty = drawShape(shape, this.committed, this.base, this.textLayout?.rasterize)
    if (dirty) {
      this.surface.putImageData(this.committed, 0, 0, dirty.left, dirty.top, dirty.width, dirty.height)
    }
  }

  private undo() {
    if (this.edit) {
      const original = this.edit.original
      this.removeInput()
      this.edit = undefined
      if (original) {
        this.shapes.splice(original.index, 0, original.shape)
        this.rebuild()
      }
    } else if (this.draft) {
      this.draft = undefined
    } else {
      const undo = this.history.pop()
      if (!undo) return
      this.shapes.splice(undo.index, Number(undo.remove), ...(undo.restore ? [undo.restore] : []))
      this.rebuild()
    }
    this.last = undefined
    this.changed()
    this.emit('change')
  }

  private escapeEdit() {
    if (this.edit) {
      this.finishText()
      return true
    }
    if (!this.draft) return false
    this.draft = undefined
    this.changed()
    return true
  }

  private draftShape(validOnly = false): Shape | undefined {
    const tool = this.tool
    const points = this.draft
    if (!tool || !points) return
    const from = points[0]
    const to = points[points.length - 1]
    const width = this.brushSize(tool)
    const color = this.color
    if (tool === 'rect' || tool === 'ellipse') {
      if (validOnly && (Math.abs(to[0] - from[0]) < 2 || Math.abs(to[1] - from[1]) < 2)) return
      const corners = tool === 'rect' ? rectangle(from, to) : ellipse(from, to)
      return { kind: 'path', points: corners, width, color, closed: true, ink: 'solid' }
    }
    if (tool === 'arrow' || tool === 'line') {
      if (validOnly && Math.hypot(to[0] - from[0], to[1] - from[1]) < 3) return
      if (tool === 'arrow' && (from[0] !== to[0] || from[1] !== to[1])) {
        return { kind: 'arrow', from, to, width, color }
      }
    }
    const ink: InkMode = tool === 'marker' ? 'marker' : tool === 'mosaic' ? 'mosaic' : tool === 'eraser' ? 'erase' : 'solid'
    return { kind: 'path', points, width, color, closed: false, ink, block: ink === 'mosaic' ? blockSize(width) : undefined }
  }

  private finishDraft() {
    if (!this.draft || !this.tool) return
    const shape = this.draftShape(true)
    this.draft = undefined
    if (shape) {
      this.commit(shape)
      this.last = { index: this.shapes.length - 1, tool: this.tool }
      this.emit('change')
    }
    this.changed()
  }

  private move(point: Point, shift: boolean) {
    this.hover = point
    const drag = this.edit?.drag
    if (drag && this.edit) {
      this.edit.shape.left = drag.left + Math.round(point[0] - drag.from[0])
      this.edit.shape.top = drag.top + Math.round(point[1] - drag.from[1])
    } else if (this.draft && this.tool) {
      if (isBrush(this.tool)) {
        const last = this.draft[this.draft.length - 1]
        if (Math.max(Math.abs(point[0] - last[0]), Math.abs(point[1] - last[1])) >= 1) this.draft.push(point)
      } else {
        this.draft[1] = nearestEnd(this.draft[0], point, this.tool, shift)
      }
    }
    this.updateCursor()
    if (this.tool) this.schedulePreview()
  }

  private textAt(point: Point) {
    if (!this.textLayout) return -1
    const layout = this.textLayout
    for (let index = this.shapes.length - 1; index >= 0; index--) {
      const shape = this.shapes[index]
      if (shape.kind === 'text' && hit(point, layout.bounds(shape), 3)) return index
    }
    return -1
  }

  private textDown(point: Point) {
    if (!this.textLayout || !this.wrapper) return
    if (this.edit) {
      const shape = this.edit.shape
      if (hit(point, this.textLayout.bounds(shape, true), 4)) {
        this.edit.drag = { from: point, left: shape.left, top: shape.top }
      } else {
        this.finishText()
      }
      return
    }
    const index = this.textAt(point)
    const shape = this.shapes[index]
    if (shape?.kind === 'text') {
      this.edit = {
        shape: { ...shape },
        original: { shape, index },
        drag: { from: point, left: shape.left, top: shape.top },
      }
      this.shapes.splice(index, 1)
      this.color = shape.color
      this.toolSizes.text = shape.size / this.scale
      this.rebuild()
    } else {
      const size = this.brushSize('text')
      this.edit = {
        shape: {
          kind: 'text', left: Math.round(point[0]), top: Math.round(point[1] - size * 1.33 / 2),
          color: this.color, text: '', size,
        },
      }
    }
    this.last = undefined
    this.startInput(this.edit.shape)
    this.changed()
  }

  private startInput(shape: TextShape) {
    const input = document.createElement('textarea')
    input.setAttribute('aria-label', t('inkTextAria'))
    input.setAttribute('wrap', 'off')
    input.setAttribute('autocomplete', 'off')
    input.spellcheck = false
    input.value = shape.text
    Object.assign(input.style, {
      position: 'absolute', width: '1px', height: '1px', opacity: '0',
      fontSize: '16px', padding: '0', border: '0', resize: 'none', pointerEvents: 'none',
    })
    this.textarea = input
    this.wrapper?.append(input)
    this.positionInput()
    input.addEventListener('input', () => {
      if (!this.edit) return
      this.edit.shape.text = input.value
      this.resetCaret()
    })
    input.addEventListener('keyup', () => this.resetCaret())
    input.addEventListener('select', () => this.resetCaret())
    input.addEventListener('compositionstart', () => { this.composing = true })
    input.addEventListener('compositionend', () => {
      this.composing = false
      if (this.edit) this.edit.shape.text = input.value
      this.resetCaret()
    })
    input.addEventListener('paste', event => {
      if (this.composing) return
      event.preventDefault()
      const text = (event.clipboardData?.getData('text/plain') ?? '')
        .replace(/\r\n?/g, '\n')
        .replace(/\t/g, ' ')
        .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
      input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end')
      if (this.edit) this.edit.shape.text = input.value
      this.resetCaret()
    })
    input.focus({ preventScroll: true })
    input.setSelectionRange(input.value.length, input.value.length)
    this.resetCaret()
  }

  private positionInput() {
    if (!this.textarea || !this.edit || !this.textLayout) return
    const shape = this.edit.shape
    const caret = this.textLayout.caret(shape, this.textarea.selectionEnd)
    this.textarea.style.left = `${clamp(caret.x / this.base.width, 0, 1) * 100}%`
    this.textarea.style.top = `${clamp(caret.y / this.base.height, 0, 1) * 100}%`
  }

  private resetCaret() {
    window.clearInterval(this.caretTimer)
    this.caretVisible = true
    this.caretTimer = window.setInterval(() => {
      this.caretVisible = !this.caretVisible
      this.schedulePreview()
    }, 500)
    this.schedulePreview()
  }

  private removeInput() {
    window.clearInterval(this.caretTimer)
    this.caretTimer = undefined
    this.composing = false
    this.textarea?.remove()
    this.textarea = undefined
  }

  private finishText() {
    if (!this.edit) return
    const { shape, original } = this.edit
    shape.text = (this.textarea?.value ?? shape.text).trimEnd()
    this.removeInput()
    this.edit = undefined
    const previous = original?.shape
    const unchanged = previous && shape.text === previous.text && shape.left === previous.left
      && shape.top === previous.top && shape.color === previous.color && shape.size === previous.size
    if (unchanged && original) {
      this.shapes.splice(original.index, 0, original.shape)
      this.rebuild()
    } else if (original) {
      if (shape.text) this.shapes.splice(original.index, 0, shape)
      this.history.push({ index: original.index, remove: Boolean(shape.text), restore: original.shape })
      this.rebuild()
    } else if (shape.text) {
      this.commit(shape)
    }
    this.changed()
    if (!unchanged && (original || shape.text)) this.emit('change')
  }

  private updateCursor() {
    if (!this.host) return
    let cursor = ''
    if (this.tool === 'text') {
      const overEdit = this.hover && this.edit && this.textLayout
        && hit(this.hover, this.textLayout.bounds(this.edit.shape, true), 4)
      cursor = overEdit || (this.hover && this.textAt(this.hover) >= 0) ? 'move' : 'text'
    } else if (this.tool) {
      cursor = 'crosshair'
    }
    this.host.style.cursor = cursor
  }

  private schedulePreview() {
    if (this.frame || !this.preview) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.drawPreview()
    })
  }

  private drawPreview() {
    const ctx = this.preview
    if (!ctx || !this.committed) return
    const previous = this.previousPreview
    if (previous) ctx.clearRect(previous.left, previous.top, previous.width, previous.height)
    this.previousPreview = undefined
    const shape = this.edit?.shape ?? this.draftShape()
    if (shape) {
      const solid = previewSolid(ctx, shape)
      if (solid) {
        this.trackPreview(solid)
      } else {
        const patch = drawShape(shape, this.committed, this.base, this.textLayout?.rasterize, true)
        if (patch?.data) {
          ctx.putImageData(new ImageData(patch.data, patch.width, patch.height), patch.left, patch.top)
          this.trackPreview(patch)
        }
      }
    }
    if (this.edit) {
      this.positionInput()
      this.textOverlay(ctx, this.edit.shape)
    } else if (this.hover && this.tool && isBrush(this.tool)) {
      this.brushOverlay(ctx, this.hover, this.brushSize(this.tool) / 2)
    }
  }

  private trackPreview(rect: Rect) {
    const previous = this.previousPreview
    if (!previous) {
      this.previousPreview = rect
      return
    }
    const left = Math.min(rect.left, previous.left)
    const top = Math.min(rect.top, previous.top)
    const right = Math.max(rect.left + rect.width, previous.left + previous.width)
    const bottom = Math.max(rect.top + rect.height, previous.top + previous.height)
    this.previousPreview = { left, top, width: right - left, height: bottom - top }
  }

  private brushOverlay(ctx: CanvasRenderingContext2D, at: Point, radius: number) {
    ctx.beginPath()
    ctx.arc(at[0], at[1], radius, 0, Math.PI * 2)
    ctx.strokeStyle = '#222'
    ctx.lineWidth = 3
    ctx.stroke()
    ctx.strokeStyle = 'white'
    ctx.lineWidth = 1
    ctx.stroke()
    this.trackPreview({ left: at[0] - radius - 2, top: at[1] - radius - 2, width: radius * 2 + 4, height: radius * 2 + 4 })
  }

  private textOverlay(ctx: CanvasRenderingContext2D, shape: TextShape) {
    const layout = this.textLayout!
    const { left, top, width, height } = layout.bounds(shape, true)
    ctx.lineWidth = 1
    ctx.strokeStyle = '#fff'
    ctx.strokeRect(left - 3.5, top - 3.5, width + 8, height + 8)
    ctx.strokeStyle = '#0078d7'
    ctx.setLineDash([4, 4])
    ctx.strokeRect(left - 3.5, top - 3.5, width + 8, height + 8)
    ctx.setLineDash([])
    this.trackPreview({ left: left - 5, top: top - 5, width: width + 10, height: height + 10 })
    if (!this.caretVisible || !this.textarea) return
    const caret = layout.caret(shape, this.textarea.selectionEnd)
    const caretWidth = Math.max(1, Math.round(shape.size / 16))
    const caretHeight = layout.lineHeight(shape.size)
    ctx.fillStyle = 'white'
    ctx.fillRect(caret.x - 1, caret.y, caretWidth + 2, caretHeight)
    ctx.fillStyle = shape.color
    ctx.fillRect(caret.x, caret.y, caretWidth, caretHeight)
    this.trackPreview({ left: caret.x - 1, top: caret.y, width: caretWidth + 2, height: caretHeight })
  }
}
