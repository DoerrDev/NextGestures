import { describe, expect, it } from 'vitest'
import { parseRtf } from './text'

const bytes = (text: string) => Array.from(new TextEncoder().encode(text))

describe('clipboard RTF', () => {
  it('reads font and color tables and restores formatting at group boundaries', () => {
    const rich = String.raw`{\rtf1\ansi\deff0{\fonttbl{\f0 Helvetica;}{\f1 Courier New;}}
{\colortbl;\red230\green40\blue40;}\f0\fs22 Text{\f1\fs36\cf1\b\i  bold}\par Again}`
    const runs = parseRtf(bytes(rich)).filter(run => run.text.trim())
    expect(runs).toEqual([
      { text: 'Text', family: 'Helvetica', color: '#262b33', size: 22 * 2 / 3, bold: false, italic: false },
      { text: ' bold', family: 'Courier New', color: '#e62828', size: 24, bold: true, italic: true },
      { text: '\nAgain', family: 'Helvetica', color: '#262b33', size: 22 * 2 / 3, bold: false, italic: false },
    ])
  })

  it('decodes Unicode, surrogate pairs, legacy multibyte escapes, and literal grouping symbols', () => {
    const rich = String.raw`{\rtf1\ansi\ansicpg936\uc1 \'c4\'e3\u22909? \u-10179?\u-8704? \{x\} \\}`
    expect(parseRtf(bytes(rich)).map(run => run.text).join('')).toBe('你好 😀 {x} \\')
  })

  it('ignores non-display destinations and field instructions', () => {
    const rich = String.raw`{\rtf1\ansi{\*\generator Cocoa;}{\pict abc}{\field{\*\fldinst HYPERLINK}{\fldrslt Link}}}`
    expect(parseRtf(bytes(rich)).map(run => run.text).join('')).toBe('Link')
  })

  it('rejects malformed clipboard data so the renderer can use its plain-text fallback', () => {
    expect(() => parseRtf(bytes('plain text'))).toThrow()
    expect(() => parseRtf(bytes(String.raw`{\rtf1 unclosed`))).toThrow()
    expect(() => parseRtf(bytes(String.raw`{\rtf1\bin999 bad}`))).toThrow()
  })
})
