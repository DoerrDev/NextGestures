import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { CircleDot, Settings2, Square, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'

type Quality = 'hd' | 'full_hd' | 'original'
type State = {
  phase: 'idle' | 'recording' | 'saving'
  fps: number
  quality: Quality
}

const params = new URLSearchParams(window.location.search)
const id = Number(params.get('id'))
const isBorder = params.get('role') === 'border'
const fpsOptions = [15, 24, 30, 60, 120]
const qualityOptions = [
  { value: 'hd', label: '720p 流畅', short: '720p' },
  { value: 'full_hd', label: '1080p 高清', short: '1080p' },
  { value: 'original', label: '原始分辨率', short: '原始' },
] as const

function RecorderWindow() {
  const [state, setState] = useState<State>({ phase: 'idle', fps: 30, quality: 'original' })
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

  function command(name: string, args?: { fps?: number; quality?: Quality }) {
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
  const label = saving ? '正在保存…' : recording ? '停止录制' : '开始录制'
  const quality = qualityOptions.find(option => option.value === state.quality)
  const settings = `${quality?.short ?? '原始'} · ${state.fps} FPS`
  return (
    <main className="record-toolbar" aria-label="录屏" title={error || undefined}>
      <button className="primary" type="button" disabled={!ready || busy || saving}
        onClick={() => command(recording ? 'rec_stop' : 'rec_start')}>
        {recording || saving ? <Square aria-hidden size={15} /> : <CircleDot aria-hidden size={15} />}
        {label}
      </button>
      <label className="settings" data-disabled={!ready || busy || state.phase !== 'idle'}>
        <Settings2 aria-hidden size={15} />
        <span>{settings}</span>
        <select aria-label={`录制设置 · ${settings}`} value="" disabled={!ready || busy || state.phase !== 'idle'}
          onChange={event => {
            const value = event.currentTarget.value
            if (value.startsWith('fps-')) {
              command('rec_set_options', { fps: Number(value.slice(4)) })
            } else {
              command('rec_set_options', { quality: value as Quality })
            }
          }}>
          <option value="" disabled>{settings}</option>
          <optgroup label="清晰度">
            {qualityOptions.map(option => <option key={option.value} value={option.value}>
              {option.label}{option.value === state.quality ? ' ✓' : ''}
            </option>)}
          </optgroup>
          <optgroup label="帧率">
            {fpsOptions.map(fps => <option key={fps} value={`fps-${fps}`}>
              {fps} FPS{fps === state.fps ? ' ✓' : ''}
            </option>)}
          </optgroup>
        </select>
      </label>
      <button className="cancel" type="button" title="取消录屏" aria-label="取消录屏"
        disabled={!ready || busy || saving} onClick={() => command('rec_cancel')}>
        <X aria-hidden size={16} />
      </button>
      {error && <p role="alert" className="sr-only">{error}</p>}
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<RecorderWindow />)
