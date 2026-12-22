import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, FileAudio, Image, Play, Video, X } from 'lucide-react'
import { fileSize, readMedia, type Attachment, type Media } from '../feedbackMedia'
import { t } from '../i18n'
import './FeedbackMedia.css'

function Player({ item, compact = false }: { item: Media; compact?: boolean }) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const [duration, setDuration] = useState('')
  const local = item instanceof File ? item : null
  const id = item instanceof File ? 0 : item.id
  const mime = item instanceof File ? item.type : item.mime
  const { name, size } = item
  const kind = mime.split('/')[0]
  // Do not download media in chat history until the user opens it.
  const placeholder = compact && (!(item instanceof File) || kind === 'audio')
  useEffect(() => {
    if (placeholder) return
    let disposed = false
    let src = ''
    setUrl('')
    setFailed(false)
    readMedia(local ?? { id, mime, size, name }).then(blob => {
      if (!disposed) {
        src = URL.createObjectURL(blob)
        setUrl(src)
      }
    }).catch(() => { if (!disposed) setFailed(true) })
    return () => {
      disposed = true
      if (src) URL.revokeObjectURL(src)
    }
  }, [local, id, mime, size, name, placeholder])

  const Icon = kind === 'audio' ? FileAudio : kind === 'video' ? Video : Image
  if (placeholder) return <><Icon size={22} /><small>{fileSize(item.size)}</small></>
  if (failed) return <small>{t('fbMediaError')}</small>
  if (!url) return <small>…</small>
  const onError = () => setFailed(true)
  if (kind === 'image') return <img src={url} alt={item.name} onError={onError} />
  if (kind === 'audio') return <audio controls src={url} onError={onError} />
  return <>
    <video playsInline controls={!compact} muted={compact} preload="metadata" src={url} onError={onError}
      onLoadedMetadata={e => {
        const v = e.currentTarget
        if (compact && Number.isFinite(v.duration)) {
          setDuration(Math.floor(v.duration / 60) + ':' + String(Math.floor(v.duration % 60)).padStart(2, '0'))
          v.currentTime = Math.min(0.2, v.duration / 2)
        }
      }} />
    {compact && <><Play className="fb-play" size={26} fill="white" /><span>{duration}</span></>}
  </>
}

interface Props {
  files: Media[]
  remove?: (index: number) => void
  busy?: boolean
}

const unavailable = { pending: 'fbChecking', blocked: 'fbBlocked', expired: 'fbExpired' } as const
/** 只有处理完成的副本可以打开，其余只显示状态 */
const ready = (f: Media) => f instanceof File || f.state === 'ready'

export function FeedbackMedia({ files: all, remove, busy }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [index, setIndex] = useState(-1)
  const files = all.filter(ready)
  const waiting = all.filter((f): f is Attachment => !ready(f))
  const current = files[index]
  const step = (by: number) => setIndex(i => (i + by + files.length) % files.length)
  const key = (f: Media, i: number) => f instanceof File ? [f.name, f.size, f.lastModified, i].join(':') : f.id
  useEffect(() => {
    if (!files.length) setIndex(-1)
  }, [files.length])
  if (!all.length) return null
  return <>
    <div className={'fb-media' + (remove ? ' draft' : '')}>
      {files.map((file, i) => <div key={key(file, i)} className="fb-tile">
        <button type="button" title={file.name} aria-label={file.name} className="fb-thumb"
          onClick={() => { setIndex(i); dialog.current?.showModal() }}>
          <Player item={file} compact />
        </button>
        {remove && <button type="button" className="fb-remove" title={t('fbRemove')} disabled={busy}
          onClick={() => remove(i)}><X size={13} /></button>}
      </div>)}
      {waiting.map(f => <div key={f.id} className="fb-tile">
        <button type="button" className="fb-thumb" title={f.name} disabled>
          <small>{t(unavailable[f.state as keyof typeof unavailable] ?? 'fbBlocked')}</small>
        </button>
      </div>)}
    </div>
    <dialog className="fb-viewer" ref={dialog} onClose={() => setIndex(-1)} aria-label={t('fbMediaPreview')}
      onKeyDown={e => {
        if (e.target instanceof HTMLMediaElement) return
        if (e.key === 'ArrowLeft') step(-1)
        if (e.key === 'ArrowRight') step(1)
      }}>
      {current && <>
        <div className="fb-line"><strong>{current.name}</strong>
          <button className="btn-icon" title={t('close')} onClick={() => dialog.current?.close()}><X size={17} /></button>
        </div>
        <div className="fb-screen"><Player key={key(current, index)} item={current} /></div>
        <div className="fb-actions">
          <small>{fileSize(current.size)} · {index + 1} / {files.length}</small>
          {files.length > 1 && <>
            <button className="btn-icon" title={t('fbPrev')} onClick={() => step(-1)}><ChevronLeft size={18} /></button>
            <button className="btn-icon" title={t('fbNext')} onClick={() => step(1)}><ChevronRight size={18} /></button>
          </>}
          {remove && <button className="btn-outline" disabled={busy} onClick={() => {
            dialog.current?.close()
            setIndex(-1)
            remove(index)
          }}>{t('fbRemove')}</button>}
        </div>
      </>}
    </dialog>
  </>
}
