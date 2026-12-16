import { describe, expect, it } from 'vitest'
import { formats, numberLabel } from './numbering'

describe('number labels', () => {
  it('offers eight formats', () => {
    expect(formats.map(format => numberLabel(4, format))).toEqual(['4','04','004','D','d','IV','iv','四'])
  })
  it('continues across boundaries', () => {
    expect(numberLabel(27, 'lower')).toBe('aa')
    expect(numberLabel(100, 'pad2')).toBe('100')
    expect(numberLabel(49, 'roman')).toBe('XLIX')
    expect(numberLabel(10, 'chinese')).toBe('十')
    expect(numberLabel(101, 'chinese')).toBe('一百零一')
  })
})
