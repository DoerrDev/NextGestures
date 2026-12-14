/**
 * 轨迹笔刷：桌面浮层和设置页预览共用的绘制逻辑。
 *
 * 每款笔刷都是纯函数，不保存粒子状态。火星、萤火虫、气泡等的位置由采样序号的 hash 和时间推出，
 * 所以同一笔画在任意时刻都能独立重画，浮层与预览画出来的结果一致。
 * 坐标、线宽、纹样间距都以 CSS 像素为单位，调用方负责把画布变换设成 devicePixelRatio。
 */

export const BRUSH_IDS = [
  'solid', 'comet', 'blade', 'branch', 'petalstorm', 'brush', 'wash', 'nib', 'drybrush', 'ember', 'lightning', 'echo', 'resonance', 'wake', 'galaxy', 'constellation',
  'tube', 'dual', 'fiber', 'aurora', 'cutter', 'holo', 'pixel', 'blocks', 'ribbon', 'lightpaint', 'mist', 'sketch', 'dust',
  'vine', 'firefly', 'flame', 'smoke', 'haze', 'dawn', 'bubble', 'raindrop', 'waterfilm',
] as const
export type BrushId = (typeof BRUSH_IDS)[number]

export const isBrush = (v: unknown): v is BrushId => typeof v === 'string' && (BRUSH_IDS as readonly string[]).includes(v)

/** 已下线的笔刷改用替代品，旧皮肤不会因此退回实线 */
export const RETIRED_BRUSHES: Record<string, BrushId> = { petal: 'branch', ink: 'brush', pearl: 'galaxy', ripple: 'wake', stars: 'galaxy', neon: 'tube', flow: 'fiber', laser: 'cutter', inkbleed: 'mist' }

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
  resonance: { accent: '#75f6ff', lifetime: 720 },
  echo: { accent: '#ffffff', lifetime: 900 },
  wake: { accent: '#ffffff', lifetime: 1600 },
  galaxy: { accent: '#ffffff', lifetime: 1500 },
  constellation: { accent: '#ffffff', lifetime: 1800 },
  tube: { accent: '#ffffff', lifetime: 1100 },
  dual: { accent: '#ff4fd8', lifetime: 1000 },
  fiber: { accent: '#4ff0ff', lifetime: 1100 },
  aurora: { accent: '#b07cff', lifetime: 1500 },
  cutter: { accent: '#ffd36b', lifetime: 1100 },
  holo: { accent: '#ffffff', lifetime: 900 },
  pixel: { accent: '#ffe14f', lifetime: 1100 },
  blocks: { accent: '#ffe14f', lifetime: 1300 },
  ribbon: { accent: '#ffd27f', lifetime: 1000 },
  lightpaint: { accent: '#ff4fd8', lifetime: 1200 },
  mist: { accent: '#ffffff', lifetime: 2200 },
  sketch: { accent: '#9fb6d8', lifetime: 1000 },
  dust: { accent: '#fff3d6', lifetime: 1500 },
  vine: { accent: '#ff9ec7', lifetime: 1600 },
  firefly: { accent: '#fffbe0', lifetime: 1800 },
  flame: { accent: '#ffd36b', lifetime: 1100 },
  smoke: { accent: '#ffffff', lifetime: 1800 },
  haze: { accent: '#ffffff', lifetime: 2200 },
  dawn: { accent: '#ffd9a0', lifetime: 2400 },
  bubble: { accent: '#ffffff', lifetime: 1600 },
  raindrop: { accent: '#ffffff', lifetime: 2400 },
  waterfilm: { accent: '#ffffff', lifetime: 2800 },
}

export const WAVE_DEFAULTS = { waveAmplitude: 12, waveLength: 96, waveSpeed: 0.62 }

export interface WaveOptions {
  /** Resonance: half spread and period in CSS px, phase speed in cycles/s. */
  waveAmplitude?: number
  waveLength?: number
  waveSpeed?: number
}

export interface BrushStyle extends WaveOptions {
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
  wave: WaveOptions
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

/** 透明度随采样点变化的折线 */
function poly(ctx: Ctx, f: Frame, opt: { w: number; col: string; alpha: (s: Sample) => number; off?: (s: Sample, i: number) => number; chunk?: number; S?: Sample[] }) {
  const S = opt.S ?? f.S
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
  if (S.length < 2) return
  bandPath(ctx, S, half, off)
  ctx.fill()
}

/** 只建 band 的路径，调用方自己 fill / stroke */
function bandPath(ctx: Ctx, S: Sample[], half: (s: Sample, i: number) => number, off?: (s: Sample, i: number) => number) {
  const n = S.length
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
}

/** 消退时宽度收窄的系数：比直接降透明度好，整块填充不会出现分段接缝 */
const shrinkOf = (a: number) => (a <= 0 ? 0 : a ** 0.6)

/* ================= 雾 ================= */

/** 一团没有边的雾：径向渐变，从中心慢慢过渡到透明 */
function mistPuff(ctx: Ctx, x: number, y: number, r: number, col: RGB, a: number) {
  if (r <= 0.5 || a <= 0.004) return
  const g = ctx.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, rgb(col, a))
  g.addColorStop(0.35, rgb(col, a * 0.72))
  g.addColorStop(0.7, rgb(col, a * 0.25))
  g.addColorStop(1, rgb(col, 0))
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(x, y, r, 0, TAU)
  ctx.fill()
}

/** 松手后的进度：按住时为 0，留痕到期时为 1；雾在消退时散得更快 */
const releaseOf = (f: Frame) => (f.released < 0 || f.L <= 0 ? 0 : f.released / f.L)

/**
 * 雾团越散越大时逐步减少数量、提高留下那些的浓度：总量不变，但避免几十层极淡的渐变叠出网纹。
 * 每团有固定的退场线，按扩散程度 g 平滑淡出，不会一帧里突然消失。返回浓度倍率。
 */
function mistThin(seed: number, g: number) {
  const p = 1 / (1 + 0.8 * g * g)
  return clamp01((p - hash(seed + 9.17)) / 0.12) / Math.max(p, 0.08)
}

/** 刚画下时的一根细芯，零点几秒内化进雾里，手势形状在雾散开前看得清 */
function mistCore(ctx: Ctx, f: Frame, S: Sample[]) {
  poly(ctx, f, { S, w: 2 * f.m, col: rgb(f.C), alpha: (s) => f.A(s) * 0.55 * Math.exp(-f.age(s) / 420) })
}

/**
 * 沿笔迹放雾团，离开笔迹的距离、半径都按 √时间 增长，浓度按面积摊薄：
 * 不会停在某个宽度，只会越散越开越淡。color 和 lift 给晨光雾用来调色、上升。
 */
function diffuseMist(ctx: Ctx, f: Frame, color: (s: Sample, sd: number, t: number, g: number) => RGB, lift?: (sd: number, t: number, rel: number) => number) {
  const { m, clock, S } = f
  const cut = firstAlive(f)
  if (S.length - cut < 2) return
  const rel = releaseOf(f)
  mistCore(ctx, f, S.slice(cut))
  for (let i = cut; i < S.length; i++) {
    const s = S[i]
    const al = f.A(s)
    if (al <= 0) continue
    const t = f.reduced ? 0.6 : f.age(s) / 1000 + rel * 0.9
    const g = Math.sqrt(t)
    for (let k = 0; k < 2; k++) {
      const sd = i * 1.913 + k * 7.71
      const side = hash(sd) < 0.5 ? -1 : 1
      const reach = 0.2 + 0.8 * hash(sd + 1)
      const wob = noise(sd * 0.37 + clock * 0.00035) - 0.5
      const dist = (1 + 15 * g) * m * reach + wob * 6 * m * g
      const along = (hash(sd + 2) - 0.5) * 4 * m + (noise(sd * 0.71 - clock * 0.0003) - 0.5) * 12 * m * g
      const r0 = (4 + 3 * hash(sd + 3)) * m
      const r = r0 + 9 * g * m * (0.7 + 0.6 * hash(sd + 4))
      const up = lift ? lift(sd, t, rel) : 0
      const x = s.x + s.nx * side * dist + s.tx * along
      const y = s.y + s.ny * side * dist + s.ty * along - up
      mistPuff(ctx, x, y, r, color(s, sd, t, g), 0.2 * al * (r0 / r) ** 0.9 * mistThin(sd, g))
    }
  }
}

