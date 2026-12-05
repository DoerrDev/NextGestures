import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/target/**'] } },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        overlay: resolve(__dirname, 'overlay.html'),
        capture: resolve(__dirname, 'capture.html'),
        pin: resolve(__dirname, 'pin.html'),
        toolbar: resolve(__dirname, 'toolbar.html'),
        card: resolve(__dirname, 'card.html'),
        recorder: resolve(__dirname, 'recorder.html'),
      },
    },
  },
})
