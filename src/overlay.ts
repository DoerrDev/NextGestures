import { listen } from '@tauri-apps/api/event'
import { initLang } from './langInit'
import { ScriptTrail } from './skins/scriptTrail'
import { t } from './i18n'
import { invoke } from '@tauri-apps/api/core'
import type { Rect } from './common/image'

import { APPEARANCE_KEY, ENABLED_KEY, hintDecoration, readOverlayAppearance, resolveTrail, type TrailStyle } from './skins/appearance'
import { drawStroke, StrokeStack, type Stroke, type TrailPoint } from './skins/brushes'

interface HintPlacement {
  bounds: Rect
  coordinates_in_screen_points: boolean
}

interface TrailBegin {
  id: number
  origin: [number, number]
  coordinates_in_screen_points: boolean
  hint_placement: HintPlacement | null
  color: string
  width: number
  show_trail: boolean
  glow_color: string
  glow_blur: number
  miss_color: string
  hint_font_size: number
  hint_color: string
  hint_offset_x: number
  hint_offset_y: number
}

interface GestureHint {
  name: string
  font_size: number
  color: string
  offset_x: number
  offset_y: number
  placement: HintPlacement | null
}

interface GestureHintPreview {
  font_size: number
  color: string
  offset_x: number
  offset_y: number
}

const canvas = document.getElementById('trail') as HTMLCanvasElement
const label = document.getElementById('label') as HTMLDivElement
const ctx = canvas.getContext('2d')!

let origin: [number, number] = [0, 0]
let coordinatesInScreenPoints = false
let baseStyle = {
  color: '#4d4dff',
  width: 3,
  showTrail: true,
  glowColor: '#00caf2',
  glowBlur: 8,
  missColor: '#a1a1a1',
}
let appearance = readOverlayAppearance()
let style = resolveTrail(baseStyle, appearance)
let baseHint = { fontSize: 18, color: '#fff' }
let labelMode: 'preview' | 'toast' | 'settings' | null = null
let labelTimer = 0
let leaveTimer = 0
let labelOffset: [number, number] = [0, 0]
let labelPlacement: HintPlacement | null = null
let trailHintPlacement: HintPlacement | null = null

/** 一笔轨迹：点为 CSS 像素，带到达时间；外观在起笔时定下，消退中换皮肤也不影响已松手的笔画 */
interface LiveStroke extends Stroke {
  id: number
  drawn: number
  /** 诊断用：本笔执行的帧数和等待一帧的最长时间 */
  frames: number
  delay: number
  style: TrailStyle
  matched: boolean
}
/** 正在画的一笔，加上最多一笔松手后仍在消退的笔画（快速连续手势时上一笔在这里继续消退） */
const trails = new StrokeStack<LiveStroke>(1)
let raf = 0
/**
 * 画布上是否有内容。实测只擦包围盒反而更费 GPU：整张 clearRect 能让 Chromium 直接丢弃旧帧，
 * 局部擦除则要保留并拷贝上一帧，所以仍整张清，只是空画布时跳过
 */
let dirty = false
let releaseCanvasTimer = 0
let appliedFilter = ''
let trailEndTimer = 0
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const registrations: Promise<unknown>[] = []
const scriptTrail = new ScriptTrail()
let scriptSource: string | undefined
let scriptRevision = 0
async function refreshScript() {
  const revision = ++scriptRevision
  scriptTrail.stop()
  scriptSource = undefined
  const value = await invoke<string | null>('active_skin_script').catch(() => null)
  if (revision === scriptRevision) scriptSource = value ?? undefined
}
registrations.push(listen('skin:changed', refreshScript).then(refreshScript))
const replayHandlers = new Map<string, (payload: unknown) => void>()

function onOverlayEvent<T>(event: string, handle: (payload: T) => void) {
  replayHandlers.set(event, (payload) => handle(payload as T))
  registrations.push(listen<T>(event, ({ payload }) => handle(payload)))
}

label.addEventListener('animationend', (e) => {
  if (e.animationName !== 'hint-drop-in' || !labelMode) return
  label.classList.remove('visible')
  label.classList.add('static')
})

/** 赋值 canvas.width 即使数值不变也会重新分配整张全屏位图并重置上下文，只在尺寸真的变化时做 */
function resize() {
  const dpr = window.devicePixelRatio || 1
  const w = Math.round(window.innerWidth * dpr)
  const h = Math.round(window.innerHeight * dpr)
  if (canvas.width === w && canvas.height === h) return
  canvas.width = w
  canvas.height = h
  dirty = false
}

