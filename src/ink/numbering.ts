export const formats = ['decimal', 'pad2', 'pad3', 'upper', 'lower', 'roman', 'romanLower', 'chinese'] as const
export type NumberFormat = typeof formats[number]
export type ScreenshotSettings = {
  live_capture: boolean
  start: number
  format: NumberFormat
  size: number
  color: string
  shape: 'circle' | 'square' | 'outline'
  ocr: 'system' | 'model'
}
export const defaults: ScreenshotSettings = {
  live_capture: false, start: 1, format: 'decimal', size: 30, color: '#e62828', shape: 'circle', ocr: 'system',
}

export function numberLabel(n: number, format: NumberFormat) {
  if (format === 'pad2' || format === 'pad3') return String(n).padStart(format === 'pad2' ? 2 : 3, '0')
  if (format === 'upper' || format === 'lower') {
    let result = ''
    while (n > 0) {
      n--
      result = String.fromCharCode(65 + n % 26) + result
      n = Math.floor(n / 26)
    }
    return format === 'lower' ? result.toLowerCase() : result
  }
  if ((format === 'roman' || format === 'romanLower') && n < 4000) {
    let result = ''
    for (const [value, symbol] of [[1000,'M'],[900,'CM'],[500,'D'],[400,'CD'],[100,'C'],[90,'XC'],
      [50,'L'],[40,'XL'],[10,'X'],[9,'IX'],[5,'V'],[4,'IV'],[1,'I']] as const) {
      while (n >= value) { result += symbol; n -= value }
    }
    return format === 'roman' ? result : result.toLowerCase()
  }
  if (format === 'chinese' && n < 10000) {
    const digits = '零一二三四五六七八九'
    let result = ''
    for (const [index, digit] of [...String(n)].reverse().entries()) {
      result = digit === '0' ? (result && !result.startsWith('零') ? '零' + result : result)
        : digits[+digit] + ['', '十', '百', '千'][index] + result
    }
    return result.replace(/^一十/, '十')
  }
  return String(n)
}

export type Badge = {
  kind: 'number'; x: number; y: number; size: number; color: string
  label: string; shape: ScreenshotSettings['shape']
}

// Shared by the settings preview and the image compositor.
export function paintBadge(ctx: CanvasRenderingContext2D, badge: Badge) {
  const { size, shape, color, label } = badge
  const middle = size / 2
  const pad = Math.max(1, size / 16)
  const light = parseInt(color.slice(1, 3), 16) * .299 + parseInt(color.slice(3, 5), 16) * .587 +
    parseInt(color.slice(5), 16) * .114 > 165
  const contrast = light ? '#182030' : '#fff'
  ctx.beginPath()
  if (shape === 'square') ctx.roundRect(pad, pad, size - pad * 2, size - pad * 2, size / 5)
  else ctx.arc(middle, middle, middle - pad, 0, Math.PI * 2)
  ctx.fillStyle = shape === 'outline' ? contrast : color
  ctx.strokeStyle = shape === 'outline' ? color : contrast
  ctx.lineWidth = pad
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = ctx.strokeStyle
  ctx.font = 'bold ' + size * .48 + 'px Arial, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, middle, middle + size * .025, size * .73)
}
