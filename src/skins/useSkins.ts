import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { APPEARANCE_KEY, ENABLED_KEY } from './appearance'
import { presetSkins } from './presets'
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
}

/** 明暗模式 + 皮肤选择。选择存在 localStorage，皮肤文件每次从皮肤目录读取 */
export function useSkins(): SkinsState {
  const [mode, setModeState] = useState<ThemeMode>(() => {
    const v = read(MODE_KEY)
    return v === 'light' || v === 'dark' ? v : 'system'
  })
  const [skinId, setSkinId] = useState(() => read(SKIN_KEY) || DEFAULT_SKIN)
  const [enabled, setEnabledState] = useState(() => (read(ENABLED_KEY) ?? read('skinEffects')) !== '0')
  const [userSkins, setUserSkins] = useState<Skin[]>([])
  const [loaded, setLoaded] = useState(false)
  const [dir, setDir] = useState('')
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)

  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const on = () => setSystemDark(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])

  const reload = useCallback(async () => {
    const list = (await api.listSkins()).map(parseUserSkin)
    setUserSkins(list)
    setLoaded(true)
    return list
  }, [])

  useEffect(() => {
    api.skinsDir().then(setDir).catch((e) => console.error('读取皮肤目录失败', e))
    reload().catch((e) => {
      console.error('读取皮肤失败', e)
      setLoaded(true)
    })
  }, [reload])

  const presets = presetSkins()
  const chosen = [...presets, ...userSkins].find((s) => s.id === skinId)
  const active = enabled && chosen && !chosen.error ? chosen : presets[0]
  const tone = resolveTone(active, mode, systemDark)
  // 用户皮肤还没读出来时先保留启动时套上的缓存，免得闪回默认皮肤
  const waiting = enabled && !loaded && skinId.startsWith('user:')

  useEffect(() => {
    if (!waiting) applySkin(active.id, active.css, tone)
  }, [waiting, active.id, active.css, tone])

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
    skinId,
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
  }
}
