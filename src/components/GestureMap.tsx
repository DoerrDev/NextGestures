import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { Map as MapIcon, Plus, Spline, TriangleAlert, X } from 'lucide-react'
import { TRIGGERS, type AiAction, type Gesture, type Point, type Region, type TriggerButton, type WheelDir } from '../api'
import {
  ARROW,
  arrows,
  DIR_ANGLE,
  DIRS,
  matchStroke,
  REGION_ARROW,
  seqOf,
  TRIGGER_SHORT,
  type Dir,
  type MatchResult,
} from '../gestureMeta'
import { t } from '../i18n'
import { describeAction } from './ActionEditor'
import { arrowHead, MapGlyph, polyPath } from './GestureGlyph'

interface Props {
  gestures: Gesture[]
  conflictIds: Set<string>
  selectedId: string | null
  matches: (g: Gesture) => boolean
  aiActions: AiAction[]
  matchThreshold: number
  onSelect: (g: Gesture) => void
  onCreatePath: (trigger: TriggerButton, seq: string) => void
  onCreateZone: (region: Region, wheel: WheelDir) => void
  onCreateFromStroke: (trigger: TriggerButton, raw: Point[]) => void
  onToast: (msg: string) => void
  viewSwitch: React.ReactNode
}

const W = 1000
const H = 780
const CX = 500
const CY = 390
const R1 = 74
const R2 = 162
const R3 = 250
const fx = (n: number) => Math.round(n * 10) / 10
const pol = (a: number, r: number): Point => [CX + r * Math.cos((a * Math.PI) / 180), CY + r * Math.sin((a * Math.PI) / 180)]
const trunc = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

/** 两笔手势放在首笔方向两侧 ±30°，折返笔画放在轴线上 */
function slotAngle(seq: string): number {
  const a = DIR_ANGLE[seq[0] as Dir]
  if (seq.length === 1) return a
  const diff = ((DIR_ANGLE[seq[1] as Dir] - a + 540) % 360) - 180
  return a + (Math.abs(diff) === 180 ? 0 : Math.sign(diff) * 30)
}

const SLOTS: string[] = []
for (const d of DIRS) {
  SLOTS.push(d)
  for (const e of DIRS) if (e !== d) SLOTS.push(d + e)
}

const ZPOS: Record<Region, Point> = {
  TopLeft: [26, 26],
  Top: [412, 26],
  TopRight: [798, 26],
  Left: [26, 358],
  Right: [798, 358],
  BottomLeft: [26, 690],
  Bottom: [412, 690],
  BottomRight: [798, 690],
}

const BRACKET: Record<Region, string> = {
  TopLeft: 'M12 60 V30 Q12 12 30 12 H60',
  TopRight: 'M940 12 H970 Q988 12 988 30 V60',
  BottomRight: 'M988 720 V750 Q988 768 970 768 H940',
  BottomLeft: 'M60 768 H30 Q12 768 12 750 V720',
  Top: 'M470 12 H530',
  Bottom: 'M470 768 H530',
  Left: 'M12 360 V420',
  Right: 'M988 360 V420',
}

const dirName = (d: Dir) => t(`gmDir${d}`)

/** 把 **粗体** 标记渲染成 <b> */
function rich(text: string, boldCls?: string): React.ReactNode {
  return text.split(/\*\*(.+?)\*\*/).map((part, i) => (i % 2 ? <b key={i} className={boldCls}>{part}</b> : part))
}

