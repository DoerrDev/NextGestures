// Promo E（皮肤与笔刷专题）专用场景：笔刷墙、日常手势、轨迹与提示设置、皮肤、自制皮肤、明暗模式。
// 笔刷都由应用自己的笔刷引擎绘制；界面全部是真实截图（capture/capture.mjs）。
// 「我的皮肤」一栏没有 manifest 目标框，框选位置按 1440×900 截图量出（见 MY 常量）。
import React from 'react'
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from 'remotion'
import { AppShot, box, holdCams, type Box, type Ring } from '../../kit/AppShot'
import { Cursor, MouseBadge } from '../../kit/Cursor'
import { Browser, PageSkeleton, Taskbar, Wallpaper, type Tab } from '../../kit/Desktop'
import { TrailLayer, type GestureStroke, type Pt } from '../../kit/Trail'
import { Hint } from '../../kit/Text'
import { easeInOut, easeOut, easeOutBack, k } from '../../kit/anim'
import { FONT } from '../../kit/theme'
import { BRUSH_IDS, BRUSH_DEFAULTS, RETIRED_BRUSHES } from '../../vendor/brushes'
import { AppCursor } from './AppScenes'
import { BRUSH_NAMES, FOCUS_AMBER, FOCUS_PORCELAIN, SKIN_SHOTS, SkinMarquee, brushName } from './Looks'
import type { SceneProps } from './Desk'
import type { SceneT } from '../../kit/timeline'

/** 深色背景上看得清的主色（点缀色用引擎默认值） */
const COLOR: Record<string, string> = {
  comet: '#6f9bff', blade: '#9fc4ff', branch: '#d79a7a', petalstorm: '#f697ce', brush: '#ececec', wash: '#8fb8ff', nib: '#f2f2f2', drybrush: '#e9dcc5',
  ember: '#ff6a2b', lightning: '#8f7bff', echo: '#5ee0ff', wake: '#7fd3ff', galaxy: '#d8b255', constellation: '#a9c3ff', tube: '#00e0d0', dual: '#4ff0ff',
  fiber: '#7a5cff', aurora: '#5ef2b0', cutter: '#ff3b3b', holo: '#8ff7ff', pixel: '#4fd1ff', blocks: '#ff6b6b', ribbon: '#ff6b4a', lightpaint: '#4ff0ff',
  mist: '#cfe3ff', sketch: '#e6e6e6', dust: '#cf8a5e', vine: '#6fcf7f', firefly: '#c8ff6b', flame: '#ff5a1f', smoke: '#c8c8d8', haze: '#a8b8ff',
  dawn: '#ffb88a', bubble: '#8fd0ff', raindrop: '#9fd8ff', waterfilm: '#9fe8ff',
}
const WALL_IDS = BRUSH_IDS.filter((b) => b !== 'solid')

const wave = (n: number, amp: number, turns = 1): Pt[] => Array.from({ length: n }, (_, i) => [i / (n - 1), 0.5 + Math.sin((i / (n - 1)) * Math.PI * 2 * turns) * amp] as Pt)
const loop = (n: number): Pt[] =>
  Array.from({ length: n }, (_, i) => {
    const a = -Math.PI / 2 + (i / (n - 1)) * Math.PI * 1.85
    return [0.5 + 0.42 * Math.cos(a), 0.5 + 0.42 * Math.sin(a)] as Pt
  })
const SHAPES: Pt[][] = [
  wave(28, 0.32),
  [[0.05, 0.85], [0.35, 0.15], [0.65, 0.85], [0.95, 0.15]],
  loop(32),
  [[0.15, 0.1], [0.15, 0.9], [0.9, 0.9]],
  wave(30, 0.22, 1.5),
  [[0.1, 0.5], [0.4, 0.85], [0.92, 0.12]],
]

/** 一句配音里某个词大概在第几帧说到（按字数在分句里线性插值） */
function wordAt(t: SceneT, line: number, word: string): number | undefined {
  for (const s of t.lines[line]?.subs ?? []) {
    const i = s.text.indexOf(word)
    if (i >= 0) return Math.round(s.from + ((s.to - s.from) * i) / Math.max(1, s.text.length))
  }
  return undefined
}

const DarkBg: React.FC = () => <AbsoluteFill style={{ background: 'radial-gradient(70% 60% at 50% 30%, #1a2133, #0b0e16 70%)' }} />

// ───────────────────────── 笔刷墙：开场一笔 → 三页共 36 款（实线除外）→ 留痕淡去
const PAGE = 12,
  COLS = 6,
  CW = 262,
  CH = 372,
  OX = 174,
  OY = 150

