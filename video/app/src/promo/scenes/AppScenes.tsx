// 用真实应用截图讲的三段：自建手势、按程序区分、上手教程
import React from 'react'
import { AbsoluteFill, useCurrentFrame } from 'remotion'
import { AppShot, box, camZoom, center, holdCams, type Cam } from '../../kit/AppShot'
import { Cursor, MouseBadge, type CursorKey } from '../../kit/Cursor'
import { Browser, PageSkeleton, Taskbar, Wallpaper, Win } from '../../kit/Desktop'
import { TrailLayer, type GestureStroke } from '../../kit/Trail'
import { Hint, Pill } from '../../kit/Text'
import { easeInOut, easeOut, easeOutBack, k } from '../../kit/anim'
import { C, FONT } from '../../kit/theme'
import type { SceneProps } from './Desk'

/** 镜头内的光标：应用坐标，屏幕上保持固定大小 */
export const AppCursor: React.FC<{ cams: Cam[]; keys: CursorKey[]; clicks?: { f: number }[]; appear?: number; hideAfter?: number }> = ({ cams, ...p }) => {
  const frame = useCurrentFrame()
  const z = camZoom(frame, cams)
  return <Cursor {...p} scale={1.25 / (z * (1600 / 1440))} />
}

/** 应用坐标里某个目标框的中心作为光标关键帧 */
const at = (f: number, b: { x: number; y: number; w: number; h: number }, dx = 0, dy = 0): CursorKey => {
  const [x, y] = center(b)
  return { f, x: x + dx, y: y + dy }
}

