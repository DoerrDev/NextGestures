import { describe, expect, it } from 'vitest'
import { toHex, toHSV } from './colors'
import { toolbarRows, toolbarSize } from './layout'
import { SWATCHES } from '../ink/types'

describe('annotation toolbar', () => {
  it('preserves tool order and mode-specific actions', () => {
    const [stageTools, stageColors] = toolbarRows('stage')
    const [pinTools, pinColors] = toolbarRows('pin')
    expect(stageTools.map(({ id }) => id)).toEqual([
      'rect', 'line', 'pen', 'marker', 'mosaic', 'text', 'eraser', 'space',
      'undo', 'space', 'close', 'pin', 'save', 'copy',
    ])
    expect(pinTools.map(({ id }) => id)).toEqual([
      'rect', 'line', 'pen', 'marker', 'mosaic', 'text', 'eraser', 'space', 'undo', 'save', 'copy', 'done',
    ])
    expect(stageColors.map(({ id }) => id)).toEqual([...SWATCHES.map(color => `color:${color}`), 'palette'])
    expect(pinColors.slice(-4).map(({ id }) => id)).toEqual(['space', 'less', 'alpha', 'more'])
    expect(toolbarSize('pin').width).toBeLessThanOrEqual(384)
    expect(toolbarSize('stage').height).toBe(74)
  })

  it('preserves swatches and custom colors when switching between RGB and HSV', () => {
    for (const color of [...SWATCHES, '#b9225b', '#8b868d']) expect(toHex(toHSV(color))).toBe(color)
  })
})
