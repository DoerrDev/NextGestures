import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { getVersion } from '@tauri-apps/api/app'
import { checkRelease, type Update } from './updates'
import { Ban, Download, FolderOpen, List, Map as MapIcon, MoreHorizontal, Pause, Plus, Search, Spline, Trash2, TriangleAlert, Upload } from 'lucide-react'
import {
  api,
  cloneGesture,
  DOCS_URL,
  emptyGesture,
  openExternal,
  type AiAction,
  type AiSettings,
  type Config,
  type Gesture,
  type Point,
  type Profile,
  type Region,
  type Settings,
  type TriggerButton,
  type WheelDir,
} from './api'
import { findConflicts } from './conflicts'
import { actionCat, arrows, CAT_COLOR, catGroups, CAT_LABEL, evenTimes, normalizeStroke, REGION_ARROW, seqOf, templateFromSeq, triggerKind, TRIGGER_SHORT } from './gestureMeta'
import { setLang, t } from './i18n'
import { keyLabel } from './keyLabels'
import { describeAction } from './components/ActionEditor'
import { AiPage } from './components/AiPage'
import { LuaContext, withPresets } from './components/luaModel'
import { LuaPage } from './components/LuaPage'
import { ConfigIoDialog, summarizeImport, type IoTab } from './components/ConfigIoDialog'
import { GestureList } from './components/GestureList'
import { GestureMap } from './components/GestureMap'
import { GesturePane, type PaneConflict } from './components/GesturePane'
import { ProfileDialog } from './components/ProfileDialog'
import { PermissionBanner } from './components/PermissionBanner'
import { HelpPage } from './components/HelpPage'
import { ReplyNotice } from './components/ReplyNotice'
import { CoachTour } from './components/onboarding/CoachTour'
import { parseProgress, type ObProgress } from './components/onboarding/common'
import { SettingsPage, type SettingsTab } from './components/settings/SettingsPage'
import { Sidebar, type Page } from './components/Sidebar'
import { VersionDialog } from './components/VersionDialog'
import { useSkins } from './skins/useSkins'
import { ScriptWarning } from './skins/ScriptWarning'
import { EffectsLayer } from './skins/EffectsLayer'

type Filter = 'all' | 'draw' | 'edge' | 'hot' | 'conf'
type View = 'list' | 'map'
interface Toast {
  msg: string
  undo?: () => void
}

const filters = (): [Exclude<Filter, 'conf'>, string][] => [
  ['all', t('filterAll')],
  ['draw', t('mainFilterDraw')],
  ['edge', t('screenEdge')],
  ['hot', t('hotkeyOnly')],
]
const KIND_FILTER = { path: 'draw', edge: 'edge', hotkey: 'hot', none: 'draw' } as const
const NARROW = 1180
/** 编辑面板默认占工作区的比例，以及宽度上下限 */
const PANE_RATIO = 0.28
const PANE_MIN = 360
const PANE_MAX = 720

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))

/** 冲突横幅里描述「两者都用了什么」 */
function triggerText(g: Gesture): string {
  if (g.region) {
    const how = g.dwell_ms > 0 ? t('dwell') : g.trigger ? t(`edgeClick${g.trigger}`) : t('mainWheelDirs', { dirs: g.wheel.map((w) => (w === 'Up' ? '↑' : '↓')).join('') })
    return `${REGION_ARROW[g.region]} ${t(`region${g.region}`)} ${how}`
  }
  const parts = [g.trigger ? TRIGGER_SHORT[g.trigger] : '', arrows(seqOf(g.points))]
  if (g.wheel.length) parts.push(t('mainWheelDirs', { dirs: g.wheel.map((w) => (w === 'Up' ? '↑' : '↓')).join('') }))
  if (g.left_click) parts.push(t('mainWithLeftClick'))
  return parts.filter(Boolean).join(' ')
}

