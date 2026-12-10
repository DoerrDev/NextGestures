// 批量渲染教学视频到 NG-Doc：public/videos/<lang>/<id>.mp4 + 同名 .jpg 海报。
// 用法：node scripts/render-tutorials.mjs [id ...]   （不带参数渲染全部）
// 720p、无音轨；超过 3 MB 的用 ffmpeg 提高 CRF 重压。
import { bundle } from '@remotion/bundler'
import { renderMedia, renderStill, selectComposition } from '@remotion/renderer'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const OUT = path.resolve('../../NG-Doc/public/videos')
const LANGS = ['zh-CN', 'zh-TW', 'en']
const MAX = 3 * 1024 * 1024
const only = process.argv.slice(2)

const specs = fs
  .readdirSync('content/tutorials')
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(fs.readFileSync(path.join('content/tutorials', f), 'utf8')))
  .filter((s) => !only.length || only.includes(s.id))

const serveUrl = await bundle({ entryPoint: path.resolve('src/index.ts') })
const report = []
for (const spec of specs) {
  for (const lang of LANGS) {
    const id = `Tut-${spec.id}-${lang}`
    const dir = path.join(OUT, lang)
    fs.mkdirSync(dir, { recursive: true })
    const mp4 = path.join(dir, `${spec.id}.mp4`)
    const jpg = path.join(dir, `${spec.id}.jpg`)
    const composition = await selectComposition({ serveUrl, id })
    await renderMedia({ serveUrl, composition, codec: 'h264', crf: 28, scale: 2 / 3, muted: true, outputLocation: mp4, x264Preset: 'slow', concurrency: 4, timeoutInMilliseconds: 120000 })
    // 海报：第一步停稳后的画面
    await renderStill({ serveUrl, composition, frame: Math.min(45, composition.durationInFrames - 1), output: jpg, imageFormat: 'jpeg', jpegQuality: 82, scale: 2 / 3 })
    // moov 前置，网页里边下边播
    const fast = mp4 + '.fast.mp4'
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp4, '-c', 'copy', '-movflags', '+faststart', fast])
    fs.renameSync(fast, mp4)
    let size = fs.statSync(mp4).size
    for (const crf of [31, 34]) {
      if (size <= MAX) break
      const tmp = mp4 + '.tmp.mp4'
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp4, '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-an', '-movflags', '+faststart', tmp])
      fs.renameSync(tmp, mp4)
      size = fs.statSync(mp4).size
    }
    const line = `${id}  ${(composition.durationInFrames / composition.fps).toFixed(1)}s  ${(size / 1024 / 1024).toFixed(2)} MB`
    report.push(line)
    console.log(line)
  }
}
fs.writeFileSync('out/tutorials-report.txt', report.join('\n') + '\n')
