// 改动教程文案后运行 npm run font:hand，更新随应用分发的手写字体。
import { useEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { api, type Config, type FiredPayload, type RecordedPayload } from '../../api'
import { t, type Key } from '../../i18n'
import { Note, target } from './Note'
import type { ObProgress } from './common'
import { checkN } from './shapes'
import './coach.css'

const basic = ['add', 'record', 'program', 'search', 'pick', 'save', 'try'] as const
const edge = ['edgeAdd', 'edgeMode', 'zone', 'edgeKind', 'actions', 'discard'] as const
const ai = ['aiNav', 'settings', 'service', 'aiAdd', 'name', 'prompt', 'bind', 'hotkey', 'aiSave'] as const
type Step = (typeof basic)[number] | (typeof edge)[number] | (typeof ai)[number] | 'welcome' | 'fork' | 'end'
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
  const finish = () => {
    p.saveProgress({ pending: false })
    p.onClose()
  }
  const gestures = p.config.profiles.flatMap((profile) => profile.gestures)
  const inBasic = (basic as readonly string[]).includes(step)
  const inEdge = (edge as readonly string[]).includes(step)
  const [modelReadyAtEntry, setModelReadyAtEntry] = useState(p.configured)
  const steps: readonly string[] = inBasic
    ? basic
    : inEdge
      ? edge
      : ai.filter((s) => !(modelReadyAtEntry && ['settings', 'service'].includes(s)))
  const chapter = inBasic ? 'tourBasic' : inEdge ? 'tourEdge' : 'tourAi'
  const centered = step === 'welcome' || step === 'fork' || step === 'end'
  const id = centered
    ? undefined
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
              if (live) complete('basic', 'fork')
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
        else complete('ai', 'end')
      }
    }
    if (step === 'discard' && expectClose.current && !p.editing) complete('edge', 'aiNav')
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
  const btn = (key: Key, fn: () => void) => (
    <button type="button" onClick={fn}>
      {t(key)}
    </button>
  )
  const footer = (
    <footer>
      <span>
        {t(chapter)} · {steps.indexOf(step) + 1}/{steps.length}
      </span>
      {btn('tourExit', finish)}
    </footer>
  )
  const recover = () => {
    if (step === 'service') return p.onAiSettings()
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
  return (
    <Note
      step={step}
      id={id}
      warn={step === 'settings' || step === 'service'}
      secondary={step === 'settings' ? 'chip' : step === 'service' ? 'model' : undefined}
      missing={
        <>
          {t('tourMissing', { where: t(where) })}
          <div>{btn('tourBack', recover)}</div>
          {footer}
        </>
      }
    >
      {t(
        step === 'search' && !picker
          ? 'tourChoose'
          : step === 'aiNav'
            ? 'tourNav'
            : step === 'aiAdd' && !p.configured
              ? 'tourSkipped'
              : key,
      )}
      {step === 'welcome' && (
        <div>
          {btn('tourLater', finish)}
          {btn('tourStart', () => {
            p.onGestures()
            go('add')
          })}
        </div>
      )}
      {step === 'fork' && (
        <div>
          {btn('tourEdge', () => {
            p.onGestures()
            go('edgeAdd')
          })}
          {btn('tourAi', () => go('aiNav'))}
          {btn('tourFinishEarly', () => go('end'))}
        </div>
      )}
      {step === 'end' && (
        <>
          {!p.configured && (
            <div className="coach-reminder">
              {t('tourReminder')}{' '}
              {btn('tourConfigure', () => {
                finish()
                p.onAiSettings()
              })}
            </div>
          )}
          {btn('tourFinish', finish)}
        </>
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
          {btn('tourSkip', () => complete('basic', 'fork'))}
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
      {!centered && footer}
    </Note>
  )
}
