import { invoke } from '@tauri-apps/api/core'
import { t, type Key } from '../i18n'
import type { ScreenshotSettings } from './numbering'
import './ocr.css'

export const screenshotSettings = () => invoke<ScreenshotSettings>('screenshot_settings')

function encode(image: ImageData) {
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  canvas.getContext('2d')!.putImageData(image, 0, 0)
  const png = canvas.toDataURL('image/png').split(',')[1]
  if (!png || png.length > 32 * 1024 * 1024) throw Error(t('ocrImageError'))
  return png
}

export async function pinOcr(image: ImageData) {
  return invoke('pin_ocr_panel', { png: encode(image), title: t('tbOcr') })
}

export async function showOcr(source: ImageData | string, anchor?: DOMRect) {
  const dialog = document.createElement('dialog')
  dialog.className = 'ng-ocr'
  dialog.innerHTML = '<header><strong></strong><small></small><button type="button">×</button></header>' +
    '<textarea spellcheck="false"></textarea><footer><span></span><button></button><button></button></footer>'
  const [close, merge, copy] = dialog.querySelectorAll('button')
  const area = dialog.querySelector('textarea')!
  const status = dialog.querySelector('span')!
  dialog.querySelector('strong')!.textContent = t('tbOcr')
  close.ariaLabel = t('close')
  area.ariaLabel = t('tbOcr')
  close.onclick = () => dialog.close()
  merge.textContent = t('ocrMerge')
  merge.onclick = () => { area.value = area.value.replace(/\s*\r?\n\s*/g, ' '); area.focus() }
  for (const name of ['keydown', 'pointerdown', 'pointermove', 'pointerup', 'wheel', 'dblclick']) {
    dialog.addEventListener(name, event => event.stopPropagation())
  }
  document.body.append(dialog)
  dialog.showModal()
  if (anchor) {
    dialog.style.margin = '0'
    dialog.style.left = Math.max(4, Math.min(anchor.right - dialog.offsetWidth, innerWidth - dialog.offsetWidth - 4)) + 'px'
    dialog.style.top = (anchor.bottom + dialog.offsetHeight + 10 < innerHeight ? anchor.bottom + 8
      : Math.max(4, anchor.top - dialog.offsetHeight - 8)) + 'px'
  }
  async function recognize() {
    status.textContent = t('ocrBusy')
    area.value = ''
    area.disabled = merge.disabled = copy.disabled = true
    copy.textContent = t('ocrCopy')
    try {
      const { ocr } = await screenshotSettings()
      dialog.querySelector('small')!.textContent = t(ocr === 'model' ? 'shotModel' : 'shotSystem')
      if (!dialog.open) return
      const png = typeof source === 'string' ? source : encode(source)
      const result = await invoke<string>('recognize_image', { png, engine: ocr })
      if (!result.trim()) throw 'ocrEmpty'
      if (!dialog.open) return
      area.value = result
      area.disabled = merge.disabled = copy.disabled = false
      status.textContent = ''
      area.focus()
      copy.onclick = async () => {
        try {
          await invoke('ocr_copy', { text: area.value })
          status.textContent = t('setCopied')
        } catch { status.textContent = t('ocrCopyFail') }
      }
    } catch (error) {
      status.textContent = t(typeof error === 'string' && error.startsWith('ocr') ? error as Key : 'ocrError')
      copy.textContent = t('ocrRetry')
      copy.disabled = false
      copy.onclick = recognize
    }
  }
  const closed = new Promise<void>(resolve => { dialog.onclose = () => { dialog.remove(); resolve() } })
  void recognize()
  await closed
}
