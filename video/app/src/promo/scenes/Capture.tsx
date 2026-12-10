// 截图、标注、贴图、录屏
import React from 'react'
import { AbsoluteFill, useCurrentFrame } from 'remotion'
import { ArrowUpRight, Check, Copy, Download, Grid3x3, Highlighter, Pen, Pin, Square, Type, Undo2, X } from 'lucide-react'
import { Taskbar, Wallpaper, Win } from '../../kit/Desktop'
import { Cursor } from '../../kit/Cursor'
import { Hint } from '../../kit/Text'
import { easeInOut, easeOut, easeOutBack, k } from '../../kit/anim'
import { C, FONT } from '../../kit/theme'
import type { SceneProps } from './Desk'

const CODE = [
  ['const', ' total = items.reduce((sum, it) =>'],
  ['', '  sum + it.price * it.qty, 0)'],
  ['if', ' (total > limit) {'],
  ['', '  notify(`超出预算 ${total - limit}`)'],
  ['', '}'],
  ['return', ' { total, ok: total <= limit }'],
]

const Chart: React.FC = () => (
  <div style={{ padding: 30 }}>
    <div style={{ font: `700 30px ${FONT.sans}`, color: C.text, marginBottom: 20 }}>Q4 Budget</div>
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 26, height: 260 }}>
      {[0.55, 0.8, 0.45, 0.95, 0.7, 0.6].map((h, i) => (
        <div key={i} style={{ flex: 1, height: `${h * 100}%`, borderRadius: '10px 10px 0 0', background: i === 3 ? C.orange : '#93b4f5' }} />
      ))}
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 14, marginTop: 26 }}>
      {['¥ 48,200', '¥ 52,000', '+7.9%'].map((v) => (
        <div key={v} style={{ padding: 16, borderRadius: 12, background: '#f3f5f9', font: `700 26px ${FONT.mono}`, color: C.text }}>{v}</div>
      ))}
    </div>
  </div>
)

