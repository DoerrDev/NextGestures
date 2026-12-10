// AI 动作：选中外文画一笔出译文卡片；选中草稿按快捷键替换成正式邮件；最后列出可用的动作
import React from 'react'
import { AbsoluteFill, useCurrentFrame } from 'remotion'
import { Languages, ListChecks, Mail, PenLine, Sparkles, Wand2 } from 'lucide-react'
import { Browser, Taskbar, Wallpaper, Win } from '../../kit/Desktop'
import { Cursor, MouseBadge } from '../../kit/Cursor'
import { TrailLayer, type GestureStroke } from '../../kit/Trail'
import { Headline, Hint } from '../../kit/Text'
import { easeInOut, easeOut, easeOutBack, k } from '../../kit/anim'
import { C, FONT } from '../../kit/theme'
import type { SceneProps } from './Desk'

/** 和应用的 AI 结果卡片同样的结构：灰色小标题，加载时骨架条，之后出结果 */
export const AiCard: React.FC<{ at: number; x: number; y: number; w: number; title: string; text: string; loading?: number; scale?: number }> = ({ at, x, y, w, title, text, loading = 18, scale = 1 }) => {
  const frame = useCurrentFrame()
  const p = frame - at
  if (p < 0) return null
  const inn = k(p, [0, 8], [0, 1], easeOut)
  const shown = p > loading
  const chars = Array.from(text)
  const n = Math.floor(k(p, [loading, loading + Math.max(12, chars.length * 0.45)], [0, chars.length]))
  const shimmer = (p % 24) / 24
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        width: w,
        padding: `${16 * scale}px ${22 * scale}px ${18 * scale}px`,
        borderRadius: 14 * scale,
        background: '#fff',
        boxShadow: 'inset 0 0 0 1px #e4e5e9, 0 18px 40px -12px rgba(0,0,0,0.35)',
        opacity: inn,
        translate: `0px ${(1 - inn) * 10}px`,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, font: `400 ${17 * scale}px ${FONT.sans}`, color: '#8a8a92', marginBottom: 8 }}>
        <Sparkles size={16 * scale} color={C.ai} />
        {title}
      </div>
      {!shown ? (
        [0.95, 0.8, 0.6].map((wd, i) => (
          <div key={i} style={{ height: 16 * scale, width: `${wd * 100}%`, borderRadius: 8, marginTop: 10 * scale, background: `linear-gradient(90deg, #e7e9ed ${shimmer * 100 - 30}%, #f6f7f9 ${shimmer * 100}%, #e7e9ed ${shimmer * 100 + 30}%)` }} />
        ))
      ) : (
        <div style={{ font: `400 ${24 * scale}px/1.6 ${FONT.sans}`, color: '#1d1d1f', whiteSpace: 'pre-wrap' }}>{chars.slice(0, n).join('')}</div>
      )}
    </div>
  )
}