function clearDirty() {
  if (!dirty) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  dirty = false
}

// Report only unusually late scheduled frames, never individual mouse points.
let scheduledAt = 0
function schedule() {
  if (!raf) {
    scheduledAt = performance.now()
    raf = requestAnimationFrame(repaint)
  }
}
function diagnostic(kind: string, ms = 0) {
  void invoke('overlay_diagnostic', { kind, ms }).catch(() => {})
}
canvas.addEventListener('contextlost', () => diagnostic('lost'))
canvas.addEventListener('contextrestored', () => {
  diagnostic('restored')
  if (trails.active) schedule()
})

document.addEventListener('visibilitychange', () => diagnostic(document.hidden ? 'hidden' : 'visible'))

/** 辉光交给 CSS drop-shadow 由合成器出，不会逐段叠加也不吃 CPU */
function applyGlow(stroke: LiveStroke | undefined) {
  const glow = stroke?.matched && stroke.style.glowBlur > 0 ? stroke.style : null
  // 每帧重设同样的 filter 也会触发样式重算
  const filter = glow ? `drop-shadow(0 0 ${glow.glowBlur}px ${glow.glowColor})` : 'none'
  if (filter !== appliedFilter) {
    canvas.style.filter = filter
    appliedFilter = filter
  }
}

/**
 * 画出所有可见笔画。实线按住时只随新点重画；动态笔刷和消退中的笔画逐帧重画，
 * 全部消退后停止，空闲时不占用帧。
 */
function repaint(now = performance.now()) {
  raf = 0
  const delay = performance.now() - scheduledAt
  if (delay >= 250) diagnostic('delay', Math.round(delay))
  if (trails.active) {
    trails.active.frames++
    trails.active.delay = Math.max(trails.active.delay, delay)
  }
  const reduced = reducedMotion.matches
  const strokes = trails.visible(now, reduced)
  clearDirty()
  applyGlow(strokes[strokes.length - 1])
  if (!strokes.length) {
    // 清空像素仍保留虚拟桌面大小的位图。CSS 保持满屏，下一笔由 resize 恢复分辨率。
    if (!releaseCanvasTimer && canvas.width > 1) {
      releaseCanvasTimer = window.setTimeout(() => {
        releaseCanvasTimer = 0
        if (trails.active || trails.fading.length) return
        canvas.width = canvas.height = 1
      }, 30_000)
    }
    return
  }
  if (releaseCanvasTimer) {
    window.clearTimeout(releaseCanvasTimer)
    releaseCanvasTimer = 0
  }
  if (!baseStyle.showTrail && !trails.fading.length) return
  resize()
  const dpr = window.devicePixelRatio || 1
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  for (const s of strokes) {
    if (s.points.length < 2) continue
    drawStroke(ctx, s, now, reduced, s.matched ? undefined : s.style.missColor)
    s.drawn = s.points.length
    dirty = true
  }
  ctx.resetTransform()
  const { active } = trails
  if (trails.fading.length || (active && active.points.length > 1 && active.style.brush !== 'solid' && !reduced)) schedule()
}

window.addEventListener('resize', () => {
  if (trails.active || trails.fading.length) schedule()
  if (labelMode) placeLabel()
})
reducedMotion.addEventListener('change', () => schedule())

/** 后端坐标以虚拟桌面左上角为原点；Windows 是物理像素，macOS 是屏幕点。统一换成 CSS 像素 */
function toLocal(p: [number, number], t: number): TrailPoint {
  const scale = coordinatesInScreenPoints ? 1 : window.devicePixelRatio || 1
  return { x: (p[0] - origin[0]) / scale, y: (p[1] - origin[1]) / scale, t }
}

// One summary per visible stroke. Drawn counts points passed to Canvas,
// not a guarantee that the compositor displayed the frame.
function reportTrail(replaced: boolean) {
  const s = trails.active
  if (!s?.id || !baseStyle.showTrail) return
  const delay = Math.round(Math.max(s.delay, raf ? performance.now() - scheduledAt : 0))
  void invoke('trail_summary', {
    id: s.id, received: s.points.length, drawn: s.drawn, replaced,
    frames: s.frames, delay, hidden: document.hidden,
  }).catch(() => {})
}

