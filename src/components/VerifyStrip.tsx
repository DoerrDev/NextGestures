import { useEffect, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { X } from 'lucide-react'
import { t } from '../i18n'

interface Fired {
  profile_id: string
  gesture_id: string
  name: string
  exe: string
}

interface Missed {
  text: string
  exe: string
}

type Result = { kind: 'ok' | 'other' | 'miss'; text: string }

interface Props {
  /** 验证期截止时间（Date.now() 时间戳） */
  until: number
  gestureId: string
  paused: boolean
  onClose: () => void
}

/** 保存后的验证期：提示用户去任意窗口画一下，并实时显示最近一次的识别结果 */
export function VerifyStrip({ until, gestureId, paused, onClose }: Props) {
  const [now, setNow] = useState(() => Date.now())
  const [result, setResult] = useState<Result | null>(null)
  const left = Math.max(0, Math.ceil((until - now) / 1000))

  useEffect(() => {
    setResult(null)
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [until])

  useEffect(() => {
    if (left === 0) onClose()
  }, [left, onClose])

  useEffect(() => {
    const offs = [
      listen<Fired>('gesture:fired', ({ payload: f }) => {
        setResult(f.gesture_id === gestureId
          ? { kind: 'ok', text: f.exe ? t('gpVerifyOk', { exe: f.exe }) : t('gpVerifyOkPlain') }
          : { kind: 'other', text: t('gpVerifyOther', { name: f.name }) })
      }),
      listen<Missed>('gesture:missed', ({ payload: m }) => {
        setResult({ kind: 'miss', text: `✗ ${m.text}` })
      }),
    ]
    return () => offs.forEach((p) => void p.then((off) => off()))
  }, [gestureId])

  const kind = paused ? 'warn' : result?.kind ?? 'idle'
  const text = paused ? t('gpVerifyPaused') : result?.text ?? t('gpVerifyHint')
  return (
    <div className={`d-verify ${kind}`} role="status">
      <span className="txt">{text}</span>
      <span className="left">{left}s</span>
      <button type="button" className="icon-btn" title={t('gpVerifyClose')} onClick={onClose}>
        <X size={14} strokeWidth={2} />
      </button>
    </div>
  )
}
