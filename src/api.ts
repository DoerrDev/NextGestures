import { invoke, isTauri } from '@tauri-apps/api/core'
import type { RawSkin } from './skins/skins'

export type TriggerButton = 'Right' | 'Middle' | 'X1' | 'X2'
export type Region =
  | 'TopLeft'
  | 'Top'
  | 'TopRight'
  | 'Right'
  | 'BottomRight'
  | 'Bottom'
  | 'BottomLeft'
  | 'Left'
export type WheelDir = 'Up' | 'Down'
export type FireMode = 'OnRelease' | 'Immediate'
export type Point = [number, number]

export interface KeySequenceEvent {
  vk: number
  scan: number
  extended: boolean
  down: boolean
  delay_ms: number
  label: string
}

export type LuaScript = { id: string; name: string; code: string }
export type Action =
  | { kind: 'lua_script'; id: string; output: 'copy' | 'replace' | 'popup' }
  | { kind: 'none' }
  | { kind: 'unsupported' }
  | { kind: 'screenshot' }
  | { kind: 'pin' }
  | { kind: 'record_region' }
  | { kind: 'ai_custom'; id: string }
  | { kind: 'command'; program: string; args: string[]; shell: boolean }
  | { kind: 'launch_app'; app_id: string; name: string; window?: {
      behavior: 'activate' | 'minimize' | 'close'; wake_keys?: string[]
    } }
  | { kind: 'hotkey'; keys: string[] }
  | { kind: 'key_sequence'; steps?: string[][]; events?: KeySequenceEvent[] }
  | { kind: 'open_url'; url: string }
  | { kind: 'http_request'; method: string; url: string; headers?: { name: string; value: string }[]; body?: string; response?: 'notice' | 'popup' | 'copy' }

export interface Gesture {
  id: string
  name: string
  enabled: boolean
  deletable: boolean
  /** null = 不按键，仅靠边角触发 */
  trigger: TriggerButton | null
  region: Region | null
  wheel: WheelDir[]
  left_click: boolean
  /** 大于 0 表示边角停留手势：鼠标在 region 停留这么久（ms）后触发 */
  dwell_ms: number
  fire_mode: FireMode
  points: Point[]
  times: number[]
  /** 键盘快捷键，例如 ["Ctrl","Alt","A"]；空或缺省表示没有 */
  hotkey?: string[]
  action: Action
}

export interface Profile {
  id: string
  name: string
  exe: string
  /** true = 交给程序自带手势：NextGestures 在该程序里不拦截鼠标、不响应快捷键。Global 永远为 false */
  passthrough?: boolean
  gestures: Gesture[]
}

export interface Settings {
  screenshot?: import('./ink/numbering').ScreenshotSettings
  trigger_buttons: TriggerButton[]
  move_threshold: number
  match_threshold: number
  show_trail: boolean
  quiet_mode: boolean
  trail_mode: 'auto' | 'resident' | 'economy'
  menu_bar_only: boolean
  trail_color: string
  trail_width: number
  glow_color: string
  glow_blur: number
  miss_color: string
  gesture_hint_font_size: number
  gesture_hint_color: string
  gesture_hint_offset_x: number
  gesture_hint_offset_y: number
  gesture_hint_topmost: boolean
  toggle_hotkey: string[]
  pause_mode: 'toggle' | 'hold'
  language: string
  api_base: string
  feedback_nickname: string
  lua_enabled?: boolean
  lua_scripts?: LuaScript[]
  ai: AiSettings
}

export interface Config {
  version: number
  settings: Settings
  profiles: Profile[]
}

export interface AiAction {
  input?: 'selection' | 'manual' | 'auto'
  id: string
  name: string
  prompt: string
  mode: 'bubble' | 'replace'
  /** lucide 图标名（PascalCase），空表示默认 */
  icon?: string
  /** 把回复中单独一行 <notes> 之后的内容作为说明卡片显示（替换时不粘贴） */
  notes?: boolean
}

