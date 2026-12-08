import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Update } from '@tauri-apps/plugin-updater'
import {
  BookOpen,
  Check,
  Eye,
  FileText,
  Info,
  Keyboard,
  MessageCircle,
  MessageSquareText,
  Moon,
  MousePointer2,
  Move,
  Palette,
  Pin,
  Power,
  Ruler,
  RotateCcw,
  Search,
  Settings2,
  Shirt,
  Spline,
  Sun,
  Target,
  Type,
  X,
} from 'lucide-react'
import { api, TRIGGERS, type Settings, type TriggerButton, type VirtualScreenSize } from '../../api'
import { TRIGGER_SHORT } from '../../gestureMeta'
import { t, type Key } from '../../i18n'
import type { SkinsState } from '../../skins/useSkins'
import { DEFAULT_SKIN } from '../../skins/skins'
import { HelpPane } from '../HelpPane'
import { HotkeyRecorder } from '../HotkeyRecorder'
import { AppearancePane } from './AppearancePane'
import { ColorField, Group, PathField, Row, Slider, Switch } from './controls'
import { HintScreen, MousePreview, ThresholdPreview, TrailPreview } from './previews'

export type SettingsTab = 'trigger' | 'trail' | 'hint' | 'look' | 'general' | 'feedback' | 'about'

interface TabDef {
  id: SettingsTab
  label: Key
  desc: Key
  icon: typeof Info
  group: Key
  /** 搜索时匹配的设置项名称 */
  keys: Key[]
}

const TABS: TabDef[] = [
  { id: 'trigger', label: 'tabTrigger', desc: 'setDescTrigger', icon: MousePointer2, group: 'setGroupGesture', keys: ['triggerButtons', 'setMove', 'setMatch'] },
  { id: 'trail', label: 'tabTrail', desc: 'setDescTrail', icon: Spline, group: 'setGroupGesture',
    keys: ['setQuiet', 'showTrail', 'trailColor', 'missColor', 'trailWidth', 'glowColor', 'glowBlur'] },
  { id: 'hint', label: 'tabHint', desc: 'setDescHint', icon: MessageSquareText, group: 'setGroupGesture',
    keys: ['setHintTopmost', 'setFontSize', 'hintColor', 'setHintX', 'setHintY'] },
  { id: 'look', label: 'setTabLook', desc: 'setDescLook', icon: Shirt, group: 'setGroupPersonal',
    keys: ['setModeTitle', 'darkMode', 'setSkinsPreset', 'setSkinsMine', 'setSkinDir', 'setAiTitle'] },
  { id: 'general', label: 'setTabGeneral', desc: 'setDescGeneral', icon: Settings2, group: 'setGroupApp', keys: ['autostart', 'toggleHotkey', 'configPath'] },
  { id: 'feedback', label: 'tabFeedback', desc: 'setDescFeedback', icon: MessageCircle, group: 'setGroupApp', keys: [] },
  { id: 'about', label: 'tabAbout', desc: 'setDescAbout', icon: Info, group: 'setGroupApp', keys: ['setAboutCheck', 'setAboutNotes', 'setAboutDocs'] },
]
const GROUPS: Key[] = ['setGroupGesture', 'setGroupPersonal', 'setGroupApp']

/** 与 crates/core/src/config.rs 的 Settings::default 保持一致 */
const DEFAULTS: Partial<Record<SettingsTab, Partial<Settings>>> = {
  trigger: { trigger_buttons: ['Right', 'Middle'], move_threshold: 20, match_threshold: 0.8 },
  trail: { show_trail: true, quiet_mode: false, trail_color: '#4d4dff', trail_width: 3, glow_color: '#00caf2', glow_blur: 8, miss_color: '#a1a1a1' },
  hint: { gesture_hint_font_size: 18, gesture_hint_color: '#ffffff', gesture_hint_offset_x: 0, gesture_hint_offset_y: 0, gesture_hint_topmost: true },
  general: { toggle_hotkey: [] },
}

