/**
 * 轨迹笔刷：桌面浮层和设置页预览共用的绘制逻辑。
 *
 * 每款笔刷都是纯函数，不保存粒子状态。火星、萤火虫、气泡等的位置由采样序号的 hash 和时间推出，
 * 所以同一笔画在任意时刻都能独立重画，浮层与预览画出来的结果一致。
 * 坐标、线宽、纹样间距都以 CSS 像素为单位，调用方负责把画布变换设成 devicePixelRatio。
 */

export const BRUSH_IDS = [
  'solid', 'comet', 'blade', 'branch', 'petalstorm', 'brush', 'wash', 'nib', 'drybrush', 'ember', 'lightning', 'echo', 'ripple', 'stars',
  'neon', 'flow', 'laser', 'pixel', 'ribbon', 'lightpaint', 'inkbleed', 'sketch', 'dust',
  'vine', 'firefly', 'flame', 'smoke', 'bubble', 'raindrop', 'waterfilm',
] as const
export type BrushId = (typeof BRUSH_IDS)[number]

export const isBrush = (v: unknown): v is BrushId => typeof v === 'string' && (BRUSH_IDS as readonly string[]).includes(v)

/** 已下线的笔刷改用替代品，旧皮肤不会因此退回实线 */
export const RETIRED_BRUSHES: Record<string, BrushId> = { petal: 'branch', ink: 'brush', pearl: 'stars' }

/** 留痕时长上限；0 表示松手立即清除（实线的默认行为） */
export const MAX_LIFETIME = 3000
/** 减少动态效果时留痕最多保留这么久，并停止粒子运动 */
const REDUCED_LIFETIME = 250
/** 消退从起点向笔尖推进，起点比笔尖早开始消退的比例 */
const FADE_SWEEP = 0.35
/** 笔刷画法以 3px 线宽设计，实际线宽按比例缩放 */
const BASE_WIDTH = 3

/** 皮肤没写时的默认点缀色和留痕 */
export const BRUSH_DEFAULTS: Record<BrushId, { accent: string; lifetime: number }> = {
  solid: { accent: '#ffffff', lifetime: 0 },
  comet: { accent: '#ffffff', lifetime: 650 },
  blade: { accent: '#f4f8ff', lifetime: 900 },
  branch: { accent: '#ffe3a4', lifetime: 2200 },
  petalstorm: { accent: '#ffe3a4', lifetime: 1600 },
  brush: { accent: '#ffffff', lifetime: 1600 },
  wash: { accent: '#ffffff', lifetime: 2000 },
  nib: { accent: '#ffffff', lifetime: 1400 },
  drybrush: { accent: '#ffffff', lifetime: 1400 },
  ember: { accent: '#ffd36b', lifetime: 1300 },
  lightning: { accent: '#ffffff', lifetime: 700 },
  echo: { accent: '#ffffff', lifetime: 900 },
  ripple: { accent: '#ffffff', lifetime: 1300 },
  stars: { accent: '#ffe9a8', lifetime: 1300 },
  neon: { accent: '#ffffff', lifetime: 900 },
  flow: { accent: '#4ff0ff', lifetime: 1000 },
  laser: { accent: '#ffffff', lifetime: 900 },
  pixel: { accent: '#ffe14f', lifetime: 1100 },
  ribbon: { accent: '#ffd27f', lifetime: 1000 },
  lightpaint: { accent: '#ff4fd8', lifetime: 1200 },
  inkbleed: { accent: '#c8d8ff', lifetime: 1400 },
  sketch: { accent: '#9fb6d8', lifetime: 1000 },
  dust: { accent: '#fff3d6', lifetime: 1500 },
  vine: { accent: '#ff9ec7', lifetime: 1600 },
  firefly: { accent: '#fffbe0', lifetime: 1800 },
  flame: { accent: '#ffd36b', lifetime: 1100 },
  smoke: { accent: '#ffffff', lifetime: 1800 },
  bubble: { accent: '#ffffff', lifetime: 1600 },
  raindrop: { accent: '#ffffff', lifetime: 2400 },
  waterfilm: { accent: '#ffffff', lifetime: 2800 },
}

export interface BrushStyle {
  brush: BrushId
  color: string
  accent: string
  /** CSS 像素 */
  width: number
  /** 毫秒，0 表示松手立即清除 */
  lifetime: number
}

export interface TrailPoint {
  x: number
  y: number
  /** performance.now() 时间戳 */
  t: number
}

export interface Stroke {
  points: TrailPoint[]
  down: boolean
  /** 松手时刻；down 为 true 时无意义 */
  end: number
  style: BrushStyle
}

export const effectiveLifetime = (style: BrushStyle, reduced: boolean) =>
  reduced ? Math.min(style.lifetime, REDUCED_LIFETIME) : style.lifetime

/** 留痕全部消失的时刻之后，笔画可以丢弃 */
export function strokeAlive(stroke: Stroke, now: number, reduced = false) {
  if (stroke.down) return true
  const life = effectiveLifetime(stroke.style, reduced)
  return life > 0 && now - stroke.end < life * (1 + FADE_SWEEP)
}

/**
 * 浮层上的笔画栈：一笔正在画，加上最多 maxFading 笔松手后仍在消退的笔画。
 * 快速连续手势时，新一笔开始会把上一笔转入消退，而不是清屏。
 */
export class StrokeStack<T extends Stroke> {
  active: T | null = null
  fading: T[] = []

  constructor(private readonly maxFading = 1) {}

  begin(stroke: T, now: number, reduced: boolean) {
    this.end(now, reduced)
    this.active = stroke
  }

  /** 松手：留痕为 0 或没画出线的笔画直接丢弃，其余转入消退 */
  end(now: number, reduced: boolean) {
    const s = this.active
    this.active = null
    if (!s) return
    s.down = false
    s.end = now
    if (s.points.length > 1 && strokeAlive(s, now, reduced)) {
      this.fading.push(s)
      if (this.fading.length > this.maxFading) this.fading = this.fading.slice(-this.maxFading)
    }
  }

  /** 丢掉已消退完的笔画，按从旧到新返回仍可见的笔画 */
  visible(now: number, reduced: boolean): T[] {
    this.fading = this.fading.filter((s) => strokeAlive(s, now, reduced))
    return this.active ? [...this.fading, this.active] : this.fading
  }
}

/** 按住时整条可见；松手后从起点向笔尖依次淡出 */
export function fadeAlpha(down: boolean, end: number, now: number, life: number, u: number) {
  if (down) return 1
  if (life <= 0) return 0
  return Math.max(0, Math.min(1, 1 - (now - end + (1 - u) * FADE_SWEEP * life) / life))
}

/* ================= 颜色与随机 ================= */

type RGB = [number, number, number]
const WHITE: RGB = [255, 255, 255]
const BLACK: RGB = [0, 0, 0]
const TAU = Math.PI * 2

