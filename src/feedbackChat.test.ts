import { describe, expect, it } from 'vitest'
import { errorKey, joinLog, nextSync, splitLog } from './feedbackChat'
import { buildReport, type Snapshot } from './feedbackLog'

describe('feedback chat', () => {
  it('backs off with a limit and stops when the app is not allowed', () => {
    expect(nextSync('', 0, false, 0)).toBeNull()
    expect(nextSync('offline', 1, false, 0)).toBe(20_000)
    expect(nextSync('rate_limited', 30, false, 0)).toBe(300_000)
    expect(nextSync('forbidden', 1, true, 0)).toBeNull()
    expect(nextSync('', 0, true, 0)).toBe(5_000)
    expect(nextSync('', 0, true, 40)).toBe(60_000)
  })

  it('separates the attached log from the message', () => {
    const now = Date.now()
    const data: Snapshot = { os: 'macOS', version: '1', arch: 'x', uptime: 1,
      events: Array.from({ length: 500 }, (_, i) => [now - i * 10, { kind: i % 3 ? 'begin' : 'wake', id: i }]) }
    for (const budget of [4000, 1200]) {
      const { text } = buildReport({ ...data, events: [...data.events].reverse() }, 60, now, budget)
      expect(text.length).toBeLessThanOrEqual(budget)
      expect(text.length).toBeGreaterThan(budget / 2)
      expect(splitLog(joinLog(' 轨迹没了 ', text))).toEqual({ text: '轨迹没了', log: text })
      expect(splitLog(text)).toEqual({ text: '', log: text })
    }
    expect(splitLog('hello')).toEqual({ text: 'hello', log: '' })
  })

  it('has a message for unexpected errors', () => {
    expect(errorKey('timeout')).toBe('fbTimeout')
    expect(errorKey('upload_connect')).toBe('fbUploadConnect')
    expect(errorKey('upload_interrupted')).toBe('fbUploadInterrupted')
    expect(errorKey('???')).toBe('fbUnknownError')
  })
})
