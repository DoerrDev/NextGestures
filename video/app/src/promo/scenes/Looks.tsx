// 皮肤与笔刷：八款笔刷同时作画（真实笔刷引擎），皮肤截图走马灯，最后是自写 CSS
import React from 'react'
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from 'remotion'
import { TrailLayer, type GestureStroke, type Pt } from '../../kit/Trail'
import { Headline } from '../../kit/Text'
import { easeInOut, easeOut, easeOutBack, k } from '../../kit/anim'
import { FONT } from '../../kit/theme'
import NAMES from '../../vendor/brush-names.json'
import type { SceneProps } from './Desk'

/** 笔刷显示名取自应用（scripts/sync-app.mjs 从 src/skins/prompt.ts 提取）：[简, 繁, 英] */
export const BRUSH_NAMES = NAMES as Record<string, string[]>
export const brushName = (id: string, L: { ui: string }) => {
  const n = BRUSH_NAMES[id]
  const s = n[L.ui === 'en' ? 2 : L.ui === 'zh-TW' ? 1 : 0]
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export const BRUSHES: { id: string; color: string; accent: string }[] = [
  { id: 'comet', color: '#6f9bff', accent: '#ffffff' },
  { id: 'ember', color: '#ff6a2b', accent: '#ffd36b' },
  { id: 'aurora', color: '#5ef2b0', accent: '#b07cff' },
  { id: 'lightning', color: '#8f7bff', accent: '#ffffff' },
  { id: 'petalstorm', color: '#f697ce', accent: '#ffe3a4' },
  { id: 'galaxy', color: '#d8b255', accent: '#ffe9a8' },
  { id: 'tube', color: '#00e0d0', accent: '#ffffff' },
  { id: 'flame', color: '#ff5a1f', accent: '#ffd36b' },
]

const SHAPES: Pt[][] = [
  [[0.1, 0.8], [0.5, 0.1], [0.9, 0.8]],
  [[0.1, 0.2], [0.9, 0.2], [0.1, 0.8], [0.9, 0.8]],
  Array.from({ length: 30 }, (_, i) => [0.1 + (i / 29) * 0.8, 0.5 + Math.sin((i / 29) * Math.PI * 2) * 0.3] as Pt),
  [[0.2, 0.1], [0.2, 0.85], [0.85, 0.85]],
  Array.from({ length: 34 }, (_, i) => {
    const a = -Math.PI / 2 + (i / 33) * Math.PI * 1.9
    return [0.5 + 0.36 * Math.cos(a), 0.5 + 0.36 * Math.sin(a)] as Pt
  }),
  [[0.1, 0.85], [0.1, 0.15], [0.85, 0.85], [0.85, 0.15]],
  [[0.15, 0.5], [0.4, 0.8], [0.88, 0.15]],
  [[0.85, 0.15], [0.15, 0.5], [0.85, 0.85]],
]

/** 八宫格笔刷演示；loop 帧后再画一轮 */
export const BrushGrid: React.FC<{ start: number; L: { ui: string }; cellW?: number; cellH?: number; cols?: number; ox?: number; oy?: number; loop?: number }> = ({
  start,
  L,
  cellW = 400,
  cellH = 330,
  cols = 4,
  ox = 160,
  oy = 200,
  loop = 90,
}) => {
  const frame = useCurrentFrame()
  const strokes: GestureStroke[] = []
  BRUSHES.forEach((b, i) => {
    const cx = ox + (i % cols) * cellW,
      cy = oy + Math.floor(i / cols) * cellH
    for (let r = 0; r < 6; r++) {
      strokes.push({
        at: start + i * 6 + r * loop,
        dur: 34,
        pts: SHAPES[i].map(([x, y]) => [cx + 40 + x * (cellW - 80), cy + 20 + y * (cellH - 110)] as Pt),
        style: { brush: b.id, color: b.color, accent: b.accent, width: 8, glowBlur: 0, lifetime: 2400 },
      })
    }
  })
  return (
    <>
      {BRUSHES.map((b, i) => {
        const cx = ox + (i % cols) * cellW,
          cy = oy + Math.floor(i / cols) * cellH
        const p = k(frame, [start + i * 5, start + i * 5 + 12], [0, 1], easeOut)
        return (
          <div key={b.id} style={{ position: 'absolute', left: cx + 10, top: cy, width: cellW - 20, height: cellH - 20, borderRadius: 22, background: 'rgba(255,255,255,0.035)', border: '1px solid rgba(255,255,255,0.07)', opacity: p }}>
            <div style={{ position: 'absolute', bottom: 18, width: '100%', textAlign: 'center', font: `600 28px ${FONT.sans}`, color: b.color }}>{brushName(b.id, L)}</div>
          </div>
        )
      })}
      <TrailLayer strokes={strokes} />
    </>
  )
}

/** 皮肤走马灯（capture.mjs 里的 SKINS，名称取自各自 skin.json） */
export const SKIN_SHOTS: [string, string, string][] = [
  ['summer-orchard', '夏日果园', 'Summer Orchard'],
  ['glass-tiffany', '彩窗·蒂凡尼', 'Tiffany Glass'],
  ['y2k-aqua', 'Y2K·铝与凝胶', 'Y2K Aqua'],
  ['riso-pink', '孔版·荧光粉', 'Riso Pink'],
  ['neu-porcelain', '白瓷', 'Porcelain'],
  ['darkroom', '暗房', 'Darkroom'],
  ['noir-rain', '黑色电影·雨夜', 'Noir Rain'],
  ['clay-sand', '陶与砂', 'Clay & Sand'],
  ['crt-amber', '琥珀', 'Amber'],
]
export const FOCUS_PORCELAIN = 4,
  FOCUS_AMBER = 8

/** 皮肤截图走马灯：focus 是 SKIN_SHOTS 里居中的下标（可为小数） */
export const SkinMarquee: React.FC<{ focus: number; L: { ui: string; lang: string } }> = ({ focus, L }) => {
  const CW = 1040,
    CH = 650,
    GAP = 70
  return (
    <>
      {SKIN_SHOTS.map(([id, zh, en], i) => {
        const d = i - focus
        if (Math.abs(d) > 2.2) return null
        const near = Math.max(0, 1 - Math.abs(d))
        return (
          <div key={id} style={{ position: 'absolute', left: 960 - CW / 2 + d * (CW + GAP) * 0.82, top: 150, width: CW, scale: String(0.78 + 0.22 * near), opacity: 0.45 + 0.55 * near, zIndex: Math.round(near * 10) }}>
            <Img src={staticFile(`ui/${L.ui}/skin-${id}-main.png`)} style={{ width: CW, height: CH, borderRadius: 18, display: 'block', boxShadow: '0 40px 90px -30px rgba(0,0,0,0.85)' }} />
            <div style={{ marginTop: 26, textAlign: 'center', font: `700 40px ${FONT.sans}`, color: '#fff', opacity: near }}>{L.lang === 'zh' ? zh : en}</div>
          </div>
        )
      })}
    </>
  )
}

export const Looks: React.FC<SceneProps> = ({ t, L }) => {
  const frame = useCurrentFrame()
  const a2 = t.at(1),
    a3 = t.at(2)
  const subs = t.lines[1]?.subs ?? []
  // 「三十多套皮肤」→ 走马灯；「白瓷」「琥珀」两处停在对应皮肤上（按关键词找分句，不同配音稿通用）
  const clause = (re: RegExp, fallback: number) => subs.find((s) => re.test(s.text))?.from ?? fallback
  const skinsAt = clause(/皮肤|皮膚|skins/i, a2 + 45)
  const fPorcelain = clause(/白瓷|porcelain/i, a2 + 90) + 14
  const fAmber = clause(/琥珀|amber/i, a2 + 130) + 14
  const toSkins = k(frame, [skinsAt - 8, skinsAt + 8], [0, 1], easeInOut)
  const toCss = k(frame, [a3 - 6, a3 + 8], [0, 1], easeInOut)
  const focus = k(frame, [skinsAt - 8, fPorcelain, fPorcelain + 10, fAmber], [0.6, FOCUS_PORCELAIN, FOCUS_PORCELAIN, FOCUS_AMBER], easeInOut)
  const css = [':root {', '  --accent: #e4572e;', '  --surface: #fffaf3;', '  --r: 14px;', '}', '/* skin.json */', '"trailBrush": "ember"']
  return (
    <AbsoluteFill style={{ background: 'radial-gradient(70% 60% at 50% 30%, #1a2133, #0b0e16 70%)' }}>
      <AbsoluteFill style={{ opacity: 1 - Math.max(toSkins, toCss) }}>
        <div style={{ position: 'absolute', top: 70, width: '100%' }}>
          <Headline text={L.looksTitle} at={4} size={72} color="#fff" />
        </div>
        <BrushGrid start={10} L={L} />
      </AbsoluteFill>
      {toSkins > 0 && (
        <AbsoluteFill style={{ opacity: toSkins * (1 - toCss) }}>
          <SkinMarquee focus={focus} L={L} />
        </AbsoluteFill>
      )}
      {toCss > 0 && (
        <AbsoluteFill style={{ opacity: toCss, justifyContent: 'center', alignItems: 'center', flexDirection: 'row', gap: 70 }}>
          <div style={{ width: 760, padding: '34px 40px', borderRadius: 22, background: '#0f131c', border: '1px solid #263045', font: `400 36px/1.75 ${FONT.mono}`, color: '#cfd6e4', boxShadow: '0 40px 80px -30px rgba(0,0,0,0.8)' }}>
            <div style={{ font: `400 22px ${FONT.mono}`, color: '#7f8aa3', marginBottom: 12 }}>skins/my-skin/skin.css</div>
            {css.map((line, i) => {
              const shown = Math.floor(k(frame, [a3 + 6 + i * 8, a3 + 14 + i * 8], [0, line.length]))
              const txt = line.slice(0, shown)
              const hex = txt.indexOf('#e4572e')
              return (
                <div key={i} style={{ minHeight: 63, whiteSpace: 'pre', color: line.startsWith('/*') ? '#6b7690' : undefined }}>
                  {hex < 0 ? txt : (
                    <>
                      {txt.slice(0, hex)}
                      <span style={{ color: '#e4572e' }}>#e4572e</span>
                      {txt.slice(hex + 7)}
                    </>
                  )}
                </div>
              )
            })}
          </div>
          <div style={{ width: 560, height: 420, borderRadius: 18, background: '#fffaf3', boxShadow: '0 40px 80px -30px rgba(0,0,0,0.8)', padding: 30, scale: String(k(frame, [a3 + 30, a3 + 44], [0.85, 1], easeOutBack)), opacity: k(frame, [a3 + 30, a3 + 40], [0, 1]) }}>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 18, padding: '16px 12px', borderRadius: 14, background: i === 1 ? '#e4572e1f' : 'transparent', marginBottom: 8 }}>
                <div style={{ width: 56, height: 56, borderRadius: 14, border: '2px solid #e4572e55', display: 'grid', placeItems: 'center', color: '#e4572e', font: `700 28px ${FONT.sans}` }}>{['↓→', '←', '→', 'N'][i]}</div>
                <div style={{ flex: 1, height: 16, borderRadius: 8, background: '#eadfcf' }} />
                <div style={{ width: 48, height: 26, borderRadius: 13, background: '#e4572e' }} />
              </div>
            ))}
          </div>
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  )
}
