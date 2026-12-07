import { appearanceCss, type Appearance } from './appearance'
import { t, type Key } from '../i18n'
import { NO_EFFECTS, parseEffects } from './effects'
import type { Skin, Tone } from './skins'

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

const PRESETS: Preset[] = [
  { id: 'default', name: 'skinDefault', tones: ['light', 'dark'], css: '' },
  {
    id: 'paper',
    appearance: { trailBrush: 'ink', trailColor: '#934b33', glowBlur: 0, hintColor: '#30251b', hintBackground: '#fff8e9', hintBorder: '#cdbda6', hintFont: 'serif', gridColor: '#d8c5a9' },
    name: 'skinPaper',
    tones: ['light'],
    css: `:root {
  --bg: #f6f1e7; --surface: #fffcf5; --surface-2: #f9f4ea; --hover: #f1e9da;
  --line: #e6dccb; --line-strong: #d6c8b0;
  --text: #2b2620; --text-2: #6b5f50; --text-3: #a39684; --text-4: #cfc4b2;
  --accent: #b5532f; --accent-soft: #f6e4d8; --accent-line: #e5b9a0;
  --mica: #ece4d4; --mica-a: rgba(214, 170, 120, 0.35); --mica-b: rgba(190, 150, 110, 0.28);
  --r: 4px; --r-lg: 6px;
}`,
    effects: { transition: 'fade' },
  },
  {
    id: 'sakura',
    appearance: { trailBrush: 'petal', trailColor: '#e0577f', trailAccent: '#ffe3a4' },
    name: 'skinSakura',
    tones: ['light'],
    css: `:root {
  --bg: #fbf3f5; --surface: #ffffff; --surface-2: #fdf7f9; --hover: #fbeaf0;
  --line: #f1dde4; --line-strong: #e6c4d0;
  --text: #2d1f25; --text-2: #7a5866; --text-3: #b394a1; --text-4: #dcc6cf;
  --accent: #e0577f; --accent-soft: #fde6ee; --accent-line: #f4b5c9;
  --mica: #f6e8ed; --mica-a: rgba(244, 170, 196, 0.45); --mica-b: rgba(210, 180, 240, 0.35);
  --r: 10px; --r-lg: 16px;
}`,
    effects: { background: { type: 'bubbles', color: '#f4a6c0', count: 22, speed: 0.6, opacity: 0.45 }, transition: 'rise' },
  },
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
    appearance: { trailBrush: 'neon', trailColor: '#00e0d0', trailAccent: '#ffffff', hintBackground: '#141024', hintBorder: '#00e0d0', gridColor: '#483766' },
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
