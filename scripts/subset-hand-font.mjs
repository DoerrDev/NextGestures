// 改动 tour* 教程文案后运行 npm run font:hand。可传入本地 GB Regular TTF 路径。
import { readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { create } from 'fontkit'
import subsetFont from 'subset-font'

const filename = 'LXGWWenKaiGB-Regular.ttf'
const url = 'https://github.com/lxgw/LxgwWenkaiGB/releases/download/v1.530/' + filename
const path = process.argv[2] || join(tmpdir(), filename)
let source
try {
  source = await readFile(path)
} catch (error) {
  if (error.code !== 'ENOENT' || process.argv[2]) throw error
  const response = await fetch(url)
  if (!response.ok) throw Error('Download failed: ' + response.status)
  source = Buffer.from(await response.arrayBuffer())
  await writeFile(path, source)
}
if (
  createHash('sha256').update(source).digest('hex') !==
  '5561d48097d92e5ab99fe7b1459d381bbcdff533bfc479207b089c6860c3990e'
)
  throw Error('Expected LXGW WenKai GB Regular v1.530')
const chars = new Set(Array.from({ length: 95 }, (_, i) => String.fromCharCode(i + 32)))
for (const ch of '，。！？、：「」『』（）《》；…—·✓⚠›→↑↘') chars.add(ch)
for (const locale of ['zh-CN', 'zh-TW', 'en']) {
  const dict = JSON.parse(
    await readFile(new URL('../src/locales/' + locale + '.json', import.meta.url), 'utf8'),
  )
  for (const [key, value] of Object.entries(dict)) {
    if (key.startsWith('tour')) for (const ch of value.replace(/[\r\n\t]/g, '')) chars.add(ch)
  }
}
const output = await subsetFont(source, [...chars].sort().join(''), {
  targetFormat: 'woff2',
  noHinting: true,
})
const font = create(output)
const missing = [...chars].filter((ch) => !font.hasGlyphForCodePoint(ch.codePointAt(0)))
await writeFile(new URL('../src/assets/fonts/ng-hand.woff2', import.meta.url), output)
console.log(`${chars.size} characters, ${output.length} bytes; missing: ${missing.join(' ') || 'none'}`)
