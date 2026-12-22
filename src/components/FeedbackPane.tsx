import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { Camera, FileText, Paperclip, RefreshCw, Send, ShieldCheck, Video } from 'lucide-react'
import { api, type ChatItem } from '../api'
import { errorKey, isUnread, joinLog, messageKey, nextSync, splitLog } from '../feedbackChat'
import { buildReport, type Snapshot } from '../feedbackLog'
import { accepted, fileSize, isTooLong, retryKey, uploadFeedback, validateFiles } from '../feedbackMedia'
import { t } from '../i18n'
import { isPageActive, onPageActiveChange } from '../pageActive'
import { FeedbackLog } from './FeedbackLog'
import { FeedbackMedia } from './FeedbackMedia'
import './FeedbackPane.css'

interface Props {
  nickname: string
  onNickname: (name: string) => void
  initialMessage?: string
  onSent?: () => void
}

const MAX_MESSAGE = 4000
/** 正文太长、留给日志的空间不足这么多时，提示用户缩短正文 */
const MIN_LOG = 600
/** 回复在屏幕上停留这么久才算看过 */
const VIEW_MS = 2000

/** 服务端时间是无时区后缀的 UTC，补 Z 后按本地显示 */
function fmtTime(iso: string): string {
  const d = new Date(/Z$|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : `${iso}Z`)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString(undefined, { hour12: false })
}

