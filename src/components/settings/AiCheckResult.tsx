import { CircleCheck, CircleX, LoaderCircle } from 'lucide-react'
import type { AiCheck, AiCheckKind } from '../../api'
import { t, type Key } from '../../i18n'

/** 出问题的是哪一项，用于标红输入框和结果里的「需要检查」 */
export type AiField = 'base_url' | 'api_key' | 'model'

const KINDS: Record<AiCheckKind, { title: Key; hint: Key; field?: AiField }> = {
  ok: { title: 'aiCkOk', hint: 'aiCkOkHint' },
  url: { title: 'aiCkUrl', hint: 'aiCkUrlHint', field: 'base_url' },
  response: { title: 'aiCkResponse', hint: 'aiCkResponseHint', field: 'base_url' },
  network: { title: 'aiCkNetwork', hint: 'aiCkNetworkHint', field: 'base_url' },
  timeout: { title: 'aiCkTimeout', hint: 'aiCkTimeoutHint', field: 'base_url' },
  key: { title: 'aiCkKey', hint: 'aiCkKeyHint', field: 'api_key' },
  quota: { title: 'aiCkQuota', hint: 'aiCkQuotaHint', field: 'api_key' },
  model: { title: 'aiCkModel', hint: 'aiCkModelHint', field: 'model' },
  rate_limit: { title: 'aiCkRate', hint: 'aiCkRateHint' },
  server: { title: 'aiCkServer', hint: 'aiCkServerHint' },
  rejected: { title: 'aiCkRejected', hint: 'aiCkRejectedHint' },
}

const FIELD_LABEL: Record<AiField, Key> = { base_url: 'aiBaseUrl', api_key: 'aiApiKey', model: 'aiModel' }

export function badField(check: AiCheck | null): AiField | undefined {
  return check ? KINDS[check.kind].field : undefined
}

/** 测试连接的结果：结论、该改哪一项、怎么改，以及服务返回的原文 */
export function AiCheckResult({ check, checking, model, hasKey, unsaved }: {
  check: AiCheck | null
  checking: boolean
  model: string
  hasKey: boolean
  /** 测的是还没保存的值：成功时提醒保存 */
  unsaved: boolean
}) {
  if (checking) {
    return (
      <div className="sp-check busy" role="status">
        <LoaderCircle size={18} strokeWidth={2} className="spin" />
        <div><b>{t('aiCkRunning')}</b></div>
      </div>
    )
  }
  if (!check) return null
  const def = KINDS[check.kind]
  const ok = check.kind === 'ok'
  const vars = { model: model.trim(), status: check.status ?? '', ms: check.latency_ms }
  let hint = t(def.hint, vars)
  if (check.kind === 'key' && !hasKey) hint = t('aiCkKeyEmpty')
  if (check.kind === 'model' && !model.trim()) hint = t('aiCkModelEmpty')
  const Icon = ok ? CircleCheck : CircleX
  return (
    <div className={ok ? 'sp-check ok' : 'sp-check bad'} role={ok ? 'status' : 'alert'}>
      <Icon size={18} strokeWidth={2} />
      <div>
        <b>{t(def.title)}</b>
        {def.field && <span className="sp-check-field">{t('aiCkCheck', { field: t(FIELD_LABEL[def.field]) })}</span>}
        <p>{hint}</p>
        {!ok && check.model_listed === false && check.kind !== 'key' && <p>{t('aiCkNotListed', vars)}</p>}
        {ok && check.reply && <p className="sp-check-meta">{t('aiCkReply', { reply: check.reply })}</p>}
        {ok && unsaved && <p>{t('aiCkOkSave')}</p>}
        {!ok && (check.status || check.detail) && (
          <details>
            <summary>{check.status ? t('aiCkRawStatus', { status: check.status }) : t('aiCkRaw')}</summary>
            {check.detail && <pre>{check.detail}</pre>}
          </details>
        )}
      </div>
    </div>
  )
}
