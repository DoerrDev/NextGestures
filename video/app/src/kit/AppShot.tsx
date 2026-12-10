// 真实应用截图（capture/capture.mjs 产出，1440×900 CSS px @2x）放进窗口里，
// 用 manifest 里的目标框驱动镜头推拉、高亮圈；子元素使用应用坐标（1440×900）。
import React from 'react'
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from 'remotion'
import { easeInOut, easeOut, k } from './anim'
import { C } from './theme'
import zhCN from '../../public/ui/zh-CN/manifest.json'
import en from '../../public/ui/en/manifest.json'
import zhTW from '../../public/ui/zh-TW/manifest.json'

export interface Box {
  x: number
  y: number
  w: number
  h: number
}
type Manifest = Record<string, { targets: Record<string, Box> }>
const MANIFEST: Record<string, Manifest> = { 'zh-CN': zhCN as Manifest, en: en as Manifest, 'zh-TW': zhTW as Manifest }

export const APP_W = 1440
export const APP_H = 900

/** 取 manifest 里的目标框；'state.target' 或多个合并 */
export function box(lang: string, ...refs: string[]): Box {
  const bs = refs.map((r) => {
    const i = r.indexOf('.')
    const b = MANIFEST[lang]?.[r.slice(0, i)]?.targets[r.slice(i + 1)]
    if (!b) throw new Error(`manifest: ${lang} ${r} 不存在`)
    return b
  })
  const x = Math.min(...bs.map((b) => b.x)),
    y = Math.min(...bs.map((b) => b.y))
  const r = Math.max(...bs.map((b) => b.x + b.w)),
    btm = Math.max(...bs.map((b) => b.y + b.h))
  return { x, y, w: r - x, h: btm - y }
}
export const center = (b: Box): [number, number] => [b.x + b.w / 2, b.y + b.h / 2]

export interface Shot {
  from: number
  name: string
}
/** 镜头关键帧：对准 box（或整窗），fill = 目标占画面比例 */
export interface Cam {
  f: number
  box?: Box
  fill?: number
  maxZoom?: number
}
export interface Ring {
  from: number
  to: number
  box: Box
  pad?: number
}

const FRAME_W = 1600 // 整窗在 1920×1080 画面里的显示宽度

function camAt(frame: number, cams: Cam[], vw: number, vh: number, s: number) {
  const solve = (c: Cam) => {
    if (!c.box) return { fx: APP_W / 2, fy: APP_H / 2 + 14, z: 1 }
    const fill = c.fill ?? 0.62
    const z = Math.max(1, Math.min(c.maxZoom ?? 2.4, (vw * fill) / (c.box.w * s), (vh * fill) / (c.box.h * s)))
    return { fx: c.box.x + c.box.w / 2, fy: c.box.y + c.box.h / 2, z }
  }
  if (!cams.length) return solve({ f: 0 })
  if (frame <= cams[0].f) return solve(cams[0])
  for (let i = 0; i < cams.length - 1; i++) {
    const a = cams[i],
      b = cams[i + 1]
    if (frame <= b.f) {
      const A = solve(a),
        B = solve(b)
      const p = easeInOut(Math.min(1, (frame - a.f) / Math.max(1, b.f - a.f)))
      // 缩放在对数空间插值，推拉更自然
      return { fx: A.fx + (B.fx - A.fx) * p, fy: A.fy + (B.fy - A.fy) * p, z: Math.exp(Math.log(A.z) + (Math.log(B.z) - Math.log(A.z)) * p) }
    }
  }
  return solve(cams[cams.length - 1])
}

/** 段落式镜头：每个关键帧在 f 前 move 帧开始移动，到 f 停稳 */
export function holdCams(list: [number, Box | undefined, number?][], move = 18): Cam[] {
  const out: Cam[] = []
  list.forEach(([f, b, fill], i) => {
    if (i > 0) out.push({ ...out[out.length - 1], f: f - move })
    out.push({ f, box: b, fill })
  })
  return out
}

