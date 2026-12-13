import { invoke } from '@tauri-apps/api/core'

export interface Update {
  version: string
  body: string | null
}

export const checkRelease = () => invoke<Update | null>('check_release')
export const installRelease = (version: string) => invoke<void>('install_release', { version })
