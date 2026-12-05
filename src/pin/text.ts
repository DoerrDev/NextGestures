const contentWidth = 720
const padding = 12
const maxHeight = 16384
const maxPixels = 32_000_000
const defaultColor = '#262b33'
const defaultSize = 11 * 4 / 3

type Style = { family?: string; size: number; color: string; bold: boolean; italic: boolean }
type Run = Style & { text: string }
type Destination = 'none' | 'fonts' | 'colors' | 'skip'
type Group = {
  destination: Destination
  font?: number
  color?: number
  size: number
  bold: boolean
  italic: boolean
  unicodeFallback: number
  starred: boolean
}

function plainStyle(): Style {
  return { size: defaultSize, color: defaultColor, bold: false, italic: false }
}

function sameStyle(a: Style, b: Style) {
  return a.family === b.family && a.size === b.size && a.color === b.color
    && a.bold === b.bold && a.italic === b.italic
}

const skippedGroups = new Set([
  'stylesheet', 'info', 'pict', 'object', 'header', 'footer', 'headerl', 'headerr', 'footerl',
  'footerr', 'fldinst', 'themedata', 'generator', 'listtable', 'listoverridetable', 'filetbl',
])
const controlText: Record<string, string> = {
  '~': '\u00a0', _: '\u2011', '-': '\u00ad', tab: '\t', par: '\n', line: '\n', cell: '\t', row: '\n',
  emdash: '\u2014', endash: '\u2013', bullet: '\u2022', lquote: '\u2018', rquote: '\u2019',
  ldblquote: '\u201c', rdblquote: '\u201d',
}

function byteDecoder(page: number) {
  const label = ({ 65001: 'utf-8', 10000: 'macintosh', 932: 'shift_jis', 936: 'gbk',
    949: 'euc-kr', 950: 'big5' } as Record<number, string>)[page] ?? `windows-${page}`
  try {
    return new TextDecoder(label)
  } catch {
    return new TextDecoder('windows-1252')
  }
}

