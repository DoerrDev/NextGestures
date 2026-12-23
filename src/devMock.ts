/**
 * 仅用于 `vite dev` 在普通浏览器里预览界面：模拟 Tauri 后端命令和事件。
 * 打包进 Tauri 时不会加载（见 main.tsx）。
 */
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { emit } from '@tauri-apps/api/event'
import type { Action, Config, Gesture, Point, Profile, Region, TriggerButton, WheelDir } from './api'
import { evenTimes, normalizeStroke } from './gestureMeta'

let seq = 0
const id = () => `demo-${++seq}`

function stroke(poly: Point[]): { points: Point[]; times: number[] } {
  const points = normalizeStroke(poly) ?? []
  return { points, times: evenTimes(points.length) }
}

function g(name: string, action: Action, opts: Partial<Gesture> & { poly?: Point[] } = {}): Gesture {
  const { poly, ...rest } = opts
  return {
    id: id(),
    name,
    enabled: true,
    deletable: true,
    trigger: 'Right',
    region: null,
    wheel: [],
    left_click: false,
    dwell_ms: 0,
    fire_mode: 'OnRelease',
    points: [],
    times: [],
    hotkey: [],
    action,
    ...(poly ? stroke(poly) : {}),
    ...rest,
  }
}

const hk = (...keys: string[]): Action => ({ kind: 'hotkey', keys })
const edge = (region: Region, wheel: WheelDir): Partial<Gesture> => ({ trigger: null, region, wheel: [wheel] })
const btn = (trigger: TriggerButton): Partial<Gesture> => ({ trigger })

const global: Profile = {
  id: 'global',
  name: 'Global',
  exe: '',
  gestures: [
    g('关闭标签', hk('Ctrl', 'W'), { poly: [[0, 0], [0, 120], [110, 120]] }),
    g('搜索选中文字', { kind: 'open_url', url: 'https://www.google.com/search?q={selection}' }, { poly: [[0, 120], [30, 0], [60, 120]] }),
    g('复制', hk('Ctrl', 'C'), { poly: [[0, 120], [0, 0]] }),
    g('粘贴', hk('Ctrl', 'V'), { poly: [[0, 0], [0, 120]] }),
    g('最小化窗口', hk('Win', 'Down'), { poly: [[0, 0], [2, 118], [112, 122]] }),
    g('上一个桌面', hk('Ctrl', 'Win', 'Left'), { ...btn('Middle'), poly: [[120, 0], [0, 0]] }),
    g('下一个桌面', hk('Ctrl', 'Win', 'Right'), { ...btn('Middle'), poly: [[0, 0], [120, 0]] }),
    g('打开 NextGestures', { kind: 'launch_app', app_id: 'ng', name: 'NextGestures' }, { poly: [[0, 120], [10, 0], [90, 120], [100, 0]] }),
    g('打开 Poe', { kind: 'open_url', url: 'https://poe.com/' }, { poly: [[0, 120], [0, 0], [80, 10], [80, 60], [0, 60]] }),
    g('打开语雀', { kind: 'launch_app', app_id: 'yuque', name: '语雀' }, edge('TopLeft', 'Down')),
    g('打开 WhatsApp', { kind: 'launch_app', app_id: 'wa', name: 'WhatsApp' }, edge('TopRight', 'Down')),
    g('打开 Signal', { kind: 'launch_app', app_id: 'signal', name: 'Signal' }, edge('BottomRight', 'Down')),
    g('电子书', { kind: 'launch_app', app_id: 'calibre', name: 'Calibre' }, { ...edge('TopLeft', 'Up'), enabled: false }),
    g('翻译', { kind: 'ai_custom', id: 'ai-tr' }, { poly: [[0, 0], [100, 0], [0, 100], [100, 100]], hotkey: ['Ctrl', 'Space'] }),
    g('润色', { kind: 'ai_custom', id: 'ai-pol' }, { wheel: ['Down'], hotkey: ['Ctrl', 'Shift', 'F'] }),
    g('粤拼', { kind: 'ai_custom', id: 'ai-jy' }, { poly: [[0, 0], [0, 120]], left_click: true, hotkey: ['F2'] }),
    g('区域录屏', { kind: 'record_region' }, { ...edge('Right', 'Down'), hotkey: ['F4'] }),
    g('区域截图', { kind: 'screenshot' }, { ...edge('Right', 'Up'), hotkey: ['F1'] }),
    g('贴图', { kind: 'pin' }, { trigger: null, hotkey: ['F3'] }),
  ],
}

