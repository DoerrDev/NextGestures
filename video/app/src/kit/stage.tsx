// 场景画布尺寸。场景都按 1920×1080 设计；竖版（3:4）里把整个场景缩放后放进中间，
// 这时画布尺寸要用场景自己的，而不是成片的。
import React, { createContext, useContext } from 'react'
import { useVideoConfig } from 'remotion'

const StageCtx = createContext<{ width: number; height: number } | null>(null)

export function useStage() {
  const v = useVideoConfig()
  return useContext(StageCtx) ?? { width: v.width, height: v.height }
}

/** 把 1920×1080 的场景缩放后放在 (x, y)，圆角裁切；crop = 左右各裁掉多少场景像素 */
export const Stage16x9: React.FC<{ x: number; y: number; w: number; radius?: number; crop?: number; children: React.ReactNode }> = ({ x, y, w, radius = 0, crop = 0, children }) => {
  const s = w / (1920 - crop * 2)
  return (
    <div style={{ position: 'absolute', left: x, top: y, width: w, height: 1080 * s, borderRadius: radius, overflow: 'hidden', boxShadow: '0 30px 70px -30px rgba(20,30,60,0.45)' }}>
      <div style={{ position: 'absolute', left: -crop * s, top: 0, width: 1920, height: 1080, transformOrigin: '0 0', transform: `scale(${s})` }}>
        <StageCtx.Provider value={{ width: 1920, height: 1080 }}>{children}</StageCtx.Provider>
      </div>
    </div>
  )
}
