import { InkEditor } from './index'
import type { NormalizedPointer } from './index'
import { Toolbar } from '../toolbar/Toolbar'
import { clamp } from './types'

const host = document.querySelector<HTMLDivElement>('#image')!
const controls = document.querySelector<HTMLDivElement>('#toolbar')!
const pinned = document.querySelector<HTMLInputElement>('#pinned')!
const output = document.querySelector<HTMLOutputElement>('output')!
const file = document.querySelector<HTMLInputElement>('input[type=file]')!
const ink = new InkEditor()
let toolbar: Toolbar
let width = 820
let height = 480
let alpha = 255

function updateToolbar() {
  toolbar.update({ ...ink.state(), alpha })
}

function showToolbar() {
  toolbar?.dispose()
  toolbar = new Toolbar(controls, { mode: pinned.checked ? 'pin' : 'stage', onCommand: id => ink.command(id) })
  updateToolbar()
}

function mount(image: ImageData | ImageBitmap) {
  width = image.width
  height = image.height
  host.style.aspectRatio = `${width} / ${height}`
  ink.mount(host, image, { scale: 1 })
  updateToolbar()
}

function pointer(type: NormalizedPointer['type'], event: PointerEvent | MouseEvent) {
  const bounds = host.getBoundingClientRect()
  ink.pointer({
    type, x: (event.clientX - bounds.left) * width / bounds.width,
    y: (event.clientY - bounds.top) * height / bounds.height, shiftKey: event.shiftKey,
  })
}

function makeImage() {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')!
  context.fillStyle = '#eff6ff'
  context.fillRect(0, 0, width, height)
  context.fillStyle = '#cbd5e1'
  for (let y = 18; y < height; y += 18) context.fillRect(0, y, width, 1)
  for (let x = 18; x < width; x += 18) context.fillRect(x, 0, 1, height)
  context.fillStyle = '#334155'
  context.font = '500 20px system-ui'
  context.fillText('NextGestures', 24, 40)
  return context.getImageData(0, 0, width, height)
}

function exportCanvas() {
  const result = ink.export()
  const canvas = document.createElement('canvas')
  canvas.width = result.w
  canvas.height = result.h
  canvas.getContext('2d')!.putImageData(new ImageData(result.rgba, result.w, result.h), 0, 0)
  return canvas
}

function alphaStep(delta: number) {
  alpha = clamp(alpha + delta, 50, 255)
  host.style.opacity = String(alpha / 255)
  updateToolbar()
}

showToolbar()
mount(makeImage())
pinned.addEventListener('change', showToolbar)
file.addEventListener('change', async () => {
  const selected = file.files?.[0]
  if (!selected) return
  try {
    const bitmap = await createImageBitmap(selected)
    try {
      mount(bitmap)
    } finally {
      bitmap.close()
    }
  } catch {
    output.value = '图片无法读取'
  }
})
ink.on('state', updateToolbar)
ink.on('copy', () => {
  exportCanvas().toBlob(async blob => {
    if (!blob) return
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      output.value = '已复制图片'
    } catch {
      output.value = '无法写入剪贴板'
    }
  })
})
ink.on('save', () => {
  const link = document.createElement('a')
  link.href = exportCanvas().toDataURL()
  link.download = 'NextGestures.png'
  link.click()
})
ink.on('pin', () => {
  pinned.checked = true
  ink.clearTool()
  showToolbar()
})
ink.on('done', () => ink.clearTool())
ink.on('close', () => {
  ink.clearTool()
  mount(makeImage())
})
ink.on('less', () => alphaStep(-13))
ink.on('more', () => alphaStep(13))
window.addEventListener('keydown', event => ink.key(event))
host.addEventListener('pointerdown', event => {
  if (event.button !== 0) return
  event.preventDefault()
  host.setPointerCapture(event.pointerId)
  pointer('down', event)
})
host.addEventListener('pointermove', event => pointer('move', event))
host.addEventListener('pointerup', event => pointer('up', event))
host.addEventListener('pointerleave', event => pointer('leave', event))
host.addEventListener('pointercancel', event => pointer('cancel', event))
host.addEventListener('contextmenu', event => {
  event.preventDefault()
  pointer('right', event)
})
host.addEventListener('wheel', event => {
  if (ink.wheel(event.deltaY)) event.preventDefault()
}, { passive: false })
