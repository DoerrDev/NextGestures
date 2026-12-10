import React from 'react'
import { Composition, Folder } from 'remotion'
import { FPS, PromoA, timelineA } from './promo/PromoA'
import { PromoB, timelineB } from './promo/PromoB'
import { PromoD, timelineD } from './promo/PromoD'
import { PromoE, timelineE } from './promo/PromoE'
import { Tutorial, TUT_FPS, tutorialLayout, type TutSpec } from './tutorial/Tutorial'
import { TUTORIALS } from './generated/tutorials'
import sample from '../content/tutorials-dev/sample.json'
import type { Lang } from './promo/copy'
import { COVERS, Cover, COVER_FRAME } from './promo/Cover'

const LANGS: Lang[] = ['zh-CN', 'zh-TW', 'en']

const TutComp: React.FC<{ spec: TutSpec; lang: Lang }> = ({ spec, lang }) => (
  <Composition id={`Tut-${spec.id}-${lang}`} component={Tutorial} fps={TUT_FPS} width={1920} height={1080} durationInFrames={tutorialLayout(spec, lang).total} defaultProps={{ spec, lang }} />
)

export const RemotionRoot: React.FC = () => (
  <>
    <Folder name="Promo">
      <Composition id="PromoA-zh" component={PromoA} fps={FPS} width={1920} height={1080} durationInFrames={timelineA('zh-CN').total} defaultProps={{ lang: 'zh-CN' as const }} />
      <Composition id="PromoC-en" component={PromoA} fps={FPS} width={1920} height={1080} durationInFrames={timelineA('en').total} defaultProps={{ lang: 'en' as const }} />
      <Composition id="PromoB-xhs" component={PromoB} fps={FPS} width={1080} height={1440} durationInFrames={timelineB().total} />
      <Composition id="PromoD-zhihu" component={PromoD} fps={FPS} width={1920} height={1080} durationInFrames={timelineD().total} />
      <Composition id="PromoE-looks" component={PromoE} fps={FPS} width={1920} height={1080} durationInFrames={timelineE().total} defaultProps={{ portrait: false }} />
      <Composition id="PromoE-xhs" component={PromoE} fps={FPS} width={1080} height={1440} durationInFrames={timelineE().total} defaultProps={{ portrait: true }} />
    </Folder>
    <Folder name="Covers">
      {COVERS.map((c) => (
        <Composition key={c.id} id={c.id} component={Cover as unknown as React.FC<Record<string, unknown>>} fps={30} width={c.portrait ? 1080 : 1920} height={c.portrait ? 1440 : 1080} durationInFrames={COVER_FRAME + 1} defaultProps={c.props as unknown as Record<string, unknown>} />
      ))}
    </Folder>
    <Folder name="Tutorials">
      {TUTORIALS.flatMap((spec) => LANGS.map((lang) => <TutComp key={spec.id + lang} spec={spec} lang={lang} />))}
    </Folder>
    <Folder name="Dev">
      {LANGS.map((lang) => (
        <TutComp key={lang} spec={sample as TutSpec} lang={lang} />
      ))}
    </Folder>
  </>
)
