import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import { ArrowLeft, BookOpen, ChevronRight, CircleHelp, Clock, ExternalLink, Lightbulb, Paperclip, Plus, Send, Sparkles, UserRound, Wrench, X } from 'lucide-react'
import type { AiSettings } from '../api'
import { t } from '../i18n'
import { FeedbackPane } from './FeedbackPane'
import './HelpPane.css'

type Mode = 'bug' | 'feature'
type Step = { tool: string; label: string; url: string | null; title?: string; ok: boolean }
type Reply = { answer: string; draft: string; file_request: string; steps: Step[] }
type Entry = { role: 'user' | 'assistant'; content: string; reply?: Reply; attachment?: string }
type Conversation = { id: string; mode: Mode; updated: number; messages: Entry[]; sent?: boolean }
type Attachment = { name: string; text: string }

const STORE = 'ng-help-conversations-v1'
const MODES = {
  bug: { title: 'haBug', desc: 'haBugDesc', action: 'haBugGo', Icon: Wrench },
  feature: { title: 'haFeature', desc: 'haFeatureDesc', action: 'haFeatureGo', Icon: Lightbulb },
} as const
const QUESTIONS = ['haQ1', 'haQ2', 'haQ3', 'haQ4', 'haQ5'] as const
const isLegacyToolReply = (message: Entry) =>
  message.role === 'assistant' && /<\/?[\s|｜]*DSML[\s|｜]+(?:calls|function_calls|invoke)\b/.test(message.content)

function loadChats(): Conversation[] {
  try {
    const saved: (Omit<Conversation, 'mode'> & { mode: Mode | 'docs' })[] = JSON.parse(localStorage.getItem(STORE) ?? '[]')
    return Array.isArray(saved) ? saved.flatMap<Conversation>((chat) => {
      if (!chat || !Array.isArray(chat.messages)) return []
      if (chat.mode === 'feature') return [{ ...chat, mode: 'feature' as const }]
      if (chat.mode === 'bug' || chat.mode === 'docs') return [{ ...chat, mode: 'bug' as const }]
      return []
    }) : []
  } catch {
    return []
  }
}

function isOfficialGuide(link: string): boolean {
  try {
    const url = new URL(link)
    return ['https://ng.sayhey.top', 'https://doerrdev.github.io'].includes(url.origin) && url.pathname.startsWith('/NG-Doc/') &&
      !url.username && !url.password && !url.search
  } catch {
    return false
  }
}

function guidesFrom(steps: Step[]) {
  const seen = new Set<string>()
  return steps.flatMap((step) => {
    const url = step.url
    if (!step.ok || step.tool !== 'document' || !url || !isOfficialGuide(url) || seen.has(url)) return []
    seen.add(url)
    return [{ url, title: step.title || t('haDocument') }]
  })
}

function SourceLink({ url, children }: { url: string; children: ReactNode }) {
  const [error, setError] = useState(false)
  return <>
    <a className="ha-link" href={url} target="_blank" rel="noreferrer" onClick={(event) => {
      if (!isTauri()) return
      event.preventDefault()
      setError(false)
      void invoke('help_open_source', { url }).catch(() => setError(true))
    }}>{children}</a>
    {error && <small role="status" className="error">{t('haOpenFailed')}</small>}
  </>
}

function GuideLinks({ steps }: { steps: Step[] }) {
  const guides = guidesFrom(steps)
  return guides.length > 0 && <div className="ha-guides">
    {guides.map(({ url, title }) => <div key={url}>
      <BookOpen size={14} />
      <SourceLink url={url}>{title}<ExternalLink size={12} aria-hidden="true" /></SourceLink>
    </div>)}
  </div>
}

