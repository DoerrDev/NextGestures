import { paintBadge, type Badge } from './numbering'
import { clamp } from './types'
import type { InkMode, Point, Shape, TextShape } from './types'

export type Pixels = { data: Uint8ClampedArray; width: number; height: number }
export type Rect = { left: number; top: number; width: number; height: number }
export type Coverage = Rect & { coverage: Uint8Array }
export type TextRasterizer = (shape: TextShape, bounds: Rect) => Coverage | undefined
type RGB = [number, number, number]

type Mask = Coverage & { first: Int32Array; last: Int32Array }

export function rectangle(a: Point, b: Point): Point[] {
  return [a, [b[0], a[1]], b, [a[0], b[1]]]
}

export function ellipse(a: Point, b: Point): Point[] {
  const centerX = (a[0] + b[0]) / 2
  const centerY = (a[1] + b[1]) / 2
  const radiusX = Math.abs(b[0] - a[0]) / 2
  const radiusY = Math.abs(b[1] - a[1]) / 2
  const count = Math.floor(clamp((radiusX + radiusY) * 0.8, 24, 400))
  return Array.from({ length: count }, (_, index) => {
    const angle = index * 2 * Math.PI / count
    return [centerX + radiusX * Math.cos(angle), centerY + radiusY * Math.sin(angle)]
  })
}

export function intersection(a: Rect, b: Rect): Rect | undefined {
  const left = Math.max(a.left, b.left)
  const top = Math.max(a.top, b.top)
  const right = Math.min(a.left + a.width, b.left + b.width)
  const bottom = Math.min(a.top + a.height, b.top + b.height)
  if (left >= right || top >= bottom) return
  return { left, top, width: right - left, height: bottom - top }
}

export function pointBounds(points: readonly Point[], pad: number): Rect {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [x, y] of points) {
    minX = Math.min(x, minX)
    minY = Math.min(y, minY)
    maxX = Math.max(x, maxX)
    maxY = Math.max(y, maxY)
  }
  const left = Math.floor(minX - pad)
  const top = Math.floor(minY - pad)
  return { left, top, width: Math.ceil(maxX + pad) - left, height: Math.ceil(maxY + pad) - top }
}

export function arrowGeometry(from: Point, to: Point, width: number) {
  const dx = to[0] - from[0]
  const dy = to[1] - from[1]
  const length = Math.max(Math.hypot(dx, dy), Number.EPSILON)
  const ux = dx / length
  const uy = dy / length
  const head = Math.min(width * 3 + 7, length)
  const half = head * 0.55
  const backX = to[0] - ux * head
  const backY = to[1] - uy * head
  const shaft: Point = [to[0] - ux * head * 0.6, to[1] - uy * head * 0.6]
  const triangle: [Point, Point, Point] = [
    to, [backX - uy * half, backY + ux * half], [backX + uy * half, backY - ux * half],
  ]
  return { shaft, triangle }
}

function rowSpan(a: Point, b: Point, radius: number, y: number): Point {
  let left = Infinity
  let right = -Infinity
  for (const [cx, cy] of [a, b]) {
    const vertical = y - cy
    if (Math.abs(vertical) > radius) continue
    const half = Math.sqrt(radius * radius - vertical * vertical)
    left = Math.min(left, cx - half)
    right = Math.max(right, cx + half)
  }
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const length = Math.hypot(dx, dy)
  if (length > Number.EPSILON) {
    const nx = -dy / length * radius
    const ny = dx / length * radius
    const quad: Point[] = [
      [a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny],
      [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny],
    ]
    for (let index = 0; index < quad.length; index++) {
      const [x1, y1] = quad[index]
      const [x2, y2] = quad[(index + 1) % quad.length]
      if (y < Math.min(y1, y2) || y > Math.max(y1, y2)) continue
      if (Math.abs(y2 - y1) <= Number.EPSILON) {
        left = Math.min(left, x1, x2)
        right = Math.max(right, x1, x2)
      } else {
        const x = x1 + (y - y1) / (y2 - y1) * (x2 - x1)
        left = Math.min(left, x)
        right = Math.max(right, x)
      }
    }
  }
  return [left, right]
}

