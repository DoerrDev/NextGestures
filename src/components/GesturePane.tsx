import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { listen } from '@tauri-apps/api/event'
import { isPageActive, onPageActiveChange } from '../pageActive'
import {
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Copy,
  Eraser,
  Info,
  Keyboard,
  Monitor,
  MoreHorizontal,
  PenLine,
  Play,
  RotateCcw,
  Square,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react'
import {
  api,
  DOCS_GESTURE_URL,
  DOCS_URL,
  hotkeyLabel,
  isHotkeyOnly,
  openExternal,
  TRIGGERS,
  type AiAction,
  type Gesture,
  type LivePayload,
  type Point,
  type RecordedPayload,
  type Region,
  type TriggerButton,
  type WheelDir,
} from '../api'
import { actionCat, ARROW, CAT_COLOR, CAT_LABEL, fitPoints, REGION_ARROW, runsOf, TRIGGER_SHORT, type Dir } from '../gestureMeta'
import { t, type Key } from '../i18n'
import { isMac, keyLabel } from '../keyLabels'
import { N_PATH } from './onboarding/shapes'
import { normalizeStroke, evenTimes } from '../gestureMeta'
import { ActionEditor, canTestAction, kindLabel } from './ActionEditor'
import { actionIcon } from './actionIcons'
import { polyPath } from './GestureGlyph'
import { HotkeyRecorder } from './HotkeyRecorder'
import { VerifyStrip } from './VerifyStrip'

export interface PaneConflict {
  other: Gesture
  /** 冲突的触发描述，例如「右键 ↑→」 */
  what: string
}

interface Props {
  initial: Gesture
  isNew: boolean
  aiActions: AiAction[]
  /** 同一配置组内的其他手势，用于标出已占用的边角 */
  siblings: Gesture[]
  profileName: string
  conflicts: PaneConflict[]
  hotkeyFailures: string[]
  /** 手势总开关已关闭 */
  paused: boolean
  onSave: (gesture: Gesture) => Promise<Gesture>
  onClose: () => void
  onToggle: (gesture: Gesture) => void
  onDelete: (gesture: Gesture) => void
  onDuplicate: (gesture: Gesture) => void
  onGoto: (gesture: Gesture) => void
  onPrev: (() => void) | null
  onNext: (() => void) | null
  onDirtyChange: (dirty: boolean) => void
}

type Mode = 'draw' | 'edge' | 'hot'
type EdgeKind = 'wheel' | 'click' | 'dwell'
type MouseFields = Pick<Gesture, 'trigger' | 'region' | 'wheel' | 'left_click' | 'dwell_ms' | 'points' | 'times'>
/** 可就地标出错误的字段，顺序即保存失败时的定位优先级 */
type FieldKey = 'name' | 'trigger' | 'action'
const FIELD_ORDER: FieldKey[] = ['name', 'trigger', 'action']

const DEFAULT_DWELL_MS = 600
const EMPTY_MOUSE: MouseFields = { trigger: null, region: null, wheel: [], left_click: false, dwell_ms: 0, points: [], times: [] }
const pickMouse = (g: Gesture): MouseFields => ({
  trigger: g.trigger,
  region: g.region,
  wheel: g.wheel,
  left_click: g.left_click,
  dwell_ms: g.dwell_ms,
  points: g.points,
  times: g.times,
})

const modeOf = (g: Gesture): Mode => (g.region ? 'edge' : isHotkeyOnly(g) ? 'hot' : 'draw')
const edgeKindOf = (g: Gesture): EdgeKind => (g.dwell_ms > 0 ? 'dwell' : g.trigger ? 'click' : 'wheel')
// 对象字段的顺序与编辑内容无关，数组的顺序仍有意义（如轨迹点、按键序列）。
const norm = (g: Gesture) => JSON.stringify({ ...g, enabled: undefined, hotkey: g.hotkey ?? [] }, (_, value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]))
})
const fx = (n: number) => Math.round(n * 10) / 10

/* ---------------- 屏幕边角示意图 ---------------- */
const SX = 120
const SY = 20
const SW = 320
const SH = 206
const SR = 54
const ST = 18
const CORNERS: Partial<Record<Region, Point>> = {
  TopLeft: [SX, SY],
  TopRight: [SX + SW, SY],
  BottomLeft: [SX, SY + SH],
  BottomRight: [SX + SW, SY + SH],
}
const EDGES: Partial<Record<Region, [number, number, number, number]>> = {
  Left: [SX, SY + SR, ST, SH - 2 * SR],
  Right: [SX + SW - ST, SY + SR, ST, SH - 2 * SR],
  Top: [SX + SR, SY, SW - 2 * SR, ST],
  Bottom: [SX + SR, SY + SH - ST, SW - 2 * SR, ST],
}
const ZONE_ORDER: Region[] = ['Top', 'Bottom', 'Left', 'Right', 'TopLeft', 'TopRight', 'BottomLeft', 'BottomRight']

