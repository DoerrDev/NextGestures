import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { APPEARANCE_KEY, ENABLED_KEY } from './appearance'
import { bundledPresetId, presetSkins } from './presets'
import { applySkin, DEFAULT_SKIN, parseUserSkin, resolveTone, type Skin, type ThemeMode, type Tone } from './skins'

const MODE_KEY = 'theme'
const SKIN_KEY = 'skin'

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // 个别 WebView 禁用存储，本次会话内仍然生效
  }
}

export interface SkinsState {
  mode: ThemeMode
  setMode: (mode: ThemeMode) => void
  skinId: string
  setSkin: (id: string) => void
  presets: Skin[]
  userSkins: Skin[]
  /** 正在使用的皮肤（选中的皮肤出错或已删除时回退到默认） */
  active: Skin
  tone: Tone
  dir: string
  loaded: boolean
  reload: () => Promise<Skin[]>
  /** 总开关，关闭时保留选中的皮肤 */
  enabled: boolean
  setEnabled: (on: boolean) => void
  /** 悬停预览中的皮肤：临时套到窗口上，不保存、不影响桌面浮层；没有预览时为 null */
  preview: Skin | null
  setPreview: (id: string | null) => void
}

/** 明暗模式 + 皮肤选择。选择存在 localStorage，皮肤文件每次从皮肤目录读取 */
export function useSkins(): SkinsState {
  const [mode, setModeState] = useState<ThemeMode>(() => {
    const v = read(MODE_KEY)
    return v === 'light' || v === 'dark' ? v : 'system'
  })
  const [skinId, setSkinId] = useState(() => read(SKIN_KEY) || DEFAULT_SKIN)
  const [enabled, setEnabledState] = useState(() => (read(ENABLED_KEY) ?? read('skinEffects')) !== '0')
  const [customSkins, setCustomSkins] = useState<Skin[] | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [dir, setDir] = useState('')
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)

  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const on = () => setSystemDark(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])

  const reload = useCallback(async () => {
    const list = (await api.listSkins()).map(parseUserSkin)
    const custom = list.filter((skin) => !bundledPresetId(skin.id, skin))
    setCustomSkins(custom)
    setLoaded(true)
    return custom
  }, [])

  useEffect(() => {
    api.skinsDir().then(setDir).catch((e) => console.error('读取皮肤目录失败', e))
    reload().catch((e) => {
      console.error('读取皮肤失败', e)
      setLoaded(true)
    })
  }, [reload])

  const presets = presetSkins()
  const userSkins = customSkins ?? []
  const localSelection = userSkins.find((s) => s.id === skinId)
  // 只在成功读取目录后迁移，避免误把同名且已修改的皮肤切回预设。
  const migratedId = customSkins && !localSelection ? bundledPresetId(skinId) : undefined
  const selectedId = migratedId ?? skinId
  const chosen = localSelection ?? presets.find((s) => s.id === selectedId)
  const active = enabled && chosen && !chosen.error ? chosen : presets[0]
  const tone = resolveTone(active, mode, systemDark)
  // 用户皮肤还没读出来时先保留启动时套上的缓存，免得闪回默认皮肤
  const waiting = enabled && !loaded && skinId.startsWith('user:')

  useEffect(() => {
    if (!migratedId) return
    write(SKIN_KEY, migratedId)
    setSkinId(migratedId)
  }, [migratedId])

  // 皮肤关闭时选中也不会生效，预览同样不生效，保持"所见即所选"
  const preview = (enabled && previewId && [...presets, ...userSkins].find((s) => s.id === previewId && !s.error)) || null
  const shown = preview ?? active
  const shownTone = preview ? resolveTone(preview, mode, systemDark) : tone
  const previewing = !!preview

  useEffect(() => {
    if (!waiting) applySkin(shown.id, shown.css, shownTone, !previewing)
  }, [waiting, shown.id, shown.css, shownTone, previewing])

  const appearance = JSON.stringify(active.appearance)
  useEffect(() => {
    if (!waiting) write(APPEARANCE_KEY, appearance)
  }, [waiting, appearance])

  return {
    mode,
    setMode: (m) => {
      write(MODE_KEY, m)
      setModeState(m)
    },
    skinId: selectedId,
    setSkin: (id) => {
      write(SKIN_KEY, id)
      setSkinId(id)
    },
    presets,
    userSkins,
    active,
    tone,
    dir,
    loaded,
    reload,
    enabled,
    setEnabled: (on) => {
      write(ENABLED_KEY, on ? '1' : '0')
      setEnabledState(on)
    },
    preview,
    setPreview: setPreviewId,
  }
}
