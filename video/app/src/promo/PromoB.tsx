// 小红书版：3:4 竖版，晓晓配音，场景复用 A，上方每段一个大标题（*包起来的部分用强调色）
import React from 'react'
import { Promo } from './Promo'
import { FPS, SCENES_A } from './PromoA'
import { buildTimeline, type GenVideo, type Pace } from '../kit/timeline'
import { COPY } from './copy'
import PACE from './pace-a.json'
import gen from '../generated/promo-b.zh-CN.json'

const HEADS: Record<string, string> = {
  hook: '按住右键\n*画一笔*就够了',
  reveal: '免费 · 开源\n*Windows · Mac* 都能用',
  basics: '最常用的操作\n都变成*一笔*',
  create: '半分钟\n做一个*自己的手势*',
  actions: '一个手势\n能做的*不止快捷键*',
  triggers: '不画线\n也能*一键触发*',
  apps: '每个软件\n*各有一套*手势',
  ai: '选中文字\n直接交给 *AI*',
  capture: '截图 · 贴图\n还能*录屏*',
  looks: '三十多套皮肤\n*三十多种*笔刷',
  onboarding: '第一次打开\n有*上手教程*',
  outro: 'NextGestures\n*按住右键，画一笔*',
}

export const timelineB = () => buildTimeline(gen as GenVideo, FPS, PACE.base, PACE.scenes as Record<string, Pace>)

export const PromoB: React.FC = () => (
  <Promo
    tl={timelineB()}
    L={COPY['zh-CN']}
    scenes={SCENES_A}
    music="audio/promo-b.m4a"
    portrait={{ heads: HEADS, footer: '免费开源 · Windows / macOS · github.com/DoerrDev/NextGestures' }}
  />
)
