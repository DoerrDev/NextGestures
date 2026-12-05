import { describe, expect, it } from 'vitest'
import { drawShape, rectangle } from './raster'
import type { Pixels } from './raster'
import type { Shape } from './types'

function image(width: number, height: number, rgb: number[]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let index = 0; index < data.length; index += 4) data.set([...rgb, 255], index)
  return { width, height, data }
}

function copy(pixels: Pixels): Pixels {
  return { ...pixels, data: pixels.data.slice() }
}

function at(pixels: Pixels, x: number, y: number) {
  const index = (y * pixels.width + x) * 4
  return [...pixels.data.subarray(index, index + 4)]
}

describe('raster', () => {
  it('covers the center of a line, antialiases its edge, and leaves remote pixels untouched', () => {
    const base = image(40, 20, [255, 255, 255])
    const pixels = copy(base)
    const shape: Shape = {
      kind: 'path', points: [[5.5, 10], [35.5, 10]], color: '#ff0000', closed: false, ink: 'solid', width: 3,
    }
    drawShape(shape, pixels, base)
    expect(at(pixels, 20, 10)).toEqual([255, 0, 0, 255])
    expect(at(pixels, 20, 2)).toEqual([255, 255, 255, 255])
    const [, green] = at(pixels, 20, 11)
    expect(green).toBeGreaterThan(0)
    expect(green).toBeLessThan(255)
  })

  it('keeps rectangles hollow and restores original pixels with the eraser', () => {
    const base = image(40, 40, [10, 20, 30])
    const pixels = copy(base)
    const outline: Shape = {
      kind: 'path', points: rectangle([5.5, 5.5], [34.5, 34.5]),
      closed: true, ink: 'solid', color: '#ffffff', width: 3,
    }
    drawShape(outline, pixels, base)
    expect(at(pixels, 20, 5)).toEqual([255, 255, 255, 255])
    expect(at(pixels, 20, 20)).toEqual([10, 20, 30, 255])
    const eraser: Shape = {
      kind: 'path', points: [[20.5, 0.5], [20.5, 39.5]],
      closed: false, ink: 'erase', color: '#000000', width: 6,
    }
    drawShape(eraser, pixels, base)
    expect(at(pixels, 20, 5)).toEqual([10, 20, 30, 255])
    expect(at(pixels, 5, 20)).toEqual([255, 255, 255, 255])
  })

  it('averages aligned mosaic blocks and multiplies marker colors', () => {
    const base = image(20, 10, [0, 0, 0])
    for (let y = 0; y < base.height; y++) {
      for (let x = 0; x < base.width; x += 2) base.data.set([200, 200, 200], (y * base.width + x) * 4)
    }
    const mosaic: Shape = {
      kind: 'path', points: [[0.5, 5], [19.5, 5]], closed: false,
      ink: 'mosaic', color: '#000000', width: 30, block: 9,
    }
    const pixels = copy(base)
    drawShape(mosaic, pixels, base)
    expect(at(pixels, 3, 3)).toEqual([111, 111, 111, 255])
    expect(at(pixels, 9, 3)).toEqual([88, 88, 88, 255])
    const marker: Shape = {
      kind: 'path', points: [[0.5, 5], [9.5, 5]], color: '#ffff00', closed: false, ink: 'marker', width: 6,
    }
    const white = image(10, 10, [255, 255, 255])
    const black = image(10, 10, [0, 0, 0])
    const markedWhite = copy(white)
    const markedBlack = copy(black)
    drawShape(marker, markedWhite, white)
    drawShape(marker, markedBlack, black)
    expect(at(markedWhite, 5, 5)).toEqual([255, 255, 102, 255])
    expect(at(markedBlack, 5, 5)).toEqual([0, 0, 0, 255])
  })

  it('fills an arrowhead wider than its shaft', () => {
    const base = image(60, 30, [255, 255, 255])
    const pixels = copy(base)
    drawShape({ kind: 'arrow', from: [5, 15], to: [55, 15], width: 3, color: '#000000' }, pixels, base)
    expect(at(pixels, 20, 15)[0]).toBe(0)
    expect(at(pixels, 20, 19)[0]).toBe(255)
    expect(at(pixels, 46, 19)[0]).toBeLessThan(128)
    expect(at(pixels, 53, 15)[0]).toBeLessThan(128)
    expect(at(pixels, 57, 15)[0]).toBe(255)
  })

  it('clips glyph coverage to the canvas without shifting its source pixels', () => {
    const base = image(10, 10, [0, 0, 0])
    const pixels = copy(base)
    const shape: Shape = { kind: 'text', left: 8, top: -1, text: 'text', size: 20, color: '#ffffff' }
    const coverage = new Uint8Array([255, 0, 0, 0, 0, 128, 0, 0, 255, 255, 0, 0])
    drawShape(shape, pixels, base, () => ({ left: 8, top: -1, width: 4, height: 3, coverage }))
    expect(at(pixels, 8, 0)).toEqual([0, 0, 0, 255])
    expect(at(pixels, 9, 0)).toEqual([128, 128, 128, 255])
    expect(at(pixels, 9, 1)).toEqual([255, 255, 255, 255])
    expect(at(pixels, 9, 2)).toEqual([0, 0, 0, 255])
  })

  it('previews a bounded patch without mutating the committed image', () => {
    const base = image(60, 40, [255, 255, 255])
    const pixels = copy(base)
    const dot: Shape = {
      kind: 'path', points: [[30.5, 20.5]], width: 5, color: '#000000', closed: false, ink: 'solid',
    }
    const patch = drawShape(dot, pixels, base, undefined, true)
    expect(patch?.width).toBeLessThan(10)
    expect(patch?.height).toBeLessThan(10)
    expect(at(pixels, 30, 20)).toEqual([255, 255, 255, 255])
    expect(patch?.data && at({ ...patch, data: patch.data }, 30 - patch.left, 20 - patch.top))
      .toEqual([0, 0, 0, 255])
  })
})