export function FeedbackPane({ nickname, onNickname, initialMessage = '', onSent }: Props) {
  const [items, setItems] = useState<ChatItem[] | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [syncError, setSyncError] = useState('')
  const [firstNew, setFirstNew] = useState('')
  const [message, setMessage] = useState(initialMessage)
  const [files, setFiles] = useState<File[]>([])
  const [log, setLog] = useState<{ data: Snapshot; now: number } | null>(null)
  const [minutes, setMinutes] = useState(1440)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState(0)
  const [drag, setDrag] = useState(false)
  const [retry, setRetry] = useState(false)
  /** 第一次点发送时固定下来的内容；重试必须一字不差，否则会变成两条反馈 */
  const draft = useRef<{ id: string; text: string; after: number } | null>(null)
  const abort = useRef<AbortController | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const filesRef = useRef(files)
  filesRef.current = files

  const changed = () => {
    draft.current = null
    setRetry(false)
    setError('')
  }

  // ---------- 同步 ----------
  const itemsRef = useRef<ChatItem[] | null>(null)
  itemsRef.current = items
  const sync = useRef({ running: null as Promise<void> | null, timer: undefined as number | undefined,
    failures: 0, rounds: 0, error: '', at: 0, closed: false })

  const load = (): Promise<void> => {
    const s = sync.current
    if (s.running) return s.running
    window.clearTimeout(s.timer)
    s.timer = undefined
    setSyncing(true)
    s.running = (async () => {
      let pending = false
      try {
        const rows = await api.feedbackChat()
        if (s.closed) return
        pending = rows.some(r => r.attachments?.some(f => f.state === 'pending'))
        s.rounds = pending ? s.rounds + 1 : 0
        s.failures = 0
        s.error = ''
        const unread = rows.find(isUnread)
        if (unread) setFirstNew(current => current || messageKey(unread))
        setItems(rows)
      } catch (e) {
        if (s.closed) return
        s.failures++
        s.error = String(e)
      } finally {
        s.running = null
        s.at = Date.now()
        if (!s.closed) {
          setSyncing(false)
          setSyncError(s.error)
          const wait = nextSync(s.error, s.failures, pending, s.rounds)
          if (wait !== null) s.timer = window.setTimeout(() => {
            s.timer = undefined
            if (isPageActive()) void load()
          }, wait)
        }
      }
    })()
    return s.running
  }

  useEffect(() => {
    const s = sync.current
    s.closed = false
    void load()
    const offActive = onPageActiveChange(() => {
      if (isPageActive() && !s.timer && s.error !== 'forbidden' && Date.now() - s.at > 10_000) void load()
    })
    const offUnread = listen<number>('feedback:unread', ({ payload }) => {
      if (payload > (itemsRef.current?.filter(isUnread).length ?? 0)) void load()
    })
    return () => {
      s.closed = true
      window.clearTimeout(s.timer)
      offActive()
      void offUnread.then(off => off())
    }
  }, [])

  // 打开时停在最早的新回复处，之后有新内容再滚到底部
  const scrolled = useRef(false)
  useEffect(() => {
    const el = listRef.current
    if (!el || !items?.length) return
    const divider = scrolled.current ? null : el.querySelector<HTMLElement>('.fb-new')
    scrolled.current = true
    el.scrollTop = divider ? divider.offsetTop - el.offsetTop - 12 : el.scrollHeight
  }, [items?.length])

  // 只有回复真正显示在前台窗口里并停留一会儿，才确认已读
  const unreadKey = items?.filter(isUnread).map(m => m.id).join() ?? ''
  useEffect(() => {
    const list = listRef.current
    if (!unreadKey || !list) return
    const seen = new Map<number, number>()
    let last = Date.now()
    const timer = window.setInterval(() => {
      const elapsed = Math.min(Date.now() - last, 1000)
      last = Date.now()
      const box = list.getBoundingClientRect()
      const top = Math.max(box.top, 0)
      const bottom = Math.min(box.bottom, window.innerHeight)
      const active = isPageActive() && document.hasFocus()
      const done: number[] = []
      for (const el of list.querySelectorAll<HTMLElement>('[data-unread]')) {
        const id = Number(el.dataset.unread)
        const r = el.getBoundingClientRect()
        const visible = Math.min(r.bottom, bottom) - Math.max(r.top, top)
        const shown = active && visible >= Math.min(r.height, bottom - top) * 0.6
        const total = shown ? (seen.get(id) ?? 0) + elapsed : 0
        seen.set(id, total)
        if (total >= VIEW_MS) done.push(id)
      }
      if (!done.length) return
      setItems(rows => rows && rows.map(m => m.type === 'admin' && done.includes(m.id) ? { ...m, is_read: true } : m))
      void api.feedbackAck(done).catch(e => console.error('标记已读失败', e))
    }, 250)
    return () => window.clearInterval(timer)
  }, [unreadKey])

  // ---------- 附件 ----------
  const add = async (selected: Iterable<File>) => {
    const extra = [...selected]
    if (sending || !extra.length) return
    let problem = validateFiles([...filesRef.current, ...extra])
    if (!problem && (await Promise.all(extra.map(isTooLong))).includes(true)) problem = t('fbTooLong')
    // 检查时长期间可能又加了别的文件
    const next = [...filesRef.current, ...extra]
    problem ||= validateFiles(next)
    if (problem) return setError(problem)
    changed()
    filesRef.current = next
    setFiles(next)
  }
  const addRef = useRef(add)
  addRef.current = add
  useEffect(() => {
    const off = listen<[string, string]>('feedback:grabbed', async ({ payload: [name, type] }) => {
      try {
        await addRef.current([new File([await api.feedbackTakeGrab()], name, { type })])
      } catch {
        setError(t('fbGrabFailed'))
      }
    })
    return () => void off.then(f => f())
  }, [])
  const grab = (video: boolean) => {
    setError('')
    api.feedbackGrab(video).catch(() => setError(t('fbGrabFailed')))
  }

  // ---------- 日志 ----------
  const text = message.trim()
  const budget = MAX_MESSAGE - (text ? text.length + 2 : 0)
  const report = useMemo(() => log && budget >= MIN_LOG
    ? buildReport(log.data, minutes, log.now, budget).text : '', [log, minutes, budget])
  const toggleLog = async () => {
    changed()
    if (log) return setLog(null)
    try {
      const data = await api.diagnosticSnapshot()
      setLog({ data, now: Date.now() })
    } catch {
      setError(t('fbLogFailed'))
    }
  }

  const empty = !text && !files.length && !report
  const submit = async () => {
    if (sending || empty) return
    const name = nickname.trim()
    if (!name) return setError(t('fbNeedName'))
    if (log && budget < MIN_LOG) return setError(t('fbLogNoRoom'))
    setError('')
    setSending(true)
    setProgress(0)
    try {
      const again = !!draft.current
      if (!draft.current) {
        // 记下发送前的最后一条，结果不明时靠它判断是否已经收到
        const rows = files.length ? [] : itemsRef.current ?? await api.feedbackChat()
        const after = Math.max(0, ...rows.filter(m => m.type === 'user').map(m => m.id))
        draft.current = { id: retryKey(), text: joinLog(text, report), after }
      }
      const { id, text: content, after } = draft.current
      if (files.length) {
        const controller = new AbortController()
        abort.current = controller
        await uploadFeedback(id, name, content, files, setProgress, controller.signal)
      } else {
        await api.feedbackSubmit(name, content, after, again)
      }
      changed()
      setFiles([])
      setLog(null)
      setMessage('')
      setFirstNew('')
      onSent?.()
      await sync.current.running
      sync.current.rounds = 0
      void load()
    } catch (e) {
      const code = e instanceof Error ? e.message : String(e)
      if (code === 'cancelled') {
        setError(t('fbCancelled'))
      } else {
        setRetry(true)
        setError(t(errorKey(code)))
      }
    } finally {
      abort.current = null
      setSending(false)
    }
  }

  const tools = [
    ['fbAttach', Paperclip, () => picker.current?.click(), files.length >= 6],
    ['fbShot', Camera, () => grab(false), files.length >= 6],
    ['fbRecord', Video, () => grab(true), files.length >= 6],
    ['fbLog', FileText, () => void toggleLog(), false],
  ] as const

  return (
    <section className="fb" onDragOver={e => {
      if (e.dataTransfer.types.includes('Files')) {
        e.preventDefault()
        if (!sending) setDrag(true)
      }
    }} onDragLeave={e => {
      if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setDrag(false)
    }} onDrop={e => {
      e.preventDefault()
      setDrag(false)
      void add(e.dataTransfer.files)
    }} onPaste={e => {
      if (!e.clipboardData.files.length) return
      e.preventDefault()
      void add(e.clipboardData.files)
    }}>
      {drag && <div className="fb-drop">{t('fbDrop')}</div>}
      <header className="fb-head">
        <strong>{t('fbTitle')}</strong>
        <span className={syncError ? 'fb-status bad' : 'fb-status'} role="status">
          {t(syncing ? 'fbSyncing' : syncError ? 'fbSyncFailed' : 'fbSynced')}
        </span>
        <button type="button" className="btn-icon" title={t('fbRefresh')} aria-label={t('fbRefresh')}
          disabled={syncing} onClick={() => void load()}><RefreshCw size={14} /></button>
      </header>
      {syncError && <div className="fb-banner" role="alert">
        <span>{t(errorKey(syncError))}</span>
        <button type="button" className="link" disabled={syncing} onClick={() => void load()}>{t('fbRetryMedia')}</button>
      </div>}

      <div className="fb-list" ref={listRef} tabIndex={0} aria-label={t('fbHistory')}>
        <div className="fb-column">
          {items?.length === 0 && <p className="fb-empty">{t('fbEmpty')}</p>}
          {items?.map(m => {
            const incoming = m.type === 'admin'
            const { text, log } = splitLog(m.content)
            return <Fragment key={messageKey(m)}>
              {messageKey(m) === firstNew && <div className="fb-new"><span>{t('fbNew')}</span></div>}
              <article className={incoming ? 'fb-msg in' : 'fb-msg out'} data-unread={isUnread(m) ? m.id : undefined}>
                <span className="fb-meta">{incoming ? t('fbDev') : m.user_name || t('fbMe')} · {fmtTime(m.created_at)}</span>
                {text && <div className="fb-bubble">{text}</div>}
                {!!m.attachments?.length && <FeedbackMedia files={m.attachments} />}
                {log && <details className="fb-chip"><summary><FileText size={13} />{t('fbLogs')}</summary><pre>{log}</pre></details>}
              </article>
            </Fragment>
          })}
        </div>
      </div>

      <div className="fb-foot">
        <div className="fb-column">
          <input hidden ref={picker} type="file" multiple accept={accepted.join(',')} onChange={e => {
            if (e.target.files) void add(e.target.files)
            e.target.value = ''
          }} />
          <div className="fb-compose">
            <FeedbackMedia files={files} busy={sending} remove={i => {
              changed()
              setFiles(files.filter((_, j) => i !== j))
            }} />
            {log && <FeedbackLog text={report} minutes={minutes} disabled={sending}
              onMinutes={value => { changed(); setMinutes(value) }} />}
            <textarea
              aria-label={t('fbCompose')}
              rows={3}
              maxLength={MAX_MESSAGE}
              placeholder={t('fbComposePlaceholder')}
              value={message}
              readOnly={sending}
              onChange={e => { changed(); setMessage(e.target.value) }}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault()
                  void submit()
                }
              }}
            />
            {error && <p role="alert" className="error">{error}</p>}
            {sending && files.length > 0 && <div className="fb-line">
              <progress max={100} value={progress} aria-label={t('fbSending')} />
              <small>{progress < 100 ? progress + '%' : t('fbConfirming')}</small>
              {progress < 100 && <button type="button" className="btn-outline btn-xs" onClick={() => abort.current?.abort()}>{t('cancel')}</button>}
            </div>}
            <div className="fb-tools">
              {tools.map(([label, Icon, run, full]) => <button key={label} type="button"
                className="fb-tool" title={label === 'fbAttach' ? t('fbLimits') : t(label)} aria-label={t(label)}
                aria-pressed={label === 'fbLog' ? !!log : undefined} disabled={sending || full} onClick={run}>
                <Icon size={16} /><span>{t(label)}</span></button>)}
              <small>{files.length ? files.length + '/6 · ' + fileSize(files.reduce((n, f) => n + f.size, 0))
                : (navigator.platform.includes('Mac') ? '⌘' : 'Ctrl +') + ' Enter'}</small>
              <button type="button" className="btn-primary" disabled={sending || empty} onClick={() => void submit()}>
                <Send size={15} />{t(sending ? 'fbSending' : retry ? 'fbRetryMedia' : 'fbSend')}
              </button>
            </div>
          </div>
          <div className="fb-under">
            <label>{t('fbNickname')}<input type="text" maxLength={32} placeholder={t('fbNicknamePlaceholder')} value={nickname}
              disabled={sending} onChange={e => { changed(); onNickname(e.target.value) }} /></label>
            <p><ShieldCheck size={14} />{t(files.length ? 'fbMediaPrivacy' : 'fbTextPrivacy')}</p>
          </div>
        </div>
      </div>
    </section>
  )
}