function makeMask(rect: Rect): Mask {
  return {
    ...rect,
    coverage: new Uint8Array(rect.width * rect.height),
    first: new Int32Array(rect.height).fill(rect.left + rect.width),
    last: new Int32Array(rect.height).fill(rect.left),
  }
}

function cover(mask: Mask, x: number, y: number, alpha: number) {
  const coverage = Math.round(clamp(alpha, 0, 1) * 255)
  if (!coverage) return
  const row = y - mask.top
  const index = row * mask.width + x - mask.left
  mask.coverage[index] = Math.max(mask.coverage[index], coverage)
  mask.first[row] = Math.min(mask.first[row], x)
  mask.last[row] = Math.max(mask.last[row], x + 1)
}

function coverSegment(mask: Mask, a: Point, b: Point, width: number) {
  const reach = width / 2 + 0.5
  const pad = reach + 0.5
  const top = Math.max(mask.top, Math.floor(Math.min(a[1], b[1]) - pad))
  const bottom = Math.min(mask.top + mask.height, Math.ceil(Math.max(a[1], b[1]) + pad))
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const lengthSquared = dx * dx + dy * dy
  for (let y = top; y < bottom; y++) {
    const cy = y + 0.5
    const [lo, hi] = rowSpan(a, b, reach, cy)
    const left = Math.max(mask.left, Math.floor(lo - 0.5))
    const right = Math.min(mask.left + mask.width, Math.ceil(hi + 0.5) + 1)
    for (let x = left; x < right; x++) {
      const sx = x + 0.5 - a[0]
      const sy = cy - a[1]
      const along = lengthSquared > Number.EPSILON
        ? clamp((sx * dx + sy * dy) / lengthSquared, 0, 1)
        : 0
      const offsetX = sx - along * dx
      const offsetY = sy - along * dy
      cover(mask, x, y, reach - Math.sqrt(offsetX * offsetX + offsetY * offsetY))
    }
  }
}

function coverTriangle(mask: Mask, triangle: [Point, Point, Point]) {
  const bounds = intersection(mask, pointBounds(triangle, 1))
  if (!bounds) return
  const edges = triangle.map(([x, y], index) => {
    const next = triangle[(index + 1) % 3]
    const other = triangle[(index + 2) % 3]
    const nx = next[1] - y
    const ny = x - next[0]
    const sign = (other[0] - x) * nx + (other[1] - y) * ny > 0 ? -1 : 1
    const normal = sign / Math.max(Math.hypot(nx, ny), Number.EPSILON)
    return { x, y, nx: nx * normal, ny: ny * normal }
  })
  for (let y = bounds.top; y < bounds.top + bounds.height; y++) {
    for (let x = bounds.left; x < bounds.left + bounds.width; x++) {
      let distance = -Infinity
      for (const edge of edges) {
        distance = Math.max(distance, (x + 0.5 - edge.x) * edge.nx + (y + 0.5 - edge.y) * edge.ny)
      }
      cover(mask, x, y, 0.5 - distance)
    }
  }
}

function stroke(shape: Exclude<Shape, TextShape | Badge>, bounds: Rect): Mask | undefined {
  if (shape.kind === 'arrow') {
    const { shaft, triangle } = arrowGeometry(shape.from, shape.to, shape.width)
    const rect = intersection(bounds, pointBounds([shape.from, ...triangle], shape.width / 2 + 1))
    if (!rect) return
    const mask = makeMask(rect)
    coverSegment(mask, shape.from, shaft, shape.width)
    coverTriangle(mask, triangle)
    return mask
  }
  if (!shape.points.length) return
  const rect = intersection(bounds, pointBounds(shape.points, shape.width / 2 + 1))
  if (!rect) return
  const mask = makeMask(rect)
  const last = shape.points.length - 1
  for (let index = 0; index < last; index++) {
    coverSegment(mask, shape.points[index], shape.points[index + 1], shape.width)
  }
  if (last === 0 || (shape.closed && last >= 2)) {
    coverSegment(mask, shape.points[last], shape.points[0], shape.width)
  }
  return mask
}

function rgb(hex: string): RGB {
  const color = Number.parseInt(hex.slice(1), 16)
  return [(color >> 16) & 255, (color >> 8) & 255, color & 255]
}

