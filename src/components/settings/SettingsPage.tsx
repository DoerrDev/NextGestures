import { ScanLine } from 'lucide-react'
import { defaults } from '../../ink/numbering'
import { ScreenshotControls, ScreenshotPreview, type ScreenshotTab } from './ScreenshotSettings'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Update } from '../../updates'
import {
  BookOpen,
  Check,
  Eye,
  FileText,
  Info,
  Keyboard,
  KeyRound,
  Link2,
  MessageSquareText,
  Moon,
  PanelTop,
  MousePointer2,
  Move,
  Palette,
  Pin,
  PlugZap,
  Power,
  Ruler,
  RotateCcw,
  Save,
  Search,
  Settings2,
  CodeXml,
  Shirt,
  SlidersHorizontal,
  Sparkles,
  Spline,
  Sun,
  Target,
  Type,
  X,
} from 'lucide-react'
import appIcon from '../../../src-tauri/icons/128x128.png'
import { api, TRIGGERS, type AiCheck, type AiSettings, type Settings, type TriggerButton, type VirtualScreenSize } from '../../api'
import { TRIGGER_SHORT } from '../../gestureMeta'
import { isMac, keyLabel } from '../../keyLabels'
import { t, type Key } from '../../i18n'
import { resolveTrail, WAVE_BOUNDS } from '../../skins/appearance'
import { BRUSH_IDS, isBrush, WAVE_DEFAULTS } from '../../skins/brushes'
import { brushLabel } from '../../skins/prompt'
import type { SkinsState } from '../../skins/useSkins'
import { DEFAULT_SKIN } from '../../skins/skins'
import { HotkeyRecorder } from '../HotkeyRecorder'
import { AiCheckResult, badField } from './AiCheckResult'
import { AppearancePane, SkinStatus } from './AppearancePane'
import { ColorField, Group, PathField, Row, Slider, Switch } from './controls'
import { HintScreen, MousePreview, SkinGesturePad, ThresholdPreview, TrailPreview } from './previews'

export type SettingsTab = 'trigger' | 'trail' | 'hint' | 'look' | 'ai' | 'screenshot' | 'general' | 'about'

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
    keys: ['setQuiet', 'showTrail', 'trailMode', 'trailAuto', 'trailResident', 'trailEconomy', 'trailBrush', 'trailAccent', 'waveTitle', 'waveAmplitude', 'waveLength', 'waveSpeed', 'trailLifetime', 'trailColor', 'missColor', 'trailWidth', 'glowColor', 'glowBlur'] },
  { id: 'hint', label: 'tabHint', desc: 'setDescHint', icon: MessageSquareText, group: 'setGroupGesture',
    keys: ['setHintTopmost', 'setFontSize', 'hintColor', 'setHintX', 'setHintY'] },
  { id: 'look', label: 'setTabLook', desc: 'setDescLook', icon: Shirt, group: 'setGroupPersonal',
    keys: ['setModeTitle', 'darkMode', 'setSkinsPreset', 'setSkinsMine', 'setSkinDir', 'setAiTitle'] },
  { id: 'ai', label: 'setTabAi', desc: 'setDescAi', icon: Sparkles, group: 'setGroupAi', keys: ['aiBaseUrl', 'aiApiKey', 'aiModel'] },
  { id: 'screenshot', label: 'tileScreenshot', desc: 'shotDesc', icon: ScanLine, group: 'setGroupApp', keys: ['shotMethod', 'shotFrozen', 'shotLive', 'tbNumber', 'tbOcr', 'shotFormat'] },
  { id: 'general', label: 'setTabGeneral', desc: 'setDescGeneral', icon: Settings2, group: 'setGroupApp', keys: ['autostart', 'toggleHotkey', 'pauseMode', 'pauseHold', 'pauseToggle', 'configPath', 'luaTitle', ...(isMac ? ['menuBarOnly', 'menuBarOnlyDesc'] as const : [])] },
  { id: 'about', label: 'tabAbout', desc: 'setDescAbout', icon: Info, group: 'setGroupApp', keys: ['setAboutCheck', 'setAboutNotes', 'setAboutDocs'] },
]
const GROUPS: Key[] = ['setGroupGesture', 'setGroupPersonal', 'setGroupAi', 'setGroupApp']

