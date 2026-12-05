import { Fragment, useState } from 'react'
import {
  AppWindow,
  Circle,
  CircleSlash,
  Ellipsis,
  ExternalLink,
  Globe,
  Keyboard,
  ListOrdered,
  Pin,
  Play,
  Scissors,
  Trash2,
  type LucideIcon,
} from 'lucide-react'
import { api, type Action, type AiAction } from '../api'
import { t, type Key } from '../i18n'
import { keyLabel } from '../keyLabels'
import { parseCurl } from '../curl'
import { aiIcon } from './aiIcons'
import { HotkeyRecorder } from './HotkeyRecorder'
import { KeySequenceRecorder } from './KeySequenceRecorder'
import { ProgramPicker } from './ProgramPicker'

interface Props {
  action: Action
  aiActions: AiAction[]
  onChange: (action: Action) => void
  onError: (msg: string) => void
  onRecordingChange: (recording: boolean) => void
  /** 编辑区内其他录制进行中，禁止开始新的按键录制 */
  recordDisabled?: boolean
}

type EditorKind = Exclude<Action['kind'], 'command' | 'ai_custom' | 'unsupported'>

const KIND_LABEL: Record<EditorKind, Key> = {
  none: 'actionNone',
  launch_app: 'actionLaunchApp',
  hotkey: 'actionHotkey',
  key_sequence: 'actionKeySequence',
  open_url: 'actionOpenUrl',
  http_request: 'actionHttpRequest',
  screenshot: 'actionScreenshot',
  pin: 'actionPin',
  record_region: 'actionRecordRegion',
}

/** 图标网格里直接露出的常用动作，其余收在「更多」里 */
const COMMON_TILES: { kind: EditorKind; label: Key; icon: LucideIcon }[] = [
  { kind: 'hotkey', label: 'tileHotkey', icon: Keyboard },
  { kind: 'open_url', label: 'tileOpenUrl', icon: ExternalLink },
  { kind: 'launch_app', label: 'tileLaunchApp', icon: AppWindow },
  { kind: 'screenshot', label: 'tileScreenshot', icon: Scissors },
  { kind: 'pin', label: 'tilePin', icon: Pin },
  { kind: 'record_region', label: 'tileRecordRegion', icon: Circle },
]

const MORE_TILES: { kind: EditorKind; label: Key; icon: LucideIcon }[] = [
  { kind: 'key_sequence', label: 'tileKeySequence', icon: ListOrdered },
  { kind: 'http_request', label: 'tileHttpRequest', icon: Globe },
  { kind: 'none', label: 'tileNone', icon: CircleSlash },
]

const isMoreKind = (kind: Action['kind']) => kind === 'command' || MORE_TILES.some((tile) => tile.kind === kind)

/** 自定义 AI 动作在主网格里最多露出的个数，其余收进「更多」 */
const INLINE_CUSTOM = 4

function KindTiles({ action, aiActions, onPick, onPickCustom }: {
  action: Action
  aiActions: AiAction[]
  onPick: (kind: EditorKind) => void
  onPickCustom: (id: string) => void
}) {
  const kind = action.kind
  const customIndex = action.kind === 'ai_custom' ? aiActions.findIndex((a) => a.id === action.id) : -1
  const [moreOpen, setMoreOpen] = useState(() => isMoreKind(kind) || customIndex >= INLINE_CUSTOM)
  const customTile = (a: AiAction) => {
    const Icon = aiIcon(a.icon)
    const on = action.kind === 'ai_custom' && action.id === a.id
    return (
      <button key={a.id} type="button" role="radio" aria-checked={on} className={on ? 'tile on' : 'tile'}
        title={a.name} onClick={() => !on && onPickCustom(a.id)}>
        <Icon size={16} strokeWidth={2} />
        <span className="tile-name">{a.name || '新动作'}</span>
      </button>
    )
  }
  const tile = ({ kind: k, label, icon: Icon }: (typeof COMMON_TILES)[number]) => (
    <button
      key={k}
      type="button"
      role="radio"
      aria-checked={kind === k}
      className={kind === k ? 'tile on' : 'tile'}
      title={t(KIND_LABEL[k])}
      onClick={() => kind !== k && onPick(k)}
    >
      <Icon size={16} strokeWidth={2} />
      {t(label)}
    </button>
  )
  return (
    <div className="tiles" role="radiogroup" aria-label={t('actionKind')}>
      {COMMON_TILES.map(tile)}
      {aiActions.slice(0, INLINE_CUSTOM).map(customTile)}
      <button
        type="button"
        className={moreOpen || isMoreKind(kind) || customIndex >= INLINE_CUSTOM ? 'tile on more' : 'tile more'}
        aria-expanded={moreOpen}
        onClick={() => setMoreOpen(!moreOpen)}
      >
        <Ellipsis size={16} strokeWidth={2} />
        {t('tileMore')}
      </button>
      {moreOpen && aiActions.slice(INLINE_CUSTOM).map(customTile)}
      {moreOpen && MORE_TILES.map(tile)}
    </div>
  )
}

