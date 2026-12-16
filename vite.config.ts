import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

export default defineConfig({
  plugins: [react(), {
    name: 'preset-skin-script',
    enforce: 'pre',
    async load(id) {
      const [file, query] = id.split('?')
      if (!file.endsWith('/skin.js') || !new URLSearchParams(query).has('skin-script')) return
      const source = await readFile(file, 'utf8')
      const digest = createHash('sha256').update(source).digest('hex')
      return 'export default ' + JSON.stringify({ source, digest })
    },
  }],
  clearScreen: false,
  // 预设皮肤的 skin.css 以 ?raw 读成文本；vitest 默认把 .css 当空文件，这里放行这一个目录
  test: { css: { include: /skins[\/]presets[\/]/ } },
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/target/**'] } },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        overlay: resolve(__dirname, 'overlay.html'),
        capture: resolve(__dirname, 'capture.html'),
        ocr: resolve(__dirname, 'ocr.html'),
        pin: resolve(__dirname, 'pin.html'),
        toolbar: resolve(__dirname, 'toolbar.html'),
        card: resolve(__dirname, 'card.html'),
        recorder: resolve(__dirname, 'recorder.html'),
        tray: resolve(__dirname, 'tray.html'),
      },
    },
  },
})
