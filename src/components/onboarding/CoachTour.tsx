import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { api, type Config, type FiredPayload, type RecordedPayload } from '../../api'
import { t, type Key } from '../../i18n'
import { Note, target } from './Note'
import type { ObProgress } from './common'
import { checkN } from './shapes'
import { Welcome } from './Welcome'
import './coach.css'

const intro = ['navGestures', 'profiles', 'firstRow', 'filters', 'power', 'helpNav'] as const
const basic = ['add', 'record', 'program', 'search', 'pick', 'save', 'try'] as const
const edge = ['edgeAdd', 'edgeMode', 'zone', 'edgeKind', 'actions', 'discard'] as const
const ai = ['aiNav', 'settings', 'service', 'aiAdd', 'name', 'prompt', 'bind', 'hotkey', 'aiSave'] as const
const more = ['addProfile', 'viewSwitch', 'searchBar', 'legend', 'settingsNav', 'tray', 'docs'] as const
type Step =
  | (typeof intro)[number]
  | (typeof basic)[number]
  | (typeof edge)[number]
  | (typeof ai)[number]
  | (typeof more)[number]
  | 'welcome'
  | 'fork'
  | 'end'
/** 章节选择页上的卡片：章节 id、标题、说明、大约几分钟、从哪一步开始 */
const CHAPTERS = [
  ['intro', 'tourIntro', 'tourIntroDesc', 1, 'navGestures'],
  ['basic', 'tourBasic', 'tourBasicDesc', 1, 'add'],
  ['edge', 'tourEdge', 'tourEdgeDesc', 1, 'edgeAdd'],
  ['ai', 'tourAi', 'tourAiDesc', 2, 'aiNav'],
  ['more', 'tourMore', 'tourMoreDesc', 1, 'addProfile'],
] as const
const OPTIONAL = ['edge', 'ai', 'more']
/** 只讲解、点「下一步」就前进的步骤 */
const NEXT: Partial<Record<Step, Step>> = {
  navGestures: 'profiles',
  profiles: 'firstRow',
  firstRow: 'filters',
  filters: 'power',
  power: 'helpNav',
  helpNav: 'add',
  addProfile: 'viewSwitch',
  viewSwitch: 'searchBar',
  searchBar: 'legend',
  legend: 'settingsNav',
  settingsNav: 'tray',
  tray: 'docs',
}
interface Props {
  config: Config
  configured: boolean
  enabled: boolean
  progress: ObProgress
  editing?: string
  isNew: boolean
  page: string
  saveProgress: (patch: Partial<ObProgress>) => void
  onClose: () => void
  onGestures: () => void
  onAiSettings: () => void
  onAiPage: () => void
}

