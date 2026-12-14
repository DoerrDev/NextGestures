import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { invoke } from '@tauri-apps/api/core'
import { APPEARANCE_KEY, ENABLED_KEY, trailPatch, waveTuning, withTrail, type TrailPatch } from './appearance'
import { isBrush, type BrushId } from './brushes'
import { bundledPresetId, presetSkins } from './presets'
import { applySkin, DEFAULT_SKIN, parseUserSkin, resolveTone, type Skin, type ThemeMode, type Tone } from './skins'

const MODE_KEY = 'theme'
const SKIN_KEY = 'skin'
const WAVE_KEY = 'ng-wave-tuning'

const TRAIL_KEY = 'ng-trail-profiles'

interface TrailProfiles {
  brush: BrushId | null
  edits: Record<string, TrailPatch>
}

function loadTuning(): TrailProfiles {
  try {
    const saved = JSON.parse(read(TRAIL_KEY) ?? 'null')
    const entries = Object.entries(saved ? saved.edits : JSON.parse(read(WAVE_KEY) ?? '{}'))
    return {
      brush: isBrush(saved?.brush) ? saved.brush : null,
      edits: Object.fromEntries(entries.map(([id, raw]) =>
        saved ? [id, trailPatch(raw)] : ['skin:' + id, waveTuning(raw)])),
    }
  } catch {
    return { brush: null, edits: {} }
  }
}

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
  advanced: boolean
  setAdvanced: (on: boolean) => void
  scriptSource?: string
  warning: 'enable' | Skin | null
  respond: (accept: boolean, remember?: boolean) => void
  mode: ThemeMode
  setMode: (mode: ThemeMode) => void
  skinId: string
  setSkin: (id: string) => void
  presets: Skin[]
  userSkins: Skin[]
  /** 正在使用的皮肤（选中的皮肤出错或已删除时回退到默认） */
  active: Skin
  brush: BrushId | null
  skinBrush: BrushId
  selectBrush: (brush: BrushId | null) => void
  tuneTrail: (patch: TrailPatch | null) => void
  resetTrails: () => void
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
  const [tuning, setTuning] = useState(loadTuning)
  const [skinId, setSkinId] = useState(() => read(SKIN_KEY) || DEFAULT_SKIN)
  const [enabled, setEnabledState] = useState(() => (read(ENABLED_KEY) ?? read('skinEffects')) !== '0')
  const [customSkins, setCustomSkins] = useState<Skin[] | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [advanced, setAdvancedState] = useState(() => read('skin.advanced') === '1')
  const [grant, setGrant] = useState('')
  const [dismissed, setDismissed] = useState('')
  const [pending, setPending] = useState<string | null>(null)
  const [askEnable, setAskEnable] = useState(false)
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
  const { brush, edits } = tuning
  const profile = (skin: Skin) => brush ?? 'skin:' + skin.id
  const tuned = (skin: Skin): Skin => ({
    ...skin, appearance: withTrail(skin.appearance, brush, edits[profile(skin)]),
  })
  const current = enabled && chosen && !chosen.error ? chosen : presets[0]
  const skinBrush = current.appearance.trailBrush ?? 'solid'
  const active = tuned(current)
  const candidate = userSkins.find(s => s.id === pending) ?? presets.find(s => s.id === pending) ?? current
  const key = (s: Skin) => s.script ? s.id + ':' + s.script.digest : ''
  const trusted = (s: Skin) => !!s.script && (grant === key(s) || read('skin.trust.' + s.id) === s.script.digest)
  const needsTrust = enabled && advanced && candidate.script && !candidate.error && !trusted(candidate)
  const warning = askEnable ? 'enable' : needsTrust && dismissed !== key(candidate) ? candidate : null
  const scriptSource = enabled && advanced && trusted(current) ? current.script?.source : undefined
  useEffect(() => {
    void invoke('set_skin_script', { source: scriptSource ?? null }).catch(console.error)
  }, [scriptSource])
  useEffect(() => {
    if (grant && grant !== key(current)) setGrant('')
    if (dismissed && dismissed !== key(current)) setDismissed('')
  }, [current.id, current.script?.digest, grant, dismissed])

  useEffect(() => {
    write(TRAIL_KEY, JSON.stringify(tuning))
  }, [tuning])
  const tone = resolveTone(active, mode, systemDark)
  // 用户皮肤还没读出来时先保留启动时套上的缓存，免得闪回默认皮肤
  const waiting = enabled && !loaded && skinId.startsWith('user:')

  useEffect(() => {
    if (!migratedId) return
    write(SKIN_KEY, migratedId)
    setSkinId(migratedId)
  }, [migratedId])

  useEffect(() => {
    if (!waiting) applySkin(active.id, active.css, tone)
  }, [waiting, active.id, active.css, tone])

  const appearance = JSON.stringify(active.appearance)
  useEffect(() => {
    if (!waiting) write(APPEARANCE_KEY, appearance)
  }, [waiting, appearance])

  function select(id: string) {
      setPending(null)
      setDismissed('')
      if (id === selectedId) return
      // 换肤时恢复目标皮肤的原始轨迹，保留手动笔刷的独立参数。
      setTuning(prev => {
        const edits = { ...prev.edits }
        delete edits['skin:' + id]
        return { brush: null, edits }
      })
      write(SKIN_KEY, id)
      setSkinId(id)
  }

  return {
    mode,
    setMode: (m) => {
      write(MODE_KEY, m)
      setModeState(m)
    },
    skinId: selectedId,
    advanced, warning, scriptSource,
    setAdvanced: on => {
      if (on) return setAskEnable(true)
      write('skin.advanced', '0')
      setAdvancedState(false)
      setGrant('')
      setDismissed('')
      setPending(null)
    },
    respond: (accept, remember) => {
      setAskEnable(false)
      setPending(null)
      if (warning === 'enable') {
        if (accept) {
          write('skin.advanced', '1')
          setAdvancedState(true)
        }
      } else if (warning?.script) {
        if (!accept) return setDismissed(key(warning))
        if (remember) write('skin.trust.' + warning.id, warning.script.digest)
        setGrant(key(warning))
        select(warning.id)
      }
    },
    setSkin: id => {
      const next = userSkins.find(s => s.id === id) ?? presets.find(s => s.id === id)
      if (enabled && advanced && next?.script && !next.error && !trusted(next)) {
        setDismissed('')
        setPending(id)
      } else select(id)
    },
    presets,
    userSkins,
    active,
    brush,
    skinBrush,
    selectBrush: (id) => {
      // Pinning the skin's own brush for the first time preserves its exact look.
      const seed = id && id === skinBrush && !edits[id]
        ? { [id]: trailPatch({ ...current.appearance, ...edits['skin:' + current.id] }) } : {}
      setTuning({ brush: id, edits: { ...edits, ...seed } })
    },
    tuneTrail: (patch) => {
      const key = profile(current)
      setTuning(prev => {
        const next = { ...prev.edits }
        if (patch) next[key] = { ...next[key], ...trailPatch(patch) }
        else delete next[key]
        return { ...prev, edits: next }
      })
    },
    resetTrails: () => setTuning({ brush: null, edits: {} }),
    tone,
    dir,
    loaded,
    reload,
    enabled,
    setEnabled: (on) => {
      if (!on) {
        setGrant('')
        setDismissed('')
      }
      write(ENABLED_KEY, on ? '1' : '0')
      setEnabledState(on)
    },
  }
}
