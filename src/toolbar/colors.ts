import { clamp } from '../ink/types'

export type HSV = { h: number; s: number; v: number }

export function toHSV(hex: string): HSV {
  const encoded = Number.parseInt(hex.slice(1), 16)
  const r = ((encoded >> 16) & 255) / 255
  const g = ((encoded >> 8) & 255) / 255
  const b = (encoded & 255) / 255
  const v = Math.max(r, g, b)
  const delta = v - Math.min(r, g, b)
  let h = 0
  if (delta && v === r) h = (g - b) / delta
  else if (delta && v === g) h = (b - r) / delta + 2
  else if (delta) h = (r - g) / delta + 4
  return { h: ((h + 6) % 6) * 60, s: v ? delta / v : 0, v }
}

export function toHex({ h, s, v }: HSV) {
  const sector = (h % 360 + 360) % 360 / 60
  const chroma = s * v
  const x = chroma * (1 - Math.abs(sector % 2 - 1))
  const offset = v - chroma
  const rgb = [
    [chroma, x, 0], [x, chroma, 0], [0, chroma, x],
    [0, x, chroma], [x, 0, chroma], [chroma, 0, x],
  ][Math.floor(sector)]
  return '#' + rgb.map(channel => Math.round(clamp(channel + offset, 0, 1) * 255).toString(16).padStart(2, '0')).join('')
}