/** 消退从起点往笔尖推进，返回第一个仍可见的采样点；描边类画法要去掉已消失的前缀，否则零宽处会留下一根线 */
function firstAlive(f: Frame) {
  let i = 0
  while (i < f.S.length && f.A(f.S[i]) <= 0) i++
  return i
}

/** 肥皂泡：薄膜几乎透明，边缘有一圈亮边和流动的彩虹干涉色，左上一块窗形高光 */
function soapBubble(ctx: Ctx, x: number, y: number, r: number, C: RGB, Ac: RGB, a: number, swirl: number, wob: number) {
  if (r <= 0.3 || a <= 0.01) return
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(1 + wob, 1 - wob)
  ctx.globalAlpha = a
  if (r < 2.2) {
    ctx.lineWidth = 0.7
    ctx.strokeStyle = rgb(lerp(C, WHITE, 0.4), 0.8)
    ctx.beginPath()
    ctx.arc(0, 0, r, 0, TAU)
    ctx.stroke()
    dot(ctx, -r * 0.35, -r * 0.35, r * 0.3, rgb(Ac, 0.9))
    ctx.restore()
    return
  }
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r)
  g.addColorStop(0, rgb(C, 0.03))
  g.addColorStop(0.68, rgb(C, 0.07))
  g.addColorStop(0.9, rgb(lerp(C, WHITE, 0.3), 0.3))
  g.addColorStop(1, rgb(lerp(C, WHITE, 0.6), 0.62))
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(0, 0, r, 0, TAU)
  ctx.fill()
  // 薄膜干涉：三段彩色弧沿边缘缓慢流动
  const tints: RGB[] = [lerp(C, [255, 105, 205], 0.6), lerp(C, [100, 235, 255], 0.6), lerp(C, [255, 232, 120], 0.55)]
  ctx.lineWidth = Math.max(0.7, r * 0.17)
  ctx.lineCap = 'round'
  tints.forEach((t, j) => {
    const st = swirl + j * 2.1
    ctx.strokeStyle = rgb(t, 0.5)
    ctx.beginPath()
    ctx.arc(0, 0, r * 0.88, st, st + 1.25)
    ctx.stroke()
  })
  ctx.lineWidth = 0.7
  ctx.strokeStyle = 'rgba(255,255,255,0.45)'
  ctx.beginPath()
  ctx.arc(0, 0, r, 0, TAU)
  ctx.stroke()
  // 窗形高光 + 底部小反光
  ctx.save()
  ctx.translate(-r * 0.38, -r * 0.4)
  ctx.rotate(-0.75)
  ctx.fillStyle = rgb(Ac, 0.9)
  ctx.beginPath()
  ctx.ellipse(0, 0, r * 0.3, r * 0.13, 0, 0, TAU)
  ctx.fill()
  ctx.restore()
  ctx.strokeStyle = rgb(Ac, 0.55)
  ctx.lineWidth = Math.max(0.6, r * 0.08)
  ctx.beginPath()
  ctx.arc(0, 0, r * 0.74, 0.35, 1.15)
  ctx.stroke()
  ctx.restore()
}

/** 在笔画两端各外推几个采样点，铅笔线条起止处的“出头” */
function overshoot(S: Sample[], head: number, tail: number): Sample[] {
  const a = S[0]
  const b = S[S.length - 1]
  const pre: Sample[] = []
  const post: Sample[] = []
  for (let k = 3; k >= 1; k--) pre.push({ ...a, x: a.x - (a.tx * head * k) / 3, y: a.y - (a.ty * head * k) / 3, d: a.d - (head * k) / 3 })
  for (let k = 1; k <= 3; k++) post.push({ ...b, x: b.x + (b.tx * tail * k) / 3, y: b.y + (b.ty * tail * k) / 3, d: b.d + (tail * k) / 3 })
  return [...pre, ...S, ...post]
}

/** 两条细线交叉的衍射星芒 */
function spikes(ctx: Ctx, x: number, y: number, R: number, col: string, w: number) {
  ctx.strokeStyle = col
  ctx.lineWidth = w
  line(ctx, x - R, y, x + R, y)
  line(ctx, x, y - R, x, y + R)
}

interface Cell {
  cx: number
  cy: number
  s: Sample
}

