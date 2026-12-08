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
  /** 一句话描述，显示在皮肤卡片的悬停提示里 */
  desc: Key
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

/** 霓虹两款共用 */
const NEON_CSS = `:root {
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
}`
const NEON_HINT = { hintBackground: '#141024', hintBorder: '#00e0d0', gridColor: '#483766' } as const
const NEON_EFFECTS = {
  click: { type: 'ripple', color: 'var(--accent)' },
  background: { type: 'particles', color: '#00e0d0', count: 36, speed: 0.8, opacity: 0.55 },
  transition: 'rise',
}

/** 深蓝夜空，金色星光 */
const STARRY_CSS = `:root {
  --bg: #0d1020; --surface: #141831; --surface-2: #191e3a; --hover: #1f2546;
  --line: #262c52; --line-strong: #343c6a;
  --text: #e8eaff; --text-2: #a6acd8; --text-3: #6d7399; --text-4: #3a4066;
  --accent: #f2c94c; --accent-soft: #2c2814; --accent-line: #6b5a24; --on-accent: #1a1400;
  --mica: #090b17; --mica-a: rgba(110, 90, 220, 0.25); --mica-b: rgba(60, 140, 220, 0.18);
  --r: 8px; --r-lg: 12px;
}`
const STARRY_HINT = { hintColor: '#e8eaff', hintBackground: '#11142aee', hintBorder: '#f2c94c', hintRadius: 10, gridColor: '#2e3560' } as const
const STARRY_EFFECTS = { background: { type: 'stars', color: '#fff3c4', count: 50, speed: 0.4, opacity: 0.7 }, transition: 'fade' }

/** 复古街机：紫黑底，明黄和品红 */
const ARCADE_CSS = `:root {
  --bg: #120e22; --surface: #1a1430; --surface-2: #201939; --hover: #281f46;
  --line: #30265a; --line-strong: #45367a;
  --text: #f4f0ff; --text-2: #b7aee0; --text-3: #7a70a6; --text-4: #433a6a;
  --accent: #ffe14f; --accent-soft: #3a3214; --accent-line: #8a7420; --on-accent: #1a1400;
  --c-ai: #ff5fa2; --c-url: #4fc3ff; --ok: #6bff8f;
  --mica: #0c0918; --mica-a: rgba(255, 95, 162, 0.2); --mica-b: rgba(80, 200, 255, 0.18);
  --r: 0px; --r-lg: 2px;
}`
const ARCADE_HINT = { hintColor: '#f4f0ff', hintBackground: '#120e22f0', hintBorder: '#ffe14f', hintRadius: 0, hintFont: 'monospace', gridColor: '#3a2f66' } as const
const ARCADE_EFFECTS = { background: { type: 'stars', color: '#ffe14f', count: 24, speed: 0.5, opacity: 0.4 }, transition: 'rise' }

