export type Point = readonly [x: number, y: number]
export type Tool = 'rect' | 'ellipse' | 'arrow' | 'line' | 'pen' | 'marker' | 'mosaic' | 'text' | 'number' | 'eraser'
export type ToolButton = Exclude<Tool, 'ellipse' | 'arrow'>
export type ToolbarCommandId = ToolButton | 'ocr' | 'undo' | 'copy' | 'save' | 'close' | 'pin' | 'done'
  | 'less' | 'more' | `color:${string}`
export type InkMode = 'solid' | 'marker' | 'mosaic' | 'erase'

type ShapeStyle = { color: string }

export type TextShape = ShapeStyle & {
  kind: 'text'
  left: number
  top: number
  text: string
  size: number
}

export type Shape = import('./numbering').Badge | TextShape | (ShapeStyle & {
  kind: 'arrow'
  from: Point
  to: Point
  width: number
}) | (ShapeStyle & {
  kind: 'path'
  points: Point[]
  closed: boolean
  ink: InkMode
  width: number
  block?: number
})

export type NormalizedPointer = {
  type: 'down' | 'move' | 'up' | 'leave' | 'cancel' | 'right'
  x: number
  y: number
  shiftKey?: boolean
}

export type InkState = {
  tool: ToolButton | null
  alt: boolean
  color: string
  marked: boolean
  editing: boolean
}

export const SWATCHES = ['#e62828', '#ff8c00', '#ffd600', '#28b446', '#1e78ff', '#9646dc', '#000000', '#ffffff']

export function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(min, value), max)
}
