import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { setLang } from './i18n'

/**
 * 独立窗口（工具栏、录屏条、AI 卡片、轨迹层…）用：读取 settings.language 并在设置变化后刷新。
 * 主窗口自己在 App 里处理，不用这个。
 */
export async function initLang(onChange?: () => void): Promise<void> {
  const apply = async () => {
    const cfg = await invoke<{ settings: { language: string } }>('get_config')
    setLang(cfg.settings.language)
  }
  await apply().catch((e) => console.error('读取界面语言失败', e))
  void listen('config:changed', () => {
    void apply().then(onChange).catch((e) => console.error('刷新界面语言失败', e))
  }).catch((e) => console.error('监听语言变化失败', e))
}
