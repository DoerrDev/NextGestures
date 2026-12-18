import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, RefreshCw, Send, ShieldCheck } from 'lucide-react'
import { api } from '../api'
import { buildReport, type Snapshot } from '../feedbackLog'
import { t } from '../i18n'
import { isPageActive, onPageActiveChange } from '../pageActive'

interface Props {
  nickname: string
  busy: boolean
  onSent: () => void
  onBusy: (value: boolean) => void
}

const clock = (ms: number) => new Date(ms).toTimeString().slice(0, 5)

export function FeedbackLogs({ nickname, busy, onSent, onBusy }: Props) {
  const [snapshot, setSnapshot] = useState<{ data: Snapshot; now: number }>()
  const [minutes, setMinutes] = useState(60)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [preview, setPreview] = useState('')
  const [confirming, setConfirming] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const refresh = async () => {
    setLoading(true)
    setError('')
    setSent(false)
    try {
      const data = await api.diagnosticSnapshot()
      setSnapshot({ data, now: Date.now() })
    } catch (e) {
      setSnapshot(undefined)
      setError(t('fbLoadFailed') + String(e))
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    void refresh()
    return onPageActiveChange(() => {
      if (isPageActive() && !dialog.current?.open) void refresh()
    })
  }, [])
  const report = useMemo(() => snapshot && buildReport(snapshot.data, minutes, snapshot.now), [snapshot, minutes])
  const peak = Math.max(1, ...(report?.bars ?? []))
  const open = (confirm: boolean) => {
    if (!report?.text) return
    setError('')
    setSent(false)
    setConfirming(confirm)
    setPreview(report.text)
    dialog.current?.showModal()
  }
  const send = async () => {
    if (busy || !preview || !nickname.trim()) return
    setSending(true)
    onBusy(true)
    setError('')
    try {
      await api.feedbackSubmit(nickname.trim(), preview)
      dialog.current?.close()
      setSent(true)
      onSent()
    } catch (e) {
      setError(t('fbSendFailed') + String(e))
    } finally {
      setSending(false)
      onBusy(false)
    }
  }
  return <aside className="fb-logs">
    <div className="fb-line"><Activity size={17} /><strong>{t('fbLogs')}</strong>
      <button className="btn-icon" title={t('fbRefresh')} disabled={loading || busy} onClick={refresh}>
        <RefreshCw size={14} className={loading ? 'spin' : ''} />
      </button>
    </div>
    <p>{t('fbLogHint')}</p>
    <div className="fb-log-card">
      <div className="fb-line"><strong>{t('fbLogRange')}</strong><span>{report ? report.bytes + ' B' : '—'}</span></div>
      <select aria-label={t('fbLogRange')} value={minutes} onChange={e => {
        setMinutes(Number(e.target.value))
        setSent(false)
        void refresh()
      }} disabled={loading || busy}>
        <option value={15}>{t('fb15min')}</option>
        <option value={60}>{t('fb1hour')}</option>
        <option value={1440}>{t('fb24hours')}</option>
      </select>
      {report && snapshot && <>
        {report.text ? <div className="fb-bars" aria-hidden="true">
          {report.bars.map((v, i) => <i key={i} style={{ height: v ? Math.max(8, v / peak * 100) + '%' : 0 }} />)}
        </div> : <p>{t('fbNoLogs')}</p>}
        <div className="fb-line fb-axis"><span>{clock(report.start)}</span><span>{clock(snapshot.now)}</span></div>
        <div className="fb-line">{t('fbSystem')}<span>{snapshot.data.os}</span></div>
        <div className="fb-line">NextGestures<span>v{snapshot.data.version}</span></div>
      </>}
      <button className="btn-outline" disabled={!report?.text || loading || busy} onClick={() => open(false)}>{t('fbPreviewLog')}</button>
      <button className="btn-primary" disabled={!report?.text || loading || busy}
        onClick={() => open(true)}><Send size={15} />{t('fbSendLog')}</button>
    </div>
    {sent && <p role="status" className="fb-success">{t('fbLogSent')}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    <p className="fb-privacy"><ShieldCheck size={16} />{t('fbPrivacy')}</p>
    <dialog ref={dialog} className="fb-dialog" aria-labelledby="fb-log-title" onCancel={e => { if (sending) e.preventDefault() }}>
      <strong id="fb-log-title">{t(confirming ? 'fbSendLog' : 'fbPreviewLog')}</strong>
      <p>{t('fbLogConfirm')}</p>
      <pre>{preview}</pre>
      {!nickname.trim() && <p className="error">{t('fbNeedName')}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="fb-actions">
        <button className="btn-outline" disabled={sending} onClick={() => dialog.current?.close()}>{t('cancel')}</button>
        <button className="btn-primary" disabled={!nickname.trim() || busy} onClick={send}>
          <Send size={15} />{sending ? t('fbSending') : t(confirming ? 'fbConfirmLog' : 'fbSendLog')}
        </button>
      </div>
    </dialog>
  </aside>
}
