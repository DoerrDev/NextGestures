// 把教学视频插进 NG-Doc 对应页面：H1 之后第一段正文的下面。已有同 id 的就跳过（可重复运行）。
// 用法：node scripts/embed-docs.mjs [NG-Doc 路径]
import fs from 'node:fs'
import path from 'node:path'

const DOC = path.resolve(process.argv[2] ?? '../../NG-Doc')
const ROOTS = { 'zh-CN': 'guide', 'zh-TW': 'zh-TW/guide', en: 'en/guide' }
const specs = fs.readdirSync('content/tutorials').filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join('content/tutorials', f), 'utf8')))
let added = 0
for (const s of specs) {
  for (const [lang, root] of Object.entries(ROOTS)) {
    const file = path.join(DOC, root, s.doc + '.md')
    if (!fs.existsSync(file)) {
      console.warn('missing page', lang, file)
      continue
    }
    if (!fs.existsSync(path.join(DOC, 'public/videos', lang, s.id + '.mp4'))) {
      console.warn('missing video', lang, s.id)
      continue
    }
    const src = fs.readFileSync(file, 'utf8')
    if (src.includes(`<FeatureVideo id="${s.id}"`)) continue
    const lines = src.split(/\r?\n/)
    const h1 = lines.findIndex((l) => /^# /.test(l))
    if (h1 < 0) {
      console.warn('no h1', file)
      continue
    }
    let i = h1 + 1
    while (i < lines.length && lines[i].trim() === '') i++
    // 第一段正文（不是标题、提示块、列表）才算导语；否则直接插在 H1 下面
    if (i < lines.length && !/^(#|:::|[-*] |\d+\. |<|\|)/.test(lines[i])) {
      while (i < lines.length && lines[i].trim() !== '') i++
    } else i = h1 + 1
    lines.splice(i, 0, '', `<FeatureVideo id="${s.id}" />`)
    fs.writeFileSync(file, lines.join(src.includes('\r\n') ? '\r\n' : '\n'))
    added++
  }
}
console.log(`embedded ${added}`)