const BrushPage: React.FC<{ ids: readonly string[]; start: number; end: number; t: SceneT; line: number; L: SceneProps['L'] }> = ({ ids, start, end, t, line, L }) => {
  const frame = useCurrentFrame()
  const strokes: GestureStroke[] = []
  const LOOP = 56
  ids.forEach((id, i) => {
    const cx = OX + (i % COLS) * CW,
      cy = OY + Math.floor(i / COLS) * CH
    const shape = SHAPES[i % SHAPES.length]
    for (let f = start + 8 + (i % COLS) * 5 + Math.floor(i / COLS) * 14; f < end - 20; f += LOOP) {
      strokes.push({
        at: f,
        dur: 30,
        pts: shape.map(([x, y]) => [cx + 34 + x * (CW - 68), cy + 30 + y * (CH - 140)] as Pt),
        style: { brush: id, color: COLOR[id] ?? '#fff', width: 6, glowBlur: 0 },
      })
    }
  })
  const vis = k(frame, [start - 10, start + 6, end - 10, end + 4], [0, 1, 1, 0])
  if (vis <= 0) return null
  return (
    <AbsoluteFill style={{ opacity: vis }}>
      {ids.map((id, i) => {
        const cx = OX + (i % COLS) * CW,
          cy = OY + Math.floor(i / COLS) * CH
        const p = k(frame, [start + i * 2, start + i * 2 + 12], [0, 1], easeOut)
        const said = wordAt(t, line, BRUSH_NAMES[id][0])
        const hot = said === undefined ? 0 : k(frame, [said - 4, said + 6], [0, 1], easeOutBack)
        const c = COLOR[id] ?? '#fff'
        return (
          <div
            key={id}
            style={{
              position: 'absolute',
              left: cx + 8,
              top: cy,
              width: CW - 16,
              height: CH - 18,
              borderRadius: 22,
              background: `rgba(255,255,255,${0.035 + hot * 0.03})`,
              border: `${1 + hot * 2}px solid ${hot > 0.05 ? c : 'rgba(255,255,255,0.07)'}`,
              boxShadow: hot > 0.05 ? `0 0 ${30 * hot}px ${c}55` : undefined,
              opacity: p,
              scale: String(1 + hot * 0.04),
            }}
          >
            <div style={{ position: 'absolute', bottom: 22, width: '100%', textAlign: 'center', font: `600 ${27 + hot * 3}px ${FONT.sans}`, color: c }}>{brushName(id, L)}</div>
          </div>
        )
      })}
      <TrailLayer strokes={strokes} />
    </AbsoluteFill>
  )
}

