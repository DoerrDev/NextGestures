import { invoke } from '@tauri-apps/api/core'

export interface Rect { x: number; y: number; w: number; h: number }
export interface Monitor {
  id: number
  bounds: Rect
  work: Rect
  pixel_per_unit: number
  css_scale: number
}

export async function fetchImage(url: string): Promise<ImageData> {
  const response = await fetch(url)
  if (!response.ok) throw new Error('图片已失效')
  const w = Number(response.headers.get('X-Width'))
  const h = Number(response.headers.get('X-Height'))
  return new ImageData(new Uint8ClampedArray(await response.arrayBuffer()), w, h)
}

export async function uploadImage<T = void>(
  command: string,
  meta: { action: string; w: number; h: number; rect?: Rect; shapes?: readonly unknown[] },
  image: Uint8ClampedArray,
) {
  let pixels: Uint8Array<ArrayBufferLike> = new Uint8Array(image.buffer, image.byteOffset, image.byteLength)
  if (meta.action === 'save') {
    const canvas = document.createElement('canvas')
    canvas.width = meta.w
    canvas.height = meta.h
    canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(image), meta.w, meta.h), 0, 0)
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
      result => result ? resolve(result) : reject(new Error('图片编码失败')), 'image/png',
    ))
    pixels = new Uint8Array(await blob.arrayBuffer())
  }
  const metadata = new TextEncoder().encode(JSON.stringify(meta))
  const body = new Uint8Array(4 + metadata.length + pixels.length)
  new DataView(body.buffer).setUint32(0, metadata.length, true)
  body.set(metadata, 4)
  body.set(pixels, 4 + metadata.length)
  return invoke<T>(command, body)
}

export function position(element: HTMLElement, { x, y, w, h }: Rect) {
  Object.assign(element.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' })
}
