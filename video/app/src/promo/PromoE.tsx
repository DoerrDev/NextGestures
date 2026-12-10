// 皮肤与笔刷专题：晓晓配音，约 3 分钟；16:9（B 站 / X）和 3:4（小红书）两版。场景见 scenes/LooksMore.tsx
import React from 'react'
import { Promo } from './Promo'
import { BrushWall, Daily, DarkMode, Diy, SkinsE, Tune } from './scenes/LooksMore'
import { Outro } from './scenes/Brand'
import { FPS } from './PromoA'
import { buildTimeline, type GenVideo, type Pace } from '../kit/timeline'
import { COPY } from './copy'
import PACE from './pace-e.json'
import gen from '../generated/promo-e.zh-CN.json'

const SCENES_E = { wall: BrushWall, daily: Daily, tune: Tune, looks: SkinsE, diy: Diy, dark: DarkMode, outro: Outro }

const CHAPTERS: Record<string, [string, string]> = {
  wall: ['01', '三十七种笔刷'],
  daily: ['02', '每天的那几笔'],
  tune: ['03', '调出自己的轨迹'],
  looks: ['04', '三十多套皮肤'],
  diy: ['05', '自己做一套'],
  dark: ['06', '浅色与深色'],
}

const HEADS: Record<string, string> = {
  wall: '右键画的那一笔\n也可以*很好看*',
  daily: '每天画的那几下\n*换支笔刷*',
  tune: '颜色 · 粗细 · 辉光\n*随你调*',
  looks: '三十多套\n*界面皮肤*',
  diy: '自己做皮肤\n*AI 帮你写*',
  dark: '浅色深色\n*随时切换*',
  outro: 'NextGestures\n*按住右键，画一笔*',
}

export const timelineE = () => buildTimeline(gen as GenVideo, FPS, PACE.base, PACE.scenes as Record<string, Pace>)

export const PromoE: React.FC<{ portrait?: boolean }> = ({ portrait }) => (
  <Promo
    tl={timelineE()}
    L={COPY['zh-CN']}
    scenes={SCENES_E}
    chapterMap={CHAPTERS}
    music="audio/promo-e.m4a"
    portrait={portrait ? { heads: HEADS, footer: '免费开源 · Windows 10 / 11 · github.com/DoerrDev/NextGestures' } : undefined}
  />
)