export function GestureMap(props: Props) {
  const { gestures, conflictIds, selectedId, matches, aiActions } = props
  const [button, setButton] = useState<TriggerButton>('Right')
  const [mode, setMode] = useState<'browse' | 'try'>('browse')
  const [stroke, setStroke] = useState<Point[] | null>(null)
  const [result, setResult] = useState<MatchResult | null>(null)
  const [liveSeq, setLiveSeq] = useState('')
  const svgRef = useRef<SVGSVGElement>(null)

  const pathItems = useMemo(
    () => gestures.filter((g) => !g.region && g.points.length > 1 && g.trigger === button),
    [gestures, button],
  )
  const bySeq = useMemo(() => {
    const m = new Map<string, Gesture[]>()
    for (const g of pathItems) {
      const s = seqOf(g.points)
      if (!s) continue
      m.set(s, [...(m.get(s) ?? []), g])
    }
    return m
  }, [pathItems])

  const counts = useMemo(() => {
    const c: Record<TriggerButton, number> = { Right: 0, Middle: 0, X1: 0, X2: 0 }
    for (const g of gestures) if (!g.region && g.points.length > 1 && g.trigger) c[g.trigger] += 1
    return c
  }, [gestures])

  useEffect(() => {
    if (mode !== 'try') return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMode('browse')
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mode])

  useEffect(() => {
    setStroke(null)
    setResult(null)
  }, [mode, button])

  const hitId = (() => {
    const b = result?.ranked[0]
    return b && b.s >= props.matchThreshold - 0.15 ? b.g.id : null
  })()

  const actShort = (g: Gesture) => {
    const a = g.action
    if (a.kind === 'open_url') return a.url.replace(/^https?:\/\//, '').replace(/\/.*$/, '')
    return describeAction(a, aiActions)
  }

  /* ---------- 试一试：在地图上画一笔 ---------- */
  const startTry = (e: React.PointerEvent) => {
    e.preventDefault()
    const svg = svgRef.current
    const ctm = svg?.getScreenCTM()
    if (!svg || !ctm) return
    const inv = ctm.inverse()
    const at = (ev: PointerEvent | React.PointerEvent): Point => {
      const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(inv)
      return [p.x, p.y]
    }
    const pts: Point[] = [at(e)]
    setResult(null)
    setStroke([...pts])
    setLiveSeq('')
    const move = (ev: PointerEvent) => {
      const p = at(ev)
      const last = pts[pts.length - 1]
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) <= 3) return
      pts.push(p)
      setStroke([...pts])
      if (pts.length > 5) setLiveSeq(seqOf(pts))
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setLiveSeq('')
      const xs = pts.map((p) => p[0])
      const ys = pts.map((p) => p[1])
      if (pts.length < 5 || Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) < 40) {
        setStroke(null)
        props.onToast(t('gmStrokeTooShort'))
        return
      }
      setResult(matchStroke(pts, gestures, button))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  /* ---------- 节点 ---------- */
  const nodeGroup = (arr: Gesture[], x: number, y: number, r: number, ang: number, ring: 1 | 2 | 3) => {
    const n = arr.length
    const gap = 2 * r + 6
    const half = ((n - 1) / 2) * gap
    const ta = ((ang + 90) * Math.PI) / 180
    const tx = Math.cos(ta)
    const ty = Math.sin(ta)
    const conf = arr.some((g) => conflictIds.has(g.id))
    const dim = !arr.some(matches)
    const sel = arr.some((g) => g.id === selectedId)
    const hit = !!hitId && arr.some((g) => g.id === hitId)
    const names = trunc(arr.map((g) => g.name).join(' · '), ring === 1 ? 10 : 12)
    const sub = conf ? t('gmConflictSub') : ring === 1 || n > 1 ? '' : trunc(actShort(arr[0]), 16)
    const a = (ang * Math.PI) / 180
    const ca = Math.cos(a)
    const sa = Math.sin(a)
    const vert = Math.abs(sa) > Math.abs(ca)
    let lx = x
    let ly: number
    let anchor: 'middle' | 'start' | 'end' = 'middle'
    if (ring === 1) {
      ly = sa < -0.5 ? y - r - 10 - (sub ? 14 : 0) : y + r + 16 + (vert ? 0 : half)
    } else if (ring === 2) {
      if (Math.abs(ca) > 0.7) {
        anchor = ca > 0 ? 'start' : 'end'
        lx = x + (ca > 0 ? 1 : -1) * (r + 9)
        ly = y + (sub ? -2 : 4)
      } else ly = sa < 0 ? y - r - 10 - (sub ? 14 : 0) : y + r + 16
    } else if (vert) {
      const left = x < CX - 1
      anchor = left ? 'end' : 'start'
      lx = x + (left ? -1 : 1) * (half + r + 9)
      ly = y + (sub ? -2 : 4)
    } else ly = y < CY - 1 ? y - half - r - 10 - (sub ? 14 : 0) : y + half + r + 16
    const lcls = [sel ? 'sel' : '', hit ? 'hit' : '', dim ? 'dim' : ''].join(' ')
    const last = ((n - 1) / 2) * gap
    return (
      <Fragment key={`${arr[0].id}`}>
        {arr.map((g, i) => {
          const off = (i - (n - 1) / 2) * gap
          const cls = ['node', g.id === selectedId ? 'sel' : '', !g.enabled ? 'off' : '', conflictIds.has(g.id) ? 'conf' : '',
            hitId === g.id ? 'hit' : '', matches(g) ? '' : 'dim'].join(' ')
          return (
            <g key={g.id} className={cls} transform={`translate(${fx(x + tx * off)} ${fx(y + ty * off)})`}
              onClick={() => props.onSelect(g)}>
              <title>{t('gmNodeTitle', { name: g.name, trig: TRIGGER_SHORT[button], seq: arrows(seqOf(g.points)), lc: g.left_click ? ` + ${t('gmLeftClickTag')}` : '', act: actShort(g) })}</title>
              <circle className="pulse" r={r} />
              <circle className="halo" r={r + 5} />
              <circle className="nb" r={r} />
              <MapGlyph points={g.points} size={r * 1.15} />
              {g.left_click && (
                <text x={fx(r * 0.42)} y={fx(r * 0.98)} fontSize={9.5} fill="currentColor" fontWeight={700}>
                  +L
                </text>
              )}
            </g>
          )
        })}
        <text className={`nl ${lcls}`} x={fx(lx)} y={fx(ly)} textAnchor={anchor}>
          {names}
        </text>
        {sub && (
          <text className={`ns ${conf ? 'bad' : ''} ${dim ? 'dim' : ''}`} x={fx(lx)} y={fx(ly + 14)} textAnchor={anchor}>
            {sub}
          </text>
        )}
        {conf && (
          <g className="mbadge">
            <circle cx={fx(x + tx * last + r * 0.72)} cy={fx(y + ty * last - r * 0.72)} r={8} />
            <text x={fx(x + tx * last + r * 0.72)} y={fx(y + ty * last - r * 0.72 + 4)} textAnchor="middle">
              !
            </text>
          </g>
        )}
      </Fragment>
    )
  }

  const slot = (seq: string, x: number, y: number, r: number) => (
    <g key={`slot-${seq}`} className="slot" transform={`translate(${fx(x)} ${fx(y)})`}
      onClick={() => props.onCreatePath(button, seq)}>
      <title>{t('gmSlotTitle', { btn: TRIGGER_SHORT[button], seq: arrows(seq) })}</title>
      <circle className="sb" r={r} />
      <text className="sa" y={4} textAnchor="middle">
        {arrows(seq)}
      </text>
      <text className="plus" y={7} textAnchor="middle">
        +
      </text>
      <text className="sl" y={r + 14} textAnchor="middle">
        {t('gmClickNew')}
      </text>
    </g>
  )

  const zone = (region: Region) => {
    const [x, y] = ZPOS[region]
    const CW = 176
    const items = gestures.filter((g) => g.region === region)
    const rows: React.ReactNode[] = []
    let yy = 40
    for (const w of ['Up', 'Down'] as WheelDir[]) {
      const its = items.filter((g) => g.wheel[0] === w && !g.trigger && g.dwell_ms === 0)
      const wl = `${t('wheel')}${w === 'Up' ? '↑' : '↓'}`
      if (!its.length) {
        rows.push(
          <g key={w} className="zrow empty" onClick={() => props.onCreateZone(region, w)}>
            <title>{t('gmZoneEmptyTitle', { region: t(`region${region}`), wheel: wl })}</title>
            <rect className="zr" x={4} y={yy - 14} width={CW - 8} height={19} rx={4} />
            <text className="zw" x={10} y={yy}>{wl}</text>
            <text className="zn" x={62} y={yy}>{t('gmEmptyPlus')}</text>
          </g>,
        )
      } else {
        const cw = (CW - 8) / its.length
        its.forEach((g, j) => rows.push(zoneRow(g, j === 0 ? wl : '', 4 + j * cw, cw, yy, its.length > 1)))
      }
      yy += 20
    }
    for (const g of items.filter((g) => g.trigger || g.dwell_ms > 0)) {
      rows.push(zoneRow(g, g.dwell_ms > 0 ? t('dwell') : TRIGGER_SHORT[g.trigger!], 4, CW - 8, yy, false))
      yy += 20
    }
    return (
      <g key={region} className="zone" transform={`translate(${x} ${y})`}>
        <rect className="zb" width={CW} height={yy - 14} rx={8} />
        <text className="zh" x={10} y={17}>{`${REGION_ARROW[region]} ${t(`region${region}`)}`}</text>
        {rows}
      </g>
    )
  }

  const zoneRow = (g: Gesture, label: string, rx: number, cw: number, yy: number, crowded: boolean) => {
    const cls = ['zrow', g.id === selectedId ? 'sel' : '', !g.enabled ? 'off' : '', conflictIds.has(g.id) ? 'conf' : '',
      matches(g) ? '' : 'dim'].join(' ')
    return (
      <g key={g.id} className={cls} onClick={() => props.onSelect(g)}>
        <title>{`${g.name} → ${actShort(g)}`}</title>
        <rect className="zr" x={rx} y={yy - 14} width={cw} height={19} rx={4} />
        {label && <text className="zw" x={10} y={yy}>{label}</text>}
        <text className="zn" x={label ? 62 : rx + 6} y={yy}>
          {trunc((crowded ? '⚠ ' : '') + g.name, crowded ? 5 : 9)}
        </text>
      </g>
    )
  }

  /* ---------- 组装地图 ---------- */
  const branches: React.ReactNode[] = []
  const nodes: React.ReactNode[] = []
  const complex = [...bySeq.keys()].filter((k) => k.length >= 3)
  for (const d of DIRS) {
    const [ix, iy] = pol(DIR_ANGLE[d], R1)
    branches.push(<line key={`b${d}`} className={bySeq.has(d) ? 'br on' : 'br empty'} x1={CX} y1={CY} x2={fx(ix)} y2={fx(iy)} />)
    for (const q of SLOTS.filter((s) => s.length === 2 && s[0] === d)) {
      const [mx, my] = pol(slotAngle(q), R2)
      branches.push(<line key={`b${q}`} className={bySeq.has(q) ? 'br on' : 'br empty'} x1={fx(ix)} y1={fx(iy)} x2={fx(mx)} y2={fx(my)} />)
    }
    const cx = complex.filter((k) => k[0] === d)
    cx.forEach((k, i) => {
      const a = DIR_ANGLE[d] + (i - (cx.length - 1) / 2) * 34
      const [ox, oy] = pol(a, R3)
      const [px, py] = pol(slotAngle(k.slice(0, 2)), R2)
      branches.push(<path key={`c${k}`} className="br on" d={`M${fx(ix)} ${fx(iy)} Q${fx(px)} ${fx(py)} ${fx(ox)} ${fx(oy)}`} />)
      nodes.push(nodeGroup(bySeq.get(k)!, ox, oy, 23, a, 3))
    })
  }
  for (const q of SLOTS) {
    const ring = q.length === 1 ? 1 : 2
    const r = ring === 1 ? 26 : 23
    const a = slotAngle(q)
    const [x, y] = pol(a, ring === 1 ? R1 : R2)
    nodes.push(bySeq.has(q) ? nodeGroup(bySeq.get(q)!, x, y, r, a, ring) : slot(q, x, y, r - 5))
  }

  const usedSeqs = new Set(pathItems.map((g) => seqOf(g.points)))
  const freeSlots = SLOTS.filter((s) => !usedSeqs.has(s)).length
  const zoneWheel = new Set(gestures.filter((g) => g.region && g.wheel.length && !g.trigger).map((g) => g.region! + g.wheel[0]))
  const elsewhere = gestures.filter((g) => !g.region && !(g.points.length > 1 && g.trigger)).length
  const conflicts = gestures.filter((g) => conflictIds.has(g.id)).length

  /* ---------- 试一试结果 ---------- */
  const tryPanel = () => {
    const best = result?.ranked[0]
    const ok = !!best && best.s >= props.matchThreshold
    const maybe = !!best && !ok && best.s >= props.matchThreshold - 0.15
    const twin = ok && result!.ranked[1] && result!.ranked[1].s >= props.matchThreshold ? result!.ranked[1].g : null
    return (
      <div className="tp">
        <div className="tp-h">
          <span className="live" />
          {t('gmTry')}
          <button type="button" className="icon-btn" title={t('gmExitTitle')} onClick={() => setMode('browse')}>
            <X size={14} strokeWidth={2} />
          </button>
        </div>
        {!result ? (
          liveSeq ? (
            <div className="seqchips">
              <span className="lab">{t('gmRecognizing')}</span>
              {[...liveSeq].map((c, i) => <span key={i} className="sq">{ARROW[c as Dir]}</span>)}
            </div>
          ) : (
            <p>
              {rich(t('gmTryHelp', { btn: TRIGGER_SHORT[button] }))}
            </p>
          )
        ) : (
          <>
            <div className="seqchips">
              <span className="lab">{t('gmRecognizedAs')}</span>
              {result.seq ? [...result.seq].map((c, i) => <span key={i} className="sq">{ARROW[c as Dir]}</span>) : <span className="lab">{t('gmNoDirection')}</span>}
            </div>
            {best && (ok || maybe) ? (
              <>
                <div className="best">
                  <span className="bg">
                    <svg width="26" height="26" viewBox="-13 -13 26 26"><MapGlyph points={best.g.points} size={18} /></svg>
                  </span>
                  <span style={{ minWidth: 0 }}>
                    <b>{maybe ? t('gmMaybe') : ''}{best.g.name}</b>
                    <small>{actShort(best.g)}</small>
                  </span>
                </div>
                <div className="conf-row">
                  {t('gmConfidence')}
                  <div className={maybe ? 'bar lo' : 'bar'}><i style={{ width: `${Math.round(best.s * 100)}%` }} /></div>
                  {Math.round(best.s * 100)}%
                </div>
                {best.g.left_click && <div className="help">{t('gmNeedLeftClick')}</div>}
                {twin && (
                  <div className="warnline">
                    <TriangleAlert size={14} strokeWidth={2} />{t('gmTwinWarn', { name: twin.name })}
                  </div>
                )}
              </>
            ) : (
              <div className="best miss">
                <span className="bg">?</span>
                <span style={{ minWidth: 0 }}>
                  <b>{t('gmNoMatch')}</b>
                  <small>{best ? t('gmClosest', { name: best.g.name, pct: Math.round(best.s * 100) }) : t('gmNoPathGestures')}</small>
                </span>
              </div>
            )}
            {result.ranked.slice(1, 3).length > 0 && (
              <>
                <div className="muted" style={{ marginTop: 10 }}>{t('gmOthers')}</div>
                {result.ranked.slice(1, 3).map((x) => (
                  <div key={x.g.id} className="runner">
                    <span>{x.g.name} <span className="mono muted">{arrows(seqOf(x.g.points))}</span></span>
                    <div className="bar lo"><i style={{ width: `${Math.round(x.s * 100)}%` }} /></div>
                    <em>{Math.round(x.s * 100)}%</em>
                  </div>
                ))}
              </>
            )}
            <div className="tp-ops">
              {best && (ok || maybe) && (
                <button type="button" className="mini pri" onClick={() => props.onSelect(best.g)}>{t('gmSelectEdit')}</button>
              )}
              {!ok && stroke && (
                <button type="button" className="mini pri" onClick={() => props.onCreateFromStroke(button, stroke)}>
                  <Plus size={12} strokeWidth={2.2} />
                  {t('gmCreateFromStroke')}
                </button>
              )}
              <button type="button" className="mini" onClick={() => { setResult(null); setStroke(null) }}>{t('gmDrawAgain')}</button>
            </div>
          </>
        )}
        <div className="tip">{t('gmTip')}</div>
      </div>
    )
  }

  return (
    <div className="mapview">
      <div className="filters">
        <span className="fl-lab">{t('trigger')}</span>
        <div className="seg">
          {TRIGGERS.map((b) => (
            <button key={b} type="button" className={button === b ? 'on' : ''} onClick={() => setButton(b)}>
              {TRIGGER_SHORT[b]}
              <span className="n">{counts[b]}</span>
            </button>
          ))}
        </div>
        <span className="fl-sep" />
        <div className="seg">
          <button type="button" className={mode === 'browse' ? 'on' : ''} onClick={() => setMode('browse')}>
            <MapIcon size={13} strokeWidth={2} />
            {t('gmBrowse')}
          </button>
          <button type="button" className={mode === 'try' ? 'on try' : ''} onClick={() => setMode('try')} title={t('gmTryTitle')}>
            <Spline size={13} strokeWidth={2} />
            {t('gmTry')}
          </button>
        </div>
        <span className="grow" />
        {props.viewSwitch}
      </div>
      <div className="stage">
        <svg ref={svgRef} className={mode === 'try' ? 'gmap trying' : 'gmap'} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet">
          <rect className="frame" x={12} y={12} width={976} height={756} rx={18} />
          {(Object.keys(BRACKET) as Region[]).map((z) => (
            <path key={z} className={gestures.some((g) => g.region === z) ? 'bracket on' : 'bracket'} d={BRACKET[z]} />
          ))}
          {([[R1, t('gmRing1')], [R2, t('gmRing2')], [R3, t('gmRing3')]] as const).map(([r, l], i) => {
            const [lx, ly] = pol(-45, r)
            return (
              <Fragment key={l}>
                <circle className={i === 2 ? 'ring r3' : 'ring'} cx={CX} cy={CY} r={r} />
                <text className="ringl" x={fx(lx + 5)} y={fx(ly - 5)}>{l}</text>
              </Fragment>
            )
          })}
          {DIRS.map((d) => {
            const [x1, y1] = pol(DIR_ANGLE[d], R3 + 18)
            return <line key={d} className="axis" x1={CX} y1={CY} x2={fx(x1)} y2={fx(y1)} />
          })}
          {([['U', CX, CY - R3 - 32, 'middle'], ['D', CX, CY + R3 + 42, 'middle'], ['L', CX - R3 - 26, CY - 30, 'end'], ['R', CX + R3 + 26, CY - 30, 'start']] as const).map(
            ([d, x, y, an]) => (
              <text key={d} className="axl" x={x} y={y} textAnchor={an}>
                {dirName(d)} <tspan>{ARROW[d]}</tspan>
              </text>
            ),
          )}
          {branches}
          <circle className="origin" cx={CX} cy={CY} r={5} />
          <text className="originl" x={CX + 9} y={CY - 9}>{t('gmOrigin')}</text>
          {nodes}
          {(Object.keys(ZPOS) as Region[]).map(zone)}
          {mode === 'try' && (
            <>
              <rect className="catch" x={0} y={0} width={W} height={H} onPointerDown={startTry} />
              {stroke && stroke.length > 1 && (
                <g pointerEvents="none">
                  <path className="tstroke-bg" d={polyPath(stroke)} />
                  <path className="tstroke" d={polyPath(stroke)} />
                  {!liveSeq && result && <path className="tstroke" d={arrowHead(stroke, 16)} />}
                  <circle cx={stroke[0][0]} cy={stroke[0][1]} r={7} fill="var(--accent)" />
                </g>
              )}
            </>
          )}
        </svg>
        {mode === 'try' && tryPanel()}
      </div>
      <div className="st-f">
        <span>
          {rich(t('gmStatPaths', { n: pathItems.length }))} · {rich(t('gmStatFreeSlots', { n: freeSlots }))} · {rich(t('gmStatFreeCorners', { n: 16 - zoneWheel.size }))} ·{' '}
          {rich(t('gmStatConflicts', { n: conflicts }), conflicts ? 'bad' : undefined)}
          {elsewhere > 0 && ` · ${t('gmStatElsewhere', { n: elsewhere })}`}
        </span>
        <span className="grow" />
        <span className="lg"><i />{t('stSet')}</span>
        <span className="lg"><i className="s" />{t('gmLgSelected')}</span>
        <span className="lg"><i className="e" />{t('gmLgEmpty')}</span>
        <span className="lg"><i className="c" />{t('gmLgConflict')}</span>
      </div>
    </div>
  )
}