// ───────────────────────── 自建手势：新增 → 录制 N → 启动程序·记事本 → 保存 → 桌面上画 N
export const Create: React.FC<SceneProps> = ({ t, L }) => {
  const frame = useCurrentFrame()
  const lg = L.ui
  const a0 = t.at(0),
    a1 = t.at(1),
    a2 = t.at(2),
    a3 = t.at(3)
  const b = (...r: string[]) => box(lg, ...r)
  // 关键时刻
  const clickAdd = a1 - 16,
    clickRec = a1 + 30,
    nAt = a1 + 46,
    nDur = 40,
    recorded = nAt + nDur + 6
  const clickLaunch = a2 + 10,
    pickerAt = a2 + 40,
    clickResult = a2 + 62,
    clickOk = a2 + 84,
    pickedAt = a2 + 90,
    clickSave = a3 - 18,
    savedAt = a3 - 12
  const desk = a3 + 6
  const shots = [
    { from: 0, name: 'main' },
    { from: clickAdd + 4, name: 'new-empty' },
    { from: recorded, name: 'new-recorded' },
    { from: clickLaunch + 4, name: 'new-launch' },
    { from: pickerAt, name: 'picker-search' },
    { from: clickResult + 4, name: 'picker-selected' },
    { from: pickedAt, name: 'new-picked' },
    { from: savedAt, name: 'saved' },
  ]
  const cams = holdCams([
    [0, undefined],
    [a0 + 24, b('main.add'), 0.3],
    [clickAdd + 14, b('new-empty.pane'), 0.9],
    [clickRec + 8, undefined],
    [recorded + 4, b('new-recorded.record'), 0.5],
    [a2 - 4, b('new-recorded.actions'), 0.6],
    [pickerAt + 6, b('picker-search.dialog'), 0.78],
    [pickedAt + 10, b('new-picked.pane'), 0.9],
    [savedAt + 10, b('saved.row'), 0.55],
  ])
  // 屏幕上画的 N（录制时）
  const recN: GestureStroke = { at: nAt, dur: nDur, pts: [[720, 760], [720, 330], [1200, 760], [1200, 330]] }
  // 桌面上随手画的 N
  const deskN: GestureStroke = { at: desk + 22, dur: 30, pts: [[280, 740], [292, 330], [610, 740], [624, 320]] }
  const open = deskN.at + deskN.dur + 8
  const toDesk = k(frame, [a3 - 4, desk + 4], [0, 1], easeInOut)
  const recDim = k(frame, [clickRec + 4, clickRec + 12], [0, 1]) * k(frame, [nAt + nDur + 2, recorded + 2], [1, 0])
  return (
    <AbsoluteFill>
      <Wallpaper hue={10} />
      <AbsoluteFill style={{ opacity: 1 - toDesk }}>
        <AppShot lang={lg} shots={shots} cams={cams} rings={[
          { from: a0 + 26, to: clickAdd, box: b('main.add') },
          { from: clickLaunch - 14, to: clickLaunch + 20, box: b('new-recorded.program'), pad: 4 },
          { from: pickerAt + 10, to: clickResult, box: b('picker-search.result'), pad: 3 },
          { from: pickedAt + 12, to: clickSave, box: b('new-picked.selection'), pad: 4 },
          { from: savedAt + 6, to: t.dur, box: b('saved.row'), pad: 2 },
        ]}>
          <AppCursor
            cams={cams}
            hideAfter={clickRec + 10}
            keys={[{ f: 0, x: 700, y: 560 }, at(clickAdd - 18, b('main.add')), at(clickAdd, b('main.add')), at(clickRec - 12, b('new-empty.recordButton')), at(clickRec, b('new-empty.recordButton'))]}
            clicks={[{ f: clickAdd }, { f: clickRec }]}
          />
          <AppCursor
            cams={cams}
            appear={recorded + 4}
            keys={[
              { f: recorded + 4, x: 1220, y: 420 },
              at(clickLaunch - 6, b('new-recorded.program')),
              at(clickLaunch, b('new-recorded.program')),
              at(pickerAt + 14, b('picker-search.result')),
              at(clickResult, b('picker-search.result')),
              at(clickOk - 8, b('picker-selected.confirm')),
              at(clickOk, b('picker-selected.confirm')),
              at(clickSave - 10, b('new-picked.save')),
              at(clickSave, b('new-picked.save')),
              at(savedAt + 30, b('new-picked.save'), -60, -40),
            ]}
            clicks={[{ f: clickLaunch }, { f: clickResult }, { f: clickOk }, { f: clickSave }]}
          />
        </AppShot>
        {/* 录制：全屏淡色遮罩 + 在屏幕上画 N */}
        {recDim > 0 && (
          <AbsoluteFill style={{ background: `rgba(16,20,30,${0.38 * recDim})` }}>
            <TrailLayer strokes={[recN]} />
            <Cursor keys={[{ f: clickRec, x: 900, y: 600 }, { f: nAt - 4, x: 720, y: 760 }]} strokes={[recN]} appear={clickRec + 8} hideAfter={recorded} />
            <MouseBadge pressed={[{ from: nAt, to: nAt + nDur, button: 'right' }]} x={1700} y={880} dark />
          </AbsoluteFill>
        )}
      </AbsoluteFill>
      {/* 回到桌面 */}
      {toDesk > 0 && (
        <AbsoluteFill style={{ opacity: toDesk }}>
          <Wallpaper hue={10} />
          <Taskbar active={frame >= open ? ['notepad'] : []} />
          {frame >= open && (
            <Win x={800} y={150} w={920} h={620} title={L.notepadTitle} style={{ scale: String(k(frame, [open, open + 12], [0.9, 1], easeOutBack)), opacity: k(frame, [open, open + 6], [0, 1]) }}>
              <div style={{ padding: '26px 30px', font: `400 30px ${FONT.mono}`, color: C.text }}>
                <span style={{ display: 'inline-block', width: 2, height: 34, background: C.text, opacity: Math.floor(frame / 15) % 2 ? 1 : 0 }} />
              </div>
            </Win>
          )}
          <TrailLayer strokes={[deskN]} />
          <Hint at={deskN.at + deskN.dur + 2} x={452} y={220} text={L.openNotepad} scale={1.5} hold={50} />
          <Cursor keys={[{ f: desk, x: 900, y: 860 }, { f: open + 40, x: 700, y: 820 }]} strokes={[deskN]} appear={desk} />
          <MouseBadge pressed={[{ from: deskN.at, to: deskN.at + deskN.dur, button: 'right' }]} x={1700} y={880} />
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  )
}

// ───────────────────────── 每个程序各不相同
const PsWindow: React.FC<{ x: number; y: number; w: number; h: number; undoAt: number }> = ({ x, y, w, h, undoAt }) => {
  const frame = useCurrentFrame()
  const gone = k(frame, [undoAt, undoAt + 8], [1, 0])
  return (
    <Win x={x} y={y} w={w} h={h} title="Photoshop" dark>
      <div style={{ position: 'absolute', inset: '40px 0 0 0', display: 'flex' }}>
        <div style={{ width: 56, background: '#1f232b', display: 'flex', flexDirection: 'column', gap: 12, padding: '16px 12px' }}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} style={{ height: 30, borderRadius: 6, background: i === 2 ? '#3b4250' : '#2a2f38' }} />
          ))}
        </div>
        <div style={{ flex: 1, display: 'grid', placeItems: 'center', background: '#2b2f37' }}>
          <svg width={w - 160} height={h - 120} style={{ background: '#f4f1ea', borderRadius: 4 }}>
            <circle cx={(w - 160) * 0.3} cy={(h - 120) * 0.42} r={70} fill="#f5c26b" />
            <path d={`M0 ${(h - 120) * 0.75} Q ${(w - 160) * 0.35} ${(h - 120) * 0.5} ${(w - 160) * 0.7} ${(h - 120) * 0.7} T ${w - 160} ${(h - 120) * 0.62} V ${h - 120} H0Z`} fill="#7fb59b" />
            <path d={`M ${(w - 160) * 0.5} ${(h - 120) * 0.3} q 60 -60 120 0 t 120 0`} stroke="#e4572e" strokeWidth={14} fill="none" strokeLinecap="round" opacity={gone} />
          </svg>
        </div>
      </div>
    </Win>
  )
}