const TAB_KEY = 'settingsTab'

function storedTab(): SettingsTab {
  try {
    const v = localStorage.getItem(TAB_KEY)
    return TABS.some((x) => x.id === v) ? (v as SettingsTab) : 'trigger'
  } catch {
    return 'trigger'
  }
}

interface Props {
  initial: Settings
  configPath: string
  /** 来自开发者的未读回复数，用于页签红点 */
  unread: number
  onSave: (settings: Settings) => void
  skins: SkinsState
  version: string
  update: Update | null
  updateStatus: 'checking' | 'checked' | 'failed'
  onVersion: () => void
  onDocs: () => void
  onAiService: () => void
  onToast: (msg: string) => void
}

/** 设置页：占满内容区，左侧分组页签，右侧当前页；修改即自动保存 */
export function SettingsPage(props: Props) {
  const { initial, onSave, skins, onToast } = props
  const [s, setS] = useState<Settings>(initial)
  const [tab, setTabState] = useState<SettingsTab>(storedTab)
  const [query, setQuery] = useState('')
  const [autostart, setAutostart] = useState(false)
  const [screen, setScreen] = useState<VirtualScreenSize>({ width: 1920, height: 1080 })

  const latest = useRef(s)
  const dirty = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  const onSaveRef = useRef(onSave)
  onSaveRef.current = onSave
  // 设置页现在和左侧导航同时可见：语言、AI 等不归这里管的字段以最新配置为准
  const initialRef = useRef(initial)
  initialRef.current = initial

  const flush = () => {
    window.clearTimeout(timer.current)
    if (!dirty.current) return
    const v = latest.current
    // 输入过程中的无效中间值（如清空数字框）不保存
    const ok =
      v.move_threshold >= 1 && v.move_threshold <= 200 &&
      v.match_threshold >= 0.5 && v.match_threshold <= 1 &&
      v.trail_width >= 1 && v.trail_width <= 16 &&
      v.glow_blur >= 0 && v.glow_blur <= 40 &&
      v.gesture_hint_font_size >= 12 && v.gesture_hint_font_size <= 48
    if (!ok) return
    dirty.current = false
    const { language: _language, api_base: _apiBase, ai: _ai, ...own } = v
    onSaveRef.current({ ...initialRef.current, ...own })
  }

  // 参数变化后自动保存（防抖）
  useEffect(() => {
    if (latest.current === s) return
    latest.current = s
    dirty.current = true
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, 400)
  }, [s])

  // 离开设置页时补存
  useEffect(() => () => flush(), [])

  useEffect(() => {
    void api.isAutostartEnabled().then(setAutostart)
    void api.virtualScreenSize().then(setScreen)
  }, [])

  // 在「触发提示」页时，屏幕上实时显示提示的真实效果
  useEffect(() => {
    if (tab !== 'hint') return
    void api.showGestureHintPreview({
      font_size: s.gesture_hint_font_size,
      color: s.gesture_hint_color,
      offset_x: s.gesture_hint_offset_x,
      offset_y: s.gesture_hint_offset_y,
    })
  }, [tab, s.gesture_hint_font_size, s.gesture_hint_color, s.gesture_hint_offset_x, s.gesture_hint_offset_y])
  useEffect(() => {
    if (tab === 'hint') return () => void api.hideGestureHintPreview()
  }, [tab])

  const setTab = (id: SettingsTab) => {
    setTabState(id)
    try {
      localStorage.setItem(TAB_KEY, id)
    } catch {
      // 忽略
    }
  }

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((prev) => ({ ...prev, [k]: v }))

  const toggleTrigger = (b: TriggerButton) => {
    const has = s.trigger_buttons.includes(b)
    if (has && s.trigger_buttons.length === 1) return onToast(t('setTriggerKeepOne'))
    set('trigger_buttons', has ? s.trigger_buttons.filter((x) => x !== b) : TRIGGERS.filter((x) => x === b || s.trigger_buttons.includes(x)))
  }

  const toggleAutostart = (on: boolean) => {
    setAutostart(on)
    void api.setAutostartEnabled(on)
  }

  const reset = () => {
    if (tab === 'look') {
      skins.setMode('system')
      skins.setSkin(DEFAULT_SKIN)
      skins.setEnabled(true)
    } else {
      const d = DEFAULTS[tab]
      if (!d) return
      setS((prev) => ({ ...prev, ...d }))
    }
    onToast(t('setResetDone'))
  }

  const q = query.trim().toLowerCase()
  const shown = q ? TABS.filter((x) => [x.label, x.desc, ...x.keys].some((k) => t(k).toLowerCase().includes(q))) : TABS
  const def = TABS.find((x) => x.id === tab)!
  const halfW = Math.floor(screen.width / 2)
  const halfH = Math.floor(screen.height / 2)
  const copied = () => onToast(t('setCopied'))

  let body: ReactNode
  let preview: ReactNode = null
  switch (tab) {
    case 'trigger':
      body = (
        <>
          <Group title={t('setSecTriggerKeys')}>
            <Row icon={MousePointer2} label={t('triggerButtons')} desc={t('setTriggerDesc')} full>
              <div className="sp-chips">
                {TRIGGERS.map((b) => (
                  <button key={b} type="button" className={s.trigger_buttons.includes(b) ? 'on' : ''} aria-pressed={s.trigger_buttons.includes(b)}
                    onClick={() => toggleTrigger(b)}>
                    {s.trigger_buttons.includes(b) && <Check size={12} strokeWidth={2.6} />}
                    {TRIGGER_SHORT[b]}
                  </button>
                ))}
              </div>
            </Row>
          </Group>
          <Group title={t('setSecRecognition')}>
            <Row icon={Ruler} label={t('setMove')} desc={t('setMoveDesc')} htmlFor="s-move">
              <Slider id="s-move" min={1} max={80} value={s.move_threshold} unit="px" onChange={(v) => set('move_threshold', v)} />
            </Row>
            <Row icon={Target} label={t('setMatch')} desc={t('setMatchDesc')} htmlFor="s-match">
              <Slider id="s-match" min={0.5} max={1} step={0.01} value={s.match_threshold} onChange={(v) => set('match_threshold', v)} />
            </Row>
          </Group>
        </>
      )
      preview = (
        <>
          <MousePreview on={s.trigger_buttons} onToggle={toggleTrigger} />
          <p className="sp-pv-note">{t('setPvTriggerTip')}</p>
          <ThresholdPreview move={s.move_threshold} />
        </>
      )
      break
    case 'trail':
      body = (
        <>
          <Group title={t('setSecDisplay')}>
            <Row icon={Moon} label={t('setQuiet')} desc={t('setQuietDesc')}>
              <Switch on={s.quiet_mode} onChange={(v) => set('quiet_mode', v)} label={t('setQuiet')} />
            </Row>
            <Row icon={Eye} label={t('showTrail')} desc={s.quiet_mode ? t('setShowTrailDesc') : undefined}>
              <Switch on={s.show_trail && !s.quiet_mode} disabled={s.quiet_mode} onChange={(v) => set('show_trail', v)} label={t('showTrail')} />
            </Row>
          </Group>
          <Group title={t('setSecStyle')}>
            <Row icon={Palette} label={t('trailColor')} htmlFor="s-color" full>
              <ColorField id="s-color" value={s.trail_color} onChange={(v) => set('trail_color', v)} />
            </Row>
            <Row icon={X} label={t('missColor')} desc={t('setMissDesc')} htmlFor="s-miss" full>
              <ColorField id="s-miss" value={s.miss_color} onChange={(v) => set('miss_color', v)} />
            </Row>
            <Row icon={Ruler} label={t('trailWidth')} htmlFor="s-width">
              <Slider id="s-width" min={1} max={16} step={0.5} value={s.trail_width} unit="px" onChange={(v) => set('trail_width', v)} />
            </Row>
            <Row icon={Sun} label={t('glowColor')} htmlFor="s-glow" full>
              <ColorField id="s-glow" value={s.glow_color} onChange={(v) => set('glow_color', v)} />
            </Row>
            <Row icon={Sun} label={t('glowBlur')} htmlFor="s-glow-blur">
              <Slider id="s-glow-blur" min={0} max={40} value={s.glow_blur} onChange={(v) => set('glow_blur', v)} />
            </Row>
          </Group>
        </>
      )
      preview = (
        <>
          <TrailPreview appearance={skins.active.appearance} s={s} />
          <p className="sp-pv-note">{t('setPvTrailTip')}</p>
        </>
      )
      break
    case 'hint':
      body = (
        <>
          <Group title={t('setSecDisplay')}>
            <Row icon={Pin} label={t('setHintTopmost')} desc={t('setHintTopmostDesc')}>
              <Switch on={s.gesture_hint_topmost} onChange={(v) => set('gesture_hint_topmost', v)} label={t('setHintTopmost')} />
            </Row>
          </Group>
          <Group title={t('setSecText')}>
            <Row icon={Type} label={t('setFontSize')} htmlFor="s-hint-size">
              <Slider id="s-hint-size" min={12} max={48} value={s.gesture_hint_font_size} unit="px" onChange={(v) => set('gesture_hint_font_size', v)} />
            </Row>
            <Row icon={Palette} label={t('hintColor')} htmlFor="s-hint-color" full>
              <ColorField id="s-hint-color" value={s.gesture_hint_color} onChange={(v) => set('gesture_hint_color', v)} />
            </Row>
          </Group>
          <Group title={t('setSecPosition')}>
            <Row icon={Move} label={t('setHintX')} desc={t('setHintXDesc')} htmlFor="s-hint-x">
              <Slider id="s-hint-x" min={-halfW} max={halfW} value={s.gesture_hint_offset_x} unit="px" onChange={(v) => set('gesture_hint_offset_x', v)} />
            </Row>
            <Row icon={Move} label={t('setHintY')} desc={t('setHintYDesc')} htmlFor="s-hint-y">
              <Slider id="s-hint-y" min={-halfH} max={halfH} value={s.gesture_hint_offset_y} unit="px" onChange={(v) => set('gesture_hint_offset_y', v)} />
            </Row>
          </Group>
        </>
      )
      preview = (
        <>
          <HintScreen appearance={skins.active.appearance} s={s} screen={screen} onMove={(x, y) => setS((prev) => ({ ...prev, gesture_hint_offset_x: x, gesture_hint_offset_y: y }))} />
          <p className="sp-pv-note">
            {t('setPvHint')}
            <br />
            {t('setPvScreen', { w: screen.width, h: screen.height })}
          </p>
        </>
      )
      break
    case 'look':
      body = <AppearancePane skins={skins} onToast={onToast} />
      break
    case 'general':
      body = (
        <>
          <Group title={t('setSecStartup')}>
            <Row icon={Power} label={t('autostart')}>
              <Switch on={autostart} onChange={toggleAutostart} label={t('autostart')} />
            </Row>
          </Group>
          <Group title={t('setSecHotkey')}>
            <Row icon={Keyboard} label={t('toggleHotkey')} desc={t('setHotkeyDesc')}>
              <HotkeyRecorder keys={s.toggle_hotkey} onChange={(keys) => set('toggle_hotkey', keys)} />
            </Row>
          </Group>
          <Group title={t('setSecData')}>
            <Row icon={FileText} label={t('configPath')} desc={t('setConfigDesc')} full>
              <PathField path={props.configPath} onCopied={copied} onOpen={() => void api.openConfigFolder().catch((e) => onToast(String(e)))} />
            </Row>
          </Group>
        </>
      )
      break
    case 'feedback':
      body = (
        <HelpPane ai={initial.ai} unread={props.unread} nickname={s.feedback_nickname}
          onNickname={(v) => set('feedback_nickname', v)} onAiService={props.onAiService} />
      )
      break
    case 'about': {
      const status = props.update
        ? t('setAboutNew', { v: props.update.version })
        : props.updateStatus === 'checking'
          ? t('setAboutChecking')
          : props.updateStatus === 'failed'
            ? t('setAboutFailed')
            : t('setAboutLatest')
      body = (
        <>
          <div className="sp-card sp-about">
            <span className="sp-about-logo">N</span>
            <div className="sp-about-text">
              <b>{t('appName')}</b>
              <span className={props.update ? 'new' : ''}>
                {props.version && `v${props.version} · `}
                {status}
              </span>
            </div>
            <button type="button" className={props.update ? 'btn-primary btn-sm' : 'btn-outline btn-sm'} onClick={props.onVersion}>
              <RotateCcw size={14} strokeWidth={2} />
              {t('setAboutCheck')}
            </button>
          </div>
          <Group>
            <Row icon={FileText} label={t('setAboutNotes')} desc={t('setAboutNotesDesc')}>
              <button type="button" className="btn-outline btn-xs" onClick={props.onVersion}>
                {t('setAboutNotes')}
              </button>
            </Row>
            <Row icon={BookOpen} label={t('setAboutDocs')} desc={t('setAboutDocsDesc')}>
              <button type="button" className="btn-outline btn-xs" onClick={props.onDocs}>
                {t('docs')} ↗
              </button>
            </Row>
          </Group>
        </>
      )
      break
    }
  }

  const canReset = tab === 'look' || !!DEFAULTS[tab]

  return (
    <div className="sp">
      <aside className="sp-tabs">
        <h2>{t('settings')}</h2>
        <label className="sp-search">
          <Search size={14} strokeWidth={2} />
          <input
            type="search"
            value={query}
            placeholder={t('setSearch')}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && shown[0]) setTab(shown[0].id)
              if (e.key === 'Escape') setQuery('')
            }}
          />
        </label>
        <nav aria-label={t('settings')}>
          {GROUPS.map((g) => {
            const items = shown.filter((x) => x.group === g)
            if (!items.length) return null
            return (
              <div key={g} className="sp-tab-group">
                <div className="sp-tab-cap">{t(g)}</div>
                {items.map((x) => (
                  <button key={x.id} type="button" className={x.id === tab ? 'sp-tab on' : 'sp-tab'} aria-current={x.id === tab ? 'page' : undefined}
                    onClick={() => setTab(x.id)}>
                    <x.icon size={16} strokeWidth={1.9} />
                    <span>{t(x.label)}</span>
                    {x.id === 'feedback' && props.unread > 0 && <span className="udot" title={`${props.unread} ${t('fbUnread')}`} />}
                  </button>
                ))}
              </div>
            )
          })}
          {!shown.length && <p className="sp-empty">{t('setNoMatch')}</p>}
        </nav>
      </aside>

      <section className="sp-page" aria-labelledby="sp-title">
        {tab !== 'feedback' && <header className="sp-head">
          <div className="sp-head-text">
            <h2 id="sp-title">
              <def.icon size={19} strokeWidth={1.9} />
              {t(def.label)}
            </h2>
            <p>{t(def.desc)}</p>
          </div>
          <span className="sp-saved">
            <Check size={13} strokeWidth={2.4} />
            {t('setSaved')}
          </span>
          {canReset && (
            <button type="button" className="btn-outline btn-xs" onClick={reset}>
              <RotateCcw size={13} strokeWidth={2} />
              {t('setReset')}
            </button>
          )}
        </header>}
        <div className={tab === 'feedback' ? 'sp-body sp-help-body' : 'sp-body'} key={tab}>
          {preview ? (
            <div className="sp-split">
              <div className="sp-main">{body}</div>
              <aside className="sp-preview">{preview}</aside>
            </div>
          ) : (
            <div className="sp-main">{body}</div>
          )}
        </div>
      </section>
    </div>
  )
}
