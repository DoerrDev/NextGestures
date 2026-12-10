import React from 'react'
import { Promo, type SceneComp } from './Promo'
import { Basics, Hook } from './scenes/Desk'
import { Outro, Reveal } from './scenes/Brand'
import { Actions, Triggers } from './scenes/Features'
import { Ai } from './scenes/Ai'
import { CaptureScene } from './scenes/Capture'
import { Looks } from './scenes/Looks'
import { Apps, Create, Onboarding } from './scenes/AppScenes'
import { buildTimeline, type GenVideo, type Pace } from '../kit/timeline'
import PACE from './pace-a.json'
import { COPY, type Lang } from './copy'
import zhCN from '../generated/promo-a.zh-CN.json'
import enC from '../generated/promo-c.en.json'

export const FPS = 30
// 同一套场景：中文版（B站/知乎）与英文版（X）各自一份配音
const GEN: Partial<Record<Lang, GenVideo>> = { 'zh-CN': zhCN as GenVideo, en: enC as GenVideo }

export const SCENES_A: Record<string, SceneComp> = { hook: Hook, reveal: Reveal, basics: Basics, create: Create, actions: Actions, triggers: Triggers, apps: Apps, ai: Ai, capture: CaptureScene, looks: Looks, onboarding: Onboarding, outro: Outro }

export const timelineA = (lang: Lang) => buildTimeline(GEN[lang]!, FPS, PACE.base, PACE.scenes as Record<string, Pace>)

const MUSIC: Partial<Record<Lang, string>> = { 'zh-CN': 'audio/promo-a.m4a', en: 'audio/promo-c.m4a' }

export const PromoA: React.FC<{ lang: Lang }> = ({ lang }) => <Promo tl={timelineA(lang)} L={COPY[lang]} scenes={SCENES_A} music={MUSIC[lang]} />
