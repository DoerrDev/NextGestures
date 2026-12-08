import { appearanceCss, type Appearance } from './appearance'
import { t, type Key } from '../i18n'
import { NO_EFFECTS, parseEffects } from './effects'
import type { Skin, Tone } from './skins'

/**
 * 带素材的预设放在 presets/<id>/ 下，和用户皮肤文件夹同一种结构（skin.css + assets/*.svg）。
 * 打包时读成文本，把 url("assets/x.svg") 换成 data URI —— 和后端 inline_assets 对用户皮肤做的事一样。
 */
const BUNDLED_CSS = import.meta.glob<string>('./presets/*/skin.css', { query: '?raw', import: 'default', eager: true })
const BUNDLED_SVG = import.meta.glob<string>('./presets/*/assets/*.svg', { query: '?raw', import: 'default', eager: true })

function bundled(id: string): string {
  const dir = `./presets/${id}/`
  return (BUNDLED_CSS[dir + 'skin.css'] ?? '').replace(/url\(\s*["']?(assets\/[\w.-]+\.svg)["']?\s*\)/g, (all, path: string) => {
    const svg = BUNDLED_SVG[dir + path]
    return svg ? `url("data:image/svg+xml;base64,${btoa(svg)}")` : all
  })
}

/** 预设皮肤：和用户皮肤同一种格式（只覆盖 CSS 变量），可以直接当示例看 */
interface Preset {
  id: string
  name: Key
  tones: Tone[]
  css: string
  /** 和 skin.json 里的 "effects" 同一种写法 */
  appearance?: Appearance
  effects?: unknown
}

/** 同一套界面配不同笔刷的几款预设共用这些 CSS */
const PAPER_CSS = `:root {
  --bg: #f6f1e7; --surface: #fffcf5; --surface-2: #f9f4ea; --hover: #f1e9da;
  --line: #e6dccb; --line-strong: #d6c8b0;
  --text: #2b2620; --text-2: #6b5f50; --text-3: #a39684; --text-4: #cfc4b2;
  --accent: #b5532f; --accent-soft: #f6e4d8; --accent-line: #e5b9a0;
  --mica: #ece4d4; --mica-a: rgba(214, 170, 120, 0.35); --mica-b: rgba(190, 150, 110, 0.28);
  --r: 4px; --r-lg: 6px;
}`
const PAPER_HINT = { glowBlur: 0, hintColor: '#30251b', hintBackground: '#fff8e9', hintBorder: '#cdbda6', hintFont: 'serif', gridColor: '#d8c5a9' } as const

const SAKURA_CSS = `:root {
  --bg: #fbf3f5; --surface: #ffffff; --surface-2: #fdf7f9; --hover: #fbeaf0;
  --line: #f1dde4; --line-strong: #e6c4d0;
  --text: #2d1f25; --text-2: #7a5866; --text-3: #b394a1; --text-4: #dcc6cf;
  --accent: #e0577f; --accent-soft: #fde6ee; --accent-line: #f4b5c9;
  --mica: #f6e8ed; --mica-a: rgba(244, 170, 196, 0.45); --mica-b: rgba(210, 180, 240, 0.35);
  --r: 10px; --r-lg: 16px;
}`
const SAKURA_EFFECTS = { background: { type: 'bubbles', color: '#f4a6c0', count: 22, speed: 0.6, opacity: 0.45 }, transition: 'rise' }

/** 雨夜车窗：深蓝灰的玻璃，远处是暖色街灯 */
const RAIN_CSS = `:root {
  --bg: #0f141b; --surface: #151c25; --surface-2: #1a232e; --hover: #202b38;
  --line: #263240; --line-strong: #33424f;
  --text: #e4ecf4; --text-2: #9fb0c2; --text-3: #6a7c8f; --text-4: #3b4856;
  --accent: #7cc4ff; --accent-soft: #16304a; --accent-line: #2a5478; --on-accent: #071420;
  --ok: #6fdcb0;
  --mica: #0b1016; --mica-a: rgba(80, 140, 220, 0.22); --mica-b: rgba(255, 170, 90, 0.12);
  --r: 10px; --r-lg: 14px;
}`
const RAIN_HINT = { trailColor: '#bfe3ff', trailAccent: '#ffffff', hintColor: '#e4ecf4', hintBackground: '#101820ee', hintBorder: '#7cc4ff', hintRadius: 12, gridColor: '#2a3644' } as const
const RAIN_EFFECTS = { background: { type: 'stars', color: '#9cc8f2', count: 20, speed: 0.3, opacity: 0.35 }, transition: 'fade' }

const PRESETS: Preset[] = [
  { id: 'default', name: 'skinDefault', tones: ['light', 'dark'], css: '' },
  { id: 'paper', name: 'skinPaper', tones: ['light'], css: PAPER_CSS, appearance: { trailBrush: 'brush', trailColor: '#2b2620', ...PAPER_HINT }, effects: { transition: 'fade' } },
  { id: 'paper-wash', name: 'skinPaperWash', tones: ['light'], css: PAPER_CSS, appearance: { trailBrush: 'wash', trailColor: '#2b2620', ...PAPER_HINT }, effects: { transition: 'fade' } },
  { id: 'paper-nib', name: 'skinPaperNib', tones: ['light'], css: PAPER_CSS, appearance: { trailBrush: 'nib', trailColor: '#1f3a5f', ...PAPER_HINT }, effects: { transition: 'fade' } },
  { id: 'sakura', name: 'skinSakura', tones: ['light'], css: SAKURA_CSS, appearance: { trailBrush: 'branch', trailColor: '#e0577f', trailAccent: '#ffe3a4' }, effects: SAKURA_EFFECTS },
  { id: 'sakura-storm', name: 'skinSakuraStorm', tones: ['light'], css: SAKURA_CSS, appearance: { trailBrush: 'petalstorm', trailColor: '#e0577f', trailAccent: '#ffe3a4' }, effects: SAKURA_EFFECTS },
  { id: 'rain', name: 'skinRain', tones: ['dark'], css: RAIN_CSS, appearance: { trailBrush: 'raindrop', ...RAIN_HINT }, effects: RAIN_EFFECTS },
  { id: 'rain-film', name: 'skinRainFilm', tones: ['dark'], css: RAIN_CSS, appearance: { trailBrush: 'waterfilm', ...RAIN_HINT }, effects: RAIN_EFFECTS },
  {
    id: 'forest',
    appearance: { trailBrush: 'firefly', trailColor: '#9be37a', trailAccent: '#fffbe0' },
    name: 'skinForest',
    tones: ['dark'],
    css: `:root {
  --bg: #121a16; --surface: #18221d; --surface-2: #1d2923; --hover: #22302a;
  --line: #2a3a32; --line-strong: #365045;
  --text: #e3ece6; --text-2: #9fb5a8; --text-3: #6a8276; --text-4: #3d4f45;
  --accent: #4fbf86; --accent-soft: #1c3a2b; --accent-line: #2f6a4c; --on-accent: #0c1a12;
  --ok: #6fdc9b;
  --mica: #0d1410; --mica-a: rgba(40, 110, 70, 0.3); --mica-b: rgba(30, 80, 90, 0.26);
}`,
    effects: { background: { type: 'stars', color: '#b6f5c8', count: 40, speed: 0.6, opacity: 0.7 } },
  },
  {
    id: 'neon',
    appearance: { trailBrush: 'tube', trailColor: '#00e0d0', trailAccent: '#ffffff', hintBackground: '#141024', hintBorder: '#00e0d0', gridColor: '#483766' },
    name: 'skinNeon',
    tones: ['dark'],
    css: `:root {
  --bg: #0b0a14; --surface: #13111f; --surface-2: #181528; --hover: #1f1b33;
  --line: #2a2444; --line-strong: #3a3260;
  --text: #ecebff; --text-2: #a8a4d6; --text-3: #6c679a; --text-4: #3d3860;
  --accent: #00e0d0; --accent-soft: #0f2c35; --accent-line: #145a60; --on-accent: #05121a;
  --c-ai: #ff4fd8; --c-key: #7c6cff; --ok: #3cffa0;
  --mica: #07060e; --mica-a: rgba(0, 200, 210, 0.2); --mica-b: rgba(255, 60, 200, 0.18);
}
.btn-primary:hover:not(:disabled) {
  box-shadow: 0 0 0 1px var(--accent), 0 0 18px rgba(0, 224, 208, 0.45);
}
.nv.on {
  box-shadow: inset 0 0 0 1px var(--accent-line), 0 0 14px rgba(0, 224, 208, 0.18);
}`,
    effects: {
      click: { type: 'ripple', color: 'var(--accent)' },
      background: { type: 'particles', color: '#00e0d0', count: 36, speed: 0.8, opacity: 0.55 },
      transition: 'rise',
    },
  },
  {
    id: 'kintsugi',
    appearance: {
      trailBrush: 'fiber', trailColor: '#b8891a', trailAccent: '#fff0bd', trailWidth: 3, trailLifetime: 900, missColor: '#8d9488',
      hintColor: '#f3e6bd', hintBackground: '#1c1d1aee', hintBorder: '#b8891a', hintRadius: 8, hintShadow: 20, hintFont: 'serif', hintMotion: 'fade',
    },
    name: 'skinKintsugi',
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
    tones: ['light', 'dark'],
    css: bundled('darkroom'),
    effects: {
      click: { type: 'ripple', color: 'var(--accent)' },
      background: { type: 'stars', color: '#ff8a70', count: 16, speed: 0.25, opacity: 0.28 },
      transition: 'fade',
    },
  },
]

export function presetSkins(): Skin[] {
  return PRESETS.map((p) => ({
    id: `preset:${p.id}`,
    name: t(p.name),
    author: 'NextGestures',
    description: '',
    source: 'preset',
    tones: p.tones,
    appearance: p.appearance ?? {}, warnings: [],
    css: p.css + appearanceCss(p.appearance ?? {}),
    error: null,
    effects: p.effects ? parseEffects(p.effects) : NO_EFFECTS,
    removed: 0,
  }))
}
