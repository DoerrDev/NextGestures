import { Copy, Power, PowerOff, Trash2 } from 'lucide-react'
import { hotkeyLabel, type AiAction, type Gesture } from '../api'
import { actionCat, arrows, catGroups, REGION_ARROW, seqOf, TRIGGER_SHORT } from '../gestureMeta'
import { t } from '../i18n'
import { keyLabel } from '../keyLabels'
import { describeAction } from './ActionEditor'
import { ActionBadge } from './actionIcons'
import { GestureGlyph } from './GestureGlyph'

/** 键帽样式的组合键 */
export function Keys({ keys, busy = false }: { keys: string[]; busy?: boolean }) {
  return (
    <span className={busy ? 'keys busy' : 'keys'} title={busy ? t('hotkeyBusy') : undefined}>
      {keys.map((k, i) => (
        <span key={`${k}-${i}`} className="keys">
          {i > 0 && <i>+</i>}
          <kbd>{keyLabel(k)}</kbd>
        </span>
      ))}
    </span>
  )
}

/** 触发条件：鼠标部分合成徽标，快捷键用键帽 */
export function TriggerTags({ g, hotkeyFailures }: { g: Gesture; hotkeyFailures: string[] }) {
  const tags: { key: string; node: React.ReactNode }[] = []
  if (g.region) {
    tags.push({ key: 'r', node: <>{REGION_ARROW[g.region]} {t(`region${g.region}`)}</> })
    if (g.dwell_ms > 0) tags.push({ key: 'd', node: `${t('dwell')} ${g.dwell_ms}ms` })
    else if (g.trigger) tags.push({ key: 'c', node: t(`edgeClick${g.trigger}`) })
  } else if (g.trigger && (g.points.length > 0 || g.wheel.length > 0)) {
    const seq = g.points.length > 1 ? arrows(seqOf(g.points)) : ''
    tags.push({
      key: 't',
      node: (
        <>
          {TRIGGER_SHORT[g.trigger]}
          {seq && <span className="dir">{seq}</span>}
        </>
      ),
    })
  }
  if (g.wheel.length > 0) {
    tags.push({ key: 'w', node: `${t('wheel')} ${g.wheel.map((w) => (w === 'Up' ? '↑' : '↓')).join('')}` })
  }
  if (g.left_click) tags.push({ key: 'l', node: t('gmLeftClickTag') })
  const hotkey = g.hotkey ?? []
  return (
    <>
      {tags.map((x) => (
        <span key={x.key} className="g-tag">
          {x.node}
        </span>
      ))}
      {hotkey.length > 0 && (
        <>
          {tags.length > 0 && <span className="or">{t('gmOr')}</span>}
          <Keys keys={hotkey} busy={hotkeyFailures.includes(hotkeyLabel(hotkey))} />
        </>
      )}
    </>
  )
}

export function ActionText({ g, aiActions }: { g: Gesture; aiActions: AiAction[] }) {
  const a = g.action
  if (a.kind === 'hotkey' && a.keys.length) {
    return (
      <span className="act-txt">
        <Keys keys={a.keys} />
      </span>
    )
  }
  if (a.kind === 'open_url') {
    return (
      <span className="act-txt mono" title={a.url}>
        {a.url.replace(/^https?:\/\/(www\.)?/, '')}
      </span>
    )
  }
  const full = describeAction(a, aiActions) || '—'
  if (a.kind === 'command') {
    const aumid = appsFolderId(a.program, a.args)
    if (aumid) return <span className="act-txt" title={full}>{aumidName(aumid)}</span>
    const sep = Math.max(a.program.lastIndexOf('\\'), a.program.lastIndexOf('/'))
    if (sep >= 0) {
      const rest = full.slice(sep + 1)
      return (
        <span className="act-txt path" title={full}>
          <span className="dir">{full.slice(0, sep + 1)}</span>
          <span className="file">{rest}</span>
        </span>
      )
    }
  }
  return <span className="act-txt" title={full}>{full}</span>
}

/** `explorer.exe shell:appsFolder\<AUMID>` 形式的 UWP 启动命令，返回 AUMID */
function appsFolderId(program: string, args: string[]): string | null {
  const text = [program, ...args].join(' ')
  const m = /shell:appsFolder\\(\S+)/i.exec(text)
  return m ? m[1] : null
}

