import { describe, expect, it } from 'vitest'
import { dragRectangle, intersection, parentChain, resize } from './geometry'

const screen = { x: -1920, y: -300, w: 1920, h: 1080 }
const crop = { x: -1800, y: -200, w: 100, h: 80 }

describe('display selection', () => {
  it('clips a reverse drag to the source display with a negative desktop origin', () => {
    expect(dragRectangle({ x: -1700, y: -100 }, { x: -2000, y: -500 }, screen))
      .toEqual({ x: -1920, y: -300, w: 220, h: 200 })
    expect(intersection(screen, { x: 0, y: 0, w: 1920, h: 1080 })).toBeUndefined()
  })

  it('keeps the opposite edges fixed while respecting the minimum selection size', () => {
    expect(resize(crop, screen, 'nw', 500, 500)).toEqual({ x: -1716, y: -136, w: 16, h: 16 })
    expect(resize(crop, screen, 'se', 5000, 5000)).toEqual({ x: -1800, y: -200, w: 1800, h: 980 })
  })

  it('expands hover selection through strictly larger enclosing parents', () => {
    const button = { x: -1790, y: -190, w: 20, h: 20 }
    const pane = { x: -1800, y: -200, w: 100, h: 80 }
    const sibling = { x: -1600, y: -200, w: 100, h: 80 }
    const window = { x: -2000, y: -250, w: 500, h: 400 }
    expect(parentChain(button, [screen, window, sibling, pane, { ...button }], screen)).toEqual([
      button, pane, { x: -1920, y: -250, w: 420, h: 400 }, screen,
    ])
  })

  it('clamps crop movement without resizing the crop', () => {
    expect(resize(crop, screen, 'move', -400, 9000)).toEqual({ x: -1920, y: 700, w: 100, h: 80 })
  })
})