const PRESETS: Preset[] = [
  { id: 'default', name: 'skinDefault', desc: 'skinDefaultDesc', tones: ['light', 'dark'], css: '' },
  { id: 'paper', name: 'skinPaper', desc: 'skinPaperDesc', tones: ['light'], css: PAPER_CSS, appearance: { trailBrush: 'brush', trailColor: '#2b2620', ...PAPER_HINT }, effects: { transition: 'fade' } },
  { id: 'paper-wash', name: 'skinPaperWash', desc: 'skinPaperWashDesc', tones: ['light'], css: PAPER_CSS, appearance: { trailBrush: 'wash', trailColor: '#2b2620', ...PAPER_HINT }, effects: { transition: 'fade' } },
  { id: 'paper-nib', name: 'skinPaperNib', desc: 'skinPaperNibDesc', tones: ['light'], css: PAPER_CSS, appearance: { trailBrush: 'nib', trailColor: '#1f3a5f', ...PAPER_HINT }, effects: { transition: 'fade' } },
  { id: 'sakura', name: 'skinSakura', desc: 'skinSakuraDesc', tones: ['light'], css: SAKURA_CSS, appearance: { trailBrush: 'branch', trailColor: '#e0577f', trailAccent: '#ffe3a4' }, effects: SAKURA_EFFECTS },
  { id: 'sakura-storm', name: 'skinSakuraStorm', desc: 'skinSakuraStormDesc', tones: ['light'], css: SAKURA_CSS, appearance: { trailBrush: 'petalstorm', trailColor: '#e0577f', trailAccent: '#ffe3a4' }, effects: SAKURA_EFFECTS },
  { id: 'rain', name: 'skinRain', desc: 'skinRainDesc', tones: ['dark'], css: RAIN_CSS, appearance: { trailBrush: 'raindrop', ...RAIN_HINT }, effects: RAIN_EFFECTS },
  { id: 'rain-film', name: 'skinRainFilm', desc: 'skinRainFilmDesc', tones: ['dark'], css: RAIN_CSS, appearance: { trailBrush: 'waterfilm', ...RAIN_HINT }, effects: RAIN_EFFECTS },
  {
    id: 'forest',
    appearance: { trailBrush: 'firefly', trailColor: '#9be37a', trailAccent: '#fffbe0' },
    name: 'skinForest',
    desc: 'skinForestDesc',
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
    id: 'ocean', name: 'skinOcean', desc: 'skinOceanDesc', tones: ['light'],
    appearance: { trailBrush: 'wake', trailColor: '#1f8ea3', trailAccent: '#bff3ff', hintColor: '#102a33', hintBackground: '#f7fdfeee', hintBorder: '#1f8ea3', hintRadius: 12, gridColor: '#b8d3da' },
    css: `:root {
  --bg: #eef6f8; --surface: #ffffff; --surface-2: #f4fafb; --hover: #e3f0f3;
  --line: #d5e6ea; --line-strong: #b8d3da;
  --text: #102a33; --text-2: #4b6b75; --text-3: #8aa5ad; --text-4: #c3d6db;
  --accent: #1f8ea3; --accent-soft: #dcf0f4; --accent-line: #9fd0db;
  --mica: #e2eef1; --mica-a: rgba(80, 180, 200, 0.3); --mica-b: rgba(120, 160, 230, 0.22);
  --r: 10px; --r-lg: 14px;
}`,
    effects: { background: { type: 'bubbles', color: '#7cc9d9', count: 16, speed: 0.4, opacity: 0.3 }, transition: 'rise' },
  },
  { id: 'neon', name: 'skinNeon', desc: 'skinNeonDesc', tones: ['dark'], css: NEON_CSS, appearance: { trailBrush: 'tube', trailColor: '#00e0d0', trailAccent: '#ffffff', ...NEON_HINT }, effects: NEON_EFFECTS },
  { id: 'neon-dual', name: 'skinNeonDual', desc: 'skinNeonDualDesc', tones: ['dark'], css: NEON_CSS, appearance: { trailBrush: 'dual', trailColor: '#ff4fd8', trailAccent: '#00e0d0', ...NEON_HINT }, effects: NEON_EFFECTS },
  { id: 'starry', name: 'skinStarry', desc: 'skinStarryDesc', tones: ['dark'], css: STARRY_CSS, appearance: { trailBrush: 'galaxy', trailColor: '#9fb4ff', trailAccent: '#ffe9a8', ...STARRY_HINT }, effects: STARRY_EFFECTS },
  { id: 'starry-constellation', name: 'skinStarryConstellation', desc: 'skinStarryConstellationDesc', tones: ['dark'], css: STARRY_CSS, appearance: { trailBrush: 'constellation', trailColor: '#cfd8ff', trailAccent: '#f2c94c', ...STARRY_HINT }, effects: STARRY_EFFECTS },
  {
    id: 'aurora', name: 'skinAurora', desc: 'skinAuroraDesc', tones: ['dark'],
    appearance: { trailBrush: 'aurora', trailColor: '#5ef2b0', trailAccent: '#b07cff', hintColor: '#e4f4f1', hintBackground: '#0b1416ee', hintBorder: '#5ef2b0', hintRadius: 12, gridColor: '#24403f' },
    css: `:root {
  --bg: #0b1416; --surface: #111d20; --surface-2: #152428; --hover: #1a2c31;
  --line: #21363b; --line-strong: #2d4a50;
  --text: #e4f4f1; --text-2: #9cc2bb; --text-3: #628780; --text-4: #36504b;
  --accent: #5ef2b0; --accent-soft: #143329; --accent-line: #24694f; --on-accent: #04140d;
  --c-ai: #b07cff;
  --mica: #071012; --mica-a: rgba(80, 240, 170, 0.2); --mica-b: rgba(170, 110, 255, 0.22);
  --r: 10px; --r-lg: 16px;
}`,
    effects: { background: { type: 'stars', color: '#c9fff0', count: 30, speed: 0.3, opacity: 0.5 }, transition: 'fade' },
  },
  {
    id: 'holo', name: 'skinHolo', desc: 'skinHoloDesc', tones: ['dark'],
    appearance: { trailBrush: 'holo', trailColor: '#3fe0ff', trailAccent: '#ff4f9a', hintColor: '#dff6ff', hintBackground: '#07101af0', hintBorder: '#3fe0ff', hintRadius: 2, hintFont: 'monospace', gridColor: '#1c3448' },
    css: `:root {
  --bg: #070d14; --surface: #0c1520; --surface-2: #101b28; --hover: #142231;
  --line: #1a2b3d; --line-strong: #24405a;
  --text: #dff6ff; --text-2: #8fbfd6; --text-3: #557d92; --text-4: #2c4556;
  --accent: #3fe0ff; --accent-soft: #0d2a38; --accent-line: #1a5a72; --on-accent: #001820;
  --c-ai: #ff4f9a;
  --mica: #050a10; --mica-a: rgba(60, 220, 255, 0.18); --mica-b: rgba(255, 80, 160, 0.12);
  --r: 2px; --r-lg: 4px;
}`,
    effects: {
      click: { type: 'ripple', color: 'var(--accent)' },
      background: { type: 'particles', color: '#3fe0ff', count: 30, speed: 0.5, opacity: 0.35 },
      transition: 'rise',
    },
  },
  {
    id: 'forge', name: 'skinForge', desc: 'skinForgeDesc', tones: ['dark'],
    appearance: { trailBrush: 'cutter', trailColor: '#ff5a1f', trailAccent: '#ffd36b', hintColor: '#f1e9e1', hintBackground: '#141210f0', hintBorder: '#ff7a2f', hintRadius: 3, hintFont: 'monospace', gridColor: '#3a322b' },
    css: `:root {
  --bg: #141210; --surface: #1c1916; --surface-2: #221e1a; --hover: #2a2520;
  --line: #332d27; --line-strong: #463d34;
  --text: #f1e9e1; --text-2: #b9aa9a; --text-3: #7f7264; --text-4: #4a4139;
  --accent: #ff7a2f; --accent-soft: #3a2316; --accent-line: #7a3e1c; --on-accent: #1a0a00;
  --mica: #0f0d0b; --mica-a: rgba(255, 120, 40, 0.18); --mica-b: rgba(255, 200, 120, 0.1);
  --r: 3px; --r-lg: 5px;
}`,
    effects: { background: { type: 'particles', color: '#ff9a4f', count: 24, speed: 0.7, opacity: 0.4 }, transition: 'fade' },
  },
  { id: 'arcade', name: 'skinArcade', desc: 'skinArcadeDesc', tones: ['dark'], css: ARCADE_CSS, appearance: { trailBrush: 'pixel', trailColor: '#ffe14f', trailAccent: '#ff5fa2', ...ARCADE_HINT }, effects: ARCADE_EFFECTS },
  { id: 'arcade-blocks', name: 'skinArcadeBlocks', desc: 'skinArcadeBlocksDesc', tones: ['dark'], css: ARCADE_CSS, appearance: { trailBrush: 'blocks', trailColor: '#4fc3ff', trailAccent: '#ffe14f', ...ARCADE_HINT }, effects: ARCADE_EFFECTS },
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

/** 内置皮肤的轨迹搭配，写进 AI 提示词当配色参考：[名称, 笔刷, 主色, 点缀色] */
export function presetTrails() {
  return PRESETS.filter((p) => p.appearance?.trailBrush).map((p) => {
    const a = p.appearance!
    return [t(p.name), a.trailBrush!, a.trailColor ?? '', a.trailAccent ?? ''] as const
  })
}

export function presetSkins(): Skin[] {
  return PRESETS.map((p) => ({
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
}
