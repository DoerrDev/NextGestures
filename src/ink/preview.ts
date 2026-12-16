import { arrowGeometry, pointBounds } from './raster'
import type { Rect } from './raster'
import type { Shape } from './types'

export function previewSolid(context: CanvasRenderingContext2D, shape: Shape): Rect | undefined {
  if (shape.kind === 'number' || shape.kind === 'text' || (shape.kind === 'path' && shape.ink !== 'solid')) return
  context.lineWidth = shape.width
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.strokeStyle = context.fillStyle = shape.color
  const pad = shape.width / 2 + 1
  if (shape.kind === 'arrow') {
    const { shaft, triangle: [tip, left, right] } = arrowGeometry(shape.from, shape.to, shape.width)
    context.beginPath()
    context.moveTo(...shape.from)
    context.lineTo(...shaft)
    context.stroke()
    context.beginPath()
    context.moveTo(...tip)
    context.lineTo(...left)
    context.lineTo(...right)
    context.closePath()
    context.fill()
    return pointBounds([shape.from, tip, left, right], pad)
  }

  const first = shape.points[0]
  if (!first) return
  context.beginPath()
  if (shape.points.length > 1) {
    context.moveTo(...first)
    for (let index = 1; index < shape.points.length; index++) context.lineTo(...shape.points[index])
    if (shape.closed) context.closePath()
    context.stroke()
  } else {
    context.arc(first[0], first[1], shape.width / 2, 0, Math.PI * 2)
    context.fill()
  }
  return pointBounds(shape.points, pad)
}