function averageBlock(image: Pixels, block: number, blockX: number, blockY: number): RGB {
  const left = blockX * block
  const top = blockY * block
  const right = Math.min(left + block, image.width)
  const bottom = Math.min(top + block, image.height)
  const sum: RGB = [0, 0, 0]
  const count = (right - left) * (bottom - top)
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const index = (y * image.width + x) * 4
      sum[0] += image.data[index]
      sum[1] += image.data[index + 1]
      sum[2] += image.data[index + 2]
    }
  }
  return [Math.floor(sum[0] / count), Math.floor(sum[1] / count), Math.floor(sum[2] / count)]
}

export function drawShape(
  shape: Shape,
  image: Pixels,
  original: Pixels,
  rasterText?: TextRasterizer,
  preview = false,
) {
  const bounds = { left: 0, top: 0, width: image.width, height: image.height }
  if (shape.kind === 'number') {
    const size = Math.round(shape.size)
    const x = Math.round(shape.x - size / 2)
    const y = Math.round(shape.y - size / 2)
    const clip = intersection({ left: x, top: y, width: size, height: size }, bounds)
    if (!clip) return
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const ctx = canvas.getContext('2d')!
    const { left, top, width, height } = clip
    const pixels = ctx.createImageData(width, height)
    for (let row = 0; row < height; row++) {
      const start = ((top + row) * image.width + left) * 4
      pixels.data.set(image.data.subarray(start, start + width * 4), row * width * 4)
    }
    ctx.putImageData(pixels, left - x, top - y)
    paintBadge(ctx, shape)
    const result = ctx.getImageData(left - x, top - y, width, height)
    for (let row = 0; row < height; row++) {
      image.data.set(result.data.subarray(row * width * 4, (row + 1) * width * 4), ((top + row) * image.width + left) * 4)
    }
    return { ...clip, data: result.data }
  }
  const spans = shape.kind === 'text' ? undefined : stroke(shape, bounds)
  const mask = shape.kind === 'text' ? rasterText?.(shape, bounds) : spans
  if (!mask) return
  const clip = intersection(mask, bounds)
  if (!clip) return
  const { left, top, width, height } = clip
  const patch = preview ? new Uint8ClampedArray(width * height * 4) : undefined
  if (patch) {
    for (let row = 0; row < height; row++) {
      const offset = ((top + row) * image.width + left) * 4
      patch.set(image.data.subarray(offset, offset + width * 4), row * width * 4)
    }
  }
  const ink: InkMode = shape.kind === 'path' ? shape.ink : 'solid'
  const block = Math.max(2, shape.kind === 'path' ? shape.block ?? 4 : 4)
  const blockColumns = Math.ceil(image.width / block)
  const blocks = new Map<number, RGB>()
  const tint = rgb(shape.color)
  const marker = tint.map(value => 255 - Math.floor((255 - value) * 3 / 5))
  const dest = patch ?? image.data
  for (let y = top; y < top + height; y++) {
    const row = y - mask.top
    const first = spans ? Math.max(left, spans.first[row]) : left
    const last = spans ? Math.min(left + width, spans.last[row]) : left + width
    for (let x = first; x < last; x++) {
      const alpha = mask.coverage[row * mask.width + x - mask.left]
      if (!alpha) continue
      const source = (y * image.width + x) * 4
      const target = patch ? ((y - top) * width + x - left) * 4 : source
      let color = tint
      if (ink === 'mosaic') {
        const bx = Math.floor(x / block)
        const by = Math.floor(y / block)
        const slot = by * blockColumns + bx
        let average = blocks.get(slot)
        if (!average) {
          average = averageBlock(image, block, bx, by)
          blocks.set(slot, average)
        }
        color = average
      }
      for (let channel = 0; channel < 3; channel++) {
        const dst = dest[target + channel]
        let value = color[channel]
        if (ink === 'marker') value = Math.floor(dst * marker[channel] / 255)
        if (ink === 'erase') value = original.data[source + channel]
        dest[target + channel] = Math.floor((dst * (255 - alpha) + value * alpha + 127) / 255)
      }
      dest[target + 3] = 255
    }
  }
  return { ...clip, data: patch }
}
