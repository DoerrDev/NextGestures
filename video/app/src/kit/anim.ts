// 关键帧与缓动工具。k() 改编自 Mason-Levyy/product-launch-video（MIT）的 kit/anim.ts。
import { Easing, interpolate } from 'remotion'

export const easeInOut = Easing.bezier(0.65, 0, 0.35, 1)
export const easeOut = Easing.bezier(0.2, 0, 0, 1)
export const easeOutBack = Easing.bezier(0.34, 1.56, 0.64, 1)
export const easeIn = Easing.bezier(0.5, 0, 0.75, 0)

/** 带 clamp 的多关键帧插值；只有一个关键帧时保持该值 */
export const k = (frame: number, input: number[], output: number[], easing?: (t: number) => number): number => {
  if (input.length < 2) return output[0] ?? 0
  return interpolate(frame, input, output, { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing })
}

/** 0→1 的进度，从 start 开始持续 dur 帧 */
export const prog = (frame: number, start: number, dur: number, easing: (t: number) => number = easeOut) =>
  k(frame, [start, start + Math.max(1, dur)], [0, 1], easing)

/** 入场 + 退场：在 [a, b] 区间内可见，两端各 fade 帧过渡 */
export const window01 = (frame: number, a: number, b: number, fade = 8) =>
  k(frame, [a, a + fade, b - fade, b], [0, 1, 1, 0])

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** 稳定的伪随机，0..1 */
export const hash = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}
