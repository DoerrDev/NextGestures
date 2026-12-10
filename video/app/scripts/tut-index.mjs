// 把 content/tutorials/*.json 汇总成 src/generated/tutorials.ts（Root 用它注册每条教学视频）
import fs from 'node:fs'
import path from 'node:path'

const dir = 'content/tutorials'
const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : []
const lines = files.map((f, i) => `import t${i} from '../../${dir}/${f}'`)
const out = `// 由 scripts/tut-index.mjs 生成，不要手改
import type { TutSpec } from '../tutorial/Tutorial'
${lines.join('\n')}

export const TUTORIALS: TutSpec[] = [${files.map((_, i) => `t${i}`).join(', ')}] as TutSpec[]
`
fs.writeFileSync('src/generated/tutorials.ts', out)
console.log(`${files.length} tutorials`)
