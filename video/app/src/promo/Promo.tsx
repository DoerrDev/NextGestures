// 宣传片编排：场景按配音时间轴依次排开，配音、字幕、转场、配乐在这一层统一处理。
import React from 'react'
import { Audio } from '@remotion/media'
import { AbsoluteFill, Sequence, staticFile, useCurrentFrame, useVideoConfig } from 'remotion'
import { Subtitles } from '../kit/Text'
import { StrokeWipe } from '../kit/Wipe'
import { MusicBed } from '../kit/Music'
import type { SceneT, Timeline } from '../kit/timeline'
import type { Copy } from './copy'
import { ChapterCard } from '../kit/Text'
import { Stage16x9 } from '../kit/stage'
import { LogoMark } from './scenes/Brand'
import { easeOut, k } from '../kit/anim'
import { C, FONT } from '../kit/theme'

export type SceneComp = React.FC<{ t: SceneT; L: Copy }>

export const Promo: React.FC<{
  tl: Timeline
  L: Copy
  scenes: Record<string, SceneComp>
  /** 每个场景开头是否加章节卡 */
  chapters?: boolean
  /** 章节卡内容（默认用 L.chapters） */
  chapterMap?: Record<string, [string, string]>
  music?: string
  subSize?: number
  subBottom?: number
  /** 竖版 3:4：场景缩放后放在中间，上面是每段的大标题，下面是大字幕 */
  portrait?: { heads: Record<string, string>; footer: string }
}> = ({ tl, L, scenes, chapters = true, chapterMap, music, subSize, subBottom, portrait }) => {
  const { fps } = useVideoConfig()
  const WIPE = 16
  return (
    <AbsoluteFill style={{ background: portrait ? 'linear-gradient(180deg, #f4f1ea 0%, #e9eefb 100%)' : '#000' }}>
      {portrait && <PortraitChrome footer={portrait.footer} />}
      {tl.scenes.map((s) => {
        const Comp = scenes[s.id] ?? Placeholder
        const ch = chapters && !portrait ? (chapterMap ?? L.chapters)[s.id] : undefined
        return (
          <Sequence key={s.id} name={s.id} from={s.from} durationInFrames={s.dur}>
            {portrait ? (
              <>
                <PortraitHead text={portrait.heads[s.id] ?? ''} />
                <Stage16x9 x={24} y={340} w={1032} radius={24} crop={150}>
                  <Comp t={s} L={L} />
                </Stage16x9>
              </>
            ) : (
              <Comp t={s} L={L} />
            )}
            {ch && <ChapterCard no={ch[0]} title={ch[1]} dur={Math.min(36, s.at(0) + 10)} />}
          </Sequence>
        )
      })}
      {tl.scenes.slice(1).map((s) => (
        <Sequence key={'wipe-' + s.id} name={'wipe ' + s.id} from={s.from - WIPE / 2} durationInFrames={WIPE}>
          <StrokeWipe />
        </Sequence>
      ))}
      {tl.scenes.flatMap((s) =>
        s.lines.map((l, i) => (
          <Sequence key={`${s.id}-${i}`} name={`vo ${s.id} ${i + 1}`} from={s.from + l.from} durationInFrames={l.dur + Math.round(0.3 * fps)} layout="none">
            <Audio src={staticFile(l.src)} />
          </Sequence>
        )),
      )}
      {music && <MusicBed src={music} tl={tl} loud={0.42} duck={0.13} />}
      <Subtitles subs={tl.subs} size={subSize ?? (portrait ? 54 : undefined)} bottom={subBottom ?? (portrait ? 190 : undefined)} maxWidth={portrait ? 980 : undefined} />
    </AbsoluteFill>
  )
}

const Placeholder: SceneComp = ({ t }) => (
  <AbsoluteFill style={{ background: '#1b1f27', color: '#fff', justifyContent: 'center', alignItems: 'center', fontSize: 80 }}>{t.id}</AbsoluteFill>
)

/** 竖版固定的外框：顶部品牌行、底部一行说明 */
const PortraitChrome: React.FC<{ footer: string }> = ({ footer }) => (
  <>
    <div style={{ position: 'absolute', left: 56, top: 52, display: 'flex', alignItems: 'center', gap: 16 }}>
      <LogoMark size={56} progress={1} />
      <span style={{ font: `700 34px ${FONT.display}`, color: C.ink }}>NextGestures</span>
    </div>
    <div style={{ position: 'absolute', bottom: 64, width: '100%', textAlign: 'center', font: `500 28px ${FONT.sans}`, color: '#6b7280' }}>{footer}</div>
  </>
)

/** 竖版每段的大标题：逐段换，轻微上浮入场 */
const PortraitHead: React.FC<{ text: string }> = ({ text }) => {
  const frame = useCurrentFrame()
  const p = k(frame, [0, 14], [0, 1], easeOut)
  return (
    <div style={{ position: 'absolute', left: 56, right: 56, top: 140, font: `800 66px/1.2 ${FONT.display}`, color: C.ink, opacity: p, translate: `0px ${(1 - p) * 24}px`, whiteSpace: 'pre-line' }}>
      {text.split('*').map((part, i) => (i % 2 ? <span key={i} style={{ color: C.accent }}>{part}</span> : <React.Fragment key={i}>{part}</React.Fragment>))}
    </div>
  )
}