function blank(kind: EditorKind): Action {
  switch (kind) {
    case 'screenshot':
    case 'pin':
    case 'record_region':
      return { kind }
    case 'launch_app':
      return { kind, app_id: '', name: '' }
    case 'hotkey':
      return { kind, keys: [] }
    case 'key_sequence':
      return { kind }
    case 'open_url':
      return { kind, url: 'https://www.google.com/search?q={selection}' }
    case 'http_request':
      return { kind, method: 'POST', url: 'https://', headers: [], body: '', response: 'notice' }
    default:
      return { kind: 'none' }
  }
}

export function ActionEditor({ action, aiActions, onChange, onError, onRecordingChange, recordDisabled = false }: Props) {
  const [curlText, setCurlText] = useState('')
  const [httpTab, setHttpTab] = useState<'headers' | 'body' | 'response'>('headers')
  const isAiAction = action.kind === 'ai_custom'
  const canTest = action.kind === 'launch_app' || action.kind === 'hotkey' || action.kind === 'open_url' || action.kind === 'command'
    || action.kind === 'http_request' || action.kind === 'screenshot' || action.kind === 'pin'
    || action.kind === 'record_region'

  const test = async () => {
    try {
      await api.testAction(action)
    } catch (e) {
      onError(String(e))
    }
  }

  return (
    <>
      <KindTiles action={action} aiActions={aiActions} onPick={(kind) => onChange(blank(kind))}
        onPickCustom={(id) => onChange({ kind: 'ai_custom', id })} />
      {action.kind === 'unsupported' && <p className="field-note">{t('actionUnsupportedHint')}</p>}
      {action.kind === 'screenshot' && (
        <p className="field-note">{t('screenshotActionHint')}</p>
      )}
      {action.kind === 'pin' && (
        <p className="field-note">{t('pinActionHint')}</p>
      )}
      {action.kind === 'record_region' && (
        <p className="field-note">{t('recordActionHint')}</p>
      )}
      {isAiAction && (
        <p className="field-note">{t('aiActionHint')}</p>
      )}

      {action.kind === 'command' && <p className="field-note">{t('legacyCommandHint')}</p>}
      {(action.kind === 'launch_app' || action.kind === 'command') && (
        <ProgramPicker
          selected={action.kind === 'launch_app' && action.app_id
            ? { id: action.app_id, name: action.name }
            : undefined}
          onSelect={(app) => onChange({ kind: 'launch_app', app_id: app.id, name: app.name })}
        />
      )}

      {action.kind === 'hotkey' && (
        <div className="field">
          <label>{t('keys')}</label>
          <HotkeyRecorder keys={action.keys} onChange={(keys) => onChange({ ...action, keys })}
            onRecordingChange={onRecordingChange} disabled={recordDisabled} />
        </div>
      )}

      {action.kind === 'key_sequence' && (
        <KeySequenceRecorder
          action={action}
          onChange={onChange}
          onError={onError}
          onRecordingChange={onRecordingChange}
        />
      )}

      {action.kind === 'open_url' && (
        <div className="field">
          <label htmlFor="action-url">{t('url')}</label>
          <input
            id="action-url"
            type="text"
            value={action.url}
            placeholder="https://www.google.com/search?q={selection}"
            onChange={(e) => onChange({ ...action, url: e.target.value })}
          />
          <p className="card-desc" style={{ whiteSpace: 'normal', marginTop: 6 }}>
            {t('urlHint')}
          </p>
        </div>
      )}

      {action.kind === 'http_request' && (() => {
        const headers = action.headers ?? []
        const response = action.response ?? 'notice'
        const setHeaders = (next: { name: string; value: string }[]) => onChange({ ...action, headers: next })
        const importCurl = () => {
          const parsed = parseCurl(curlText)
          if (!parsed) return onError(t('curlParseFailed'))
          onChange({ ...action, ...parsed })
          setCurlText('')
        }
        return (
          <>
            <details className="http-curl">
              <summary>{t('curlImport')}</summary>
              <textarea rows={3} value={curlText} aria-label={t('curlImport')}
                placeholder="curl -X POST https://… -H '…' -d '…'" onChange={(e) => setCurlText(e.target.value)} />
              <button type="button" className="btn-outline subtle" disabled={!curlText.trim()} onClick={importCurl}>
                {t('curlImportBtn')}
              </button>
            </details>

            <div className="field">
              <label htmlFor="http-url">{t('url')}</label>
              <div className="http-url-row">
                <select value={action.method} aria-label={t('httpMethod')}
                  onChange={(e) => onChange({ ...action, method: e.target.value })}>
                  {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
                <input id="http-url" type="text" value={action.url} placeholder="https://example.com/api"
                  onChange={(e) => onChange({ ...action, url: e.target.value })} />
              </div>
            </div>

            <div className="http-tabs" role="tablist">
              {(['headers', 'body', 'response'] as const).map((id) => (
                <button key={id} type="button" role="tab" aria-selected={httpTab === id}
                  className={httpTab === id ? 'http-tab on' : 'http-tab'} onClick={() => setHttpTab(id)}>
                  {t(id === 'headers' ? 'httpHeaders' : id === 'body' ? 'httpBody' : 'httpResponse')}
                  {id === 'headers' && headers.length > 0 && <span className="http-count">{headers.length}</span>}
                </button>
              ))}
            </div>

            {httpTab === 'headers' && (
              <div className="http-panel">
                {headers.length > 0 && (
                  <div className="http-headers">
                    {headers.map((h, i) => (
                      <Fragment key={i}>
                        <input type="text" placeholder="Content-Type" aria-label={t('httpHeaderName')} value={h.name}
                          onChange={(e) => setHeaders(headers.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                        <input type="text" placeholder="application/json" aria-label={t('httpHeaderValue')} value={h.value}
                          onChange={(e) => setHeaders(headers.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
                        <button type="button" className="http-remove-header" aria-label={t('httpRemoveHeader')}
                          title={t('httpRemoveHeader')}
                          onClick={() => setHeaders(headers.filter((_, j) => j !== i))}>
                          <Trash2 size={16} aria-hidden="true" />
                        </button>
                      </Fragment>
                    ))}
                  </div>
                )}
                <button type="button" className="btn-outline subtle"
                  onClick={() => setHeaders([...headers, { name: '', value: '' }])}>
                  {t('httpAddHeader')}
                </button>
              </div>
            )}

            {httpTab === 'body' && (
              <div className="http-panel">
                <textarea rows={6} value={action.body ?? ''} aria-label={t('httpBody')}
                  placeholder={'{"text": "{selection_json}"}'}
                  onChange={(e) => onChange({ ...action, body: e.target.value })} />
                <p className="card-desc" style={{ whiteSpace: 'normal', marginTop: 6 }}>{t('httpHint')}</p>
              </div>
            )}

            {httpTab === 'response' && (
              <div className="http-panel" role="radiogroup" aria-label={t('httpResponse')}>
                {(['notice', 'popup', 'copy'] as const).map((mode) => (
                  <label key={mode} className="http-radio">
                    <input type="radio" name="http-response" checked={response === mode}
                      onChange={() => onChange({ ...action, response: mode })} />
                    <span>
                      {t(mode === 'notice' ? 'httpRespNotice' : mode === 'popup' ? 'httpRespPopup' : 'httpRespCopy')}
                      <small>{t(mode === 'notice' ? 'httpRespNoticeHint' : mode === 'popup' ? 'httpRespPopupHint' : 'httpRespCopyHint')}</small>
                    </span>
                  </label>
                ))}
              </div>
            )}
          </>
        )
      })()}

      {canTest && (
        <button type="button" className="btn-outline subtle" onClick={test}
          disabled={action.kind === 'launch_app' && !action.app_id}>
          <Play size={16} strokeWidth={2} />
          {t('test')}
        </button>
      )}
    </>
  )
}

export function describeAction(action: Action, aiActions: AiAction[]): string {
  switch (action.kind) {
    case 'unsupported': return t('actionUnsupported')
    case 'ai_custom': return aiActions.find(a => a.id === action.id)?.name || '已移除的 AI 动作'
    case 'command':
      return `${action.program} ${action.args.join(' ')}`.trim()
    case 'launch_app':
      return action.name || t('actionLaunchApp')
    case 'hotkey':
      return action.keys.map(keyLabel).join('+')
    case 'key_sequence':
      return action.events?.length
        ? action.events.filter((e) => e.down).map((e) => keyLabel(e.label)).join(' → ')
        : action.steps?.map((step) => step.map(keyLabel).join('+')).join(' → ') || t('actionKeySequence')
    case 'open_url':
      return action.url
    case 'http_request':
      return `${action.method} ${action.url}`
    default:
      return t(KIND_LABEL[action.kind])
  }
}
