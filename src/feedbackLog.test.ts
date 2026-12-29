import { expect, it } from 'vitest'
import { buildReport, type Snapshot } from './feedbackLog'

const now = Date.UTC(2026, 1, 1)
const snapshot = (events: Snapshot['events']): Snapshot => ({ version: '2.0.4', os: 'macOS 15.6', arch: 'aarch64', uptime: 7200, events })

it('filters and bins both endpoints of the selected range', () => {
  const data = snapshot([now - 900001, now - 900000, now, now + 1].map(at => [at, { kind: 'begin' }]))
  const { text, bars } = buildReport(data, 15, now)
  expect(text).toContain('2/2')
  expect(bars[0]).toBe(1)
  expect(bars.at(-1)).toBe(1)
  expect(buildReport(data, 60, now).text).toContain('3/3')
})

it('includes shortcut, card and upload diagnostics without content', () => {
  const data = snapshot([
    [now - 3, { kind: 'shortcut', ai: true }],
    [now - 2, { kind: 'card', reason: 'close_foreground' }],
    [now, { kind: 'upload', reason: 'response', bytes: 512, status: 503, ms: 34 }],
  ])
  const { text } = buildReport(data, 15, now)
  expect(text).toContain('shortcut ai=true')
  expect(text).toContain('card reason=close_foreground')
  expect(text).toContain('upload reason=response ms=34 bytes=512 status=503')
})

it('does not send an empty report', () => {
  expect(buildReport(snapshot([]), 60, now).text).toBe('')
})

it('retains the latest complete lines and avoids including arbitrary payload fields', () => {
  const data = snapshot(Array.from({ length: 2048 }, (_, i) =>
    [now - 2048 + i, { kind: 'end', points: i, moves: 53, ms: 430, secret: 'excluded' }]))
  const { text, bytes } = buildReport(data, 1440, now)
  expect(text.length).toBeLessThanOrEqual(4000)
  expect(bytes).toBe(new TextEncoder().encode(text).length)
  expect(text).toMatch(/points=2047 moves=53 ms=430$/)
  expect(text).not.toContain('points=0 ')
  expect(text).not.toContain('excluded')
})

it('keeps wake and drop evidence alongside the latest correlated stroke', () => {
  const data = snapshot([
    [now - 4000, { kind: 'wake' }],
    [now - 3800, { kind: 'queue_drops', starts: 0, moves: 10, ends: 0, other: 0 }],
  ])
  for (let i = 1000; i > 0; i--) data.events.push([now - i, { kind: 'matched' }])
  data.events.push([now, { kind: 'end', id: 7, reason: 'release', points: 110, moves: 100, sent: 100 }],
    [now, { kind: 'render', id: 7, received: 100, drawn: 70, replaced: false, frames: 3, delay: 900, hidden: true }])
  const { text } = buildReport(data, 15, now)
  expect(text.length).toBeLessThanOrEqual(4000)
  expect(text).toContain('macOS 15.6 aarch64 · uptime=7200s')
  expect(text).toContain('wake')
  expect(text).toContain('queue_drops moves=10 starts=0 ends=0 other=0')
  expect(text).toContain('end id=7 reason=release points=110 moves=100 sent=100')
  expect(text).toContain('render id=7 received=100 drawn=70 replaced=false frames=3 delay=900 hidden=true')
})
