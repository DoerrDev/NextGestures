import { intersection } from './raster'
import type { Rect } from './raster'
import type { TextShape } from './types'

export class TextLayout {
  private readonly canvas = document.createElement('canvas')
  private readonly context = this.canvas.getContext('2d', { willReadFrequently: true })!

  font(size: number) {
    return `500 ${size}px system-ui, "PingFang SC", "Microsoft YaHei UI", sans-serif`
  }

  bounds(shape: TextShape, placeholder = false): Rect {
    this.context.font = this.font(shape.size)
    let width = placeholder ? shape.size / 2 : 1
    const lines = shape.text.split('\n')
    for (const line of lines) {
      const metrics = this.context.measureText(line)
      width = Math.max(width, metrics.width, metrics.actualBoundingBoxRight)
    }
    return {
      left: shape.left,
      top: shape.top,
      width: Math.ceil(width + Math.max(shape.size / 8, 2)),
      height: this.lineHeight(shape.size) * lines.length,
    }
  }

  lineHeight(size: number) {
    return Math.ceil(size * 1.33)
  }

  caret(shape: TextShape, position: number): { x: number; y: number } {
    this.context.font = this.font(shape.size)
    const lines = shape.text.slice(0, position).split('\n')
    return {
      x: shape.left + this.context.measureText(lines[lines.length - 1]).width,
      y: shape.top + (lines.length - 1) * this.lineHeight(shape.size),
    }
  }

  rasterize = (shape: TextShape, clip: Rect) => {
    if (!shape.text.trim()) return
    const region = intersection(this.bounds(shape), clip)
    if (!region) return
    this.canvas.width = region.width
    this.canvas.height = region.height
    const context = this.context
    context.font = this.font(shape.size)
    context.textBaseline = 'alphabetic'
    const lineHeight = this.lineHeight(shape.size)
    const offsetX = shape.left - region.left
    const offsetY = shape.top - region.top
    const baseline = Math.round(lineHeight - shape.size * 0.26)
    const lines = shape.text.split('\n')
    const first = Math.max(0, Math.floor(-offsetY / lineHeight))
    const last = Math.min(lines.length, Math.ceil((region.height - offsetY) / lineHeight))
    for (let index = first; index < last; index++) {
      context.fillText(lines[index], offsetX, offsetY + baseline + index * lineHeight)
    }
    const { data } = context.getImageData(0, 0, region.width, region.height)
    const coverage = new Uint8Array(region.width * region.height)
    for (let index = 0; index < coverage.length; index++) coverage[index] = data[index * 4 + 3]
    return { ...region, coverage }
  }
}
