import { afterEach, expect, it, vi } from 'vitest'
import { manualStream } from './manualStream'

afterEach(() => { vi.unstubAllGlobals() })

it('rejects empty and duplicate submits, batches deltas and clears stale previews', () => {
  const request = vi.fn((_draw: () => void) => 7)
  const cancel = vi.fn()
  vi.stubGlobal('requestAnimationFrame', request)
  vi.stubGlobal('cancelAnimationFrame', cancel)
  const render = vi.fn()
  const stream = manualStream(render)
  expect(stream.begin('  ')).toBe(false)
  expect(stream.begin('first')).toBe(true)
  expect(stream.begin('duplicate')).toBe(false)
  stream.append('a')
  stream.append('b')
  expect(request).toHaveBeenCalledTimes(1)
  request.mock.calls[0][0]()
  expect(render).toHaveBeenCalledWith('ab')
  stream.append('c')
  stream.finish()
  expect(cancel).toHaveBeenCalledWith(7)
  expect(stream.pending).toBe(false)
  expect(stream.begin('second')).toBe(true)
  stream.append('x')
  request.mock.calls[2][0]()
  expect(render).toHaveBeenLastCalledWith('x')
})
