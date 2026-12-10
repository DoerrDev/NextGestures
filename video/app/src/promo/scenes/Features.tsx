// 动作种类、触发方式
import React from 'react'
import { AbsoluteFill, useCurrentFrame } from 'remotion'
import { AppWindow, Globe, Keyboard, ListOrdered, MousePointer2, Pin, Scissors, Search, Send, Sparkles, SquareDashedMousePointer, Video, Mouse, Command } from 'lucide-react'
import { Browser, PageSkeleton, Taskbar, Wallpaper, Win } from '../../kit/Desktop'
import { Cursor, MouseBadge } from '../../kit/Cursor'
import { Headline, Hint } from '../../kit/Text'
import { easeInOut, easeOut, easeOutBack, k } from '../../kit/anim'
import { C, FONT } from '../../kit/theme'
import type { SceneProps } from './Desk'

const CAT: Record<string, string> = { key: C.key, url: C.url, app: C.app, ai: C.ai, tool: C.tool }
const ICONS = [Keyboard, ListOrdered, AppWindow, Globe, Search, Send, Sparkles, Scissors, Pin, Video]

/** 动作种类：十张卡片，随配音逐个点亮 */
export const Actions: React.FC<SceneProps> = ({ t, L }) => {
  const frame = useCurrentFrame()
  // 每张卡在哪一句被点亮：第 1 句发送按键，第 2 句序列/网址/搜索，第 3 句 HTTP，第 4 句工具；程序与 AI 在第 2 句末尾
  const lit = [t.at(0) + 30, t.at(1) + 4, t.at(1) + 30, t.at(1) + 50, t.at(1) + 72, t.at(2) + 10, t.end(3) - 10, t.at(3) + 4, t.at(3) + 24, t.at(3) + 44]
  return (
    <AbsoluteFill style={{ background: 'linear-gradient(160deg, #f4f6fb, #eef1f8)' }}>
      <div style={{ position: 'absolute', top: 120, width: '100%' }}>
        <Headline text={L.actionsTitle} at={8} size={76} />
      </div>
      <div style={{ position: 'absolute', left: 150, right: 150, top: 300, display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 28 }}>
        {L.actions.map(([name, eg, cat], i) => {
          const Icon = ICONS[i]
          const appear = k(frame, [10 + i * 3, 24 + i * 3], [0, 1], easeOutBack)
          const on = k(frame, [lit[i], lit[i] + 10], [0, 1], easeOut)
          const col = CAT[cat]
          return (
            <div
              key={name}
              style={{
                height: 250,
                borderRadius: 24,
                padding: 28,
                background: '#fff',
                border: `2px solid ${on > 0.5 ? col : '#e3e6ec'}`,
                boxShadow: `0 ${10 + on * 20}px ${30 + on * 30}px -18px ${on > 0.2 ? col + 'aa' : 'rgba(20,30,60,0.25)'}`,
                scale: String(appear * (1 + on * 0.04)),
                opacity: k(frame, [10 + i * 3, 18 + i * 3], [0, 1]) * (0.55 + 0.45 * on),
                display: 'flex',
                flexDirection: 'column',
                gap: 14,
              }}
            >
              <div style={{ width: 70, height: 70, borderRadius: 18, display: 'grid', placeItems: 'center', background: `${col}${on > 0.5 ? '' : '22'}`, color: on > 0.5 ? '#fff' : col }}>
                <Icon size={38} strokeWidth={2} />
              </div>
              <div style={{ font: `700 34px ${FONT.sans}`, color: C.text }}>{name}</div>
              <div style={{ font: `500 22px ${FONT.mono}`, color: C.text3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{eg}</div>
            </div>
          )
        })}
      </div>
    </AbsoluteFill>
  )
}

/** 触发方式：边角停留显示桌面、左边缘滚轮切标签，最后总览五种触发 */
export const Triggers: React.FC<SceneProps> = ({ t, L }) => {
  const frame = useCurrentFrame()
  const a2 = t.at(1),
    a3 = t.at(2),
    a4 = t.at(3)
  // 右上角停留
  const reach = a2 + 22
  const dwell = 18
  const fired = reach + dwell
  const restore = a3 - 4
  const hidden = k(frame, [fired, fired + 12], [0, 1], easeInOut) * (1 - k(frame, [restore, restore + 12], [0, 1], easeInOut))
  // 左边缘滚轮
  const edgeAt = a3 + 20
  const ticks = [edgeAt + 14, edgeAt + 34, edgeAt + 54]
  const activeTab = ticks.filter((f) => frame >= f).length % 4
  const overview = k(frame, [a4 - 6, a4 + 8], [0, 1], easeInOut)
  const intro = k(frame, [0, 10, a2 - 8, a2], [0, 1, 1, 0])
  const kinds = [MousePointer2, Mouse, Command, SquareDashedMousePointer, Keyboard]
  const winStyle = { scale: String(1 - hidden * 0.85), translate: `0px ${hidden * 520}px`, opacity: 1 - hidden }
  return (
    <AbsoluteFill>
      <Wallpaper />
      <div style={{ position: 'absolute', inset: 0, ...winStyle, transformOrigin: '50% 100%' }}>
        <Browser
          x={150}
          y={64}
          w={1620}
          h={900}
          tabs={L.tabs.map((title, i) => ({ id: String(i), title, color: ['#3b82f6', '#a855f7', '#2f6fec', '#ef4444'][i] }))}
          active={String(activeTab)}
          url={L.urls[activeTab]}
          page={<PageSkeleton title={L.pages[activeTab]} color={['#3b82f6', '#a855f7', '#2f6fec', '#ef4444'][activeTab]} seed={activeTab + 1} />}
        />
        <Win x={1120} y={420} w={560} h={420} title={L.notepad}>
          <div style={{ padding: 24, font: `400 22px ${FONT.mono}`, color: C.text2, lineHeight: 1.6 }}>TODO
            <br />- {L.tabs[0]}
            <br />- {L.tabs[1]}</div>
        </Win>
      </div>
      <Taskbar active={['browser', 'notes']} />
      {/* 右上角热区 */}
      {frame >= a2 && frame < restore + 10 && (
        <div style={{ position: 'absolute', right: -90, top: -90, width: 180, height: 180, borderRadius: '50%', background: `radial-gradient(circle, ${C.accent}88, ${C.accent}00 70%)`, opacity: k(frame, [reach - 6, reach, restore, restore + 10], [0, 1, 1, 0]) }} />
      )}
      {frame >= reach && frame < fired + 4 && (
        <svg style={{ position: 'absolute', right: 26, top: 26 }} width={90} height={90} viewBox="0 0 90 90">
          <circle cx="45" cy="45" r="36" fill="none" stroke="rgba(255,255,255,0.6)" strokeWidth="7" />
          <circle cx="45" cy="45" r="36" fill="none" stroke={C.accent} strokeWidth="7" strokeLinecap="round" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - k(frame, [reach, fired], [0, 1])} transform="rotate(-90 45 45)" />
        </svg>
      )}
      <Hint at={fired} x={1600} y={140} text={`${L.showDesktop} · ${L.dwell}`} hold={a3 - fired - 10} />
      {/* 左边缘 */}
      {frame >= a3 && frame < a4 && (
        <div style={{ position: 'absolute', left: 0, top: 0, bottom: 56, width: 16, background: `linear-gradient(90deg, ${C.accent}, ${C.accent}00)`, opacity: k(frame, [edgeAt - 4, edgeAt + 4, a4 - 10, a4], [0, 0.9, 0.9, 0]) }} />
      )}
      {ticks.map((f, i) => (
        <Hint key={i} at={f} x={260} y={430 + i * 2} text={L.nextTab} hold={16} />
      ))}
      <MouseBadge
        pressed={ticks.map((f) => ({ from: f - 6, to: f + 4, button: 'middle' as const }))}
        x={1720}
        y={150}
        label={L.wheel}
      />
      <Cursor
        keys={[
          { f: 0, x: 900, y: 600 },
          { f: a2, x: 1300, y: 500 },
          { f: reach, x: 1912, y: 6 },
          { f: a3 + 4, x: 1912, y: 8 },
          { f: edgeAt, x: 4, y: 480 },
          { f: a4, x: 6, y: 480 },
        ]}
      />
      {/* 第一句：五种触发方式；第四句：再次总览 */}
      {[intro, overview].map((op, n) =>
        op > 0 ? (
          <AbsoluteFill key={n} style={{ background: `rgba(244,246,251,${0.94 * op})`, justifyContent: 'center', alignItems: 'center', opacity: op }}>
            <div style={{ display: 'flex', gap: 26 }}>
              {L.triggerKinds.map((name, i) => {
                const Icon = kinds[i]
                const base = n === 0 ? 6 : a4
                const p = k(frame, [base + i * 4, base + i * 4 + 14], [0, 1], easeOutBack)
                return (
                  <div key={name} style={{ width: 300, height: 260, borderRadius: 26, background: '#fff', boxShadow: '0 24px 50px -22px rgba(20,30,60,0.35)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 22, scale: String(p) }}>
                    <div style={{ width: 92, height: 92, borderRadius: 24, background: C.accentSoft, color: C.accent, display: 'grid', placeItems: 'center' }}>
                      <Icon size={48} strokeWidth={1.9} />
                    </div>
                    <div style={{ font: `700 32px ${FONT.sans}`, color: C.text, textAlign: 'center', padding: '0 16px' }}>{name}</div>
                  </div>
                )
              })}
            </div>
          </AbsoluteFill>
        ) : null,
      )}
    </AbsoluteFill>
  )
}