export const AppShot: React.FC<{
  lang: string
  shots: Shot[]
  cams?: Cam[]
  rings?: Ring[]
  dark?: boolean
  fade?: number
  children?: React.ReactNode
  /** 画在镜头外（屏幕坐标）的内容 */
  over?: React.ReactNode
  vw?: number
  vh?: number
  /** 横向不露出窗口外的墙纸（窗口比画面宽时） */
  clampX?: boolean
}> = ({ lang, shots, cams = [], rings = [], dark, fade = 8, children, over, vw = 1920, vh = 1080, clampX }) => {
  const frame = useCurrentFrame()
  const s = FRAME_W / APP_W
  const cam = camAt(frame, cams, vw, vh, s)
  const { fy, z } = cam
  const sc = s * z
  const hw = vw / 2 / sc
  const fx = clampX && APP_W > hw * 2 ? Math.max(hw, Math.min(APP_W - hw, cam.fx)) : cam.fx
  // 应用点 (fx,fy) 放到画面中心
  const tx = vw / 2 - fx * sc,
    ty = vh / 2 - fy * sc
  // 只渲染当前和正在淡入的两张
  let cur = 0
  shots.forEach((sh, i) => {
    if (frame >= sh.from) cur = i
  })
  const visible = shots.map((sh, i) => ({ sh, i })).filter(({ i }) => i === cur || (i === cur - 1 && frame < shots[cur].from + fade))
  return (
    <AbsoluteFill style={{ overflow: 'hidden' }}>
      <div style={{ position: 'absolute', left: 0, top: 0, width: APP_W, height: APP_H, transformOrigin: '0 0', transform: `translate(${tx}px, ${ty}px) scale(${sc})` }}>
        <div style={{ position: 'absolute', inset: -1, borderRadius: 10, boxShadow: `0 ${30 / sc}px ${80 / sc}px -${10 / sc}px rgba(0,0,0,${dark ? 0.7 : 0.35}), 0 0 0 ${1 / sc}px rgba(0,0,0,0.12)` }} />
        <div style={{ position: 'absolute', inset: 0, borderRadius: 10, overflow: 'hidden', background: dark ? '#111' : '#fff' }}>
          {visible.map(({ sh, i }) => (
            <Img key={sh.name + i} src={staticFile(`ui/${lang}/${sh.name}.png`)} style={{ position: 'absolute', inset: 0, width: APP_W, height: APP_H, opacity: i === cur ? k(frame, [sh.from, sh.from + fade], [0, 1]) : 1 }} />
          ))}
        </div>
        {rings.map((r, i) => {
          if (frame < r.from - 2 || frame > r.to + 10) return null
          const pad = r.pad ?? 6
          const inn = k(frame, [r.from, r.from + 10], [0, 1], easeOut),
            out = k(frame, [r.to, r.to + 10], [1, 0])
          const pulse = ((frame - r.from) % 40) / 40
          const b = { x: r.box.x - pad, y: r.box.y - pad, w: r.box.w + pad * 2, h: r.box.h + pad * 2 }
          return (
            <React.Fragment key={i}>
              <div style={{ position: 'absolute', left: b.x, top: b.y, width: b.w, height: b.h, borderRadius: 10, border: `${3 / z}px solid ${C.accent}`, opacity: inn * out, scale: String(1.08 - 0.08 * inn), boxShadow: `0 0 0 ${6 / z}px ${C.accent}33` }} />
              <div style={{ position: 'absolute', left: b.x, top: b.y, width: b.w, height: b.h, borderRadius: 10, border: `${2 / z}px solid ${C.accent}`, opacity: inn * out * (1 - pulse) * 0.7, scale: String(1 + pulse * 0.12) }} />
            </React.Fragment>
          )
        })}
        {children}
      </div>
      {over}
    </AbsoluteFill>
  )
}

/** 应用坐标 → 屏幕坐标（给画在镜头外的东西对位） */
export function toScreen(frame: number, cams: Cam[], p: [number, number], vw = 1920, vh = 1080): [number, number] {
  const s = FRAME_W / APP_W
  const { fx, fy, z } = camAt(frame, cams, vw, vh, s)
  const sc = s * z
  return [vw / 2 + (p[0] - fx) * sc, vh / 2 + (p[1] - fy) * sc]
}

/** 当前镜头缩放（让镜头内的光标保持屏幕上的大小） */
export function camZoom(frame: number, cams: Cam[], vw = 1920, vh = 1080): number {
  return camAt(frame, cams, vw, vh, FRAME_W / APP_W).z
}