export const Ai: React.FC<SceneProps> = ({ t, L }) => {
  const frame = useCurrentFrame()
  const a1 = t.at(1),
    a2 = t.at(2),
    a3 = t.at(3)
  // 第一句：大标题
  const title = k(frame, [0, 8, a1 - 10, a1], [0, 1, 1, 0])
  // 第二句：浏览器里选中一段外文，中键向上画
  const selFrom = a1 + 8,
    selTo = a1 + 30
  const sel = k(frame, [selFrom, selTo], [0, 1], easeInOut)
  const stroke: GestureStroke = { at: selTo + 10, pts: [[1180, 650], [1180, 430]], dur: 16, style: { brush: 'solid', color: '#db2777', glow: '#f9a8d4', glowBlur: 16, width: 8 } }
  const cardAt = stroke.at + stroke.dur + 6
  // 第三句：记事本草稿，Ctrl+A 再按快捷键，替换成邮件
  const scene2 = k(frame, [a2 - 8, a2 + 4], [0, 1], easeInOut)
  const selAll = a2 + 24
  const keysAt = a2 + 44
  const replaceAt = keysAt + 34
  const replaced = frame >= replaceAt
  const typed = Math.floor(k(frame, [replaceAt, replaceAt + 40], [0, Array.from(L.mail).length]))
  // 第四句：动作列表
  const list = k(frame, [a3 - 8, a3 + 6], [0, 1], easeInOut)
  const lineW = 1100
  return (
    <AbsoluteFill>
      <Wallpaper hue={40} />
      {/* 第二句 */}
      <div style={{ position: 'absolute', inset: 0, opacity: 1 - scene2 }}>
        <Browser
          x={150}
          y={64}
          w={1620}
          h={900}
          tabs={[{ id: 'a', title: 'Reuters · Business', color: '#f97316' }, { id: 'b', title: L.tabs[0], color: '#3b82f6' }]}
          active="a"
          url="news.example.com/business/quarterly"
          page={
            <div style={{ padding: '56px 110px' }}>
              <div style={{ font: `700 44px ${FONT.display}`, color: C.text, marginBottom: 30 }}>Q4 planning update</div>
              <div style={{ position: 'relative', width: lineW, font: `400 32px/1.7 ${FONT.sans}`, color: '#2b3140' }}>
                <span style={{ background: `linear-gradient(90deg, #b9d2ff ${sel * 100}%, transparent ${sel * 100}%)`, boxDecorationBreak: 'clone' }}>{L.aiSource}</span>
              </div>
              {[0.9, 0.75, 0.85].map((w, i) => (
                <div key={i} style={{ height: 16, width: lineW * w, borderRadius: 8, background: '#e7eaf0', marginTop: i ? 20 : 50 }} />
              ))}
            </div>
          }
        />
        <TrailLayer strokes={[stroke]} />
        <Hint at={stroke.at + stroke.dur} x={1180} y={360} text={L.aiTranslate} hold={30} />
        <AiCard at={cardAt} x={1080} y={500} w={640} title={L.aiTranslate} text={L.aiResult} />
      </div>
      {/* 第三句 */}
      {scene2 > 0 && (
        <div style={{ position: 'absolute', inset: 0, opacity: scene2 }}>
          <Win x={300} y={110} w={1320} h={780} title={L.draftTitle}>
            <div style={{ padding: '34px 40px', font: `400 34px/1.7 ${FONT.sans}`, color: C.text, whiteSpace: 'pre-wrap' }}>
              {replaced ? (
                <span style={{ background: k(frame, [replaceAt, replaceAt + 50], [1, 0]) > 0.02 ? `rgba(219,39,119,${0.15 * k(frame, [replaceAt, replaceAt + 50], [1, 0])})` : 'transparent' }}>{Array.from(L.mail).slice(0, typed).join('')}</span>
              ) : (
                <span style={{ background: frame >= selAll ? '#b9d2ff' : 'transparent' }}>{L.draft}</span>
              )}
            </div>
          </Win>
          {frame >= selAll - 6 && frame < keysAt + 30 && (
            <div style={{ position: 'absolute', left: 0, right: 0, top: 920, display: 'flex', justifyContent: 'center', gap: 18 }}>
              {(frame < keysAt ? ['Ctrl', 'A'] : ['Ctrl', 'Alt', 'M']).map((kc, i) => (
                <span key={kc + i} style={{ padding: '12px 26px', borderRadius: 12, background: '#fff', border: '1px solid #d9dde5', boxShadow: '0 3px 0 #c9ced8', font: `600 36px ${FONT.mono}`, color: C.text, scale: String(k(frame, [frame < keysAt ? selAll - 6 : keysAt, (frame < keysAt ? selAll - 6 : keysAt) + 8], [0.6, 1], easeOutBack)) }}>
                  {kc}
                </span>
              ))}
            </div>
          )}
          <Hint at={keysAt + 6} x={960} y={36} text={L.aiMail} hold={40} scale={1.3} />
        </div>
      )}
      {/* 第一句标题 */}
      {title > 0 && (
        <AbsoluteFill style={{ background: `rgba(16,12,24,${0.85 * title})`, justifyContent: 'center', alignItems: 'center', opacity: title }}>
          <div style={{ color: C.ai, scale: String(k(frame, [0, 14], [0.4, 1], easeOutBack)), marginBottom: 20 }}>
            <Wand2 size={110} strokeWidth={1.6} />
          </div>
          <Headline text={L.aiTitle} at={4} size={130} color="#fff" />
        </AbsoluteFill>
      )}
      {/* 第四句 */}
      {list > 0 && (
        <AbsoluteFill style={{ background: `rgba(248,246,251,${list})`, justifyContent: 'center', alignItems: 'center', gap: 40 }}>
          <div style={{ display: 'flex', gap: 26 }}>
            {[Languages, PenLine, Mail, ListChecks].map((I, i) => {
              const name = L.aiNames[i]
              return (
                <div key={i} style={{ width: 330, padding: '34px 26px', borderRadius: 24, background: '#fff', boxShadow: '0 24px 50px -24px rgba(120,30,80,0.4)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18, scale: String(k(frame, [a3 + i * 5, a3 + i * 5 + 14], [0, 1], easeOutBack)) }}>
                  <div style={{ width: 84, height: 84, borderRadius: 22, background: '#fde7f2', color: C.ai, display: 'grid', placeItems: 'center' }}>
                    <I size={44} strokeWidth={1.9} />
                  </div>
                  <div style={{ font: `700 32px ${FONT.sans}`, color: C.text, textAlign: 'center' }}>{name}</div>
                </div>
              )
            })}
          </div>
          <div style={{ padding: '24px 34px', borderRadius: 18, background: '#1b1f27', color: '#e7eaf0', font: `400 28px/1.6 ${FONT.mono}`, width: 1100, opacity: k(frame, [a3 + 30, a3 + 42], [0, 1]) }}>
            <span style={{ color: '#f9a8d4' }}>Prompt</span>
            <br />
            {Array.from(L.promptSum).slice(0, Math.floor(k(frame, [a3 + 40, a3 + 80], [0, Array.from(L.promptSum).length]))).join('')}
            <br />
            <span style={{ color: '#8fb3ff', opacity: k(frame, [a3 + 80, a3 + 88], [0, 1]) }}>{'{{selection}}'}</span>
          </div>
        </AbsoluteFill>
      )}
      <Taskbar active={['browser', 'notes']} />
      <MouseBadge pressed={[{ from: stroke.at - 2, to: stroke.at + stroke.dur, button: 'middle' }]} x={1740} y={150} />
      <Cursor
        keys={[
          { f: a1, x: 1000, y: 700 },
          { f: selFrom - 2, x: 262, y: 330 },
          { f: selTo, x: 1210, y: 540 },
          { f: stroke.at - 4, x: 1180, y: 650 },
          { f: a2 + 10, x: 1500, y: 760 },
        ]}
        strokes={[stroke]}
        clicks={[{ f: selFrom - 2 }]}
        hideAfter={a2 + 10}
      />
    </AbsoluteFill>
  )
}
