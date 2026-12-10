import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, Check, Sparkles, Spline, SquareDashedMousePointer } from 'lucide-react'
import appIcon from '../../../src-tauri/icons/128x128.png'
import { t } from '../../i18n'

/** 示范笔迹：一个 N，和教程第一章要录的手势一致 */
const N_PATH = 'M70 128 L70 34 L170 128 L170 34'
/** 离场动画时长，要和 coach.css 里 .ob-welcome.leaving 保持一致 */
const LEAVE_MS = 420

/** 首次打开时的欢迎页：演示一笔手势，介绍三类能力，再淡出进入分步教程 */
export function Welcome({ onStart, onLater }: { onStart: () => void; onLater: () => void }) {
  const [leaving, setLeaving] = useState(false)
  const start = useRef<HTMLButtonElement>(null)
  useEffect(() => start.current?.focus(), [])
  const leave = (next: () => void) => {
    if (leaving) return
    setLeaving(true)
    const quick = matchMedia('(prefers-reduced-motion: reduce)').matches
    window.setTimeout(next, quick ? 0 : LEAVE_MS)
  }
  const features = [
    [Spline, 'tourFeatGesture', 'tourFeatGestureDesc'],
    [SquareDashedMousePointer, 'tourFeatEdge', 'tourFeatEdgeDesc'],
    [Sparkles, 'tourFeatAi', 'tourFeatAiDesc'],
  ] as const
  return createPortal(
    <div
      className={leaving ? 'ob-welcome leaving' : 'ob-welcome'}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ob-welcome-title"
      onKeyDown={(e) => e.key === 'Escape' && leave(onLater)}
    >
      <div className="ob-w-card">
        <div className="ob-w-stage" aria-hidden="true">
          <svg viewBox="0 0 240 160">
            <defs>
              <linearGradient id="ob-w-ink" x1="0" y1="1" x2="1" y2="0">
                <stop offset="0" stopColor="var(--accent)" />
                <stop offset="1" stopColor="var(--c-ai)" />
              </linearGradient>
            </defs>
            <path className="ob-w-ghost" d={N_PATH} />
            <path className="ob-w-ink" d={N_PATH} pathLength={1} />
          </svg>
          <span className="ob-w-cursor" style={{ offsetPath: `path('${N_PATH}')` }} />
          <span className="ob-w-fired">
            <Check size={13} strokeWidth={2.6} />
            {t('tourGestureName')}
          </span>
        </div>
        <div className="ob-w-brand">
          <img src={appIcon} alt="" width={28} height={28} />
          <span>{t('appName')}</span>
        </div>
        <h1 id="ob-welcome-title">{t('tourWelcomeTitle')}</h1>
        <p className="ob-w-lead">{t('tourWelcomeLead')}</p>
        <ul className="ob-w-feats">
          {features.map(([Icon, title, desc]) => (
            <li key={title}>
              <Icon size={18} strokeWidth={1.8} />
              <b>{t(title)}</b>
              <span>{t(desc)}</span>
            </li>
          ))}
        </ul>
        <div className="ob-w-foot">
          <span>{t('tourWelcomePlan')}</span>
          <button type="button" className="btn-ghost" onClick={() => leave(onLater)}>
            {t('tourLater')}
          </button>
          <button ref={start} type="button" className="btn-primary" onClick={() => leave(onStart)}>
            {t('tourStart')}
            <ArrowRight size={14} strokeWidth={2.2} />
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
