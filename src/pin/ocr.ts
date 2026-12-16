import { invoke } from '@tauri-apps/api/core'
import { initFloatSkin } from '../skins/float'
import { showOcr } from '../ink/ocr'

initFloatSkin('pin')
void showOcr((window as unknown as { __OCR_PNG__: string }).__OCR_PNG__).then(() => invoke('close_ocr'))
