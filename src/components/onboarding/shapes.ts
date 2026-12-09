import type { Point } from '../../api'

/** 教程里的 N：左下 → 左上 → 右下 → 右上，坐标是单位方框内的比例（y 向下） */
export const N_CORNERS: Point[] = [[0.22, 0.86], [0.22, 0.14], [0.78, 0.86], [0.78, 0.14]]

/** 把折线拐点按每段 per 个点插值成连续路径 */
export function polyline(corners: Point[], per = 20): Point[] {
  const out: Point[] = []
  for (let s = 0; s < corners.length - 1; s++) {
    const [a, b] = [corners[s], corners[s + 1]]
    for (let i = 0; i < per; i++) out.push([a[0] + ((b[0] - a[0]) * i) / per, a[1] + ((b[1] - a[1]) * i) / per])
  }
  out.push(corners[corners.length - 1])
  return out
}

export const N_PATH = polyline(N_CORNERS)

/** 不像 N 时指出是哪一笔的问题，值是语言包的 key */
export type NVerdict =
  | { ok: true }
  | { ok: false; why: 'tourWhySmall' | 'tourWhyLine' | 'tourWhyStart' | 'tourWhyFirst' | 'tourWhySecond' | 'tourWhyThird' }

/**
 * 判断一笔是不是 N：起点在左下、先经过左上、再经过右下、终点在右上。
 * 只用来给新手指出哪一笔画偏了；真正触发时仍由引擎的识别器打分。
 */
export function checkN(pts: Point[]): NVerdict {
  if (pts.length < 6) return { ok: false, why: 'tourWhySmall' }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, len = 0
  pts.forEach(([x, y], i) => {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)
    if (i) len += Math.hypot(x - pts[i - 1][0], y - pts[i - 1][1])
  })
  const w = x1 - x0, h = y1 - y0
  if (h < 40 || len < 100) return { ok: false, why: 'tourWhySmall' }
  if (w < h * 0.35) return { ok: false, why: 'tourWhyLine' }
  const n = pts.map(([x, y]): Point => [(x - x0) / w, (y - y0) / h])
  const nearest = (c: Point) => {
    let index = 0, best = Infinity
    n.forEach((p, i) => {
      const d = Math.hypot(p[0] - c[0], p[1] - c[1])
      if (d < best) { best = d; index = i }
    })
    return { index, dist: best }
  }
  const start = n[0], end = n[n.length - 1]
  if (!(start[1] > 0.6 && start[0] < 0.4)) return { ok: false, why: 'tourWhyStart' }
  const topLeft = nearest([0, 0]), bottomRight = nearest([1, 1])
  if (topLeft.dist > 0.35) return { ok: false, why: 'tourWhyFirst' }
  if (bottomRight.dist > 0.35 || bottomRight.index < topLeft.index) return { ok: false, why: 'tourWhySecond' }
  if (!(end[1] < 0.4 && end[0] > 0.6)) return { ok: false, why: 'tourWhyThird' }
  return { ok: true }
}

/** 把屏幕坐标的轨迹等比缩放进 w×h 画布，居中并留 pad 边距 */
export function fitInto(pts: Point[], w: number, h: number, pad = 24): Point[] {
  if (!pts.length) return []
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
  // 刚起笔时范围很小，按最小 120px 的框放大，避免一个点被放到满屏
  const bw = Math.max(x1 - x0, 120), bh = Math.max(y1 - y0, 120)
  const k = Math.min((w - pad * 2) / bw, (h - pad * 2) / bh)
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2
  return pts.map(([x, y]) => [w / 2 + (x - cx) * k, h / 2 + (y - cy) * k])
}
