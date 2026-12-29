import type { Key } from './i18n'
import type { ChatItem } from './api'
import { logPrefix } from './feedbackLog'

export const messageKey = (m: ChatItem) => `${m.type}-${m.id}`
export const isUnread = (m: ChatItem) => m.type === 'admin' && !m.is_read

/** 日志附在正文后面一起发送，显示时折叠 */
export function splitLog(content: string) {
  const at = content.indexOf(logPrefix)
  if (at < 0) return { text: content, log: '' }
  return { text: content.slice(0, at).trim(), log: content.slice(at) }
}

export function joinLog(text: string, log: string) {
  return [text.trim(), log].filter(Boolean).join('\n\n')
}

/** 多久后自动再同步一次；null 表示不自动同步，等未读通知或用户刷新 */
export function nextSync(error: string, failures: number, pending: boolean, rounds: number): number | null {
  if (error === 'forbidden' || error === 'insecure') return null
  if (error) return Math.min(20_000 * 2 ** (failures - 1), 300_000)
  if (pending) return Math.min(5_000 * 1.5 ** rounds, 60_000)
  return null
}

const errors: Record<string, Key> = {
  forbidden: 'fbForbidden',
  insecure: 'fbInsecure',
  rate_limited: 'fbRateLimited',
  server_error: 'fbServerError',
  timeout: 'fbTimeout',
  offline: 'fbOffline',
  upload_connect: 'fbUploadConnect',
  upload_interrupted: 'fbUploadInterrupted',
  rejected: 'fbRejected',
  invalid_response: 'fbServerError',
  invalid_media: 'fbInvalidMedia',
  media_unavailable: 'fbUnavailable',
}
export const errorKey = (code: string): Key => errors[code] ?? 'fbUnknownError'