export const CaptureScene: React.FC<SceneProps> = ({ t, L }) => {
  const frame = useCurrentFrame()
  const a2 = t.at(1),
    a3 = t.at(2)
  const press = a2 - 30 > 20 ? t.at(0) + 30 : 20
  // 选区：从 (200,180) 拖到 (880,640)
  const sx = 200,
    sy = 170
  const dragA = press + 18,
    dragB = dragA + 24
  const ex = k(frame, [dragA, dragB], [sx, 900], easeInOut),
    ey = k(frame, [dragA, dragB], [sy, 650], easeInOut)
  const selecting = frame >= dragA
  const tools = frame >= dragB + 4
  // 标注：红框 + 箭头
  const rectAt = a2 + 6,
    arrowAt = a2 + 34
  const rectP = k(frame, [rectAt, rectAt + 14], [0, 1], easeOut)
  const arrowP = k(frame, [arrowAt, arrowAt + 12], [0, 1], easeOut)
  // 贴图：选区飞到右边窗口上方并带阴影
  const pinAt = a2 + 70
  const pin = k(frame, [pinAt, pinAt + 20], [0, 1], easeInOut)
  const dim = selecting && frame < pinAt + 6
  // 录屏
  const recAt = a3 + 4
  const rec = k(frame, [recAt, recAt + 10], [0, 1], easeOut)
  const secs = Math.max(0, Math.floor((frame - recAt) / 30))
  const w = ex - sx,
    h = ey - sy
  // 贴图落在右侧代码窗口上方，稍微缩小，录屏框选在左侧窗口，二者不重叠
  const ps = 1 - 0.2 * pin
  const px = sx + pin * 950,
    py = sy + pin * 160
  const toolbar = [Square, ArrowUpRight, Pen, Highlighter, Grid3x3, Type, null, Undo2, Copy, Download, Pin, X, Check]
  return (
    <AbsoluteFill>
      <Wallpaper hue={-20} />
      <Win x={120} y={110} w={900} h={640} title="budget.xlsx">
        <Chart />
      </Win>
      <Win x={1060} y={150} w={760} h={760} title="report.ts — Code" dark>
        <div style={{ padding: '24px 28px', font: `400 26px/1.9 ${FONT.mono}`, color: '#d4d8e1' }}>
          {CODE.map(([kw, rest], i) => (
            <div key={i}>
              <span style={{ color: '#c792ea' }}>{kw}</span>
              {rest}
            </div>
          ))}
        </div>
      </Win>
      <Taskbar active={['code', 'files']} />
      {frame >= press - 2 && frame < press + 26 && (
        <div style={{ position: 'absolute', left: 860, top: 900, padding: '12px 26px', borderRadius: 12, background: '#fff', border: '1px solid #d9dde5', boxShadow: '0 3px 0 #c9ced8', font: `600 36px ${FONT.mono}`, scale: String(k(frame, [press - 2, press + 6], [0.6, 1], easeOutBack)) }}>F1</div>
      )}
      {/* 选区遮罩 */}
      {dim && (
        <svg width={1920} height={1080} style={{ position: 'absolute', inset: 0 }}>
          <path fillRule="evenodd" fill="rgba(8,10,16,0.45)" d={`M0 0H1920V1080H0Z M${sx} ${sy}H${ex}V${ey}H${sx}Z`} />
          <rect x={sx} y={sy} width={w} height={h} fill="none" stroke={C.accent} strokeWidth={3} />
          <text x={sx} y={sy - 12} fill="#fff" fontSize={22} fontFamily={FONT.mono}>{`${Math.round(w)} × ${Math.round(h)}`}</text>
        </svg>
      )}
      {/* 标注 */}
      {selecting && (
        <div style={{ position: 'absolute', left: px, top: py, width: w, height: h, scale: String(ps), transformOrigin: '0 0', boxShadow: pin > 0 ? `0 ${pin * 30}px ${pin * 60}px -10px rgba(0,0,0,0.5), 0 0 0 ${pin * 2}px ${C.accent}` : 'none', overflow: 'hidden', borderRadius: pin * 8 }}>
          {pin > 0 && (
            <div style={{ position: 'absolute', left: -sx, top: -sy, width: 1920, height: 1080 }}>
              <Win x={120} y={110} w={900} h={640} title="budget.xlsx">
                <Chart />
              </Win>
            </div>
          )}
          <svg width={w} height={h} style={{ position: 'absolute', inset: 0 }}>
            <rect x={460 - sx} y={300 - sy} width={140 * rectP} height={240 * rectP} fill="none" stroke="#e62828" strokeWidth={5} rx={4} />
            <line x1={380 - sx} y1={600 - sy} x2={380 - sx + 80 * arrowP} y2={600 - sy - 80 * arrowP} stroke="#e62828" strokeWidth={6} strokeLinecap="round" />
          </svg>
        </div>
      )}
      {tools && frame < pinAt && (
        <div style={{ position: 'absolute', left: ex - 640, top: ey + 14, height: 58, padding: '0 10px', borderRadius: 14, background: '#fff', boxShadow: '0 16px 36px -12px rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', gap: 4, opacity: k(frame, [dragB + 4, dragB + 10], [0, 1]) }}>
          {toolbar.map((I, i) =>
            I ? (
              <div key={i} style={{ width: 44, height: 44, borderRadius: 10, display: 'grid', placeItems: 'center', color: (i === 0 && frame < arrowAt) || (i === 1 && frame >= arrowAt) ? '#fff' : '#30343c', background: (i === 0 && frame >= rectAt && frame < arrowAt) || (i === 1 && frame >= arrowAt) ? C.accent : i === 10 && frame >= pinAt - 8 ? C.accentSoft : 'transparent' }}>
                <I size={24} strokeWidth={2} />
              </div>
            ) : (
              <i key={i} style={{ width: 1, height: 30, background: '#e3e6ec', margin: '0 6px' }} />
            ),
          )}
        </div>
      )}
      <Hint at={pinAt + 22} x={px + (w * ps) / 2} y={py + h * ps + 30} text={L.pinLabel} hold={50} />
      {/* 录屏 */}
      {rec > 0 && (
        <>
          <div style={{ position: 'absolute', left: 150, top: 190, width: 840, height: 520, border: `4px dashed ${C.orange}`, borderRadius: 6, opacity: rec }} />
          <div style={{ position: 'absolute', left: 150, top: 126, display: 'flex', gap: 12, alignItems: 'center', padding: '8px 16px', borderRadius: 999, background: 'rgba(20,22,28,0.9)', color: '#fff', font: `600 24px ${FONT.mono}`, opacity: rec }}>
            <i style={{ width: 14, height: 14, borderRadius: 7, background: '#ef4444', opacity: Math.floor(frame / 15) % 2 ? 1 : 0.35 }} />
            {`00:${String(secs).padStart(2, '0')}`}
            <span style={{ marginLeft: 10, padding: '2px 10px', borderRadius: 8, background: '#2f3542' }}>MP4</span>
            <span style={{ padding: '2px 10px', borderRadius: 8, background: '#2f3542' }}>GIF</span>
          </div>
        </>
      )}
      <Cursor
        keys={[
          { f: 0, x: 1400, y: 820 },
          { f: dragA - 4, x: sx, y: sy },
          { f: dragA, x: sx, y: sy },
          { f: dragB, x: 900, y: 650 },
          { f: rectAt - 4, x: 460, y: 300 },
          { f: rectAt + 14, x: 600, y: 540 },
          { f: arrowAt - 2, x: 380, y: 600 },
          { f: arrowAt + 12, x: 460, y: 520 },
          { f: pinAt - 6, x: ex - 640 + 10 + 10 * 48 + 22 + 14, y: ey + 43 },
          { f: pinAt + 30, x: 1500, y: 860 },
          { f: recAt, x: 150, y: 190 },
          { f: recAt + 12, x: 990, y: 710 },
          { f: recAt + 60, x: 620, y: 420 },
        ]}
        clicks={[{ f: pinAt - 4 }]}
      />
    </AbsoluteFill>
  )
}
