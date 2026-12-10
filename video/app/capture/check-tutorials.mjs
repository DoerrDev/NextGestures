// Validates content/tutorials/*.json against the capture manifests.
//
//   node capture/check-tutorials.mjs        (run from video/app)
//
// Checks: required fields, id/doc naming, 4–9 steps, every shot exists and every focus / ring / click target
// exists in that state in all three languages, demo names, caption languages and lengths, and that the doc page exists.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const APP = path.resolve(HERE, '..')
const REPO = path.resolve(APP, '../..')
const DIR = path.join(APP, 'content/tutorials')
const LANGS = ['zh-CN', 'zh-TW', 'en']
const DEMOS = new Set([
  'draw-back', 'draw-close-tab', 'miss-hint', 'edge-dwell', 'edge-wheel-tabs', 'launch-notepad', 'ai-translate', 'ai-mail',
  'capture-select', 'capture-pin', 'capture-record', 'ps-undo', 'game-passthrough', 'brush-grid', 'skins-marquee',
])
const MAX = { 'zh-CN': 24, 'zh-TW': 24, en: 60 }
const DOC_ROOT = { 'zh-CN': 'NG-Doc/guide', 'zh-TW': 'NG-Doc/zh-TW/guide', en: 'NG-Doc/en/guide' }

const manifests = Object.fromEntries(
  LANGS.map((l) => [l, JSON.parse(fs.readFileSync(path.join(APP, 'public/ui', l, 'manifest.json'), 'utf8'))]),
)
const docFile = (lang, doc) => {
  const base = path.join(REPO, DOC_ROOT[lang], doc)
  return [`${base}.md`, path.join(base, 'index.md')].find((f) => fs.existsSync(f))
}

const errors = []
const warn = []
let steps = 0
const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort()
for (const file of files) {
  const where = (s) => `${file}${s}`
  let spec
  try {
    spec = JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf8'))
  } catch (e) {
    errors.push(where(`: invalid JSON (${e.message})`))
    continue
  }
  if (spec.id !== file.slice(0, -5)) errors.push(where(`: id "${spec.id}" does not match the file name`))
  if (typeof spec.doc !== 'string' || spec.doc.replace(/\//g, '-') !== spec.id) errors.push(where(`: doc "${spec.doc}" does not match id`))
  for (const l of LANGS) {
    if (!spec.title?.[l]) errors.push(where(`: title.${l} missing`))
    if (spec.doc && !docFile(l, spec.doc)) errors.push(where(`: no ${l} doc page for "${spec.doc}"`))
  }
  if (!Array.isArray(spec.steps) || spec.steps.length < 4 || spec.steps.length > 9) {
    errors.push(where(`: needs 4–9 steps (has ${spec.steps?.length ?? 0})`))
  }
  for (const [i, st] of (spec.steps ?? []).entries()) {
    steps++
    const at = where(` step ${i + 1}`)
    const known = new Set(['shot', 'focus', 'ring', 'click', 'demo', 'text'])
    for (const k of Object.keys(st)) if (!known.has(k)) errors.push(`${at}: unknown key "${k}"`)
    for (const l of LANGS) {
      const t = st.text?.[l]
      if (!t) errors.push(`${at}: text.${l} missing`)
      else if ([...t].length > MAX[l]) errors.push(`${at}: text.${l} is ${[...t].length} chars (max ${MAX[l]}): ${t}`)
    }
    if (st.demo) {
      if (!DEMOS.has(st.demo)) errors.push(`${at}: unknown demo "${st.demo}"`)
      if (st.shot || st.focus || st.ring || st.click) errors.push(`${at}: a demo step takes no shot / focus / ring / click`)
      continue
    }
    if (!st.shot) {
      errors.push(`${at}: needs "shot" or "demo"`)
      continue
    }
    if (st.focus !== undefined && (!Array.isArray(st.focus) || !st.focus.length)) errors.push(`${at}: focus must be a non-empty array`)
    const names = [...(st.focus ?? []), st.ring, st.click].filter(Boolean)
    for (const l of LANGS) {
      const state = manifests[l][st.shot]
      if (!state) {
        errors.push(`${at}: state "${st.shot}" missing in ${l} manifest`)
        continue
      }
      for (const n of names) {
        const b = state.targets[n]
        if (!b) errors.push(`${at}: target "${n}" missing in ${l}/${st.shot}`)
        // a target the camera frames or the cursor clicks must be on screen (1440×900 CSS px)
        else if (!(b.w > 0 && b.h > 0 && b.x >= -2 && b.y >= -2 && b.x + b.w <= 1442 && b.y + b.h <= 902)) {
          errors.push(`${at}: target "${n}" is off screen in ${l}/${st.shot} (${b.x},${b.y} ${b.w}×${b.h})`)
        }
      }
      if (!fs.existsSync(path.join(APP, 'public/ui', l, `${st.shot}.png`))) errors.push(`${at}: ${l}/${st.shot}.png missing`)
    }
    if (st.click && i === spec.steps.length - 1) warn.push(`${at}: click on the last step`)
  }
}

for (const w of warn) console.warn(`warn: ${w}`)
for (const e of errors) console.error(`error: ${e}`)
console.log(`${files.length} specs, ${steps} steps: ${errors.length ? `${errors.length} error(s)` : 'OK'}`)
process.exit(errors.length ? 1 : 0)
