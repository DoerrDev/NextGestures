// 教学视频里的「演示片段」：直接截取宣传片场景的一段，画面与宣传片一致。
// 场景时间按中文宣传片 A 的时间轴（只影响动画节奏，不影响画面文字语言）。
import React from 'react'
import { Sequence } from 'remotion'
import type { SceneComp } from '../promo/Promo'
import { timelineA } from '../promo/PromoA'
import { Basics } from '../promo/scenes/Desk'
import { Triggers } from '../promo/scenes/Features'
import { Ai } from '../promo/scenes/Ai'
import { CaptureScene } from '../promo/scenes/Capture'
import { Looks } from '../promo/scenes/Looks'
import { Apps, Create } from '../promo/scenes/AppScenes'
import type { Copy } from '../promo/copy'
import type { SceneT } from '../kit/timeline'

interface Demo {
  scene: string
  Comp: SceneComp
  /** 场景内的起止帧 */
  range: (t: SceneT) => [number, number]
}

const skinsAt = (t: SceneT) => t.lines[1]?.subs[1]?.from ?? t.at(1) + 45

export const DEMOS: Record<string, Demo> = {
  'draw-back': { scene: 'basics', Comp: Basics, range: (t) => [t.at(0) - 6, t.at(1) - 4] },
  'draw-close-tab': { scene: 'basics', Comp: Basics, range: (t) => [t.at(1) - 4, t.at(2) - 4] },
  'miss-hint': { scene: 'basics', Comp: Basics, range: (t) => [t.at(3) - 6, t.dur - 8] },
  'edge-dwell': { scene: 'triggers', Comp: Triggers, range: (t) => [t.at(1) - 6, t.at(2) - 4] },
  'edge-wheel-tabs': { scene: 'triggers', Comp: Triggers, range: (t) => [t.at(2) - 6, t.at(3) - 4] },
  'launch-notepad': { scene: 'create', Comp: Create, range: (t) => [t.at(3) + 2, t.dur - 8] },
  'ai-translate': { scene: 'ai', Comp: Ai, range: (t) => [t.at(1) - 6, t.at(2) - 6] },
  'ai-mail': { scene: 'ai', Comp: Ai, range: (t) => [t.at(2) - 6, t.at(3) - 6] },
  'capture-select': { scene: 'capture', Comp: CaptureScene, range: (t) => [t.at(0) + 20, t.at(1) + 60] },
  'capture-pin': { scene: 'capture', Comp: CaptureScene, range: (t) => [t.at(1) + 50, t.at(2) - 4] },
  'capture-record': { scene: 'capture', Comp: CaptureScene, range: (t) => [t.at(2) - 6, t.dur - 6] },
  'ps-undo': { scene: 'apps', Comp: Apps, range: (t) => [t.at(1) - 8, t.at(2) - 10] },
  'game-passthrough': { scene: 'apps', Comp: Apps, range: (t) => [t.at(2) - 4, t.at(3) - 12] },
  'brush-grid': { scene: 'looks', Comp: Looks, range: (t) => [0, skinsAt(t) - 10] },
  'skins-marquee': { scene: 'looks', Comp: Looks, range: (t) => [skinsAt(t) - 6, t.at(2) - 8] },
}

const TL = timelineA('zh-CN')

export function demoLength(name: string): number {
  const d = DEMOS[name]
  if (!d) throw new Error(`未知演示片段：${name}`)
  const [a, b] = d.range(TL.byId[d.scene])
  return b - a
}

/** 从 0 帧开始播放该片段 */
export const DemoClip: React.FC<{ name: string; L: Copy }> = ({ name, L }) => {
  const d = DEMOS[name]
  const t = TL.byId[d.scene]
  const [a] = d.range(t)
  return (
    <Sequence from={-a} durationInFrames={t.dur}>
      <d.Comp t={t} L={L} />
    </Sequence>
  )
}