/**
 * 截图/录视频脚本可以在页面加载前设置 window.__NG_MOCK__，换成自己的示例数据（比如按界面语言给出手势名）。
 * build 拿到和这里相同的构造函数，返回完整配置；apps 替换程序列表。
 */
type MockHooks = {
  build?: (h: { g: typeof g; hk: typeof hk; edge: typeof edge; btn: typeof btn }) => Config
  apps?: unknown[]
  feedbackError?: string
}
const hooks = (window as { __NG_MOCK__?: MockHooks }).__NG_MOCK__

const config: Config = hooks?.build?.({ g, hk, edge, btn }) ?? {
  version: 1,
  settings: {
    trigger_buttons: ['Right', 'Middle', 'X1', 'X2'],
    move_threshold: 8,
    match_threshold: 0.8,
    show_trail: true,
    quiet_mode: false,
    trail_mode: 'auto',
    menu_bar_only: false,
    trail_color: '#2f6fec',
    trail_width: 4,
    glow_color: '#6fc2ff',
    glow_blur: 8,
    miss_color: '#a1a1a1',
    gesture_hint_font_size: 16,
    gesture_hint_color: '#383838',
    gesture_hint_offset_x: 0,
    gesture_hint_offset_y: 24,
    gesture_hint_topmost: true,
    toggle_hotkey: ['Ctrl', 'Alt', 'P'],
    pause_mode: 'toggle',
    language: 'auto',
    api_base: '',
    feedback_nickname: '',
    ai: {
      actions: [
        { id: 'ai-tr', name: 'AI 翻译', prompt: '翻译为中文：{{selection}}', mode: 'bubble', icon: 'Languages' },
        { id: 'ai-pol', name: 'AI 润色', prompt: '润色为正式语气：{{selection}}', mode: 'replace', icon: 'PenLine' },
        { id: 'ai-jy', name: '粤拼标注', prompt: '为文字标注粤拼：{{selection}}', mode: 'bubble' },
      ],
      base_url: 'https://api.openai.com/v1',
      api_key: '',
      model: 'gpt-4o-mini',
      presets_seeded: true,
    },
  },
  profiles: [
    global,
    {
      id: 'chrome',
      name: 'Chrome',
      exe: 'chrome.exe',
      gestures: [
        g('重新打开标签', hk('Ctrl', 'Shift', 'T'), { poly: [[0, 120], [0, 0], [110, 0]] }),
        g('刷新', hk('F5'), { poly: [[100, 0], [0, 50], [100, 100]] }),
      ],
    },
    {
      id: 'goland',
      name: 'GoLand',
      exe: 'goland64.exe',
      gestures: [
        g('格式化代码', hk('Ctrl', 'Alt', 'L'), { poly: [[0, 0], [0, 120], [90, 120], [90, 0]] }),
        g('运行', hk('Shift', 'F10'), { poly: [[0, 0], [120, 0], [120, 100]] }),
        g('查找用法', hk('Alt', 'F7'), { hotkey: ['Alt', 'F7'], trigger: null }),
      ],
    },
    {
      id: 'yuque',
      name: '语雀',
      exe: 'yuque.exe',
      passthrough: false,
      gestures: [g('新建文档', hk('Ctrl', 'N'), { poly: [[0, 120], [60, 0], [120, 120]] })],
    },
  ],
}

let enabled = true

function profile(pid: unknown): Profile {
  const p = config.profiles.find((x) => x.id === pid)
  if (!p) throw new Error(`未知配置组 ${String(pid)}`)
  return p
}

const changed = () => void emit('config:changed')

/** 模拟一次录制：默认右键画一条「↑→」；调试时可以给 window.__mockStroke 指定折线拐点 */
function fakeRecording() {
  const corners = (window as { __mockStroke?: Point[] }).__mockStroke ?? [[400, 500], [400, 340], [560, 340]]
  const raw: Point[] = [corners[0]]
  for (let k = 1; k < corners.length; k++) {
    const [a, b] = [corners[k - 1], corners[k]]
    for (let i = 1; i <= 20; i++) raw.push([a[0] + ((b[0] - a[0]) * i) / 20, a[1] + ((b[1] - a[1]) * i) / 20])
  }
  let i = 0
  void emit('gesture:live', { trigger: 'Right', region: null, wheel: [], left_click: false, points: [raw[0]] })
  const timer = window.setInterval(() => {
    i += 1
    if (i < raw.length) {
      void emit('gesture:live-point', raw[i])
      return
    }
    window.clearInterval(timer)
    const points = normalizeStroke(raw) ?? []
    void emit('gesture:recorded', {
      trigger: 'Right', region: null, wheel: [], left_click: false,
      points, times: evenTimes(points.length), raw,
    })
  }, 30)
}