export interface AiSettings {
  actions: AiAction[]
  base_url: string
  api_key: string
  model: string
  /** 预设已写入过「我的动作」，删掉的预设不会自动补回 */
  presets_seeded: boolean
}

/** 测试连接的结论，对应 src-tauri/src/ai_check.rs 的 Kind */
export type AiCheckKind =
  | 'ok' | 'url' | 'network' | 'timeout' | 'key' | 'quota' | 'model' | 'rate_limit' | 'server' | 'response' | 'rejected'

export interface AiCheck {
  kind: AiCheckKind
  status: number | null
  /** 服务返回的错误原文或连接错误描述 */
  detail: string
  latency_ms: number
  /** 所填模型是否在接口的模型列表里；列不出来为 null */
  model_listed: boolean | null
  reply: string
}

export interface RecordedPayload {
  trigger: TriggerButton | null
  region: Region | null
  wheel: WheelDir[]
  left_click: boolean
  points: Point[]
  times: number[]
  raw: Point[]
}

export interface LivePayload {
  trigger: TriggerButton | null
  region: Region | null
  wheel: WheelDir[]
  left_click: boolean
  points: Point[]
}

export interface FiredPayload {
  profile_id: string
  gesture_id: string
  name: string
  score: number
  exe: string
}

export const api = {
  testLua: (code: string, input: string) => invoke<string>('test_lua', { code, input }),
  getConfig: () => invoke<Config>('get_config'),
  configPath: () => invoke<string>('config_path'),
  saveSettings: (settings: Settings) => invoke<void>('save_settings', { settings }),
  removeAiAction: (id: string) => invoke<void>('remove_ai_action', { id }),
  /** 用填写中的（可以未保存）地址、密钥和模型试连一次，失败时指出是哪一项的问题 */
  testAi: (s: Pick<AiSettings, 'base_url' | 'api_key' | 'model'>) =>
    invoke<AiCheck>('ai_test_connection', { baseUrl: s.base_url, apiKey: s.api_key, model: s.model }),
  upsertGesture: (profileId: string, gesture: Gesture) =>
    invoke<void>('upsert_gesture', { profileId, gesture }),
  removeGesture: (profileId: string, gestureId: string) =>
    invoke<void>('remove_gesture', { profileId, gestureId }),
  setGestureEnabled: (profileId: string, gestureId: string, enabled: boolean) =>
    invoke<void>('set_gesture_enabled', { profileId, gestureId, enabled }),
  upsertProfile: (profile: Profile) => invoke<void>('upsert_profile', { profile }),
  removeProfile: (profileId: string) => invoke<void>('remove_profile', { profileId }),
  setProfilePassthrough: (profileId: string, passthrough: boolean) =>
    invoke<void>('set_profile_passthrough', { profileId, passthrough }),
  /** 因被其他程序占用而注册失败的快捷键标签，如 "Ctrl + Alt + T" */
  hotkeyFailures: () => invoke<string[]>('hotkey_failures'),
  startRecording: () => invoke<void>('start_recording'),
  cancelRecording: () => invoke<void>('cancel_recording'),
  /** 保存后进入验证期，返回时长（秒） */
  startVerify: () => invoke<number>('start_verify'),
  stopVerify: () => invoke<void>('stop_verify'),
  /** 新手教程进度（JSON 文本）；老用户没有记录时为 null */
  getOnboarding: () => invoke<string | null>('get_onboarding'),
  setOnboarding: (data: string) => invoke<void>('set_onboarding', { data }),
  /** 把最小化的主窗口带回前台 */
  onboardingReveal: () => invoke<void>('onboarding_reveal'),
  selfExe: () => invoke<string>('self_exe'),
  beginPick: () => invoke<void>('begin_pick'),
  cancelPick: () => invoke<void>('cancel_pick'),
  /** 结果通过 `hotkey:mods` / `hotkey:recorded` 事件回报 */
  beginKeyRecording: (allowModifier = false) => invoke<void>('begin_key_recording', { allowModifier }),
  cancelKeyRecording: () => invoke<void>('cancel_key_recording'),
  beginKeySequence: (id: string) => invoke<void>('begin_key_sequence', { id }),
  stopKeySequence: (id: string) => invoke<KeySequenceEvent[]>('stop_key_sequence', { id }),
  cancelKeySequence: (id: string) => invoke<void>('cancel_key_sequence', { id }),
  setEnabled: (enabled: boolean) => invoke<void>('set_enabled', { enabled }),
  isEnabled: () => invoke<boolean>('is_enabled'),
  foregroundExe: () => invoke<string>('foreground_exe'),
  permissionStatus: () => invoke<PermissionStatus>('permission_status'),
  openPrivacySettings: (kind: 'accessibility' | 'screen' | 'input') =>
    invoke<void>('open_privacy_settings', { kind }),
  virtualScreenSize: () => invoke<VirtualScreenSize>('virtual_screen_size'),
  testAction: (action: Action) => invoke<void>('test_action', { action }),
  listInstalledApps: () => invoke<InstalledApp[]>('list_installed_apps'),
  showGestureHintPreview: (hint: GestureHintPreview) =>
    invoke<void>('show_gesture_hint_preview', { hint }),
  hideGestureHintPreview: () => invoke<void>('hide_gesture_hint_preview'),
  hideSettings: () => invoke<void>('hide_settings'),
  releaseSettings: (token: number) => invoke<void>('release_settings', { token }),
  isAutostartEnabled: () => invoke<boolean>('is_autostart_enabled'),
  setAutostartEnabled: (enabled: boolean) => invoke<void>('set_autostart_enabled', { enabled }),
  diagnosticSnapshot: () => invoke<import('./feedbackLog').Snapshot>('diagnostic_snapshot'),
  feedbackChat: () => invoke<ChatItem[]>('feedback_chat'),
  /** after：提交前最后一条自己的反馈；retry：上次结果不明，先查历史再决定是否重发 */
  feedbackSubmit: (name: string, message: string, after: number, retry: boolean) =>
    invoke<void>('feedback_submit', { name, message, after, retry }),
  /** 只传用户真正看过的回复 */
  feedbackAck: (ids: number[]) => invoke<void>('feedback_ack', { ids }),
  /** 是否因为点了回复通知才打开设置窗口（只返回一次 true） */
  feedbackTakeOpen: () => invoke<boolean>('feedback_take_open'),
  feedbackGrab: (video: boolean) => invoke<void>('feedback_grab', { video }),
  feedbackTakeGrab: () => invoke<ArrayBuffer>('feedback_take_grab'),
  /** 弹出保存窗口并写入导出文件；用户取消时返回 null */
  exportConfig: (profileIds: string[], includeAi: boolean, includeSettings: boolean) =>
    invoke<string | null>('export_config', { profileIds, includeAi, includeSettings }),
  pickImportFile: () => invoke<string | null>('pick_import_file'),
  previewImport: (path: string, mode: ImportMode) =>
    invoke<ImportPreview>('preview_import', { path, mode }),
  /** 导入前会自动备份当前配置到配置目录下的 backups 文件夹 */
  importConfig: (path: string, mode: ImportMode) => invoke<ImportReport>('import_config', { path, mode }),
  openConfigFolder: () => invoke<void>('open_config_folder'),
  /** 皮肤目录，不存在时会先创建 */
  skinsDir: () => invoke<string>('skins_dir'),
  listSkins: () => invoke<RawSkin[]>('list_skins'),
  /** 皮肤目录的变化指纹，用于自动重新加载 */
  skinsStamp: () => invoke<number>('skins_stamp'),
  deleteSkin: (id: string) => invoke<void>('delete_skin', { id }),
  openSkinsFolder: () => invoke<void>('open_skins_folder'),
}

