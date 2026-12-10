// 识别算法的 TS 版（与 crates/core/src/recognizer.rs 相同的步骤和常数），只用于画面里的演示与打分。
// 去重 → 按弧长重采样 64 点 → 等比缩放到 250 → 重心移到原点；得分 = 1 − 平均点距 / 半对角线，再乘长度惩罚。
import type { Pt } from './Trail'

export const NUM_POINTS = 64
export const SQUARE = 250
export const HALF_DIAGONAL = 176.7767
export const THRESHOLD = 0.8
export const NEAR_MARGIN = 0.12

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])
export const pathLength = (p: Pt[]) => p.slice(1).reduce((s, q, i) => s + dist(p[i], q), 0)

export function resample(pts: Pt[], n = NUM_POINTS): Pt[] {
  const src = pts.filter((p, i) => i === 0 || dist(p, pts[i - 1]) > 0)
  const I = pathLength(src) / (n - 1)
  const out: Pt[] = [src[0]]
  let D = 0
  const q = [...src]
  for (let i = 1; i < q.length; i++) {
    const d = dist(q[i - 1], q[i])
    if (D + d >= I && d > 0) {
      const t = (I - D) / d
      const np: Pt = [q[i - 1][0] + t * (q[i][0] - q[i - 1][0]), q[i - 1][1] + t * (q[i][1] - q[i - 1][1])]
      out.push(np)
      q.splice(i, 0, np)
      D = 0
    } else D += d
  }
  while (out.length < n) out.push(src[src.length - 1])
  return out.slice(0, n)
}

/** 等比缩放（长边 = 250），重心移到原点 */
export function scaleCenter(p: Pt[]): Pt[] {
  const xs = p.map((q) => q[0]),
    ys = p.map((q) => q[1])
  const w = Math.max(...xs) - Math.min(...xs),
    h = Math.max(...ys) - Math.min(...ys)
  const s = SQUARE / Math.max(w, h, 1e-6)
  const cx = p.reduce((a, q) => a + q[0], 0) / p.length,
    cy = p.reduce((a, q) => a + q[1], 0) / p.length
  return p.map(([x, y]) => [(x - cx) * s, (y - cy) * s])
}

export const normalize = (pts: Pt[]) => scaleCenter(resample(pts))

/** 模板 a 与轨迹 b（都已归一化）的等比得分（score_direct：平均点距 + 按归一化路径长度惩罚「画得太多」）。
 * 应用里另有「各自拉成正方形再比、×0.97」的分支，演示用不到。 */
export function score(a: Pt[], b: Pt[]): number {
  const mean = a.reduce((s, p, i) => s + dist(p, b[i]), 0) / a.length
  const base = Math.max(0, 1 - mean / HALF_DIAGONAL)
  const la = pathLength(a)
  const excess = la <= 1e-4 ? 0 : Math.max(0, pathLength(b) / la - 1.25)
  return base / (1 + 1.5 * excess)
}
