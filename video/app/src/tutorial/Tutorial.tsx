// 功能教学视频：按 content/tutorials/<id>.json 的步骤生成。
// 界面步骤用真实截图（镜头对准目标、高亮、光标点击进入下一步），演示步骤截取宣传片场景。
// 无配音，字幕就是步骤说明；嵌入文档站，静音循环播放。
import React from 'react'
import { AbsoluteFill, Sequence, useCurrentFrame } from 'remotion'
import { AppShot, box, center, holdCams, type Box, type Ring, type Shot } from '../kit/AppShot'
import { Wallpaper } from '../kit/Desktop'
import { AppCursor } from '../promo/scenes/AppScenes'
import { LogoMark } from '../promo/scenes/Brand'
import { COPY, type Lang } from '../promo/copy'
import { DemoClip, demoLength } from './demos'
import { easeOut, k } from '../kit/anim'
import { C, FONT } from '../kit/theme'
import type { CursorKey } from '../kit/Cursor'

export interface TutStep {
  shot?: string
  focus?: string[]
  ring?: string
  click?: string
  demo?: string
  text: Record<Lang, string>
}
export interface TutSpec {
  id: string
  doc: string
  title: Record<Lang, string>
  steps: TutStep[]
}

export const TUT_FPS = 30
const FADE = 8

/** 步骤时长：按字幕长度估算阅读时间；演示步骤用片段长度 */
function stepFrames(s: TutStep, lang: Lang): number {
  if (s.demo) return Math.min(demoLength(s.demo), 9 * TUT_FPS)
  const text = s.text[lang] ?? ''
  const secs = lang === 'en' ? 1.5 + text.split(/\s+/).length * 0.3 : 1.5 + [...text].length * 0.14
  return Math.round(Math.max(3.2, Math.min(6, secs)) * TUT_FPS) + (s.click ? 10 : 0)
}

export function tutorialLayout(spec: TutSpec, lang: Lang) {
  let f = 0
  const steps = spec.steps.map((s, i) => {
    const dur = stepFrames(s, lang)
    const r = { ...s, i, from: f, dur }
    f += dur
    return r
  })
  return { steps, total: f + 20 }
}

type Placed = ReturnType<typeof tutorialLayout>['steps'][number]

/**
 * 镜头取景：焦点框太高或太宽时（比如整列编辑面板），以框选目标为中心截一块，避免镜头拉不近、半屏空白；
 * 再把框往下延长一截，让内容落在画面上部，不被底部字幕卡挡住。
 */
const MAX_H = 440,
  MAX_W = 900
function frameFocus(f: Box, hot?: Box): Box {
  let { x, y, w, h } = f
  if (hot) {
    if (h > MAX_H && hot.h < MAX_H) {
      const cy = hot.y + hot.h / 2
      y = Math.max(f.y, Math.min(f.y + f.h - MAX_H, cy - MAX_H / 2))
      h = MAX_H
    }
    if (w > MAX_W && hot.w < MAX_W) {
      const cx = hot.x + hot.w / 2
      x = Math.max(f.x, Math.min(f.x + f.w - MAX_W, cx - MAX_W / 2))
      w = MAX_W
    }
  }
  return { x, y, w, h: h * 1.28 }
}

/** 连续的界面步骤合成一段，镜头和光标连贯 */
const UiRun: React.FC<{ steps: Placed[]; lang: Lang }> = ({ steps, lang }) => {
  const base = steps[0].from
  const b = (shot: string, names: string[]): Box => box(lang, ...names.map((n) => `${shot}.${n}`))
  const shots: Shot[] = []
  const camList: [number, Box | undefined, number?][] = []
  const rings: Ring[] = []
  const keys: CursorKey[] = [{ f: 0, x: 980, y: 560 }]
  const clicks: { f: number }[] = []
  steps.forEach((s, j) => {
    const from = s.from - base
    const end = from + s.dur
    const shot = s.shot!
    if (!shots.length || shots[shots.length - 1].name !== shot) shots.push({ from: j === 0 ? 0 : from - 4, name: shot })
    const hot = s.ring ?? s.click
    const focus = s.focus?.length ? frameFocus(b(shot, s.focus), hot ? b(shot, [hot]) : undefined) : undefined
    camList.push([j === 0 ? 0 : from + 14, focus, focus ? 0.72 : undefined])
    if (s.ring) rings.push({ from: from + 12, to: end - 8, box: b(shot, [s.ring]), pad: 4 })
    if (s.click) {
      const t = b(shot, [s.click])
      const [x, y] = center(t)
      keys.push({ f: end - 26, x, y }, { f: end - 12, x, y })
      clicks.push({ f: end - 12 })
    } else if (s.ring) {
      const t = b(shot, [s.ring])
      keys.push({ f: from + 30, x: t.x + t.w + 26, y: t.y + t.h + 18 })
    }
  })
  const cams = holdCams(camList, 16)
  return (
    <AbsoluteFill>
      <Wallpaper hue={10} />
      <AppShot lang={lang} shots={shots} cams={cams} rings={rings} clampX>
        <AppCursor cams={cams} keys={keys} clicks={clicks} />
      </AppShot>
    </AbsoluteFill>
  )
}

