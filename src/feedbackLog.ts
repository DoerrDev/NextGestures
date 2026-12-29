// Only explicitly listed diagnostic values can enter an outgoing message.
const fields = ['id', 'visible', 'reason', 'timeout', 'points', 'moves', 'sent', 'received', 'drawn',
  'replaced', 'ms', 'starts', 'ends', 'other', 'count', 'index', 'width', 'height', 'scale',
  'frames', 'delay', 'hidden', 'supported', 'ended', 'ai', 'bytes', 'status'] as const

type Entry = { kind: string } & Partial<Record<typeof fields[number], number | string | boolean | null>>

export interface Snapshot {
  os: string
  version: string
  arch: string
  uptime: number
  events: [number, Entry][]
}

export const logPrefix = '[NG diagnostics]'
const important = new Set(['shortcut', 'card', 'upload', 'sleep', 'wake', 'displays', 'screen', 'tap_reset', 'queue_drops',
  'screen_sleep', 'screen_wake', 'unlock', 'overlay_hidden', 'overlay_visible',
  'overlay_refresh', 'overlay_guard', 'overlay_closed', 'context_lost', 'context_restored', 'frame_delay'])

function format(at: number, e: Entry) {
  const detail = fields.filter(k => e[k] != null).map(k => `${k}=${e[k]}`)
  return [new Date(at).toISOString().slice(0, 23), e.kind, ...detail].join(' ')
}

// The report shares the 4000-character chat limit with the message it is attached to.
// Reserve part of the budget for older wake, display and error events.
export function buildReport(data: Snapshot, minutes: number, now: number, budget = 4000) {
  const span = minutes * 60000
  const start = now - span
  const bars = Array<number>(32).fill(0)
  const events = data.events.filter(([at]) => at >= start && at <= now)
  for (const [at] of events) bars[Math.min(31, Math.floor((at - start) * 32 / span))]++
  const selected = new Map<number, string>()
  let remaining = budget - 200
  const recent = remaining * 0.74
  for (const priority of [true, false]) {
    for (let i = events.length - 1; i >= 0; i--) {
      const [at, e] = events[i]
      if (selected.has(i) || (priority && !important.has(e.kind))) continue
      const line = format(at, e)
      if (remaining < line.length + 1 || (priority && remaining - line.length < recent)) break
      selected.set(i, line)
      remaining -= line.length + 1
    }
  }
  const lines = [...selected.entries()].sort(([a], [b]) => a - b).map(([, line]) => line)
  const header = `${logPrefix} v${data.version} · ${data.os} ${data.arch} · uptime=${data.uptime}s · UTC · ${minutes} min · ${lines.length}/${events.length}`
  const text = lines.length ? [header, ...lines].join('\n') : ''
  return { bars, text, start, bytes: new TextEncoder().encode(text).length }
}
