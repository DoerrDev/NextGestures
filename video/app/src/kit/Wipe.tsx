import React from 'react'
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion'
import { easeInOut, k } from './anim'
import { C } from './theme'

/**
 * 品牌转场：一道很宽的斜向色带（蓝→粉）从左扫到右，中点正好盖满画面、遮住切点。
 * 放在切点前后各 dur/2 帧的 Sequence 里，不改变总时长。
 */
export const StrokeWipe: React.FC<{ from?: string; to?: string }> = ({ from = C.accent, to = C.ai }) => {
  const frame = useCurrentFrame()
  const { durationInFrames, width, height } = useVideoConfig()
  const band = width * 1.25 + height * 0.5
  const left = k(frame, [0, durationInFrames], [-band - width * 0.15, width * 1.15], easeInOut)
  return (
    <AbsoluteFill style={{ pointerEvents: 'none', overflow: 'hidden' }}>
      <div
        style={{
          position: 'absolute',
          top: -height,
          height: height * 3,
          left,
          width: band,
          background: `linear-gradient(90deg, ${from}, ${to})`,
          rotate: '-12deg',
          borderRadius: height,
          boxShadow: `0 0 60px 20px ${to}55`,
        }}
      />
    </AbsoluteFill>
  )
}
