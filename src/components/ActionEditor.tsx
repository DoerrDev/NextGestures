import { Fragment, useContext, useRef, useState, type CSSProperties } from 'react'
import { LuaContext } from './luaModel'
import {
  AppWindow,
  CodeXml,
  Circle,
  CircleSlash,
  ExternalLink,
  Globe,
  Keyboard,
  ListOrdered,
  Pin,
  Scissors,
  Trash2,
  type LucideIcon,
} from 'lucide-react'
import { type Action, type AiAction } from '../api'
import { t, type Key } from '../i18n'
import { isMac, keyLabel } from '../keyLabels'
import { parseCurl } from '../curl'
import { actionCat, CAT_COLOR } from '../gestureMeta'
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
  lua_script: 'luaTitle',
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

type Tile = { kind: EditorKind; label: Key; icon: LucideIcon }

/** 动作按用途分组，颜色与列表里的类别一致 */
const TILE_GROUPS: { title: Key; tiles: Tile[] }[] = [
  {
    title: 'miscGrpCommon',
    tiles: [
      { kind: 'hotkey', label: 'tileHotkey', icon: Keyboard },
      { kind: 'open_url', label: 'tileOpenUrl', icon: ExternalLink },
      { kind: 'launch_app', label: 'tileLaunchApp', icon: AppWindow },
    ],
  },
  {
    title: 'catTool',
    tiles: [
      { kind: 'screenshot', label: 'tileScreenshot', icon: Scissors },
      { kind: 'pin', label: 'tilePin', icon: Pin },
      { kind: 'record_region', label: 'tileRecordRegion', icon: Circle },
    ],
  },
]

const ADVANCED: Tile[] = [
  { kind: 'key_sequence', label: 'tileKeySequence', icon: ListOrdered },
  { kind: 'http_request', label: 'tileHttpRequest', icon: Globe },
  { kind: 'lua_script', label: 'luaTitle', icon: CodeXml },
  { kind: 'none', label: 'tileNone', icon: CircleSlash },
]

const tileStyle = (action: Action) => ({ '--c': CAT_COLOR[actionCat(action)] }) as CSSProperties

function KindTiles({ action, aiActions, onPick, onPickCustom }: {
  action: Action
  aiActions: AiAction[]
  onPick: (kind: EditorKind) => void
  onPickCustom: (id: string) => void
}) {
  const kind = action.kind === 'command' ? 'launch_app' : action.kind
  const tile = ({ kind: k, label, icon: Icon }: Tile) => (
    <button key={k} data-tour={k === 'launch_app' ? 'program' : undefined} type="button" role="radio" aria-checked={kind === k} className={kind === k ? 'atile on' : 'atile'}
      style={tileStyle(blank(k))} title={t(KIND_LABEL[k])} onClick={() => (kind !== k || k === 'lua_script') && onPick(k)}>
      <span className="ai"><Icon size={15} strokeWidth={2} /></span>
      <span>{t(label)}</span>
    </button>
  )
  const customTile = (a: AiAction) => {
    const Icon = aiIcon(a.icon)
    const on = action.kind === 'ai_custom' && action.id === a.id
    return (
      <button key={a.id} type="button" role="radio" aria-checked={on} className={on ? 'atile on' : 'atile'}
        style={tileStyle({ kind: 'ai_custom', id: a.id })} title={a.name} onClick={() => !on && onPickCustom(a.id)}>
        <span className="ai"><Icon size={15} strokeWidth={2} /></span>
        <span>{a.name || t('miscNewAction')}</span>
      </button>
    )
  }
  return (
    <div role="radiogroup" aria-label={t('actionKind')}>
      {TILE_GROUPS.map((g) => (
        <div key={g.title} className="agrp">
          <div className="agrp-l">{t(g.title)}</div>
          <div className="agrp-t">{g.tiles.map(tile)}</div>
        </div>
      ))}
      <div className="agrp">
        <div className="agrp-l">{t('grpAi')}</div>
        {aiActions.length ? (
          <div className="agrp-t">{aiActions.map(customTile)}</div>
        ) : (
          <div className="agrp-empty">{t('miscNoAiActions')}</div>
        )}
      </div>
      <div className="agrp">
        <div className="agrp-l">{t('miscGrpAdvanced')}</div>
        <div className="agrp-t">{ADVANCED.map(tile)}</div>
      </div>
    </div>
  )
}