export type ImportMode = 'overwrite' | 'keep' | 'replace'

export interface ImportReport {
  added_profiles: number
  added_gestures: number
  replaced_gestures: number
  skipped_gestures: number
  added_ai: number
  replaced_ai: number
  settings: boolean
  /** 与本地同名的手势，形如「chrome / 复制」 */
  conflicts: string[]
  /** 因快捷键重复而被清除快捷键的手势 */
  cleared_hotkeys: string[]
  /** 当前版本不支持、已跳过的手势数 */
  unsupported: number
}

export interface ImportPreview {
  file_name: string
  meta: { app_version: string; exported_at: string; settings: boolean } | null
  profiles: number
  gestures: number
  ai_actions: number
  has_settings: boolean
  report: ImportReport
}

export interface PermissionStatus {
  required: boolean
  accessibility: boolean
  screen_capture: boolean
  input_monitoring: boolean
}

export interface InstalledApp {
  id: string
  name: string
  path: string
  icon: string | null
  profile_target: string | null
}

export interface ChatItem {
  attachments?: import('./feedbackMedia').Attachment[]
  type: 'user' | 'admin'
  id: number
  content: string
  /** UTC，ISO 8601，无时区后缀 */
  created_at: string
  user_name: string
  status: string
  is_read: boolean
  via: string
}

