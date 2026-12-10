// 从应用源码复制视频要复用的模块（视频工程单独打包，不直接引用 ../../src）。应用里改了就重新跑一次。
import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const app = resolve(root, '../../src')
const files = [['skins/brushes.ts', 'src/vendor/brushes.ts']]
for (const [from, to] of files) {
  mkdirSync(dirname(resolve(root, to)), { recursive: true })
  copyFileSync(resolve(app, from), resolve(root, to))
  console.log('copied', from, '→', to)
}
for (const f of ['128x128@2x.png:icon.png', 'icon.svg:icon.svg']) {
  const [a, b] = f.split(':')
  copyFileSync(resolve(root, '../../src-tauri/icons', a), resolve(root, 'public', b))
}

// 笔刷显示名（与应用 brushLabel 一致：取 BRUSH_INFO 里冒号前的部分）→ src/vendor/brush-names.json
import { readFileSync, writeFileSync } from 'node:fs'
const prompt = readFileSync(resolve(app, 'skins/prompt.ts'), 'utf8')
const block = prompt.slice(prompt.indexOf('BRUSH_INFO'))
const names = {}
for (const m of block.matchAll(/^\s+(\w+): \[\s*'([^']*)',\s*'([^']*)',\s*'([^']*)'/gm)) {
  if (names[m[1]]) break
  names[m[1]] = [m[2], m[3], m[4]].map((s) => s.split(/[：:]/)[0].trim())
}
writeFileSync(resolve(root, 'src/vendor/brush-names.json'), JSON.stringify(names, null, 1) + '\n')
console.log('brush names', Object.keys(names).length)
