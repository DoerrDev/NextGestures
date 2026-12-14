import { useEffect, useState } from 'react'
import type { Update } from '@tauri-apps/plugin-updater'
import {
  Ban,
  CodeXml,
  Check,
  ChevronDown,
  CircleHelp,
  Globe,
  Info,
  Languages,
  LockKeyhole,
  Menu,
  Monitor,
  Moon,
  MoreHorizontal,
  Plus,
  Power,
  Settings2,
  Sparkles,
  Spline,
  Sun,
  Trash2,
} from 'lucide-react'
import { api, type Profile } from '../api'
import { AUTO, LANGS, t } from '../i18n'
import type { ThemeMode } from '../skins/skins'
import type { SkinsState } from '../skins/useSkins'

export type Page = 'gestures' | 'ai' | 'help' | 'settings' | 'lua'

interface Props {
  skins: Pick<SkinsState, 'mode' | 'setMode' | 'active' | 'tone'>
  page: Page
  onPage: (page: Page) => void
  profiles: Profile[]
  activeId: string
  /** 有触发冲突的配置组 */
  conflicted: Set<string>
  onSelectProfile: (id: string) => void
  onAddProfile: () => void
  onPassthrough: (profile: Profile, passthrough: boolean) => void
  onRemoveProfile: (profile: Profile) => void
  aiRemind?: boolean
  aiCount: number
  luaCount?: number
  enabled: boolean
  onToggleEnabled: () => void
  compact: boolean
  onToggleCompact: () => void
  /** 作者的未读回复数，显示在「帮助」上 */
  unread: number
  onSettings: () => void
  version: string
  update: Update | null
  onVersion: () => void
  /** settings.language 的当前值（具体语言或 auto） */
  language: string
  onLanguage: (language: string) => void
}

const AVATAR_COLORS = ['#ea4335', '#0d9488', '#00a86b', '#7c3aed', '#db2777', '#ea580c', '#2563eb', '#0891b2']

/** exe 文件名（小写）→ 程序图标 data URL。安装程序列表枚举较慢，整个会话只取一次 */
let iconCache: Promise<Map<string, string>> | null = null
let loadedAt = 0

function loadIcons(): Promise<Map<string, string>> {
  iconCache ??= api
    .listInstalledApps()
    .then((apps) => {
      const m = new Map<string, string>()
      for (const a of apps) if (a.profile_target && a.icon && !m.has(a.profile_target)) m.set(a.profile_target, a.icon)
      loadedAt = Date.now()
      return m
    })
    .catch((e) => {
      console.error('读取程序图标失败', e)
      iconCache = null
      return new Map<string, string>()
    })
  return iconCache
}

/** 每个 exe 最多因为没命中而重新枚举一次（例如刚安装的程序） */
const retried = new Set<string>()

function useProgramIcons(exes: string[]): Map<string, string> {
  const [icons, setIcons] = useState<Map<string, string>>(() => new Map())
  const key = exes.join('|')
  useEffect(() => {
    let alive = true
    const list = key ? key.split('|') : []
    void loadIcons()
      .then((m) => {
        const missing = list.filter((e) => !m.has(e) && !retried.has(e))
        missing.forEach((e) => retried.add(e))
        // 列表刚枚举过就不必再来一次
        if (!missing.length || Date.now() - loadedAt < 10_000) return m
        iconCache = null
        return loadIcons()
      })
      .then((m) => alive && setIcons(m))
    return () => {
      alive = false
    }
  }, [key])
  return icons
}