export function CoachTour(p: Props) {
  const [step, setStep] = useState<Step>(
    p.progress.done.some((ch) => ['basic', 'try'].includes(ch)) ? 'fork' : 'welcome',
  )
  const [message, setMessage] = useState('')
  const [bad, setBad] = useState(false)
  const [picker, setPicker] = useState(false)
  const current = useRef(step)
  const before = useRef(new Set<string>())
  const draftId = useRef('')
  const expectClose = useRef(false)
  const go = (next: Step) => {
    if (current.current !== step) return
    current.current = next
    setMessage('')
    setBad(false)
    setStep(next)
  }
  const complete = (ch: string, next: Step) => {
    if (current.current !== step) return
    p.saveProgress({ done: [...new Set([...p.progress.done, ch])] })
    go(next)
  }
  /** 学完一章回到章节选择；可选章节都学过就直接到完成页 */
  const after = (ch: string): Step => {
    const done = new Set([...p.progress.done, ch])
    return OPTIONAL.every((c) => done.has(c)) ? 'end' : 'fork'
  }
  const finish = () => {
    p.saveProgress({ pending: false })
    p.onClose()
  }
  const gestures = p.config.profiles.flatMap((profile) => profile.gestures)
  const inIntro = (intro as readonly string[]).includes(step)
  const inBasic = (basic as readonly string[]).includes(step)
  const inEdge = (edge as readonly string[]).includes(step)
  const inMore = (more as readonly string[]).includes(step)
  const [modelReadyAtEntry, setModelReadyAtEntry] = useState(p.configured)
  const steps: readonly string[] = inIntro
    ? intro
    : inBasic
      ? basic
      : inEdge
        ? edge
        : inMore
          ? more
          : ai.filter((s) => !(modelReadyAtEntry && ['settings', 'service'].includes(s)))
  const chapter = inIntro ? 'tourIntro' : inBasic ? 'tourBasic' : inEdge ? 'tourEdge' : inMore ? 'tourMore' : 'tourAi'
  const hub = step === 'welcome' || step === 'fork' || step === 'end'
  const centered = hub || step === 'tray'
  const id = centered
    ? undefined
    : step === 'docs'
      ? 'helpNav'
    : step === 'try'
      ? 'row-' + draftId.current
      : step === 'edgeAdd'
        ? 'add'
        : step === 'aiSave'
          ? 'save'
          : step === 'search' && !picker
            ? 'choose'
            : step
  const latest = useRef(p)
  latest.current = p

  useEffect(() => {
    if (step === 'save' || step === 'aiSave') {
      before.current = new Set(latest.current.config.profiles.flatMap((pr) => pr.gestures.map((g) => g.id)))
    }
    if (step === 'discard') expectClose.current = false
    if (step !== 'record' && step !== 'try') return
    let live = true
    const subs =
      step === 'record'
        ? [
            listen<RecordedPayload>('gesture:recorded', (e) => {
              if (!live || !target('record')?.getClientRects().length) return
              const verdict = checkN(e.payload.raw ?? [])
              if (verdict.ok) go('program')
              else {
                setBad(true)
                setMessage(t(verdict.why))
              }
            }),
          ]
        : [
            listen<FiredPayload>('gesture:fired', async (e) => {
              if (!live || e.payload.gesture_id !== draftId.current || !testing.current) return
              await api.onboardingReveal()
              if (live) complete('basic', after('basic'))
            }),
            listen<{ text: string }>('gesture:missed', (e) => {
              if (live && testing.current) setMessage(e.payload.text)
            }),
          ]
    return () => {
      live = false
      if (step === 'try' && testing.current) {
        testing.current = false
        void api.stopVerify().catch(console.error)
      }
      subs.forEach((sub) => void sub.then((off) => off()))
    }
  }, [step])

  const testing = useRef(false)
  useEffect(() => {
    if ((step === 'add' || step === 'edgeAdd') && p.isNew && p.page === 'gestures' && requested.current) {
      requested.current = false
      draftId.current = p.editing!
      go(step === 'add' ? 'record' : 'edgeMode')
    }
    if (step === 'save' || step === 'aiSave') {
      if (gestures.some((g) => g.id === draftId.current && !before.current.has(g.id))) {
        if (step === 'save') go('try')
        else complete('ai', after('ai'))
      }
    }
    if (step === 'discard' && expectClose.current && !p.editing) complete('edge', after('edge'))
    if (step === 'service' && p.configured) {
      p.onAiPage()
      go('aiAdd')
    }
    if (step === 'bind' && p.isNew && p.page === 'gestures' && p.editing) {
      draftId.current = p.editing
      go('hotkey')
    }
  })
  const requested = useRef(false)
  useEffect(() => {
    const capture = (event: Event) => {
      const el = event.target
      if (!(el instanceof Element) || current.current !== step) return
      const hit = (key: string) => !!el.closest(`[data-tour="${key}"]`)
      if (event.type === 'click') {
        if ((step === 'add' || step === 'edgeAdd') && hit('add')) requested.current = true
        if (step === 'program' && hit('program')) {
          setPicker(false)
          go('search')
        }

        if (step === 'pick' && hit('otherProgram')) setMessage(t('tourOther'))
        if (step === 'edgeMode' && hit('edgeMode')) go('zone')
        if (step === 'zone' && hit('zoneChoice')) go('edgeKind')
        if (step === 'edgeKind' && hit('edgeKind') && el.closest('button')) go('actions')
        if (step === 'discard' && hit('discard')) expectClose.current = true
        if (step === 'aiNav' && hit('aiNav')) {
          setModelReadyAtEntry(p.configured)
          go(p.configured ? 'aiAdd' : 'settings')
        }
        if (step === 'settings' && hit('settings')) go('service')
        if (step === 'aiAdd' && hit('aiAdd')) go('name')
      }
      if (event.type === 'input' && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
        if (step === 'search' && hit('search') && /next/i.test(el.value)) go('pick')
        if (step === 'name' && hit('name') && el.value.trim()) go('prompt')
      }
    }
    // React-controlled fields can also change via their real insert/record buttons.
    const inspect = () => {
      if (step === 'search') setPicker(!!target('search'))
      if (step === 'prompt') {
        const value = (target('prompt') as HTMLTextAreaElement | null)?.value ?? ''
        if (value.includes('{{selection}}') && value.replaceAll('{{selection}}', '').trim()) go('bind')
      }
      if (step === 'hotkey' && target('hotkey')?.dataset.ready === 'true') go('aiSave')
    }
    const picked = () => {
      if (step === 'pick') go('save')
    }
    window.addEventListener('coach:picked', picked)
    const timer = window.setInterval(inspect, 100)
    document.addEventListener('click', capture, true)
    document.addEventListener('input', capture, true)
    return () => {
      clearInterval(timer)
      window.removeEventListener('coach:picked', picked)
      document.removeEventListener('click', capture, true)
      document.removeEventListener('input', capture, true)
    }
  }, [step, p.configured])
  const btn = (key: Key, fn: () => void, primary = false) => (
    <button type="button" className={primary ? 'primary' : undefined} onClick={fn}>
      {t(key)}
    </button>
  )
  const index = steps.indexOf(step)
  const header = (
    <header>
      <b>{t(chapter)}</b>
      <span className="coach-dots" aria-label={`${index + 1}/${steps.length}`}>
        {steps.map((s, i) => (
          <i key={s} className={i < index ? 'done' : i === index ? 'on' : undefined} />
        ))}
      </span>
    </header>
  )
  const footer = (
    <footer>
      <span>
        {index + 1} / {steps.length}
      </span>
      {btn('tourExit', finish)}
    </footer>
  )
  const startChapter = (ch: (typeof CHAPTERS)[number]) => {
    const first = ch[4] as Step
    if (first !== 'aiNav') p.onGestures()
    go(first)
  }
  const next = NEXT[step]
  const recover = () => {
    if (step === 'service') return p.onAiSettings()
    if (inIntro || inMore) return p.onGestures()
    if (!inEdge && !inBasic && !['hotkey', 'aiSave'].includes(step)) {
      p.onAiPage()
      if (['name', 'prompt', 'bind'].includes(step) && p.page === 'ai') go('aiAdd')
      return
    }
    if (p.page !== 'gestures' || ['add', 'edgeAdd', 'try'].includes(step)) return p.onGestures()
    if (step === 'search' || step === 'pick') {
      const search = target('search') as HTMLInputElement | null
      if (step === 'pick' && search) {
        search.focus()
        search.select()
        go('search')
        return
      }
      if (target('choose')) {
        setPicker(false)
        target('choose')!.click()
        if (step === 'pick') go('search')
        return
      }
    }
    if (['hotkey', 'aiSave'].includes(step)) {
      p.onAiPage()
      go('bind')
      return
    }
    go(inEdge ? 'edgeAdd' : 'add')
  }
  const where =
    step === 'service'
      ? 'tourModel'
      : inIntro || inMore
        ? 'tourGestures'
        : !inBasic && !inEdge && !['aiSave', 'hotkey'].includes(step)
        ? 'tourAi'
        : ['try', 'add', 'edgeAdd'].includes(step)
          ? 'tourGestures'
          : 'tourEditor'
  const key = ('tour' + step[0].toUpperCase() + step.slice(1)) as Key
  const tryIt = async () => {
    if (!p.enabled) return
    try {
      testing.current = true
      await api.startVerify()
      await getCurrentWindow().minimize()
    } catch (e) {
      testing.current = false
      setMessage(String(e))
    }
  }
  if (step === 'welcome')
    return (
      <Welcome
        onLater={finish}
        onStart={() => {
          p.onGestures()
          go('navGestures')
        }}
      />
    )
  return (
    <Note
      step={step}
      id={id}
      wide={hub}
      optional={(inIntro || inMore) && p.page === 'gestures'}
      warn={step === 'settings' || step === 'service'}
      secondary={step === 'settings' ? 'chip' : step === 'service' ? 'model' : undefined}
      missing={
        <>
          {header}
          {t('tourMissing', { where: t(where) })}
          <div>{btn('tourBack', recover)}</div>
          {footer}
        </>
      }
    >
      {!hub && header}
      {step === 'fork' && <h2>{t('tourForkTitle')}</h2>}
      {step === 'end' && <h2>{t('tourEndTitle')}</h2>}
      {t(
        step === 'search' && !picker
          ? 'tourChoose'
          : step === 'aiNav'
            ? 'tourNav'
            : step === 'aiAdd' && !p.configured
              ? 'tourSkipped'
              : key,
      )}
      {step === 'fork' && (
        <>
          <div className="coach-chapters">
            {CHAPTERS.map((ch) => {
              const done = p.progress.done.includes(ch[0])
              return (
                <button key={ch[0]} type="button" className={done ? 'done' : undefined} onClick={() => startChapter(ch)}>
                  <span className="coach-check">{done && <Check size={12} strokeWidth={3} />}</span>
                  <b>{t(ch[1])}</b>
                  <small>{t(ch[2])}</small>
                  <em>{t('tourMinutes', { n: String(ch[3]) })}</em>
                </button>
              )
            })}
          </div>
          <div className="coach-actions">{btn('tourFinishEarly', () => go('end'))}</div>
        </>
      )}
      {step === 'end' && (
        <>
          <ul className="coach-tips">
            <li>{t('tourEndTip1')}</li>
            <li>{t('tourEndTip2')}</li>
            <li>{t('tourEndTip3')}</li>
          </ul>
          {!p.configured && (
            <div className="coach-reminder">
              {t('tourReminder')}{' '}
              {btn('tourConfigure', () => {
                finish()
                p.onAiSettings()
              })}
            </div>
          )}
          <div className="coach-actions">{btn('tourFinish', finish, true)}</div>
        </>
      )}
      {next && (
        <div className="coach-actions">
          {btn(step === 'helpNav' ? 'tourHands' : 'tourNext', () => {
            if (step === 'helpNav') {
              p.onGestures()
              complete('intro', 'add')
            } else go(next)
          }, true)}
        </div>
      )}
      {step === 'docs' && (
        <div className="coach-actions">{btn('tourChapterDone', () => complete('more', after('more')), true)}</div>
      )}
      {step === 'record' && (
        <div>
          <svg width="64" height="40" viewBox="0 0 64 40" aria-hidden="true">
            <path d="M10 34V6l22 28V6" fill="none" stroke="currentColor" strokeWidth="2.2" />
            <g fontSize="9">
              <text x="2" y="22">
                1
              </text>
              <text x="23" y="18">
                2
              </text>
              <text x="36" y="22">
                3
              </text>
            </g>
          </svg>
          {bad ? (
            <>
              {btn('tourAgain', () => {
                setMessage('')
                setBad(false)
                target('recordButton')?.click()
              })}
              {btn('tourKeep', () => go('program'))}
            </>
          ) : (
            btn('tourDraw', () => {
              window.dispatchEvent(new Event('coach:draw'))
              go('program')
            })
          )}
        </div>
      )}
      {step === 'actions' && btn('tourOk', () => go('discard'))}
      {step === 'try' && (
        <div>
          {btn('tourGo', () => void tryIt())}
          {btn('tourSkip', () => complete('basic', after('basic')))}
          {!p.enabled && <small>{t('tourPaused')}</small>}
        </div>
      )}
      {step === 'settings' &&
        btn('tourDefer', () => {
          p.saveProgress({ aiRemind: true })
          go('aiAdd')
        })}
      {step === 'prompt' && btn('tourFill', () => window.dispatchEvent(new Event('coach:prompt')))}
      {message && <div role="status">{message}</div>}
      {!hub && footer}
    </Note>
  )
}