export function parseRtf(bytes: number[]): Run[] {
  // Latin-1 preserves byte offsets for \bin and leaves legacy byte sequences intact for code-page decoding.
  let source = ''
  for (let start = 0; start < bytes.length; start += 8192) {
    source += String.fromCharCode(...bytes.slice(start, start + 8192))
  }
  if (!/^\s*\{\\rtf\d/.test(source)) throw new Error('RTF 格式无效')
  const runs: Run[] = []
  const fonts = new Map<number, string>()
  const colors: (string | undefined)[] = []
  const parents: Group[] = []
  const initial: Group = {
    destination: 'none', size: defaultSize, bold: false, italic: false, unicodeFallback: 1, starred: false,
  }
  let group = { ...initial }
  let fallback = 0
  let defaultFont: number | undefined
  let decoder = byteDecoder(1252)
  let fontName = ''
  let rgb: number[] = []
  const pending: number[] = []

  function output(text: string) {
    if (!text || group.destination === 'skip') return
    if (group.destination === 'fonts') {
      for (const part of text.split(/(?<=;)/u)) {
        if (!part.endsWith(';')) {
          fontName += part
          continue
        }
        const name = (fontName + part.slice(0, -1)).trim()
        if (name && group.font !== undefined) fonts.set(group.font, name)
        fontName = ''
      }
      return
    }
    if (group.destination === 'colors') {
      for (const character of text) {
        if (character !== ';') continue
        colors.push(rgb.length > 0
          ? '#' + Array.from({ length: 3 }, (_, index) => (rgb[index] ?? 0).toString(16).padStart(2, '0')).join('')
          : undefined)
        rgb = []
      }
      return
    }
    const font = group.font ?? defaultFont
    const style = {
      family: font === undefined ? undefined : fonts.get(font),
      size: group.size, bold: group.bold, italic: group.italic,
      color: colors[group.color ?? 0] ?? defaultColor,
    }
    const previous = runs[runs.length - 1]
    if (previous && sameStyle(previous, style)) previous.text += text
    else runs.push({ text, ...style })
  }

  function flush() {
    if (pending.length) {
      output(decoder.decode(Uint8Array.from(pending)))
      pending.length = 0
    }
  }

  function literal(text: string) {
    if (fallback) {
      const count = Math.min(fallback, text.length)
      fallback -= count
      text = text.slice(count)
    }
    for (let i = 0; i < text.length; i++) pending.push(text.charCodeAt(i))
  }

  function control(word: string, value?: number) {
    if (group.destination === 'skip') return
    if (group.starred || skippedGroups.has(word)) {
      if (word !== 'fldrslt') group.destination = 'skip'
      group.starred = false
      return
    }
    if (Object.hasOwn(controlText, word)) {
      if (fallback) fallback--
      else output(controlText[word])
      return
    }
    if (word === 'u' && value !== undefined) {
      output(String.fromCharCode(value & 0xffff))
      fallback = group.unicodeFallback
    } else if (word === 'uc' && value !== undefined) {
      group.unicodeFallback = Math.min(Math.max(0, value), 32)
    } else if (word === 'ansicpg' && value !== undefined) {
      decoder = byteDecoder(value)
    } else if (word === 'mac') {
      decoder = byteDecoder(10000)
    } else if (word === 'fonttbl') {
      group.destination = 'fonts'
    } else if (word === 'colortbl') {
      group.destination = 'colors'
    } else if (word === 'f') {
      group.font = value
    } else if (word === 'deff') {
      defaultFont = value
    } else if (word === 'cf') {
      group.color = value
    } else if (word === 'fs' && value !== undefined && value > 0) {
      group.size = Math.min(value * 2 / 3, 4096)
    } else if (word === 'b') {
      group.bold = value !== 0
    } else if (word === 'i') {
      group.italic = value !== 0
    } else if (word === 'plain') {
      Object.assign(group, { font: defaultFont, color: undefined, size: defaultSize, bold: false, italic: false })
    } else if (group.destination === 'colors' && value !== undefined) {
      const channel = ['red', 'green', 'blue'].indexOf(word)
      if (channel !== -1) rgb[channel] = Math.min(255, Math.max(0, value))
    }
  }

  const tokens = /([{}])|\\(?:([a-z]+)(-?\d+)? ?|'([a-f\d]{2})|([^]))|([^{}\\\r\n]+)/gi
  for (let token = tokens.exec(source); token; token = tokens.exec(source)) {
    const [, brace, word, number, hex, symbol, raw] = token
    if (!brace && !word && hex) {
      literal(String.fromCharCode(Number.parseInt(hex, 16)))
      continue
    }
    if (raw) {
      if (parents.length) literal(raw)
      continue
    }
    if (!word && symbol && '{}\\'.includes(symbol)) {
      literal(symbol)
      continue
    }
    flush()
    if (brace === '{') {
      parents.push(group)
      group = { ...group, starred: false }
    } else if (brace === '}') {
      const parent = parents.pop()
      if (!parent) throw new Error('RTF 格式无效')
      group = parent
      fallback = 0
    } else if (symbol === '*') {
      group.starred = true
    } else if (word?.toLowerCase() === 'bin') {
      const length = Number(number)
      if (!Number.isSafeInteger(length) || length < 0 || tokens.lastIndex + length > source.length) {
        throw new Error('RTF 格式无效')
      }
      tokens.lastIndex += length
    } else if (parents.length) {
      control((word ?? symbol).toLowerCase(), number === undefined ? undefined : Number(number))
    }
  }
  flush()
  if (parents.length) throw new Error('RTF 格式无效')
  return runs
}

function font(style: Style, scale: number) {
  const family = style.family ? `"${style.family.replace(/["\\\u0000-\u001f]/g, '')}", ` : ''
  return `${style.italic ? 'italic ' : ''}${style.bold ? '700' : '400'} ${style.size * scale}px ${family}"PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif`
}

type Piece = { text: string; font: string; color: string; x: number }
type Row = { pieces: Piece[]; ascent: number; descent: number; width: number }

function layout(
  context: CanvasRenderingContext2D, runs: Run[], scale: number, maxWidth: number, heightLimit: number,
) {
  const rows: Row[] = []
  const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : undefined
  let y = 0
  const makeRow = (): Row => ({ pieces: [], ascent: defaultSize * scale, descent: defaultSize * scale * 0.26, width: 0 })
  let row = makeRow()
  function newline() {
    if (y + row.ascent + row.descent > heightLimit) return false
    y += row.ascent + row.descent
    rows.push(row)
    row = makeRow()
    return true
  }
  for (const run of runs) {
    const face = font(run, scale)
    context.font = face
    const em = context.measureText('Mg')
    const baseline = Math.max(run.size * scale, em.fontBoundingBoxAscent ?? 0)
    const descent = Math.max(run.size * scale * 0.26, em.fontBoundingBoxDescent ?? 0)
    const space = '    '
    function write(text: string, width: number) {
      row.pieces.push({ text, font: face, color: run.color, x: row.width })
      row.ascent = Math.max(row.ascent, baseline)
      row.descent = Math.max(row.descent, descent)
      row.width += width
    }
    for (const match of run.text.matchAll(/\n|[^\S\n]+|[^\s]{1,128}/gu)) {
      const token = match[0].replace(/\t/g, space)
      if (token === '\n') {
        if (!newline()) return rows
        continue
      }
      const width = context.measureText(token).width
      if (row.width + width > maxWidth && row.width) {
        if (!newline()) return rows
        if (!token.trim()) continue
      }
      if (width <= maxWidth) {
        write(token, width)
        continue
      }
      const characters = segmenter ? Array.from(segmenter.segment(token), part => part.segment) : [...token]
      let line = ''
      for (const character of characters) {
        const candidate = line + character
        if (line && row.width + context.measureText(candidate).width > maxWidth) {
          write(line, context.measureText(line).width)
          if (!newline()) return rows
          line = character
        } else {
          line = candidate
        }
      }
      if (line) write(line, context.measureText(line).width)
    }
  }
  if (row.pieces.length) newline()
  return rows
}

function trimRuns(runs: Run[]) {
  while (runs.length) {
    const last = runs[runs.length - 1]
    last.text = last.text.trimEnd()
    if (last.text.length) break
    runs.pop()
  }
  return runs
}

function rasterize(runs: Run[], scale: number): ImageData {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('无法创建文字贴图')
  const pad = Math.round(padding * scale)
  const maxWidth = Math.min(maxHeight - 2 * pad, Math.round(contentWidth * scale))
  const heightLimit = Math.min(maxHeight, Math.floor(maxPixels / (maxWidth + 2 * pad))) - 2 * pad
  const rows = layout(context, runs, scale, maxWidth, heightLimit)
  if (!rows.length) throw new Error('剪贴板文字为空')
  let width = 16 * scale
  let height = 0
  for (const row of rows) {
    width = Math.max(width, row.width)
    height += row.ascent + row.descent
  }
  const minWidth = Math.ceil(16 * scale) + 2 * pad
  canvas.width = Math.min(maxWidth, Math.ceil(width + 2 * scale)) + 2 * pad
  canvas.height = Math.min(heightLimit, Math.ceil(height)) + 2 * pad
  context.fillStyle = 'white'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.textBaseline = 'alphabetic'
  let y = pad
  for (const row of rows) {
    y += row.ascent
    for (const piece of row.pieces) {
      context.font = piece.font
      context.fillStyle = piece.color
      context.fillText(piece.text, pad + piece.x, y)
    }
    y += row.descent
  }
  const image = context.getImageData(0, 0, canvas.width, canvas.height)
  let right = Math.max(0, minWidth - pad - 1)
  for (let y = pad; y < image.height - pad; y++) {
    for (let x = image.width - 1; x > right; x--) {
      const index = (y * image.width + x) * 4
      if (image.data[index] !== 255 || image.data[index + 1] !== 255 || image.data[index + 2] !== 255) {
        right = x
        break
      }
    }
  }
  const croppedWidth = right + 1 + pad
  return croppedWidth < image.width ? context.getImageData(0, 0, croppedWidth, image.height) : image
}

export function renderText(text: string, rtf: number[] | undefined, scale: number): ImageData {
  const density = Number.isFinite(scale) ? Math.min(8, Math.max(1, scale)) : 1
  if (rtf) {
    try {
      const runs = trimRuns(parseRtf(rtf))
      if (runs.length) return rasterize(runs, density)
    } catch {
      // The clipboard usually includes the same content as plain text.
    }
  }
  const plain = text.replace(/\r\n?/g, '\n').trimEnd()
  if (!plain.trim()) throw new Error('剪贴板文字为空')
  return rasterize([{ ...plainStyle(), text: plain }], density)
}
