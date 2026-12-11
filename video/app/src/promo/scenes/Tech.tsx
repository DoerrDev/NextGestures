// 知乎深度版（Promo D）的技术场景：整体结构、右键的两种身份、识别算法、笔刷、取选中文字、细节。
// 画面里的技术描述以 video/docs/tech-facts.md 为准；识别分数由 kit/recognizer.ts 实时算出。
import React from 'react'
import { AbsoluteFill, useCurrentFrame } from 'remotion'
import { EyeOff, FileCog, Zap } from 'lucide-react'
import { Cursor, MouseBadge } from '../../kit/Cursor'
import { Win } from '../../kit/Desktop'
import { TrailLayer, type GestureStroke, type Pt } from '../../kit/Trail'
import { Headline } from '../../kit/Text'
import { easeInOut, easeOut, easeOutBack, hash, k } from '../../kit/anim'
import { C, FONT } from '../../kit/theme'
import { NEAR_MARGIN, THRESHOLD, normalize, resample, score } from '../../kit/recognizer'
import { BrushGrid } from './Looks'
import type { SceneProps } from './Desk'

const BG = 'radial-gradient(90% 70% at 30% 20%, #ffffff, #eef0f4 60%, #e6e9f0)'

const appear = (frame: number, at: number, d = 12) => k(frame, [at, at + d], [0, 1], easeOut)

const Box: React.FC<{ x: number; y: number; w: number; h: number; at: number; title: string; sub?: string; accent?: string; glow?: number; children?: React.ReactNode }> = ({ x, y, w, h, at, title, sub, accent = C.accent, glow = 0, children }) => {
  const frame = useCurrentFrame()
  const p = appear(frame, at)
  return (
    <div style={{ position: 'absolute', left: x, top: y, width: w, height: h, borderRadius: 26, background: '#fff', border: `2px solid ${glow > 0 ? accent : '#e3e6ec'}`, boxShadow: `0 24px 60px -24px rgba(20,30,60,0.35), 0 0 0 ${glow * 10}px ${accent}22`, padding: '26px 30px', opacity: p, scale: String(0.92 + 0.08 * p) }}>
      <div style={{ font: `700 38px ${FONT.display}`, color: C.text }}>{title}</div>
      {sub && <div style={{ marginTop: 8, font: `500 24px ${FONT.mono}`, color: C.text2 }}>{sub}</div>}
      {children}
    </div>
  )
}

const Chip: React.FC<{ text: string; on?: number; color?: string; size?: number; style?: React.CSSProperties }> = ({ text, on = 0, color = C.accent, size = 26, style }) => (
  <div style={{ display: 'inline-flex', alignItems: 'center', padding: `${size * 0.35}px ${size * 0.7}px`, borderRadius: size, font: `600 ${size}px ${FONT.sans}`, background: on > 0.5 ? color : '#f1f3f7', color: on > 0.5 ? '#fff' : C.text2, boxShadow: on > 0.5 ? `0 10px 24px -10px ${color}` : 'none', ...style }}>
    {text}
  </div>
)

/** 带流动小点的箭头（直线段） */
const Flow: React.FC<{ a: Pt; b: Pt; at: number; label?: string; color?: string; speed?: number; lx?: number; ly?: number }> = ({ a, b, at, label, color = C.accent, speed = 40, lx = 0, ly = 0 }) => {
  const frame = useCurrentFrame()
  const p = k(frame, [at, at + 16], [0, 1], easeInOut)
  if (p <= 0) return null
  const ex = a[0] + (b[0] - a[0]) * p,
    ey = a[1] + (b[1] - a[1]) * p
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0])
  const dots = p >= 1 ? [0, 1, 2, 3].map((i) => (((frame - at) / speed + i / 4) % 1 + 1) % 1) : []
  return (
    <svg width={1920} height={1080} style={{ position: 'absolute', inset: 0, overflow: 'visible' }}>
      <line x1={a[0]} y1={a[1]} x2={ex} y2={ey} stroke={color} strokeOpacity={0.35} strokeWidth={6} strokeLinecap="round" />
      <path d="M0 0 L-20 -12 L-20 12 Z" fill={color} transform={`translate(${ex} ${ey}) rotate(${(ang * 180) / Math.PI})`} opacity={p} />
      {dots.map((t, i) => (
        <circle key={i} cx={a[0] + (b[0] - a[0]) * t} cy={a[1] + (b[1] - a[1]) * t} r={8} fill={color} />
      ))}
      {label && (
        <text x={(a[0] + b[0]) / 2 + lx} y={(a[1] + b[1]) / 2 - 22 + ly} textAnchor="middle" fill={C.text2} fontSize={24} fontFamily={FONT.mono} opacity={p}>
          {label}
        </text>
      )}
    </svg>
  )
}