type AiService = Pick<AiSettings, 'base_url' | 'api_key' | 'model'>
const serviceOf = ({ base_url, api_key, model }: AiSettings): AiService => ({ base_url, api_key, model })
const sameService = (a: AiService, b: AiService) => a.base_url === b.base_url && a.api_key === b.api_key && a.model === b.model

/** 与 crates/core/src/config.rs 的 Settings::default 保持一致 */
const DEFAULTS: Partial<Record<SettingsTab, Partial<Settings>>> = {
  screenshot: { screenshot: defaults },
  trigger: { trigger_buttons: ['Right', 'Middle'], move_threshold: 20, match_threshold: 0.8 },
  trail: { show_trail: true, quiet_mode: false, trail_mode: 'auto', trail_color: '#4d4dff', trail_width: 3, glow_color: '#00caf2', glow_blur: 8, miss_color: '#a1a1a1' },
  hint: { gesture_hint_font_size: 18, gesture_hint_color: '#ffffff', gesture_hint_offset_x: 0, gesture_hint_offset_y: 0, gesture_hint_topmost: true },
  general: { toggle_hotkey: [], pause_mode: 'toggle', ...(isMac ? { menu_bar_only: false } : {}) },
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
  /** 打开时直接显示的页签（从 AI 页或帮助页跳过来时）；不传则用上次停留的页签 */
  initialTab?: SettingsTab
  onSave: (settings: Settings) => Promise<boolean>
  /** AI 模型点保存才提交，失败时抛回由页面内联显示 */
  onSaveAi: (patch: Partial<AiSettings>) => Promise<void>
  /** AI 模型有未保存的修改时为 true，离开设置页前由外层确认 */
  onDirtyChange: (dirty: boolean) => void
  skins: SkinsState
  version: string
  update: Update | null
  updateStatus: 'checking' | 'checked' | 'failed'
  onVersion: () => void
  onDocs: () => void
  onToast: (msg: string) => void
}