const FadeIn: React.FC<{ children: React.ReactNode; first?: boolean }> = ({ children, first }) => {
  const frame = useCurrentFrame()
  return <AbsoluteFill style={{ opacity: first ? 1 : k(frame, [0, FADE], [0, 1]) }}>{children}</AbsoluteFill>
}

const Caption: React.FC<{ no: number; text: string }> = ({ no, text }) => {
  const frame = useCurrentFrame()
  const p = k(frame, [0, 10], [0, 1], easeOut)
  return (
    <AbsoluteFill style={{ justifyContent: 'flex-end', alignItems: 'center', paddingBottom: 56, pointerEvents: 'none' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 22, maxWidth: 1600, padding: '20px 34px 20px 22px', borderRadius: 24, background: 'rgba(255,255,255,0.96)', boxShadow: '0 18px 50px -14px rgba(15,25,50,0.45), 0 0 0 1px rgba(15,25,50,0.06)', opacity: p, translate: `0px ${(1 - p) * 16}px` }}>
        <div style={{ flex: 'none', minWidth: 64, height: 64, padding: '0 14px', borderRadius: 32, background: C.accent, color: '#fff', display: 'grid', placeItems: 'center', font: `700 30px ${FONT.sans}` }}>
          {no}
        </div>
        <div style={{ font: `600 46px/1.3 ${FONT.sans}`, color: C.ink }}>{text}</div>
      </div>
    </AbsoluteFill>
  )
}

const TitleChip: React.FC<{ title: string }> = ({ title }) => (
  <div style={{ position: 'absolute', left: 36, top: 30, display: 'flex', alignItems: 'center', gap: 14, padding: '10px 22px 10px 12px', borderRadius: 999, background: 'rgba(255,255,255,0.92)', boxShadow: '0 8px 24px -10px rgba(15,25,50,0.35)' }}>
    <LogoMark size={40} progress={1} />
    <span style={{ font: `600 28px ${FONT.sans}`, color: C.ink }}>{title}</span>
  </div>
)

export const Tutorial: React.FC<{ spec: TutSpec; lang: Lang }> = ({ spec, lang }) => {
  const { steps } = tutorialLayout(spec, lang)
  const L = COPY[lang]
  // 连续的界面步骤合并
  const segs: Placed[][] = []
  steps.forEach((s) => {
    const last = segs[segs.length - 1]
    if (!s.demo && last && !last[0].demo) last.push(s)
    else segs.push([s])
  })
  return (
    <AbsoluteFill style={{ background: '#e9edf5' }}>
      {segs.map((seg, i) => {
        const from = seg[0].from
        const dur = seg.reduce((a, s) => a + s.dur, 0)
        return (
          <Sequence key={i} from={from} durationInFrames={dur + (i === segs.length - 1 ? 20 : FADE)} name={seg[0].demo ?? `ui ${seg[0].shot}`}>
            <FadeIn first={i === 0}>{seg[0].demo ? <DemoClip name={seg[0].demo} L={L} /> : <UiRun steps={seg} lang={lang} />}</FadeIn>
          </Sequence>
        )
      })}
      <TitleChip title={spec.title[lang]} />
      {steps.map((s) => (
        <Sequence key={'cap' + s.i} from={s.from} durationInFrames={s.dur} name={`step ${s.i + 1}`}>
          <Caption no={s.i + 1} text={s.text[lang]} />
        </Sequence>
      ))}
    </AbsoluteFill>
  )
}
