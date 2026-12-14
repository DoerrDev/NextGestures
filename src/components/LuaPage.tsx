import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, CodeXml, Play, Plus, Save, Spline, Terminal, Trash2 } from 'lucide-react'
import { api, newId, type LuaScript, type Profile } from '../api'
import { t } from '../i18n'
import './lua.css'

interface Props {
  scripts: LuaScript[]
  profiles: Profile[]
  onDirty: (dirty: boolean) => void
  onSave: (scripts: LuaScript[]) => Promise<void>
  onBind: (script: LuaScript) => void
}

const fresh = (): LuaScript => ({ id: newId(), name: t('luaNew'), code: 'local text = ng.selection()\nreturn text' })

export function LuaPage({ scripts, profiles, onDirty, onSave, onBind }: Props) {
  const [draft, edit] = useState(() => scripts[0] ?? fresh())
  const [input, setInput] = useState('{"name":"NextGestures","id":12}')
  const [result, show] = useState('')
  const [open, expand] = useState(true)
  const [busy, wait] = useState(false)
  const [error, fail] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const [next, setNext] = useState<LuaScript | null>(null)
  const saved = scripts.find(s => s.id === draft.id)
  const dirty = !saved || draft.code !== saved.code || draft.name !== saved.name
  const used = profiles.some(p => p.gestures.some(g => g.action.kind === 'lua_script' && g.action.id === draft.id))
  useLayoutEffect(() => {
    onDirty(dirty)
    return () => onDirty(false)
  }, [dirty, onDirty])

  function select(script: LuaScript) {
    edit(script)
    show('')
    fail(false)
  }
  function switchTo(script: LuaScript) {
    if (!dirty) return select(script)
    setNext(script)
    dialog.current?.showModal()
  }
  async function run(task: () => Promise<void>) {
    wait(true)
    fail(false)
    try { await task() }
    catch (e) { expand(true); fail(true); show(String(e)) }
    finally { wait(false) }
  }

  return <div className="lua-page">
    <div className="lua-row"><CodeXml size={18}/><strong>{t('luaTitle')}</strong>
      <button className="btn-outline btn-sm" disabled={busy} onClick={() => switchTo(fresh())}><Plus size={15}/>{t('luaNew')}</button>
    </div>
    <div className="lua-work">
      <div className="lua-files">
        {(saved ? scripts : [...scripts, draft]).map(s =>
          <button key={s.id} disabled={busy} className={s.id === draft.id ? 'on' : ''} title={s.name}
            onClick={() => s.id !== draft.id && switchTo(s)}>{s.name}{dirty && s.id === draft.id && ' *'}</button>)}
      </div>
      <div className="lua-editor">
        <div className="lua-row">
          <input aria-label={t('luaName')} disabled={busy} value={draft.name} maxLength={80} onChange={e => edit({ ...draft, name: e.target.value })}/>
          <button className="btn-icon" disabled={!saved || used || busy || scripts.length < 2} title={t(used ? 'luaBusy' : 'luaDelete')}
            onClick={() => { setNext(null); dialog.current?.showModal() }}><Trash2 size={15}/></button>
          <button className="btn-outline btn-sm" disabled={busy} onClick={() => run(async () => {
            expand(true); show('…'); show(await api.testLua(draft.code, input))
          })}><Play size={14}/>{t('luaTest')}</button>
          <button className="btn-primary btn-sm" disabled={!dirty || busy || !draft.name.trim() || !draft.code.trim()}
            onClick={() => run(() => onSave(saved ? scripts.map(s => s.id === draft.id ? draft : s) : [...scripts, draft]))}>
            <Save size={14}/>{t('save')}</button>
        </div>
        <textarea className="lua-code" aria-label="Lua" spellCheck={false} disabled={busy} value={draft.code}
          onChange={e => { edit({ ...draft, code: e.target.value }); show('') }} />
        <div className="lua-row">
          <button className="btn-ghost" aria-expanded={open} onClick={() => expand(!open)}>
            <Terminal size={16}/>{t('luaConsole')}{open ? <ChevronDown size={15}/> : <ChevronUp size={15}/>}
          </button>
          <button className="btn-outline btn-sm" disabled={dirty || busy} onClick={() => onBind(draft)}><Spline size={15}/>{t('luaBind')}</button>
        </div>
        {open && <div className="lua-log">
          <textarea aria-label={t('luaInput')} placeholder={t('luaInput')} disabled={busy} value={input} onChange={e => { setInput(e.target.value); show('') }} />
          <pre role="status" style={{ color: error ? 'var(--danger)' : 'var(--text)' }}>{result}</pre>
        </div>}
      </div>
    </div>
    <dialog ref={dialog} className="lua-confirm">
      <h3>{next ? t('mainDiscardTitle') : t('luaDelete')}</h3>
      <p>{draft.name}</p>
      <div className="dialog-foot">
        <button className="btn-outline" onClick={() => dialog.current?.close()}>{t('cancel')}</button>
        <button className="btn-primary danger" onClick={() => {
          dialog.current?.close()
          if (next) select(next)
          else void run(async () => {
            const rest = scripts.filter(s => s.id !== draft.id)
            await onSave(rest)
            select(rest[0])
          })
        }}>{t('confirm')}</button>
      </div>
    </dialog>
  </div>
}