export interface GestureHintPreview {
  font_size: number
  color: string
  offset_x: number
  offset_y: number
}

export interface VirtualScreenSize {
  width: number
  height: number
}

export const TRIGGERS: TriggerButton[] = ['Right', 'Middle', 'X1', 'X2']
export const REGIONS: Region[] = [
  'TopLeft',
  'Top',
  'TopRight',
  'Right',
  'BottomRight',
  'Bottom',
  'BottomLeft',
  'Left',
]

export function newId(): string {
  return crypto.randomUUID()
}

export function emptyGesture(trigger: TriggerButton = 'Right'): Gesture {
  return {
    id: newId(),
    name: '',
    enabled: true,
    deletable: true,
    trigger,
    region: null,
    wheel: [],
    left_click: false,
    dwell_ms: 0,
    fire_mode: 'OnRelease',
    points: [],
    times: [],
    hotkey: [],
    action: { kind: 'none' },
  }
}

/** 以已有手势为模板复制出一个新手势草稿：新 id、可删除、清空快捷键，其余数据（轨迹、触发、动作）原样保留 */
export function cloneGesture(src: Gesture, suffix: string): Gesture {
  return {
    ...structuredClone(src),
    // 同一配置组内快捷键不能重复，副本不带快捷键
    hotkey: [],
    id: newId(),
    name: src.name ? `${src.name} ${suffix}` : '',
    enabled: true,
    deletable: true,
  }
}

export const DOCS_URL = 'https://ng.sayhey.top/NG-Doc/'
export const DOCS_GESTURE_URL = `${DOCS_URL}guide/triggers/gesture.html`

/** 在系统浏览器打开外链；非 Tauri 环境（vite 预览）退回 window.open */
export async function openExternal(url: string): Promise<void> {
  if (!isTauri()) {
    window.open(url, '_blank', 'noopener,noreferrer')
    return
  }
  await api.testAction({ kind: 'open_url', url })
}

/** 快捷键显示文本，例如 "Ctrl + Alt + A"；与后端 hotkey_failures 返回的格式一致 */
export function hotkeyLabel(keys: string[] | undefined): string {
  return (keys ?? []).join(' + ')
}

export function hasHotkey(g: Gesture): boolean {
  return (g.hotkey?.length ?? 0) > 0
}

/** 是否配置了鼠标触发（轨迹、滚轮或屏幕边角） */
export function hasMouseTrigger(g: Gesture): boolean {
  return g.points.length > 0 || g.wheel.length > 0 || g.region != null
}

/** 只有快捷键、没有鼠标触发 */
export function isHotkeyOnly(g: Gesture): boolean {
  return hasHotkey(g) && !hasMouseTrigger(g)
}
