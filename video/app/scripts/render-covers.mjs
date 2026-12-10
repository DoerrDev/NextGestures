// 渲染各平台封面到 out/covers/<id>.jpg（Root.tsx 的 Covers 文件夹）
import { bundle } from '@remotion/bundler'
import { getCompositions, renderStill } from '@remotion/renderer'
import path from 'node:path'
import fs from 'node:fs'

const serveUrl = await bundle({ entryPoint: path.resolve('src/index.ts') })
const comps = (await getCompositions(serveUrl)).filter((c) => c.id.startsWith('cover-'))
fs.mkdirSync('out/covers', { recursive: true })
for (const composition of comps) {
  const output = `out/covers/${composition.id}.jpg`
  await renderStill({ serveUrl, composition, frame: composition.durationInFrames - 1, output, imageFormat: 'jpeg', jpegQuality: 92 })
  console.log(output)
}