function blank(kind: EditorKind): Action {
  switch (kind) {
    case 'lua_script':
      return { kind, id: '', output: 'popup' }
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
  const lua = useContext(LuaContext)
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const choose = (scripts: typeof lua.scripts) => {
    if (action.kind !== 'lua_script' && scripts.length) onChange({ kind: 'lua_script', id: scripts[0].id, output: 'popup' })
  }
  const [curlText, setCurlText] = useState('')
  const [httpTab, setHttpTab] = useState<'headers' | 'body' | 'response'>('headers')
  const isAiAction = action.kind === 'ai_custom'

  return (
    <>
      <dialog ref={dialog} className="lua-confirm" onCancel={e => { if (busy) e.preventDefault() }}>
        <h3>{t('luaAsk')}</h3><p>{t('luaHint')}</p>
        <div className="dialog-foot">
          <button type="button" className="btn-outline" disabled={busy} onClick={() => dialog.current?.close()}>{t('cancel')}</button>
          <button type="button" className="btn-primary" disabled={busy} onClick={async () => {
            setBusy(true)
            try { choose(await lua.enable()) } catch (e) { onError(String(e)) }
            finally { setBusy(false); dialog.current?.close() }
          }}>{t('luaEnable')}</button>
        </div>
      </dialog>
      <KindTiles action={action} aiActions={aiActions} onPick={kind => {
        if (kind !== 'lua_script') onChange(blank(kind))
        else if (lua.enabled) choose(lua.scripts)
        else dialog.current?.showModal()
      }}
        onPickCustom={(id) => onChange({ kind: 'ai_custom', id })} />
      <div className="cfg">
      {action.kind === 'lua_script' && (lua.enabled ? <div className="lua-pick">
        <select aria-label={t('luaTitle')} value={action.id} onChange={e => onChange({ ...action, id: e.target.value })}>
          {!lua.scripts.some(s => s.id === action.id) && <option disabled value={action.id}>{t('luaMissing')}</option>}
          {lua.scripts.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select value={action.output} onChange={e => onChange({ ...action, output: e.target.value as typeof action.output })}>
          <option value="popup">{t('luaPopup')}</option><option value="copy">{t('luaCopy')}</option><option value="replace">{t('luaReplace')}</option>
        </select>
      </div> : <button type="button" className="btn-outline" onClick={() => dialog.current?.showModal()}>{t('luaEnable')}</button>)}
      {action.kind === 'unsupported' && <p className="field-note">{t('actionUnsupportedHint')}</p>}
      {action.kind === 'screenshot' && (
        <p className="field-note">{t('screenshotActionHint')} {t('shotHint')}</p>
      )}
      {action.kind === 'pin' && (
        <p className="field-note">{t('pinActionHint')} {t('shotHint')}</p>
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
          onSelect={(app) => {
            if (!app.id) return onChange({ kind: 'command', program: app.path, args: [], shell: false })
            if (action.kind === 'launch_app' && action.app_id === app.id) return
            onChange({
              kind: 'launch_app', app_id: app.id, name: app.name,
              ...(!isMac && /\.exe$/i.test(app.path) ? { window: { behavior: 'activate' as const } } : {}),
            })
          }}
        />
      )}
      {!isMac && action.kind === 'launch_app' && action.app_id && (
        <div className="launch-options">
          <label className="launch-sentence">
            <span>{t('launchWhenOpen', { name: action.name })}</span>
            <select value={action.window?.behavior ?? 'always'} onChange={event => {
              const behavior = event.target.value
              const { window: previous, ...base } = action
              if (behavior === 'always') onChange(base)
              else if (behavior === 'activate' || behavior === 'minimize' || behavior === 'close') {
                onChange({ ...base, window: { ...previous, behavior } })
              }
            }}>
              <option value="activate">{t('launchActivate')}</option>
              <option value="minimize">{t('launchMinimize')}</option>
              <option value="close">{t('launchClose')}</option>
              <option value="always">{t('launchAlways')}</option>
            </select>
          </label>
          {action.window && (
            <details key={action.app_id}>
              <summary>{t('launchAdvanced')}</summary>
              <div className="field">
                <label>{t('launchWake')}</label>
                <HotkeyRecorder keys={action.window.wake_keys ?? []}
                  onChange={wake_keys => {
                    if (action.window) onChange({ ...action, window: { behavior: action.window.behavior, ...(wake_keys.length ? { wake_keys } : {}) } })
                  }}
                  onRecordingChange={onRecordingChange} disabled={recordDisabled} />
              </div>
            </details>
          )}
        </div>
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

            <div className="seg http-tabs" role="tablist">
              {(['headers', 'body', 'response'] as const).map((id) => (
                <button key={id} type="button" role="tab" aria-selected={httpTab === id}
                  className={httpTab === id ? 'on' : undefined} onClick={() => setHttpTab(id)}>
                  {t(id === 'headers' ? 'httpHeaders' : id === 'body' ? 'httpBody' : 'httpResponse')}
                  {id === 'headers' && headers.length > 0 && <span className="n">{headers.length}</span>}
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

        {action.kind === 'none' && <p className="field-note">{t('miscNoneNote')}</p>}
      </div>
    </>
  )
}

export function canTestAction(action: Action): boolean {
  return ['launch_app', 'hotkey', 'open_url', 'command', 'http_request', 'screenshot', 'pin', 'record_region'].includes(action.kind)
}

/** 动作类型名，用在编辑面板「执行动作」标题旁 */
export function kindLabel(action: Action, aiActions: AiAction[]): string {
  if (action.kind === 'ai_custom') return describeAction(action, aiActions)
  if (action.kind === 'unsupported') return t('actionUnsupported')
  if (action.kind === 'command') return t('actionLaunchApp')
  return t(KIND_LABEL[action.kind])
}

export function describeAction(action: Action, aiActions: AiAction[]): string {
  switch (action.kind) {
    case 'unsupported': return t('actionUnsupported')
    case 'ai_custom': return aiActions.find(a => a.id === action.id)?.name || t('miscRemovedAi')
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
