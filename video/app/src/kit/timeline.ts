// 配音驱动的时间轴：scripts/tts.py 生成 src/generated/<video>.<lang>.json，这里把秒换成帧并排好场景。
import type { Sub } from './Text'

export interface GenSub {
  text: string
  start: number
  end: number
}
export interface GenLine {
  src: string
  text: string
  dur: number
  subs: GenSub[]
}
export interface GenVideo {
  video: string
  lang: string
  voice: string
  scenes: { id: string; lines: GenLine[] }[]
}

export interface LineT {
  src: string
  text: string
  /** 相对场景开头的帧 */
  from: number
  dur: number
  subs: { text: string; from: number; to: number }[]
}
export interface SceneT {
  id: string
  from: number
  dur: number
  lines: LineT[]
  /** 第 i 句开始的帧（相对场景），越界时返回场景末尾 */
  at: (i: number) => number
  /** 第 i 句结束的帧 */
  end: (i: number) => number
}

export interface Pace {
  /** 场景开头到第一句的留白（秒） */
  lead?: number
  /** 句间停顿（秒） */
  gap?: number
  /** 最后一句之后的留白（秒） */
  tail?: number
  /** 某句之后额外停顿（秒），按句序号 */
  after?: Record<number, number>
}

export function buildTimeline(gen: GenVideo, fps: number, base: Pace, per: Record<string, Pace> = {}) {
  const f = (s: number) => Math.round(s * fps)
  const scenes: SceneT[] = []
  let cursor = 0
  for (const s of gen.scenes) {
    const p = { ...base, ...per[s.id], after: { ...base.after, ...per[s.id]?.after } }
    let t = f(p.lead ?? 0.5)
    const lines: LineT[] = s.lines.map((l, i) => {
      const from = t
      const dur = f(l.dur)
      t += dur + f(p.gap ?? 0.4) + f(p.after?.[i] ?? 0)
      return { src: l.src, text: l.text, from, dur, subs: l.subs.map((x) => ({ text: x.text, from: from + f(x.start), to: from + f(x.end) })) }
    })
    const dur = t - f(p.gap ?? 0.4) + f(p.tail ?? 0.8)
    scenes.push({
      id: s.id,
      from: cursor,
      dur,
      lines,
      at: (i) => (lines[i] ? lines[i].from : dur),
      end: (i) => (lines[i] ? lines[i].from + lines[i].dur : dur),
    })
    cursor += dur
  }
  const subs: Sub[] = scenes.flatMap((s) => s.lines.flatMap((l) => l.subs.map((x) => ({ text: x.text, from: s.from + x.from, to: s.from + x.to }))))
  return { scenes, total: cursor, subs, byId: Object.fromEntries(scenes.map((s) => [s.id, s])) as Record<string, SceneT> }
}

export type Timeline = ReturnType<typeof buildTimeline>