export function App() {
  const [config, setConfig] = useState<Config | null>(null)
  const [page, setPage] = useState<Page>('gestures')
  const [configPath, setConfigPath] = useState('')
  const [activeId, setActiveId] = useState('global')
  const [editing, setEditing] = useState<{ gesture: Gesture; isNew: boolean } | null>(null)
  const [profileOpen, setProfileOpen] = useState(false)
  const [unread, setUnread] = useState(0)
  const [enabled, setEnabled] = useState(true)
  const [toast, setToast] = useState<Toast | null>(null)
  const toastTimer = useRef(0)
  const [confirmRemove, setConfirmRemove] = useState<Profile | null>(null)
  const [pendingNav, setPendingNav] = useState<(() => void) | null>(null)
  const [ioMenu, setIoMenu] = useState(false)
  const [ioTab, setIoTab] = useState<IoTab | null>(null)
  const [update, setUpdate] = useState<Update | null>(null)
  const [versionOpen, setVersionOpen] = useState(false)
  const [updateStatus, setUpdateStatus] = useState<'checking' | 'checked' | 'failed'>('checking')
  /** 从别的页面跳进设置时指定的页签（如 AI 模型）；从侧栏进入时为 null，沿用上次的页签 */
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null)
  const checkingUpdate = useRef(false)
  const [version, setVersion] = useState('')
  const [hotkeyFailures, setHotkeyFailures] = useState<string[]>([])
  const [progress, setProgress] = useState<ObProgress>({ pending: false, done: [] })
  const progressRef = useRef(progress)
  const writes = useRef(Promise.resolve())
  const saveProgress = useCallback((patch: Partial<ObProgress>) => {
    const next = { ...progressRef.current, ...patch }
    progressRef.current = next
    setProgress(next)
    writes.current = writes.current.then(() => api.setOnboarding(JSON.stringify(next))).catch(e => flash(String(e)))
  }, [])
  const configured = !!config?.settings.ai.base_url.trim() && !!config?.settings.ai.model.trim()
  useEffect(() => {
    if (configured && progress.aiRemind) saveProgress({ aiRemind: false })
  }, [configured, progress.aiRemind, saveProgress])
  const [tutorial, setTutorial] = useState(false)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [view, setView] = useState<View>(() => (localStorage.getItem('view') === 'map' ? 'map' : 'list'))
  const skins = useSkins()
  const [navPref, setNavPref] = useState<boolean | null>(() => {
    const v = localStorage.getItem('navCompact')
    return v === null ? null : v === '1'
  })
  const [narrow, setNarrow] = useState(() => window.innerWidth < NARROW)
  const compact = navPref ?? narrow
  const searchRef = useRef<HTMLInputElement>(null)
  const dirtyRef = useRef(false)
  const pendingMutations = useRef(0)
  const aiHasDraft = useRef(false)
  const editorOpen = useRef(false)
  editorOpen.current = !!(editing || profileOpen || confirmRemove || versionOpen || ioTab || tutorial)
  const protectAiDraft = useCallback((protectedDraft: boolean) => {
    aiHasDraft.current = protectedDraft
  }, [])
  const onDirtyChange = useCallback((d: boolean) => {
    dirtyRef.current = d
    // 保存完成时，关闭等待保存期间弹出的放弃更改确认。
    if (!d) setPendingNav(null)
  }, [])

  // 托盘关闭时保留打开的编辑面板、未保存的草稿和进行中的保存操作。
  useEffect(() => {
    let timer: number | undefined
    const release = (token: number, retries = 20) => {
      if (editorOpen.current || dirtyRef.current || aiHasDraft.current ||
          document.querySelector('dialog[open], [data-keep-window="true"]')) return
      // 等待防抖写入和异步保存。重新打开后后端会拒绝旧的关闭令牌。
      if (pendingMutations.current || document.querySelector('[data-saving="true"]')) {
        if (retries > 0) timer = window.setTimeout(() => release(token, retries - 1), 500)
        return
      }
      void api.releaseSettings(token).catch((error) => console.error('释放设置页面失败', error))
    }
    const off = listen<number>('settings:release-requested', ({ payload }) => {
      window.clearTimeout(timer)
      release(payload)
    })
    return () => {
      window.clearTimeout(timer)
      void off.then((unlisten) => unlisten())
    }
  }, [])

  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth < NARROW)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  /** 编辑面板占工作区宽度的比例；窗口缩放时按比例跟随，拖动分隔条只改比例 */
  const [paneRatio, setPaneRatio] = useState(() => {
    const saved = Number(localStorage.getItem('paneRatio'))
    return saved > 0 && saved < 1 ? saved : PANE_RATIO
  })

  /** 拖动分隔条调整右侧编辑面板宽度 */
  const startResize = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    const splitter = e.currentTarget as HTMLElement
    const boardW = splitter.parentElement?.getBoundingClientRect().width || window.innerWidth
    const startW = splitter.nextElementSibling?.getBoundingClientRect().width ?? boardW * paneRatio
    const startX = e.clientX
    let moved = false
    let ratio = paneRatio
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - startX) < 3) return
      moved = true
      const w = Math.min(PANE_MAX, Math.max(PANE_MIN, startW + startX - ev.clientX))
      ratio = Math.round((w / boardW) * 1000) / 1000
      setPaneRatio(ratio)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove('resizing')
      if (moved) localStorage.setItem('paneRatio', String(ratio))
    }
    document.body.classList.add('resizing')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const reload = useCallback(async () => {
    const cfg = await api.getConfig()
    setLang(cfg.settings.language)
    setConfig(cfg)
    if (!cfg.settings.lua_enabled) setPage(p => p === 'lua' ? 'gestures' : p)
    // 快捷键在保存后重新注册，顺带刷新被占用的列表
    api
      .hotkeyFailures()
      .then(setHotkeyFailures)
      .catch((e) => {
        console.error('读取快捷键注册失败列表出错', e)
        setHotkeyFailures([])
      })
    return cfg
  }, [])

  const showToast = useCallback((msg: string, undo?: () => void) => {
    window.clearTimeout(toastTimer.current)
    setToast({ msg, undo })
    toastTimer.current = window.setTimeout(() => setToast(null), undo ? 4500 : 2200)
  }, [])
  const flash = useCallback((msg: string) => showToast(msg), [showToast])

  useEffect(() => {
    void reload()
    // 全新安装第一次打开，或者上次教程没学完也没关掉：自动打开新手教程
    void api.getOnboarding().then((text) => {
      const p = parseProgress(text)
      if (p) { progressRef.current = p; setProgress(p); if (p.pending) setTutorial(true) }
    }).catch((e) => console.error('读取教程进度失败', e))
    void api.configPath().then(setConfigPath)
    void api.isEnabled().then(setEnabled)
    const offs = [
      listen('config:changed', () => void reload()),
      listen<boolean>('enabled:changed', (e) => setEnabled(e.payload)),
      listen<number>('feedback:unread', (e) => setUnread(e.payload)),
    ]
    return () => offs.forEach((p) => void p.then((off) => off()))
  }, [reload])

  const checkForUpdates = useCallback(async () => {
    if (checkingUpdate.current) return
    checkingUpdate.current = true
    setUpdateStatus('checking')
    try {
      setUpdate(await checkRelease())
      setUpdateStatus('checked')
    } catch (e) {
      setUpdate(null)
      setUpdateStatus('failed')
      console.error('检查更新失败', e)
    } finally {
      checkingUpdate.current = false
    }
  }, [])

  useEffect(() => {
    getVersion()
      .then(setVersion)
      .catch((e) => console.error('获取版本号失败', e))
    void checkForUpdates()
  }, [checkForUpdates])

  const active: Profile | null = config ? config.profiles.find((p) => p.id === activeId) ?? config.profiles[0] : null
  const threshold = config?.settings.match_threshold ?? 0.8
  const aiActions = useMemo(() => config?.settings.ai.actions ?? [], [config])

  const conflicts = useMemo(
    () => (active ? findConflicts(active.gestures, threshold) : { pairs: [], ids: new Set<string>() }),
    [active, threshold],
  )
  const conflicted = useMemo(
    () => new Set((config?.profiles ?? []).filter((p) => findConflicts(p.gestures, threshold).pairs.length > 0).map((p) => p.id)),
    [config, threshold],
  )

  const matches = useCallback(
    (g: Gesture) => {
      if (filter === 'conf' && !conflicts.ids.has(g.id)) return false
      if (filter !== 'all' && filter !== 'conf' && KIND_FILTER[triggerKind(g)] !== filter) return false
      const q = query.trim().toLowerCase()
      if (!q) return true
      const hay = [
        g.name,
        describeAction(g.action, aiActions),
        CAT_LABEL[actionCat(g.action)],
        (g.hotkey ?? []).map(keyLabel).join('+'),
        g.action.kind === 'hotkey' ? g.action.keys.map(keyLabel).join('+') : '',
        g.region ? t(`region${g.region}`) : '',
      ]
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    },
    [filter, query, conflicts, aiActions],
  )

  /** 与列表显示顺序一致，供 ↑↓ 和面板里的 ‹ › 使用 */
  const ordered = useMemo(() => {
    const vis = (active?.gestures ?? []).filter(matches)
    return catGroups().flatMap(([cat]) => vis.filter((g) => actionCat(g.action) === cat))
  }, [active, matches])

  /** 有未保存的更改时先确认再执行 */
  const guardNav = useCallback((fn: () => void) => {
    if (dirtyRef.current) setPendingNav(() => fn)
    else fn()
  }, [])

  /** 每次要求打开「直接联系作者」时加一 */
  const [feedbackOpen, setFeedbackOpen] = useState(0)
  const openFeedback = useCallback(() => guardNav(() => {
    setFeedbackOpen((n) => n + 1)
    setEditing(null)
    setPage('help')
  }), [guardNav])
  useEffect(() => { if (page !== 'help') setFeedbackOpen(0) }, [page])
  // 点系统通知进来：窗口已打开时收事件，刚创建时主动取一次
  useEffect(() => {
    const take = () => void api.feedbackTakeOpen().then((open) => { if (open) openFeedback() })
    take()
    const off = listen('feedback:open', take)
    return () => void off.then((unlisten) => unlisten())
  }, [openFeedback])

  const select = useCallback(
    (g: Gesture) => {
      if (editing && !editing.isNew && editing.gesture.id === g.id) return
      guardNav(() => {
        setEditing({ gesture: g, isNew: false })
        requestAnimationFrame(() =>
          document.querySelector(`.g-row[data-id="${CSS.escape(g.id)}"]`)?.scrollIntoView({ block: 'nearest' }),
        )
      })
    },
    [editing, guardNav],
  )

  const step = useCallback(
    (delta: number) => {
      if (!ordered.length) return
      const i = editing && !editing.isNew ? ordered.findIndex((g) => g.id === editing.gesture.id) : -1
      const next = ordered[Math.max(0, Math.min(ordered.length - 1, i < 0 ? 0 : i + delta))]
      if (next) select(next)
    },
    [ordered, editing, select],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (page !== 'gestures' || document.querySelector('.mask')) return
      if (e.key === '/' && !isTyping(e.target)) {
        e.preventDefault()
        searchRef.current?.focus()
      } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !isTyping(e.target) && view === 'list') {
        e.preventDefault()
        step(e.key === 'ArrowDown' ? 1 : -1)
      } else if (e.key === 'Escape' && e.target === searchRef.current) {
        setQuery('')
        searchRef.current?.blur()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [page, view, step])

  if (!config || !active) return null

  const activePassthrough = !!active.exe && !!active.passthrough
  const editLive = editing && !editing.isNew ? active.gestures.find((g) => g.id === editing.gesture.id) ?? editing.gesture : editing?.gesture
  const editIdx = editing && !editing.isNew ? ordered.findIndex((g) => g.id === editing.gesture.id) : -1
  const paneConflicts: PaneConflict[] =
    editing && !editing.isNew
      ? conflicts.pairs
          .filter((p) => p.a.id === editing.gesture.id || p.b.id === editing.gesture.id)
          .map((p) => {
            const other = p.a.id === editing.gesture.id ? p.b : p.a
            return { other, what: triggerText(other) }
          })
      : []

  const trackMutation = async <T,>(fn: () => Promise<T>) => {
    pendingMutations.current += 1
    try {
      return await fn()
    } finally {
      pendingMutations.current -= 1
    }
  }

  const guard = async (fn: () => Promise<void>) =>
    trackMutation(async () => {
      try {
        await fn()
        await reload()
        return true
      } catch (e) {
        flash(String(e))
        return false
      }
    })

  /** 失败时把后端的错误抛回编辑面板，由面板内联显示 */
  const saveGesture = (gesture: Gesture) =>
    trackMutation(async () => {
      await api.upsertGesture(active.id, gesture)
      let saved = gesture
      try {
        const cfg = await reload()
        saved = cfg.profiles.find((p) => p.id === active.id)?.gestures.find((g) => g.id === gesture.id) ?? gesture
        flash(t('saved'))
      } catch (e) {
        // 写入已成功，即使刷新失败也要更新本地的已保存版本。
        setConfig((cfg) => cfg && ({
          ...cfg,
          profiles: cfg.profiles.map((p) => p.id !== active.id ? p : {
            ...p,
            gestures: p.gestures.some((g) => g.id === gesture.id)
              ? p.gestures.map((g) => g.id === gesture.id ? gesture : g)
              : [...p.gestures, gesture],
          }),
        }))
        flash(String(e))
      }
      setEditing((current) => current === editing ? { gesture: saved, isNew: false } : current)
      return saved
    })

  const removeGesture = (g: Gesture) => {
    const profileId = active.id
    void guard(async () => {
      await api.removeGesture(profileId, g.id)
      if (editing && editing.gesture.id === g.id) {
        dirtyRef.current = false
        setEditing(null)
      }
      showToast(t('mainToastDeleted', { name: g.name }), () => {
        setToast(null)
        void guard(() => api.upsertGesture(profileId, g))
      })
    })
  }

  const toggleGesture = (g: Gesture) => void guard(() => api.setGestureEnabled(active.id, g.id, !g.enabled))

  const openDocs = () => void openExternal(DOCS_URL).catch((e) => flash(String(e)))

  /** AI 页和帮助页的「模型设置」都跳到 设置 › AI 模型 */
  const openAiSettings = () =>
    guardNav(() => {
      setSettingsTab('ai')
      setPage('settings')
    })

  const saveProfile = (profile: Profile) =>
    trackMutation(async () => {
      await api.upsertProfile(profile)
      setProfileOpen(false)
      setActiveId(profile.id)
      setEditing(null)
      await reload().catch((e) => flash(String(e)))
    })

  const saveSettings = (settings: Settings) =>
    guard(async () => {
      await api.saveSettings(withPresets(settings))
    })

  /** AI 页保存：只改 settings.ai 的指定字段，失败时抛回由页面内联显示 */
  const saveAi = (patch: Partial<AiSettings>) =>
    trackMutation(async () => {
      await api.saveSettings({ ...config.settings, ai: { ...config.settings.ai, ...patch } })
      await reload()
      flash(t('saved'))
    })

  const removeAiAction = (id: string) =>
    trackMutation(async () => {
      await api.removeAiAction(id)
      await reload()
      flash(t('mainAiActionDeleted'))
    })

  /** 新建面板：一律经过未保存确认 */
  const openNew = (gesture: Gesture) =>
    guardNav(() => {
      setPage('gestures')
      setEditing({ gesture, isNew: true })
    })

  /** 为 AI 动作新建一条手势：跳回手势页并打开新建面板 */
  const bindAiAction = (action: AiAction) => {
    if (activePassthrough) setActiveId('global')
    openNew({ ...emptyGesture(), name: action.name, action: { kind: 'ai_custom', id: action.id } })
  }

  /** 帮助页打开教程：先关掉编辑面板，免得教程里的录制写进正在编辑的手势 */
  const openTutorial = () =>
    guardNav(() => {
      setEditing(null)
      setTutorial(true)
    })

  const toggleMaster = async (on: boolean) => {
    await api.setEnabled(on)
    setEnabled(on)
  }

  const createPath = (trigger: TriggerButton, seq: string) => {
    const tpl = templateFromSeq(seq)
    if (!tpl) return
    openNew({ ...emptyGesture(trigger), ...tpl })
  }
  const createZone = (region: Region, wheel: WheelDir) => openNew({ ...emptyGesture(), trigger: null, region, wheel: [wheel] })
  const createFromStroke = (trigger: TriggerButton, raw: Point[]) => {
    const points = normalizeStroke(raw)
    if (!points) return flash(t('mainStrokeTooShort'))
    openNew({ ...emptyGesture(trigger), points, times: evenTimes(points.length) })
  }

  const own = active.gestures
  const kindCount = (f: Exclude<Filter, 'conf'>) => (f === 'all' ? own.length : own.filter((g) => KIND_FILTER[triggerKind(g)] === f).length)
  const listed = own.filter(matches)

  const viewSwitch = (
    <div className="seg vsw" data-tour="viewSwitch" title={t('mainSwitchView')}>
      {([['list', t('mainViewList'), List], ['map', t('mainViewMap'), MapIcon]] as const).map(([v, l, Icon]) => (
        <button key={v} type="button" className={view === v ? 'on' : ''}
          onClick={() => {
            setView(v)
            localStorage.setItem('view', v)
          }}>
          <Icon size={13} strokeWidth={2} />
          {l}
        </button>
      ))}
    </div>
  )

  return (
    <div className={compact ? 'app compact' : 'app'}>
      <Sidebar
        skins={skins}
        page={page}
        onPage={(p) => guardNav(() => setPage(p))}
        profiles={config.profiles}
        activeId={active.id}
        conflicted={conflicted}
        onSelectProfile={(id) =>
          guardNav(() => {
            setPage('gestures')
            if (id === active.id) return
            setActiveId(id)
            setEditing(null)
          })
        }
        onAddProfile={() => setProfileOpen(true)}
        onPassthrough={(p, pass) =>
          void guard(async () => {
            await api.setProfilePassthrough(p.id, pass)
            flash(pass ? t('passthroughOn') : t('passthroughOff'))
          })
        }
        onRemoveProfile={setConfirmRemove}
        luaCount={config.settings.lua_enabled ? config.settings.lua_scripts?.length ?? 0 : undefined}
        aiCount={aiActions.length} aiRemind={!!progress.aiRemind && !configured}
        enabled={enabled}
        onToggleEnabled={() => void toggleMaster(!enabled).catch((e) => flash(String(e)))}
        language={config.settings.language}
        onLanguage={(language) => saveSettings({ ...config.settings, language })}
        compact={compact}
        onToggleCompact={() => {
          localStorage.setItem('navCompact', compact ? '0' : '1')
          setNavPref(!compact)
        }}
        unread={unread}
        onSettings={() =>
          guardNav(() => {
            setSettingsTab(null)
            setPage('settings')
          })
        }
        version={version}
        update={update}
        onVersion={() => {
          setVersionOpen(true)
          void checkForUpdates()
        }}
      />

      <div className="content">
        {page === 'settings' && (
          <SettingsPage
            initial={config.settings}
            initialTab={settingsTab ?? undefined}
            configPath={configPath}
            onSave={saveSettings}
            onSaveAi={saveAi}
            onDirtyChange={onDirtyChange}
            skins={skins}
            version={version}
            update={update}
            updateStatus={updateStatus}
            onVersion={() => {
              setVersionOpen(true)
              void checkForUpdates()
            }}
            onDocs={openDocs}
            onToast={flash}
          />
        )}
        {page === 'help' && (
          <HelpPage settings={config.settings} onSaveSettings={saveSettings} unread={unread} feedback={feedbackOpen}
            onAiService={openAiSettings} onDocs={openDocs} onTutorial={openTutorial} />
        )}
        {page === 'lua' && config.settings.lua_enabled && (
          <LuaPage scripts={config.settings.lua_scripts ?? []} profiles={config.profiles}
            onDirty={onDirtyChange}
            onSave={scripts => trackMutation(async () => {
              await api.saveSettings({ ...config.settings, lua_scripts: scripts })
              await reload()
              flash(t('saved'))
            })}
            onBind={script => {
              if (activePassthrough) setActiveId('global')
              openNew({ ...emptyGesture(), name: script.name, action: { kind: 'lua_script', id: script.id, output: 'popup' } })
            }} />
        )}
        {page === 'ai' && (
          <AiPage
            saved={config.settings.ai}
            profiles={config.profiles}
            onSaveActions={(actions) => saveAi({ actions })}
            onRemoveAction={removeAiAction}
            onOpenService={openAiSettings}
            onBind={bindAiAction}
            onProtectDraft={protectAiDraft}
          />
        )}

        <div className="board" hidden={page !== 'gestures'} style={{ gridTemplateColumns: `minmax(0, 1fr) 1px clamp(${PANE_MIN}px, ${(paneRatio * 100).toFixed(1)}%, ${PANE_MAX}px)` }}>
          <main className={activePassthrough ? 'main dim' : 'main'}>
            <div className="toolbar">
              <div className="crumb">
                <span>{active.exe ? t('mainProfileGestures', { name: active.name }) : t('mainGlobalGestures')}</span>
                <small>
                  {t('mainCounts', { total: own.length, enabled: own.filter((g) => g.enabled).length })}
                </small>
              </div>
              <label className="search" data-tour="searchBar">
                <Search size={15} strokeWidth={2} />
                <input ref={searchRef} type="text" value={query} placeholder={t('mainSearchPlaceholder')} autoComplete="off"
                  spellCheck={false} onChange={(e) => setQuery(e.target.value)} />
                <kbd>/</kbd>
              </label>
              <div style={{ position: 'relative' }}>
                <button type="button" className="btn-icon" title={`${t('importConfig')} / ${t('exportConfig')}`}
                  onClick={() => setIoMenu(!ioMenu)}>
                  <MoreHorizontal size={16} strokeWidth={2} />
                </button>
                {ioMenu && (
                  <>
                    <div className="menu-mask" onClick={() => setIoMenu(false)} />
                    <div className="menu" style={{ position: 'absolute', right: 0, top: 'calc(100% + 6px)' }}>
                      <button type="button" onClick={() => { setIoMenu(false); setIoTab('import') }}>
                        <Download size={13} strokeWidth={2} />
                        {t('importConfig')}…
                      </button>
                      <button type="button" onClick={() => { setIoMenu(false); setIoTab('export') }}>
                        <Upload size={13} strokeWidth={2} />
                        {t('exportConfig')}…
                      </button>
                      <div className="menu-sep" />
                      <button type="button" onClick={() => {
                        setIoMenu(false)
                        void api.openConfigFolder().catch((e) => flash(String(e)))
                      }}>
                        <FolderOpen size={13} strokeWidth={2} />
                        {t('openConfigFolder')}
                      </button>
                    </div>
                  </>
                )}
              </div>
              <button type="button" data-tour="add" className="btn-primary" onClick={() => openNew(emptyGesture())}>
                <Plus size={14} strokeWidth={2.2} />
                {t('addGesture')}
              </button>
            </div>

            <div className="skin-art" data-skin-slot="toolbar" data-view={view} aria-hidden="true" />
            {view === 'list' && (
              <div className="filters" data-tour="filters">
                {filters().map(([f, l]) => (
                  <button key={f} type="button" className={filter === f ? 'fchip on' : 'fchip'} onClick={() => setFilter(f)}>
                    {l}
                    <span className="n">{kindCount(f)}</span>
                  </button>
                ))}
                {conflicts.ids.size > 0 && (
                  <button type="button" className={filter === 'conf' ? 'fchip bad on' : 'fchip bad'} onClick={() => setFilter('conf')}>
                    <TriangleAlert size={12} strokeWidth={2} />
                    {t('mainFilterConflict')}
                    <span className="n">{conflicts.ids.size}</span>
                  </button>
                )}
                <span className="grow" />
                <span className="legend" data-tour="legend">
                  {(['key', 'url', 'app', 'ai', 'tool'] as const).map((c) => (
                    <span key={c}>
                      <i style={{ background: CAT_COLOR[c] }} />
                      {CAT_LABEL[c]}
                    </span>
                  ))}
                </span>
                {viewSwitch}
              </div>
            )}

            {!enabled && (
              <div className="pausebar" role="status">
                <Pause size={15} strokeWidth={2} />
                <b>{t('mainPausedTitle')}</b>{t('mainPausedBody')}
                <button type="button" className="btn-outline" onClick={() => void toggleMaster(true).catch((e) => flash(String(e)))}>
                  {t('mainResume')}
                </button>
              </div>
            )}
            <PermissionBanner />
            {activePassthrough && (
              <div className="banner" role="status">
                <Ban size={16} strokeWidth={2} className="banner-icon" />
                <span>
                  {active.name} {t('passthroughBanner')}
                </span>
              </div>
            )}

            {view === 'list' ? (
              <GestureList
                gestures={listed}
                draft={editing?.isNew ? editing.gesture : null}
                selectedId={editing && !editing.isNew ? editing.gesture.id : null}
                conflictIds={conflicts.ids}
                hotkeyFailures={hotkeyFailures}
                aiActions={aiActions}
                emptyText={own.length ? t('mainNoMatch') : t('noGesture')}
                onSelect={select}
                onToggle={toggleGesture}
                onDuplicate={(g) => openNew(cloneGesture(g, t('copySuffix')))}
                onDelete={removeGesture}
              />
            ) : (
              <GestureMap
                gestures={own}
                conflictIds={conflicts.ids}
                selectedId={editing && !editing.isNew ? editing.gesture.id : null}
                matches={matches}
                aiActions={aiActions}
                matchThreshold={threshold}
                viewSwitch={viewSwitch}
                onSelect={select}
                onCreatePath={createPath}
                onCreateZone={createZone}
                onCreateFromStroke={createFromStroke}
                onToast={flash}
              />
            )}
          </main>

          <div
            className="splitter"
            title={t('paneResizeHint')}
            onPointerDown={startResize}
            onDoubleClick={() => {
              localStorage.removeItem('paneRatio')
              setPaneRatio(PANE_RATIO)
            }}
          />

          {editing && editLive ? (
            <LuaContext.Provider value={{ enabled: !!config.settings.lua_enabled, scripts: config.settings.lua_scripts ?? [],
              enable: async () => {
                const settings = withPresets({ ...config.settings, lua_enabled: true })
                await trackMutation(async () => { await api.saveSettings(settings); await reload() })
                return settings.lua_scripts ?? []
              },
            }}>
            <GesturePane
              key={`${active.id}:${editing.gesture.id}`}
              initial={editLive}
              isNew={editing.isNew}
              aiActions={aiActions}
              siblings={own}
              profileName={active.exe ? t('mainProfileConfig', { name: active.name }) : t('mainGlobalConfig')}
              conflicts={paneConflicts}
              hotkeyFailures={hotkeyFailures}
              paused={!enabled}
              onSave={saveGesture}
              onClose={() => guardNav(() => setEditing(null))}
              onToggle={toggleGesture}
              onDelete={removeGesture}
              onDuplicate={(g) => openNew(cloneGesture(g, t('copySuffix')))}
              onGoto={select}
              onPrev={editIdx > 0 ? () => step(-1) : null}
              onNext={editIdx >= 0 && editIdx < ordered.length - 1 ? () => step(1) : null}
              onDirtyChange={onDirtyChange}
            />
            </LuaContext.Provider>
          ) : (
            <aside className="pane">
              <div className="d-empty">
                <Spline size={42} strokeWidth={1.2} />
                {t('paneEmpty')}
                <br />
                {t('mainMapHintPre')}<b>{t('mainMapHintBold')}</b>{t('mainMapHintPost')}
                <div style={{ marginTop: 14 }}>
                  <button type="button" className="btn-outline btn-sm" onClick={() => openNew(emptyGesture())}>
                    <Plus size={14} strokeWidth={2} />
                    {t('addGesture')}
                  </button>
                </div>
              </div>
            </aside>
          )}
        </div>
      </div>

      {ioTab && (
        <ConfigIoDialog
          config={config}
          initialTab={ioTab}
          onClose={() => setIoTab(null)}
          onExported={(path) => {
            setIoTab(null)
            flash(t('exportDone') + path)
          }}
          onImported={(report) => {
            setIoTab(null)
            dirtyRef.current = false
            setEditing(null)
            void reload()
              .then((cfg) => {
                if (!cfg.profiles.some((p) => p.id === activeId)) setActiveId('global')
              })
              .catch((e) => flash(String(e)))
            flash(`${t('importDone')}：${summarizeImport(report)}`)
          }}
        />
      )}
      {profileOpen && <ProfileDialog onSave={saveProfile} onClose={() => setProfileOpen(false)} />}
      {confirmRemove && (
        <div className="mask" onMouseDown={(e) => e.target === e.currentTarget && setConfirmRemove(null)}>
          <div className="dialog narrow">
            <div className="dialog-head">
              <h2>{t('removeProfile')}</h2>
            </div>
            <div className="dialog-body">
              <p>{t('confirmRemoveProfile')}</p>
            </div>
            <div className="dialog-foot">
              <button type="button" className="btn-outline subtle" onClick={() => setConfirmRemove(null)}>
                {t('cancel')}
              </button>
              <button
                type="button"
                className="btn-primary danger"
                onClick={() =>
                  void guard(async () => {
                    await api.removeProfile(confirmRemove.id)
                    if (confirmRemove.id === active.id) {
                      dirtyRef.current = false
                      setEditing(null)
                      setActiveId('global')
                    }
                    setConfirmRemove(null)
                  })
                }
              >
                <Trash2 size={16} strokeWidth={2} />
                {t('confirm')}
              </button>
            </div>
          </div>
        </div>
      )}
      {pendingNav && (
        <div className="mask" onMouseDown={(e) => e.target === e.currentTarget && setPendingNav(null)}>
          <div className="dialog narrow" role="alertdialog" aria-modal="true">
            <div className="dialog-head">
              <h2>{t('mainDiscardTitle')}</h2>
            </div>
            <div className="dialog-body">
              <p>{t('mainDiscardBody')}</p>
            </div>
            <div className="dialog-foot">
              <button type="button" className="btn-outline subtle" autoFocus onClick={() => setPendingNav(null)}>
                {t('mainKeepEditing')}
              </button>
              <button
                type="button"
                className="btn-primary danger"
                onClick={() => {
                  const fn = pendingNav
                  setPendingNav(null)
                  dirtyRef.current = false
                  fn()
                }}
              >
                {t('mainDiscard')}
              </button>
            </div>
          </div>
        </div>
      )}
      <ReplyNotice unread={unread} onOpen={openFeedback} />
      {toast && (
        <div className="toast" role="status">
          <span>{toast.msg}</span>
          {toast.undo && (
            <button type="button" onClick={toast.undo}>
              {t('mainUndo')}
            </button>
          )}
        </div>
      )}
      {versionOpen && (
        <VersionDialog
          version={version}
          update={update}
          updateStatus={updateStatus}
          onCheck={checkForUpdates}
          onClose={() => setVersionOpen(false)}
        />
      )}
      {tutorial && (
        <CoachTour config={config} configured={configured} enabled={enabled} progress={progress}
          editing={editing?.gesture.id} isNew={!!editing?.isNew} page={page} saveProgress={saveProgress}
          onClose={() => setTutorial(false)} onAiSettings={openAiSettings}
          onAiPage={() => guardNav(() => setPage('ai'))}
          onGestures={() => guardNav(() => {
            setPage('gestures'); setView('list'); setFilter('all'); setQuery(''); setActiveId('global')
          })}
        />
      )}
      <EffectsLayer effects={skins.active.effects} enabled={skins.enabled} page={page} />
      {skins.warning && <ScriptWarning warning={skins.warning} respond={skins.respond}
        key={skins.warning === 'enable' ? 'enable' : skins.warning.id + ':' + skins.warning.script?.digest} />}
    </div>
  )
}