onOverlayEvent<TrailBegin>('trail:begin', (payload) => {
  reportTrail(true)
  window.clearTimeout(trailEndTimer)
  if (labelMode !== 'settings') hideLabel(false)
  origin = payload.origin
  coordinatesInScreenPoints = payload.coordinates_in_screen_points
  trailHintPlacement = payload.hint_placement
  baseStyle = {
    color: payload.color,
    width: payload.width,
    showTrail: payload.show_trail,
    glowColor: payload.glow_color,
    glowBlur: payload.glow_blur,
    missColor: payload.miss_color,
  }
  style = resolveTrail(baseStyle, appearance)
  trails.begin({ id: payload.id, drawn: 0, frames: 0, delay: 0, points: [], down: true, end: 0, style, matched: false }, performance.now(), reducedMotion.matches)
  scriptTrail.begin(canvas, baseStyle.showTrail ? scriptSource : undefined, trails.active!.points)
  if (labelMode !== 'settings') {
    setLabelStyle(
      payload.hint_font_size,
      payload.hint_color,
      payload.hint_offset_x,
      payload.hint_offset_y,
    )
  }
  schedule()
})

/** 后端按 ~4ms 批量推送（见 engine::TRAIL_FLUSH），关闭轨迹显示时不会推送 */
onOverlayEvent<[number, number][]>('trail:points', (payload) => {
  // 不显示轨迹时什么都不用画，也就不必每帧去碰全屏画布
  const { active } = trails
  if (!baseStyle.showTrail || !active) return
  const now = performance.now()
  for (const p of payload) active.points.push(toLocal(p, now))
  schedule()
})

onOverlayEvent<string | null>('trail:match', (name) => {
  scriptTrail.name = name
  if (labelMode === 'settings') return
  const hit = !!name
  const { active } = trails
  if (active && hit !== active.matched) {
    active.matched = hit
    schedule()
  }
  if (!name) {
    if (labelMode === 'preview') hideLabel(true)
    return
  }
  showLabel(name, 'preview', trailHintPlacement)
})

function endTrail() {
  reportTrail(false)
  scriptTrail.end()
  window.clearTimeout(trailEndTimer)
  trails.end(performance.now(), reducedMotion.matches)
  schedule()
  if (labelMode === 'preview') hideLabel(true)
}
onOverlayEvent('trail:end', endTrail)

onOverlayEvent<GestureHint>('gesture:hint-show', (hint) => {
  setLabelStyle(hint.font_size, hint.color, hint.offset_x, hint.offset_y)
  showLabel(hint.name, 'preview', hint.placement)
})

onOverlayEvent<string>('gesture:execute', name => {
  if (trails.active) scriptTrail.result = name
  if (labelMode === 'preview') {
    labelTimer = window.setTimeout(() => {
      if (labelMode === 'preview') hideLabel(true)
    }, 100)
  }
})

onOverlayEvent<GestureHint>('gesture:toast', (hint) => {
  if (labelMode === 'settings') return
  setLabelStyle(hint.font_size, hint.color, hint.offset_x, hint.offset_y)
  showLabel(hint.name, 'toast', hint.placement)
  labelTimer = window.setTimeout(() => {
    if (labelMode === 'toast') hideLabel(true)
  }, 1400)
})

/** 没识别出来：在手势名提示的位置显示文字。熟练用户只看到淡淡的"未识别"，新手、验证期和连续失败时带上原因 */
onOverlayEvent<GestureHint & { brief: boolean }>('trail:miss', (hint) => {
  if (labelMode === 'settings') return
  setLabelStyle(hint.font_size, hint.color, hint.offset_x, hint.offset_y)
  showLabel(hint.name, 'toast', hint.placement, hint.brief)
  labelTimer = window.setTimeout(() => {
    if (labelMode === 'toast') hideLabel(true)
  }, hint.brief ? 900 : 2200)
})

onOverlayEvent<GestureHintPreview>('gesture:hint-preview', (hint) => {
  setLabelStyle(hint.font_size, hint.color, hint.offset_x, hint.offset_y)
  if (labelMode !== 'settings') showLabel(t('hintSample'), 'settings')
})

onOverlayEvent('gesture:hint-preview:hide', () => {
  if (labelMode === 'settings') hideLabel(true)
})

type PendingEvent = { event: string; payload: unknown }
void initLang()