// ───────────────────────── 整体结构
export const Pipeline: React.FC<SceneProps> = ({ t }) => {
  const frame = useCurrentFrame()
  const [a0, a1, a2, a3] = [0, 1, 2, 3].map((i) => t.at(i))
  const strokes: GestureStroke[] = [0, 1, 2, 3].map((i) => ({
    at: a2 + 20 + i * 70,
    dur: 26,
    pts: (
      [
        [[1560, 300], [1560, 390], [1700, 390]],
        [[1720, 300], [1580, 300]],
        [[1580, 400], [1640, 300], [1700, 400]],
        [[1600, 300], [1600, 400], [1760, 400]],
      ] as Pt[][]
    )[i],
    style: { width: 6 },
  }))
  const hot = k(frame, [a3, a3 + 10], [0, 1]) * (0.6 + 0.4 * Math.sin((frame - a3) / 5))
  return (
    <AbsoluteFill style={{ background: BG }}>
      <div style={{ position: 'absolute', top: 70, width: '100%' }}>
        <Headline text="从一次按下，到一个动作" at={a0} size={64} />
      </div>
      <MouseBadge pressed={[0, 1, 2, 3, 4, 5].map((i) => ({ from: a0 + 20 + i * 60, to: a0 + 50 + i * 60, button: 'right' as const }))} x={150} y={470} scale={1.7} />
      <Box x={330} y={420} w={390} h={220} at={a0 + 10} title="系统鼠标钩子" sub="WH_MOUSE_LL / CGEventTap" accent={C.orange} glow={hot}>
        {frame >= a3 && (
          <div style={{ marginTop: 22, opacity: appear(frame, a3 + 6) }}>
            <Chip text="回调要尽快返回" on={1} color={C.orange} size={24} />
          </div>
        )}
      </Box>
      <Flow a={[730, 530]} b={[930, 530]} at={a1} label="通道 · 容量 1024" />
      <Box x={940} y={400} w={430} h={260} at={a1 + 8} title="手势引擎线程" sub="gesture-engine" glow={frame >= a3 ? 0.6 : 0}>
        <div style={{ display: 'flex', gap: 12, marginTop: 24 }}>
          {['识别', '匹配', '执行动作'].map((s, i) => (
            <Chip key={s} text={s} on={appear(frame, a1 + 24 + i * 8) > 0.9 ? 1 : 0} size={24} />
          ))}
        </div>
      </Box>
      <Flow a={[1380, 470]} b={[1490, 380]} at={a2} label="≈4 ms 一批" lx={-40} ly={-30} />
      <Box x={1500} y={220} w={360} h={230} at={a2 + 6} title="覆盖窗口" sub="透明 · 点击穿透 · 置顶" />
      <Flow a={[1380, 600]} b={[1490, 680]} at={a1 + 30} color={C.app} />
      <Box x={1500} y={620} w={360} h={200} at={a1 + 36} title="动作" sub="按键 · 程序 · 网址 · HTTP" accent={C.app} />
      {frame >= a2 && <TrailLayer strokes={strokes} />}
    </AbsoluteFill>
  )
}

