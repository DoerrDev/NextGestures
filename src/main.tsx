import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { applyCachedSkin } from './skins/skins'

// 在渲染前先套上次用的皮肤，避免启动时闪一下默认外观
applyCachedSkin()

document.addEventListener('contextmenu', event => event.preventDefault())

async function boot() {
  // 在普通浏览器里 `vite dev` 预览界面时，用假的后端代替 Tauri；
  // App 要在模拟装好之后再加载，部分模块在导入时就会订阅事件
  if (import.meta.env.DEV && !('__TAURI_INTERNALS__' in window)) {
    const { installDevMock } = await import('./devMock')
    installDevMock()
  }
  const { App } = await import('./App')
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

void boot()