export const Apps: React.FC<SceneProps> = ({ t, L }) => {
  const frame = useCurrentFrame()
  const lg = L.ui
  const b = (...r: string[]) => box(lg, ...r)
  const a0 = t.at(0),
    a1 = t.at(1),
    a2 = t.at(2),
    a3 = t.at(3)
  // 第一段：程序列表 → Chrome 配置 → Photoshop 配置
  const clickChrome = a0 + 60,
    clickPs = a0 + 104
  // 第三段：游戏配置 → 游戏画面
  const gameShot = a2 - 4,
    gameDemo = a2 + 96
  const shots = [
    { from: 0, name: 'main' },
    { from: clickChrome + 4, name: 'prof-chrome' },
    { from: clickPs + 4, name: 'prof-ps' },
    { from: gameShot, name: 'prof-game' },
    { from: a3 - 6, name: 'map' },
  ]
  const mapB = b('map.map')
  const sub = (fx: number, fy: number, fw: number, fh: number) => ({ x: mapB.x + mapB.w * fx, y: mapB.y + mapB.h * fy, w: mapB.w * fw, h: mapB.h * fh })
  const cams = holdCams([
    [0, undefined],
    [a0 + 20, b('main.profiles'), 0.5],
    [clickPs + 14, b('prof-ps.item', 'prof-ps.row-2'), 0.85],
    [gameShot + 10, b('prof-game.banner', 'prof-game.item'), 0.85],
    [a3 + 4, undefined],
    [a3 + 50, sub(0.15, 0.4, 0.7, 0.55), 0.7],
    [a3 + 120, sub(0, 0.2, 0.55, 0.45), 0.7],
    [a3 + 180, undefined],
  ], 22)
  const split = k(frame, [a1 - 8, a1 + 6], [0, 1], easeInOut) * k(frame, [gameShot - 8, gameShot + 4], [1, 0], easeInOut)
  const game = k(frame, [gameDemo, gameDemo + 10], [0, 1], easeInOut) * k(frame, [a3 - 10, a3], [1, 0], easeInOut)
  // 分屏：浏览器 ← 后退；Photoshop ← 撤销
  const backAt = a1 + 22,
    undoAt = a1 + 86
  const sBack: GestureStroke = { at: backAt, dur: 16, pts: [[760, 480], [470, 488]] }
  const sUndo: GestureStroke = { at: undoAt, dur: 16, pts: [[1720, 480], [1430, 488]] }
  const scope = k(frame, [gameDemo + 30, gameDemo + 40], [0, 1], easeOut) * k(frame, [gameDemo + 90, gameDemo + 98], [1, 0])
  return (
    <AbsoluteFill>
      <Wallpaper hue={30} />
      <AbsoluteFill style={{ opacity: 1 - Math.max(split, game) }}>
        <AppShot lang={lg} shots={shots} cams={cams} rings={[
          { from: a0 + 22, to: clickChrome, box: b('main.profiles'), pad: 2 },
          { from: clickPs + 16, to: a1 - 6, box: b('prof-ps.row-0'), pad: 2 },
          { from: gameShot + 14, to: gameDemo, box: b('prof-game.banner'), pad: 2 },
        ]}>
          <AppCursor
            cams={cams}
            hideAfter={a1}
            keys={[{ f: 0, x: 600, y: 500 }, at(clickChrome - 16, b('prof-chrome.item')), at(clickChrome, b('prof-chrome.item')), at(clickPs - 10, b('prof-ps.item')), at(clickPs, b('prof-ps.item')), at(a1, b('prof-ps.item'), 300, 40)]}
            clicks={[{ f: clickChrome }, { f: clickPs }]}
          />
        </AppShot>
      </AbsoluteFill>
      {split > 0 && (
        <AbsoluteFill style={{ opacity: split }}>
          <Wallpaper hue={30} />
          <Browser x={70} y={200} w={860} h={600} tabs={[{ id: 'a', title: L.tabs[0], color: C.accent }, { id: 'b', title: L.tabs[3], color: '#e4572e' }]} active="a" url={frame < backAt + 16 ? L.urls[3] : L.urls[0]} page={<PageSkeleton title={frame < backAt + 16 ? L.pages[3] : L.pages[0]} color={frame < backAt + 16 ? '#e4572e' : C.accent} seed={frame < backAt + 16 ? 3 : 1} />} />
          <PsWindow x={990} y={200} w={860} h={600} undoAt={undoAt + 16} />
          <Pill text={L.browserApp} at={a1 + 4} style={{ position: 'absolute', left: 70, top: 130 }} />
          <Pill text={L.psApp} at={a1 + 10} style={{ position: 'absolute', left: 990, top: 130 }} />
          <TrailLayer strokes={[sBack, sUndo]} />
          <Hint at={backAt + 18} x={500} y={560} text={L.back} scale={1.4} hold={60} />
          <Hint at={undoAt + 18} x={1460} y={560} text={L.undo} scale={1.4} hold={60} />
          <Cursor keys={[{ f: a1, x: 900, y: 700 }, { f: undoAt + 40, x: 1500, y: 620 }]} strokes={[sBack, sUndo]} />
          <MouseBadge pressed={[{ from: backAt, to: backAt + 16, button: 'right' }, { from: undoAt, to: undoAt + 16, button: 'right' }]} x={1780} y={880} />
        </AbsoluteFill>
      )}
      {game > 0 && (
        <AbsoluteFill style={{ opacity: game, background: 'linear-gradient(180deg, #2a3a5c 0%, #6d7fa8 45%, #3a4a3a 46%, #22301f 100%)' }}>
          {/* 远山与靶子：示意游戏画面 */}
          <svg width={1920} height={1080} style={{ position: 'absolute', inset: 0 }}>
            <path d="M0 500 L260 360 L480 470 L760 330 L1040 480 L1320 360 L1620 470 L1920 380 V500 Z" fill="#53628a" />
            <g transform={`translate(1180 560) scale(${1 + scope * 0.9})`}>
              <rect x={-10} y={-6} width={20} height={120} fill="#5b4632" />
              <circle r={70} fill="#f2efe8" />
              <circle r={48} fill="#e4572e" />
              <circle r={26} fill="#f2efe8" />
              <circle r={10} fill="#e4572e" />
            </g>
          </svg>
          <AbsoluteFill style={{ background: `radial-gradient(circle at 960px 540px, transparent ${380 - scope * 40}px, rgba(0,0,0,${0.85 * scope}) ${390 - scope * 40}px)` }} />
          <svg width={1920} height={1080} style={{ position: 'absolute', inset: 0 }}>
            <g stroke="#fff" strokeWidth={3} opacity={0.9}>
              <line x1={960} y1={500 - scope * 200} x2={960} y2={525} />
              <line x1={960} y1={555} x2={960} y2={580 + scope * 200} />
              <line x1={920 - scope * 200} y1={540} x2={945} y2={540} />
              <line x1={975} y1={540} x2={1000 + scope * 200} y2={540} />
            </g>
          </svg>
          <Pill text={`${L.gameApp} · ${L.passthrough}`} at={gameDemo + 6} dark size={30} style={{ position: 'absolute', left: 80, top: 80 }} />
          <MouseBadge pressed={[{ from: gameDemo + 28, to: gameDemo + 92, button: 'right' }]} x={1560} y={860} label={L.passthroughNote} dark scale={1.2} />
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  )
}

// ───────────────────────── 上手教程
export const Onboarding: React.FC<SceneProps> = ({ t, L }) => {
  const lg = L.ui
  const b = (...r: string[]) => box(lg, ...r)
  const a1 = t.at(1)
  const clickStart = a1 - 20
  const t2 = a1 + 50,
    t3 = a1 + 92,
    hub = t.dur - 70
  const shots = [
    { from: 0, name: 'welcome' },
    { from: clickStart + 4, name: 'tour-1' },
    { from: t2, name: 'tour-2' },
    { from: t3, name: 'tour-3' },
    { from: hub, name: 'tour-hub' },
  ]
  const cams = holdCams([
    [0, undefined],
    [30, b('welcome.card'), 0.8],
    [clickStart + 14, b('tour-1.note', 'tour-1.ring'), 0.62],
    [t2 + 10, b('tour-2.note', 'tour-2.ring'), 0.66],
    [t3 + 10, b('tour-3.note', 'tour-3.ring'), 0.75],
    [hub + 12, b('tour-hub.note'), 0.8],
  ], 16)
  return (
    <AbsoluteFill>
      <Wallpaper hue={-10} />
      <AppShot lang={lg} shots={shots} cams={cams}>
        <AppCursor
          cams={cams}
          keys={[{ f: 0, x: 1100, y: 760 }, at(clickStart - 16, b('welcome.start')), at(clickStart, b('welcome.start')), at(t2 - 6, b('tour-1.next')), at(t3 - 6, b('tour-2.next')), at(hub - 6, b('tour-3.next')), at(hub + 30, b('tour-hub.chapter-basic'))]}
          clicks={[{ f: clickStart }, { f: t2 - 4 }, { f: t3 - 4 }, { f: hub - 4 }]}
        />
      </AppShot>
    </AbsoluteFill>
  )
}