/** 鼠标示意：高亮按键 + 可选滚轮箭头 */
function MouseMark({ button, wheel, x, y, scale }: { button: TriggerButton | null; wheel: WheelDir | null; x: number; y: number; scale: number }) {
  const down = wheel === 'Down'
  return (
    <g className="mouse" transform={`translate(${x} ${y}) scale(${scale})`}>
      <rect className="mb" x={-11} y={-17} width={22} height={34} rx={11} />
      {button === 'Right' && <path className="mhl" d="M0 -17 A11 11 0 0 1 11 -6 H0 Z" />}
      {(button === 'X1' || button === 'X2') && <rect className="mhl" x={-13.5} y={button === 'X1' ? -2 : 4} width={3} height={5} rx={1.5} />}
      <path className="ml" d="M0 -17V-6M-11 -6H11" />
      <rect className={button === 'Middle' ? 'mw on' : 'mw'} x={-2.5} y={-13} width={5} height={8} rx={2.5}
        style={button === 'Middle' ? { fill: 'var(--k)' } : undefined} />
      {wheel && (
        <path className="wa" style={{ '--dy': down ? '3px' : '-3px' } as CSSProperties}
          d={down ? 'M19 -9V7M14 2L19 7L24 2' : 'M19 7V-9M14 -4L19 -9L24 -4'} />
      )}
    </g>
  )
}

function ScreenPicker({ draft, used, onPick }: { draft: Gesture; used: Set<Region>; onPick: (r: Region) => void }) {
  const z = draft.region
  const kind = edgeKindOf(draft)
  const mx = SX + SW / 2
  const my = SY + SH / 2 - 8
  const what =
    kind === 'dwell' ? t('gpDwellMs', { ms: draft.dwell_ms }) : kind === 'click' ? t(`edgeClick${draft.trigger!}`) : t('gpWheelDir', { dir: draft.wheel[0] === 'Up' ? '↑' : '↓' })
  const corner = z ? CORNERS[z] : undefined
  return (
    <svg viewBox="0 0 560 300" preserveAspectRatio="xMidYMid meet">
      <defs>
        <clipPath id="scrclip">
          <rect x={SX} y={SY} width={SW} height={SH} rx={16} />
        </clipPath>
      </defs>
      <rect className="scr-bg" x={SX} y={SY} width={SW} height={SH} rx={16} />
      <g clipPath="url(#scrclip)">
        {ZONE_ORDER.map((k) => {
          const c = CORNERS[k]
          const e = EDGES[k]
          return (
            <g key={k} data-tour="zoneChoice" className={['szone', k === z ? 'on' : '', used.has(k) && k !== z ? 'used' : ''].join(' ')} onClick={() => onPick(k)}>
              <title>{t(`region${k}`) + (used.has(k) ? t('gpZoneUsed') : '')}</title>
              {c ? <circle cx={c[0]} cy={c[1]} r={SR} /> : <rect x={e![0]} y={e![1]} width={e![2]} height={e![3]} rx={ST / 2} />}
            </g>
          )
        })}
        {corner && <circle className="spulse" cx={corner[0]} cy={corner[1]} r={SR * 0.7} />}
      </g>
      <rect className="scr-frame" x={SX} y={SY} width={SW} height={SH} rx={16} />
      <path className="scr-stand" d={`M${mx} ${SY + SH}v20M${mx - 50} ${SY + SH + 20}h100`} />
      <MouseMark button={kind === 'click' ? draft.trigger : null} wheel={kind === 'wheel' ? draft.wheel[0] ?? 'Down' : null} x={mx} y={my} scale={1.5} />
      {z && (
        <text className="scr-t" x={mx} y={SY + SH - 20}>
          {t('gpRegionAction', { region: t(`region${z}`), what })}
        </text>
      )}
    </svg>
  )
}

/* ---------------- 轨迹画布 + 回放 ---------------- */
const CV = { x: 150, y: 64, w: 260, h: 166 }