/** 从 AUMID 里取出可读的应用名，如 5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App → WhatsAppDesktop */
function aumidName(aumid: string): string {
  const family = aumid.split('!')[0].replace(/_[a-z0-9]{13}$/i, '')
  const parts = family.split('.')
  return parts.length > 1 ? parts.slice(1).join('.') : family
}

interface Props {
  gestures: Gesture[]
  /** 未保存的新手势，显示在对应分组末尾 */
  draft: Gesture | null
  selectedId: string | null
  conflictIds: Set<string>
  hotkeyFailures: string[]
  aiActions: AiAction[]
  emptyText: string
  onSelect: (g: Gesture) => void
  onToggle: (g: Gesture) => void
  onDuplicate: (g: Gesture) => void
  onDelete: (g: Gesture) => void
}

export function GestureList(props: Props) {
  const { gestures, draft, selectedId, conflictIds, hotkeyFailures, aiActions } = props
  const all = draft ? [...gestures, draft] : gestures

  if (all.length === 0) return <div className="list"><div className="empty">{props.emptyText}</div></div>

  return (
    <div className="list" role="listbox" aria-label={t('gestureList')}>
      {catGroups().map(([cat, title]) => {
        const rows = all.filter((g) => actionCat(g.action) === cat)
        if (!rows.length) return null
        return (
          <section key={cat}>
            <div className="group-h">
              {title}
              <span className="n">{rows.length}</span>
            </div>
            {rows.map((g) => {
              const isDraft = g === draft
              const off = !g.enabled || g.action.kind === 'unsupported'
              const clash = conflictIds.has(g.id)
              return (
                <div
                  key={isDraft ? 'draft' : g.id}
                  role="option"
                  aria-selected={selectedId === g.id}
                  tabIndex={0}
                  data-id={g.id}
                  data-tour={`row-${g.id}`} className={['g-row', selectedId === g.id ? 'on' : '', off ? 'off' : '', isDraft ? 'draft' : '']
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => !isDraft && props.onSelect(g)}
                  onKeyDown={(e) => e.key === 'Enter' && !isDraft && props.onSelect(g)}
                >
                  <div className={clash ? 'glyph clash' : 'glyph'}>
                    <GestureGlyph g={g} />
                  </div>
                  <div className="g-name">
                    <b title={g.name}>{g.name || t('untitled')}</b>
                    {clash && <span className="cdot" title={t('conflict')} />}
                    {isDraft && <span className="pill warn">{t('draftFlag')}</span>}
                    {!isDraft && !g.enabled && <span className="pill">{t('disabled')}</span>}
                  </div>
                  <div className="g-trig">
                    <TriggerTags g={g} hotkeyFailures={hotkeyFailures} />
                  </div>
                  <div className="g-act">
                    <ActionBadge action={g.action} aiActions={aiActions} />
                    <ActionText g={g} aiActions={aiActions} />
                  </div>
                  <div className="g-ops">
                    {!isDraft && (
                      <>
                        <button
                          type="button"
                          className="icon-btn"
                          disabled={g.action.kind === 'unsupported'}
                          title={g.enabled ? t('disable') : t('enable')}
                          onClick={(e) => {
                            e.stopPropagation()
                            props.onToggle(g)
                          }}
                        >
                          {g.enabled ? <PowerOff size={15} strokeWidth={1.8} /> : <Power size={15} strokeWidth={1.8} />}
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          disabled={g.action.kind === 'unsupported'}
                          title={t('duplicate')}
                          onClick={(e) => {
                            e.stopPropagation()
                            props.onDuplicate(g)
                          }}
                        >
                          <Copy size={15} strokeWidth={1.8} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn danger"
                          disabled={!g.deletable}
                          title={g.deletable ? t('remove') : t('notDeletable')}
                          onClick={(e) => {
                            e.stopPropagation()
                            props.onDelete(g)
                          }}
                        >
                          <Trash2 size={15} strokeWidth={1.8} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )
            })}
          </section>
        )
      })}
    </div>
  )
}