// ───────────────────────── 右键：菜单键，也是手势键
export const ClickOrGesture: React.FC<SceneProps> = ({ t }) => {
  const frame = useCurrentFrame()
  const [a0, a1, a2] = [0, 1, 2].map((i) => t.at(i))
  const R = 150
  // 情况一：移出半径 → 开始画
  const P: Pt = [700, 600]
  const out1: Pt[] = [P, [740, 640], [800, 700], [1000, 700], [1250, 700]]
  const pressA = a1 + 20,
    cross = pressA + 34
  const g1: GestureStroke = { at: pressA, dur: 70, pts: out1 }
  // 情况二：原地抖一下就松开 → 补发单击，菜单弹出
  const Q: Pt = [1240, 520]
  const pressB = a2 + 16,
    release = pressB + 30
  const jitter = (f: number): Pt => [Q[0] + 18 * Math.sin(f / 3), Q[1] + 12 * Math.cos(f / 4)]
  const inCase2 = frame >= a2 - 6
  const stage1 = k(frame, [a1 - 6, a1 + 6], [0, 1]) * k(frame, [a2 - 10, a2], [1, 0])
  const intro = 1 - k(frame, [a1 - 10, a1], [0, 1])
  const state1 = frame < pressA ? '' : frame < cross ? '候选' : '手势'
  const state2 = frame < pressB ? '' : frame < release ? '候选' : '单击 → 补发'
  const menu = appear(frame, release + 4)
  return (
    <AbsoluteFill style={{ background: BG }}>
      <div style={{ position: 'absolute', top: 70, width: '100%' }}>
        <Headline text="右键：菜单键，也是手势键" at={a0} size={64} />
      </div>
      {intro > 0 && (
        <AbsoluteFill style={{ opacity: intro, justifyContent: 'center', alignItems: 'center', flexDirection: 'row', gap: 120 }}>
          <div style={{ width: 380, height: 300, borderRadius: 28, background: '#fff', boxShadow: '0 24px 60px -24px rgba(20,30,60,0.35)', padding: 30, opacity: appear(frame, a0 + 26), translate: `${(1 - appear(frame, a0 + 26)) * 60}px 0px` }}>
            <div style={{ font: `700 36px ${FONT.display}` }}>右键菜单</div>
            {[0.8, 0.6, 0.7, 0.5].map((w, i) => (
              <div key={i} style={{ height: 18, width: `${w * 100}%`, borderRadius: 9, background: '#e7eaf0', marginTop: 26 }} />
            ))}
          </div>
          <div style={{ position: 'relative', width: 150, height: 210 }}>
            <MouseBadge pressed={[{ from: a0 + 10, to: a1, button: 'right' }]} x={0} y={0} scale={2.6} />
          </div>
          <div style={{ width: 380, height: 300, borderRadius: 28, background: '#fff', boxShadow: '0 24px 60px -24px rgba(20,30,60,0.35)', padding: 30, opacity: appear(frame, a0 + 34), translate: `${(1 - appear(frame, a0 + 34)) * -60}px 0px` }}>
            <div style={{ font: `700 36px ${FONT.display}` }}>手势</div>
            <svg width={320} height={200}>
              <path d="M60 30 V150 H260" stroke={C.accent} strokeWidth={12} fill="none" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
        </AbsoluteFill>
      )}
      {stage1 > 0 && (
        <AbsoluteFill style={{ opacity: stage1 }}>
          <svg width={1920} height={1080} style={{ position: 'absolute', inset: 0 }}>
            <circle cx={P[0]} cy={P[1]} r={R} fill={frame >= cross ? '#eaf1fe' : '#fff4ef'} stroke={frame >= cross ? C.accent : C.orange} strokeWidth={4} strokeDasharray="14 12" opacity={appear(frame, pressA)} />
            <circle cx={P[0]} cy={P[1]} r={8} fill={C.text} opacity={appear(frame, pressA)} />
            <text x={P[0]} y={P[1] - R - 20} textAnchor="middle" fontSize={30} fontFamily={FONT.mono} fill={C.text2} opacity={appear(frame, pressA)}>
              20 px（示意放大）
            </text>
          </svg>
          {frame >= cross && <TrailLayer strokes={[{ ...g1 }]} />}
          <Cursor keys={[{ f: a1, x: 600, y: 820 }, { f: pressA - 2, x: P[0], y: P[1] }]} strokes={[g1]} />
          {state1 && <Chip text={state1} on={1} color={state1 === '手势' ? C.accent : C.orange} size={34} style={{ position: 'absolute', left: 260, top: 250 }} />}
          <MouseBadge pressed={[{ from: pressA, to: pressA + 70, button: 'right' }]} x={1700} y={860} />
        </AbsoluteFill>
      )}
      {inCase2 && (
        <AbsoluteFill style={{ opacity: k(frame, [a2 - 6, a2 + 6], [0, 1]) }}>
          <svg width={1920} height={1080} style={{ position: 'absolute', inset: 0 }}>
            <circle cx={Q[0]} cy={Q[1]} r={R} fill="#fff4ef" stroke={C.orange} strokeWidth={4} strokeDasharray="14 12" opacity={appear(frame, pressB) * (1 - menu * 0.6)} />
          </svg>
          {menu > 0 && (
            <div style={{ position: 'absolute', left: Q[0] + 6, top: Q[1] + 6, width: 300, padding: '14px 0', borderRadius: 14, background: '#fff', boxShadow: '0 20px 50px -16px rgba(20,30,60,0.45)', opacity: menu, scale: String(0.9 + 0.1 * menu), transformOrigin: '0 0' }}>
              {[0.7, 0.55, 0.8, 0.5].map((w, i) => (
                <div key={i} style={{ height: 16, width: `${w * 80}%`, borderRadius: 8, background: '#e7eaf0', margin: '18px 24px' }} />
              ))}
            </div>
          )}
          <Cursor
            keys={[{ f: a2 - 6, x: 1100, y: 760 }, { f: pressB, x: Q[0], y: Q[1] }, ...[4, 8, 12, 16, 20, 24].map((d) => ({ f: pressB + d, x: jitter(d)[0], y: jitter(d)[1] })), { f: release, x: Q[0], y: Q[1] }]}
            clicks={[{ f: release + 2, button: 'right' }]}
          />
          {state2 && <Chip text={state2} on={1} color={frame < release ? C.orange : C.ok} size={34} style={{ position: 'absolute', left: 260, top: 250 }} />}
          <div style={{ position: 'absolute', left: 260, top: 760, display: 'flex', alignItems: 'center', gap: 20, opacity: appear(frame, release + 40) }}>
            <div style={{ padding: '16px 26px', borderRadius: 16, background: C.night, color: '#cfd6e4', font: `500 30px ${FONT.mono}` }}>
              dwExtraInfo = <span style={{ color: '#ffb86b' }}>0x4E475354</span> <span style={{ color: '#7f8aa3' }}>// "NGST"</span>
            </div>
            <span style={{ font: `600 30px ${FONT.sans}`, color: C.text2 }}>自己发出的输入 → 钩子直接放行</span>
          </div>
          <MouseBadge pressed={[{ from: pressB, to: release, button: 'right' }]} x={1700} y={860} />
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  )
}

// ───────────────────────── 识别算法
// 手画的「↓→」（关闭标签页）：带一点手抖
const wobble = (pts: Pt[], amp: number, seed: number): Pt[] => {
  const dense = resample(pts, 60)
  return dense.map(([x, y], i) => [x + (hash(i * 7 + seed) - 0.5) * amp, y + (hash(i * 13 + seed + 3) - 0.5) * amp])
}
const RAW: Pt[] = wobble([[330, 300], [338, 760], [880, 742]], 14, 1)
const TEMPLATE: Pt[] = [[0, 0], [0, 120], [110, 120]]
const T_NORM = normalize(TEMPLATE)
const OVER: Pt[] = wobble([[330, 300], [338, 760], [880, 742], [700, 560], [860, 420], [640, 380]], 12, 5)
const SLOPPY: Pt[] = wobble([[380, 300], [540, 640], [680, 760], [880, 520]], 16, 9)

const CX = 600,
  CY = 560,
  NS = 1.7 // 归一化坐标 → 画面

export const Recognizer: React.FC<SceneProps> = ({ t, L }) => {
  const frame = useCurrentFrame()
  const at = [0, 1, 2, 3, 4, 5, 6].map((i) => t.at(i))
  const cur = at.filter((a) => frame >= a - 4).length - 1
  const steps = ['按弧长重采样 · 64 点', '等比缩放到 250 · 重心移到原点', '不做旋转归一化', '平均点距 → 0–1 分数', '画太长扣分 · 拉成正方形再比', '边画边算 · 每 3 个点', '最接近的手势']
  const stepOf = [0, 0, 2, 3, 4, 5, 6][Math.max(0, cur)]
  const rs = resample(RAW)
  const rn = normalize(RAW)
  const sMatch = score(T_NORM, rn)
  const sOver = score(T_NORM, normalize(OVER))
  // 第 1 句：画出原始轨迹
  const g0: GestureStroke = { at: at[0] + 24, dur: 34, pts: RAW, style: { width: 8 } }
  // 第 2 句：64 个点 → 缩放、居中
  const dotsIn = k(frame, [at[1] + 4, at[1] + 34], [0, 64])
  const morph = k(frame, [at[1] + 70, at[1] + 110], [0, 1], easeInOut)
  const toScreen = ([x, y]: Pt): Pt => [CX + x * NS, CY + y * NS]
  const pts = rs.map((p, i) => {
    const q = toScreen(rn[i])
    return [p[0] + (q[0] - p[0]) * morph, p[1] + (q[1] - p[1]) * morph] as Pt
  })
  // 第 3 句：旋转 90° 的影子与 ✕
  const rot = k(frame, [at[2] + 10, at[2] + 40], [0, 90], easeInOut) * (frame < at[3] ? 1 : 0)
  // 第 4 句：模板点、连线、分数
  const tIn = appear(frame, at[3] + 6, 16)
  const sNow = k(frame, [at[3] + 30, at[3] + 70], [0, sMatch], easeOut)
  // 第 5 句：画太长
  const overOn = frame >= at[4] && frame < at[5]
  // 第 6 句：边画边算
  const liveAt = at[5] + 16,
    liveDur = 60
  const g5: GestureStroke = { at: liveAt, dur: liveDur, pts: RAW, style: { width: 8 } }
  const liveN = Math.floor(k(frame, [liveAt, liveAt + liveDur], [0, RAW.length]))
  const liveScore = liveN >= 6 ? score(T_NORM, normalize(RAW.slice(0, liveN - (liveN % 3) || 6))) : 0
  // 第 7 句：差一点的轨迹
  const missAt = at[6] + 12
  const g6: GestureStroke = { at: missAt, dur: 34, pts: SLOPPY, style: { width: 8 }, miss: true }
  const sMiss = score(T_NORM, normalize(SLOPPY))
  const showMain = frame < at[5] - 4
  return (
    <AbsoluteFill style={{ background: BG }}>
      <div style={{ position: 'absolute', left: 100, top: 150, width: 1000, height: 820, borderRadius: 30, background: '#fff', boxShadow: '0 30px 80px -30px rgba(20,30,60,0.35)' }} />
      <div style={{ position: 'absolute', left: 140, top: 180, font: `600 28px ${FONT.mono}`, color: C.text3 }}>Dollar One · 单笔识别</div>
      {/* 原始轨迹（第 1 句） */}
      {frame < at[1] + 70 && <TrailLayer strokes={[g0]} />}
      {showMain && frame >= at[0] + 58 && (
        <svg width={1920} height={1080} style={{ position: 'absolute', inset: 0 }}>
          {morph < 1 && <polyline points={RAW.map((p) => p.join(',')).join(' ')} fill="none" stroke={frame < at[1] ? C.accent : '#c9d3e6'} strokeWidth={frame < at[1] ? 8 : 5} strokeLinecap="round" strokeLinejoin="round" opacity={1 - morph} />}
          {morph > 0 && (
            <g opacity={morph}>
              <rect x={CX - 125 * NS} y={CY - 125 * NS} width={250 * NS} height={250 * NS} fill="none" stroke="#c9d3e6" strokeWidth={3} strokeDasharray="10 10" />
              <text x={CX - 125 * NS} y={CY - 125 * NS - 14} fontSize={26} fontFamily={FONT.mono} fill={C.text3}>250 × 250</text>
              <line x1={CX - 24} y1={CY} x2={CX + 24} y2={CY} stroke={C.orange} strokeWidth={4} />
              <line x1={CX} y1={CY - 24} x2={CX} y2={CY + 24} stroke={C.orange} strokeWidth={4} />
            </g>
          )}
          {/* 模板点与对应连线（第 4 句起） */}
          {tIn > 0 &&
            T_NORM.map((p, i) => {
              const a = toScreen(p),
                b = pts[i]
              return (
                <g key={'t' + i} opacity={tIn}>
                  <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={C.orange} strokeOpacity={0.5} strokeWidth={2} />
                  <circle cx={a[0]} cy={a[1]} r={6} fill="#fff" stroke="#9aa3b2" strokeWidth={2.5} />
                </g>
              )
            })}
          {pts.slice(0, Math.floor(dotsIn)).map((p, i) => (
            <circle key={i} cx={p[0]} cy={p[1]} r={7} fill={C.accent} />
          ))}
          {/* 旋转的影子（第 3 句） */}
          {rot > 0 && (
            <g transform={`rotate(${-rot} ${CX} ${CY})`} opacity={0.35}>
              {pts.map((p, i) => (
                <circle key={i} cx={p[0]} cy={p[1]} r={6} fill={C.orange} />
              ))}
            </g>
          )}
          {rot >= 89 && (
            <g opacity={appear(frame, at[2] + 44)}>
              <circle cx={CX + 300} cy={CY - 250} r={46} fill={C.orange} />
              <path d={`M${CX + 280} ${CY - 270} l40 40 M${CX + 320} ${CY - 270} l-40 40`} stroke="#fff" strokeWidth={9} strokeLinecap="round" />
            </g>
          )}
        </svg>
      )}
      {/* 画太长（第 5 句） */}
      {overOn && (
        <svg width={1920} height={1080} style={{ position: 'absolute', inset: 0, opacity: appear(frame, at[4]) }}>
          <rect x={110} y={160} width={980} height={800} rx={30} fill="#fff" />
          <polyline points={OVER.map((p) => p.join(',')).join(' ')} fill="none" stroke={C.orange} strokeWidth={8} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={3000} strokeDashoffset={3000 * (1 - k(frame, [at[4] + 6, at[4] + 40], [0, 1]))} />
        </svg>
      )}
      {/* 边画边算（第 6 句）、差一点（第 7 句） */}
      {frame >= at[5] - 4 && <TrailLayer strokes={frame < at[6] ? [g5] : [g6]} />}
      {/* 画完的轨迹留在画面上 */}
      {((frame >= liveAt + liveDur && frame < at[6]) || frame >= missAt + 34) && (
        <svg width={1920} height={1080} style={{ position: 'absolute', inset: 0 }}>
          <polyline points={(frame >= at[6] ? SLOPPY : RAW).map((p) => p.join(',')).join(' ')} fill="none" stroke={frame >= at[6] ? '#a1a1a1' : C.accent} strokeWidth={8} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {frame >= liveAt + 8 && frame < at[6] && (
        <div style={{ position: 'absolute', left: 520, top: 230, padding: '14px 26px', borderRadius: 14, background: 'rgba(18,21,27,0.88)', color: '#fff', font: `600 32px ${FONT.sans}` }}>
          {L.closeTab} · <span style={{ fontFamily: FONT.mono, color: liveScore >= THRESHOLD ? '#7ee2a8' : '#ffd36b' }}>{liveScore.toFixed(2)}</span>
        </div>
      )}
      {frame >= missAt + 36 && (
        <div style={{ position: 'absolute', left: 300, top: 230, padding: '14px 26px', borderRadius: 14, background: 'rgba(18,21,27,0.88)', color: '#e6e6e6', font: `600 32px ${FONT.sans}`, opacity: appear(frame, missAt + 36) }}>
          {L.missNearest}
        </div>
      )}
      {/* 右侧：步骤与分数 */}
      <div style={{ position: 'absolute', left: 1170, top: 160, width: 680 }}>
        {steps.map((s, i) => {
          const on = i === stepOf || (stepOf === 0 && i === 1 && morph > 0)
          return (
            <div key={s} style={{ display: 'flex', alignItems: 'center', gap: 18, padding: '16px 22px', borderRadius: 18, marginBottom: 10, background: on ? '#fff' : 'transparent', boxShadow: on ? '0 16px 40px -18px rgba(20,30,60,0.35)' : 'none', opacity: frame >= at[0] + 10 + i * 4 ? (i <= Math.max(stepOf, 1) || on ? 1 : 0.45) : 0 }}>
              <span style={{ width: 44, height: 44, borderRadius: 22, display: 'grid', placeItems: 'center', background: on ? C.accent : '#e3e7ef', color: on ? '#fff' : C.text2, font: `700 24px ${FONT.sans}` }}>{i + 1}</span>
              <span style={{ font: `600 32px ${FONT.sans}`, color: on ? C.text : C.text2 }}>{s}</span>
            </div>
          )
        })}
        {frame >= at[3] + 20 && (
          <div style={{ marginTop: 26, padding: '22px 26px', borderRadius: 20, background: C.night, color: '#cfd6e4', font: `500 30px/1.6 ${FONT.mono}` }}>
            <div>
              score = <span style={{ color: '#7ee2a8' }}>{(frame >= at[4] && frame < at[5] ? sOver : frame >= at[6] ? sMiss : sNow).toFixed(2)}</span>
              <span style={{ color: '#7f8aa3' }}> {frame >= at[6] ? `≥ ${(THRESHOLD - NEAR_MARGIN).toFixed(2)}，点名最接近` : `/ 阈值 ${THRESHOLD.toFixed(2)}`}</span>
            </div>
            <div style={{ height: 14, borderRadius: 7, background: '#263045', marginTop: 12, position: 'relative' }}>
              <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 7, width: `${(frame >= at[4] && frame < at[5] ? sOver : frame >= at[6] ? sMiss : sNow) * 100}%`, background: C.accent }} />
              <div style={{ position: 'absolute', left: `${THRESHOLD * 100}%`, top: -8, bottom: -8, width: 4, background: '#ffb86b' }} />
            </div>
          </div>
        )}
      </div>
    </AbsoluteFill>
  )
}

// ───────────────────────── 笔刷：确定性的纯函数
export const BrushTech: React.FC<SceneProps> = ({ t, L }) => {
  const frame = useCurrentFrame()
  const a1 = t.at(1)
  const code = appear(frame, a1 + 6, 16)
  return (
    <AbsoluteFill style={{ background: 'radial-gradient(70% 60% at 50% 30%, #1a2133, #0b0e16 70%)' }}>
      <AbsoluteFill style={{ opacity: 1 - code * 0.7 }}>
        <BrushGrid start={8} L={L} />
      </AbsoluteFill>
      <div style={{ position: 'absolute', top: 60, width: '100%' }}>
        <Headline text="37 种笔刷 · 都是纯函数" at={4} size={60} color="#fff" />
      </div>
      {code > 0 && (
        <div style={{ position: 'absolute', left: 360, top: 330, width: 1200, padding: '40px 50px', borderRadius: 26, background: '#0f131c', border: '1px solid #263045', boxShadow: '0 40px 90px -30px rgba(0,0,0,0.8)', font: `400 38px/1.8 ${FONT.mono}`, color: '#cfd6e4', opacity: code, scale: String(0.94 + 0.06 * code) }}>
          <div style={{ color: '#7f8aa3' }}>// src/skins/brushes.ts</div>
          <div>
            <span style={{ color: '#c792ea' }}>drawStroke</span>(ctx, stroke, now)
          </div>
          <div style={{ color: '#7f8aa3' }}>// 粒子位置 = hash(点序号, 时间) → 没有随机状态</div>
          <div style={{ marginTop: 26, display: 'flex', gap: 16 }}>
            <Chip text="软件里画的" on={1} size={28} />
            <span style={{ alignSelf: 'center', font: `600 34px ${FONT.sans}` }}>=</span>
            <Chip text="这支视频里画的" on={1} color={C.orange} size={28} />
          </div>
        </div>
      )}
    </AbsoluteFill>
  )
}

// ───────────────────────── 取选中文字：剪贴板往返
export const Clipboard: React.FC<SceneProps> = ({ t, L }) => {
  const frame = useCurrentFrame()
  const [a0, a1, a2, a3] = [0, 1, 2, 3].map((i) => t.at(i))
  const read = ['备份全部格式', '发送 Ctrl+C / ⌘C', '等剪贴板序号变化', '核对所有者（Windows）', '原样还回去']
  const write = ['确认目标仍在原处', '写入结果', 'Ctrl+V / ⌘V', '还原剪贴板']
  const readOn = [a1 + 10, a1 + 70, a1 + 120, a2 + 10, a2 + 90]
  const writeOn = [a3 + 10, a3 + 40, a3 + 70, a3 + 100]
  const inWrite = frame >= a3 - 6
  const lit = (on: number[]) => on.filter((f) => frame >= f).length - 1
  const backup = k(frame, [readOn[0], readOn[0] + 20], [0, 1], easeInOut)
  const restore = k(frame, [readOn[4], readOn[4] + 20], [0, 1], easeInOut)
  const copied = frame >= readOn[1] + 8 && frame < readOn[4] + 10
  const seq = frame >= readOn[2] + 10 ? 1042 : 1041
  return (
    <AbsoluteFill style={{ background: BG }}>
      <div style={{ position: 'absolute', top: 60, width: '100%' }}>
        <Headline text="拿到你选中的文字" at={a0} size={64} />
      </div>
      <Win x={120} y={190} w={860} h={430} title={L.draftTitle}>
        <div style={{ padding: '28px 34px', font: `400 32px/1.7 ${FONT.sans}`, color: C.text }}>
          <span style={{ background: frame >= a0 + 20 ? '#b9d3ff' : 'transparent' }}>{L.draft}</span>
        </div>
      </Win>
      {frame >= readOn[1] - 2 && frame < readOn[1] + 24 && (
        <div style={{ position: 'absolute', left: 420, top: 520, padding: '12px 26px', borderRadius: 12, background: '#fff', border: '1px solid #d9dde5', boxShadow: '0 3px 0 #c9ced8', font: `600 36px ${FONT.mono}`, scale: String(k(frame, [readOn[1] - 2, readOn[1] + 6], [0.6, 1], easeOutBack)) }}>Ctrl + C</div>
      )}
      {/* 剪贴板 */}
      <div style={{ position: 'absolute', left: 1080, top: 190, width: 720, height: 300, borderRadius: 26, background: '#fff', boxShadow: '0 24px 60px -24px rgba(20,30,60,0.35)', padding: '24px 30px', opacity: appear(frame, a0 + 10) }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', font: `700 34px ${FONT.display}` }}>
          剪贴板
          <span style={{ font: `500 26px ${FONT.mono}`, color: seq === 1042 ? C.accent : C.text3 }}>序号 {seq}</span>
        </div>
        {copied ? (
          <div style={{ marginTop: 22, font: `400 28px/1.6 ${FONT.sans}`, color: C.text, background: '#eaf1fe', borderRadius: 12, padding: '12px 16px', maxHeight: 140, overflow: 'hidden' }}>{L.draft}</div>
        ) : (
          <div style={{ marginTop: 22, display: 'flex', gap: 16, opacity: frame < readOn[0] ? 1 : restore }}>
            <div style={{ width: 120, height: 96, borderRadius: 12, background: 'linear-gradient(135deg,#ffd9c7,#c7d8ff)' }} />
            <div style={{ flex: 1 }}>
              {[0.9, 0.7, 0.8].map((w, i) => (
                <div key={i} style={{ height: 16, width: `${w * 100}%`, borderRadius: 8, background: '#e7eaf0', marginBottom: 18 }} />
              ))}
            </div>
          </div>
        )}
        {frame >= readOn[3] && frame < a3 && (
          <div style={{ position: 'absolute', right: 26, bottom: 22, opacity: appear(frame, readOn[3]) }}>
            <Chip text="所有者：notepad.exe ✓" on={1} color={C.ok} size={24} />
          </div>
        )}
      </div>
      {/* 备份 */}
      <div style={{ position: 'absolute', left: 1080, top: 520, width: 720, height: 110, borderRadius: 22, border: '2px dashed #c9d3e6', display: 'flex', alignItems: 'center', gap: 16, padding: '0 24px', opacity: appear(frame, readOn[0] - 6) * (1 - restore) }}>
        <span style={{ font: `600 28px ${FONT.sans}`, color: C.text2 }}>备份</span>
        <div style={{ width: 90, height: 64, borderRadius: 10, background: 'linear-gradient(135deg,#ffd9c7,#c7d8ff)', opacity: backup }} />
        <span style={{ font: `500 24px ${FONT.mono}`, color: C.text3, opacity: backup }}>图片 · 文本 · 其他格式</span>
      </div>
      {/* 步骤 */}
      <div style={{ position: 'absolute', left: 120, right: 120, top: 700, display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
        {(inWrite ? write : read).map((s, i) => (
          <React.Fragment key={s}>
            {i > 0 && <span style={{ font: `600 30px ${FONT.sans}`, color: C.text3 }}>→</span>}
            <Chip text={s} on={i <= lit(inWrite ? writeOn : readOn) ? 1 : 0} color={inWrite ? C.ai : C.accent} size={30} />
          </React.Fragment>
        ))}
      </div>
      {inWrite && frame >= writeOn[3] + 20 && (
        <div style={{ position: 'absolute', left: 120, top: 810, display: 'flex', gap: 14, alignItems: 'center', opacity: appear(frame, writeOn[3] + 20) }}>
          <span style={{ font: `600 30px ${FONT.sans}`, color: C.text2 }}>只读、没替换成功？</span>
          <span style={{ font: `600 30px ${FONT.sans}`, color: C.text3 }}>→</span>
          <Chip text="改为弹出卡片" on={1} color={C.orange} size={30} />
        </div>
      )}
    </AbsoluteFill>
  )
}

// ───────────────────────── 看不见的细节
export const Details: React.FC<SceneProps> = ({ t }) => {
  const frame = useCurrentFrame()
  const [a0, a1, a2, a3] = [0, 1, 2, 3].map((i) => t.at(i))
  const cards: [React.FC<{ size: number; strokeWidth: number }>, string, string, string, number][] = [
    [Zap, '启动即预热', '覆盖窗口、截图窗口提前建好，第一次画、第一次截图都不用等', C.accent, a1],
    [EyeOff, '挡住就暂停', '设置窗口被完全遮住时停止渲染，参考 Chromium 的遮挡检测实现', C.app, a2],
    [FileCog, 'config.toml', '原子写入；外部修改后一秒内读到', C.tool, a3],
  ]
  return (
    <AbsoluteFill style={{ background: BG }}>
      <div style={{ position: 'absolute', top: 110, width: '100%' }}>
        <Headline text="看不见的细节" at={a0} size={72} />
      </div>
      <div style={{ position: 'absolute', top: 330, width: '100%', display: 'flex', justifyContent: 'center', gap: 50 }}>
        {cards.map(([I, title, desc, col, at]) => {
          const p = k(frame, [at, at + 14], [0, 1], easeOutBack)
          return (
            <div key={title} style={{ width: 500, height: 400, borderRadius: 30, background: '#fff', boxShadow: '0 30px 70px -30px rgba(20,30,60,0.4)', padding: 40, scale: String(Math.max(0, p)), opacity: Math.min(1, Math.max(0, p)) }}>
              <div style={{ width: 96, height: 96, borderRadius: 26, background: `${col}18`, color: col, display: 'grid', placeItems: 'center' }}>
                <I size={52} strokeWidth={2} />
              </div>
              <div style={{ marginTop: 30, font: `700 44px ${FONT.display}`, color: C.text }}>{title}</div>
              <div style={{ marginTop: 16, font: `500 30px/1.5 ${FONT.sans}`, color: C.text2 }}>{desc}</div>
            </div>
          )
        })}
      </div>
    </AbsoluteFill>
  )
}
