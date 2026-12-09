import type { Rect } from '../common/image'

export interface Point { x: number; y: number }
export type Edge = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se' | 'move'

export const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

export function contains(rect: Rect, point: Point) {
  return point.x >= rect.x && point.x < rect.x + rect.w && point.y >= rect.y && point.y < rect.y + rect.h
}

export function intersection(a: Rect, b: Rect): Rect | undefined {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const w = Math.min(a.x + a.w, b.x + b.w) - x
  const h = Math.min(a.y + a.h, b.y + b.h) - y
  return w > 0 && h > 0 ? { x, y, w, h } : undefined
}

export function encloses(outer: Rect, inner: Rect) {
  return outer.x <= inner.x && outer.y <= inner.y
    && outer.x + outer.w >= inner.x + inner.w && outer.y + outer.h >= inner.y + inner.h
}

/** Strictly growing, nested regions from `base` outwards, each clipped to `bounds`. */
export function parentChain(base: Rect, parents: Rect[], bounds: Rect): Rect[] {
  const area = (rect: Rect) => rect.w * rect.h
  const chain = [base]
  const sorted = parents
    .map(rect => intersection(rect, bounds))
    .filter((rect): rect is Rect => !!rect)
    .sort((a, b) => area(a) - area(b))
  for (const rect of sorted) {
    const last = chain[chain.length - 1]
    if (area(rect) > area(last) && encloses(rect, last)) chain.push(rect)
  }
  return chain
}

export function dragRectangle(start: Point, end: Point, bounds: Rect): Rect | undefined {
  return intersection({
    x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
    w: Math.abs(start.x - end.x), h: Math.abs(start.y - end.y),
  }, bounds)
}

export function resize(rect: Rect, bounds: Rect, edge: Edge, dx: number, dy: number): Rect {
  const right = rect.x + rect.w
  const bottom = rect.y + rect.h
  const maxX = bounds.x + bounds.w
  const maxY = bounds.y + bounds.h
  if (edge === 'move') {
    return {
      ...rect, x: clamp(rect.x + dx, bounds.x, maxX - rect.w),
      y: clamp(rect.y + dy, bounds.y, maxY - rect.h),
    }
  }
  const x = edge.includes('w') ? clamp(rect.x + dx, bounds.x, right - 16) : rect.x
  const y = edge.includes('n') ? clamp(rect.y + dy, bounds.y, bottom - 16) : rect.y
  const endX = edge.includes('e') ? clamp(right + dx, rect.x + 16, maxX) : right
  const endY = edge.includes('s') ? clamp(bottom + dy, rect.y + 16, maxY) : bottom
  return { x, y, w: endX - x, h: endY - y }
}