/** 轨迹经过的像素格，按经过顺序；thick 时沿法线再多占一格 */
function pixelCells(S: Sample[], g: number, thick: boolean) {
  const cells = new Map<string, Cell>()
  const add = (x: number, y: number, s: Sample) => {
    const cx = Math.floor(x / g)
    const cy = Math.floor(y / g)
    const k = cx + ',' + cy
    if (!cells.has(k)) cells.set(k, { cx, cy, s })
  }
  for (const s of S) {
    add(s.x, s.y, s)
    if (thick) add(s.x + s.nx * g * 0.9, s.y + s.ny * g * 0.9, s)
  }
  return [...cells.values()]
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

  resonance(ctx, f) {
    // One stable spine preserves the actual gesture. The two voices fold back
    // together behind a pulse travelling from the tip back to the origin.
    const { S, C, Ac, D, m, wave, reduced } = f
    const period = wave.waveLength ?? WAVE_DEFAULTS.waveLength
    const amplitude = Math.min(wave.waveAmplitude ?? WAVE_DEFAULTS.waveAmplitude, D / 5)
    const elapsed = f.down || reduced ? 0 : Math.max(0, f.released)
    const progress = clamp01(elapsed / Math.max(1, f.L * 0.62))
    const front = (1 - progress) * D
    const phase = (f.clock - (reduced ? 0 : S[0].t)) * (wave.waveSpeed ?? WAVE_DEFAULTS.waveSpeed) / 1000
    const envelope = (s: Sample) => {
      const edge = clamp01(Math.min(s.d, D - s.d) / (period * 0.22))
      const collapse = f.down || reduced ? 1 : clamp01((front - s.d) / (period * 0.22))
      return amplitude * Math.min(edge, collapse)
    }
    path(ctx, f, { w: 4.6 * m, col: rgb(lerp(C, BLACK, 0.55)), a: 0.65 })
    path(ctx, f, { w: 3 * m, col: rgb(C) })
    path(ctx, f, { w: m, col: rgb(lerp(C, WHITE, 0.8)) })
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const off = (s: Sample) => side * envelope(s) * Math.sin(TAU * (s.d / period - phase) + i * 0.34)
        const col = rgb(lerp(C, Ac, side > 0 ? 1 - i * 0.19 : i * 0.18))
        path(ctx, f, { w: (i ? 0.8 : 1.45) * Math.sqrt(m), col, a: i ? 0.45 : 0.97, off, chunk: 10 })
      }
    }
    // Interpolate along arc length rather than jumping by one sample per frame.
    const index = (1 - progress) * (S.length - 1)
    const i = Math.floor(index)
    const a = S[i], b = S[Math.min(i + 1, S.length - 1)]
    const x = a.x + (b.x - a.x) * (index - i)
    const y = a.y + (b.y - a.y) * (index - i)
    const alpha = f.A(a)
    const radius = (5 + 3 * Math.sin(progress * Math.PI)) * Math.sqrt(m)
    glowDot(ctx, x, y, 3 * radius, Ac, 0.65 * alpha)
    dot(ctx, x, y, radius * 0.64, rgb(C, alpha))
    star(ctx, x, y, radius, rgb(WHITE, alpha))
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

  /** 丝带：等宽带子绕自身轴翻转，按翻转角算受光和高光；越旧的部分随风飘得越开，带投影 */
  ribbon(ctx, f) {
    const { S, C, Ac, m, clock } = f
    const n = S.length
    const W = 7 * m
    const th = S.map((s) => s.d * 0.038 - clock * 0.0022 + 0.5)
    const sway = S.map((s) => (f.reduced ? 0 : Math.sin(s.d * 0.03 - clock * 0.005) * 5 * m * clamp01(f.age(s) / 700)))
    const H = S.map((s, i) => W * Math.cos(th[i]) * shrinkOf(f.A(s)) * Math.min(1, s.d / (12 * m) + 0.12))
    ctx.save()
    ctx.translate(1.5 * m, 3.5 * m)
    ctx.fillStyle = 'rgba(0,0,0,0.16)'
    band(ctx, S, (s, i) => Math.abs(H[i]) + 0.5 * m * shrinkOf(f.A(s)), (_s, i) => sway[i])
    ctx.restore()
    // 逐段填充，每段按翻转角算颜色；光从左上前方照来，nl 是屏幕法线方向上的光照分量
    ctx.lineWidth = 0.6
    for (let i = 0; i < n - 1; i++) {
      if (!H[i] && !H[i + 1]) continue
      const a = S[i]
      const b = S[i + 1]
      const t = (th[i] + th[i + 1]) / 2
      const ct = Math.cos(t)
      const sg = ct >= 0 ? 1 : -1
      const nl = a.nx * -0.45 + a.ny * -0.55
      const lam = clamp01((-Math.sin(t) * nl + ct * 0.7) * sg)
      const spec = lam ** 14
      const col = rgb(lerp(lerp(sg > 0 ? C : Ac, BLACK, (1 - lam) * 0.45), WHITE, spec * 0.65))
      ctx.fillStyle = col
      // 不透明的同色描边盖住相邻两段之间的抗锯齿细缝
      ctx.strokeStyle = col
      const oa = sway[i]
      const ob = sway[i + 1]
      ctx.beginPath()
      ctx.moveTo(a.x + a.nx * (oa + H[i]), a.y + a.ny * (oa + H[i]))
      ctx.lineTo(b.x + b.nx * (ob + H[i + 1]), b.y + b.ny * (ob + H[i + 1]))
      ctx.lineTo(b.x + b.nx * (ob - H[i + 1]), b.y + b.ny * (ob - H[i + 1]))
      ctx.lineTo(a.x + a.nx * (oa - H[i]), a.y + a.ny * (oa - H[i]))
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
    }
    // 两条细边，翻到侧面时也能看出是一条带子
    const cut = firstAlive(f)
    for (const sgn of [1, -1]) {
      poly(ctx, f, {
        S: S.slice(cut), w: 0.6, col: 'rgba(255,255,255,0.35)', chunk: 6,
        off: (_s, i) => sway[i + cut] + sgn * H[i + cut],
        alpha: (s) => shrinkOf(f.A(s)),
      })
    }
  },

  /** 光绘：长曝光光轨，慢处曝光足更亮、快处变淡；三股光丝绕着光芯螺旋缠绕，转到后面时变暗 */
  lightpaint(ctx, f) {
    const { S, C, Ac, m, clock } = f
    const n = S.length
    const tip = S[n - 1]
    const expo = S.map((_s, i) => 0.4 + 0.6 * Math.exp(-f.v[i] * 0.7))
    const colAt = (s: Sample) => lerp(C, Ac, s.u)
    ctx.globalCompositeOperation = 'lighter'
    ctx.lineCap = 'butt'
    const layer = (w: number, white: number, a: number, off?: (s: Sample) => number, alphaAt?: (s: Sample) => number) => {
      ctx.lineWidth = w
      for (let i = 0; i < n - 1; i += 3) {
        const e = Math.min(n - 1, i + 3)
        const mi = (i + e) >> 1
        const al = f.A(S[mi]) * expo[mi] * a * (alphaAt ? alphaAt(S[mi]) : 1)
        if (al <= 0.004) continue
        ctx.strokeStyle = rgb(lerp(colAt(S[mi]), WHITE, white), al)
        ctx.beginPath()
        for (let j = i; j <= e; j++) {
          const s = S[j]
          const o = off ? off(s) : 0
          j === i ? ctx.moveTo(s.x + s.nx * o, s.y + s.ny * o) : ctx.lineTo(s.x + s.nx * o, s.y + s.ny * o)
        }
        ctx.stroke()
      }
    }
    layer(18 * m, 0, 0.06)
    layer(7 * m, 0, 0.16)
    layer(2.6 * m, 0.15, 0.7)
    layer(m, 0.85, 0.85)
    // 光丝在两端收拢
    const env = (s: Sample) => Math.sqrt(Math.sin((Math.min(1, s.d / (30 * m)) * Math.PI) / 2)) * Math.min(1, (tip.d - s.d) / (20 * m) + 0.2)
    for (let k = 0; k < 3; k++) {
      const ph = (k * TAU) / 3
      const ang = (s: Sample) => s.d * 0.055 - clock * 0.003 + ph
      layer(0.9 * m, 0.3, 0.9, (s) => Math.sin(ang(s)) * (4 + k * 0.8) * m * env(s), (s) => 0.2 + 0.8 * clamp01(Math.cos(ang(s))))
    }
    // 零星闪光，像光源抖动时留下的亮点
    if (!f.reduced) {
      for (let i = 2; i < n; i += 3) {
        const sd = i * 4.1
        if (hash(sd) < 0.9) continue
        const tw = Math.max(0, Math.sin(clock * 0.006 + sd * 7)) ** 6
        const al = f.A(S[i]) * tw
        if (al < 0.02) continue
        const s = S[i]
        const o = (hash(sd + 1) - 0.5) * 8 * m
        star(ctx, s.x + s.nx * o, s.y + s.ny * o, 4.5 * m * tw, rgb(lerp(colAt(s), WHITE, 0.7), al))
      }
    }
    if (f.down) {
      glowDot(ctx, tip.x, tip.y, 20 * m, colAt(tip), 0.35)
      glowDot(ctx, tip.x, tip.y, 7 * m, lerp(colAt(tip), WHITE, 0.6), 0.9)
      ctx.strokeStyle = rgb(WHITE, 0.6)
      ctx.lineWidth = 0.8 * m
      const r = 11 * m * (0.85 + 0.15 * Math.sin(clock * 0.02))
      line(ctx, tip.x - r, tip.y, tip.x + r, tip.y)
      line(ctx, tip.x, tip.y - r * 0.7, tip.x, tip.y + r * 0.7)
    }
  },

  /** 晨雾：笔迹由许多没有边的雾团组成，向两侧一直扩散、变大、变淡，松手后散得更快；只用主色 */
  mist(ctx, f) {
    diffuseMist(ctx, f, () => f.C)
  },

  /** 铅笔素描：几遍深浅不一的铅笔线，两端出头；线里有石墨颗粒的深浅；暗面一侧随后补上斜排线 */
  sketch(ctx, f) {
    const { S, C, Ac, m, clock } = f
    const n = S.length
    // 线条每 110ms 换一次抖动，像手绘动画的线条“沸腾”
    const boil = f.reduced ? 0 : Math.floor(clock / 110)
    const jit = (s: Sample, k: number, amp: number, sc: number) => {
      const q = s.d / (sc * m)
      const i = Math.floor(q)
      const a = hash(i * 5.1 + k * 17 + boil * 31)
      const b = hash((i + 1) * 5.1 + k * 17 + boil * 31)
      return (a + (b - a) * (q - i) - 0.5) * amp * m
    }
    const passes = [
      { w: 1.25, a: 0.9, amp: 1.6, sc: 16, o: 0 },
      { w: 0.9, a: 0.55, amp: 2.6, sc: 11, o: 0.9 },
      { w: 0.7, a: 0.4, amp: 3.2, sc: 9, o: -1.1 },
    ]
    passes.forEach((p, k) => {
      const head = (2 + 6 * hash(k * 3.3 + boil)) * m
      const tail = f.down ? 0 : (2 + 7 * hash(k * 5.7 + boil)) * m
      const E = overshoot(S, head, tail)
      // 后几遍稍晚起笔、稍早收笔，像来回描了几次
      const skip = k ? Math.floor(hash(k * 9.1 + boil) * 4) : 0
      const P = E.slice(skip, E.length - (k && !f.down ? Math.floor(hash(k * 2.9) * 3) : 0))
      poly(ctx, f, {
        S: P, w: p.w * m, col: rgb(C), chunk: 2,
        off: (s) => jit(s, k, p.amp, p.sc) + p.o * m * 0.6,
        alpha: (s) => f.A(s) * p.a * (0.55 + 0.45 * hash(Math.floor(s.d / (2 * m)) * 1.73 + k * 11)),
      })
    })
    // 排线：落在背光（右下）那一侧，方向统一为 45°，画过一段后才一根根补上
    const step = Math.max(1, Math.round(1.4 * m))
    const dx = Math.SQRT1_2
    const dy = -Math.SQRT1_2
    ctx.strokeStyle = rgb(Ac)
    ctx.lineWidth = 0.8 * m
    for (let i = 2; i < n - 1; i += step) {
      const s = S[i]
      const al = f.A(s)
      if (al <= 0) continue
      const sd = i * 1.91
      if (hash(sd + boil * 0.37) < 0.12) continue
      const grow = f.reduced ? 1 : clamp01((f.age(s) - 140) / 110)
      if (grow <= 0) continue
      const side = s.nx * 0.6 + s.ny * 0.8 >= 0 ? 1 : -1
      // 走向和排线平行时排线没意义，按夹角收短
      const cross = Math.abs(s.tx * dy - s.ty * dx)
      const len = (4 + 5 * hash(sd + 1)) * m * (0.35 + 0.65 * cross)
      const dist = 3.2 * m + jit(s, 7, 1.2, 6)
      const cx = s.x + s.nx * side * dist
      const cy = s.y + s.ny * side * dist
      const x0 = cx - (dx * len) / 2
      const y0 = cy - (dy * len) / 2
      const x1 = x0 + dx * len * grow
      const y1 = y0 + dy * len * grow
      ctx.globalAlpha = al * 0.75
      ctx.beginPath()
      ctx.moveTo(x0, y0)
      ctx.quadraticCurveTo((x0 + x1) / 2 + 0.6 * m, (y0 + y1) / 2 + 0.6 * m, x1, y1)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
  },

  /** 流沙：笔迹是压实的沙线；松手后从起点开始风化，边缘带着亮砂一点点剥落，沙粒被风越吹越快地卷走 */
  dust(ctx, f) {
    const { S, C, Ac, m, L, clock } = f
    const n = S.length
    const HW = 1.7 * m
    const tip = S[n - 1]
    if (f.reduced) {
      ctx.fillStyle = rgb(C)
      band(ctx, S, (s) => HW * shrinkOf(f.A(s)))
      return
    }
    // local > 0 的部分已经开始风化；噪声让风化边缘参差不齐
    const local = S.map((s) => (f.down ? -1e9 : f.released - s.u * 0.45 * L + (noise(s.d / (5 * m)) - 0.5) * 140))
    const keep = local.map((l) => clamp01(1 - l / 110))
    const taper = (s: Sample) => Math.min(1, s.d / (5 * m) + 0.3) * Math.min(1, (tip.d - s.d) / (5 * m) + 0.3)
    ctx.fillStyle = rgb(C)
    band(ctx, S, (s, i) => HW * keep[i] * taper(s))
    // 沙线里深浅不一的砂粒
    const light = rgb(lerp(C, WHITE, 0.35))
    const dark = rgb(lerp(C, BLACK, 0.3))
    for (let i = 0; i < n; i++) {
      const s = S[i]
      for (let k = 0; k < 2; k++) {
        const sd = i * 2.9 + k * 1.7
        if (hash(sd + 9) > keep[i]) continue
        const o = (hash(sd) - 0.5) * 1.7 * HW * taper(s)
        dot(ctx, s.x + s.nx * o, s.y + s.ny * o, 0.45 * m, hash(sd + 1) < 0.5 ? light : dark)
      }
    }
    // 正在剥落的边缘泛着亮砂的光
    for (let i = 0; i < n; i += 2) {
      const k = keep[i]
      if (k > 0 && k < 1) glowDot(ctx, S[i].x, S[i].y, 5 * m, Ac, 1.8 * k * (1 - k))
    }
    if (f.down) {
      // 按住时笔尖往下漏沙
      for (let j = 0; j < 7; j++) {
        const c = clock / 650 + hash(j * 3.1)
        const p = c % 1
        const x = tip.x + (hash(j * 7.7 + Math.floor(c)) - 0.5) * 5 * m
        const y = tip.y + (p * p * 18 + 1) * m
        ctx.fillStyle = rgb(j % 3 ? C : Ac, 1 - p)
        ctx.fillRect(x - 0.6 * m, y - 0.6 * m, 1.2 * m, 1.2 * m)
      }
      return
    }
    // 吹走的沙粒：风从左往右略向上吹，先慢后快，带一点湍流
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 4; k++) {
        const sd = i * 3.7 + k * 1.9
        const start = local[i] - 110 * (1 - hash(sd))
        if (start <= 0) continue
        const p = start / (L * 0.5 * (0.7 + 0.6 * hash(sd + 1)))
        if (p >= 1) continue
        const s = S[i]
        const lat = (hash(sd + 2) - 0.5) * 2 * HW
        const go = p ** 1.6 * (50 + 50 * hash(sd + 3)) * m
        const ang = -0.35 + (hash(sd + 4) - 0.5) * 0.7
        const x = s.x + s.nx * lat + Math.cos(ang) * go
        const y = s.y + s.ny * lat + Math.sin(ang) * go + Math.sin(p * 7 + sd) * 5 * m * p
        const r = (0.5 + 0.9 * hash(sd + 5)) * m * (1 - 0.5 * p)
        ctx.fillStyle = rgb(p < 0.2 ? lerp(Ac, C, p / 0.2) : C, (1 - p) ** 1.2)
        ctx.fillRect(x - r, y - r, r * 2, r * 2)
      }
    }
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

  /** 烟：笔迹像一根香冒出的细烟，随时间上升、变宽、卷曲；相邻位置一起飘动，所以是一缕缕的而不是一团团的点 */
  smoke(ctx, f) {
    const { S, C, Ac, m } = f
    const n = S.length
    const tint = lerp(C, WHITE, 0.1)
    const ageOf = (s: Sample) => (f.reduced ? 0.4 * (1 - s.u) : f.age(s) / 1000)
    const wisp = (s: Sample, k: number): [number, number] => {
      const a = ageOf(s)
      const rise = ((13 + 5 * k) * a + 5 * a * a) * m
      const drift = (noise(s.d / (45 * m) + k * 13.7 + a * 0.6) - 0.5) * 2 * (5 + 16 * a) * m
      const curl = Math.sin(s.d / (13 * m) + k * 2.1 + a * 2.4) * (1 + 6 * a) * m
      return [s.x + drift + s.nx * curl, s.y - rise + s.ny * curl]
    }
    const fadeOf = (a: number) => Math.max(0, 1 - a / 2.6) ** 1.5
    // 体积：沿每缕烟铺很淡的软团
    for (let i = 0; i < n; i += 2) {
      const s = S[i]
      const al = f.A(s)
      if (al <= 0) continue
      const a = ageOf(s)
      for (let k = 0; k < 2; k++) {
        const sd = i * 1.7 + k * 5.3
        if (hash(sd) < 0.3) continue
        const [x, y] = wisp(s, k)
        const r = (2.5 + 13 * a) * m * (0.7 + 0.6 * hash(sd + 1))
        glowDot(ctx, x, y, r, lerp(tint, Ac, 0.35 * Math.max(0, 1 - a * 2)), 0.15 * fadeOf(a) * al)
      }
    }
    // 细烟丝：越旧越宽越淡
    ctx.lineCap = 'butt'
    for (let k = 0; k < 3; k++) {
      for (let i = 0; i < n - 1; i += 3) {
        const e = Math.min(n - 1, i + 3)
        const mid = S[(i + e) >> 1]
        const a = ageOf(mid)
        const al = f.A(mid) * fadeOf(a) * (k ? 0.3 : 0.5)
        if (al <= 0.004) continue
        ctx.lineWidth = (0.7 + 2.2 * a + k * 0.3) * m
        ctx.strokeStyle = rgb(tint, al)
        ctx.beginPath()
        for (let j = i; j <= e; j++) {
          const [x, y] = wisp(S[j], k)
          j === i ? ctx.moveTo(x, y) : ctx.lineTo(x, y)
        }
        ctx.stroke()
      }
    }
  },

  /** 风雾：雾团被一阵斜上方的微风带走，一边飘一边拉长、卷动、变淡；只用主色 */
  haze(ctx, f) {
    const { C, m, clock, S } = f
    const cut = firstAlive(f)
    if (S.length - cut < 2) return
    const rel = releaseOf(f)
    const wx = 0.9
    const wy = -0.42
    const wa = Math.atan2(wy, wx)
    mistCore(ctx, f, S.slice(cut))
    for (let i = cut; i < S.length; i++) {
      const s = S[i]
      const al = f.A(s)
      if (al <= 0) continue
      const t = f.reduced ? 0.4 : f.age(s) / 1000 + rel * 1.1
      const g = Math.sqrt(t)
      for (let k = 0; k < 2; k++) {
        const sd = i * 2.131 + k * 5.37
        const speed = (10 + 16 * hash(sd)) * m
        const tt = Math.max(0, t - 0.15 - 0.35 * hash(sd + 1))
        // 风先慢后快，再叠一层随时间卷动的横向摆动
        const go = speed * (tt + 0.35 * tt * tt)
        const curl = (noise(sd * 0.53 + clock * 0.0006) - 0.5) * 16 * m * Math.sqrt(tt)
        const side = (hash(sd + 2) - 0.5) * 6 * m
        const r0 = (4 + 3 * hash(sd + 3)) * m
        const r = r0 + 8 * g * m
        ctx.save()
        ctx.translate(s.x + wx * go - wy * curl + s.nx * side, s.y + wy * go + wx * curl + s.ny * side)
        ctx.rotate(wa)
        ctx.scale(1 + Math.min(1.2, tt * 0.9), 1)
        mistPuff(ctx, 0, 0, r, C, 0.15 * al * (r0 / r) * mistThin(sd, g))
        ctx.restore()
      }
    }
  },

  /** 晨光雾：雾团向两侧扩散，颜色在主色和点缀色（晨光）之间缓慢流动，越散越亮；松手后雾往上升着散掉 */
  dawn(ctx, f) {
    const { C, Ac, m, clock } = f
    diffuseMist(
      ctx,
      f,
      (s, sd, t, g) => {
        const warm = clamp01((noise(s.d / (70 * m) - clock * 0.00025) - 0.35) * 1.8) * clamp01(t * 1.5)
        return lerp(lerp(C, Ac, warm * (0.4 + 0.6 * hash(sd + 6))), WHITE, 0.25 * clamp01(g - 0.3))
      },
      (sd, t, rel) => (6 * t + 18 * rel * rel) * m * (0.5 + hash(sd + 5)),
    )
  },

  /** 肥皂泡：从笔迹里冒出、回弹着变大，越大浮得越快；薄膜有彩虹色和窗形高光，破裂时溅出小水珠 */
  bubble(ctx, f) {
    const { S, C, Ac, m, clock } = f
    const n = S.length
    poly(ctx, f, { w: m, col: rgb(lerp(C, WHITE, 0.3), 0.3), alpha: f.A })
    // 笔迹上的细泡沫
    ctx.lineWidth = 0.5
    for (let i = 1; i < n; i += 2) {
      const sd = i * 5.3
      if (hash(sd) < 0.6) continue
      const al = f.A(S[i])
      if (al <= 0) continue
      const s = S[i]
      const o = (hash(sd + 1) - 0.5) * 4 * m
      ctx.strokeStyle = rgb(lerp(C, WHITE, 0.5), 0.55 * al)
      ctx.beginPath()
      ctx.arc(s.x + s.nx * o, s.y + s.ny * o, (0.5 + 0.8 * hash(sd + 2)) * m, 0, TAU)
      ctx.stroke()
    }
    const spray = rgb(lerp(C, WHITE, 0.6))
    for (let i = 2; i < n; i += 4) {
      const sd = i * 1.9
      if (hash(sd) < 0.38) continue
      const s = S[i]
      // 泡泡比笔迹消失得晚
      const al = Math.sqrt(f.A(s))
      if (al <= 0) continue
      const h = hash(sd + 3) ** 1.6
      const R = (2.6 + 6.5 * h) * m
      const t = f.reduced ? 0.5 : f.age(s) / 1000 - 0.05 - 0.3 * hash(sd + 7)
      if (t < 0) continue
      const p = t / (1.1 + 1.4 * hash(sd + 1))
      // 大泡浮得快
      const y = s.y - (t * (6 + 16 * h) + t * t * (4 + 6 * h)) * m
      const x = s.x + Math.sin(t * (2.4 + hash(sd + 4)) + sd) * (2 + 2 * h) * m * Math.min(1, t * 2) + (hash(sd + 5) - 0.5) * 10 * m * t
      if (p < 1) {
        const r = R * (f.reduced ? 1 : Math.max(0, easeOutBack(clamp01(t / 0.28))))
        soapBubble(ctx, x, y, r, C, Ac, al, clock * 0.0012 + sd, f.reduced ? 0 : Math.sin(t * 9 + sd) * 0.05)
        continue
      }
      // 破裂：一圈扩散的水膜，加飞溅的小水珠
      const q = (p - 1) / 0.22
      if (q >= 1) continue
      ctx.globalAlpha = al * (1 - q)
      ctx.strokeStyle = rgb(lerp(C, WHITE, 0.6), 0.7)
      ctx.lineWidth = 0.8 * m * (1 - q)
      ctx.beginPath()
      ctx.arc(x, y, R * (1 + 0.35 * q), 0, TAU)
      ctx.stroke()
      for (let k = 0; k < 8; k++) {
        const a = (k * TAU) / 8 + sd + (hash(sd + k) - 0.5) * 0.5
        const d = R * (1 + (1.2 + 0.8 * hash(sd + k * 2.3)) * q)
        dot(ctx, x + Math.cos(a) * d, y + Math.sin(a) * d + q * q * 5 * m, 0.7 * m * (1 - q * 0.6), spray)
      }
      ctx.globalAlpha = 1
    }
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

  /** 航迹：像船划过水面，两道尾浪向两侧推开成 V 字，中间有横向波纹 */
  wake(ctx, f) {
    const { S, C, Ac, m } = f
    const n = S.length
    const hi = lerp(C, WHITE, 0.5)
    // 越早经过的位置尾浪推得越远，自然形成 V 字
    const spread = (s: Sample) => (f.reduced ? 10 : 3 + 30 * (1 - Math.exp(-f.age(s) / 800))) * m
    const fade = (s: Sample) => f.A(s) * (f.reduced ? 1 : Math.exp(-f.age(s) / 1600))
    for (const side of [-1, 1]) {
      poly(ctx, f, { w: 1.4 * m, col: rgb(hi, 0.85), off: (s) => side * spread(s), alpha: (s) => fade(s) * 0.85 })
      poly(ctx, f, { w: 0.8 * m, col: rgb(C, 0.5), off: (s) => side * (spread(s) + 2.5 * m), alpha: (s) => fade(s) * 0.5 })
    }
    ctx.lineWidth = 0.9 * m
    for (let i = 4; i < n; i += 6) {
      const s = S[i]
      const a = fade(s) * 0.5
      if (a <= 0.01) continue
      const w = spread(s) * 0.92
      const back = w * 0.35
      ctx.strokeStyle = rgb(C, a)
      ctx.beginPath()
      ctx.moveTo(s.x + s.nx * w, s.y + s.ny * w)
      ctx.quadraticCurveTo(s.x - s.tx * back, s.y - s.ty * back, s.x - s.nx * w, s.y - s.ny * w)
      ctx.stroke()
    }
    poly(ctx, f, { w: 2.4 * m, col: rgb(C, 0.35), alpha: f.A })
    poly(ctx, f, { w: 0.9 * m, col: rgb(hi), alpha: f.A })
    if (f.down) {
      const t = S[n - 1]
      glowDot(ctx, t.x, t.y, 7 * m, hi, 0.6)
      dot(ctx, t.x, t.y, 1.6 * m, rgb(Ac))
    }
  },

  /** 星河：中间密、两边疏的星尘组成发光带并慢慢散开，偶尔有带星芒的亮星 */
  galaxy(ctx, f) {
    const { S, C, Ac, m, clock } = f
    ctx.globalCompositeOperation = 'lighter'
    poly(ctx, f, { w: 16 * m, col: rgb(C, 0.04), alpha: f.A })
    poly(ctx, f, { w: 7 * m, col: rgb(C, 0.08), alpha: f.A })
    poly(ctx, f, { w: 2 * m, col: rgb(lerp(C, Ac, 0.5), 0.3), alpha: f.A })
    for (let i = 0; i < S.length; i++) {
      const s = S[i]
      const al = f.A(s)
      if (al <= 0) continue
      const age = f.age(s) / 1000
      for (let k = 0; k < 3; k++) {
        const seed = i * 3.1 + k * 1.7
        // 三个均匀随机数相加近似正态分布，中间密两边疏
        const g = (hash(seed) + hash(seed + 1) + hash(seed + 2) - 1.5) / 1.5
        const o = g * (5 + 4 * age) * m
        const along = (hash(seed + 3) - 0.5) * 3 * m
        const tw = f.reduced ? 1 : 0.5 + 0.5 * Math.sin(clock * 0.006 + seed * 11)
        const r = (0.35 + 0.55 * hash(seed + 5)) * m
        ctx.fillStyle = rgb(k === 0 ? WHITE : hash(seed + 4) < 0.5 ? C : Ac, al * (0.35 + 0.65 * tw) * (1 - Math.abs(g) * 0.5))
        ctx.fillRect(s.x + s.nx * o + s.tx * along - r, s.y + s.ny * o + s.ty * along - r, r * 2, r * 2)
      }
    }
    for (let i = 5; i < S.length; i += 7) {
      const seed = i * 7.7
      if (hash(seed) > 0.45) continue
      const s = S[i]
      const al = f.A(s)
      if (al <= 0) continue
      const o = (hash(seed + 1) - 0.5) * 10 * m
      const x = s.x + s.nx * o
      const y = s.y + s.ny * o
      const tw = f.reduced ? 1 : 0.55 + 0.45 * Math.sin(clock * 0.009 + seed * 5)
      const R = (hash(seed + 2) > 0.7 ? 9 : 5) * m * tw
      glowDot(ctx, x, y, R * 0.9, hash(seed + 3) < 0.5 ? C : Ac, 0.5 * al)
      spikes(ctx, x, y, R, rgb(lerp(Ac, WHITE, 0.5), 0.8 * al), 0.6 * m)
      dot(ctx, x, y, m, rgb(WHITE, al))
    }
  },

  /** 星座：沿途点亮几颗星并用细线连起来；松手后连线先消失，星星再闪烁着熄灭 */
  constellation(ctx, f) {
    const { S, C, Ac, m, clock } = f
    const n = S.length
    // 从起点往后按不等间距挑星位，笔画变长时已选的星位不变
    const nodes = [0]
    for (let i = 1; i < n; i++) {
      const last = nodes[nodes.length - 1]
      if (S[i].d - S[last].d >= (26 + 22 * hash(last * 1.3)) * m) nodes.push(i)
    }
    const tail = nodes[nodes.length - 1]
    if (!f.down && tail !== n - 1 && S[n - 1].d - S[tail].d > 8 * m) nodes.push(n - 1)
    ctx.lineWidth = 0.9 * m
    for (let j = 1; j < nodes.length; j++) {
      const a = S[nodes[j - 1]]
      const b = S[nodes[j]]
      const al = clamp01(f.A(b) * 1.6 - 0.6)
      if (al <= 0) continue
      const g = f.reduced ? 1 : clamp01(f.age(b) / 220)
      ctx.strokeStyle = rgb(lerp(C, WHITE, 0.3), 0.55 * al)
      line(ctx, a.x, a.y, a.x + (b.x - a.x) * g, a.y + (b.y - a.y) * g)
    }
    if (f.down) {
      const a = S[nodes[nodes.length - 1]]
      const t = S[n - 1]
      ctx.setLineDash([2 * m, 4 * m])
      ctx.strokeStyle = rgb(C, 0.5)
      line(ctx, a.x, a.y, t.x, t.y)
      ctx.setLineDash([])
    }
    ctx.globalCompositeOperation = 'lighter'
    for (let i = 2; i < n; i += 5) {
      const seed = i * 9.1
      if (hash(seed) > 0.35) continue
      const s = S[i]
      const al = f.A(s)
      if (al <= 0) continue
      const o = (hash(seed + 1) - 0.5) * 34 * m
      const tw = f.reduced ? 1 : 0.4 + 0.6 * Math.sin(clock * 0.005 + seed) ** 2
      dot(ctx, s.x + s.nx * o, s.y + s.ny * o, 0.7 * m, rgb(lerp(C, WHITE, 0.6), al * 0.7 * tw))
    }
    for (const i of nodes) {
      const s = S[i]
      const al = Math.sqrt(f.A(s))
      if (al <= 0) continue
      const seed = i * 4.3
      const pop = f.reduced ? 1 : Math.max(0, easeOutBack(clamp01(f.age(s) / 260)))
      const tw = f.reduced ? 1 : 0.65 + 0.35 * Math.sin(clock * 0.007 + seed * 3)
      const big = hash(seed) > 0.6
      const R = (big ? 8 : 5) * m * pop * tw
      glowDot(ctx, s.x, s.y, R * 1.4, C, 0.45 * al)
      spikes(ctx, s.x, s.y, R, rgb(big ? Ac : lerp(C, WHITE, 0.4), 0.9 * al), 0.7 * m)
      dot(ctx, s.x, s.y, (big ? 1.8 : 1.2) * m * pop, rgb(WHITE, al))
    }
  },

  /** 灯管：带玻璃管和电极的霓虹灯，落笔闪几下才稳定，松手闪两下断电，只剩玻璃管淡出 */
  tube(ctx, f) {
    const { S, C, m, clock } = f
    const n = S.length
    let p = 1
    if (!f.reduced) {
      if (f.down) {
        const on = clock - S[0].t
        p = on < 260 ? (hash(Math.floor(on / 40) * 1.7) < 0.45 ? 0.15 : 1) : hash(Math.floor(clock / 70)) < 0.04 ? 0.6 : 1
      } else p = f.released < 320 ? (hash(Math.floor(f.released / 45) + 3) < 0.55 ? 0.12 : 1) : 0
    }
    poly(ctx, f, { w: 5 * m, col: rgb(lerp(C, WHITE, 0.7), 0.12), alpha: f.A })
    for (const side of [-1, 1]) poly(ctx, f, { w: 0.6 * m, col: 'rgba(255,255,255,0.22)', off: () => side * 2.4 * m, alpha: f.A })
    if (p > 0) {
      ctx.globalCompositeOperation = 'lighter'
      for (const [w, a] of [[30, 0.025], [19, 0.045], [11, 0.09], [6.5, 0.2]]) poly(ctx, f, { w: w * m, col: rgb(C, a * p), alpha: f.A })
      poly(ctx, f, { w: 3.2 * m, col: rgb(C, 0.9 * p), alpha: f.A })
      poly(ctx, f, { w: 1.6 * m, col: rgb(lerp(C, WHITE, 0.6), 0.95 * p), alpha: f.A })
      poly(ctx, f, { w: 0.7 * m, col: rgb(WHITE, 0.8 * p), alpha: f.A })
      ctx.globalCompositeOperation = 'source-over'
    }
    // 两端的金属电极帽
    const cap = (s: Sample, outward: number) => {
      const al = f.A(s)
      if (al <= 0) return
      ctx.save()
      ctx.translate(s.x, s.y)
      ctx.rotate(Math.atan2(s.ty, s.tx) + (outward < 0 ? Math.PI : 0))
      ctx.globalAlpha = al
      ctx.fillStyle = '#4a4b52'
      ctx.fillRect(0, -2 * m, 4.5 * m, 4 * m)
      ctx.fillStyle = '#8b8d96'
      ctx.fillRect(0, -2 * m, 4.5 * m, m)
      ctx.restore()
    }
    cap(S[0], -1)
    if (!f.down) cap(S[n - 1], 1)
  },

  /** 双管跑马：主色和点缀色两根平行灯管，亮度脉冲从起点跑向笔尖 */
  dual(ctx, f) {
    const { C, Ac, m, clock } = f
    ctx.globalCompositeOperation = 'lighter'
    const chase = (s: Sample) => (f.reduced ? 1 : 0.45 + 0.55 * Math.max(0, Math.sin(s.d * 0.045 - clock * 0.012)) ** 3)
    const tubes: [RGB, number][] = [[C, -2.8 * m], [Ac, 2.8 * m]]
    for (const [col, o] of tubes) {
      const off = () => o
      for (const [w, a] of [[16, 0.05], [9, 0.1], [4.5, 0.3]]) poly(ctx, f, { w: w * m, col: rgb(col, a), off, alpha: (s) => f.A(s) * chase(s) })
      poly(ctx, f, { w: 2 * m, col: rgb(lerp(col, WHITE, 0.55), 0.95), off, alpha: (s) => f.A(s) * (0.6 + 0.4 * chase(s)) })
    }
  },

  /** 光纤：几根细光纤互相缠绕，带拖尾的光脉冲不断从起点跑到笔尖 */
  fiber(ctx, f) {
    const { S, C, Ac, m, clock, D } = f
    const n = S.length
    const K = 4
    ctx.globalCompositeOperation = 'lighter'
    const twist = (k: number) => (s: Sample) => Math.sin(s.d * 0.05 + (k * TAU) / K + clock * 0.0015) * 3.5 * m
    for (let k = 0; k < K; k++) poly(ctx, f, { w: 0.9 * m, col: rgb(lerp(C, Ac, k / (K - 1)), 0.45), off: twist(k), alpha: f.A })
    const len = 34 * m
    const gap = 90 * m
    ctx.lineCap = 'butt'
    ctx.lineWidth = 2.2 * m
    const pulse = lerp(Ac, WHITE, 0.35)
    for (let k = 0; k < K; k++) {
      const o = twist(k)
      for (let pos = ((clock * 0.3 + (k * gap) / K) % gap) - gap; pos < D + len; pos += gap) {
        const a0 = Math.max(1, Math.floor((pos - len) / 3))
        const a1 = Math.min(n - 1, Math.floor(pos / 3))
        for (let i = a0; i <= a1; i++) {
          const s = S[i]
          const p = S[i - 1]
          const al = f.A(s)
          if (al <= 0) continue
          ctx.strokeStyle = rgb(pulse, clamp01((s.d - (pos - len)) / len) ** 2 * al)
          line(ctx, p.x + p.nx * o(p), p.y + p.ny * o(p), s.x + s.nx * o(s), s.y + s.ny * o(s))
        }
        if (pos >= 0 && pos <= D) {
          const s = S[Math.min(n - 1, Math.round(pos / 3))]
          glowDot(ctx, s.x + s.nx * o(s), s.y + s.ny * o(s), 5 * m, lerp(Ac, WHITE, 0.3), 0.6 * f.A(s))
        }
      }
    }
  },

  /** 极光：轨迹上方垂着一片光幕，从主色渐变到点缀色，高度和亮度缓缓起伏 */
  aurora(ctx, f) {
    const { S, C, Ac, m, clock } = f
    ctx.globalCompositeOperation = 'lighter'
    ctx.lineCap = 'butt'
    ctx.lineWidth = 3.4 * m
    for (const s of S) {
      const al = f.A(s)
      if (al <= 0) continue
      const nz = noise(s.d / 45 + clock * 0.0003)
      const b = 0.35 + 0.65 * noise(s.d / 14 - clock * 0.0011)
      const h = (14 + 26 * nz) * m * (0.5 + 0.5 * al)
      const sway = (noise(s.d / 60 + clock * 0.0005) - 0.5) * 10 * m
      const g = ctx.createLinearGradient(s.x, s.y + 2 * m, s.x + sway, s.y - h)
      g.addColorStop(0, rgb(lerp(C, WHITE, 0.3), 0.5 * b * al))
      g.addColorStop(0.25, rgb(C, 0.28 * b * al))
      g.addColorStop(1, rgb(lerp(C, Ac, nz), 0))
      ctx.strokeStyle = g
      line(ctx, s.x, s.y + 2 * m, s.x + sway, s.y - h)
    }
    ctx.lineCap = 'round'
    poly(ctx, f, { w: 1.4 * m, col: rgb(lerp(C, WHITE, 0.6), 0.8), alpha: f.A })
  },

  /** 切割：笔尖白热并往后喷火花，切口从白热冷却成点缀色再变成主色 */
  cutter(ctx, f) {
    const { S, C, Ac, m, clock } = f
    const n = S.length
    const heat = (s: Sample) => (f.reduced ? 0.3 : Math.exp(-f.age(s) / 420))
    poly(ctx, f, { w: 1.6 * m, col: rgb(lerp(C, BLACK, 0.2), 0.85), alpha: f.A })
    ctx.globalCompositeOperation = 'lighter'
    poly(ctx, f, { w: 4 * m, col: rgb(C, 0.12), alpha: f.A })
    ctx.lineCap = 'butt'
    for (let i = 1; i < n; i++) {
      const s = S[i]
      const p = S[i - 1]
      const al = f.A(s)
      const h = heat(s)
      if (al <= 0 || h < 0.02) continue
      const col = h > 0.5 ? lerp(Ac, WHITE, (h - 0.5) * 1.6) : lerp(C, Ac, h * 2)
      ctx.globalAlpha = al
      ctx.strokeStyle = rgb(col, 0.1 * h)
      ctx.lineWidth = 10 * m
      line(ctx, p.x, p.y, s.x, s.y)
      ctx.strokeStyle = rgb(col, 0.55 * h)
      ctx.lineWidth = 3.2 * m
      line(ctx, p.x, p.y, s.x, s.y)
      ctx.strokeStyle = rgb(WHITE, 0.9 * h * h)
      ctx.lineWidth = 1.1 * m
      line(ctx, p.x, p.y, s.x, s.y)
    }
    ctx.globalAlpha = 1
    if (!f.down) return
    const t = S[n - 1]
    glowDot(ctx, t.x, t.y, 14 * m, Ac, 0.55)
    glowDot(ctx, t.x, t.y, 5 * m, WHITE, 0.9)
    if (f.reduced) return
    // 火花按时间循环生成，每一轮换一组方向和速度，带重力下坠
    const back = Math.atan2(-t.ty, -t.tx)
    ctx.lineWidth = 0.9 * m
    for (let j = 0; j < 16; j++) {
      const c = clock / 420 + hash(j * 1.3)
      const ph = c % 1
      const cyc = Math.floor(c)
      const a = back + (hash(j * 5.1 + cyc) - 0.5) * 2.2
      const sp = (14 + 30 * hash(j * 2.7 + cyc)) * m
      const x = t.x + Math.cos(a) * sp * ph
      const y = t.y + Math.sin(a) * sp * ph + 26 * ph * ph * m
      ctx.strokeStyle = rgb(lerp(Ac, WHITE, 0.4), 1 - ph)
      line(ctx, x, y, x - Math.cos(a) * sp * 0.08, y - (Math.sin(a) * sp + 52 * ph * m) * 0.08)
    }
  },

  /** 全息：扫描线光带、红青色差，偶尔横向错位的故障切片，笔尖是闪烁的方框光标 */
  holo(ctx, f) {
    const { S, C, Ac, m, clock } = f
    const n = S.length
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const s of S) {
      x0 = Math.min(x0, s.x)
      y0 = Math.min(y0, s.y)
      x1 = Math.max(x1, s.x)
      y1 = Math.max(y1, s.y)
    }
    const pad = 14 * m
    const g = f.reduced ? 0 : Math.floor(clock / 80)
    const core = (dx: number, col: RGB, w: number, a: number) => {
      ctx.save()
      ctx.translate(dx, 0)
      poly(ctx, f, { w, col: rgb(col, a), alpha: f.A })
      ctx.restore()
    }
    ctx.globalCompositeOperation = 'lighter'
    // 宽光带只在一条条横线里显示，横线缓缓上移
    ctx.save()
    ctx.beginPath()
    const ph = f.reduced ? 0 : (clock * 0.02) % 3
    for (let y = y0 - pad - 3 + ph; y < y1 + pad; y += 3) ctx.rect(x0 - pad, y, x1 - x0 + pad * 2, 1.5)
    ctx.clip()
    poly(ctx, f, { w: 9 * m, col: rgb(C, 0.35), alpha: f.A })
    ctx.restore()
    core(-1.3 * m, [255, 60, 110], 1.3 * m, 0.55)
    core(1.3 * m, [60, 220, 255], 1.3 * m, 0.55)
    core(0, lerp(C, WHITE, 0.55), 1.2 * m, 0.95)
    if (!f.reduced && hash(g * 1.37) < 0.4) {
      for (let k = 0; k < 2; k++) {
        const yy = y0 - pad + hash(g * 3.1 + k) * (y1 - y0 + pad * 2)
        ctx.save()
        ctx.beginPath()
        ctx.rect(x0 - pad - 20 * m, yy, x1 - x0 + pad * 2 + 40 * m, (3 + 10 * hash(g * 5.7 + k)) * m)
        ctx.clip()
        ctx.translate((hash(g * 7.3 + k) - 0.5) * 16 * m, 0)
        poly(ctx, f, { w: 3 * m, col: rgb(Ac, 0.9), alpha: f.A })
        ctx.restore()
      }
    }
    if (f.down && (f.reduced || Math.floor(clock / 260) % 2)) {
      const t = S[n - 1]
      const q = 4.5 * m
      ctx.strokeStyle = rgb(Ac, 0.9)
      ctx.lineWidth = m
      ctx.strokeRect(t.x - q, t.y - q, q * 2, q * 2)
    }
  },

  /** 方块：带倒角的立体方块，出现时弹一下；松手后从起点开始一块块掉下去 */
  blocks(ctx, f) {
    const { S, C, Ac, m, L } = f
    const g = Math.max(6, Math.round(8 * m))
    const tones = [C, lerp(C, Ac, 0.5), Ac, lerp(C, WHITE, 0.35)]
    for (const c of pixelCells(S, g, false)) {
      const seed = c.cx * 13.1 + c.cy * 7.7
      let x = c.cx * g
      let y = c.cy * g
      let a = 1
      let rot = 0
      if (!f.down) {
        if (f.reduced) {
          a = f.A(c.s)
          if (a <= 0) continue
        } else {
          const t = (f.released - L * (0.05 + 0.4 * c.s.u) - 120 * hash(seed)) / 1000
          if (t > 0.55) continue
          if (t > 0) {
            y += 800 * t * t * m
            x += (hash(seed + 1) - 0.5) * 60 * t * m
            rot = (hash(seed + 2) - 0.5) * 5 * t
            a = 1 - t / 0.55
          }
        }
      }
      const pop = f.reduced ? 1 : Math.max(0, easeOutBack(clamp01(f.age(c.s) / 180)))
      const col = tones[Math.floor(hash(seed + 3) * 4)]
      const h = g / 2 - 0.5
      const b = Math.max(1, g * 0.18)
      ctx.save()
      ctx.globalAlpha = a
      ctx.translate(x + g / 2, y + g / 2)
      ctx.rotate(rot)
      ctx.scale(pop, pop)
      ctx.fillStyle = rgb(col)
      ctx.fillRect(-h, -h, h * 2, h * 2)
      ctx.fillStyle = rgb(lerp(col, WHITE, 0.45))
      ctx.fillRect(-h, -h, h * 2, b)
      ctx.fillRect(-h, -h, b, h * 2)
      ctx.fillStyle = rgb(lerp(col, BLACK, 0.35))
      ctx.fillRect(-h, h - b, h * 2, b)
      ctx.fillRect(h - b, -h, b, h * 2)
      ctx.restore()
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
    wave: style,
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