/** 设置页：占满内容区，左侧分组页签，右侧当前页；修改即自动保存 */
export function SettingsPage(props: Props) {
  const { initial, onSave, skins, onToast, onDirtyChange } = props
  const [s, setS] = useState<Settings>(initial)
  const [saveState, setSaveState] = useState<'idle' | 'pending' | 'blocked'>('idle')
  const [tab, setTabState] = useState<SettingsTab>(() => props.initialTab ?? storedTab())
  // AI 模型的草稿放在这里，切换页签不会丢
  const [service, setService] = useState<AiService>(() => serviceOf(initial.ai))
  const [serviceError, setServiceError] = useState('')
  const [serviceBusy, setServiceBusy] = useState(false)
  const [check, setCheck] = useState<AiCheck | null>(null)
  const [checking, setChecking] = useState(false)
  // 测试期间又改了输入框，旧的结果作废
  const checkRun = useRef(0)
  const savedService = serviceOf(initial.ai)
  const serviceDirty = !sameService(service, savedService)
  const [shotTab, setShotTab] = useState<ScreenshotTab>('shotMethod')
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
    if (!ok) {
      setSaveState('blocked')
      return
    }
    dirty.current = false
    const { language: _language, api_base: _apiBase, ai: _ai, lua_scripts: _scripts, ...own } = v
    void onSaveRef.current({ ...initialRef.current, ...own }).then(ok => {
      if (latest.current === v) setSaveState(ok ? 'idle' : 'blocked')
    })
  }

  // 参数变化后自动保存（防抖）
  useEffect(() => {
    if (latest.current === s) return
    latest.current = s
    dirty.current = true
    setSaveState('pending')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, 400)
  }, [s])

  // 离开设置页时补存
  useEffect(() => () => flush(), [])

  useEffect(() => {
    void api.isAutostartEnabled().then(setAutostart)
    void api.virtualScreenSize().then(setScreen)
  }, [])

  // AI 模型的未保存修改交给外层做离开确认；别处改了配置且这里没改动时跟着同步
  useEffect(() => {
    onDirtyChange(serviceDirty)
  }, [onDirtyChange, serviceDirty])
  useEffect(() => () => onDirtyChange(false), [onDirtyChange])
  const serviceDirtyRef = useRef(serviceDirty)
  serviceDirtyRef.current = serviceDirty
  useEffect(() => {
    if (!serviceDirtyRef.current) setService(serviceOf(initial.ai))
  }, [initial.ai.base_url, initial.ai.api_key, initial.ai.model])

  const saveService = async () => {
    setServiceError('')
    setServiceBusy(true)
    try {
      await props.onSaveAi(service)
    } catch (e) {
      setServiceError(String(e))
    } finally {
      setServiceBusy(false)
    }
  }

  const testService = async () => {
    const run = ++checkRun.current
    setCheck(null)
    setChecking(true)
    try {
      const result = await api.testAi(service)
      if (run === checkRun.current) setCheck(result)
    } catch (e) {
      if (run === checkRun.current) setCheck({ kind: 'rejected', status: null, detail: String(e), latency_ms: 0, model_listed: null, reply: '' })
    } finally {
      if (run === checkRun.current) setChecking(false)
    }
  }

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
      if (tab === 'trail') skins.resetTrails()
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
    case 'trail': {
      const trail = resolveTrail({
        color: s.trail_color, missColor: s.miss_color, width: s.trail_width,
        glowColor: s.glow_color, glowBlur: s.glow_blur,
      }, skins.active.appearance)
      body = (
        <>
          <Group title={t('setSecDisplay')}>
            <Row icon={Moon} label={t('setQuiet')} desc={t('setQuietDesc')}>
              <Switch on={s.quiet_mode} onChange={(v) => set('quiet_mode', v)} label={t('setQuiet')} />
            </Row>
            <Row icon={Eye} label={t('showTrail')} desc={s.quiet_mode ? t('setShowTrailDesc') : undefined}>
              <Switch on={s.show_trail && !s.quiet_mode} disabled={s.quiet_mode} onChange={(v) => set('show_trail', v)} label={t('showTrail')} />
            </Row>
            <Row icon={PlugZap} label={t('trailMode')} htmlFor="s-trail-mode"
              desc={s.quiet_mode ? t('setShowTrailDesc') : s.trail_mode === 'resident' ? t('trailResidentDesc')
                : s.trail_mode === 'economy' ? t('trailEconomyDesc') : t('trailAutoDesc')}>
              <select id="s-trail-mode" className="sp-brush" value={s.trail_mode} disabled={s.quiet_mode}
                onChange={e => set('trail_mode', e.target.value as Settings['trail_mode'])}>
                <option value="auto">{t('trailAuto')}</option>
                <option value="resident">{t('trailResident')}</option>
                <option value="economy">{t('trailEconomy')}</option>
              </select>
            </Row>
          </Group>
          <Group title={t('setSecStyle')}>
            <Row icon={Spline} label={t('trailBrush')} htmlFor="s-brush">
              <select id="s-brush" className="sp-brush" value={skins.brush ?? ''}
                onChange={e => skins.selectBrush(isBrush(e.target.value) ? e.target.value : null)}>
                <option value="">{t('followSkin')} · {brushLabel(skins.skinBrush)}</option>
                {BRUSH_IDS.map(id => <option key={id} value={id}>{brushLabel(id)}</option>)}
              </select>
            </Row>
            <Row icon={RotateCcw} label={t('trailLifetime')} htmlFor="trailLifetime">
              <Slider id="trailLifetime" min={0} max={WAVE_BOUNDS.trailLifetime[1]} unit="ms"
                value={trail.lifetime} onChange={trailLifetime => skins.tuneTrail({ trailLifetime })} />
            </Row>
            {trail.brush === 'resonance' && (['waveAmplitude', 'waveLength', 'waveSpeed'] as const).map(key => {
              const [min, max] = WAVE_BOUNDS[key]
              return (
                <Row key={key} icon={Spline} label={t(key)} htmlFor={key}>
                  <Slider id={key} min={min} max={max} value={trail[key] ?? WAVE_DEFAULTS[key]}
                    step={key === 'waveSpeed' ? 0.01 : 1} unit={key === 'waveSpeed' ? 'Hz' : 'px'}
                    onChange={v => skins.tuneTrail({ [key]: Math.min(max, Math.max(min, v)) })} />
                </Row>
              )
            })}
            <Row icon={Ruler} label={t('trailWidth')} htmlFor="s-width">
              <Slider id="s-width" min={1} max={16} step={0.5} value={trail.width} unit="px"
                onChange={trailWidth => skins.tuneTrail({ trailWidth })} />
            </Row>
            <Row icon={Palette} label={t('trailColor')} htmlFor="s-color" full>
              <ColorField id="s-color" value={trail.color} onChange={trailColor => skins.tuneTrail({ trailColor })} />
            </Row>
            {trail.brush !== 'solid' && (
              <Row icon={Palette} label={t('trailAccent')} htmlFor="s-accent" full>
                <ColorField id="s-accent" value={trail.accent} onChange={trailAccent => skins.tuneTrail({ trailAccent })} />
              </Row>
            )}
            <Row icon={X} label={t('missColor')} desc={t('setMissDesc')} htmlFor="s-miss" full>
              <ColorField id="s-miss" value={trail.missColor} onChange={missColor => skins.tuneTrail({ missColor })} />
            </Row>
            <Row icon={Sun} label={t('glowColor')} htmlFor="s-glow" full>
              <ColorField id="s-glow" value={trail.glowColor} onChange={glowColor => skins.tuneTrail({ glowColor })} />
            </Row>
            <Row icon={Sun} label={t('glowBlur')} htmlFor="s-glow-blur">
              <Slider id="s-glow-blur" min={0} max={40} value={trail.glowBlur} onChange={glowBlur => skins.tuneTrail({ glowBlur })} />
            </Row>
            <Row full>
              <button type="button" className="btn-outline btn-xs" onClick={() => skins.tuneTrail(null)}>
                <RotateCcw size={13} /> {t('trailReset')}
              </button>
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
    }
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
    case 'look': {
      const shown = skins.active
      body = <AppearancePane skins={skins} onToast={onToast} />
      preview = (
        <>
          <SkinGesturePad s={s} appearance={shown.appearance} skinKey={shown.id} source={skins.scriptSource} />
          <SkinStatus skin={shown} />
        </>
      )
      break
    }
    case 'screenshot': {
      const value = s.screenshot ?? defaults
      body = <ScreenshotControls value={value} onChange={v => set('screenshot', v)} tab={shotTab}
        onTab={setShotTab} model={initial.ai.model} onAi={() => { setQuery(''); setTab('ai') }} />
      preview = <ScreenshotPreview value={value} tab={shotTab} />
      break
    }
    case 'general': {
      const hold = s.pause_mode === 'hold'
      const pauseKeys = s.toggle_hotkey.map(k => k.charAt(0).toUpperCase() + k.slice(1))
      const shortcut = pauseKeys.map(keyLabel).join(' + ')
      const warnWin = !isMac && !hold && /^(win|lwin|rwin|meta|super)$/i.test(shortcut)
      body = (
        <>
          <Group title={t('setSecStartup')}>
            <Row icon={Power} label={t('autostart')}>
              <Switch on={autostart} onChange={toggleAutostart} label={t('autostart')} />
            </Row>
            {isMac && <Row icon={PanelTop} label={t('menuBarOnly')} desc={t('menuBarOnlyDesc')}>
              <Switch on={s.menu_bar_only} onChange={v => set('menu_bar_only', v)} label={t('menuBarOnly')} />
            </Row>}
          </Group>
          <Group title={t('miscGrpAdvanced')}>
            <Row icon={CodeXml} label={t('luaTitle')} desc={t('luaHint')}>
              <Switch on={!!s.lua_enabled} onChange={v => set('lua_enabled', v)} label={t('luaTitle')} />
            </Row>
          </Group>
          <Group title={t('setSecHotkey')}>
            <Row icon={Keyboard} label={t('toggleHotkey')} desc={t(isMac ? 'setHotkeyDescMac' : 'setHotkeyDesc')}>
              <HotkeyRecorder allowModifier keys={pauseKeys} onChange={(keys) => set('toggle_hotkey', keys)} />
            </Row>
            <Row icon={SlidersHorizontal} label={t('pauseMode')} desc={<>
              {t(hold ? 'pauseHoldDesc' : 'pauseToggleDesc', { key: shortcut || t('pauseKey') })}
              {warnWin && <span className="sp-win-warning">{t('pauseWinWarning')}</span>}
            </>}>
              <div className="seg" role="group" aria-label={t('pauseMode')}>
                {(['hold', 'toggle'] as const).map(mode => (
                  <button key={mode} type="button" className={s.pause_mode === mode ? 'on' : ''}
                    aria-pressed={s.pause_mode === mode} onClick={() => set('pause_mode', mode)}>
                    {t(mode === 'hold' ? 'pauseHold' : 'pauseToggle')}
                  </button>
                ))}
              </div>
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
    }
    case 'ai': {
      const edit = (k: keyof AiService, v: string) => {
        setServiceError('')
        setService((prev) => ({ ...prev, [k]: v }))
        checkRun.current++
        setChecking(false)
        setCheck(null)
      }
      const bad = badField(check)
      const field = (k: keyof AiService) => (bad === k ? { 'aria-invalid': true, className: 'sp-text bad' } : { className: 'sp-text' })
      body = (
        <>
          <Group title={t('setSecAiConn')}>
            <Row icon={Link2} label={t('aiBaseUrl')} desc={t('setAiBaseUrlDesc')} htmlFor="s-ai-base" full>
              <input data-tour="service" id="s-ai-base" {...field('base_url')} type="url" value={service.base_url} placeholder="https://api.openai.com/v1"
                spellCheck={false} onChange={(e) => edit('base_url', e.target.value)} />
            </Row>
            <Row icon={KeyRound} label={t('aiApiKey')} desc={t('setAiKeyDesc')} htmlFor="s-ai-key" full>
              <input id="s-ai-key" {...field('api_key')} type="password" value={service.api_key} autoComplete="off"
                onChange={(e) => edit('api_key', e.target.value)} />
            </Row>
            <Row icon={Sparkles} label={t('aiModel')} desc={t('setAiModelDesc')} htmlFor="s-ai-model" full>
              <input data-tour="model" id="s-ai-model" {...field('model')} type="text" value={service.model} spellCheck={false}
                onChange={(e) => edit('model', e.target.value)} />
            </Row>
          </Group>
          <p className="sp-note">{t('aiServiceNote')}</p>
          <AiCheckResult check={check} checking={checking} model={service.model} hasKey={!!service.api_key.trim()} unsaved={serviceDirty} />
          {serviceError && <p className="error" role="alert">{serviceError}</p>}
          <div className="sp-actions">
            {/* 测试的是输入框里的当前值，可以先测再保存 */}
            <button type="button" className="btn-outline btn-sm sp-test" disabled={checking || !service.base_url.trim()}
              title={t('aiCkTestHint')} onClick={() => void testService()}>
              <PlugZap size={14} strokeWidth={2} />
              {t('aiCkTest')}
            </button>
            {serviceDirty && <span className="sp-unsaved">{t('setAiUnsaved')}</span>}
            <button type="button" className="btn-outline btn-sm" disabled={!serviceDirty || serviceBusy}
              onClick={() => {
                setService(savedService)
                setServiceError('')
              }}>
              {t('cancel')}
            </button>
            <button type="button" className="btn-primary btn-sm" disabled={!serviceDirty || serviceBusy} onClick={() => void saveService()}>
              <Save size={14} strokeWidth={2} />
              {t('save')}
            </button>
          </div>
        </>
      )
      break
    }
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
            <img className="sp-about-logo" src={appIcon} alt="" width={48} height={48} />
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
    <div className="sp" data-saving={saveState === 'pending' || latest.current !== s}
      data-keep-window={saveState === 'blocked' || serviceDirty || serviceBusy || checking}>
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
                    {x.id === 'ai' && serviceDirty && <span className="udot" title={t('setAiUnsaved')} />}
                  </button>
                ))}
              </div>
            )
          })}
          {!shown.length && <p className="sp-empty">{t('setNoMatch')}</p>}
        </nav>
      </aside>

      <section className="sp-page" aria-labelledby="sp-title">
        <header className="sp-head">
          <div className="sp-head-text">
            <h2 id="sp-title">
              <def.icon size={19} strokeWidth={1.9} />
              {t(def.label)}
            </h2>
            <p>{t(def.desc)}</p>
          </div>
          {tab !== 'ai' && (
            <span className="sp-saved">
              <Check size={13} strokeWidth={2.4} />
              {t('setSaved')}
            </span>
          )}
          {canReset && (
            <button type="button" className="btn-outline btn-xs" onClick={reset}>
              <RotateCcw size={13} strokeWidth={2} />
              {t('setReset')}
            </button>
          )}
        </header>
        <div className="skin-art" data-skin-slot="settings" data-tab={tab} aria-hidden="true" />
        <div className="sp-body" key={tab}>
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