/** 程序配置组头像：优先用程序自己的图标，取不到时用名称首字母，颜色由名称稳定地散列出来 */
export function ProfileAvatar({ profile, icon }: { profile: Profile; icon?: string }) {
  if (!profile.exe) {
    return (
      <span className="appi glob">
        <Globe size={17} strokeWidth={1.8} />
      </span>
    )
  }
  if (icon) {
    return (
      <span className="appi img">
        <img src={icon} alt="" draggable={false} />
      </span>
    )
  }
  let h = 0
  for (const ch of profile.exe || profile.name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return (
    <span className="appi" style={{ background: AVATAR_COLORS[h % AVATAR_COLORS.length] }}>
      {[...(profile.name || profile.exe)][0]?.toUpperCase()}
    </span>
  )
}

/** 左侧 NavigationView：页面导航（配置组嵌在「手势」下）+ 底部开关 */
function ThemePicker({ active, mode, setMode, tone }: Props['skins']) {
  const locked = active.tones.length === 1
  const value = locked ? tone : mode
  const Icon = { system: Monitor, light: Sun, dark: Moon }[value]
  const Indicator = locked ? LockKeyhole : ChevronDown
  const labels = { system: t('setModeSystem'), light: t('setModeLight'), dark: t('setModeDark') }
  const title = locked
    ? t(tone === 'dark' ? 'setModeOnlyDark' : 'setModeOnlyLight')
    : `${t('setModeTitle')}: ${labels[value]}`

  return (
    <label className="nv nv-lang nv-theme" title={title}>
      <Icon size={17} strokeWidth={1.8} />
      <span className="lbl">{t('setModeTitle')}</span>
      <span className="theme-value" aria-hidden="true">{labels[value]}</span>
      <select
        aria-label={t('setModeTitle')}
        disabled={locked}
        value={value}
        onChange={(e) => setMode(e.target.value as ThemeMode)}
      >
        {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      <Indicator className="chev" size={14} strokeWidth={1.8} aria-hidden="true" />
    </label>
  )
}

export function Sidebar(props: Props) {
  const { page, profiles, activeId, conflicted, compact } = props
  const [open, setOpen] = useState(true)
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const menuProfile = menu ? profiles.find((p) => p.id === menu.id) : undefined
  const totalGestures = profiles.reduce((n, p) => n + p.gestures.length, 0)
  const tip = (label: string) => (compact ? label : undefined)
  const icons = useProgramIcons(profiles.filter((p) => p.exe).map((p) => p.exe.toLowerCase()))

  return (
    <nav className="nav" aria-label={t('appName')}>
      <div className="nav-top">
        <button type="button" className="nav-ham" title={compact ? t('navExpand') : t('navCollapse')} onClick={props.onToggleCompact}>
          <Menu size={16} strokeWidth={1.8} />
        </button>
        <span className="nav-title">{t('appName')}</span>
        <span className={props.enabled ? 'nav-state' : 'nav-state off'} role="status">
          <i />
          {props.enabled ? t('stateRunning') : t('statePaused')}
        </span>
      </div>

      <div className="nav-scroll">
        <button
          type="button"
          data-tour="navGestures"
          className={page === 'gestures' && compact ? 'nv on' : 'nv'}
          title={tip(`${t('navGestures')} · ${totalGestures}`)}
          aria-expanded={open}
          onClick={() => {
            if (page !== 'gestures') {
              props.onPage('gestures')
              setOpen(true)
            } else setOpen(!open)
          }}
        >
          <Spline size={17} strokeWidth={1.8} />
          <span className="lbl">{t('navGestures')}</span>
          <span className={open ? 'chev up' : 'chev'}>
            <ChevronDown size={14} strokeWidth={2} />
          </span>
        </button>

        {open && (
          <div className="nv-kids" data-tour="profiles">
            {profiles.map((p, i) => (
              <div key={p.id}>
                {i === 1 && <div className="nv-cap">{t('navProfileCap')}</div>}
                <div
                  role="button"
                  tabIndex={0}
                  className={page === 'gestures' && p.id === activeId ? 'nv kid on' : 'nv kid'}
                  title={tip(p.exe ? p.name : t('global'))}
                  onClick={() => props.onSelectProfile(p.id)}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && e.key === 'Enter') props.onSelectProfile(p.id)
                  }}
                >
                  <ProfileAvatar profile={p} icon={icons.get(p.exe.toLowerCase())} />
                  <span className="lbl">{p.exe ? p.name : t('globalShort')}</span>
                  {p.exe && p.passthrough && <Ban size={13} className="muted" aria-label={t('passthroughOn')} />}
                  {conflicted.has(p.id) && <span className="cdot" title={t('conflictTip')} />}
                  {p.exe && (
                    <button
                      type="button"
                      className={menu?.id === p.id ? 'icon-btn more open' : 'icon-btn more'}
                      style={{ width: 22, height: 22 }}
                      title={t('more')}
                      onClick={(e) => {
                        e.stopPropagation()
                        const button = e.currentTarget.getBoundingClientRect()
                        const row = e.currentTarget.closest('.nv')?.getBoundingClientRect()
                        setMenu(menu?.id === p.id ? null : { id: p.id, x: (row?.right ?? button.right) + 8, y: Math.min(button.top, window.innerHeight - 130) })
                      }}
                    >
                      <MoreHorizontal size={14} strokeWidth={2} />
                    </button>
                  )}
                  <span className="badge">{p.gestures.length}</span>
                </div>
              </div>
            ))}
            <button type="button" data-tour="addProfile" className="nv kid add" title={tip(t('addProfile'))} onClick={props.onAddProfile}>
              <Plus size={16} strokeWidth={1.8} />
              <span className="lbl">{t('addProfileLong')}</span>
            </button>
          </div>
        )}

        <button
          type="button"
          data-tour="aiNav" data-remind={props.aiRemind || undefined} className={page === 'ai' ? 'nv on' : 'nv'}
          title={tip(t('navAi'))}
          aria-current={page === 'ai' ? 'page' : undefined}
          onClick={() => props.onPage('ai')}
        >
          <Sparkles size={17} strokeWidth={1.8} />
          <span className="lbl">{t('navAi')}</span>
          <span className="badge">{props.aiCount}</span>
        </button>
        {props.luaCount !== undefined && (
          <button type="button" className={page === 'lua' ? 'nv on' : 'nv'} title={tip(t('luaTitle'))}
            aria-current={page === 'lua' ? 'page' : undefined} onClick={() => props.onPage('lua')}>
            <CodeXml size={17} strokeWidth={1.8} />
            <span className="lbl">{t('luaTitle')}</span>
            <span className="badge">{props.luaCount}</span>
          </button>
        )}

        <div className="nav-sep" />

        <button
          type="button"
          data-tour="helpNav"
          className={page === 'help' ? 'nv on' : 'nv'}
          title={tip(props.unread > 0 ? `${t('navHelp')} · ${props.unread} ${t('fbUnread')}` : t('navHelp'))}
          aria-current={page === 'help' ? 'page' : undefined}
          onClick={() => props.onPage('help')}
        >
          <CircleHelp size={17} strokeWidth={1.8} />
          <span className="lbl">{t('navHelp')}</span>
          {props.unread > 0 && <span className="udot" title={`${props.unread} ${t('fbUnread')}`} />}
        </button>
        <button
          type="button"
          data-tour="settingsNav"
          className={page === 'settings' ? 'nv on' : 'nv'}
          title={tip(t('settings'))}
          aria-current={page === 'settings' ? 'page' : undefined}
          onClick={props.onSettings}
        >
          <Settings2 size={17} strokeWidth={1.8} />
          <span className="lbl">{t('settings')}</span>
        </button>
      </div>

      <div className="skin-nav-space" aria-hidden="true">
        <div className="skin-art" data-skin-slot="nav" data-page={page} data-enabled={props.enabled} />
      </div>
      <div className="nav-foot">
        <button
          type="button"
          role="switch"
          aria-checked={props.enabled}
          data-tour="power"
          className="nv"
          title={props.enabled ? t('masterPauseHint') : t('masterResumeHint')}
          onClick={props.onToggleEnabled}
        >
          <span className={props.enabled ? 'pw' : 'pw off'}>
            <Power size={17} strokeWidth={1.8} />
          </span>
          <span className="lbl">{t('gestureRecognition')}</span>
          <span className={props.enabled ? 'tg on' : 'tg'} />
        </button>
        <ThemePicker {...props.skins} />
        <label className="nv nv-lang" title={t('language')}>
          <Languages size={17} strokeWidth={1.8} />
          <select
            className="lbl"
            aria-label={t('language')}
            value={props.language || AUTO}
            onChange={(e) => props.onLanguage(e.target.value)}
          >
            <option value={AUTO}>{t('langAuto')}</option>
            {LANGS.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
          <ChevronDown className="chev" size={14} strokeWidth={1.8} aria-hidden="true" />
        </label>
        {props.version && (
          <button
            type="button"
            className="nv"
            title={props.update ? `${t('updateHint')} v${props.update.version}` : t('versionHint')}
            aria-haspopup="dialog"
            onClick={props.onVersion}
          >
            <Info size={17} strokeWidth={1.8} />
            <span className="lbl">{t('about')} {t('appName')}</span>
            {props.update && <span className="udot" />}
            <span className="ver">{props.version}</span>
          </button>
        )}
      </div>

      {menu && menuProfile && (
        <>
          <div className="menu-mask" onClick={() => setMenu(null)} />
          <div className="menu" style={{ left: menu.x, top: menu.y }}>
            {([false, true] as const).map((pass) => (
              <button
                key={String(pass)}
                type="button"
                onClick={() => {
                  setMenu(null)
                  props.onPassthrough(menuProfile, pass)
                }}
              >
                <Check size={13} strokeWidth={2.4} className={!!menuProfile.passthrough === pass ? '' : 'hid'} />
                {pass ? t('modePassthrough') : t('modeNative')}
              </button>
            ))}
            <div className="menu-sep" />
            <button
              type="button"
              className="danger"
              onClick={() => {
                setMenu(null)
                props.onRemoveProfile(menuProfile)
              }}
            >
              <Trash2 size={13} strokeWidth={2} />
              {t('removeProfile')}
            </button>
          </div>
        </>
      )}
    </nav>
  )
}
