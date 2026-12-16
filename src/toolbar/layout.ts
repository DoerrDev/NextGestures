import { SWATCHES } from '../ink/types'
import type { ToolbarCommandId } from '../ink'

export type ToolbarMode = 'stage' | 'pin'
export type ToolbarItem = { id: ToolbarCommandId | 'space' | 'palette' | 'alpha'; width: number }

const tools: ToolbarItem[] = [
  { id: 'rect', width: 30 }, { id: 'line', width: 30 }, { id: 'pen', width: 30 },
  { id: 'marker', width: 30 }, { id: 'mosaic', width: 30 }, { id: 'text', width: 30 },
  { id: 'eraser', width: 30 }, { id: 'space', width: 8 }, { id: 'undo', width: 30 },
]
const colors: ToolbarItem[] = SWATCHES.map(color => ({ id: `color:${color}`, width: 26 }))
colors.push({ id: 'palette', width: 30 })

const recognition: ToolbarItem[] = [{ id: 'number', width: 30 }, { id: 'ocr', width: 30 }]
const layouts: Record<ToolbarMode, ToolbarItem[][]> = {
  stage: [
    [...tools, { id: 'space', width: 8 }, { id: 'close', width: 30 }, { id: 'pin', width: 30 },
      { id: 'save', width: 30 }, { id: 'copy', width: 30 }],
    [...colors, { id: 'space', width: 8 }, ...recognition.map(item => ({ ...item, width: 71 }))],
  ],
  pin: [
    [...tools, { id: 'save', width: 30 }, { id: 'copy', width: 30 }, { id: 'done', width: 30 }],
    [...colors.map(item => ({ ...item, width: item.id === 'palette' ? 30 : 18 })), ...recognition, { id: 'space', width: 8 }, { id: 'less', width: 26 }, { id: 'alpha', width: 42 },
      { id: 'more', width: 26 }],
  ],
}

export function toolbarRows(mode: ToolbarMode) {
  return layouts[mode].map((items, row) => {
    let left = 8
    return items.map(item => {
      const slot = { ...item, left, top: 5 + row * 34 }
      left += item.width + 2
      return slot
    })
  })
}

export function toolbarSize(mode: ToolbarMode) {
  const width = Math.max(...toolbarRows(mode).flat().map(slot => slot.left + slot.width)) + 8
  return { width, height: 74 }
}
