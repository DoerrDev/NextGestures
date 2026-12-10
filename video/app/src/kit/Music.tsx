import React from 'react'
import { Audio } from '@remotion/media'
import { staticFile, useVideoConfig } from 'remotion'
import type { Timeline } from './timeline'

/** 配乐：有人声时压低到 0.28，句间回到 0.55；过渡 8 帧，片头片尾淡入淡出 */
export const MusicBed: React.FC<{ src: string; tl: Timeline; loud?: number; duck?: number }> = ({ src, tl, loud = 0.5, duck = 0.22 }) => {
  const { fps, durationInFrames } = useVideoConfig()
  const spans = tl.scenes.flatMap((s) => s.lines.map((l) => [s.from + l.from, s.from + l.from + l.dur] as const))
  const ramp = 8
  return (
    <Audio
      name="Music"
      src={staticFile(src)}
      loop
      volume={(f) => {
        let v = loud
        for (const [a, b] of spans) {
          if (f >= a - ramp && f <= b + ramp) {
            const inside = f < a ? (f - (a - ramp)) / ramp : f > b ? 1 - (f - b) / ramp : 1
            v = Math.min(v, loud - (loud - duck) * Math.max(0, Math.min(1, inside)))
          }
        }
        const fadeIn = Math.min(1, f / fps)
        const fadeOut = Math.min(1, (durationInFrames - f) / (2 * fps))
        return v * Math.max(0, fadeIn) * Math.max(0, fadeOut)
      }}
    />
  )
}