function Checked({ steps, working = false }: { steps: Step[]; working?: boolean }) {
  if (!steps.length && !working) return null
  return (
    <details className="ha-steps">
      <summary>{working ? t('haWorking') : t('haSteps', { n: steps.length })}</summary>
      {steps.map((step, index) => {
        const label = step.tool.startsWith('github_') ? 'haGithub' : step.tool === 'document' ? 'haDocument'
          : step.tool === 'attachment' ? 'haAttachment' : 'haDiagnostics'
        return <div className="ha-step" key={index}>
          <span>{t(label)}{(step.title || step.label) && ` · ${step.title || step.label}`}</span>
          {!step.ok && <span className="error">{t('haToolError')}</span>}
          {step.url && /^https:\/\//.test(step.url) && <SourceLink url={step.url}>{t('haOpenSource')}</SourceLink>}
        </div>
      })}
    </details>
  )
}

interface Props {
  ai: AiSettings
  unread: number
  /** 变化时打开与作者的对话 */
  feedback: number
  nickname: string
  onNickname: (name: string) => void
  /** 打开 设置 › AI 模型 */
  onAiService: () => void
  /** 在浏览器打开使用文档 */
  onDocs: () => void
}

export function HelpPane({ ai, unread, feedback, nickname, onNickname, onAiService, onDocs }: Props) {
  const [chats, setChats] = useState(loadChats)
  const [chat, setChat] = useState<Conversation | null>(null)
  const [page, setPage] = useState<'home' | 'chat' | 'author'>('home')
  const [history, setHistory] = useState(false)
  const [input, setInput] = useState('')
  const [attachment, setAttachment] = useState<Attachment>()
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [steps, setSteps] = useState<Step[]>([])
  const [error, setError] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const sendLock = useRef(false)
  const modelReady = Boolean(ai.model.trim() && ai.base_url.trim())

  const remember = (current: Conversation) => {
    setChat(current)
    if (!current.messages.length) return
    setChats((previous) => {
      const next = [current, ...previous.filter(({ id }) => id !== current.id)].slice(0, 16)
      try { localStorage.setItem(STORE, JSON.stringify(next)) } catch { /* Keep history for this session. */ }
      return next
    })
  }

  useEffect(() => {
    const list = listRef.current
    if (list) list.scrollTop = list.scrollHeight
  }, [chat?.messages, steps, page, error])

  const send = async (current: Conversation, value: string, file?: Attachment, retry = false) => {
    if (!modelReady || sendLock.current || !value.trim()) return
    sendLock.current = true
    setBusy(true)
    setError('')
    setSteps([])
    const user: Entry = { role: 'user', content: value.trim(), attachment: file?.name }
    const request = retry ? current : { ...current, updated: Date.now(), messages: [...current.messages, user].slice(-20) }
    remember(request)
    if (!retry) setInput('')
    const progress = new Channel<Step>((step) => setSteps((previous) => [...previous, step]))
    try {
      const reply = await invoke<Reply>('help_answer', {
        mode: current.mode,
        messages: request.messages.map(({ role, content, reply }) => ({
          role,
          content,
          guides: reply ? guidesFrom(reply.steps).map(({ url }) => url) : [],
        })),
        attachment: file ?? null,
        progress,
      })
      const response: Entry = { role: 'assistant', content: reply.answer, reply }
      remember({ ...request, updated: Date.now(), messages: [...request.messages, response].slice(-20) })
      setAttachment(undefined)
    } catch (e) {
      setError(String(e))
    } finally {
      sendLock.current = false
      setBusy(false)
    }
  }

  const start = (mode: Mode, question?: string) => {
    if (busy || !modelReady) return
    const current: Conversation = { id: crypto.randomUUID(), mode, updated: Date.now(), messages: [] }
    setError('')
    setSteps([])
    setInput('')
    setAttachment(undefined)
    setHistory(false)
    setChat(current)
    setPage('chat')
    if (question) void send(current, question)
  }

  const openChat = (current: Conversation) => {
    setChat(current)
    setInput('')
    setAttachment(undefined)
    setError('')
    setSteps([])
    setHistory(false)
    setPage('chat')
  }

  const openAuthor = (message = '') => {
    setDraft(message)
    setHistory(false)
    setPage('author')
  }
  useEffect(() => { if (feedback) openAuthor() }, [feedback])

  const choose = async (file: File | undefined) => {
    if (!file) return
    setError('')
    try {
      if (file.size > 24_000) throw new Error()
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      if (text.includes('\0') || !text.trim()) throw new Error()
      setAttachment({ name: file.name, text })
    } catch {
      setError(t('haAttachError'))
    }
  }

  const submit = () => {
    if (chat) void send(chat, input.trim() || (attachment ? t('haAttachAsk') : ''), attachment)
  }
  const last = chat?.messages.at(-1)
  const legacyQuestion = last && isLegacyToolReply(last) ? chat?.messages.at(-2) : undefined
  const requestedFile = last?.reply?.file_request
  const modeTabs = <div className="ha-toggle">
    <button type="button" disabled={!modelReady || busy} aria-pressed={page === 'chat'}
      onMouseDown={(event) => { if (page === 'chat') event.preventDefault() }}
      onClick={() => { if (page !== 'chat') chat ? openChat(chat) : start('bug') }}><Sparkles size={14} />{t('haAsk')}</button>
    <button type="button" disabled={busy} aria-pressed={page === 'author'}
      onClick={() => openAuthor()}><UserRound size={14} />{t('haWrite')}{unread > 0 && <b>{unread}</b>}</button>
  </div>

  const recent = (all: boolean) => (
    <div className="ha-recent">
      {(all ? chats : chats.slice(0, 3)).map((item) => {
        const { Icon } = MODES[item.mode]
        return <button type="button" key={item.id} disabled={busy} onClick={() => openChat(item)}>
          <Icon size={15} /><span>{item.messages[0]?.content || t(MODES[item.mode].title)}</span>
          {item.sent && <small>{t('haSent')}</small>}
          <time>{new Date(item.updated).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' })}</time>
        </button>
      })}
      {!all && <button type="button" disabled={busy} onClick={() => openAuthor()}>
        <UserRound size={15} /><span>{t('haAuthorGo')}</span>{unread > 0 && <b>{unread}</b>}<ChevronRight size={14} />
      </button>}
      {all && chats.length === 0 && <p>{t('haEmpty')}</p>}
    </div>
  )

  return (
    <section className="ha" data-keep-window={page === 'author' || busy || !!input || !!attachment || !!draft}>
      <div className="ha-head">
        {page !== 'home' && <button type="button" className="btn-outline" disabled={busy} onClick={() => {
          setPage('home')
          setHistory(false)
        }}><ArrowLeft size={15} />{t('haBack')}</button>}
        <h2 id="sp-title">{page === 'author' ? t('haAuthor') : page === 'chat' && chat ? t(MODES[chat.mode].title) : t('navHelp')}</h2>
        <span className={`ha-model ${modelReady ? '' : 'missing'}`} title={t('haShared')}>
          <Sparkles size={13} />{modelReady ? ai.model : t('haNoModel')}
        </span>
        {page === 'chat' && <>
          <button type="button" className="btn-outline" disabled={busy} aria-expanded={history}
            onClick={() => setHistory(!history)}><Clock size={15} />{t('haHistory')}</button>
          <button type="button" className="btn-outline" disabled={busy || !modelReady}
            onClick={() => start(chat?.mode ?? 'bug')}><Plus size={15} />{t('haNew')}</button>
        </>}
      </div>

      {!modelReady && <div className="ha-banner"><CircleHelp size={17} /><span>{t('haNoModelHint')}</span>
        <button type="button" className="btn-outline" onClick={onAiService}>{t('haConfigure')}</button>
      </div>}

      {page === 'home' && <>
        <div className="ha-hello"><div className="ha-avatar"><Sparkles size={24} /></div>
          <div><h3>{t('haHello')}</h3><p>{t('haIntro')}</p></div>
        </div>
        <div className="ha-cards">
          {(['bug', 'feature'] as const).map((mode) => {
            const { title, desc, action, Icon } = MODES[mode]
            return <button key={mode} type="button" className={`ha-card ${mode}`} disabled={!modelReady} onClick={() => start(mode)}>
              <span className="ha-icon"><Icon size={19} /></span>
              <strong>{t(title)}</strong><span className="ha-desc">{t(desc)}</span>
              <span className="ha-action">{t(action)}<ChevronRight size={14} /></span>
            </button>
          })}
          <button type="button" className="ha-card author" onClick={() => openAuthor()}>
            <span className="ha-icon"><UserRound size={19} /></span>
            <strong>{t('haAuthor')}</strong><span className="ha-desc">{t('haAuthorDesc')}</span>
            <span className="ha-action">{t('haAuthorGo')}<ChevronRight size={14} />{unread > 0 && <b>{unread}</b>}</span>
          </button>
          {/* 文档不依赖 AI 配置，没配模型时也能用 */}
          <button type="button" className="ha-card docs" onClick={onDocs}>
            <span className="ha-icon"><BookOpen size={19} /></span>
            <strong>{t('haDocs')}</strong><span className="ha-desc">{t('haDocsDesc')}</span>
            <span className="ha-action">{t('haDocsGo')}<ExternalLink size={13} /></span>
          </button>
        </div>
        <h3 className="ha-section">{t('haCommon')}</h3>
        <div className="ha-questions">{QUESTIONS.map((key) => <button key={key} type="button" disabled={!modelReady}
          onClick={() => start('bug', t(key))}><CircleHelp size={14} />{t(key)}</button>)}</div>
        <h3 className="ha-section">{t('haRecent')}</h3>{recent(false)}
      </>}

      {page === 'author' && <>
        {modeTabs}
        <div className="sp-card sp-feedback"><FeedbackPane nickname={nickname} onNickname={onNickname} initialMessage={draft}
          onSent={() => { if (draft && chat) remember({ ...chat, sent: true, updated: Date.now() }); setDraft('') }} /></div>
      </>}

      {page === 'chat' && chat && <>
        {history && <div className="ha-history">
          {recent(true)}
          {chats.length > 0 && <button type="button" className="btn-outline"
            onClick={() => {
              if (!window.confirm(t('haClearConfirm'))) return
              try { localStorage.removeItem(STORE) } catch { /* Storage may be unavailable. */ }
              setChats([])
              start(chat.mode)
            }}>{t('haClear')}</button>}
        </div>}
        <div className="ha-chat" ref={listRef} aria-live="polite">
          {chat.messages.length === 0 && <div className="ha-welcome"><Sparkles size={22} /><p>{t(MODES[chat.mode].desc)}</p></div>}
          {chat.messages.filter((message) => !isLegacyToolReply(message)).map((message, index) => (
            <div className={`ha-row ${message.role}`} key={index}>
              <span aria-hidden="true" className="ha-avatar">{message.role === 'assistant' ? <Sparkles size={16} /> : <UserRound size={16} />}</span>
              <div className="ha-message">
                {message.reply && <Checked steps={message.reply.steps} />}
                <div className="ha-bubble">{message.content}{message.attachment && <small><Paperclip size={13} />{message.attachment}</small>}</div>
                {message.reply && <GuideLinks steps={message.reply.steps} />}
                {message.reply?.draft && <div className="ha-followup">
                  <strong>{t('haDraft')}</strong><p>{message.reply.draft}</p>
                  <button type="button" className="btn-outline" disabled={busy} onClick={() => openAuthor(message.reply!.draft)}>{t('haReview')}</button>
                </div>}
              </div>
            </div>
          ))}
          {busy && <div className="ha-row assistant"><span className="ha-avatar"><Sparkles size={16} /></span>
            <div className="ha-message"><Checked steps={steps} working /></div></div>}
          {legacyQuestion?.role === 'user' && <div className="ha-error" role="status">
            <span>{t('haOldToolReply')}</span>
            <button type="button" className="btn-outline" disabled={!modelReady || busy}
              onClick={() => void send({ ...chat, messages: chat.messages.slice(0, -1) }, legacyQuestion.content, attachment, true)}>
              {t('haRetry')}
            </button>
          </div>}
          {!busy && last?.role === 'user' && <Checked steps={steps} />}
          {(error || (!busy && last?.role === 'user')) && <div className="ha-error" role={error ? 'alert' : 'status'}><span>{error || t('haUnanswered')}</span>
            {!busy && last?.role === 'user' && <button type="button" className="btn-outline" disabled={!modelReady}
              onClick={() => void send(chat, last.content, attachment, true)}>{t('haRetry')}</button>}</div>}
        </div>
        <div className="ha-composer">
          {requestedFile && <div className="ha-followup"><strong>{requestedFile}</strong><p>{t('haAttachHint')}</p></div>}
          {attachment && <div className="ha-file"><Paperclip size={14} /><span>{attachment.name}</span>
            <button type="button" className="btn-icon" disabled={busy} title={t('haRemove')} onClick={() => setAttachment(undefined)}><X size={14} /></button></div>}
          {attachment && !requestedFile && <p className="ha-note">{t('haAttachHint')}</p>}
          <textarea aria-label={t('haAsk')} rows={3} maxLength={4000} value={input}
            placeholder={t('haPlaceholder')} onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && event.ctrlKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                submit()
              }
            }} />
          <div className="ha-compose-controls">
            {modeTabs}
            <input ref={fileRef} type="file" hidden accept=".txt,.log,.md,.json,.toml,.yaml,.yml,.ini,.csv,.xml" onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              void choose(file)
            }} />
            <button type="button" className="btn-icon" disabled={busy || !modelReady} aria-label={t('haChoose')} title={t('haAttachHint')}
              onClick={() => fileRef.current?.click()}><Paperclip size={17} /></button>
            <button type="button" className="btn-primary" disabled={!modelReady || busy || (!input.trim() && !attachment)}
              onClick={submit}><Send size={15} />{t('haSend')}</button>
          </div>
        </div>
        <small className="ha-note">{t('haPrivacy')}</small>
      </>}
    </section>
  )
}
