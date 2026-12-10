// 知乎深度版：设计与实现，云扬配音，约 6.5 分钟。技术场景见 scenes/Tech.tsx，事实依据 video/docs/tech-facts.md
import React from 'react'
import { Promo } from './Promo'
import { FPS, SCENES_A } from './PromoA'
import { BrushTech, ClickOrGesture, Clipboard, Details, Pipeline, Recognizer } from './scenes/Tech'
import { buildTimeline, type GenVideo, type Pace } from '../kit/timeline'
import { COPY } from './copy'
import PACE from './pace-d.json'
import gen from '../generated/promo-d.zh-CN.json'

const SCENES_D = { ...SCENES_A, pipeline: Pipeline, click: ClickOrGesture, recog: Recognizer, brushes: BrushTech, clipboard: Clipboard, details: Details }

const CHAPTERS: Record<string, [string, string]> = {
  pipeline: ['01', '整体结构'],
  click: ['02', '右键的两种身份'],
  recog: ['03', '认出这一笔'],
  apps: ['04', '每个程序各不相同'],
  brushes: ['05', '轨迹与皮肤'],
  clipboard: ['06', '拿到选中的文字'],
  capture: ['07', '截图与录屏'],
  details: ['08', '看不见的细节'],
}

export const timelineD = () => buildTimeline(gen as GenVideo, FPS, PACE.base, PACE.scenes as Record<string, Pace>)

export const PromoD: React.FC = () => <Promo tl={timelineD()} L={COPY['zh-CN']} scenes={SCENES_D} chapterMap={CHAPTERS} music="audio/promo-d.m4a" />