export function installDevMock() {
  const feedback: import('./api').ChatItem[] = []
  const media = new Map<number, File>()
  let messageId = 0
  /** 内容含 fail 模拟服务端出错；含 reply 时稍后收到一条回复 */
  const post = (name: string, content: string, attachments: import('./feedbackMedia').Attachment[] = []) => {
    if (content.includes('fail')) throw 'server_error'
    const row = (type: 'user' | 'admin', content: string) => feedback.push({ type, id: ++messageId, content, user_name: type === 'user' ? name : '',
      attachments: type === 'user' ? attachments : [], created_at: new Date().toISOString().replace('Z', ''), status: '', via: '', is_read: type === 'user' })
    row('user', content)
    if (content.includes('reply')) setTimeout(() => {
      row('admin', '已收到，新版本会修复。')
      void emit('feedback:unread', 1)
      void emit('feedback:reply', [1, '已收到，新版本会修复。'])
    }, 1500)
    return messageId
  }
  mockWindows('main')
  mockIPC(
    (cmd, args) => {
      const a = (args ?? {}) as Record<string, unknown>
      switch (cmd) {
        case 'get_config':
          return structuredClone(config)
        case 'config_path':
          return 'C:\\Users\\demo\\AppData\\Roaming\\NextGestures\\config.json'
        case 'skins_dir':
          return 'C:\\Users\\demo\\AppData\\Roaming\\NextGestures\\skins'
        case 'list_skins':
          return [
            {
              id: 'ocean-breeze', kind: 'dir', error: null, detail: null,
              manifest: '{"name":"海风","author":"Claude","base":"light","effects":{"click":"ripple","background":{"type":"bubbles","color":"#0e9fb3","count":20},"transition":"fade"}}',
              css: ':root{--bg:#eef6f8;--surface:#fff;--surface-2:#f5fafb;--line:#d7e8ec;--line-strong:#bdd8de;--text:#13303a;--text-2:#4b6c77;--text-3:#8aa7b0;--accent:#0e9fb3;--accent-soft:#dff3f6;--accent-line:#a3dbe3;--mica:#e3eff2}',
            },
            {
              id: 'midnight.css', kind: 'file', error: null, detail: null, manifest: null,
              css: '/* @name 午夜 @base dark @background stars @click ripple */\n.g-row{background-image:url(https://evil.test/leak.png)}\n:root{--bg:#0d1020;--surface:#141833;--surface-2:#191e3d;--line:#262c55;--text:#e6e8ff;--accent:#f2c14e;--on-accent:#1a1405;--mica:#080a16}',
            },
            { id: 'retro-wave', kind: 'dir', error: null, detail: null, manifest: '{"name":"retro-wave"}', css: ':root {\n  --bg: #000;\n' },
          ]
        case 'skins_stamp':
          return 1
        case 'delete_skin':
          return undefined
        case 'open_skins_folder':
          return undefined
        case 'is_enabled':
          return enabled
        case 'set_enabled':
          enabled = !!a.enabled
          void emit('enabled:changed', enabled)
          return
        case 'hotkey_failures':
          return []
        case 'upsert_gesture': {
          const p = profile(a.profileId)
          const gest = a.gesture as Gesture
          const at = p.gestures.findIndex((x) => x.id === gest.id)
          if (at >= 0) p.gestures[at] = gest
          else p.gestures.push(gest)
          changed()
          return
        }
        case 'remove_gesture': {
          const p = profile(a.profileId)
          p.gestures = p.gestures.filter((x) => x.id !== a.gestureId)
          changed()
          return
        }
        case 'set_gesture_enabled': {
          const gest = profile(a.profileId).gestures.find((x) => x.id === a.gestureId)
          if (gest) gest.enabled = !!a.enabled
          changed()
          return
        }
        case 'upsert_profile': {
          const pr = a.profile as Profile
          const at = config.profiles.findIndex((x) => x.id === pr.id)
          if (at >= 0) config.profiles[at] = pr
          else config.profiles.push(pr)
          changed()
          return
        }
        case 'remove_profile':
          config.profiles = config.profiles.filter((x) => x.id !== a.profileId)
          changed()
          return
        case 'set_profile_passthrough':
          profile(a.profileId).passthrough = !!a.passthrough
          changed()
          return
        case 'save_settings':
          config.settings = a.settings as Config['settings']
          changed()
          return
        case 'start_verify':
          return 60
        case 'get_onboarding':
          return localStorage.getItem('mock-onboarding') ?? '{"pending":true,"done":[]}'
        case 'set_onboarding':
          localStorage.setItem('mock-onboarding', String(a.data))
          return null
        case 'self_exe':
          return 'C:\\Program Files\\NextGestures\\NextGestures.exe'
        case 'onboarding_reveal':
          return null
        case 'start_recording':
          fakeRecording()
          return
        case 'virtual_screen_size':
          return { width: 2560, height: 1440 }
        case 'begin_key_recording':
          setTimeout(() => void emit('hotkey:recorded', a.allowModifier ? ['win'] : ['Ctrl', 'Alt', 'K']), 600)
          return
        case 'permission_status':
          return { required: false, accessibility: true, screen_capture: true, input_monitoring: true }
        case 'list_installed_apps':
          if (hooks?.apps) return hooks.apps
          return [
            { id: 'ng', name: 'NextGestures', path: 'C:\\Program Files\\NextGestures\\NextGestures.exe', icon: null, profile_target: null },
            { id: 'yuque', name: '语雀', path: 'C:\\Users\\demo\\AppData\\Local\\Programs\\yuque\\语雀.exe', icon: null, profile_target: 'yuque.exe' },
          ]
        case 'diagnostic_snapshot':
          return { os: 'macOS 15.6', arch: 'aarch64', uptime: 7200, version: '2.0.4', events: Array.from({ length: 24 }, (_, i) =>
            [Date.now() - i * i * 5100, { kind: i % 2 ? 'begin' : 'matched' }]).reverse() }
        case 'feedback_attachment':
          return media.get(Number(a.id))?.arrayBuffer()
        case 'feedback_cancel':
          return
        case 'feedback_upload': {
          const data = args as ArrayBuffer
          const boundary = new TextDecoder().decode(data.slice(0, 100)).split('\r\n')[0].slice(2)
          const body = new Response(data, { headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary } })
          return body.formData().then(form => {
            const attachments = form.getAll('files').map(file => {
              const f = file as File
              const id = media.size + 1
              media.set(id, f)
              return { id, name: f.name, size: f.size, mime: f.type, state: 'pending' as 'pending' | 'ready' | 'blocked' }
            })
            // 文件名含 bad 模拟未通过检查
            setTimeout(() => attachments.forEach(f => { f.state = f.name.includes('bad') ? 'blocked' : 'ready' }), 4000)
            return post(String(form.get('name')), String(form.get('message')), attachments)
          })
        }
        case 'feedback_submit':
          post(String(a.name), String(a.message))
          return
        case 'feedback_chat':
          return hooks?.feedbackError ? Promise.reject(hooks.feedbackError) : structuredClone(feedback)
        case 'feedback_ack':
          for (const m of feedback) if (m.type === 'admin' && (a.ids as number[]).includes(m.id)) m.is_read = true
          void emit('feedback:unread', feedback.filter(m => m.type === 'admin' && !m.is_read).length)
          return
        case 'feedback_take_open':
          return false
        case 'feedback_grab':
          setTimeout(() => void emit('feedback:grabbed', ['2026-01-01 10-00-00.png', 'image/png']), 300)
          return
        case 'feedback_take_grab':
          return Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), c => c.charCodeAt(0)).buffer
        case 'ai_test_connection': {
          // 按输入模拟几种结论：地址含 offline → 网络，密钥含 bad → 密钥，模型含 bad → 模型
          const base = String(a.baseUrl), key = String(a.apiKey), model = String(a.model)
          const result = { status: null as number | null, detail: '', latency_ms: 0, model_listed: null as boolean | null, reply: '' }
          if (base.includes('offline')) return { ...result, kind: 'network', detail: 'error sending request: tcp connect error: 由于目标计算机积极拒绝，无法连接。 (os error 10061)' }
          if (!key || key.includes('bad')) return { ...result, kind: 'key', status: 401, detail: 'Incorrect API key provided · invalid_api_key' }
          if (model.includes('bad')) return { ...result, kind: 'model', status: 404, model_listed: false, detail: `The model \`${model}\` does not exist or you do not have access to it. · model_not_found` }
          return { ...result, kind: 'ok', status: 200, latency_ms: 642, model_listed: true, reply: 'OK' }
        }
        case 'plugin:app|version':
          return '1.9.0'
        case 'plugin:updater|check':
          return null
        default:
          // 其余命令（取消录制、测试动作等）在预览里什么都不做
          return null
      }
    },
    { shouldMockEvents: true },
  )
}
