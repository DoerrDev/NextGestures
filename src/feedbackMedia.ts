import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { t } from './i18n'

export const maxMediaBytes = 30 * 1024 * 1024
export const mediaTypes = {
  image: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
  video: ['video/mp4', 'video/quicktime', 'video/webm'],
  audio: ['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/webm'],
}
export const accepted = Object.values(mediaTypes).flat()
export type Attachment = { id: number; name: string; mime: string; size: number; state?: 'pending' | 'ready' | 'blocked' | 'expired' | '' }
export type Media = File | Attachment

export function validateFiles(files: File[]) {
  if (files.length > 6 || files.reduce((sum, file) => sum + file.size, 0) > maxMediaBytes) return t('fbLimits')
  if (files.some(f => !f.size || !accepted.includes(f.type))) return t('fbInvalidMedia')
  return ''
}

export function fileSize(n: number) {
  return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'
}

export function retryKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
}

export function feedbackForm(name: string, message: string, files: File[]) {
  const form = new FormData()
  form.append('name', name)
  form.append('message', message)
  for (const f of files) form.append('files', f)
  return new Response(form)
}

export async function uploadFeedback(id: string, name: string, message: string, files: File[],
  progress: (percent: number) => void, signal: AbortSignal) {
  const unlisten = await listen<[string, number]>('feedback:progress', ({ payload }) => {
    if (payload[0] === id) progress(payload[1])
  })
  const cancel = () => void invoke('feedback_cancel', { id }).catch(() => {})
  try {
    const form = feedbackForm(name, message, files)
    const bytes = await form.arrayBuffer()
    if (signal.aborted) throw new Error('cancelled')
    signal.addEventListener('abort', cancel)
    return await invoke<number>('feedback_upload', bytes, {
      headers: { 'x-ng-id': id, 'x-ng-form': form.headers.get('content-type')! },
    })
  } finally {
    signal.removeEventListener('abort', cancel)
    unlisten()
  }
}

export async function readMedia(item: Media) {
  if (item instanceof File) return item
  if (!accepted.includes(item.mime) || item.size > maxMediaBytes) throw new Error('invalid_media')
  const bytes = await invoke<ArrayBuffer>('feedback_attachment', { id: item.id })
  if (bytes.byteLength !== item.size) throw new Error('invalid_media')
  return new Blob([bytes], { type: item.mime })
}
