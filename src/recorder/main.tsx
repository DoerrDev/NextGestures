import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { CircleDot, Keyboard, MousePointer2, Square, Volume2, X, type LucideIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initLang } from '../langInit'
import { t } from '../i18n'
import './styles.css'
import { initFloatSkin } from '../skins/float'

initFloatSkin('recorder')

type Quality = 'hd' | 'full_hd' | 'original'
type Toggle = 'audio' | 'keys' | 'cursor'
type State = {
  phase: 'idle' | 'recording' | 'saving'
  fps: number
  quality: Quality
  audio: boolean
  keys: boolean
  cursor: boolean
  caps: Record<Toggle, boolean>
}

const params = new URLSearchParams(window.location.search)
const id = Number(params.get('id'))
const role = params.get('role')
const isBorder = role === 'border'
const isKeys = role === 'keys'
const toggles: { key: Toggle; icon: LucideIcon; label: () => string }[] = [
  { key: 'audio', icon: Volume2, label: () => t('recAudio') },
  { key: 'keys', icon: Keyboard, label: () => t('recKeys') },
  { key: 'cursor', icon: MousePointer2, label: () => t('recCursor') },
]
const fpsOptions = [15, 24, 30, 60, 120]
const qualityOptions = (): { value: Quality; label: string }[] => [
  { value: 'hd', label: '720p' },
  { value: 'full_hd', label: '1080p' },
  { value: 'original', label: t('recOriginal') },
]

const KEYS_HOLD_MS = 1400

// 录屏时叠在录制区域右上角的按键显示：这个窗口会被录进画面
function KeysWindow() {
  const [keys, setKeys] = useState<string[]>([])
  useEffect(() => {
    let active = true
    let timer = 0
    let unlisten: (() => void) | undefined
    void (async () => {
      const dispose = await listen<string[]>('rec:keys', event => {
        setKeys(event.payload)
        window.clearTimeout(timer)
        timer = window.setTimeout(() => setKeys([]), KEYS_HOLD_MS)
      })
      if (!active) {
        dispose()
        return
      }
      unlisten = dispose
      await invoke('rec_keys_ready', { id })
    })().catch(reason => console.error('按键显示窗口初始化失败', reason))
    return () => {
      active = false
      window.clearTimeout(timer)
      unlisten?.()
    }
  }, [])
  return (
    <div className="record-keys" aria-hidden="true">
      {keys.length > 0 && (
        <div className="keys-strip">
          {keys.map((key, index) => <kbd key={`${index}-${key}`}>{key}</kbd>)}
        </div>
      )}
    </div>
  )
}

function RecorderWindow() {
  const [state, setState] = useState<State>({
    phase: 'idle', fps: 30, quality: 'original', audio: false, keys: false, cursor: false,
    caps: { audio: false, keys: false, cursor: false },
  })
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    let unlisten: (() => void) | undefined
    void (async () => {
      const dispose = await listen<State>('rec:state', event => setState(event.payload))
      if (!active) {
        dispose()
        return
      }
      unlisten = dispose
      const current = await invoke<State>('rec_ready', { id })
      if (active) {
        setState(current)
        setReady(true)
      }
    })().catch(reason => {
      if (active) setError(String(reason))
    })
    return () => {
      active = false
      unlisten?.()
    }
  }, [])

  function command(name: string, args?: { fps?: number; quality?: Quality } & Partial<Record<Toggle, boolean>>) {
    if (!ready || busy) return
    setError('')
    setBusy(true)
    void invoke(name, { id, ...args })
      .catch(reason => setError(String(reason)))
      .finally(() => setBusy(false))
  }

  useEffect(() => {
    if (isBorder || !ready || busy || state.phase === 'saving') return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault()
        void invoke('rec_cancel', { id }).catch(reason => setError(String(reason)))
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [busy, ready, state.phase])

  if (isBorder) {
    return <div className="record-border" data-phase={state.phase} />
  }

  const recording = state.phase === 'recording'
  const saving = state.phase === 'saving'
  const label = saving ? t('recSaving') : recording ? t('recStop') : t('recStart')
  const optionsDisabled = !ready || busy || state.phase !== 'idle'
  return (
    <main className="record-toolbar" aria-label={t('recAria')} title={error || undefined}>
      <div className="record-actions">
        <button className="primary" type="button" disabled={!ready || busy || saving}
          onClick={() => command(recording ? 'rec_stop' : 'rec_start')}>
          {recording || saving ? <Square aria-hidden size={15} /> : <CircleDot aria-hidden size={15} />}
          {label}
        </button>
        <button className="cancel" type="button" title={t('recCancel')} aria-label={t('recCancel')}
          disabled={!ready || busy || saving} onClick={() => command('rec_cancel')}>
          <X aria-hidden size={17} />
        </button>
      </div>
      <div className="record-options" role="group" aria-label={t('recResolution')}>
        <span className="option-label" aria-hidden="true">{t('recResolution')}</span>
        {qualityOptions().map(({ value, label }) => (
          <button key={value} type="button" disabled={optionsDisabled} aria-pressed={state.quality === value}
            onClick={() => command('rec_set_options', { quality: value })}>{label}</button>
        ))}
      </div>
      <div className="record-options" role="group" aria-label={t('recFps')}>
        <span className="option-label" aria-hidden="true">{t('recFps')}</span>
        {fpsOptions.map(fps => (
          <button key={fps} type="button" disabled={optionsDisabled} aria-pressed={state.fps === fps}
            aria-label={`${fps} FPS`} onClick={() => command('rec_set_options', { fps })}>{fps}</button>
        ))}
        <span className="option-unit" aria-hidden="true">FPS</span>
      </div>
      <div className="record-options record-toggles" role="group" aria-label={t('recExtras')}>
        {toggles.map(({ key, icon: Icon, label }) => (
          <button key={key} type="button" disabled={optionsDisabled || !state.caps[key]}
            aria-pressed={state.caps[key] && state[key]} title={state.caps[key] ? undefined : t('recUnsupported')}
            onClick={() => command('rec_set_options', { [key]: !state[key] })}>
            <Icon aria-hidden size={14} />{label()}
          </button>
        ))}
      </div>
      {error && <p role="alert" className="sr-only">{error}</p>}
    </main>
  )
}

// 按键显示窗口不需要工具栏的状态和快捷键，单独渲染
void initLang().finally(() =>
  createRoot(document.getElementById('root')!).render(isKeys ? <KeysWindow /> : <RecorderWindow />))
