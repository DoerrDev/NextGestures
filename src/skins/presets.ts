import { appearanceCss, type Appearance } from './appearance'
import { t, type Key } from '../i18n'
import { NO_EFFECTS, parseEffects } from './effects'
import { parseUserSkin, type Skin, type Tone } from './skins'

/**
 * 带素材的预设放在 presets/<id>/ 下，和用户皮肤文件夹同一种结构（skin.css + SVG/WebP）。
 * 打包时把本地素材换成 data URI —— 和后端 inline_assets 对用户皮肤做的事一样。
 */
const BUNDLED_CSS = import.meta.glob<string>('./presets/*/skin.css', { query: '?raw', import: 'default', eager: true })
const BUNDLED_SVG = import.meta.glob<string>('./presets/*/assets/*.svg', { query: '?raw', import: 'default', eager: true })
const BUNDLED_WEBP = import.meta.glob<string>('./presets/*/assets/*.webp', { query: '?inline', import: 'default', eager: true })
const BUNDLED_MANIFESTS = import.meta.glob<string>('./presets/*/skin.json', { query: '?raw', import: 'default', eager: true })
const BUNDLED_SCRIPTS = import.meta.glob<Skin['script']>('./presets/*/skin.js', { query: '?skin-script', import: 'default', eager: true })

function bundled(id: string): string {
  const dir = `./presets/${id}/`
  return (BUNDLED_CSS[dir + 'skin.css'] ?? '').replace(/url\(\s*["']?(assets\/[\w.-]+\.(?:svg|webp))["']?\s*\)/g, (all, path: string) => {
    const webp = BUNDLED_WEBP[dir + path]
    if (webp) return `url("${webp}")`
    const svg = BUNDLED_SVG[dir + path]
    if (!svg) return all
    const bytes = new TextEncoder().encode(svg)
    return `url("data:image/svg+xml;base64,${btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))}")`
  })
}

/** 预设皮肤：和用户皮肤同一种格式（只覆盖 CSS 变量），可以直接当示例看 */
interface Preset {
  id: string
  name: Key
  /** 一句话描述，显示在皮肤卡片的悬停提示里 */
  desc: Key
  tones: Tone[]
  css: string
  /** 和 skin.json 里的 "effects" 同一种写法 */
  appearance?: Appearance
  effects?: unknown
}

const PRESETS: Preset[] = [
  { id: 'default', name: 'skinDefault', desc: 'skinDefaultDesc', tones: ['light', 'dark'], css: '' },
  {
    id: 'kintsugi',
    appearance: {
      trailBrush: 'fiber', trailColor: '#b8891a', trailAccent: '#fff0bd', trailWidth: 3, trailLifetime: 900, missColor: '#8d9488',
      hintColor: '#f3e6bd', hintBackground: '#1c1d1aee', hintBorder: '#b8891a', hintRadius: 8, hintShadow: 20, hintFont: 'serif', hintMotion: 'fade',
    },
    name: 'skinKintsugi',
    desc: 'skinKintsugiDesc',
    tones: ['light', 'dark'],
    css: bundled('kintsugi'),
    effects: {
      click: { type: 'ripple', color: '#c9992e' },
      background: { type: 'stars', color: '#c9992e', count: 14, speed: 0.3, opacity: 0.45 },
      transition: 'fade',
    },
  },
  {
    id: 'cyanotype',
    appearance: {
      trailBrush: 'vine', trailColor: '#3f8fe0', trailAccent: '#f4fbff', trailWidth: 3, trailLifetime: 1200, missColor: '#7d93ab',
      hintColor: '#eaf3fc', hintBackground: '#0b2545f0', hintBorder: '#a8d4ff', hintRadius: 3, hintShadow: 16, hintFont: 'serif', hintMotion: 'fade',
    },
    name: 'skinCyanotype',
    desc: 'skinCyanotypeDesc',
    tones: ['light', 'dark'],
    css: bundled('cyanotype'),
    effects: {
      click: { type: 'ripple', color: 'var(--accent)' },
      background: { type: 'bubbles', color: '#9cc8f2', count: 12, speed: 0.35, opacity: 0.22 },
      transition: 'fade',
    },
  },
  {
    // 基础是深色：:root 里写深色，[data-theme='light'] 里写浅色
    id: 'darkroom',
    appearance: {
      trailBrush: 'lightpaint', trailColor: '#ff4b33', trailAccent: '#ffd9a0', trailWidth: 4, trailLifetime: 1400, missColor: '#8a8d8f',
      hintColor: '#f2ddd6', hintBackground: '#160a09f0', hintBorder: '#ff4b33', hintRadius: 2, hintShadow: 24, hintFont: 'monospace', hintMotion: 'fade',
    },
    name: 'skinDarkroom',
    desc: 'skinDarkroomDesc',
    tones: ['light', 'dark'],
    css: bundled('darkroom'),
    effects: {
      click: { type: 'ripple', color: 'var(--accent)' },
      background: { type: 'stars', color: '#ff8a70', count: 16, speed: 0.25, opacity: 0.28 },
      transition: 'fade',
    },
  },
]

// 自定义皮肤原样作为预设打包，沿用同一套明暗、特效和轨迹配置解析。
const importedPresets = new Map<string, Skin>()
for (const path of Object.keys(BUNDLED_MANIFESTS).sort()) {
  const id = path.split('/')[2]
  const skin = parseUserSkin({
    id,
    kind: 'dir',
    manifest: BUNDLED_MANIFESTS[path],
    script: BUNDLED_SCRIPTS[`./presets/${id}/skin.js`],
    css: bundled(id),
    error: BUNDLED_CSS[`./presets/${id}/skin.css`] === undefined ? 'missing_css' : null,
    detail: null,
  })
  importedPresets.set(id, { ...skin, id: `preset:${id}`, source: 'preset' })
}

export function bundledPresetId(userId: string, local?: Skin): string | undefined {
  if (!userId.startsWith('user:')) return
  const preset = importedPresets.get(userId.slice(5))
  if (!preset || preset.error) return
  if (!local) return preset.id
  if (local.error || local.script?.source !== preset.script?.source) return

  const content = (skin: Skin) => JSON.stringify([
    skin.name, skin.author, skin.description, skin.tones, skin.effects, skin.appearance,
    skin.warnings, skin.css.replace(/\r\n/g, '\n'),
  ])
  if (content(local) === content(preset)) return preset.id
}

/** 内置皮肤的轨迹搭配，写进 AI 提示词当配色参考：[名称, 笔刷, 主色, 点缀色] */
export function presetTrails() {
  return PRESETS.filter((p) => p.appearance?.trailBrush).map((p) => {
    const a = p.appearance!
    return [t(p.name), a.trailBrush!, a.trailColor ?? '', a.trailAccent ?? ''] as const
  })
}

export function presetSkins(): Skin[] {
  const builtIns = PRESETS.map((p): Skin => ({
    id: `preset:${p.id}`,
    name: t(p.name),
    author: 'NextGestures',
    description: t(p.desc),
    source: 'preset',
    tones: p.tones,
    appearance: p.appearance ?? {}, warnings: [],
    css: p.css + appearanceCss(p.appearance ?? {}),
    error: null,
    effects: p.effects ? parseEffects(p.effects) : NO_EFFECTS,
    removed: 0,
  }))
  return [...builtIns, ...importedPresets.values()]
}
