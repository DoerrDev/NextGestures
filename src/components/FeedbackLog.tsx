import { useRef } from 'react'
import { t } from '../i18n'

interface Props {
  text: string
  minutes: number
  disabled: boolean
  onMinutes: (minutes: number) => void
}

/** 已附加到草稿的诊断日志：可以改时间范围，发送前能看到完整内容 */
export function FeedbackLog({ text, minutes, disabled, onMinutes }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  return <>
    <div className="fb-log">
      <strong>{t('fbLogs')}</strong>
      <select aria-label={t('fbLogRange')} value={minutes} disabled={disabled} onChange={e => onMinutes(Number(e.target.value))}>
        <option value={15}>{t('fb15min')}</option>
        <option value={60}>{t('fb1hour')}</option>
        <option value={1440}>{t('fb24hours')}</option>
      </select>
      {text
        ? <button type="button" className="link" onClick={() => dialog.current?.showModal()}>{t('fbPreviewLog')}</button>
        : <small>{t('fbNoLogs')}</small>}
    </div>
    <dialog ref={dialog} className="fb-dialog" aria-labelledby="fb-log-title">
      <strong id="fb-log-title">{t('fbPreviewLog')}</strong>
      <p>{t('fbLogConfirm')} {t('fbPrivacy')}</p>
      <pre>{text}</pre>
      <div className="fb-actions">
        <button type="button" className="btn-outline" onClick={() => dialog.current?.close()}>{t('close')}</button>
      </div>
    </dialog>
  </>
}