export const BrushWall: React.FC<SceneProps> = ({ t, L }) => {
  const frame = useCurrentFrame()
  const a = (i: number) => t.at(i)
  // 开场：两笔大弧线
  const hero: GestureStroke[] = [
    { at: a(0) + 2, dur: 44, pts: wave(40, 0.18, 1.2).map(([x, y]) => [260 + x * 1400, 300 + y * 500] as Pt), style: { brush: 'comet', color: COLOR.comet, width: 12, lifetime: 1400 } },
    { at: a(0) + 40, dur: 44, pts: wave(40, 0.2, 1).map(([x, y]) => [1660 - x * 1400, 260 + y * 600] as Pt), style: { brush: 'petalstorm', color: COLOR.petalstorm, width: 12, lifetime: 2000 } },
  ]
  const heroOut = k(frame, [a(1) - 14, a(1)], [1, 0])
  const counter = Math.round(k(frame, [a(1) - 6, a(1) + 30], [0, 37], easeOut))
  // 最后一句：浏览器上画一笔，看它慢慢淡去
  const f4 = a(4)
  const fade: GestureStroke[] = [
    { at: f4 + 12, dur: 32, pts: [[620, 360], [1300, 360], [1300, 760]], style: { brush: 'galaxy', color: COLOR.galaxy, width: 9, lifetime: 2400 } },
    { at: f4 + 100, dur: 32, pts: wave(30, 0.3).map(([x, y]) => [560 + x * 800, 380 + y * 360] as Pt), style: { brush: 'raindrop', color: COLOR.raindrop, width: 9, lifetime: 2800 } },
  ]
  const deskIn = k(frame, [f4 - 12, f4 + 4], [0, 1])
  const pages = [0, 1, 2].map((p) => WALL_IDS.slice(p * PAGE, p * PAGE + PAGE))
  return (
    <AbsoluteFill>
      <DarkBg />
      {heroOut > 0 && (
        <AbsoluteFill style={{ opacity: heroOut }}>
          <TrailLayer strokes={hero} />
        </AbsoluteFill>
      )}
      <div style={{ position: 'absolute', top: 58, width: '100%', textAlign: 'center', opacity: k(frame, [a(1) - 6, a(1) + 8, f4 - 12, f4], [0, 1, 1, 0]) }}>
        <span style={{ font: `800 64px ${FONT.sans}`, color: '#fff' }}>{counter}</span>
        <span style={{ font: `600 40px ${FONT.sans}`, color: '#aab4c8', marginLeft: 14 }}>{L.lang === 'zh' ? '种轨迹笔刷' : 'trail brushes'}</span>
        <span style={{ font: `500 26px ${FONT.mono}`, color: '#6b7690', marginLeft: 22 }}>
          {[0, 1, 2].map((p) => (
            <span key={p} style={{ color: frame >= a(p + 1) - 10 && (p === 2 || frame < a(p + 2) - 10) ? '#fff' : undefined, marginLeft: 8 }}>
              ●
            </span>
          ))}
        </span>
      </div>
      {pages.map((ids, p) => (
        <BrushPage key={p} ids={ids} start={a(p + 1) - (p === 0 ? 4 : 10)} end={a(p + 2) - 10} t={t} line={p + 1} L={L} />
      ))}
      {deskIn > 0 && (
        <AbsoluteFill style={{ opacity: deskIn }}>
          <Wallpaper hue={20} />
          <Browser x={150} y={64} w={1620} h={900} tabs={[{ id: '0', title: L.tabs[0], color: '#3b82f6' }, { id: '1', title: L.tabs[1], color: '#a855f7' }]} active="0" url={L.urls[0]} page={<PageSkeleton title={L.pages[0]} color="#3b82f6" />} />
          <Taskbar active={['browser']} />
          <TrailLayer strokes={fade} />
          <Cursor keys={[{ f: 0, x: 900, y: 700 }, { f: fade[0].at - 8, x: 620, y: 360 }, { f: fade[1].at - 10, x: 560, y: 380 + 0.5 * 360 }]} strokes={fade} />
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  )
}

// ───────────────────────── 日常：同一笔换三种笔刷；后退、关闭标签、重开标签
const BX = 150,
  BY = 64,
  BW = 1620,
  BH = 900
const TAB_COLORS = ['#3b82f6', '#a855f7', '#2f6fec', '#ef4444']

export const Daily: React.FC<SceneProps> = ({ t, L }) => {
  const frame = useCurrentFrame()
  const cx = 960,
    cy = 520
  const a0 = t.at(0),
    a1 = t.at(1),
    a2 = t.at(2)
  const trio = ['comet', 'ribbon', 'firefly']
  const show: GestureStroke[] = trio.map((id, i) => ({
    at: a0 + 10 + i * 34,
    dur: 20,
    pts: [[cx + 300, 330 + i * 190], [cx - 300, 330 + i * 190]],
    style: { brush: id, color: COLOR[id], width: 10, lifetime: 1800 },
  }))
  const closeAt = wordAt(t, 1, '往下') ?? a1 + 100
  const s: GestureStroke[] = [
    { at: a1 + 8, dur: 16, pts: [[cx + 180, cy], [cx - 180, cy]], style: { brush: 'comet', color: COLOR.comet, width: 10 } },
    { at: closeAt, dur: 22, pts: [[cx - 130, cy - 150], [cx - 130, cy + 120], [cx + 170, cy + 120]], style: { brush: 'ember', color: COLOR.ember, width: 9 } },
    { at: a2 + 6, dur: 22, pts: [[cx - 130, cy + 140], [cx - 130, cy - 130], [cx + 170, cy - 130]], style: { brush: 'petalstorm', color: COLOR.petalstorm, width: 10 } },
  ]
  const done = (i: number) => s[i].at + s[i].dur
  const names = [L.back, L.closeTab, L.reopenTab]
  const slide = k(frame, [done(0), done(0) + 8], [0, 1], easeOut)
  const closed = frame >= done(1) + 3 && frame < done(2) + 3
  const tabs: Tab[] = L.tabs.map((title, i) => ({
    id: String(i),
    title,
    color: TAB_COLORS[i],
    ...(i === 0 ? (closed ? { closeAt: done(1) + 3 } : frame >= done(2) + 3 ? { openAt: done(2) + 3 } : {}) : {}),
  }))
  const all = [...show, ...s]
  const dim = k(frame, [a0, a0 + 10, a1 - 12, a1], [0, 0.45, 0.45, 0])
  return (
    <AbsoluteFill>
      <Wallpaper hue={-20} />
      <Browser
        x={BX}
        y={BY}
        w={BW}
        h={BH}
        tabs={tabs}
        active={closed ? '1' : '0'}
        url={closed ? L.urls[1] : L.urls[0]}
        page={<PageSkeleton title={closed ? L.pages[1] : slide > 0.5 ? L.pages[2] : L.pages[0]} color={TAB_COLORS[closed ? 1 : 0]} seed={slide > 0.5 ? 5 : 1} offset={(slide > 0.5 ? 1 - slide : -slide) * 60} />}
      />
      <Taskbar active={['browser']} />
      <AbsoluteFill style={{ background: `rgba(10,14,24,${dim})` }} />
      <TrailLayer strokes={all} />
      {show.map((x, i) => (
        <div key={x.at} style={{ position: 'absolute', left: cx + 340, top: 330 + i * 190 - 26, font: `700 40px ${FONT.sans}`, color: COLOR[trio[i]], opacity: k(frame, [x.at + 8, x.at + 18, a1 - 12, a1], [0, 1, 1, 0]) }}>
          {brushName(trio[i], L)}
        </div>
      ))}
      {s.map((x, i) => (
        <Hint key={i} at={x.at + x.dur + 1} x={x.pts[x.pts.length - 1][0]} y={x.pts[x.pts.length - 1][1] + 40} text={names[i]} hold={34} />
      ))}
      <MouseBadge pressed={all.map((x) => ({ from: x.at - 2, to: x.at + x.dur, button: 'right' as const }))} x={1740} y={150} />
      <Cursor keys={[{ f: 0, x: 1300, y: 760 }, { f: show[0].at - 6, x: show[0].pts[0][0], y: show[0].pts[0][1] }]} strokes={all} />
    </AbsoluteFill>
  )
}

// ───────────────────────── 设置：轨迹外观、触发提示（截图里量出的行位置，1440×900 坐标）
const ROW = {
  trailColor: { x: 486, y: 266, w: 595, h: 104 },
  missColor: { x: 486, y: 371, w: 595, h: 110 },
  widthGlow: { x: 486, y: 482, w: 595, h: 216 },
  trailPreview: { x: 1103, y: 83, w: 298, h: 228 },
  hintSize: { x: 486, y: 210, w: 595, h: 57 },
  hintColor: { x: 486, y: 267, w: 595, h: 104 },
  hintPos: { x: 486, y: 415, w: 595, h: 115 },
  hintPreview: { x: 1103, y: 83, w: 298, h: 167 },
  darkMode: { x: 486, y: 83, w: 595, h: 56 },
  darkSeg: { x: 903, y: 96, w: 162, h: 30 },
}
const union = (...bs: Box[]): Box => {
  const x = Math.min(...bs.map((b) => b.x)),
    y = Math.min(...bs.map((b) => b.y))
  return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y }
}
const mid = (f: number, b: Box) => ({ f, x: b.x + b.w / 2, y: b.y + b.h / 2 })

export const Tune: React.FC<SceneProps> = ({ t, L }) => {
  const lg = L.ui
  const b = (...r: string[]) => box(lg, ...r)
  const a0 = t.at(0),
    a1 = t.at(1),
    a2 = t.at(2)
  const clickNav = 16,
    clickTrail = 40,
    clickHint = a2 - 14
  const missAt = wordAt(t, 1, '未识别') ?? a1 + 40
  const widthAt = wordAt(t, 1, '粗细') ?? a1 + 90
  const prevAt = wordAt(t, 1, '预览') ?? a1 + 150
  const colorAt = wordAt(t, 2, '颜色') ?? a2 + 50
  const posAt = wordAt(t, 2, '位置') ?? a2 + 80
  const sliderAt = wordAt(t, 2, '滑块') ?? a2 + 110
  const shots = [
    { from: 0, name: 'main' },
    { from: clickNav + 4, name: 'settings-trigger' },
    { from: clickTrail + 4, name: 'settings-trail' },
    { from: clickHint + 4, name: 'settings-hint' },
  ]
  const trailArea = union(ROW.trailColor, ROW.widthGlow, ROW.trailPreview)
  const hintArea = union(ROW.hintSize, ROW.hintPos, ROW.hintPreview)
  const cams = holdCams([
    [0, undefined],
    [a0 + 30, union(ROW.trailColor, ROW.missColor), 0.62],
    [missAt, union(ROW.trailColor, ROW.missColor), 0.62],
    [widthAt + 6, trailArea, 0.8],
    [prevAt + 6, union(ROW.trailPreview, ROW.trailColor), 0.7],
    [clickHint + 10, hintArea, 0.78],
    [posAt + 6, union(ROW.hintPos, ROW.hintPreview), 0.72],
  ])
  const rings: Ring[] = [
    { from: a0 + 34, to: missAt - 4, box: ROW.trailColor },
    { from: missAt, to: widthAt - 4, box: ROW.missColor },
    { from: widthAt + 4, to: prevAt - 4, box: ROW.widthGlow },
    { from: prevAt + 4, to: clickHint - 20, box: ROW.trailPreview },
    { from: a2 + 10, to: colorAt - 2, box: ROW.hintSize },
    { from: colorAt, to: posAt - 2, box: ROW.hintColor },
    { from: posAt, to: t.dur - 10, box: ROW.hintPos },
    { from: sliderAt, to: t.dur - 10, box: ROW.hintPreview },
  ]
  return (
    <AbsoluteFill>
      <Wallpaper hue={10} />
      <AppShot lang={lg} shots={shots} cams={cams} rings={rings}>
        <AppCursor
          cams={cams}
          keys={[
            { f: 0, x: 700, y: 700 },
            mid(clickNav - 2, b('main.settingsNav')),
            mid(clickTrail - 2, b('settings-trigger.tab-trail')),
            { f: a0 + 40, x: 900, y: 330 },
            { f: missAt, x: 590, y: 449 },
            { f: widthAt + 8, x: 870, y: 510 },
            { f: prevAt + 8, x: 1250, y: 230 },
            mid(clickHint - 2, b('settings-trail.tab-hint')),
            { f: colorAt, x: 860, y: 238 },
            { f: posAt + 6, x: 903, y: 444 },
            { f: sliderAt + 20, x: 920, y: 444 },
          ]}
          clicks={[{ f: clickNav }, { f: clickTrail }, { f: clickHint }]}
        />
      </AppShot>
    </AbsoluteFill>
  )
}

// ───────────────────────── 皮肤：截图快切 → 走马灯 → 皮肤配套笔刷
/** 皮肤 → 配套笔刷（取自各皮肤 skin.json 的 appearance.trailBrush / trailColor） */
const PAIRS: { skin: string; brush: string; color: string; accent?: string }[] = [
  { skin: 'neu-porcelain', brush: 'bubble', color: '#6f9bd8', accent: '#ffffff' },
  { skin: 'glass-tiffany', brush: 'ember', color: '#e8a23a', accent: '#fff0c8' },
  { skin: 'noir-rain', brush: 'smoke', color: '#c84a52' },
  { skin: 'crt-amber', brush: 'tube', color: '#ffb000', accent: '#fff0c8' },
]

export const SkinsE: React.FC<SceneProps> = ({ t, L }) => {
  const frame = useCurrentFrame()
  const a0 = t.at(0),
    a1 = t.at(1),
    a2 = t.at(2)
  // 第一句：主界面在几套皮肤之间快切
  const cutFrom = a0 + 20,
    cutEnd = a1 - 10
  const step = Math.max(8, Math.floor((cutEnd - cutFrom) / SKIN_SHOTS.length))
  const shots = [{ from: 0, name: 'main' }, ...SKIN_SHOTS.map(([id], i) => ({ from: cutFrom + i * step, name: `skin-${id}-main` }))]
  const curSkin = SKIN_SHOTS[Math.min(SKIN_SHOTS.length - 1, Math.floor((frame - cutFrom) / step))]
  // 第二句：走马灯停在白瓷、琥珀
  const fPorcelain = (wordAt(t, 1, '白瓷') ?? a1 + 60) + 10
  const fAmber = (wordAt(t, 1, '琥珀') ?? a1 + 110) + 10
  const focus = k(frame, [a1, fPorcelain, fPorcelain + 10, fAmber], [0.6, FOCUS_PORCELAIN, FOCUS_PORCELAIN, FOCUS_AMBER], easeInOut)
  const toMarq = k(frame, [a1 - 10, a1 + 4], [0, 1], easeInOut)
  const toPairs = k(frame, [a2 - 10, a2 + 4], [0, 1], easeInOut)
  // 第三句：四套皮肤各配一支笔
  const PW = 700,
    PH = 438
  const pos = (i: number): [number, number] => [230 + (i % 2) * (PW + 60), 70 + Math.floor(i / 2) * (PH + 34)]
  const pairStrokes: GestureStroke[] = []
  PAIRS.forEach((p, i) => {
    const [x, y] = pos(i)
    const brush = RETIRED_BRUSHES[p.brush] ?? p.brush
    for (let f = a2 + 10 + i * 12; f < t.dur - 20; f += 70)
      pairStrokes.push({
        at: f,
        dur: 30,
        pts: SHAPES[(i * 2) % SHAPES.length].map(([u, v]) => [x + 120 + u * (PW - 240), y + 110 + v * (PH - 200)] as Pt),
        style: { brush, color: p.color, accent: p.accent ?? BRUSH_DEFAULTS[brush as keyof typeof BRUSH_DEFAULTS]?.accent, width: 7, glowBlur: 0, lifetime: 1800 },
      })
  })
  const skinName = (id: string) => {
    const s = SKIN_SHOTS.find((x) => x[0] === id)!
    return L.lang === 'zh' ? s[1] : s[2]
  }
  return (
    <AbsoluteFill>
      <DarkBg />
      {toMarq < 1 && (
        <AbsoluteFill style={{ opacity: 1 - toMarq }}>
          <Wallpaper dark hue={30} />
          <AppShot lang={L.ui} shots={shots} fade={6} dark />
          {frame >= cutFrom && curSkin && (
            <div style={{ position: 'absolute', left: 0, right: 0, bottom: 150, textAlign: 'center' }}>
              <span style={{ padding: '12px 30px', borderRadius: 999, background: 'rgba(12,16,28,0.78)', font: `700 38px ${FONT.sans}`, color: '#fff' }}>{L.lang === 'zh' ? curSkin[1] : curSkin[2]}</span>
            </div>
          )}
        </AbsoluteFill>
      )}
      {toMarq > 0 && toPairs < 1 && (
        <AbsoluteFill style={{ opacity: toMarq * (1 - toPairs) }}>
          <SkinMarquee focus={focus} L={L} />
        </AbsoluteFill>
      )}
      {toPairs > 0 && (
        <AbsoluteFill style={{ opacity: toPairs }}>
          {PAIRS.map((p, i) => {
            const [x, y] = pos(i)
            const s = k(frame, [a2 + i * 6, a2 + i * 6 + 14], [0.9, 1], easeOutBack)
            return (
              <div key={p.skin} style={{ position: 'absolute', left: x, top: y, width: PW, height: PH, scale: String(s) }}>
                <Img src={staticFile(`ui/${L.ui}/skin-${p.skin}-main.png`)} style={{ width: PW, height: PH, borderRadius: 16, display: 'block', boxShadow: '0 30px 70px -24px rgba(0,0,0,0.85)' }} />
                <div style={{ position: 'absolute', inset: 0, borderRadius: 16, background: 'rgba(8,10,16,0.35)' }} />
                <div style={{ position: 'absolute', left: 18, top: 16, padding: '8px 18px', borderRadius: 999, background: 'rgba(12,16,28,0.82)', font: `700 28px ${FONT.sans}`, color: '#fff' }}>
                  {skinName(p.skin)} <span style={{ color: p.color, marginLeft: 8 }}>· {brushName(RETIRED_BRUSHES[p.brush] ?? p.brush, L)}</span>
                </div>
              </div>
            )
          })}
          <TrailLayer strokes={pairStrokes} />
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  )
}

// ───────────────────────── 自制皮肤：两个文件 → 用 AI 设计 → 改 CSS 自动重载 → 出错提示 → 打包分享
const MY = {
  section: { x: 486, y: 545, w: 595, h: 330 },
  cards: { x: 500, y: 582, w: 567, h: 172 },
  ai: { x: 933, y: 584, w: 132, h: 169 },
  broken: { x: 790, y: 584, w: 132, h: 169 },
  dir: { x: 486, y: 770, w: 595, h: 100 },
  open: { x: 963, y: 826, w: 96, h: 30 },
}

const Code: React.FC<{ file: string; lines: string[]; at: number; w: number; per?: number; hi?: (line: string) => React.ReactNode }> = ({ file, lines, at, w, per = 7, hi }) => {
  const frame = useCurrentFrame()
  return (
    <div style={{ width: w, padding: '30px 36px', borderRadius: 22, background: '#0f131c', border: '1px solid #263045', font: `400 30px/1.7 ${FONT.mono}`, color: '#cfd6e4', boxShadow: '0 40px 80px -30px rgba(0,0,0,0.8)' }}>
      <div style={{ font: `400 22px ${FONT.mono}`, color: '#7f8aa3', marginBottom: 10 }}>{file}</div>
      {lines.map((line, i) => {
        const shown = Math.floor(k(frame, [at + i * per, at + i * per + per + 2], [0, line.length]))
        const txt = line.slice(0, shown)
        return (
          <div key={i} style={{ minHeight: 51, whiteSpace: 'pre', color: line.trim().startsWith('/*') ? '#6b7690' : undefined }}>
            {hi && shown === line.length ? hi(line) : txt}
          </div>
        )
      })}
    </div>
  )
}

/** 字符串里的 #rrggbb 着色 */
const tint = (line: string) => {
  const m = line.match(/#[0-9a-f]{6}/i)
  if (!m || m.index === undefined) return line
  return (
    <>
      {line.slice(0, m.index)}
      <span style={{ color: m[0] }}>{m[0]}</span>
      {line.slice(m.index + 7)}
    </>
  )
}

/** 设置页样式的小样：列表四行 + 开关，强调色可变 */
const MiniApp: React.FC<{ accent: string }> = ({ accent }) => (
  <div style={{ width: 560, height: 420, borderRadius: 18, background: '#fffaf3', boxShadow: '0 40px 80px -30px rgba(0,0,0,0.8)', padding: 30 }}>
    {[0, 1, 2, 3].map((i) => (
      <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 18, padding: '16px 12px', borderRadius: 14, background: i === 1 ? accent + '1f' : 'transparent', marginBottom: 8 }}>
        <div style={{ width: 56, height: 56, borderRadius: 14, border: `2px solid ${accent}55`, display: 'grid', placeItems: 'center', color: accent, font: `700 28px ${FONT.sans}` }}>{['↓→', '←', '→', 'N'][i]}</div>
        <div style={{ flex: 1, height: 16, borderRadius: 8, background: '#eadfcf' }} />
        <div style={{ width: 48, height: 26, borderRadius: 13, background: accent }} />
      </div>
    ))}
  </div>
)

const FileIcon: React.FC<{ label: string; kind: 'folder' | 'zip' | 'doc' | 'ai'; size?: number }> = ({ label, kind, size = 150 }) => {
  const color = kind === 'folder' ? '#f2b84b' : kind === 'zip' ? '#8f7bff' : kind === 'ai' ? '#5ef2b0' : '#6f9bff'
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
      <div style={{ width: size, height: size * 0.8, borderRadius: kind === 'ai' ? size : 18, background: color + '26', border: `3px solid ${color}`, display: 'grid', placeItems: 'center', font: `800 ${size * 0.26}px ${FONT.sans}`, color }}>
        {kind === 'folder' ? '▤' : kind === 'zip' ? 'ZIP' : kind === 'ai' ? 'AI' : '{ }'}
      </div>
      <div style={{ font: `600 30px ${FONT.sans}`, color: '#e6ebf5' }}>{label}</div>
    </div>
  )
}

export const Diy: React.FC<SceneProps> = ({ t, L }) => {
  const frame = useCurrentFrame()
  const zh = L.lang === 'zh'
  const a0 = t.at(0),
    a1 = t.at(1),
    a2 = t.at(2),
    a3 = t.at(3),
    a4 = t.at(4)
  const aiClick = (wordAt(t, 1, '用 AI 设计') ?? a1 + 40) + 4
  const flowAt = (wordAt(t, 1, '复制') ?? aiClick + 30) - 4
  const editAt = (wordAt(t, 2, '改一行') ?? a2 + 120) - 6
  const zipAt = (wordAt(t, 4, '打包') ?? a4 + 60) - 6
  // 截图层：第二句起常驻，其余段落用不透明的画面盖在上面
  const cams = holdCams([
    [0, MY.section, 0.8],
    [a1 + 10, MY.cards, 0.72],
    [aiClick - 4, MY.ai, 0.55],
    [a3 + 10, MY.broken, 0.5],
    [a4 + 10, MY.dir, 0.72],
  ])
  const rings: Ring[] = [
    { from: aiClick - 14, to: flowAt - 4, box: MY.ai },
    { from: a3 + 14, to: a4 - 6, box: MY.broken, pad: 4 },
    { from: a4 + 14, to: zipAt - 4, box: MY.dir },
  ]
  const cover = (from: number, to: number) => k(frame, [from - 10, from + 4, to - 8, to + 6], [0, 1, 1, 0])
  const filesV = cover(-20, a1 - 4)
  const flowV = cover(flowAt, a2 - 4)
  const editV = cover(a2, a3 - 4)
  const zipV = cover(zipAt, t.dur + 30)
  const css = ['/* skins/my-skin/skin.css */', ':root {', '  --accent: #e4572e;', '  --surface: #fffaf3;', '}']
  const json = ['{', '  "name": "我的皮肤",', '  "base": "light",', '  "appearance": {', '    "trailBrush": "ribbon",', '    "trailColor": "#e4572e"', '  }', '}']
  const accent = frame >= editAt + 40 ? '#2a9d8f' : '#e4572e'
  const reload = k(frame, [editAt + 40, editAt + 46, editAt + 60], [0, 1, 0])
  const editLine = frame < editAt ? '  --accent: #e4572e;' : '  --accent: ' + '#2a9d8f'.slice(0, Math.floor(k(frame, [editAt, editAt + 20], [0, 7]))) + ';'
  return (
    <AbsoluteFill>
      <Wallpaper hue={-30} />
      <AppShot lang={L.ui} shots={[{ from: 0, name: 'settings-look' }]} cams={cams} rings={rings}>
        <AppCursor cams={cams} keys={[{ f: a1, x: 900, y: 700 }, mid(aiClick - 2, MY.ai), { f: a3 + 16, x: 870, y: 690 }, mid(a4 + 20, MY.open)]} clicks={[{ f: aiClick }]} appear={a1 - 4} />
      </AppShot>
      {filesV > 0 && (
        <AbsoluteFill style={{ opacity: filesV, justifyContent: 'center', alignItems: 'center', flexDirection: 'row', gap: 56 }}>
          <DarkBg />
          <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 40, scale: String(k(frame, [a0, a0 + 14], [0.9, 1], easeOutBack)) }}>
            <FileIcon label="my-skin/" kind="folder" size={170} />
          </div>
          <div style={{ position: 'relative' }}>
            <Code file="skin.css" lines={css} at={a0 + 14} w={620} hi={tint} />
          </div>
          <div style={{ position: 'relative' }}>
            <Code file="skin.json" lines={json} at={a0 + 60} w={620} per={6} hi={tint} />
          </div>
        </AbsoluteFill>
      )}
      {flowV > 0 && (
        <AbsoluteFill style={{ opacity: flowV, justifyContent: 'center', alignItems: 'center', flexDirection: 'row', gap: 60 }}>
          <DarkBg />
          {[
            <FileIcon key="p" label={zh ? '提示词' : 'Prompt'} kind="doc" />,
            <FileIcon key="a" label={zh ? '你常用的 AI' : 'Your AI'} kind="ai" />,
            <FileIcon key="s" label="skin.css + skin.json" kind="folder" />,
          ].map((el, i) => (
            <React.Fragment key={i}>
              {i > 0 && <div style={{ position: 'relative', font: `700 64px ${FONT.sans}`, color: '#6b7690', opacity: k(frame, [flowAt + i * 18, flowAt + i * 18 + 8], [0, 1]) }}>→</div>}
              <div style={{ position: 'relative', opacity: k(frame, [flowAt + i * 18, flowAt + i * 18 + 10], [0, 1]), scale: String(k(frame, [flowAt + i * 18, flowAt + i * 18 + 14], [0.8, 1], easeOutBack)) }}>{el}</div>
            </React.Fragment>
          ))}
        </AbsoluteFill>
      )}
      {editV > 0 && (
        <AbsoluteFill style={{ opacity: editV, justifyContent: 'center', alignItems: 'center', flexDirection: 'row', gap: 70 }}>
          <DarkBg />
          <div style={{ position: 'relative' }}>
            <Code file="skins/my-skin/skin.css" lines={[css[1], editLine, css[3], css[4]]} at={a2 + 6} w={720} hi={tint} />
          </div>
          <div style={{ position: 'relative' }}>
            <MiniApp accent={accent} />
            <div style={{ position: 'absolute', right: -22, top: -22, width: 64, height: 64, borderRadius: 32, background: '#2a9d8f', display: 'grid', placeItems: 'center', font: `700 36px ${FONT.sans}`, color: '#fff', opacity: reload, scale: String(0.6 + reload * 0.4), rotate: `${reload * 180}deg` }}>
              ↻
            </div>
          </div>
        </AbsoluteFill>
      )}
      {zipV > 0 && (
        <AbsoluteFill style={{ opacity: zipV, justifyContent: 'center', alignItems: 'center' }}>
          <DarkBg />
          {(() => {
            const pack = k(frame, [zipAt + 6, zipAt + 22], [0, 1], easeInOut)
            const fly = k(frame, [zipAt + 34, zipAt + 64], [0, 1], easeInOut)
            return (
              <>
                <div style={{ position: 'absolute', left: 300 + fly * 980, top: 380, opacity: k(frame, [zipAt + 60, zipAt + 66], [1, 0]) }}>
                  <div style={{ position: 'relative' }}>
                    <div style={{ opacity: 1 - pack }}>
                      <FileIcon label="my-skin/" kind="folder" size={180} />
                    </div>
                    <div style={{ position: 'absolute', inset: 0, opacity: pack }}>
                      <FileIcon label="my-skin.zip" kind="zip" size={180} />
                    </div>
                  </div>
                </div>
                <div style={{ position: 'absolute', left: 1250, top: 340, opacity: k(frame, [zipAt + 20, zipAt + 30], [0, 1]), scale: String(1 + 0.08 * k(frame, [zipAt + 62, zipAt + 68, zipAt + 76], [0, 1, 0])) }}>
                  <FileIcon label={zh ? '朋友的 skins/' : 'friend’s skins/'} kind="folder" size={240} />
                  <div style={{ position: 'absolute', right: -18, top: -18, width: 70, height: 70, borderRadius: 35, background: '#2a9d8f', display: 'grid', placeItems: 'center', font: `800 40px ${FONT.sans}`, color: '#fff', scale: String(k(frame, [zipAt + 66, zipAt + 80], [0, 1], easeOutBack)) }}>✓</div>
                </div>
              </>
            )
          })()}
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  )
}

// ───────────────────────── 明暗模式：设置里的三档 → 浅色、深色主界面
export const DarkMode: React.FC<SceneProps> = ({ t, L }) => {
  const frame = useCurrentFrame()
  const a1 = t.at(1)
  const day = (wordAt(t, 1, '白天') ?? a1) - 6
  const night = (wordAt(t, 1, '夜里') ?? a1 + 50) - 4
  const shots = [
    { from: 0, name: 'settings-look' },
    { from: day, name: 'main' },
    { from: night, name: 'dark-main' },
  ]
  const cams = holdCams([
    [0, undefined],
    [24, ROW.darkMode, 0.7],
    [day + 4, undefined],
  ])
  const dark = k(frame, [night, night + 16], [0, 1])
  return (
    <AbsoluteFill>
      <Wallpaper hue={0} />
      <AbsoluteFill style={{ opacity: dark }}>
        <Wallpaper dark />
      </AbsoluteFill>
      <AppShot lang={L.ui} shots={shots} cams={cams} rings={[{ from: 28, to: day - 8, box: ROW.darkSeg, pad: 4 }]} fade={14} dark={dark > 0.5} />
    </AbsoluteFill>
  )
}