function PathReplay({ points, nonce }: { points: Point[]; nonce: number }) {
  const cp = useMemo(() => fitPoints(points, CV.x, CV.y, CV.w, CV.h), [points])
  const d = polyPath(cp)
  const runs = useMemo(() => runsOf(cp), [cp])
  const gp = useRef<SVGPathElement>(null)
  const rp = useRef<SVGPathElement>(null)
  const cur = useRef<SVGGElement>(null)
  const endM = useRef<SVGGElement>(null)
  const chips = useRef<HTMLDivElement>(null)
  const [marks, setMarks] = useState<{ f: number; x: number; y: number; deg: number }[]>([])
  const [end, setEnd] = useState<Point | null>(null)

  useEffect(() => {
    const path = gp.current
    if (!path) return
    const L = path.getTotalLength()
    if (!L) return
    const at = (l: number) => path.getPointAtLength(Math.max(0, Math.min(L, l)))
    const e = at(L)
    setEnd([e.x, e.y])
    const fr = L > 420 ? [0.15, 0.32, 0.5, 0.68, 0.85] : L > 200 ? [0.22, 0.5, 0.78] : [0.5]
    setMarks(
      fr.map((f) => {
        const p = at(f * L)
        const a = at(f * L - 3)
        const b = at(f * L + 3)
        return { f, x: p.x, y: p.y, deg: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI }
      }),
    )
    const tot = runs.reduce((s, r) => s + r.len, 0) || 1
    let acc = 0
    const starts = runs.map((r) => {
      const s = acc / tot
      acc += r.len
      return s
    })
    const DRAW = Math.min(2200, 800 + L * 2.4)
    const HOLD = 1500
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    const ease = (x: number) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2)
    const CYCLE = DRAW + HOLD
    // 回放时间轴：暂停期间不计时，恢复后从暂停处接着播
    let t0 = performance.now()
    let pausedAt: number | null = null
    let raf = 0
    let timer = 0
    const schedule = (delay: number) => {
      if (delay > 0) timer = window.setTimeout(() => { timer = 0; raf = requestAnimationFrame(frame) }, delay)
      else raf = requestAnimationFrame(frame)
    }
    const frame = (now: number) => {
      raf = 0
      const tt = (now - t0) % CYCLE
      const p = reduce ? 1 : ease(Math.min(tt / DRAW, 1))
      if (rp.current) rp.current.style.strokeDashoffset = String(1 - p)
      const c = at(p * L)
      if (cur.current) {
        cur.current.setAttribute('transform', `translate(${fx(c.x)} ${fx(c.y)})`)
        cur.current.style.opacity = p >= 1 ? '0' : '1'
      }
      endM.current?.classList.toggle('hit', p >= 1)
      path.parentElement?.querySelectorAll<SVGGElement>('.cv-arrow').forEach((a) => a.classList.toggle('on', p >= Number(a.dataset.f)))
      chips.current?.querySelectorAll('.dchip').forEach((ch, i) => ch.classList.toggle('on', p > (starts[i] ?? 1) + 0.01 || p >= 1))
      if (reduce || pausedAt !== null) return
      // 停留阶段画面静止，不必逐帧重绘（整块 hero 背景每帧都要重画），等到下一轮再起 rAF
      schedule(tt >= DRAW ? CYCLE - tt : 0)
    }
    const sync = () => {
      if (isPageActive()) {
        if (pausedAt === null) return
        t0 += performance.now() - pausedAt
        pausedAt = null
        if (!reduce) schedule(0)
      } else if (pausedAt === null) {
        pausedAt = performance.now()
        cancelAnimationFrame(raf)
        window.clearTimeout(timer)
      }
    }
    raf = requestAnimationFrame(frame)
    if (!isPageActive()) sync()
    const off = onPageActiveChange(sync)
    return () => {
      off()
      cancelAnimationFrame(raf)
      window.clearTimeout(timer)
    }
  }, [d, runs, nonce])

  const seq = runs.map((r) => r.d).join('')
  return (
    <>
      <svg viewBox="0 0 560 300" preserveAspectRatio="xMidYMid meet">
        <path ref={gp} className="cv-ghost" d={d} />
        <path ref={rp} className="cv-main" d={d} pathLength={1} />
        <g>
          {marks.map((m) => (
            <g key={m.f} className="cv-arrow" data-f={m.f} transform={`translate(${fx(m.x)} ${fx(m.y)}) rotate(${fx(m.deg)})`}>
              <circle r={10} />
              <path d="M-2.5 -4.5 L2.5 0 L-2.5 4.5" />
            </g>
          ))}
        </g>
        <g>
          <circle className="cv-start" cx={fx(cp[0][0])} cy={fx(cp[0][1])} r={12} />
          <text className="cv-lbl" x={fx(cp[0][0])} y={fx(cp[0][1] + 4)}>{t('gpStart')}</text>
        </g>
        {end && (
          <g ref={endM} transform={`translate(${fx(end[0])} ${fx(end[1])})`}>
            <circle className="cv-halo" r={22} />
            <circle className="cv-end" r={13} />
            <text className="cv-lbl w" y={4}>{t('gpEnd')}</text>
          </g>
        )}
        <g ref={cur}>
          <circle className="cv-cur-halo" r={15} />
          <circle className="cv-cur" r={6.5} />
        </g>
      </svg>
      <div className="hero-foot">
        <span className="hlg"><i style={{ background: 'var(--surface)', boxShadow: 'inset 0 0 0 2px var(--k)' }} />{t('gpStartPoint')}</span>
        <span className="hlg"><i style={{ background: 'var(--k)' }} />{t('gpEndPoint')}</span>
        <div className="dirseq" ref={chips}>
          <span className="muted">{t('gpDirection')}</span>
          {[...seq].map((c, i) => <span key={i} className="dchip">{ARROW[c as Dir]}</span>)}
        </div>
      </div>
    </>
  )
}