/** #RGB / #RGBA / #RRGGBB / #RRGGBBAA；其他写法退回 fallback */
export function parseHex(color: string, fallback: RGB = [77, 77, 255]): RGB {
  const m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color.trim())
  if (!m) return fallback
  let h = m[1]
  if (h.length <= 4) h = [...h.slice(0, 3)].map((c) => c + c).join('')
  const n = parseInt(h.slice(0, 6), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
const rgb = (c: RGB, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`
const lerp = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return s - Math.floor(s)
}
const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
/** 一维值噪声，0..1 */
const noise = (x: number) => {
  const i = Math.floor(x)
  const u = (x - i) * (x - i) * (3 - 2 * (x - i))
  return hash(i) * (1 - u) + hash(i + 1) * u
}
const easeOutBack = (t: number) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2

/* ================= 采样 ================= */

export interface Sample {
  x: number
  y: number
  tx: number
  ty: number
  nx: number
  ny: number
  t: number
  /** 沿笔画的距离 */
  d: number
  /** 0 = 起点，1 = 笔尖 */
  u: number
}

/** 按距离等距重采样，纹样间距和手速无关 */
export function resample(points: TrailPoint[], step: number): Sample[] {
  const out: Sample[] = []
  let dist = 0
  let next = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len = Math.hypot(dx, dy)
    if (!len) continue
    const tx = dx / len
    const ty = dy / len
    while (next <= dist + len) {
      const f = (next - dist) / len
      out.push({ x: a.x + dx * f, y: a.y + dy * f, tx, ty, nx: -ty, ny: tx, t: a.t + (b.t - a.t) * f, d: next, u: 0 })
      next += step
    }
    dist += len
  }
  const last = out.length - 1
  out.forEach((s, i) => (s.u = last > 0 ? i / last : 1))
  return out
}

/* ================= 绘制上下文 ================= */

interface Frame {
  S: Sample[]
  down: boolean
  /** 动画时钟；减少动态效果时冻结 */
  clock: number
  /** 松手后经过的毫秒，按住时为 -1 */
  released: number
  C: RGB
  Ac: RGB
  /** 线宽倍率 */
  m: number
  L: number
  reduced: boolean
  /** 采样点的不透明度（消退） */
  A: (s: Sample) => number
  /** 采样点画下后经过的毫秒；减少动态效果时为 0 */
  age: (s: Sample) => number
  /** 每个采样点附近的手速，像素/毫秒 */
  v: Float32Array
  /** 笔画总长 */
  D: number
}

type Ctx = CanvasRenderingContext2D

/** 沿采样点画折线；消退时分段设置透明度 */
function path(ctx: Ctx, f: Frame, opt: { w: number; col: string; a?: number; off?: (s: Sample) => number; chunk?: number }) {
  const { S } = f
  const a = opt.a ?? 1
  const chunk = opt.chunk ?? 5
  const P = (s: Sample): [number, number] => {
    const o = opt.off ? opt.off(s) : 0
    return [s.x + s.nx * o, s.y + s.ny * o]
  }
  ctx.lineWidth = opt.w
  ctx.strokeStyle = opt.col
  if (f.down) {
    ctx.globalAlpha = a
    ctx.beginPath()
    S.forEach((s, i) => {
      const [x, y] = P(s)
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)
    })
    ctx.stroke()
  } else {
    // 分段画时圆头会在接缝处重叠，半透明或 lighter 叠加下会出现亮点，改用平头
    const cap = ctx.lineCap
    ctx.lineCap = 'butt'
    for (let i = 0; i < S.length - 1; i += chunk) {
      const e = Math.min(S.length - 1, i + chunk)
      const al = f.A(S[(i + e) >> 1])
      if (al <= 0) continue
      ctx.globalAlpha = a * al
      ctx.beginPath()
      for (let j = i; j <= e; j++) {
        const [x, y] = P(S[j])
        j === i ? ctx.moveTo(x, y) : ctx.lineTo(x, y)
      }
      ctx.stroke()
    }
    ctx.lineCap = cap
  }
  ctx.globalAlpha = 1
}

function dot(ctx: Ctx, x: number, y: number, r: number, col: string) {
  ctx.fillStyle = col
  ctx.beginPath()
  ctx.arc(x, y, Math.max(0, r), 0, TAU)
  ctx.fill()
}

function glowDot(ctx: Ctx, x: number, y: number, r: number, col: RGB, a: number) {
  if (r <= 0 || a <= 0) return
  const g = ctx.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, rgb(col, a))
  g.addColorStop(1, rgb(col, 0))
  ctx.fillStyle = g
  ctx.fillRect(x - r, y - r, r * 2, r * 2)
}

function line(ctx: Ctx, x: number, y: number, X: number, Y: number) {
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(X, Y)
  ctx.stroke()
}

function star(ctx: Ctx, x: number, y: number, r: number, col: string) {
  ctx.fillStyle = col
  ctx.beginPath()
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4
    const d = i % 2 ? r * 0.25 : r
    ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d)
  }
  ctx.closePath()
  ctx.fill()
}

/**
 * 第一批笔刷的写法：逐段画，seg(宽度, 颜色, 本点偏移, 上一点偏移)。
 * n 是按 3px 计的纹样序号，wave 是沿笔画的正弦起伏。
 */
function segments(ctx: Ctx, f: Frame, fn: (s: Sample, n: number, wave: number, seg: (w: number, col: string, off?: number, old?: number) => void, prev: Sample & { wave: number }) => void) {
  let prev: (Sample & { wave: number }) | null = null
  for (const s of f.S) {
    const n = Math.round(s.d / 3)
    const wave = Math.sin(s.d * 0.14)
    const al = f.A(s)
    if (prev && al > 0) {
      const p = prev
      ctx.globalAlpha = al
      fn(s, n, wave, (w, col, off = 0, old = off) => {
        ctx.lineWidth = w * f.m
        ctx.strokeStyle = col
        line(ctx, p.x + p.nx * old, p.y + p.ny * old, s.x + s.nx * off, s.y + s.ny * off)
      }, p)
    }
    prev = { ...s, wave }
  }
  ctx.globalAlpha = 1
}

/** 透明度随采样点变化的折线 */
function poly(ctx: Ctx, f: Frame, opt: { w: number; col: string; alpha: (s: Sample) => number; off?: (s: Sample, i: number) => number; chunk?: number }) {
  const { S } = f
  const chunk = opt.chunk ?? 4
  const cap = ctx.lineCap
  ctx.lineCap = 'butt'
  ctx.lineWidth = opt.w
  ctx.strokeStyle = opt.col
  for (let i = 0; i < S.length - 1; i += chunk) {
    const e = Math.min(S.length - 1, i + chunk)
    const al = opt.alpha(S[(i + e) >> 1])
    if (al <= 0.003) continue
    ctx.globalAlpha = al
    ctx.beginPath()
    for (let j = i; j <= e; j++) {
      const s = S[j]
      const o = opt.off ? opt.off(s, j) : 0
      j === i ? ctx.moveTo(s.x + s.nx * o, s.y + s.ny * o) : ctx.lineTo(s.x + s.nx * o, s.y + s.ny * o)
    }
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  ctx.lineCap = cap
}

/** 变宽色带：整块多边形一次填充，没有分段接缝。消退靠收窄宽度而不是降低透明度 */
function ribbon(ctx: Ctx, S: Sample[], w: (s: Sample, i: number) => number, col: string, off?: (s: Sample, i: number) => number) {
  const n = S.length
  if (n < 2) return
  ctx.beginPath()
  for (let i = 0; i < n; i++) {
    const s = S[i]
    const h = w(s, i) / 2
    const o = off ? off(s, i) : 0
    i ? ctx.lineTo(s.x + s.nx * (o + h), s.y + s.ny * (o + h)) : ctx.moveTo(s.x + s.nx * (o + h), s.y + s.ny * (o + h))
  }
  for (let i = n - 1; i >= 0; i--) {
    const s = S[i]
    const h = w(s, i) / 2
    const o = off ? off(s, i) : 0
    ctx.lineTo(s.x + s.nx * (o - h), s.y + s.ny * (o - h))
  }
  ctx.closePath()
  ctx.fillStyle = col
  ctx.fill()
}

/* ---- 樱花 ---- */

/** 樱花瓣：根部在原点，沿 +x 伸出，尖端有缺口 */
function petalShape(ctx: Ctx, len: number) {
  const W = len * 0.46
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.bezierCurveTo(len * 0.28, -W * 1.1, len * 0.78, -W * 1.05, len, -W * 0.36)
  ctx.quadraticCurveTo(len * 0.92, -W * 0.06, len * 0.83, 0)
  ctx.quadraticCurveTo(len * 0.92, W * 0.06, len, W * 0.36)
  ctx.bezierCurveTo(len * 0.78, W * 1.05, len * 0.28, W * 1.1, 0, 0)
  ctx.closePath()
}

/** flip 是绕花瓣长轴翻转的余弦，负数时看到背面 */
function petal(ctx: Ctx, x: number, y: number, len: number, rot: number, flip: number, C: RGB, a: number) {
  if (a <= 0.01 || len <= 0.5) return
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(rot)
  ctx.scale(1, flip)
  const back = flip < 0
  const g = ctx.createLinearGradient(0, 0, len, 0)
  g.addColorStop(0, rgb(lerp(C, BLACK, back ? 0.14 : 0.02), a))
  g.addColorStop(0.5, rgb(lerp(C, WHITE, back ? 0.25 : 0.42), a))
  g.addColorStop(1, rgb(lerp(C, WHITE, back ? 0.45 : 0.74), a))
  petalShape(ctx, len)
  ctx.fillStyle = g
  ctx.fill()
  ctx.strokeStyle = rgb(lerp(C, BLACK, 0.1), 0.22 * a)
  ctx.lineWidth = 0.5
  line(ctx, len * 0.05, 0, len * 0.6, 0)
  ctx.restore()
}

/** 飘落花瓣的翻转量 */
function tumble(seed: number, age: number, rate = 1) {
  const c = Math.cos(age * (2 + 2.4 * hash(seed + 6)) * rate + seed * 7)
  return (c < 0 ? -1 : 1) * (0.18 + 0.82 * Math.abs(c))
}

/** 五瓣樱花；attached 返回 false 的花瓣已经脱落，不画在花上 */
function flower(ctx: Ctx, x: number, y: number, r: number, rot: number, f: Frame, a: number, attached: (k: number) => boolean) {
  const { C, Ac, m } = f
  for (let k = 0; k < 5; k++) if (attached(k)) petal(ctx, x, y, r, rot + (k * TAU) / 5, 1, C, a)
  ctx.strokeStyle = rgb(lerp(C, BLACK, 0.3), 0.7 * a)
  ctx.lineWidth = 0.6
  for (let k = 0; k < 7; k++) {
    const an = rot + k * 0.9 + 0.3
    const ex = x + Math.cos(an) * r * 0.42
    const ey = y + Math.sin(an) * r * 0.42
    line(ctx, x, y, ex, ey)
    dot(ctx, ex, ey, 0.8 * Math.max(0.8, m * 0.7), rgb(Ac, a))
  }
  dot(ctx, x, y, r * 0.14, rgb(lerp(C, BLACK, 0.3), a))
}

/* ---- 墨 ---- */

/** 毛笔宽度：慢处饱满、快处变细；起笔顿一下，笔尖收锋 */
function inkWidths(f: Frame, base = 2.2, gain = 6, press = 3, taper = 16) {
  const { S, v, m, D } = f
  const n = S.length
  let W = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const s = S[i]
    const w = base + gain * Math.exp(-v[i] * 0.9) + press * Math.exp(-s.d / (7 * m))
    W[i] = w * m * (0.2 + 0.8 * Math.sqrt(clamp01((D - s.d) / (taper * m))))
  }
  for (let p = 0; p < 3; p++) {
    const X = new Float32Array(n)
    for (let i = 0; i < n; i++) X[i] = (W[Math.max(0, i - 1)] + 2 * W[i] + W[Math.min(n - 1, i + 1)]) / 4
    W = X
  }
  return W
}

/* ---- 水 ---- */

function dropShape(ctx: Ctx, r: number, ry: number) {
  ctx.beginPath()
  if (ry <= r * 1.05) {
    ctx.ellipse(0, 0, r, ry, 0, 0, TAU)
    return
  }
  ctx.moveTo(0, -ry)
  ctx.bezierCurveTo(r * 0.55, -ry * 0.6, r, -r * 0.5, r, 0)
  ctx.arc(0, 0, r, 0, Math.PI)
  ctx.bezierCurveTo(-r, -r * 0.5, -r * 0.55, -ry * 0.6, 0, -ry)
  ctx.closePath()
}

/**
 * 玻璃上的水珠。浮层看不到背后的桌面，没法做真折射，
 * 用边缘偏暗、底部亮斑、左上镜面高光来表现：水珠把背后的光折走、再倒折到下方。
 * dir 是运动方向，stretch > 1 时拉成水滴，尾巴朝反方向；光照始终按屏幕左上方算。
 */
function waterDrop(ctx: Ctx, x: number, y: number, r: number, C: RGB, a: number, dir = Math.PI / 2, stretch = 1) {
  if (r <= 0.25 || a <= 0.01) return
  if (r < 1.5 && stretch <= 1.05) {
    dot(ctx, x, y + r * 0.25, r, `rgba(0,0,0,${0.3 * a})`)
    dot(ctx, x, y + r * 0.12, r * 0.72, rgb(lerp(C, WHITE, 0.45), 0.6 * a))
    dot(ctx, x - r * 0.3, y - r * 0.3, r * 0.34, `rgba(255,255,255,${0.9 * a})`)
    return
  }
  const th = dir - Math.PI / 2
  const c = Math.cos(th)
  const sn = Math.sin(th)
  // 屏幕方向换算到旋转后的局部坐标
  const local = (px: number, py: number): [number, number] => [px * c + py * sn, -px * sn + py * c]
  const ry = r * stretch
  ctx.save()
  ctx.translate(x, y + r * 0.16)
  ctx.rotate(th)
  dropShape(ctx, r * 1.07, ry * 1.07)
  ctx.fillStyle = `rgba(0,0,0,${0.3 * a})`
  ctx.fill()
  ctx.restore()
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(th)
  dropShape(ctx, r, ry)
  const [ux, uy] = local(0, -1)
  const g = ctx.createLinearGradient(ux * ry, uy * ry, -ux * r, -uy * r)
  g.addColorStop(0, `rgba(0,0,0,${0.3 * a})`)
  g.addColorStop(0.5, rgb(C, 0.12 * a))
  g.addColorStop(1, rgb(lerp(C, WHITE, 0.55), 0.8 * a))
  ctx.fillStyle = g
  ctx.fill()
  ctx.lineWidth = 0.6
  ctx.strokeStyle = `rgba(255,255,255,${0.22 * a})`
  ctx.stroke()
  const [hx, hy] = local(-r * 0.34, -r * 0.38)
  ctx.fillStyle = `rgba(255,255,255,${0.92 * a})`
  ctx.beginPath()
  ctx.ellipse(hx, hy, r * 0.27, r * 0.17, -0.6 - th, 0, TAU)
  ctx.fill()
  const [bx, by] = local(r * 0.1, r * 0.62)
  ctx.fillStyle = rgb(lerp(C, WHITE, 0.8), 0.45 * a)
  ctx.beginPath()
  ctx.ellipse(bx, by, r * 0.38, r * 0.13, -th, 0, TAU)
  ctx.fill()
  ctx.restore()
}

/** 水痕：暗边、水体、背光侧亮带、迎光侧高光四层，W 是每个采样点的宽度 */
function rivulet(ctx: Ctx, S: Sample[], W: ArrayLike<number>, C: RGB) {
  if (S.length < 2) return
  // 法线偏向右下（背光侧）的程度
  const k = (s: Sample) => s.nx * 0.6 + s.ny * 0.8
  ribbon(ctx, S, (_s, i) => W[i] * 1.3, 'rgba(0,0,0,0.24)', (s, i) => W[i] * 0.14 * k(s))
  ribbon(ctx, S, (_s, i) => W[i], rgb(lerp(C, WHITE, 0.25), 0.3))
  ribbon(ctx, S, (_s, i) => W[i] * 0.26, rgb(lerp(C, WHITE, 0.7), 0.55), (s, i) => W[i] * 0.3 * k(s))
  ribbon(ctx, S, (_s, i) => W[i] * 0.24, 'rgba(255,255,255,0.85)', (s, i) => -W[i] * 0.28 * k(s))
}

/** 顺玻璃滑下的水珠留下的细水痕 */
function dripTrail(ctx: Ctx, pts: [number, number][], C: RGB, w: number, a: number) {
  ctx.globalAlpha = a
  ctx.lineWidth = w
  ctx.strokeStyle = rgb(lerp(C, WHITE, 0.3), 0.35)
  ctx.beginPath()
  pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
  ctx.stroke()
  ctx.lineWidth = w * 0.35
  ctx.strokeStyle = 'rgba(255,255,255,0.6)'
  ctx.stroke()
  ctx.globalAlpha = 1
}

/* ---- 带状填充（彗星、刀光、飞白、余烬、电弧、残影） ---- */

const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

/** 折线噪声 0..1：相邻格点直线相连，电弧的锯齿用它 */
const zigzag = (x: number, seed: number) => {
  const i = Math.floor(x)
  const a = hash(i * 7.3 + seed)
  return a + (hash((i + 1) * 7.3 + seed) - a) * (x - i)
}

/**
 * 用当前 fillStyle 沿采样点填一条变宽带子：half 是半宽，off 是中心线沿法线的偏移。
 * 整条一次填充，宽度逐点变化也不会像逐段 stroke 那样在接缝处叠出圆珠。
 */
function band(ctx: Ctx, S: Sample[], half: (s: Sample, i: number) => number, off?: (s: Sample, i: number) => number) {
  const n = S.length
  if (n < 2) return
  ctx.beginPath()
  for (let i = 0; i < n; i++) {
    const s = S[i]
    const o = off ? off(s, i) : 0
    const h = half(s, i)
    i ? ctx.lineTo(s.x + s.nx * (o + h), s.y + s.ny * (o + h)) : ctx.moveTo(s.x + s.nx * (o + h), s.y + s.ny * (o + h))
  }
  for (let i = n - 1; i >= 0; i--) {
    const s = S[i]
    const o = off ? off(s, i) : 0
    const h = half(s, i)
    ctx.lineTo(s.x + s.nx * (o - h), s.y + s.ny * (o - h))
  }
  ctx.closePath()
  ctx.fill()
}

/* ================= 笔刷 ================= */

const BRUSHES: Record<BrushId, (ctx: Ctx, f: Frame) => void> = {
  solid(ctx, f) {
    path(ctx, f, { w: BASE_WIDTH * f.m, col: rgb(f.C), chunk: 8 })
  },

  comet(ctx, f) {
    // 笔尖是发光彗核；彗尾按画下后经过的时间收细，三层叠加发光；点缀色火花从彗核附近甩出、向后飘散熄灭
    const { S, C, Ac, m } = f
    const n = S.length
    const tip = S[n - 1]
    const heat = (s: Sample) => (f.reduced ? s.u ** 1.6 : Math.exp(-f.age(s) / 420))
    const H = (s: Sample) => (0.2 + 3.3 * heat(s)) * m * f.A(s)
    ctx.globalCompositeOperation = 'lighter'
    ctx.fillStyle = rgb(C, 0.14)
    band(ctx, S, (s) => H(s) * 2.8)
    ctx.fillStyle = rgb(C, 0.85)
    band(ctx, S, H)
    ctx.fillStyle = rgb(lerp(C, WHITE, 0.65), 0.8)
    band(ctx, S, (s) => H(s) * 0.4)
    if (!f.reduced) {
      for (let i = n - 1; i >= 1; i -= 2) {
        const s = S[i]
        const age = f.age(s)
        if (age > 700) break
        const seed = i * 3.71
        if (hash(seed) < 0.4) continue
        const p = age / (380 + 320 * hash(seed + 1))
        if (p >= 1) continue
        const spread = (hash(seed + 2) - 0.5) * 2 * (2 + 16 * p) * m
        const x = s.x + s.nx * spread - s.tx * p * 10 * m
        const y = s.y + s.ny * spread - s.ty * p * 10 * m
        const a = (1 - p) * f.A(s)
        glowDot(ctx, x, y, 4 * m, Ac, 0.35 * a)
        dot(ctx, x, y, (1.3 - 0.8 * p) * m, rgb(Ac, a))
      }
    }
    const head = f.down ? 1 : clamp01(1 - f.released / 260) * f.A(tip)
    if (head > 0) {
      glowDot(ctx, tip.x, tip.y, 16 * m, C, 0.45 * head)
      glowDot(ctx, tip.x, tip.y, 7 * m, lerp(C, Ac, 0.6), 0.9 * head)
      dot(ctx, tip.x, tip.y, 2 * m, rgb(Ac, head))
    }
  },

  blade(ctx, f) {
    // 月牙形刃身（一侧鼓一侧薄），两端按长度收尖；刃背亮面 + 点缀色刃口锋线；松手时一道白光扫过刃口
    const { S, C, Ac, m } = f
    const n = S.length
    const total = Math.max(1, S[n - 1].d)
    const W = 9 * m
    const prof = (s: Sample) => {
      const a = clamp01(s.d / Math.max(12 * m, total * 0.4))
      const b = clamp01((total - s.d) / Math.max(10 * m, total * 0.3))
      return Math.sin((a * Math.PI) / 2) * Math.sin((b * Math.PI) / 2) ** 0.7
    }
    const H = (s: Sample) => W * prof(s) * f.A(s)
    ctx.fillStyle = rgb(C, 0.2)
    band(ctx, S, (s) => H(s) * 0.9 + 1.4 * m * prof(s) * f.A(s), (s) => H(s) * 0.35)
    ctx.fillStyle = rgb(lerp(C, BLACK, 0.15))
    band(ctx, S, (s) => H(s) * 0.65, (s) => H(s) * 0.35)
    ctx.fillStyle = rgb(lerp(C, WHITE, 0.45), 0.9)
    band(ctx, S, (s) => H(s) * 0.28, (s) => H(s) * 0.55)
    ctx.fillStyle = rgb(Ac)
    band(ctx, S, (s) => 0.6 * m * prof(s) * f.A(s), (s) => H(s) * 0.97)
    if (f.down && !f.reduced) glowDot(ctx, S[n - 1].x, S[n - 1].y, 6 * m, Ac, 0.5)
    if (!f.reduced && f.released >= 0 && f.released < 320) {
      const pos = (f.released / 240) * 1.3 - 0.15
      ctx.globalCompositeOperation = 'lighter'
      ctx.fillStyle = rgb(WHITE, 0.9)
      band(ctx, S, (s) => (0.45 * H(s) + 0.8 * m * prof(s)) * Math.exp(-(((s.d / total - pos) / 0.07) ** 2)), (s) => H(s) * 0.75)
      if (pos >= 0 && pos <= 1) {
        const s = S[Math.round(pos * (n - 1))]
        const h = H(s) * 0.97
        glowDot(ctx, s.x + s.nx * h, s.y + s.ny * h, 12 * m, Ac, 0.8 * prof(s))
        star(ctx, s.x + s.nx * h, s.y + s.ny * h, 6 * m * prof(s), rgb(WHITE, 0.9))
      }
    }
  },

  drybrush(ctx, f) {
    // 笔速换算成按压力度，慢处浓、快处干；起笔顿笔、收笔出锋；7 根鬃丝按噪声各自断墨，越往后越干、边缘先断，留出飞白
    const { S, C, m, D } = f
    const P = f.v.map((v) => Math.max(0.5, Math.min(1.15, 1.25 - v * 0.45)))
    const W = (s: Sample, i: number) =>
      7.5 * m * P[i] * (1 + 0.6 * Math.exp(-s.d / (5 * m))) * Math.min(1, (D - s.d) / (16 * m) + 0.08) ** 0.6 * f.A(s)
    const gate = (s: Sample, i: number, k: number, bias: number) => {
      const thr = 0.12 + (clamp01(s.d / (260 * m)) * 0.5 + (1 - P[i]) * 0.7) * 0.75 + bias
      const nz = noise(s.d / (7 * m) + k * 17.3) * 0.7 + noise(s.d / (2.5 * m) + k * 5.1 + 3) * 0.3
      return smoothstep(thr - 0.1, thr + 0.1, nz)
    }
    ctx.fillStyle = rgb(C, 0.1)
    band(ctx, S, (s, i) => W(s, i) * 1.15)
    ctx.fillStyle = rgb(C, 0.9)
    band(ctx, S, (s, i) => W(s, i) * 0.3 * gate(s, i, 99, -0.25))
    const N = 7
    for (let k = 0; k < N; k++) {
      const o = (k / (N - 1) - 0.5) * 1.7 + (hash(k * 7.1) - 0.5) * 0.2
      const wk = 0.22 + 0.12 * hash(k * 3.3)
      ctx.fillStyle = rgb(lerp(C, BLACK, 0.15 * hash(k)), 0.78 + 0.2 * hash(k * 5.5))
      band(ctx, S, (s, i) => W(s, i) * wk * gate(s, i, k, Math.abs(o) * 0.25), (s, i) => W(s, i) * o * 0.55)
    }
  },


  ember(ctx, f) {
    // 笔迹按冷却时间变色：点缀色白热 → 主色 → 焦黑红，热的部分带辉光；火星拖着短尾上浮、减速、闪烁、冷却熄灭
    const { S, C, Ac, m, clock } = f
    const n = S.length
    const tip = S[n - 1]
    const heat = (s: Sample) => (f.reduced ? 0.3 + 0.7 * s.u ** 2 : Math.exp(-f.age(s) / 600))
    const cool = lerp(C, BLACK, 0.6)
    const col = (h: number) => (h > 0.6 ? lerp(C, Ac, (h - 0.6) / 0.4) : lerp(cool, C, h / 0.6))
    // 颜色沿线变化，按 4 段一块填充，块之间重叠一个采样点；不透明，所以重叠处看不出接缝
    for (let i = 0; i < n - 1; i += 3) {
      const e = Math.min(n - 1, i + 4)
      const mid = S[(i + e) >> 1]
      const flick = f.reduced ? 1 : 0.88 + 0.12 * Math.sin(clock * 0.012 + mid.d * 0.3)
      ctx.fillStyle = rgb(col(heat(mid) * flick))
      band(ctx, S.slice(i, e + 1), (s) => (0.7 + 1.1 * heat(s)) * m * f.A(s))
    }
    ctx.globalCompositeOperation = 'lighter'
    for (let i = 0; i < n; i += 3) {
      const s = S[i]
      const h = heat(s)
      const a = f.A(s)
      if (h < 0.08 || a <= 0) continue
      glowDot(ctx, s.x, s.y, (4 + 8 * h) * m, lerp(C, Ac, h * 0.5), 0.28 * h * a)
    }
    if (!f.reduced) {
      for (let i = 0; i < n; i += 2) {
        const s = S[i]
        const seed = i * 2.31
        if (hash(seed) < 0.5) continue
        const life = 550 + 650 * hash(seed + 1)
        const age = f.age(s)
        if (age >= life) continue
        const p = age / life
        const pos = (t: number): [number, number] => [
          s.x + ((hash(seed + 2) - 0.5) * 26 * t + Math.sin(t * 9 + seed * 7) * 2.5 * Math.min(1, t * 4)) * m,
          s.y - ((30 + 40 * hash(seed + 3)) * t - 16 * t * t) * m,
        ]
        const [x, y] = pos(age / 1000)
        const [px, py] = pos(Math.max(0, age / 1000 - 0.04))
        const blink = 0.6 + 0.4 * hash(seed + Math.floor(clock / 70))
        const a = (1 - p * p) * blink * Math.sqrt(f.A(s))
        const c = lerp(Ac, C, p)
        ctx.strokeStyle = rgb(c, a)
        ctx.lineWidth = (1.5 - p) * m
        line(ctx, px, py, x, y)
        glowDot(ctx, x, y, 4 * m, c, 0.4 * a)
      }
    }
    if (f.down) glowDot(ctx, tip.x, tip.y, 10 * m, Ac, 0.6)
  },

  lightning(ctx, f) {
    // 大小两层锯齿叠加、两端收拢；放电间隔不规则，重新放电时先亮一下；分叉会再分叉；
    // 笔尖电光球加放射火花；松手先白闪，之后断续闪烁着熄灭
    const { S, C, Ac, m, clock } = f

    const n = S.length
    const tip = S[n - 1]
    const STEP = 40
    const step = Math.floor(clock / STEP)
    let shape = 0
    if (!f.reduced) {
      shape = step - 8
      for (let k = 0; k < 8; k++) {
        if (hash((step - k) * 1.37) < 0.45) {
          shape = step - k
          break
        }
      }
    }
    let flash = f.reduced ? 0.85 : 0.7 + 0.3 * Math.max(0, 1 - (clock - shape * STEP) / 90)
    if (!f.reduced && f.released > 140 && hash(step * 3.17) < (f.released / Math.max(1, f.L)) * 1.2) flash *= 0.2
    const env = (s: Sample) => Math.min(1, s.d / (8 * m) + 0.15) * Math.min(1, (tip.d - s.d) / (10 * m) + 0.25)
    const J = (s: Sample) =>
      ((zigzag(s.d / (16 * m), shape * 13.1) - 0.5) * 14 + (zigzag(s.d / (5 * m), shape * 29.7 + 5) - 0.5) * 5) * m * env(s)
    ctx.globalCompositeOperation = 'lighter'
    path(ctx, f, { w: 16 * m, col: rgb(C, 0.06), a: flash, off: J, chunk: 8 })
    path(ctx, f, { w: 6 * m, col: rgb(C, 0.2), a: flash, off: J })
    path(ctx, f, { w: 2.4 * m, col: rgb(C, 0.95), a: flash, off: J })
    path(ctx, f, { w: m, col: rgb(Ac), a: flash, off: J })
    const fork = (x: number, y: number, ang: number, len: number, segs: number, sd: number, w: number, al: number) => {
      const pts: [number, number][] = [[x, y]]
      for (let k = 0; k < segs; k++) {
        ang += (hash(sd + k * 9.1) - 0.5) * 1.2
        x += Math.cos(ang) * len
        y += Math.sin(ang) * len
        len *= 0.8
        pts.push([x, y])
      }
      for (const [lw, c] of [[w * 2.6, rgb(C, 0.25)], [w, rgb(C, 0.9)], [w * 0.45, rgb(Ac)]] as const) {
        ctx.globalAlpha = al
        ctx.lineWidth = lw
        ctx.strokeStyle = c
        ctx.beginPath()
        pts.forEach(([px, py], j) => (j ? ctx.lineTo(px, py) : ctx.moveTo(px, py)))
        ctx.stroke()
      }
      return { pts, ang }
    }
    for (let i = 5; i < n - 3; i += 6) {
      const s = S[i]
      const sd = i * 3.3 + shape * 1.7
      if (hash(sd) > 0.3) continue
      const al = f.A(s) * flash
      if (al <= 0) continue
      const side = hash(sd + 1) < 0.5 ? -1 : 1
      const ang = Math.atan2(s.ny * side + s.ty * 0.8, s.nx * side + s.tx * 0.8)
      const b = fork(s.x + s.nx * J(s), s.y + s.ny * J(s), ang, (7 + 6 * hash(sd + 2)) * m, 5, sd, 1.4 * m, al)
      if (hash(sd + 5) < 0.45) fork(b.pts[2][0], b.pts[2][1], b.ang + side * 0.7, 5 * m, 3, sd + 50, 0.9 * m, al * 0.8)
    }
    ctx.globalAlpha = 1
    if (f.down && !f.reduced) {
      glowDot(ctx, tip.x, tip.y, 18 * m, C, 0.35 * flash)
      glowDot(ctx, tip.x, tip.y, 7 * m, Ac, 0.8)
      ctx.lineWidth = 1.1 * m
      for (let j = 0; j < 8; j++) {
        const c = clock / 200 + hash(j)
        const p = c % 1
        const a = hash(j * 9.1 + Math.floor(c)) * TAU
        const d0 = (3 + p * 22) * m
        const d1 = Math.max(0, d0 - 5 * m)
        ctx.strokeStyle = rgb(Ac, 1 - p)
        line(ctx, tip.x + Math.cos(a) * d1, tip.y + Math.sin(a) * d1, tip.x + Math.cos(a) * d0, tip.y + Math.sin(a) * d0)
      }
    }
    if (f.released >= 0 && f.released < 140 && !f.reduced) {
      path(ctx, f, { w: 5 * m, col: rgb(Ac, 0.7), a: 1 - f.released / 140, off: J })
    }
  },

  echo(ctx, f) {
    // 两道残影在时间上落后主线 80ms / 160ms，沿法线错位并轻微起伏，颜色从主色过渡到点缀色、越旧越淡；
    // 残影头部有小圆点像在追赶；松手后残影追上笔尖并向外散开
    const { S, C, Ac, m, clock } = f
    const n = S.length
    const spread = f.down ? 1 : 1 + 1.4 * clamp01(f.released / Math.max(1, f.L))
    const ghosts = [
      { lag: 160, off: 13, w: 1.3, a: 0.4, c: 0.9 },
      { lag: 80, off: 6.5, w: 1.6, a: 0.62, c: 0.45 },
    ]
    for (const g of ghosts) {
      let cut = n
      if (!f.reduced) while (cut > 0 && f.age(S[cut - 1]) < g.lag) cut--
      const G = S.slice(0, cut)
      if (G.length < 2) continue
      const O = (s: Sample) => g.off * m * spread * (1 + 0.25 * Math.sin(s.d * 0.045 - clock * 0.004 + g.off))
      const c = rgb(lerp(C, Ac, g.c))
      ctx.globalAlpha = g.a
      ctx.fillStyle = c
      band(ctx, G, (s) => g.w * m * f.A(s), O)
      const e = G[G.length - 1]
      const o = O(e)
      dot(ctx, e.x + e.nx * o, e.y + e.ny * o, g.w * m * 1.7 * f.A(e), c)
    }
    ctx.globalAlpha = 1
    ctx.fillStyle = rgb(C)
    band(ctx, S, (s) => 1.7 * m * f.A(s))
    dot(ctx, S[0].x, S[0].y, 1.7 * m * f.A(S[0]), rgb(C))
    dot(ctx, S[n - 1].x, S[n - 1].y, 1.7 * m * f.A(S[n - 1]), rgb(C))
    ctx.fillStyle = rgb(lerp(C, WHITE, 0.55))
    band(ctx, S, (s) => 0.55 * m * f.A(s))
  },

  ripple(ctx, f) {
    segments(ctx, f, (s, n, _w, seg) => {
      seg(1.5, rgb(f.C))
      if (n % 9) return
      ctx.lineWidth = 1
      ctx.strokeStyle = rgb(f.C)
      ctx.beginPath()
      ctx.arc(s.x, s.y, (3 + (f.reduced ? n % 5 : f.age(s) * 0.022)) * f.m, 0, TAU)
      ctx.stroke()
    })
  },

  stars(ctx, f) {
    const { m } = f
    segments(ctx, f, (s, n, wave, seg) => {
      seg(1, rgb(f.C))
      if (n % 5 === 0) star(ctx, s.x + s.nx * wave * 9, s.y + s.ny * wave * 9, (2 + (n % 4)) * Math.max(0.7, m * 0.8), rgb(n % 10 ? f.C : f.Ac))
    })
  },

  neon(ctx, f) {
    const { clock, C, Ac, m } = f
    let flicker = 1
    if (!f.reduced) {
      if (f.down) flicker = hash(Math.floor(clock / 70)) < 0.06 ? 0.55 : 1
      else if (f.released < 340) flicker = hash(Math.floor(clock / 45) * 1.3) < 0.5 ? 0.15 : 1
    }
    ctx.globalCompositeOperation = 'lighter'
    path(ctx, f, { w: 18 * m, col: rgb(C, 0.06), a: flicker })
    path(ctx, f, { w: 10 * m, col: rgb(C, 0.14), a: flicker })
    path(ctx, f, { w: 4 * m, col: rgb(C, 0.95), a: flicker })
    path(ctx, f, { w: 1.4 * m, col: rgb(Ac, 0.95), a: flicker })
  },

  flow(ctx, f) {
    const { S, clock, C, Ac, m } = f
    ctx.lineCap = 'butt'
    const pos = ((clock * 0.0007) % 1.5) - 0.25
    for (let i = 1; i < S.length; i++) {
      const s = S[i]
      const al = f.A(s)
      if (al <= 0) continue
      const t = 0.5 + 0.5 * Math.sin(s.d * 0.035 - clock * 0.006)
      const band = Math.exp(-(((s.u - pos) / 0.09) ** 2))
      ctx.globalAlpha = al
      ctx.strokeStyle = rgb(lerp(lerp(C, Ac, t), WHITE, band * 0.75))
      ctx.lineWidth = (3 + 4 * band) * m
      line(ctx, S[i - 1].x, S[i - 1].y, s.x, s.y)
    }
    ctx.globalAlpha = 1
  },

  laser(ctx, f) {
    const { S, clock, C, Ac, m } = f
    path(ctx, f, { w: 1.2 * m, col: rgb(C) })
    ctx.setLineDash([6 * m, 10 * m])
    ctx.lineDashOffset = -clock * 0.06
    path(ctx, f, { w: 2.4 * m, col: rgb(Ac, 0.85), chunk: 40 })
    ctx.setLineDash([])
    ctx.lineWidth = 1
    ctx.strokeStyle = rgb(C)
    for (let i = 0; i < S.length; i += 6) {
      const s = S[i]
      const al = f.A(s)
      if (al <= 0) continue
      const l = (i % 30 ? 3 : 7) * m
      ctx.globalAlpha = al * 0.7
      line(ctx, s.x + s.nx * 4 * m, s.y + s.ny * 4 * m, s.x + s.nx * (4 * m + l), s.y + s.ny * (4 * m + l))
    }
    const s0 = S[0]
    const tip = S[S.length - 1]
    const q = 7 * m
    ctx.globalAlpha = f.A(s0)
    ctx.beginPath()
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      ctx.moveTo(s0.x + sx * q, s0.y + sy * q * 0.4)
      ctx.lineTo(s0.x + sx * q, s0.y + sy * q)
      ctx.lineTo(s0.x + sx * q * 0.4, s0.y + sy * q)
    }
    ctx.stroke()
    ctx.globalAlpha = f.A(tip)
    ctx.save()
    ctx.translate(tip.x, tip.y)
    ctx.rotate(clock * 0.003)
    ctx.beginPath()
    ctx.arc(0, 0, 9 * m, 0, TAU)
    for (let k = 0; k < 4; k++) {
      const a = (k * TAU) / 4
      ctx.moveTo(Math.cos(a) * 6 * m, Math.sin(a) * 6 * m)
      ctx.lineTo(Math.cos(a) * 13 * m, Math.sin(a) * 13 * m)
    }
    ctx.stroke()
    ctx.restore()
    ctx.fillStyle = rgb(Ac, 0.85)
    ctx.font = '10px Consolas, Menlo, monospace'
    ctx.fillText(`${tip.x | 0},${tip.y | 0}`, tip.x + 15 * m, tip.y - 11 * m)
    ctx.globalAlpha = 1
  },

  pixel(ctx, f) {
    const { S, clock, C, Ac, m, L } = f
    const g = Math.max(4, Math.round(6 * m))
    const cells = new Map<string, { cx: number; cy: number; s: Sample; i: number }>()
    for (const s of S) {
      const cx = Math.floor(s.x / g)
      const cy = Math.floor(s.y / g)
      const k = cx + ',' + cy
      if (!cells.has(k)) cells.set(k, { cx, cy, s, i: cells.size })
    }
    const tones = [C, Ac, lerp(C, Ac, 0.5)]
    for (const c of cells.values()) {
      const seed = c.cx * 13.1 + c.cy * 7.7
      if (!f.down) {
        const die = L * (0.1 + 0.85 * hash(seed))
        if (f.released > die) continue
        if (!f.reduced && die - f.released < 160 && Math.floor(clock / 55) % 2) continue
      }
      const pop = f.reduced ? 1 : clamp01(f.age(c.s) / 140)
      const size = (g - 1) * (pop < 1 ? 1.35 - 0.35 * pop : 1)
      const o = (g - size) / 2
      ctx.fillStyle = rgb(tones[Math.floor(c.i / 3) % 3])
      ctx.fillRect(c.cx * g + o, c.cy * g + o, size, size)
    }
    const tip = S[S.length - 1]
    if (f.down && !f.reduced && Math.floor(clock / 90) % 2) {
      ctx.fillStyle = rgb(WHITE)
      const cx = Math.floor(tip.x / g) * g
      const cy = Math.floor(tip.y / g) * g
      for (const [dx, dy] of [[0, -2], [0, 2], [-2, 0], [2, 0]]) ctx.fillRect(cx + dx * g + 1, cy + dy * g + 1, g - 2, g - 2)
    }
  },

  ribbon(ctx, f) {
    const { S, clock, C, Ac, m } = f
    const ang = (s: Sample) => s.d * 0.045 - clock * 0.0025
    // 消退时丝带从起点开始收窄，而不是逐段变透明，避免半透明分段叠出接缝
    const H = (s: Sample) => 8 * m * Math.cos(ang(s)) * f.A(s)
    let run: Sample[] = []
    let sign = 0
    const flush = () => {
      if (run.length < 2) return
      const face = sign > 0 ? C : Ac
      ctx.beginPath()
      run.forEach((s, i) => {
        const h = H(s)
        i ? ctx.lineTo(s.x + s.nx * h, s.y + s.ny * h) : ctx.moveTo(s.x + s.nx * h, s.y + s.ny * h)
      })
      for (let i = run.length - 1; i >= 0; i--) {
        const s = run[i]
        const h = H(s)
        ctx.lineTo(s.x - s.nx * h, s.y - s.ny * h)
      }
      ctx.closePath()
      ctx.fillStyle = rgb(face)
      ctx.fill()
      ctx.strokeStyle = rgb(lerp(face, BLACK, 0.35))
      ctx.lineWidth = 0.8
      ctx.stroke()
      ctx.strokeStyle = rgb(lerp(face, WHITE, 0.6), 0.55)
      ctx.lineWidth = 1.3 * m
      ctx.beginPath()
      run.forEach((s, i) => {
        const h = H(s) * 0.35
        i ? ctx.lineTo(s.x + s.nx * h, s.y + s.ny * h) : ctx.moveTo(s.x + s.nx * h, s.y + s.ny * h)
      })
      ctx.stroke()
    }
    // 按正反面分段填充成整块多边形，避免逐段色带
    for (const s of S) {
      if (f.A(s) <= 0.02) continue
      const sg = Math.cos(ang(s)) >= 0 ? 1 : -1
      if (run.length && sg !== sign) {
        flush()
        run = [run[run.length - 1]]
      }
      sign = sg
      run.push(s)
    }
    flush()
  },

  lightpaint(ctx, f) {
    const { S, clock, C, Ac, m } = f
    ctx.globalCompositeOperation = 'lighter'
    for (let k = 0; k < 5; k++) {
      const ph = k * 1.7
      path(ctx, f, {
        w: 1 * m,
        col: rgb(lerp(C, Ac, k / 4), 0.8),
        off: (s) => Math.sin(s.d * 0.028 + ph + clock * 0.0012) * (2 + k * 1.5) * m * (0.35 + 0.65 * Math.sin(s.u * Math.PI)),
      })
    }
    const tip = S[S.length - 1]
    if (f.down) glowDot(ctx, tip.x, tip.y, 12 * m, lerp(C, WHITE, 0.5), 0.7)
  },

  inkbleed(ctx, f) {
    const { S, C, Ac, m } = f
    ctx.fillStyle = rgb(C)
    for (let i = 0; i < S.length; i += 2) {
      const s = S[i]
      const al = f.A(s)
      if (al <= 0) continue
      const grow = 1 + 0.9 * (1 - Math.exp(-f.age(s) / 600))
      const seed = i * 1.37
      const r = (3.5 + 3 * hash(seed)) * m * grow
      const jitter = (hash(seed + 0.5) - 0.5) * 5 * m
      const ox = s.x + s.nx * jitter
      const oy = s.y + s.ny * jitter
      ctx.globalAlpha = al * 0.13
      ctx.beginPath()
      for (let k = 0; k < 9; k++) {
        const a = (k / 9) * TAU
        const rr = r * (0.72 + 0.56 * hash(seed + k * 3.1))
        const x = ox + Math.cos(a) * rr
        const y = oy + Math.sin(a) * rr
        k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)
      }
      ctx.closePath()
      ctx.fill()
    }
    path(ctx, f, { w: 1.3 * m, col: rgb(lerp(C, BLACK, 0.1)), a: 0.75 })
    ctx.fillStyle = rgb(Ac)
    for (let i = 3; i < S.length; i += 7) {
      const s = S[i]
      const al = f.A(s)
      if (al <= 0) continue
      ctx.globalAlpha = al * 0.6
      dot(ctx, s.x + s.nx * (hash(i) - 0.5) * 9 * m, s.y + s.ny * (hash(i) - 0.5) * 9 * m, 0.9 * m, rgb(Ac))
    }
    ctx.globalAlpha = 1
  },

  sketch(ctx, f) {
    const { S, clock, C, Ac, m } = f
    // 线条每 120ms 换一次抖动，像手绘动画的线条“沸腾”
    const boil = f.reduced ? 0 : Math.floor(clock / 120) * 31
    for (let k = 0; k < 3; k++) {
      path(ctx, f, {
        w: (1.6 - k * 0.35) * m,
        col: rgb(C, 0.8),
        off: (s) => {
          const q = s.d / 14
          const i = Math.floor(q)
          const a = hash(i * 5.1 + k * 17 + boil)
          const b = hash((i + 1) * 5.1 + k * 17 + boil)
          return (a + (b - a) * (q - i) - 0.5) * 3.4 * m + (k - 1) * 0.9 * m
        },
      })
    }
    ctx.strokeStyle = rgb(Ac)
    ctx.lineWidth = 1.1 * m
    for (let i = 0; i < S.length; i += 4) {
      const s = S[i]
      const al = f.A(s)
      if (al <= 0 || hash(i + boil * 0.01) < 0.15) continue
      const l = 6.5 * m
      ctx.globalAlpha = al * 0.7
      line(ctx, s.x - l * 0.7, s.y + l * 0.7 + 2 * m, s.x + l * 0.7, s.y - l * 0.7 + 2 * m)
    }
    ctx.globalAlpha = 1
  },

  dust(ctx, f) {
    const { S, C, Ac, m, L } = f
    if (f.reduced) {
      path(ctx, f, { w: 3 * m, col: rgb(C) })
      return
    }
    ctx.strokeStyle = rgb(C)
    ctx.lineWidth = 3 * m
    // 松手后从起点开始碎成沙粒，被风吹散
    for (let i = 1; i < S.length; i++) {
      const s = S[i]
      const local = f.released - s.u * 0.45 * L
      if (f.down || local < 0) {
        ctx.globalAlpha = 1
        line(ctx, S[i - 1].x, S[i - 1].y, s.x, s.y)
        continue
      }
      const p = local / (L * 0.55)
      if (p >= 1) continue
      const ease = 1 - (1 - p) ** 2
      for (let k = 0; k < 3; k++) {
        const sd = i * 3.7 + k * 1.9
        const x = s.x + ((hash(sd) - 0.25) * 36 + Math.sin(p * 5 + sd) * 3) * m * ease
        const y = s.y + (-(6 + 26 * hash(sd + 2)) * ease + (k - 1)) * m
        ctx.globalAlpha = 1 - p
        ctx.fillStyle = rgb(k ? C : Ac)
        ctx.fillRect(x, y, 1.7 * m, 1.7 * m)
      }
    }
    ctx.globalAlpha = 1
  },

  vine(ctx, f) {
    const { S, C, Ac, m } = f
    path(ctx, f, { w: 2 * m, col: rgb(lerp(C, BLACK, 0.15)), off: (s) => Math.sin(s.d * 0.08) * 2 * m })
    for (let i = 4; i < S.length; i += 6) {
      const s = S[i]
      const al = f.A(s)
      if (al <= 0) continue
      const grown = f.reduced ? 1 : clamp01(f.age(s) / 550)
      const ease = 1 - (1 - grown) ** 3
      const side = Math.floor(i / 6) % 2 ? 1 : -1
      const seed = i * 1.3
      const base = Math.atan2(s.ny * side - s.ty * 0.5, s.nx * side - s.tx * 0.5)
      ctx.globalAlpha = al
      if (hash(seed) < 0.4) {
        // 卷须
        ctx.strokeStyle = rgb(C)
        ctx.lineWidth = m
        ctx.beginPath()
        let x = s.x
        let y = s.y
        let a = base
        ctx.moveTo(x, y)
        for (let k = 0; k < 12; k++) {
          a += side * 0.04 * k * ease
          x += Math.cos(a) * 1.6 * m * ease
          y += Math.sin(a) * 1.6 * m * ease
          ctx.lineTo(x, y)
        }
        ctx.stroke()
      } else if (ease > 0) {
        // 叶片
        ctx.save()
        ctx.translate(s.x, s.y)
        ctx.rotate(base)
        ctx.scale(ease, ease)
        ctx.fillStyle = rgb(lerp(C, WHITE, 0.12))
        ctx.beginPath()
        ctx.moveTo(0, 0)
        ctx.quadraticCurveTo(5 * m, -4.5 * m, 12 * m, 0)
        ctx.quadraticCurveTo(5 * m, 4.5 * m, 0, 0)
        ctx.fill()
        ctx.strokeStyle = rgb(lerp(C, BLACK, 0.3))
        ctx.lineWidth = 0.6
        line(ctx, 0, 0, 10 * m, 0)
        ctx.restore()
      }
      if (hash(seed + 5) < 0.16) {
        const bloom = f.reduced ? 1 : clamp01((f.age(s) - 450) / 400)
        if (bloom > 0) {
          const fx = s.x - s.nx * side * 6 * m
          const fy = s.y - s.ny * side * 6 * m
          for (let k = 0; k < 5; k++) {
            const a = (k * TAU) / 5 + seed
            dot(ctx, fx + Math.cos(a) * 2.6 * m * bloom, fy + Math.sin(a) * 2.6 * m * bloom, 2 * m * bloom, rgb(Ac))
          }
          dot(ctx, fx, fy, 1.3 * m * bloom, '#ffe27a')
        }
      }
    }
    ctx.globalAlpha = 1
  },

  firefly(ctx, f) {
    const { S, C, Ac, m } = f
    path(ctx, f, { w: m, col: rgb(C, 0.35) })
    ctx.globalCompositeOperation = 'lighter'
    for (let i = 0; i < S.length; i += 5) {
      const s = S[i]
      const seed = i * 2.13
      // 萤火虫比线条消失得晚
      const al = Math.sqrt(f.A(s))
      if (al <= 0) continue
      const age = f.age(s) / 1000
      const x = s.x + (Math.sin(age * 1.6 + seed * 6) * 10 + (hash(seed) - 0.5) * 26 * age) * m
      const y = s.y + (Math.cos(age * 1.3 + seed * 4) * 7 - (8 + 14 * hash(seed + 1)) * age) * m
      const blink = f.reduced ? 0.8 : 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(age * 5.5 + seed * 9)) ** 2
      glowDot(ctx, x, y, 8 * m, C, 0.5 * blink * al)
      dot(ctx, x, y, 1.3 * m, rgb(Ac, blink * al))
    }
  },

  flame(ctx, f) {
    const { S, clock, C, Ac, m } = f
    ctx.globalCompositeOperation = 'lighter'
    path(ctx, f, { w: 2 * m, col: rgb(Ac, 0.5) })
    for (let i = 0; i < S.length; i += 3) {
      const s = S[i]
      const al = f.A(s)
      if (al <= 0) continue
      const seed = i * 1.11
      // 笔尖附近火最旺，往后收成余火
      const life = 0.4 + 0.6 * Math.max(0, 1 - f.age(s) / 900)
      const flick = f.reduced ? 1 : 0.75 + 0.25 * Math.sin(clock * 0.025 + seed * 13) + 0.15 * Math.sin(clock * 0.041 + seed * 5)
      const h = (14 + 16 * hash(seed)) * m * life * flick
      const w = (3.5 + 2 * hash(seed + 1)) * m
      const sway = f.reduced ? 0 : Math.sin(clock * 0.01 + seed * 3) * h * 0.25
      const { x, y } = s
      const g = ctx.createLinearGradient(x, y, x + sway, y - h)
      g.addColorStop(0, rgb(Ac, 0.85 * al))
      g.addColorStop(0.35, rgb(C, 0.6 * al))
      g.addColorStop(1, rgb(C, 0))
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.moveTo(x - w, y)
      ctx.quadraticCurveTo(x - w * 0.9, y - h * 0.5, x + sway, y - h)
      ctx.quadraticCurveTo(x + w * 0.9, y - h * 0.5, x + w, y)
      ctx.quadraticCurveTo(x, y + w * 1.1, x - w, y)
      ctx.fill()
    }
  },

  smoke(ctx, f) {
    const { S, C, m } = f
    path(ctx, f, { w: 2 * m, col: rgb(C, 0.6) })
    for (let i = 0; i < S.length; i += 2) {
      const s = S[i]
      const al = f.A(s)
      if (al <= 0) continue
      const age = f.age(s) / 1000
      const a = al * 0.42 * Math.max(0, 1 - age / 2.4)
      if (a <= 0) continue
      const seed = i * 0.77
      const x = s.x + (Math.sin(age * 2 + seed) * 6 * age + (hash(seed) - 0.5) * 12 * age) * m
      const y = s.y - (10 + 12 * hash(seed + 1)) * age * m
      const r = (3 + 10 * age) * m * (0.7 + 0.6 * hash(seed + 2))
      glowDot(ctx, x, y, r, C, a)
    }
  },

  bubble(ctx, f) {
    const { S, C, Ac, m } = f
    path(ctx, f, { w: m, col: rgb(C, 0.3) })
    ctx.lineWidth = m
    for (let i = 0; i < S.length; i += 5) {
      const seed = i * 1.9
      if (hash(seed) < 0.3) continue
      const s = S[i]
      const al = f.A(s)
      if (al <= 0) continue
      const age = f.age(s) / 1000
      const span = 0.9 + 1.2 * hash(seed + 1)
      const p = age / span
      if (p > 1.18) continue
      const x = s.x + Math.sin(age * 4 + seed) * 4 * m
      const y = s.y - age * (14 + 10 * hash(seed + 2)) * m
      const r = (2.5 + 3.5 * hash(seed + 3)) * m * (0.6 + 0.4 * clamp01(age * 3) + (f.reduced ? 0.4 : 0))
      ctx.globalAlpha = al
      if (p < 1) {
        ctx.fillStyle = rgb(C, 0.12)
        ctx.strokeStyle = rgb(C, 0.9)
        ctx.beginPath()
        ctx.arc(x, y, r, 0, TAU)
        ctx.fill()
        ctx.stroke()
        ctx.strokeStyle = rgb(Ac, 0.9)
        ctx.beginPath()
        ctx.arc(x, y, r * 0.62, -2.4, -1.5)
        ctx.stroke()
      } else {
        // 破裂
        const q = (p - 1) / 0.18
        ctx.globalAlpha = al * (1 - q)
        ctx.strokeStyle = rgb(C)
        ctx.beginPath()
        for (let k = 0; k < 6; k++) {
          const a = (k * TAU) / 6 + seed
          ctx.moveTo(x + Math.cos(a) * r * (1 + q * 0.5), y + Math.sin(a) * r * (1 + q * 0.5))
          ctx.lineTo(x + Math.cos(a) * r * (1.4 + q * 0.8), y + Math.sin(a) * r * (1.4 + q * 0.8))
        }
        ctx.stroke()
      }
    }
    ctx.globalAlpha = 1
  },

  /** 樱枝：笔迹长成有节的枝条，枝头开花或长花苞，松手后花瓣一片片脱落 */
  branch(ctx, f) {
    const { S, C, m, L } = f
    const bark = lerp([92, 58, 52], C, 0.12)
    const wob = (s: Sample) => (noise(s.d / 38) - 0.5) * 5 * m
    // 先画的部分随时间长粗；消退时变细而不是变透明，避免分段接缝
    ribbon(ctx, S, (s) => {
      const g = f.reduced ? 1 : clamp01(f.age(s) / 700)
      return (0.9 + 2.4 * (0.35 + 0.65 * g) * (1 - 0.55 * s.u)) * m * f.A(s) ** 0.7
    }, rgb(bark), wob)
    for (let i = 6; i < S.length - 2; i += 9) {
      const s = S[i]
      const al = f.A(s)
      if (al <= 0) continue
      const seed = i * 2.17
      const age = f.age(s)
      const grown = f.reduced ? 1 : clamp01(age / 500)
      const side = hash(seed) < 0.5 ? -1 : 1
      const o = wob(s)
      const bx = s.x + s.nx * o
      const by = s.y + s.ny * o
      const ang = Math.atan2(s.ny * side + s.ty * 0.9, s.nx * side + s.tx * 0.9)
      const len = (6 + 9 * hash(seed + 1)) * m * (1 - (1 - grown) ** 3)
      const ex = bx + Math.cos(ang) * len
      const ey = by + Math.sin(ang) * len
      ctx.globalAlpha = al
      ctx.strokeStyle = rgb(bark)
      ctx.lineWidth = 1.1 * m * al ** 0.7
      line(ctx, bx, by, ex, ey)
      ctx.globalAlpha = 1
      const bloom = f.reduced ? 1 : clamp01((age - 160) / 520)
      if (bloom <= 0) continue
      const open = Math.max(0, easeOutBack(bloom))
      if (hash(seed + 2) < 0.7) {
        const r = (5.5 + 2.5 * hash(seed + 3)) * m
        const rot = hash(seed + 4) * TAU
        const detach = (k: number) => L * (0.05 + 0.5 * hash(seed + k * 3.3))
        const fallen = (k: number) => f.released >= 0 && f.released > detach(k)
        flower(ctx, ex, ey, r * open, rot, f, al, (k) => !fallen(k))
        for (let k = 0; k < 5; k++) {
          if (!fallen(k)) continue
          const t = (f.released - detach(k)) / 1000
          const pa = rot + (k * TAU) / 5
          const ps = seed + k * 5.1
          const x = ex + Math.cos(pa) * r * 0.4 + Math.sin(t * 2.5 + ps) * 7 * m * Math.min(1, t * 2) + t * 10 * m
          const y = ey + Math.sin(pa) * r * 0.4 + (16 * t * t + 6 * t) * m
          petal(ctx, x, y, r, pa + t * (hash(ps) < 0.5 ? -2 : 2), tumble(ps, t, 1.4), C, Math.sqrt(al))
        }
      } else {
        ctx.save()
        ctx.translate(ex, ey)
        ctx.rotate(ang)
        ctx.scale(open, open)
        ctx.fillStyle = rgb(lerp(C, BLACK, 0.06), al)
        ctx.beginPath()
        ctx.ellipse(2 * m, 0, 2.8 * m, 1.9 * m, 0, 0, TAU)
        ctx.fill()
        ctx.fillStyle = rgb(lerp(bark, [90, 120, 60], 0.4), al)
        ctx.beginPath()
        ctx.ellipse(0, 0, 1.4 * m, 1.6 * m, 0, 0, TAU)
        ctx.fill()
        ctx.restore()
      }
    }
  },

  /** 花吹雪：手势带起一阵风，花瓣顺着划动方向被吹散 */
  petalstorm(ctx, f) {
    const { S, C, Ac, m, clock } = f
    poly(ctx, f, { w: 9 * m, col: rgb(C, 0.09), alpha: f.A })
    poly(ctx, f, { w: 2.2 * m, col: rgb(lerp(C, WHITE, 0.25), 0.65), alpha: f.A })
    for (let i = 0; i < S.length; i += 2) {
      const seed = i * 1.37
      if (hash(seed) < 0.45) continue
      const s = S[i]
      // 花瓣比风痕消失得晚
      const al = Math.sqrt(f.A(s))
      if (al <= 0) continue
      const age = f.age(s) / 1000
      const go = (1 - Math.exp(-age * 2.4)) * (18 + 40 * hash(seed + 1)) * m
      const spread = (hash(seed + 2) - 0.5) * (4 + 36 * (1 - Math.exp(-age * 1.6))) * m
      const x = s.x + s.tx * go + s.nx * spread + Math.sin(age * 3 + seed) * 3 * m * age
      const y = s.y + s.ty * go + s.ny * spread + 9 * age * age * m
      const spin = (hash(seed + 6) < 0.5 ? -1 : 1) * (2 + 2 * hash(seed + 7))
      const rot = Math.atan2(s.ty, s.tx) + (hash(seed + 3) - 0.5) * 1.6 + spin * age
      const pop = f.reduced ? 1 : clamp01(age / 0.12)
      petal(ctx, x, y, (4 + 3.5 * hash(seed + 4)) * m * pop, rot, tumble(seed, age, 1.6), C, al)
      if (hash(seed + 5) > 0.86) {
        const twinkle = f.reduced ? 1 : 0.5 + 0.5 * Math.sin(clock * 0.012 + seed * 9)
        dot(ctx, x + 6 * m, y - 4 * m, 1.1 * m, rgb(Ac, al * twinkle))
      }
    }
  },

  /** 毛笔：慢处饱满、快处飞白，起笔顿、收笔出锋；消退时边上的笔毛先干掉 */
  brush(ctx, f) {
    const { S, C, m } = f
    const W = inkWidths(f)
    const A = S.map(f.A)
    const fade = (a: number) => (a <= 0 ? 0 : a ** 0.6)
    const dry = S.map((_s, i) => clamp01((f.v[i] - 1.1) * 0.45))
    ribbon(ctx, S, (_s, i) => W[i] * 0.62 * (1 - dry[i] * 0.55) * fade(A[i]), rgb(C))
    // 笔毛各自成线，快处断开形成飞白；笔毛不透明，重叠处没有接缝
    const N = 9
    for (let k = 0; k < N; k++) {
      const off = k / (N - 1) - 0.5
      const edge = Math.abs(off) * 2
      ctx.strokeStyle = rgb(lerp(C, WHITE, 0.05 + 0.28 * edge * hash(k * 1.7 + 2)))
      ctx.lineWidth = (0.8 + 0.6 * hash(k * 3.1)) * m
      ctx.beginPath()
      let pen = false
      for (let i = 0; i < S.length; i++) {
        const s = S[i]
        const q = Math.floor(s.d / (4 * m))
        const keep = A[i] > 0 && hash(k * 13.7 + q * 0.71) > dry[i] * (0.3 + 1.1 * edge) + (1 - A[i]) * (0.4 + edge)
        if (!keep) {
          pen = false
          continue
        }
        const o = off * W[i] * fade(A[i]) + (noise(s.d / 9 + k * 7) - 0.5) * 0.9 * m
        pen ? ctx.lineTo(s.x + s.nx * o, s.y + s.ny * o) : ctx.moveTo(s.x + s.nx * o, s.y + s.ny * o)
        pen = true
      }
      ctx.stroke()
    }
  },

  /** 晕染：墨线落在宣纸上，墨晕向外渗开，边缘被纸纤维吸出细丝 */
  wash(ctx, f) {
    const { S, C, m } = f
    const W = inkWidths(f, 1.6, 4.5, 2.5, 12)
    ctx.fillStyle = rgb(lerp(C, WHITE, 0.15))
    for (let i = 0; i < S.length; i += 2) {
      const s = S[i]
      const al = f.A(s)
      if (al <= 0) continue
      const spread = f.reduced ? 1 : 1 - Math.exp(-f.age(s) / 650)
      const seed = i * 1.37
      const r = (W[i] * 0.7 + (3 + 5 * hash(seed)) * m * spread) * (0.8 + 0.4 * hash(seed + 1))
      const j = (hash(seed + 0.5) - 0.5) * 3 * m * spread
      const ox = s.x + s.nx * j
      const oy = s.y + s.ny * j
      // 慢的地方墨更多
      ctx.globalAlpha = al * 0.075 * (0.5 + 0.9 * Math.exp(-f.v[i] * 1.2))
      ctx.beginPath()
      for (let k = 0; k < 9; k++) {
        const a = (k / 9) * TAU
        const rr = r * (0.72 + 0.56 * hash(seed + k * 3.1))
        k ? ctx.lineTo(ox + Math.cos(a) * rr, oy + Math.sin(a) * rr) : ctx.moveTo(ox + Math.cos(a) * rr, oy + Math.sin(a) * rr)
      }
      ctx.closePath()
      ctx.fill()
    }
    ctx.strokeStyle = rgb(C)
    ctx.lineWidth = 0.5
    for (let i = 1; i < S.length; i += 2) {
      const seed = i * 2.71
      if (hash(seed) > 0.4) continue
      const s = S[i]
      const al = f.A(s)
      if (al <= 0) continue
      const spread = f.reduced ? 1 : 1 - Math.exp(-f.age(s) / 500)
      const side = hash(seed + 1) < 0.5 ? -1 : 1
      const ang = Math.atan2(s.ny * side, s.nx * side) + (hash(seed + 2) - 0.5) * 1.4
      const sx = s.x + s.nx * side * W[i] * 0.3
      const sy = s.y + s.ny * side * W[i] * 0.3
      const l = (2 + 7 * hash(seed + 3)) * m * spread + W[i] * 0.3
      ctx.globalAlpha = al * 0.28
      line(ctx, sx, sy, sx + Math.cos(ang) * l, sy + Math.sin(ang) * l)
    }
    ctx.globalAlpha = 1
    ribbon(ctx, S, (s, i) => W[i] * 0.55 * (f.A(s) > 0 ? f.A(s) ** 0.6 : 0), rgb(C))
  },

  /** 硬笔：斜切笔尖，横细竖粗；新墨有湿润反光，急转处甩出墨点 */
  nib(ctx, f) {
    const { S, C, m, D } = f
    const n = S.length
    const bx = Math.cos(-0.75)
    const by = Math.sin(-0.75)
    const H = S.map((s, i) => {
      const a = f.A(s)
      if (a <= 0) return 0
      return (2.3 + 1.2 * Math.exp(-f.v[i])) * m * a ** 0.6 * (0.45 + 0.55 * clamp01(s.d / (5 * m))) * (0.35 + 0.65 * clamp01((D - s.d) / (5 * m)))
    })
    // 两侧沿固定的笔尖方向偏移，而不是沿法线：横向走笔细、纵向走笔粗
    ctx.beginPath()
    for (let i = 0; i < n; i++) i ? ctx.lineTo(S[i].x + bx * H[i], S[i].y + by * H[i]) : ctx.moveTo(S[i].x + bx * H[i], S[i].y + by * H[i])
    for (let i = n - 1; i >= 0; i--) ctx.lineTo(S[i].x - bx * H[i], S[i].y - by * H[i])
    ctx.closePath()
    ctx.fillStyle = rgb(C)
    ctx.fill()
    poly(ctx, f, { w: 0.8 * m, col: rgb(C), alpha: f.A })
    dot(ctx, S[0].x, S[0].y, H[0] * 0.75, rgb(C))
    if (!f.down) dot(ctx, S[n - 1].x + 0.5 * m, S[n - 1].y + 0.6 * m, H[n - 1] * 0.9, rgb(C))
    if (!f.reduced) {
      poly(ctx, f, {
        w: 0.9 * m, col: 'rgba(255,255,255,0.5)',
        off: (s, i) => -H[i] * 0.4 * Math.abs(s.nx * bx + s.ny * by),
        alpha: (s) => f.A(s) * clamp01(1 - f.age(s) / 650),
      })
    }
    for (let i = 3; i < n - 3; i += 3) {
      const a = S[i - 3]
      const b = S[i + 3]
      const cross = a.tx * b.ty - a.ty * b.tx
      if (Math.abs(cross) < 0.55 || f.v[i] < 0.7 || hash(i * 0.9) > 0.6) continue
      const s = S[i]
      const al = f.A(s)
      if (al <= 0) continue
      const out = cross > 0 ? -1 : 1
      for (let k = 0; k < 3; k++) {
        const d = H[i] + (3 + 9 * hash(i + k * 3.7)) * m
        const sp = (hash(i + k * 1.3) - 0.5) * 6 * m
        dot(ctx, s.x + s.nx * out * d + s.tx * sp, s.y + s.ny * out * d + s.ty * sp, (0.5 + 0.9 * hash(i + k)) * m, rgb(C, al))
      }
    }
  },

  /** 流珠：笔尖一颗水珠拖出水痕，水痕断成小水珠；松手后水珠顺玻璃滑下 */
  raindrop(ctx, f) {
    const { S, C, m } = f
    const n = S.length
    const W = S.map((s) => {
      const wet = f.reduced ? 1 : 0.25 + 0.75 * Math.exp(-f.age(s) / 650)
      return m * (1.5 + 1.7 * noise(s.d / 22 + 3)) * wet * Math.min(1, f.A(s) * 1.4) * clamp01(s.d / (6 * m))
    })
    rivulet(ctx, S, W, C)
    for (let i = 0; i < n; i += 2) {
      const seed = i * 1.913
      if (hash(seed) < 0.5) continue
      const s = S[i]
      const al = f.A(s)
      if (al <= 0) continue
      const age = f.age(s)
      const g = f.reduced ? 1 : clamp01((age - 120 - 380 * hash(seed + 1)) / 260)
      if (g <= 0) continue
      const big = hash(seed + 2) > 0.9
      const r = (big ? 2 + 1.2 * hash(seed + 3) : 0.6 + 1.1 * hash(seed + 3) ** 2) * m * g
      const lat = (hash(seed + 4) - 0.5) * 4.5 * m
      const x = s.x + s.nx * lat
      const y0 = s.y + s.ny * lat
      const t = big && !f.reduced ? Math.max(0, (age - 900 - 700 * hash(seed + 5)) / 1000) : 0
      const y = y0 + 30 * t * t * m
      if (t > 0) {
        ctx.strokeStyle = `rgba(255,255,255,${0.28 * al})`
        ctx.lineWidth = 0.8 * m
        line(ctx, x, y0, x, y - r)
      }
      waterDrop(ctx, x, y, r, C, al, Math.PI / 2, 1 + Math.min(0.7, t * 2))
    }
    const tip = S[n - 1]
    if (f.down) {
      waterDrop(ctx, tip.x, tip.y, 3.4 * m, C, 1, Math.atan2(tip.ty, tip.tx), 1.5)
      return
    }
    const al = f.A(tip)
    if (al <= 0) return
    const t = f.reduced ? 0 : f.released / 1000
    const pts: [number, number][] = []
    for (let k = 0; k <= 10; k++) {
      const q = (t * k) / 10
      pts.push([tip.x + Math.sin(q * 7) * 1.2 * m, tip.y + (26 * q * q + 10 * q) * m])
    }
    dripTrail(ctx, pts, C, 1.5 * m, al)
    const [hx, hy] = pts[pts.length - 1]
    waterDrop(ctx, hx, hy, 3.1 * m, C, al, Math.PI / 2, 1.2 + Math.min(0.5, t))
  },

  /** 水膜：手指擦过沾水的玻璃，水膜收缩成大小不一的水珠，最大的几颗滑落 */
  waterfilm(ctx, f) {
    const { S, C, m } = f
    const BW = 13 * m
    const film = S.map((s) => f.A(s) * (f.reduced ? 1 : Math.max(0, 1 - f.age(s) / 1300)))
    const Wf = (s: Sample, i: number) => BW * Math.sqrt(film[i]) * clamp01(s.d / (8 * m) + 0.3)
    const lightSide = (s: Sample) => Math.sign(s.nx * 0.6 + s.ny * 0.8 || 1)
    ribbon(ctx, S, Wf, rgb(lerp(C, WHITE, 0.2), 0.13))
    ribbon(ctx, S, (_s, i) => 1.8 * m * film[i], 'rgba(0,0,0,0.22)', (s, i) => Wf(s, i) * 0.48 * lightSide(s))
    ribbon(ctx, S, (_s, i) => 1.1 * m * film[i], 'rgba(255,255,255,0.5)', (s, i) => -Wf(s, i) * 0.46 * lightSide(s))
    for (let i = 0; i < S.length; i++) {
      for (let j = 0; j < 2; j++) {
        const seed = i * 3.17 + j * 1.11
        if (hash(seed + 4) < 0.4) continue
        const s = S[i]
        const al = f.A(s)
        if (al <= 0) continue
        const age = f.age(s)
        const g = f.reduced ? 1 : clamp01((age - 80 - 900 * hash(seed + 1)) / 350)
        if (g <= 0) continue
        const h = hash(seed + 3)
        const big = h > 0.95
        const r = (big ? 2.4 + 1.2 * hash(seed + 5) : 0.5 + 2 * h ** 3) * m * g
        const lat = (hash(seed + 2) - 0.5) * BW * 0.9
        const x = s.x + s.nx * lat
        const y0 = s.y + s.ny * lat
        const t = big && !f.reduced ? Math.max(0, (age - 1200 - 800 * hash(seed + 6)) / 1000) : 0
        const y = y0 + (34 * t * t + 4 * t) * m
        if (t > 0) {
          ctx.strokeStyle = `rgba(255,255,255,${0.3 * al})`
          ctx.lineWidth = 0.9 * m
          line(ctx, x, y0, x, y - r)
        }
        waterDrop(ctx, x, y, r, C, al, Math.PI / 2, 1 + Math.min(0.8, t * 2))
      }
    }
  },
}

/**
 * 画一笔。now 是 performance.now()；reduced 为 true 时冻结动画、缩短留痕。
 * colorOverride 用于未匹配时整笔换成未匹配色。
 */
export function drawStroke(ctx: Ctx, stroke: Stroke, now: number, reduced = false, colorOverride?: string) {
  const { style } = stroke
  const S = resample(stroke.points, 3)
  if (S.length < 2) return
  const n = S.length
  // 平滑切线：resample 的切线按原始折线逐段取，转角处会突变，变宽色带在那里会出现缺口
  const T = S.map((s) => [s.tx, s.ty])
  for (let i = 0; i < n; i++) {
    let tx = 0
    let ty = 0
    for (let j = Math.max(0, i - 3); j <= Math.min(n - 1, i + 3); j++) {
      tx += T[j][0]
      ty += T[j][1]
    }
    const l = Math.hypot(tx, ty)
    if (l > 1e-6) {
      const s = S[i]
      s.tx = tx / l
      s.ty = ty / l
      s.nx = -s.ty
      s.ny = s.tx
    }
  }
  const v = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const a = S[Math.max(0, i - 4)]
    const b = S[Math.min(n - 1, i + 4)]
    v[i] = b.t > a.t ? (b.d - a.d) / (b.t - a.t) : 0
  }
  const L = effectiveLifetime(style, reduced)
  const C = parseHex(colorOverride ?? style.color)
  const Ac = colorOverride ? lerp(C, WHITE, 0.45) : parseHex(style.accent, WHITE)
  const { down, end } = stroke
  const f: Frame = {
    S,
    down,
    clock: reduced ? 0 : now,
    released: down ? -1 : now - end,
    C,
    Ac,
    m: style.width / BASE_WIDTH,
    L,
    reduced,
    A: (s) => fadeAlpha(down, end, now, L, s.u),
    age: (s) => (reduced ? 0 : Math.max(0, now - s.t)),
    v,
    D: S[n - 1].d,
  }
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  BRUSHES[style.brush](ctx, f)
  ctx.restore()
}
