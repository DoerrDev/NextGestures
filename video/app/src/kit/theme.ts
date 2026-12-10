// 视觉令牌：来自应用 src/styles.css 与图标配色，视频里保持一致
export const C = {
  accent: '#2f6fec',
  accentSoft: '#eaf1fe',
  accentDark: '#5b8ff9',
  ink: '#1c1c1e',
  cream: '#f0eee9',
  orange: '#e4572e',
  text: '#1b1f27',
  text2: '#5b6472',
  text3: '#7b8390',
  line: '#e6e8ec',
  surface: '#ffffff',
  bg: '#f5f6f8',
  key: '#2f6fec',
  url: '#0891b2',
  app: '#7c3aed',
  ai: '#db2777',
  tool: '#ea580c',
  ok: '#16a34a',
  night: '#0d1017',
  night2: '#151a24',
}

export const FONT = {
  sans: "'Segoe UI Variable Text', 'Segoe UI', 'Microsoft YaHei UI', 'Microsoft YaHei', sans-serif",
  display: "'Segoe UI Variable Display', 'Segoe UI', 'Microsoft YaHei UI', 'Microsoft YaHei', sans-serif",
  mono: "'Cascadia Code', 'JetBrains Mono', Consolas, 'Microsoft YaHei', monospace",
}

/** 应用默认轨迹：云母皮肤的实线 + 蓝色光晕 */
export const DEFAULT_TRAIL = { brush: 'solid', color: '#2f6fec', accent: '#ffffff', width: 8, lifetime: 900, glow: '#6fc2ff', glowBlur: 16 } as const