/* ---------------- 面板 ---------------- */
export function GesturePane(props: Props) {
  const { initial, isNew, aiActions, hotkeyFailures } = props
  const [draft, setDraft] = useState<Gesture>(() => ({ ...initial, hotkey: initial.hotkey ?? [] }))
  const [mode, setMode] = useState<Mode>(() => document.querySelector('[data-coach-step="bind"]') && initial.action.kind === 'ai_custom' ? 'hot' : modeOf(initial))
  const stash = useRef<Partial<Record<Mode, MouseFields>>>({})
  useEffect(() => {
    const draw = () => {
      const points = normalizeStroke(N_PATH.map(([x,y]) => [x*200,y*200])) ?? []
      setDraft(d => ({ ...d, trigger: 'Right', points, times: evenTimes(points.length) }))
    }
    window.addEventListener('coach:draw', draw)
    return () => window.removeEventListener('coach:draw', draw)
  }, [])
  const [recording, setRecording] = useState(false)
  const [sequenceRecording, setSequenceRecording] = useState(false)
  const [keyRecording, setKeyRecording] = useState(false)
  const [saving, setSaving] = useState(false)
  const [live, setLive] = useState<LivePayload | null>(null)
  /** 运行时错误（保存失败、录制异常等），字段校验错误见 issues */
  const [error, setError] = useState('')
  /** 点过一次保存后才显示字段错误，之后随编辑实时更新 */
  const [showIssues, setShowIssues] = useState(false)
  const [menu, setMenu] = useState(false)
  const [replay, setReplay] = useState(0)
  /** 保存后验证期的截止时间，0 表示不在验证期 */
  const [verifyUntil, setVerifyUntil] = useState(0)
  const closeVerify = useCallback(() => {
    setVerifyUntil(0)
    void api.stopVerify().catch(() => {})
  }, [])
  const liveRef = useRef<LivePayload | null>(null)
  const rafRef = useRef(0)
  const titleRef = useRef<HTMLInputElement>(null)
  const heroRef = useRef<HTMLDivElement>(null)
  const actionRef = useRef<HTMLElement>(null)
  const errRef = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    if (error) errRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [error])

  const enabled = isNew ? draft.enabled : initial.enabled
  const dirty = isNew || norm(draft) !== norm(initial)
  const onDirtyChange = props.onDirtyChange
  useLayoutEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange])
  useLayoutEffect(() => () => onDirtyChange(false), [onDirtyChange])

  useEffect(() => {
    /** 鼠标事件频率远高于刷新率，合并到每帧刷一次 */
    const schedule = () => {
      if (rafRef.current) return
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0
        const l = liveRef.current
        setLive(l && { ...l, points: [...l.points] })
      })
    }
    const stopLive = () => {
      liveRef.current = null
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
      setLive(null)
    }
    const offs = [
      listen<LivePayload>('gesture:live', (e) => {
        liveRef.current = e.payload
        schedule()
      }),
      listen<Point>('gesture:live-point', (e) => {
        liveRef.current?.points.push(e.payload)
        schedule()
      }),
      listen<RecordedPayload>('gesture:recorded', (e) => {
        setRecording(false)
        stopLive()
        setError('')
        const p = e.payload
        setMode(p.region ? 'edge' : 'draw')
        setDraft((d) => ({
          ...d,
          trigger: p.trigger,
          region: p.region,
          wheel: p.wheel,
          left_click: p.left_click,
          dwell_ms: 0,
          fire_mode: p.left_click ? 'OnRelease' : d.fire_mode,
          points: p.points,
          times: p.times,
        }))
      }),
      listen<string>('gesture:record-failed', (e) => {
        setRecording(false)
        stopLive()
        setError(e.payload)
      }),
    ]
    return () => {
      offs.forEach((p) => void p.then((off) => off()))
      void api.cancelRecording()
    }
  }, [])

  const busy = recording || sequenceRecording || keyRecording
  const hotkey = draft.hotkey ?? []
  const hotkeySet = hotkey.length > 0
  const edgeKind = edgeKindOf(draft)
  const recorded = draft.points.length > 0 || draft.wheel.length > 0
  const mouseSet = mode === 'draw' ? recorded && !!draft.trigger : mode === 'edge' ? !!draft.region : false
  const onReleaseOnly =
    draft.left_click || mode === 'edge' || ['screenshot', 'pin', 'record_region', 'ai_custom'].includes(draft.action.kind)
  const hotkeyBusy = hotkeySet && hotkeyFailures.includes(hotkeyLabel(hotkey))
  const cat = actionCat(draft.action)
  const Icon = actionIcon(draft.action, aiActions)

  const usedZones = useMemo(() => {
    const s = new Set<Region>()
    for (const g of props.siblings) {
      if (g.id === draft.id || !g.region || !g.enabled) continue
      const k = edgeKindOf(g)
      if (k !== edgeKind) continue
      if (k === 'wheel' && g.wheel[0] !== (draft.wheel[0] ?? 'Down')) continue
      if (k === 'click' && g.trigger !== draft.trigger) continue
      s.add(g.region)
    }
    return s
  }, [props.siblings, draft.id, draft.wheel, draft.trigger, edgeKind])

  const startRecord = async () => {
    setError('')
    liveRef.current = null
    setLive(null)
    setRecording(true)
    try {
      await api.startRecording()
    } catch (e) {
      setRecording(false)
      setError(String(e))
    }
  }

  const cancelRecord = () => {
    setRecording(false)
    liveRef.current = null
    setLive(null)
    void api.cancelRecording()
  }

  const switchMode = (next: Mode) => {
    if (next === mode || busy) return
    stash.current[mode] = pickMouse(draft)
    const saved = stash.current[next]
    let fields: MouseFields
    if (saved) fields = saved
    else if (next === 'draw') fields = { ...EMPTY_MOUSE, trigger: 'Right' }
    else if (next === 'edge') fields = { ...EMPTY_MOUSE, wheel: ['Down'] }
    else fields = { ...EMPTY_MOUSE }
    setError('')
    setMode(next)
    setDraft({ ...draft, ...fields })
  }

  const clearPath = () => setDraft({ ...draft, ...EMPTY_MOUSE, trigger: draft.trigger ?? 'Right' })

  const setEdgeKind = (k: EdgeKind) => {
    const base = { ...draft, points: [], times: [], left_click: false }
    if (k === 'wheel') setDraft({ ...base, trigger: null, dwell_ms: 0, wheel: [draft.wheel[0] ?? 'Down'] })
    else if (k === 'dwell') setDraft({ ...base, trigger: null, wheel: [], dwell_ms: draft.dwell_ms || DEFAULT_DWELL_MS })
    else setDraft({ ...base, trigger: draft.trigger ?? 'Right', wheel: [], dwell_ms: 0 })
  }

  const issues: Partial<Record<FieldKey, string>> = {}
  if (!draft.name.trim()) issues.name = t('needName')
  if (!mouseSet && !hotkeySet) issues.trigger = mode === 'edge' ? t('gpPickCorner') : t('needAnyTrigger')
  else if (mouseSet) {
    if (!draft.trigger && !draft.region) issues.trigger = t('needTrigger')
    else if (draft.region && draft.points.length > 0) issues.trigger = t('regionWheelOnly')
    else if (draft.region && edgeKind === 'dwell' && !(draft.dwell_ms >= 100 && draft.dwell_ms <= 10000)) issues.trigger = t('dwellRange')
  }
  if (draft.action.kind === 'launch_app' && !draft.action.app_id) issues.action = t('needInstalledApp')
  const shown = showIssues ? issues : {}

  /** 把出错字段带进视野并轻抖一下，名称框直接获得焦点 */
  const revealField = (k: FieldKey) => {
    const el = k === 'name' ? titleRef.current : k === 'trigger' ? heroRef.current : actionRef.current
    if (!el) return
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (k === 'name') titleRef.current?.focus()
    else el.scrollIntoView({ block: k === 'trigger' ? 'center' : 'start', behavior: reduce ? 'auto' : 'smooth' })
    if (!reduce) {
      el.animate(
        [{ transform: 'none' }, { transform: 'translateX(-4px)' }, { transform: 'translateX(4px)' }, { transform: 'translateX(-2px)' }, { transform: 'none' }],
        { duration: 320, easing: 'ease-out' },
      )
    }
  }

  const fieldErr = (k: FieldKey) =>
    shown[k] && (
      <p className="field-err" id={`gp-err-${k}`} role="alert">
        <CircleAlert size={13} strokeWidth={2.2} />
        {shown[k]}
      </p>
    )

  const submit = async () => {
    if (busy || saving || !dirty) return
    const first = FIELD_ORDER.find((k) => issues[k])
    if (first) {
      setShowIssues(true)
      setError('')
      revealField(first)
      return
    }
    const name = draft.name.trim()

    let out: Gesture
    if (mouseSet) {
      out = { ...draft, name, hotkey, dwell_ms: draft.region ? draft.dwell_ms : 0 }
    } else {
      // 只有快捷键：清空鼠标触发，与后端约定一致
      out = { ...draft, name, hotkey, ...EMPTY_MOUSE }
    }
    if (onReleaseOnly) out.fire_mode = 'OnRelease'
    out.enabled = enabled

    setError('')
    setSaving(true)
    try {
      const saved = await props.onSave(out)
      // 采用实际保存的内容，同时保留请求进行中用户继续输入的草稿。
      setDraft((current) => current === draft ? saved : current)
      // 鼠标手势保存后进入验证期，引导用户马上去别的窗口画一下
      if (mouseSet && saved.enabled) {
        void api.startVerify().then((secs) => setVerifyUntil(Date.now() + secs * 1000)).catch(() => {})
      }
    } catch (e) {
      setError(String(e))
    } finally {
      setSaving(false)
    }
  }

  const submitRef = useRef(submit)
  submitRef.current = submit
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void submitRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const test = async () => {
    try {
      await api.testAction(draft.action)
    } catch (e) {
      setError(String(e))
    }
  }

  const docLink = (label: Key, url: string) => (
    <button type="button" className="link-inline" onClick={() => void openExternal(url).catch((e) => setError(String(e)))}>
      {t(label)}
    </button>
  )

  const seg = <T extends string>(value: T, opts: [T, string][], onPick: (v: T) => void, disabled?: (v: T) => boolean) => (
    <div className="seg">
      {opts.map(([v, l]) => (
        <button key={v} data-tour={v === 'edge' ? 'edgeMode' : undefined} type="button" className={value === v ? 'on' : ''} disabled={disabled?.(v)} onClick={() => value !== v && onPick(v)}>
          {l}
        </button>
      ))}
    </div>
  )

  /* ---------- 画布 ---------- */
  const hero = () => {
    if (mode === 'edge') {
      return (
        <>
          <ScreenPicker draft={draft} used={usedZones}
            onPick={(region) => setDraft({ ...draft, region, wheel: edgeKind === 'wheel' && !draft.wheel.length ? ['Down'] : draft.wheel })} />
          <div className="hint">
            <Monitor size={12} strokeWidth={2} />
            {t('gpClickDiagram')}
          </div>
        </>
      )
    }
    if (mode === 'hot') {
      return (
        <>
          <div className="hero-caps">
            {hotkeySet ? (
              <div className="caps">
                {hotkey.map((k, i) => (
                  <span key={`${k}${i}`} style={{ display: 'contents' }}>
                    {i > 0 && <span className="cplus">+</span>}
                    <span className="cap" style={{ '--i': i } as CSSProperties}>{keyLabel(k)}</span>
                  </span>
                ))}
              </div>
            ) : (
              <div className="hero-empty">
                <Keyboard size={32} strokeWidth={1.4} />
                {t('gpRecordHotkeyBelow')}
              </div>
            )}
          </div>
          <div className="hint">
            <Keyboard size={12} strokeWidth={2} />
            {t('gpHotkeyOnlyHint')}
          </div>
        </>
      )
    }
    const hasPath = draft.points.length > 1
    const wheelOnly = !hasPath && draft.wheel.length > 0
    let body: React.ReactNode
    if (recording) {
      const pts = live && live.points.length > 1 ? fitPoints(live.points, CV.x, CV.y, CV.w, CV.h) : null
      body = (
        <svg viewBox="0 0 560 300" preserveAspectRatio="xMidYMid meet">
          {pts ? (
            <>
              <path className="cv-live" d={polyPath(pts)} />
              <circle className="cv-start" cx={fx(pts[0][0])} cy={fx(pts[0][1])} r={9} />
            </>
          ) : (
            <>
              <circle className="cv-guide" cx={280} cy={128} r={44} />
              <MouseMark button={live?.trigger ?? 'Right'} wheel={null} x={280} y={126} scale={1.3} />
              <text className="cv-gt" x={280} y={206}>{t('gpHoldDraw', { button: live?.trigger ? TRIGGER_SHORT[live.trigger] : t('gpRightButton') })}</text>
              <text className="cv-gs" x={280} y={228}>{t('gpReleaseDone')}</text>
            </>
          )}
        </svg>
      )
    } else if (hasPath) {
      body = <PathReplay points={draft.points} nonce={replay} />
    } else if (wheelOnly) {
      body = (
        <svg viewBox="0 0 560 300" preserveAspectRatio="xMidYMid meet">
          <MouseMark button={draft.trigger} wheel={draft.wheel[0]} x={280} y={140} scale={3} />
          <text className="cv-gs" x={280} y={250}>
            {t('gpHoldWheel', { button: draft.trigger ? TRIGGER_SHORT[draft.trigger] : '', dir: draft.wheel.map((w) => (w === 'Up' ? '↑' : '↓')).join('') })}
          </text>
        </svg>
      )
    } else {
      body = (
        <svg viewBox="0 0 560 300" preserveAspectRatio="xMidYMid meet">
          <circle className="cv-guide" cx={280} cy={128} r={44} />
          <MouseMark button={draft.trigger ?? 'Right'} wheel={null} x={280} y={126} scale={1.3} />
          <text className="cv-gt" x={280} y={206}>{t('gpClickRecordHint', { button: TRIGGER_SHORT[draft.trigger ?? 'Right'] })}</text>
          <text className="cv-gs" x={280} y={228}>{t('gpRecordWholeScreen')}</text>
        </svg>
      )
    }
    return (
      <>
        <div className="hero-toolbar">
          <div className="hint">
            {recording ? (
              <>
                <span className="rec-dot" />
                {t('gpRecordingRelease')}
              </>
            ) : hasPath ? (
              <>
                <span className="live-dot" />
                {t('gpReplayPath')}
              </>
            ) : wheelOnly ? (
              t('gpWheelGesture')
            ) : (
              t('gpNoPath')
            )}
          </div>
          <div className="hero-ops">
            {hasPath && !recording && (
              <button type="button" className="mini" onClick={() => setReplay((n) => n + 1)}>
                <RotateCcw size={12} strokeWidth={2} />
                {t('gpReplay')}
              </button>
            )}
            <button type="button" data-tour="recordButton" className={recording ? 'mini rec' : 'mini'} disabled={!recording && busy}
              onClick={recording ? cancelRecord : () => void startRecord()}>
              {recording ? <Square size={11} strokeWidth={2.4} /> : <PenLine size={12} strokeWidth={2} />}
              {recording ? t('cancel') : recorded ? t('reRecord') : t('record')}
            </button>
            {recorded && !recording && (
              <button type="button" className="mini" disabled={busy} onClick={clearPath}>
                <Eraser size={12} strokeWidth={2} />
                {t('clearKeys')}
              </button>
            )}
          </div>
        </div>
        <div className="hero-preview">{body}</div>
      </>
    )
  }

  const heroBelow = () => {
    if (mode === 'draw') {
      return (
        <>
          <div className="p-fields">
            <label className="p-field">
              <span>{t('trigger')}</span>
              {seg(draft.trigger ?? 'Right', TRIGGERS.map((b) => [b, TRIGGER_SHORT[b]]), (b) =>
                setDraft({ ...draft, trigger: b, left_click: b === 'Right' && draft.left_click }),
              )}
            </label>
            <label className="p-field">
              <span>{t('fireMode')}</span>
              {seg(
                onReleaseOnly ? 'OnRelease' : draft.fire_mode,
                [['OnRelease', t('onReleaseShort')], ['Immediate', t('immediateShort')]],
                (m) => setDraft({ ...draft, fire_mode: m }),
                (m) => onReleaseOnly && m === 'Immediate',
              )}
            </label>
            {(draft.wheel.length > 0 || draft.left_click) && (
              <div className="p-field">
                <span>{t('gpExtra')}</span>
                <span className="val">
                  {[draft.wheel.length > 0 && t('gpWheelDir', { dir: draft.wheel.map((w) => (w === 'Up' ? '↑' : '↓')).join('') }), draft.left_click && t('gpLeftClickEnd')]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
            )}
          </div>
          <div className="help">
            <Info size={13} strokeWidth={2} />
            <span>{draft.left_click ? t('leftClickFireNote') : t('recordHintShort')}</span>
            {docLink('gestureGuide', DOCS_GESTURE_URL)}
          </div>
        </>
      )
    }
    if (mode === 'edge') {
      return (
        <>
          <div className="p-fields">
            <div className="p-field">
              <span>{t('gpTriggerZone')}</span>
              <span className="val">{draft.region ? `${REGION_ARROW[draft.region]} ${t(`region${draft.region}`)}` : t('gpNotSelected')}</span>
            </div>
            <div data-tour="edgeKind" className="p-field">
              <span>{t('gpTriggerMode')}</span>
              {seg(edgeKind, [['wheel', t('wheel')], ['click', t('click')], ['dwell', t('dwell')]], setEdgeKind)}
            </div>
            {edgeKind === 'wheel' && (
              <div className="p-field">
                <span>{t('gpWheelDirection')}</span>
                {seg(draft.wheel[0] ?? 'Down', [['Up', t('gpWheelDir', { dir: '↑' })], ['Down', t('gpWheelDir', { dir: '↓' })]] as [WheelDir, string][], (w) => setDraft({ ...draft, wheel: [w] }))}
              </div>
            )}
            {edgeKind === 'click' && (
              <div className="p-field">
                <span>{t('click')}</span>
                {seg(draft.trigger ?? 'Right', TRIGGERS.map((b) => [b, TRIGGER_SHORT[b]]), (b) => setDraft({ ...draft, trigger: b }))}
              </div>
            )}
            {edgeKind === 'dwell' && (
              <label className="p-field">
                <span>{t('dwellMs')}</span>
                <input type="number" min={100} max={10000} step={50} value={draft.dwell_ms}
                  onChange={(e) => setDraft({ ...draft, dwell_ms: Math.round(Number(e.target.value)) || 0 })} />
              </label>
            )}
          </div>
          <div className="help">
            <Info size={13} strokeWidth={2} />
            <span>{t('gpEdgeHelp', { action: edgeKind === 'wheel' ? t('gpActWheel') : edgeKind === 'click' ? t('gpActClick') : t('gpActDwell') })}</span>
          </div>
        </>
      )
    }
    return (
      <div className="help">
        <Info size={13} strokeWidth={2} />
        <span>
          {t('gpHotkeyOnlyNote')}{t(isMac ? 'hotkeyTriggerHintMac' : 'hotkeyTriggerHint')}
        </span>
        {docLink('hotkeyGuide', DOCS_URL)}
      </div>
    )
  }

  const kLabel = kindLabel(draft.action, aiActions)

  return (
    <aside className="pane" style={{ '--k': CAT_COLOR[cat] } as CSSProperties}>
      <header className="d-head">
        <span className="dh-ico">
          <Icon size={18} strokeWidth={2} />
        </span>
        <div className="dh-t">
          <input ref={titleRef} className={shown.name ? 'd-title invalid' : 'd-title'} type="text" value={draft.name}
            spellCheck={false} aria-label={t('name')} aria-invalid={!!shown.name}
            aria-describedby={shown.name ? 'gp-err-name' : undefined}
            placeholder={isNew ? t('untitled') : t('namePlaceholder')} autoFocus={isNew}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && void submit()} />
          {shown.name ? (
            fieldErr('name')
          ) : (
            <div className="dh-sub">
              {isNew ? t('gpNewGesture') : CAT_LABEL[cat]} · {props.profileName}
            </div>
          )}
        </div>
        <button type="button" role="switch" aria-checked={enabled}
          className={enabled ? 'switch on' : 'switch'}
          title={enabled ? t('disable') : t('enable')}
          disabled={draft.action.kind === 'unsupported'}
          onClick={() => (isNew ? setDraft({ ...draft, enabled: !draft.enabled }) : props.onToggle(initial))} />
        <div className="dh-nav">
          <button type="button" className="icon-btn" title={t('gpPrev')} disabled={!props.onPrev} onClick={() => props.onPrev?.()}>
            <ChevronLeft size={16} strokeWidth={2} />
          </button>
          <button type="button" className="icon-btn" title={t('gpNext')} disabled={!props.onNext} onClick={() => props.onNext?.()}>
            <ChevronRight size={16} strokeWidth={2} />
          </button>
        </div>
        <div style={{ position: 'relative' }}>
          <button type="button" className="icon-btn" title={t('more')} onClick={() => setMenu(!menu)}>
            <MoreHorizontal size={16} strokeWidth={2.2} />
          </button>
          {menu && (
            <>
              <div className="menu-mask" onClick={() => setMenu(false)} />
              <div className="menu" style={{ right: 0, top: 34 }}>
                <button type="button" disabled={busy || draft.action.kind === 'unsupported'}
                  onClick={() => {
                    setMenu(false)
                    props.onDuplicate({ ...draft, name: draft.name.trim() })
                  }}>
                  <Copy size={13} strokeWidth={2} />
                  {t('duplicate')}
                </button>
                <button type="button" onClick={() => { setMenu(false); props.onClose() }}>
                  <X size={13} strokeWidth={2} />
                  {t('gpClosePanel')}
                </button>
                {!isNew && (
                  <>
                    <div className="menu-sep" />
                    <button type="button" className="danger" disabled={!initial.deletable}
                      onClick={() => { setMenu(false); props.onDelete(initial) }}>
                      <Trash2 size={13} strokeWidth={2} />
                      {t('remove')}
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </header>
      <div className="skin-art" data-skin-slot="pane" data-category={cat} aria-hidden="true" />

      <div className="d-body">
        {props.conflicts.map((c) => (
          <div key={c.other.id} className="p-banner bad" role="alert">
            <b>{t('gpConflict')}</b> · {t('gpConflictBefore', { name: c.other.name })}<code>{c.what}</code>{t('gpConflictAfter', { name: c.other.name })}
            <div className="b-ops">
              <button type="button" className="mini" onClick={() => props.onGoto(c.other)}>
                {t('gpViewOther', { name: c.other.name })}
              </button>
            </div>
          </div>
        ))}
        {hotkeyBusy && (
          <div className="p-banner warn" role="alert">
            <TriangleAlert size={14} strokeWidth={2} />
            {t('hotkeyBusy')}
          </div>
        )}

        <section className="sec">
          <div className="sec-h stack">
            <span className="step">1</span>
            <b>{t('gpTriggerMode')}</b>
            {seg(mode, [['draw', t('gpModeDraw')], ['edge', t('screenEdge')], ['hot', t('hotkeyOnly')]], switchMode, (m) => busy && m !== mode)}
          </div>
          <div data-tour={mode === 'edge' ? 'zone' : 'record'} ref={heroRef} className={`hero mode-${mode}${recording ? ' rec' : ''}${shown.trigger ? ' invalid' : ''}`}>
            <div className="skin-art" data-skin-slot="canvas" data-mode={mode} aria-hidden="true" />
            {hero()}
          </div>
          {fieldErr('trigger')}
          {heroBelow()}
          <div data-tour="hotkey" data-ready={hotkey.length > 0} className="hotbox">
            <div className="hl">
              <b>{t('tabHotkey')}</b>
              <span className="muted">{mode === 'hot' ? t('gpRequired') : t('gpOptionalAlt')}</span>
            </div>
            <HotkeyRecorder keys={hotkey}
              onChange={(keys) => {
                setError('')
                setDraft((d) => ({ ...d, hotkey: keys }))
              }}
              onRecordingChange={setKeyRecording} disabled={busy && !keyRecording} />
          </div>
        </section>

        <section className="sec" data-tour="actions" ref={actionRef}>
          <div className="sec-h">
            <span className="step">2</span>
            <b>{t('gpExecAction')}</b>
            <span className="muted">{kLabel}</span>
          </div>
          {fieldErr('action')}
          <ActionEditor aiActions={aiActions} action={draft.action}
            onChange={(action) => {
              const picked = !!document.querySelector('[data-coach-step="pick"], [data-coach-step="save"]') &&
                (action.kind === 'command' || (action.kind === 'launch_app' && !!action.app_id))
              setDraft(d => ({ ...d, action, name: picked && !d.name.trim() ? t('tourGestureName') : d.name }))
            }}
            onError={setError} onRecordingChange={setSequenceRecording} recordDisabled={busy} />
        </section>

        {error && <p ref={errRef} className="error d-err" role="alert">{error}</p>}
      </div>

      {verifyUntil > 0 && !dirty && (
        <VerifyStrip until={verifyUntil} gestureId={draft.id} paused={props.paused} onClose={closeVerify} />
      )}

      <footer className="d-foot">
        <span className={dirty ? 'dirty on' : 'dirty'}>
          <span className="d" />
          {dirty ? (isNew ? t('gpUnsavedNew') : t('gpUnsaved')) : t('saved')}
        </span>
        {isNew ? (
          <button type="button" data-tour="discard" className="btn-ghost" onClick={props.onClose}>
            {t('gpDiscard')}
          </button>
        ) : (
          <button type="button" className="icon-btn danger" disabled={!initial.deletable}
            title={initial.deletable ? t('remove') : t('notDeletable')} onClick={() => props.onDelete(initial)}>
            <Trash2 size={16} strokeWidth={1.8} />
          </button>
        )}
        {canTestAction(draft.action) && (
          <button type="button" className="btn-ghost" onClick={() => void test()}
            disabled={draft.action.kind === 'launch_app' && !draft.action.app_id}>
            <Play size={13} strokeWidth={2} />
            {t('test')}
          </button>
        )}
        <button type="button" className="btn-primary" data-tour="save" onClick={() => void submit()} disabled={busy || saving || !dirty}>
          {t('save')} <kbd>{isMac ? '⌘ S' : 'Ctrl S'}</kbd>
        </button>
      </footer>
    </aside>
  )
}
