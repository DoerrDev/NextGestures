import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { Check, Crosshair, Search, X } from 'lucide-react'
import { api, newId, type InstalledApp, type Profile } from '../api'
import { t } from '../i18n'
import { ProgramIcon } from './ProgramPicker'
import { useInstalledApps } from './useInstalledApps'

interface Props {
  onSave: (profile: Profile) => Promise<void>
  onClose: () => void
}

interface PickInfo {
  exe: string
  path: string
  title: string
  icon: string
}

interface Target {
  exe: string
  path: string
  name: string
  icon: string | null
  catalogId?: string
}

/** 窗口标题通常形如「文档名 - 项目名 - 应用名」，取最后一段作为显示名称 */
function appNameOf(info: PickInfo) {
  const tail = info.title.split(/\s+[-–—|]\s+/).pop()?.trim()
  return tail || info.exe.replace(/\.exe$/i, '')
}

export function ProfileDialog({ onSave, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const manualRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const listenersReady = useRef<Promise<boolean>>(Promise.resolve(false))
  const pickTask = useRef<Promise<void> | null>(null)
  const { catalog, retry } = useInstalledApps()
  const [query, setQuery] = useState('')
  const [target, setTarget] = useState<Target | null>(null)
  const [manual, setManual] = useState(false)
  const [exe, setExe] = useState('')
  const [name, setName] = useState('')
  const [picking, setPicking] = useState(false)
  const [preview, setPreview] = useState<PickInfo | null>(null)
  const [pickError, setPickError] = useState(false)
  const [passthrough, setPassthrough] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
    searchRef.current?.focus()
    return () => dialog?.close()
  }, [])

  useEffect(() => {
    if (manual) manualRef.current?.focus()
  }, [manual])

  useEffect(() => {
    const offHover = listen<PickInfo | null>('pick:hover', (event) => {
      if (pickTask.current) setPreview(event.payload)
    })
    const offResult = listen<PickInfo | null>('pick:result', (event) => {
      if (!pickTask.current) return
      pickTask.current = null
      setPicking(false)
      setPreview(null)
      const info = event.payload
      if (!info?.exe) return
      const pickedName = appNameOf(info)
      setTarget({ ...info, name: pickedName })
      setManual(false)
      setName(pickedName)
    })
    listenersReady.current = Promise.all([offHover, offResult]).then(() => true, () => false)
    return () => {
      void offHover.then((off) => off(), () => {})
      void offResult.then((off) => off(), () => {})
      const task = pickTask.current
      pickTask.current = null
      if (task) void task.then(() => api.cancelPick()).catch(() => {})
    }
  }, [])

  const pick = () => {
    if (pickTask.current) return
    setPicking(true)
    setPickError(false)
    const task = listenersReady.current.then((ready) => {
      if (!ready) throw new Error('Window picker events unavailable')
      if (pickTask.current === task) return api.beginPick()
    })
    pickTask.current = task
    void task.catch(() => {
      if (pickTask.current !== task) return
      pickTask.current = null
      setPicking(false)
      setPreview(null)
      setPickError(true)
    })
  }

  const dismiss = () => {
    if (saving) return
    const task = pickTask.current
    if (!task) {
      onClose()
      return
    }
    void task.then(() => api.cancelPick()).then(() => {
      if (pickTask.current !== task) return
      pickTask.current = null
      setPicking(false)
      setPreview(null)
    }).catch(() => {
      if (pickTask.current === task) setPickError(true)
    })
  }

  const select = (app: InstalledApp) => {
    if (!app.profile_target || app.id === target?.catalogId) return
    setTarget({ exe: app.profile_target, path: app.path, name: app.name, icon: app.icon, catalogId: app.id })
    setManual(false)
    setName(app.name)
  }

  const search = query.trim().toLowerCase()
  const matches = catalog.status === 'ready'
    ? catalog.apps.filter((app) => app.profile_target && [app.name, app.profile_target, app.path]
      .some((value) => value.toLowerCase().includes(search)))
    : []
  const processName = (manual ? exe : target?.exe ?? '').trim()
  const busy = picking || saving
  const settingsEnabled = Boolean(processName) && !busy

  const save = async () => {
    if (!settingsEnabled) return
    setSaving(true)
    setSaveError('')
    try {
      await onSave({ id: newId(), name: name.trim() || processName, exe: processName, passthrough, gestures: [] })
    } catch (error) {
      setSaveError(String(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="dialog profile-dialog"
      aria-labelledby="profile-dialog-title"
      onClick={(event) => { if (event.target === event.currentTarget) dismiss() }}
      onCancel={(event) => { event.preventDefault(); dismiss() }}
    >
      <header className="dialog-head">
        <h2 id="profile-dialog-title">{t('addProfile')}</h2>
        <button type="button" className="btn-icon" onClick={dismiss} disabled={saving} aria-label={t('cancel')}>
          <X size={16} strokeWidth={2} />
        </button>
      </header>
      <div className="profile-dialog-body">
        <section className="profile-source" aria-label={t('localPrograms')}>
          <div className="profile-search">
            <div className="profile-search-field">
              <Search size={15} aria-hidden="true" />
              <input
                ref={searchRef}
                type="text"
                aria-label={t('searchProfilePrograms')}
                placeholder={t('searchProfilePrograms')}
                value={query}
                disabled={busy}
                onChange={(event) => {
                  setQuery(event.target.value)
                  if (listRef.current) listRef.current.scrollTop = 0
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || !matches.length) return
                  if (event.key === 'ArrowDown') {
                    event.preventDefault()
                    listRef.current?.querySelector('button')?.focus()
                  }
                  if (event.key === 'Enter') select(matches[0])
                }}
              />
            </div>
            <button type="button" className="btn-outline subtle" onClick={pick} disabled={busy}>
              <Crosshair size={16} strokeWidth={2} />{t('pick')}
            </button>
          </div>
          <div className="profile-catalog" aria-busy={catalog.status === 'loading'}>
            <div className="profile-catalog-head">
              <span>{t('localPrograms')}</span>
              {catalog.status === 'ready' && <span role="status">{matches.length} {t('programCount')}</span>}
            </div>
            {catalog.status === 'loading' && <p className="profile-catalog-message" role="status">{t('loadingInstalledApps')}</p>}
            {catalog.status === 'error' && (
              <div className="profile-catalog-message">
                <p className="error" role="alert">{t('installedAppsFailed')}</p>
                <button type="button" className="btn-link" onClick={retry}>{t('retryInstalledApps')}</button>
              </div>
            )}
            {catalog.status === 'ready' && (matches.length ? (
              <ul ref={listRef} className="program-picker-list" aria-label={t('localPrograms')}>
                {matches.map((app) => {
                  const selected = target?.catalogId === app.id
                  return (
                    <li key={app.id}>
                      <button
                        type="button"
                        className="program-row"
                        aria-pressed={selected}
                        disabled={busy}
                        onClick={() => select(app)}
                      >
                        <ProgramIcon icon={app.icon} />
                        <span className="program-row-details">
                          <strong title={app.name}>{app.name}</strong>
                          <span className="program-path" title={app.path}>{app.profile_target}</span>
                        </span>
                        {selected && <Check size={16} aria-hidden="true" />}
                      </button>
                    </li>
                  )
                })}
              </ul>
            ) : <p className="profile-catalog-message" role="status">{t('noInstalledApps')}</p>)}
          </div>
          {manual ? (
            <div>
              <label htmlFor="p-exe">{t('exeName')}</label>
              <input
                ref={manualRef}
                id="p-exe"
                type="text"
                value={exe}
                placeholder={t('exePlaceholder')}
                disabled={busy}
                onChange={(event) => setExe(event.target.value)}
              />
            </div>
          ) : (
            <button type="button" className="btn-link profile-manual" disabled={busy} onClick={() => {
              setTarget(null)
              setName('')
              setManual(true)
            }}>{t('manualProfileProgram')}</button>
          )}
        </section>
        <section className="profile-settings" aria-label={t('profileProgramSettings')}>
          {picking ? (
            <div className="profile-program-tip" role="status">
              <strong>{t('picking')}</strong>
              {preview && <div className="program-path" title={preview.path}>{preview.title || preview.exe}</div>}
            </div>
          ) : target ? (
            <div className="profile-selected">
              <ProgramIcon icon={target.icon} />
              <div className="program-row-details">
                <strong title={target.name}>{target.name}</strong>
                <span className="program-path" title={target.path || target.exe}>{target.exe}</span>
              </div>
            </div>
          ) : !processName && (
            <div className="profile-program-tip">{t('profileProgramSettingsHint')}</div>
          )}
          {pickError && <p className="error" role="alert">{t('profilePickFailed')}</p>}
          <div>
            <label htmlFor="p-name">{t('displayName')}</label>
            <input
              id="p-name"
              type="text"
              value={name}
              disabled={!settingsEnabled}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <fieldset disabled={!settingsEnabled} className="profile-modes">
            <legend>{t('profileMode')}</legend>
            <div className="opts">
              {([
                [false, 'profileModeNative', 'profileModeNativeSub'],
                [true, 'profileModePassthrough', 'profileModePassthroughSub'],
              ] as const).map(([value, title, sub]) => (
                <label key={title} className={passthrough === value ? 'opt on' : 'opt'}>
                  <input
                    type="radio"
                    name="profile-mode"
                    checked={passthrough === value}
                    onChange={() => setPassthrough(value)}
                  />
                  <span>{t(title)}<small>{t(sub)}</small></span>
                </label>
              ))}
            </div>
          </fieldset>
        </section>
      </div>
      <footer className="dialog-foot">
        {saveError && <span className="error profile-save-error" role="alert">{saveError}</span>}
        <button type="button" className="btn-outline subtle" onClick={dismiss} disabled={saving}>{t('cancel')}</button>
        <button type="button" className="btn-primary" disabled={!settingsEnabled} onClick={save}>
          <Check size={16} strokeWidth={2} />{t('save')}
        </button>
      </footer>
    </dialog>
  )
}
