import { useEffect, useRef, useState } from 'react'
import { AudioLines, Image, RefreshCw, Send, Video } from 'lucide-react'
import { api, type ChatItem } from '../api'
import { FeedbackMedia } from './FeedbackMedia'
import { accepted, fileSize, mediaTypes, retryKey, uploadFeedback, validateFiles } from '../feedbackMedia'
import { FeedbackLogs } from './FeedbackLogs'
import { logPrefix } from '../feedbackLog'
import logo from '../../src-tauri/icons/icon.svg'
import { t } from '../i18n'
import { isPageActive, onPageActiveChange } from '../pageActive'

interface Props {
  nickname: string
  onNickname: (name: string) => void
  initialMessage?: string
  onSent?: () => void
}

/** 服务端时间是无时区后缀的 UTC，补 Z 后按本地显示 */
function fmtTime(iso: string): string {
  const d = new Date(/Z$|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : `${iso}Z`)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString(undefined, { hour12: false })
}

export function FeedbackPane({ nickname, onNickname, initialMessage = '', onSent }: Props) {
  const [items, setItems] = useState<ChatItem[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [status, setStatus] = useState(t('fbSyncing'))
  const [message, setMessage] = useState(initialMessage)
  const [sending, setSending] = useState(false)
  const [sendingLog, setSendingLog] = useState(false)
  const [error, setError] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [progress, setProgress] = useState(0)
  const [drag, setDrag] = useState(false)
  const [retry, setRetry] = useState(false)
  const uploadId = useRef('')
  const abort = useRef<AbortController | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const busy = sending || sendingLog
  const changed = () => {
    uploadId.current = ''
    setRetry(false)
    setError('')
  }
  const pick = (types: string[]) => {
    if (!picker.current || busy) return
    picker.current.accept = types.join(',')
    picker.current.click()
  }
  const add = (selected: FileList) => {
    if (busy || !selected.length) return
    const next = [...files, ...selected]
    const problem = validateFiles(next)
    if (problem) return setError(problem)
    changed()
    setFiles(next)
  }
  const listRef = useRef<HTMLDivElement>(null)

  const load = async (silent = false) => {
    if (!silent) setStatus(t('fbSyncing'))
    try {
      const rows = await api.feedbackChat()
      setItems(rows)
      setLoadError('')
      setStatus(t('fbSynced'))
      if (rows.some((r) => r.type === 'admin' && !r.is_read)) void api.feedbackAckUnread()
    } catch (e) {
      if (silent) return
      setLoadError(String(e))
      setStatus(t('fbSyncFailed'))
    }
  }

  useEffect(() => {
    void load()
    // 窗口看不见时跳过轮询，重新可见时立即补一次
    const timer = window.setInterval(() => { if (isPageActive()) void load(true) }, 8000)
    const off = onPageActiveChange(() => { if (isPageActive()) void load(true) })
    return () => {
      off()
      window.clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [items?.length])

  const submit = async () => {
    if (sending || sendingLog) return
    const name = nickname.trim()
    const text = message.trim()
    if (!name) return setError(t('fbNeedName'))
    if (!text && !files.length) return setError(t('fbNeedMessage'))
    setError('')
    setSending(true)
    setProgress(0)
    try {
      if (files.length) {
        const controller = new AbortController()
        abort.current = controller
        uploadId.current ||= retryKey()
        await uploadFeedback(uploadId.current, name, text, files, setProgress, controller.signal)
        setFiles([])
      } else {
        await api.feedbackSubmit(name, text)
      }
      changed()
      setMessage('')
      onSent?.()
      await load()
    } catch (e) {
      const code = String(e)
      if (abort.current?.signal.aborted || code === 'cancelled') {
        setError(t('fbCancelled'))
      } else {
        setRetry(true)
        setError(code === 'media_unavailable' ? t('fbUnavailable')
          : code === 'invalid_media' ? t('fbInvalidMedia') : t('fbSendFailed') + code)
      }
    } finally {
      abort.current = null
      setSending(false)
    }
  }

  return (
    <div className="fb">
      <section className="fb-chat" onDragOver={e => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          if (!busy) setDrag(true)
        }
      }} onDragLeave={e => {
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setDrag(false)
      }} onDrop={e => {
        e.preventDefault()
        setDrag(false)
        add(e.dataTransfer.files)
      }} onPaste={e => {
        if (!e.clipboardData.files.length) return
        e.preventDefault()
        add(e.clipboardData.files)
      }}>
        {drag && <div className="fb-drop">{t('fbDrop')}</div>}
        <input hidden ref={picker} type="file" multiple onChange={e => {
          if (e.target.files) add(e.target.files)
          e.target.value = ''
        }} />
        <div className="field fb-name">
          <label htmlFor="fb-name">{t('fbNickname')}</label>
          <input
            id="fb-name"
            type="text"
            maxLength={64}
            placeholder={t('fbNicknamePlaceholder')}
            value={nickname}
            disabled={busy}
            onChange={e => { changed(); onNickname(e.target.value) }}
          />
        </div>

        <div className="fb-panel">
          <div className="fb-panel-head">
            <img src={logo} width="28" height="28" alt="" />
            <strong>NextGestures {t('fbDev')}</strong>
            <span className="fb-status">{status}</span>
            <button type="button" className="btn-icon" title={t('fbRefresh')} onClick={() => void load()}>
              <RefreshCw size={14} strokeWidth={2} />
            </button>
          </div>
          <div className="fb-list" ref={listRef}>
            {loadError && <p className="error">{t('fbLoadFailed') + loadError}</p>}
            {items && items.length === 0 && !loadError && <p className="fb-empty">{t('fbEmpty')}</p>}
            {items?.map((m) => {
              const incoming = m.type !== 'user'
              return (
                <div key={`${m.type}-${m.id}`} className={incoming ? 'fb-msg in' : 'fb-msg out'}>
                  <span className="fb-meta">
                    {incoming ? t('fbDev') : m.user_name || t('fbMe')} · {fmtTime(m.created_at)}
                  </span>
                  {m.content && <div className="fb-bubble">{m.content.startsWith(logPrefix)
                    ? <details><summary>{t('fbLogs')}</summary><pre>{m.content}</pre></details>
                    : m.content}</div>}
                  {!incoming && m.attachments && <>
                    <FeedbackMedia files={m.attachments.filter(f => !f.state || f.state === 'ready')} />
                    {m.attachments.some(f => f.state === 'pending') && <small>{t('fbChecking')}</small>}
                    {m.attachments.some(f => f.state === 'blocked') && <small>{t('fbBlocked')}</small>}
                    {m.attachments.some(f => f.state === 'expired') && <small>{t('fbExpired')}</small>}
                  </>}
                </div>
              )
            })}
          </div>
        </div>

        <div className="field fb-compose">
          <FeedbackMedia files={files} busy={busy} add={() => pick(accepted)} remove={i => {
            changed()
            setFiles(files.filter((_, j) => i !== j))
          }} />
          {files.length > 0 && <small>{t('fbMediaPrivacy')}</small>}
          <textarea
            id="fb-msg"
            aria-label={t('fbCompose')}
            rows={3}
            maxLength={4000}
            placeholder={t('fbComposePlaceholder')}
            value={message}
            readOnly={sending}
            onChange={e => { changed(); setMessage(e.target.value) }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey)) {
                e.preventDefault()
                void submit()
              }
            }}
          />
          {error && <p role="alert" className="error">{error}</p>}
          {sending && files.length > 0 && <div className="fb-line">
            <progress max={100} value={progress} />
            <small>{progress < 100 ? progress + '%' : t('fbConfirming')}</small>
            {progress < 100 && <button className="btn-outline btn-xs" onClick={() => abort.current?.abort()}>{t('cancel')}</button>}
          </div>}
          <div className="fb-actions fb-tools">
            <div className="fb-line">
              {([['image', Image, 'fbImage'], ['video', Video, 'fbVideo'], ['audio', AudioLines, 'fbAudio']] as const)
                .map(([kind, Icon, label]) => <button key={kind} type="button" className="btn-icon"
                  title={t(label) + ' · ' + t('fbLimits')} aria-label={t(label)} disabled={busy}
                  onClick={() => pick(mediaTypes[kind])}><Icon size={17} /><span>{t(label)}</span></button>)}
            </div>
            <small>{files.length ? files.length + '/6 · ' + fileSize(files.reduce((n, f) => n + f.size, 0))
              : (navigator.platform.includes('Mac') ? '⌘' : 'Ctrl +') + ' Enter'}</small>
            <button type="button" className="btn-primary" disabled={busy || (!files.length && !message.trim())} onClick={() => void submit()}>
              <Send size={15} />
              {sending ? t('fbSending') : retry ? t('fbRetryMedia') : t('fbSend')}
            </button>
          </div>
        </div>
      </section>
      <FeedbackLogs nickname={nickname} busy={sending || sendingLog} onBusy={setSendingLog} onSent={() => void load()} />
    </div>
  )
}
