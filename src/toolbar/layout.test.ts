import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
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
    expect(stageColors.slice(0, -3).map(({ id }) => id)).toEqual([...SWATCHES.map(color => `color:${color}`), 'palette'])
    expect(stageColors.slice(-2).map(item => item.id)).toEqual(['number', 'ocr'])
    expect(pinColors.slice(-6, -4).map(item => item.id)).toEqual(['number', 'ocr'])
    expect(pinColors.slice(-4).map(({ id }) => id)).toEqual(['space', 'less', 'alpha', 'more'])
    expect(toolbarSize('pin').width).toBeLessThanOrEqual(384)
    // 贴图工具栏是独立窗口，Rust 端按固定尺寸建窗口；不一致时工具栏右边会被切掉
    const rust = readFileSync(resolve(__dirname, '../../src-tauri/src/pin.rs'), 'utf8')
    const [, w, h] = /TOOLBAR_CSS_SIZE: \(f64, f64\) = \(([\d.]+), ([\d.]+)\)/.exec(rust)!
    expect([Number(w), Number(h)]).toEqual([toolbarSize('pin').width, toolbarSize('pin').height])
    expect(toolbarSize('stage').height).toBe(74)
  })

  it('preserves swatches and custom colors when switching between RGB and HSV', () => {
    for (const color of [...SWATCHES, '#b9225b', '#8b868d']) expect(toHex(toHSV(color))).toBe(color)
  })
})