registrations.push(listen<PendingEvent[]>('overlay:replay', ({ payload }) => {
  let lastTrailEvent = -1
  for (let i = payload.length - 1; i >= 0; i--) {
    if (payload[i].event === 'trail:begin' || payload[i].event === 'trail:end') {
      lastTrailEvent = i
      break
    }
  }
  payload.forEach(({ event, payload: value }, index) => {
    // If a quick gesture already ended during WebView startup, render its final stroke
    // briefly before clearing. A fresh trail cancels this delay. Brushes with a lingering
    // trail fade out on their own, so they end normally.
    if (event === 'trail:end' && index === lastTrailEvent && trails.active && trails.active.points.length > 1 && trails.active.style.lifetime === 0) {
      scriptTrail.end()
      schedule()
      trailEndTimer = window.setTimeout(endTrail, 120)
    } else {
      replayHandlers.get(event)?.(value)
    }
  })
}))
void Promise.all(registrations).then(() => {
  const generation = (window as Window & { __nextGesturesOverlayGeneration?: number }).__nextGesturesOverlayGeneration
  if (generation === undefined) return
  return invoke('overlay_ready', { generation })
}).catch((error) => console.error('Overlay initialization failed', error))

function setLabelStyle(fontSize: number, color: string, offsetX: number, offsetY: number) {
  baseHint = { fontSize, color }
  applyHintAppearance()
  labelOffset = [offsetX, offsetY]
}

function placeLabel() {
  const { bounds, coordinates_in_screen_points } = labelPlacement ?? {}
  const scale = coordinates_in_screen_points ? 1 : window.devicePixelRatio || 1
  const width = bounds ? bounds.w / scale : window.innerWidth
  const height = bounds ? bounds.h / scale : window.innerHeight
  label.style.maxWidth = bounds ? `${Math.max(0, Math.min(560, width - 48))}px` : ''
  const x = labelPosition(width - label.offsetWidth, labelOffset[0])
  const y = labelPosition(height - label.offsetHeight, labelOffset[1])
  label.style.left = `${Math.round((bounds?.x ?? 0) / scale + x)}px`
  label.style.top = `${Math.round((bounds?.y ?? 0) / scale + y)}px`
}

function hintFontSize() {
  return appearance.hintSize ?? baseHint.fontSize
}

function applyHintAppearance() {
  const decoration = hintDecoration(appearance)
  label.style.backgroundColor = decoration.backgroundColor ?? ''
  label.style.borderColor = decoration.borderColor ?? ''
  label.style.fontFamily = decoration.fontFamily ?? ''
  label.style.boxShadow = decoration.boxShadow ?? ''
  label.style.borderRadius = decoration.borderRadius ?? ''
  label.style.fontSize = hintFontSize() + 'px'
  label.style.color = appearance.hintColor ?? baseHint.color
  label.dataset.motion = appearance.hintMotion ?? 'slide'
}

window.addEventListener('storage', (event) => {
  if (event.key !== null && event.key !== APPEARANCE_KEY && event.key !== ENABLED_KEY) return
  appearance = readOverlayAppearance()
  style = resolveTrail(baseStyle, appearance)
  // 正在画的一笔立即换成新外观；已松手消退中的笔画保持原样
  if (trails.active) {
    trails.active.style = style
  }
  applyHintAppearance()
  schedule()
  if (labelMode) placeLabel()
})

function labelPosition(space: number, offset: number) {
  const centered = space / 2 + offset
  if (!labelPlacement) return centered
  // Leave room for the entry and exit animations inside the triggering display.
  const inset = Math.max(0, Math.min(24, space / 2))
  return Math.max(inset, Math.min(centered, space - inset))
}

function showLabel(text: string, mode: 'preview' | 'toast' | 'settings', placement: HintPlacement | null = null, brief = false) {
  window.clearTimeout(labelTimer)
  window.clearTimeout(leaveTimer)
  labelMode = mode
  labelPlacement = placement
  label.textContent = text
  label.classList.remove('visible', 'leaving', 'static')
  label.classList.toggle('brief', brief)
  label.style.fontSize = hintFontSize() * (brief ? 0.8 : 1) + 'px'
  placeLabel()
  if (mode === 'settings') {
    label.classList.add('static')
    return
  }
  void label.offsetWidth
  label.classList.add('visible')
}

function hideLabel(animated: boolean) {
  window.clearTimeout(labelTimer)
  window.clearTimeout(leaveTimer)
  labelMode = null
  label.classList.remove('visible', 'leaving', 'static')
  if (!animated) return
  label.classList.add('leaving')
  leaveTimer = window.setTimeout(() => label.classList.remove('leaving'), 320)
}
