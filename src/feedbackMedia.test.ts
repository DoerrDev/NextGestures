import { describe, expect, it } from 'vitest'
import { feedbackForm, maxMediaBytes, retryKey, validateFiles } from './feedbackMedia'

const file = (size: number, type = 'image/png') => ({ size, type }) as File

describe('feedback media', () => {
  it('enforces the total budget, file count and media types', () => {
    expect(validateFiles([file(maxMediaBytes - 1, 'video/mp4'), file(1, 'audio/wav')])).toBe('')
    expect(validateFiles([file(maxMediaBytes), file(1)])).toBeTruthy()
    expect(validateFiles(Array(7).fill(file(1)))).toBeTruthy()
    expect(validateFiles([file(0)])).toBeTruthy()
    expect(validateFiles([file(1, 'image/svg+xml')])).toBeTruthy()
  })

  it('keeps binary attachments in order with no message', async () => {
    const files = [new File(['hello'], '图.png', { type: 'image/png' }),
      new File([new Uint8Array([0, 255])], 'record.mp4', { type: 'video/mp4' })]
    const response = feedbackForm('小林', '', files)
    expect(response.headers.get('content-type')).toMatch(/^multipart\/form-data; boundary=/)
    const data = await response.formData()
    expect(data.get('name')).toBe('小林')
    expect(data.get('message')).toBe('')
    const media = data.getAll('files') as File[]
    expect(media.map(f => f.name)).toEqual(['图.png', 'record.mp4'])
    expect(new Uint8Array(await media[1].arrayBuffer())).toEqual(new Uint8Array([0, 255]))
  })

  it('creates distinct submission keys for separate drafts', () => {
    const key = retryKey()
    expect(key).toMatch(/^[a-f0-9]{32}$/)
    expect(key).not.toBe(retryKey())
  })
})
