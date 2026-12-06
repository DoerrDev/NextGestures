import { useState } from 'react'
import type { Update } from '@tauri-apps/plugin-updater'
import {
  Ban,
  BookOpen,
  Check,
  ChevronDown,
  Globe,
  Info,
  Menu,
  Moon,
  MoreHorizontal,
  Plus,
  Power,
  Settings2,
  Sparkles,
  Spline,
  Trash2,
} from 'lucide-react'
import type { Profile } from '../api'
import { t } from '../i18n'

export type Page = 'gestures' | 'ai'

interface Props {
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
  aiCount: number
  enabled: boolean
  onToggleEnabled: () => void
  dark: boolean
  onToggleDark: () => void
  compact: boolean
  onToggleCompact: () => void
  unread: number
  onSettings: () => void
  onDocs: () => void
  version: string
  update: Update | null
  onVersion: () => void
}

const AVATAR_COLORS = ['#ea4335', '#0d9488', '#00a86b', '#7c3aed', '#db2777', '#ea580c', '#2563eb', '#0891b2']

/** 程序配置组的字母头像，颜色由名称稳定地散列出来 */
export function ProfileAvatar({ profile }: { profile: Profile }) {
  if (!profile.exe) {
    return (
      <span className="appi glob">
        <Globe size={17} strokeWidth={1.8} />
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
export function Sidebar(props: Props) {
  const { page, profiles, activeId, conflicted, compact } = props
  const [open, setOpen] = useState(true)
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const menuProfile = menu ? profiles.find((p) => p.id === menu.id) : undefined
  const totalGestures = profiles.reduce((n, p) => n + p.gestures.length, 0)
  const tip = (label: string) => (compact ? label : undefined)

  return (
    <nav className="nav" aria-label={t('appName')}>
      <div className="nav-top">
        <button type="button" className="nav-ham" title={compact ? '展开导航' : '折叠导航'} onClick={props.onToggleCompact}>
          <Menu size={16} strokeWidth={1.8} />
        </button>
        <span className="nav-logo" aria-hidden="true">
          <Spline size={12} strokeWidth={2.6} />
        </span>
        <span className="nav-title">{t('appName')}</span>
        <span className={props.enabled ? 'nav-state' : 'nav-state off'} role="status">
          <i />
          {props.enabled ? '运行中' : '已暂停'}
        </span>
      </div>

      <div className="nav-scroll">
        <button
          type="button"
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
          <div className="nv-kids">
            {profiles.map((p, i) => (
              <div key={p.id}>
                {i === 1 && <div className="nv-cap">程序专属配置</div>}
                <div
                  role="button"
                  tabIndex={0}
                  className={page === 'gestures' && p.id === activeId ? 'nv kid on' : 'nv kid'}
                  title={tip(p.exe ? p.name : t('global'))}
                  onClick={() => props.onSelectProfile(p.id)}
                  onKeyDown={(e) => e.key === 'Enter' && props.onSelectProfile(p.id)}
                >
                  <ProfileAvatar profile={p} />
                  <span className="lbl">{p.exe ? p.name : '全局'}</span>
                  {p.exe && p.passthrough && <Ban size={13} className="muted" aria-label={t('passthroughOn')} />}
                  {conflicted.has(p.id) && <span className="cdot" title="有触发冲突" />}
                  <span className="badge">{p.gestures.length}</span>
                  {p.exe && (
                    <button
                      type="button"
                      className={menu?.id === p.id ? 'icon-btn more open' : 'icon-btn more'}
                      style={{ width: 22, height: 22 }}
                      title={t('more')}
                      onClick={(e) => {
                        e.stopPropagation()
                        const r = e.currentTarget.getBoundingClientRect()
                        setMenu(menu?.id === p.id ? null : { id: p.id, x: r.right + 8, y: Math.min(r.top, window.innerHeight - 130) })
                      }}
                    >
                      <MoreHorizontal size={14} strokeWidth={2} />
                    </button>
                  )}
                </div>
              </div>
            ))}
            <button type="button" className="nv kid add" title={tip(t('addProfile'))} onClick={props.onAddProfile}>
              <Plus size={16} strokeWidth={1.8} />
              <span className="lbl">添加程序配置</span>
            </button>
          </div>
        )}

        <button
          type="button"
          className={page === 'ai' ? 'nv on' : 'nv'}
          title={tip(t('navAi'))}
          aria-current={page === 'ai' ? 'page' : undefined}
          onClick={() => props.onPage('ai')}
        >
          <Sparkles size={17} strokeWidth={1.8} />
          <span className="lbl">{t('navAi')}</span>
          <span className="badge">{props.aiCount}</span>
        </button>

        <div className="nav-sep" />

        <button type="button" className="nv" title={tip(t('docs'))} onClick={props.onDocs}>
          <BookOpen size={17} strokeWidth={1.8} />
          <span className="lbl">{t('docs')} ↗</span>
        </button>
        <button type="button" className="nv" title={tip(t('settings'))} onClick={props.onSettings}>
          <Settings2 size={17} strokeWidth={1.8} />
          <span className="lbl">{t('settings')}</span>
          {props.unread > 0 && <span className="udot" title={`${props.unread} ${t('fbUnread')}`} />}
        </button>
      </div>

      <div className="nav-foot">
        <button
          type="button"
          role="switch"
          aria-checked={props.enabled}
          className="nv"
          title={props.enabled ? t('masterPauseHint') : t('masterResumeHint')}
          onClick={props.onToggleEnabled}
        >
          <span className={props.enabled ? 'pw' : 'pw off'}>
            <Power size={17} strokeWidth={1.8} />
          </span>
          <span className="lbl">手势识别</span>
          <span className={props.enabled ? 'tg on' : 'tg'} />
        </button>
        <button type="button" role="switch" aria-checked={props.dark} className="nv" title={tip('深色模式')}
          onClick={props.onToggleDark}>
          <Moon size={17} strokeWidth={1.8} />
          <span className="lbl">深色模式</span>
          <span className={props.dark ? 'tg on' : 'tg'} />
        </button>
        {props.version && (
          <button
            type="button"
            className="nv"
            title={props.update ? `${t('updateHint')} v${props.update.version}` : t('versionHint')}
            aria-haspopup="dialog"
            onClick={props.onVersion}
          >
            <Info size={17} strokeWidth={1.8} />
            <span className="lbl">关于 {t('appName')}</span>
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
