/**
 * 轨迹笔刷：桌面浮层和设置页预览共用的绘制逻辑。
 *
 * 每款笔刷都是纯函数，不保存粒子状态。火星、萤火虫、气泡等的位置由采样序号的 hash 和时间推出，
 * 所以同一笔画在任意时刻都能独立重画，浮层与预览画出来的结果一致。
 * 坐标、线宽、纹样间距都以 CSS 像素为单位，调用方负责把画布变换设成 devicePixelRatio。
 */

export const BRUSH_IDS = [
  'solid', 'comet', 'blade', 'ink', 'petal', 'ember', 'lightning', 'pearl', 'echo', 'ripple', 'stars',
  'neon', 'flow', 'laser', 'pixel', 'ribbon', 'lightpaint', 'inkbleed', 'sketch', 'dust',
  'vine', 'firefly', 'flame', 'smoke', 'bubble',
] as const
export type BrushId = (typeof BRUSH_IDS)[number]

export const isBrush = (v: unknown): v is BrushId => typeof v === 'string' && (BRUSH_IDS as readonly string[]).includes(v)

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
  ink: { accent: '#ffffff', lifetime: 1100 },
  petal: { accent: '#ffe3a4', lifetime: 1400 },
  ember: { accent: '#ffd36b', lifetime: 1300 },
  lightning: { accent: '#ffffff', lifetime: 700 },
  pearl: { accent: '#ffffff', lifetime: 1100 },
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

/* ================= 笔刷 ================= */

