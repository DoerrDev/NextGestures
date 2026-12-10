// 一次打包，渲染多帧静帧并拼成联系表，用来检查画面。
// 用法：node scripts/stills.mjs <compositionId> <frame,frame,...> [out=out/stills/sheet.png] [scale=0.5]
import { bundle } from '@remotion/bundler'
import { renderStill, selectComposition } from '@remotion/renderer'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import fs from 'node:fs'

const [id, list, out = 'out/stills/sheet.png', scale = '0.5'] = process.argv.slice(2)
if (!id || !list) {
  console.error('usage: node scripts/stills.mjs <compositionId> <f1,f2,...> [out] [scale]')
  process.exit(1)
}
const frames = list.split(',').map(Number)
const serveUrl = await bundle({ entryPoint: path.resolve('src/index.ts') })
const composition = await selectComposition({ serveUrl, id })
const dir = path.join(path.dirname(out), 'tmp')
fs.mkdirSync(dir, { recursive: true })
const files = []
for (const frame of frames) {
  const output = path.join(dir, `${id}-${frame}.png`)
  await renderStill({ serveUrl, composition, frame, output, scale: Number(scale) })
  files.push(output)
}
// 拼图交给 Python/PIL（每行两张，左上角标帧号）
execFileSync('python', ['scripts/sheet.py', out, ...files], { stdio: 'inherit' })
console.log(out)