const BRUSHES: Record<BrushId, (ctx: Ctx, f: Frame) => void> = {
  solid(ctx, f) {
    path(ctx, f, { w: BASE_WIDTH * f.m, col: rgb(f.C), chunk: 8 })
  },

  comet(ctx, f) {
    const { C, m } = f
    segments(ctx, f, (s, n, wave, seg) => {
      const tail = Math.max(0.1, 1 - f.age(s) / 700)
      seg(1 + 5 * tail, rgb(C))
      if (n % 7 === 0) dot(ctx, s.x + s.nx * 7 * wave, s.y + s.ny * 7 * wave, 1.2 * m, rgb(f.Ac))
    })
  },

  blade(ctx, f) {
    segments(ctx, f, (s, _n, _w, seg) => {
      const belly = Math.sin(Math.PI * s.u)
      seg(1 + 12 * belly, rgb(f.C))
      seg(1.5, rgb(f.Ac), 4 * belly)
    })
  },

  ink(ctx, f) {
    segments(ctx, f, (s, _n, wave, seg) => {
      const spread = 2 + 4 * Math.sin(s.u * Math.PI) ** 2
      for (const j of [-1, -0.5, 0.2, 1]) seg(j === 0.2 ? 2.6 : 1.4, rgb(f.C), j * spread + wave * 0.6)
    })
  },

  petal(ctx, f) {
    const { m } = f
    segments(ctx, f, (s, n, _w, seg) => {
      seg(0.8, rgb(f.C))
      if (n % 8) return
      const drop = f.age(s) * 0.019
      for (let k = 0; k < 5; k++) {
        const a = k * 1.256 + n + drop * 0.06
        dot(ctx, s.x + 3 * Math.cos(a) * m, s.y + drop + 3 * Math.sin(a) * m, 2.4 * m, rgb(f.C))
      }
      dot(ctx, s.x, s.y + drop, 1.5 * m, rgb(f.Ac))
    })
  },

  ember(ctx, f) {
    const { m } = f
    segments(ctx, f, (s, n, _w, seg) => {
      seg(2, rgb(f.C))
      if (n % 3) return
      const lift = 3 + Math.abs(9 * Math.sin(n * 8)) + f.age(s) * 0.036
      dot(ctx, s.x + Math.sin(n) * 4, s.y - lift, (1 + (n % 2)) * Math.max(0.6, m * 0.7), rgb(f.Ac))
    })
  },

  lightning(ctx, f) {
    const { S, clock, C, Ac, m } = f
    const frame = Math.floor(clock / 55)
    const flicker = 0.7 + 0.3 * hash(frame * 3.1)
    const J = (s: Sample) => {
      const q = s.d / 9
      const k = Math.floor(q)
      const a = hash(k * 7.3 + frame) - 0.5
      const b = hash((k + 1) * 7.3 + frame) - 0.5
      return (a + (b - a) * (q - k)) * 12 * m * Math.min(1, (1 - s.u) * 8 + 0.25)
    }
    ctx.globalCompositeOperation = 'lighter'
    path(ctx, f, { w: 9 * m, col: rgb(C, 0.12), a: flicker, off: J })
    path(ctx, f, { w: 3 * m, col: rgb(C, 0.85), a: flicker, off: J })
    path(ctx, f, { w: 1.1 * m, col: rgb(Ac), a: flicker, off: J })
    const g = Math.floor(clock / 110)
    ctx.lineWidth = 1.3 * m
    ctx.strokeStyle = rgb(C, 0.9)
    for (let i = 4; i < S.length; i += 7) {
      const s = S[i]
      if (hash(i * 3.3 + g) > 0.3) continue
      const al = f.A(s) * flicker
      if (al <= 0) continue
      let x = s.x + s.nx * J(s)
      let y = s.y + s.ny * J(s)
      const side = hash(i + g * 0.7) < 0.5 ? -1 : 1
      let ang = Math.atan2(s.ny * side + s.ty * 0.4, s.nx * side + s.tx * 0.4)
      ctx.globalAlpha = al
      ctx.beginPath()
      ctx.moveTo(x, y)
      for (let k = 0; k < 4; k++) {
        ang += (hash(i * 1.7 + k * 9 + g) - 0.5) * 1.4
        const l = (5 + 6 * hash(i + k * 3 + g)) * m
        x += Math.cos(ang) * l
        y += Math.sin(ang) * l
        ctx.lineTo(x, y)
      }
      ctx.stroke()
    }
    ctx.globalAlpha = 1
    const tip = S[S.length - 1]
    if (f.down && !f.reduced) {
      for (let j = 0; j < 7; j++) {
        const c = clock / 240 + hash(j)
        const p = c % 1
        const a = hash(j * 9.1 + Math.floor(c)) * TAU
        const d = (4 + p * 20) * m
        ctx.fillStyle = rgb(Ac, 1 - p)
        ctx.fillRect(tip.x + Math.cos(a) * d, tip.y + Math.sin(a) * d, 1.6 * m, 1.6 * m)
      }
    }
    if (f.released >= 0 && f.released < 140 && !f.reduced) {
      path(ctx, f, { w: 5 * m, col: rgb(Ac, 0.7), a: 1 - f.released / 140, off: J })
    }
  },

  pearl(ctx, f) {
    const { m } = f
    segments(ctx, f, (s, n, _w, seg) => {
      seg(1.1, rgb(f.C))
      if (n % 3) return
      const r = (n % 6 ? 2.3 : 4) * Math.max(0.7, m * 0.8)
      dot(ctx, s.x, s.y, r, rgb(f.C))
      dot(ctx, s.x - r * 0.3, s.y - r * 0.35, r * 0.3, rgb(f.Ac))
    })
  },

  echo(ctx, f) {
    segments(ctx, f, (_s, _n, wave, seg) => {
      const al = ctx.globalAlpha
      seg(3.2, rgb(f.C))
      ctx.globalAlpha = al * 0.5
      seg(2, rgb(f.C), 5 + 3 * wave)
      ctx.globalAlpha = al * 0.27
      seg(1.8, rgb(f.C), 10 + 5 * wave)
      ctx.globalAlpha = al
    })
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
}

/**
 * 画一笔。now 是 performance.now()；reduced 为 true 时冻结动画、缩短留痕。
 * colorOverride 用于未匹配时整笔换成未匹配色。
 */
export function drawStroke(ctx: Ctx, stroke: Stroke, now: number, reduced = false, colorOverride?: string) {
  const { style } = stroke
  const S = resample(stroke.points, 3)
  if (S.length < 2) return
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
  }
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  BRUSHES[style.brush](ctx, f)
  ctx.restore()
}
