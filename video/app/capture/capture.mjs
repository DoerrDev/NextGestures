// Captures high-res screenshots of the real NextGestures UI (Vite dev server + devMock backend)
// and the bounding boxes of the elements the Remotion cursor will click / highlight.
//
//   node capture/capture.mjs [lang...]      (run from video/app; default: zh-CN en zh-TW)
//   NG_FLOWS=tutorial node capture/capture.mjs en   (only some flows; merges into the existing manifest)
//
// Output: public/ui/<lang>/<state>.png (2880x1800) + public/ui/<lang>/manifest.json
// Requires the Vite dev server at http://localhost:1430/ (or set NG_URL).
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const APP = path.resolve(HERE, '..') // video/app
const REPO = path.resolve(APP, '../..') // NextGestures
const URL = process.env.NG_URL || 'http://localhost:1430/'
const VIEW = { width: 1440, height: 900 }
const LANGS = ['zh-CN', 'en', 'zh-TW']
const FLOWS = ['main', 'dark', 'onboarding', 'tutorial']
const ONB_DONE = '{"pending":false,"done":["intro","basic","edge","ai","more"]}'
const ONB_NEW = '{"pending":true,"done":[]}'
const ONB_HUB = '{"pending":true,"done":["intro","basic"]}'
const MOCK_JS = fs.readFileSync(path.join(HERE, 'mock-data.js'), 'utf8')
/** Mouse parking spot: empty part of the sidebar, so nothing shows a hover state */
const PARK = [2, 640]
/** Editor pane share of the work area (user-resizable in the app, stored in localStorage). The default 0.28
 *  gives a 360 px pane at 1440 px that clips the footer's Save button and squeezes the list's key column. */
const PANE_RATIO = '0.37'
/** N stroke for the fake recorder (screen px, y down) */
const N_STROKE = [[420, 560], [420, 330], [560, 560], [560, 330]]
/** Same order as ZONE_ORDER in src/components/GesturePane.tsx */
const ZONE_ORDER = ['Top', 'Bottom', 'Left', 'Right', 'TopLeft', 'TopRight', 'BottomLeft', 'BottomRight']
/** Preset skins to show off: dark (light/dark skin, forced to the Dark mode), colorful, warm, print-pink */
const SKINS = ['neu-porcelain', 'summer-orchard', 'glass-tiffany', 'y2k-aqua', 'darkroom', 'riso-pink', 'noir-rain', 'clay-sand', 'crt-amber']
/** Appearance mode per skin (default: follow system = light) */
const SKIN_MODE = { darkroom: 'dark', 'noir-rain': 'dark', 'crt-amber': 'dark' }
const MODES = ['system', 'light', 'dark']

/** Localized demo strings (must match mock-data.js) */
const TEXT = {
  closeTab: { 'zh-CN': '关闭标签页', en: 'Close tab', 'zh-TW': '關閉分頁' },
  screenshot: { 'zh-CN': '区域截图', en: 'Screenshot', 'zh-TW': '區域截圖' },
  notepad: { 'zh-CN': '记事本', en: 'Notepad', 'zh-TW': '記事本' },
  openNotepad: { 'zh-CN': '打开记事本', en: 'Open Notepad', 'zh-TW': '開啟記事本' },
  search: { 'zh-CN': '标签', en: 'tab', 'zh-TW': '分頁' },
  formalMail: { 'zh-CN': '改成正式邮件', en: 'Turn into a formal email', 'zh-TW': '改寫成正式郵件' },
  // AiPage's live-preview sample is hard-coded Chinese; type a fitting one like a user would
  sampleMail: { 'zh-CN': '报价单今天发我一下。', en: 'send me the quote today pls', 'zh-TW': '報價單今天發我一下。' },
  sampleTranslate: { 'zh-CN': 'Can you send me the quote today?', en: '报价单今天发我一下。', 'zh-TW': 'Can you send me the quote today?' },
  // ---- tutorial flow (names of the gestures / AI actions the tutorials create)
  reload: { 'zh-CN': '刷新', en: 'Reload', 'zh-TW': '重新整理' },
  midName: { 'zh-CN': '刷新页面', en: 'Reload page', 'zh-TW': '重新整理頁面' },
  closeCurrent: { 'zh-CN': '关闭当前标签', en: 'Close current tab', 'zh-TW': '關閉目前分頁' },
  hotShot: { 'zh-CN': '快捷截图', en: 'Quick screenshot', 'zh-TW': '快速截圖' },
  bing: { 'zh-CN': 'Bing 搜索', en: 'Search with Bing', 'zh-TW': 'Bing 搜尋' },
  httpName: { 'zh-CN': '保存到笔记', en: 'Save to notes', 'zh-TW': '儲存到筆記' },
  seqName: { 'zh-CN': '全选并复制', en: 'Select all and copy', 'zh-TW': '全選並複製' },
  edgeName: { 'zh-CN': '打开任务视图', en: 'Open Task View', 'zh-TW': '開啟工作檢視' },
  wheelName: { 'zh-CN': '放大页面', en: 'Zoom in page', 'zh-TW': '放大頁面' },
  aiName: { 'zh-CN': '解释这段代码', en: 'Explain this code', 'zh-TW': '解釋這段程式碼' },
  aiPrompt: {
    'zh-CN': '用通俗的语言解释下面这段代码做了什么，只输出解释：\n\n',
    en: 'Explain in plain words what the code below does. Output only the explanation:\n\n',
    'zh-TW': '用淺白的語言解釋下面這段程式碼做了什麼，只輸出解釋：\n\n',
  },
  // docs/settings/feedback: 「张哥」 / Alex
  nickname: { 'zh-CN': '张哥', en: 'Alex', 'zh-TW': '張哥' },
  fbMessage: {
    'zh-CN': '希望边角手势能支持双击触发，谢谢！',
    en: 'Could screen-edge triggers support double-click? Thanks!',
    'zh-TW': '希望邊角手勢能支援雙擊觸發，謝謝！',
  },
}

/** Demo values for the HTTP request tutorial (docs/actions/http-request) */
const HTTP_DEMO = {
  url: 'https://notes.example.com/api/notes',
  header: ['Content-Type', 'application/json'],
  body: '{"text": "{selection_json}", "source": "NextGestures"}',
}
const CODE_SAMPLE = 'const total = items.reduce((sum, x) => sum + x.price, 0)'

/** Key events for the key-sequence recorder: Ctrl+A, then Ctrl+C (vk / scan codes as the Windows hook reports them) */
const KEY_SEQ = [
  ['ctrl', 0xa2, 0x1d, true, 0], ['a', 0x41, 0x1e, true, 182], ['a', 0x41, 0x1e, false, 96], ['ctrl', 0xa2, 0x1d, false, 71],
  ['ctrl', 0xa2, 0x1d, true, 412], ['c', 0x43, 0x2e, true, 165], ['c', 0x43, 0x2e, false, 88], ['ctrl', 0xa2, 0x1d, false, 64],
].map(([label, vk, scan, down, delay_ms]) => ({ vk, scan, extended: false, down, delay_ms, label }))

/**
 * Native-side stand-ins the browser mock can't provide (keyboard hook, wheel recording, file dialog, feedback server).
 * Wraps the mocked IPC after the app has loaded; each command falls back to devMock unless window.__ngFake asks
 * for something:
 *   keys: ['Ctrl','W'] → the next hotkey recording yields these keys ('hold' = stay recording), mods: chips lit meanwhile
 *   seq: KeySequenceEvent[] → key-sequence recording emits these, stop returns them
 *   wheel: ['Up'] → the next stroke recording yields a wheel-only gesture
 *   importPath / preview: { overwrite | keep | replace: ImportPreview } → import dialog
 *   chat: ChatItem[] → feedback conversation (a submit appends the sent message)
 */
const IPC_HOOK = `(() => {
  const I = window.__TAURI_INTERNALS__
  if (!I || I.__ngHooked) return
  I.__ngHooked = true
  const orig = I.invoke
  const emit = (event, payload) => orig('plugin:event|emit', { event, payload })
  const F = () => window.__ngFake || {}
  const later = (ms, fn) => setTimeout(fn, ms)
  const H = {
    begin_key_recording: () => {
      const f = F()
      if (!f.keys) return undefined
      emit('hotkey:mods', f.mods || [])
      if (f.keys !== 'hold') later(250, () => emit('hotkey:recorded', f.keys))
      return null
    },
    begin_key_sequence: ({ id }) => {
      const seq = F().seq || []
      window.__ngSeq = seq
      seq.forEach((event, i) => later(90 * (i + 1), () => emit('key-sequence:event', { id, event })))
      return null
    },
    stop_key_sequence: () => window.__ngSeq || [],
    cancel_key_sequence: () => null,
    start_recording: () => {
      const f = F()
      if (!f.wheel) return undefined
      const base = { trigger: 'Right', region: null, wheel: [], left_click: false }
      emit('gesture:live', { ...base, points: [] })
      later(400, () => emit('gesture:recorded', { ...base, wheel: f.wheel, points: [], times: [], raw: [] }))
      return null
    },
    pick_import_file: () => F().importPath,
    preview_import: ({ mode }) => {
      const p = F().preview
      return p ? p[mode] : undefined
    },
    feedback_chat: () => F().chat,
    feedback_submit: ({ name, message }) => {
      const f = F()
      if (!f.chat) return undefined
      f.chat = [...f.chat, { type: 'user', id: f.chat.length + 1, content: message, created_at: new Date().toISOString().slice(0, 19), user_name: name, status: 'sent', is_read: true, via: 'app' }]
      return 'ok'
    },
  }
  I.invoke = async (cmd, args, opts) => {
    const h = H[cmd]
    if (h) {
      const r = await h(args || {})
      if (r !== undefined) return r
    }
    return orig(cmd, args, opts)
  }
})()`

function chromePath() {
  if (process.env.NG_CHROME) return process.env.NG_CHROME
  const root = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData/Local'), 'ms-playwright')
  const dirs = fs.existsSync(root) ? fs.readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)) : []
  dirs.sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
  for (const d of dirs) {
    const exe = path.join(root, d, 'chrome-win64', 'chrome.exe')
    if (fs.existsSync(exe)) return exe
  }
  throw new Error(`No cached Chromium under ${root}; set NG_CHROME`)
}

/** Skin order exactly as presetSkins() lists them: built-ins, then bundled skin.json dirs sorted by path */
function presetOrder() {
  const dir = path.join(REPO, 'src/skins/presets')
  const imported = fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, 'skin.json'))).sort()
  return ['default', 'kintsugi', 'cyanotype', 'darkroom', ...imported]
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

class Shooter {
  constructor(lang, outDir, manifest) {
    this.lang = lang
    this.out = outDir
    this.manifest = manifest
    this.L = JSON.parse(fs.readFileSync(path.join(REPO, `src/locales/${lang}.json`), 'utf8'))
    this.T = (k) => TEXT[k][lang]
    this.done = []
    this.skipped = []
  }

  async open(browser, { colorScheme = 'light', onboarding = ONB_DONE, reducedMotion = 'reduce' } = {}) {
    const ctx = await browser.newContext({
      viewport: VIEW, deviceScaleFactor: 2, colorScheme, reducedMotion, locale: this.lang,
    })
    await ctx.addInitScript(`window.__NG_LANG__ = ${JSON.stringify(this.lang)}`)
    await ctx.addInitScript(MOCK_JS)
    await ctx.addInitScript(`try {
      if (!sessionStorage.getItem('ng-capture-init')) {
        sessionStorage.setItem('ng-capture-init', '1')
        localStorage.clear()
        localStorage.setItem('mock-onboarding', ${JSON.stringify(onboarding)})
        localStorage.setItem('paneRatio', ${JSON.stringify(PANE_RATIO)})
      }
    } catch {}`)
    const page = await ctx.newPage()
    page.on('pageerror', (e) => console.warn(`  [${this.lang}] pageerror: ${e.message}`))
    page.on('console', (m) => {
      if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) console.warn(`  [${this.lang}] console: ${m.text()}`)
    })
    await page.goto(URL)
    await page.waitForSelector('.nav [data-tour=navGestures]', { timeout: 30000 })
    await page.evaluate(() => document.fonts.ready)
    await page.evaluate(IPC_HOOK)
    this.page = page
    this.ctx = ctx
    return page
  }

  /** Configure the native stand-ins of IPC_HOOK (merged into window.__ngFake) */
  async fake(o) {
    await this.page.evaluate((x) => { window.__ngFake = { ...window.__ngFake, ...x } }, o)
  }

  /** Boxes for each element matched by a locator, as <prefix>-<key or i> */
  async eachIn(loc, prefix, keys) {
    const out = {}
    const all = await loc.all()
    for (let i = 0; i < all.length; i++) out[`${prefix}-${keys?.[i] ?? i}`] = await this.box(all[i])
    return out
  }

  /** Exact-text match on a localized label */
  exact(key) {
    return new RegExp(`^\\s*${escapeRe(this.L[key])}\\s*$`)
  }

  /** Action tile in the editor pane, by its locale key (tileHotkey, tileHttpRequest, …) */
  tile(key) {
    return this.page.locator('.pane .atile').filter({ hasText: this.exact(key) }).first()
  }

  /** Labelled row under the trigger canvas (按住 / 执行时机 / 触发方式 / …) */
  field(key) {
    return this.page.locator('.pane .p-field').filter({ hasText: new RegExp(`^\\s*${escapeRe(this.L[key])}`) }).first()
  }

  /** Settings row by its label */
  spRow(key) {
    return this.page.locator('.sp-row').filter({ has: this.page.locator('.sp-lbl > label', { hasText: this.exact(key) }) }).first()
  }

  /** Settings tab button */
  spTab(key) {
    return this.page.locator('.sp-tabs .sp-tab').filter({ hasText: this.exact(key) }).first()
  }

  async close() {
    await this.ctx?.close()
    this.ctx = this.page = null
  }

  /** CSS-pixel box of the first match of a selector / locator */
  async box(target) {
    const loc = typeof target === 'string' ? this.page.locator(target).first() : target
    // absent elements return at once (optional targets would otherwise each wait out the timeout)
    if (!(await loc.count().catch(() => 0))) return null
    const b = await loc.boundingBox({ timeout: 3000 }).catch(() => null)
    if (!b) return null
    const r = (v) => Math.round(v * 10) / 10
    return { x: r(b.x), y: r(b.y), w: r(b.width), h: r(b.height) }
  }

  async park() {
    await this.page.mouse.move(...PARK)
  }

  async settle(ms = 600) {
    await this.page.evaluate(() => document.fonts.ready)
    await sleep(ms)
  }

  /** targets: { name | "?name": selector | Locator | () => Promise<Record<name, box>> } — boxes are measured right before the shot */
  async shot(state, targets = {}, { settle = 600, animations = 'disabled', park = true } = {}) {
    if (park) await this.park()
    await this.settle(settle)
    const boxes = {}
    for (const [key, sel] of Object.entries(targets)) {
      if (typeof sel === 'function') {
        Object.assign(boxes, await sel())
        continue
      }
      // "?name": optional target, silently left out when absent
      const optional = key.startsWith('?')
      const name = optional ? key.slice(1) : key
      const b = await this.box(sel)
      if (b) boxes[name] = b
      else if (!optional) console.warn(`  [${this.lang}] ${state}: target "${name}" not found`)
    }
    for (const [k, v] of Object.entries(boxes)) if (!v || typeof v.x !== 'number') delete boxes[k]
    await this.page.screenshot({ path: path.join(this.out, `${state}.png`), animations, caret: 'hide' })
    this.manifest[state] = { targets: boxes }
    this.done.push(state)
    console.log(`  [${this.lang}] ${state}  (${Object.keys(boxes).length} targets)`)
  }

  skip(state, why) {
    console.warn(`  [${this.lang}] SKIP ${state}: ${why}`)
    this.skipped.push(`${state}: ${why}`)
  }

  /** Run one step; a failure skips it instead of aborting the language */
  async step(state, fn) {
    try {
      await fn()
    } catch (e) {
      this.skip(state, String(e.message || e).split('\n')[0])
    }
  }

  /** Collect boxes for every match of a selector as <prefix>-<i or key> */
  async each(selector, prefix, keys) {
    const out = {}
    const all = await this.page.locator(selector).all()
    for (let i = 0; i < all.length; i++) out[`${prefix}-${keys?.[i] ?? i}`] = await this.box(all[i])
    return out
  }

  /** zoneChoice boxes clipped to the screen outline (what is actually visible / clickable) */
  async zones() {
    const scr = await this.box('.pane [data-tour=zone] .scr-bg')
    const all = await this.each('.pane [data-tour=zone] [data-tour=zoneChoice]', 'zoneChoice', ZONE_ORDER)
    for (const [k, b] of Object.entries(all)) {
      if (!b || !scr) continue
      const x1 = Math.max(b.x, scr.x), y1 = Math.max(b.y, scr.y)
      const x2 = Math.min(b.x + b.w, scr.x + scr.w), y2 = Math.min(b.y + b.h, scr.y + scr.h)
      all[k] = { x: x1, y: y1, w: Math.round((x2 - x1) * 10) / 10, h: Math.round((y2 - y1) * 10) / 10 }
    }
    return all
  }

  async sample(key) {
    const input = this.page.locator('#ai-sample')
    if (!(await input.count())) return
    await input.fill(this.T(key))
    await input.blur()
  }

  row(name) {
    return this.page.locator('.list .g-row').filter({ has: this.page.locator('.g-name b', { hasText: new RegExp(`^${escapeRe(name)}$`) }) }).first()
  }

  /** Close the editor pane, confirming "discard changes" if asked */
  async closeEditor() {
    const p = this.page
    if (!(await p.locator('.board .pane .d-head').count())) return
    const discard = p.locator('.pane [data-tour=discard]')
    if (await discard.count()) await discard.click()
    else {
      await p.locator('.pane .d-head .icon-btn').last().click()
      await p.locator('.pane .menu button').nth(1).click()
    }
    const confirm = p.locator('.mask .dialog .btn-primary.danger')
    if (await confirm.waitFor({ timeout: 800 }).then(() => true, () => false)) await confirm.click()
    await p.locator('.board .pane .d-empty').waitFor()
  }

  async gotoGlobal() {
    await this.page.locator('.nv-kids .nv.kid').first().click()
    await this.page.locator('.list .g-row').first().waitFor()
  }
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/* ------------------------------------------------------------------ */

async function mainFlow(browser, S, { dark = false } = {}) {
  const page = await S.open(browser, { colorScheme: dark ? 'dark' : 'light' })
  const p = page
  const pre = dark ? 'dark-' : ''
  const profileIds = ['global', 'chrome', 'ps', 'code', 'game']
  await p.locator('.list .g-row').first().waitFor()

  await S.step(`${pre}main`, () =>
    S.shot(`${pre}main`, {
      add: '[data-tour=add]', navGestures: '[data-tour=navGestures]', profiles: '[data-tour=profiles]',
      firstRow: '.list .g-row', filters: '[data-tour=filters]', viewSwitch: '[data-tour=viewSwitch]',
      searchBar: '[data-tour=searchBar]', aiNav: '[data-tour=aiNav]', settingsNav: '[data-tour=settingsNav]',
      helpNav: '[data-tour=helpNav]', power: '[data-tour=power]', addProfile: '[data-tour=addProfile]',
      list: '.main .list', pane: '.board > .pane',
      about: p.locator('.nav-foot .nv').last(), version: p.locator('.nav-foot .nv').last().locator('.ver'), '?state': '.nav-state',
      profs: () => S.each('.nv-kids .nv.kid:not(.add)', 'prof', profileIds),
    }),
  )

  await S.step(`${pre}row-closetab`, async () => {
    const row = S.row(S.T('closeTab'))
    await row.click()
    await p.locator('.pane [data-tour=actions]').waitFor()
    await S.shot(`${pre}row-closetab`, {
      row, pane: '.board > .pane', actions: '.pane [data-tour=actions]', hero: '.pane [data-tour=record]',
      // editor anatomy (docs/interface): name, trigger modes, hotkey box, header controls, footer buttons
      name: '.pane .d-title', modes: '.pane .sec-h .seg', hotbox: '.pane [data-tour=hotkey]', enable: '.pane .d-head .switch',
      navButtons: '.pane .dh-nav', more: p.locator('.pane .d-head > div:last-child .icon-btn'), save: '.pane [data-tour=save]',
      test: p.locator('.pane .d-foot .btn-ghost'), remove: '.pane .d-foot .icon-btn.danger', foot: '.pane .d-foot',
    })
  })

  if (dark) {
    await S.step('dark-ai', async () => {
      await p.locator('[data-tour=aiNav]').click()
      await p.locator('.ai-page .ai-item').first().waitFor()
      await S.sample('sampleTranslate')
      await S.shot('dark-ai', { aiAdd: '[data-tour=aiAdd]', settings: '[data-tour=settings]', list: '.ai-list' })
    })
    await S.close()
    return
  }

  const editorTargets = {
    recordButton: '.pane [data-tour=recordButton]', record: '.pane [data-tour=record]', name: '.pane .d-title',
    program: '.pane [data-tour=program]', save: '.pane [data-tour=save]', discard: '.pane [data-tour=discard]',
    actions: '.pane [data-tour=actions]', pane: '.board > .pane', edgeMode: '.pane [data-tour=edgeMode]',
    hold: S.field('trigger'), fireMode: S.field('fireMode'), hotbox: '.pane [data-tour=hotkey]', '?test': p.locator('.pane .d-foot .btn-ghost').filter({ hasText: S.exact('test') }),
  }

  let editorOk = false
  await S.step('new-empty', async () => {
    await p.locator('[data-tour=add]').click()
    await p.locator('.pane [data-tour=recordButton]').waitFor()
    editorOk = true
    await S.shot('new-empty', { ...editorTargets, draftRow: '.list .g-row.draft' })
  })

  let recorded = false
  if (editorOk) {
    await S.step('new-recording', async () => {
      await p.evaluate((s) => { window.__mockStroke = s }, N_STROKE)
      await p.locator('.pane [data-tour=recordButton]').click()
      // fake recorder: 61 points every 30 ms (~1.8 s); grab it at ~1 s with the live trail on screen
      await p.locator('.pane .hero.rec path.cv-live').waitFor({ timeout: 3000 })
      await sleep(700)
      await S.shot('new-recording', { record: '.pane [data-tour=record]', recordButton: '.pane [data-tour=recordButton]' }, { settle: 0, park: false })
    })
    await S.step('new-recorded', async () => {
      await p.locator('.pane .hero:not(.rec) .cv-main').waitFor({ timeout: 5000 })
      recorded = true
      await S.shot('new-recorded', editorTargets)
    })
  }

  let launchOk = false
  if (editorOk) {
    await S.step('new-launch', async () => {
      await p.locator('.pane [data-tour=program]').click()
      await p.locator('.pane [data-tour=choose]').waitFor()
      launchOk = true
      await p.locator('.pane [data-tour=choose]').scrollIntoViewIfNeeded()
      await S.shot('new-launch', { choose: '.pane [data-tour=choose]', program: '.pane [data-tour=program]', actions: '.pane [data-tour=actions]' })
    })
  }

  let picked = false
  if (launchOk) {
    await S.step('picker', async () => {
      await p.locator('.pane [data-tour=choose]').click()
      await p.locator('dialog.program-dialog .program-row').first().waitFor()
      await S.shot('picker', { search: 'dialog.program-dialog [data-tour=search]', dialog: 'dialog.program-dialog' }, { park: false })
    })
    await S.step('picker-search', async () => {
      await p.locator('dialog.program-dialog [data-tour=search]').fill(S.T('notepad'))
      const hit = p.locator('dialog.program-dialog .program-row').filter({ hasText: S.T('notepad') }).first()
      await hit.waitFor()
      await S.shot('picker-search', { result: hit, search: 'dialog.program-dialog [data-tour=search]', dialog: 'dialog.program-dialog' }, { park: false })
    })
    await S.step('picker-selected', async () => {
      const hit = p.locator('dialog.program-dialog .program-row').filter({ hasText: S.T('notepad') }).first()
      await hit.click()
      await p.locator('dialog.program-dialog .program-row[aria-pressed=true]').waitFor()
      await S.shot('picker-selected', { result: hit, confirm: 'dialog.program-dialog .dialog-foot .btn-primary', dialog: 'dialog.program-dialog' }, { park: false })
    })
    await S.step('new-picked', async () => {
      await p.locator('dialog.program-dialog .dialog-foot .btn-primary').click()
      await p.locator('dialog.program-dialog').waitFor({ state: 'detached' })
      await p.locator('.pane .program-selection').waitFor()
      await p.locator('.pane .d-title').fill(S.T('openNotepad'))
      await p.locator('.pane .d-title').blur()
      picked = true
      await S.shot('new-picked', { ...editorTargets, selection: '.pane .program-selection' })
    })
  }

  if (picked && recorded) {
    await S.step('saved', async () => {
      await p.locator('.pane [data-tour=save]').click()
      const row = S.row(S.T('openNotepad'))
      await row.waitFor()
      await p.locator('.list .g-row.draft').waitFor({ state: 'detached' })
      await row.scrollIntoViewIfNeeded()
      await S.shot('saved', { row, pane: '.board > .pane' }, { settle: 900 })
    })
  } else S.skip('saved', 'new gesture flow did not complete')

  // ---- screen-edge gesture
  await S.step('edge-new', async () => {
    await S.closeEditor()
    await p.locator('.main .list').evaluate((el) => el.scrollTo(0, 0))
    await p.locator('[data-tour=add]').click()
    await p.locator('.pane [data-tour=edgeMode]').click()
    await p.locator('.pane [data-tour=zone] [data-tour=zoneChoice]').first().waitFor()
    await S.shot('edge-new', {
      zone: '.pane [data-tour=zone]', edgeKind: '.pane [data-tour=edgeKind]', edgeMode: '.pane [data-tour=edgeMode]',
      zones: () => S.zones(),
    })
  })
  await S.step('edge-zone', async () => {
    // corner zones are circles clipped by the screen outline: click the middle of the visible quarter
    const z = (await S.zones())['zoneChoice-TopRight']
    await p.mouse.click(z.x + z.w / 2, z.y + z.h / 2)
    await p.locator('.pane [data-tour=zone] .szone.on').waitFor()
    await S.shot('edge-zone', {
      zone: '.pane [data-tour=zone]', edgeKind: '.pane [data-tour=edgeKind]', actions: '.pane [data-tour=actions]',
      zones: () => S.zones(),
      kinds: () => S.each('.pane [data-tour=edgeKind] .seg button', 'edgeKind', ['wheel', 'click', 'dwell']),
      wheelDir: S.field('gpWheelDirection'),
      dirs: () => S.eachIn(S.field('gpWheelDirection').locator('.seg button'), 'wheelDir', ['Up', 'Down']),
    })
  })

  await S.step('row-screenshot', async () => {
    await S.closeEditor()
    const row = S.row(S.T('screenshot'))
    await row.scrollIntoViewIfNeeded()
    await row.click()
    await p.locator('.pane [data-tour=zone]').waitFor()
    await S.shot('row-screenshot', { row, pane: '.board > .pane', zone: '.pane [data-tour=zone]', hotkey: '.pane [data-tour=hotkey]' })
  })

  await S.step('map', async () => {
    await S.closeEditor()
    await p.locator('[data-tour=viewSwitch] button').nth(1).click()
    await p.locator('.mapview').waitFor()
    await S.shot('map', { map: '.mapview', viewSwitch: '[data-tour=viewSwitch]', listButton: p.locator('[data-tour=viewSwitch] button').first() }, { settle: 900 })
  })

  await S.step('search', async () => {
    await p.locator('[data-tour=viewSwitch] button').first().click()
    await p.locator('.main .list').waitFor()
    await p.locator('[data-tour=searchBar] input').click()
    await p.locator('[data-tour=searchBar] input').fill(S.T('search'))
    await sleep(300)
    await S.shot('search', {
      searchBar: '[data-tour=searchBar]', list: '.main .list',
      rows: () => S.each('.list .g-row', 'row'),
    })
    await p.locator('[data-tour=searchBar] input').fill('')
    await p.locator('[data-tour=searchBar] input').blur()
  })

  for (const id of ['chrome', 'ps', 'game']) {
    await S.step(`prof-${id}`, async () => {
      const item = p.locator('.nv-kids .nv.kid:not(.add)').nth(profileIds.indexOf(id))
      await item.click()
      if (id === 'game') await p.locator('.main .banner').waitFor()
      else await p.locator('.list .g-row').first().waitFor()
      await S.shot(`prof-${id}`, {
        item, '?list': '.main .list', '?banner': '.main .banner', add: '[data-tour=add]',
        rows: () => S.each('.list .g-row', 'row'),
      })
    })
  }

  await S.step('add-profile', async () => {
    await S.gotoGlobal()
    await p.locator('[data-tour=addProfile]').click()
    await p.locator('dialog.profile-dialog').waitFor()
    await sleep(400)
    await S.shot('add-profile', { dialog: 'dialog.profile-dialog', close: 'dialog.profile-dialog .dialog-head .btn-icon' }, { park: false })
    await p.locator('dialog.profile-dialog .dialog-head .btn-icon').click()
    await p.locator('dialog.profile-dialog').waitFor({ state: 'detached' })
  })

  await S.step('ai', async () => {
    await p.locator('[data-tour=aiNav]').click()
    await p.locator('.ai-page .ai-item').first().waitFor()
    await S.sample('sampleTranslate')
    await S.shot('ai', {
      aiAdd: '[data-tour=aiAdd]', settings: '[data-tour=settings]', chip: '[data-tour=chip]', list: '.ai-list',
      items: () => S.each('.ai-list .ai-item', 'item', ['ai-tr', 'ai-pol', 'ai-mail', 'ai-sum']),
    })
  })
  await S.step('ai-mail', async () => {
    const item = p.locator('.ai-list .ai-item').filter({ hasText: S.T('formalMail') }).first()
    await item.click()
    await p.locator('.ai-edit [data-tour=name]').waitFor()
    await S.sample('sampleMail')
    await S.shot('ai-mail', { item, name: '.ai-edit [data-tour=name]', prompt: '.ai-edit [data-tour=prompt]', form: '.ai-edit .ai-form', bind: '.ai-edit [data-tour=bind]' })
  })
  await S.step('ai-service', async () => {
    await p.locator('[data-tour=settings]').click()
    await p.locator('[data-tour=service]').waitFor()
    await S.shot('ai-service', {
      service: '[data-tour=service]', model: '[data-tour=model]', tabs: '.sp-tabs nav', panel: '.sp-page',
      apiKey: '#s-ai-key', test: '.sp-actions .sp-test', save: '.sp-actions .btn-primary', tab: S.spTab('setTabAi'),
    })
  })

  // ---- settings tabs
  const tabs = [['trigger', 'tabTrigger'], ['trail', 'tabTrail'], ['hint', 'tabHint'], ['look', 'setTabLook'], ['ai', 'setTabAi'], ['general', 'setTabGeneral'], ['about', 'tabAbout']]
  for (const [id, key] of tabs) {
    await S.step(`settings-${id}`, async () => {
      if (!(await p.locator('.sp-tabs').count())) await p.locator('[data-tour=settingsNav]').click()
      const tab = p.locator('.sp-tabs .sp-tab').filter({ hasText: new RegExp(`^\\s*${escapeRe(S.L[key])}\\s*$`) }).first()
      await tab.click()
      await p.locator('.sp-tabs .sp-tab.on').filter({ hasText: S.L[key] }).waitFor()
      await S.shot(`settings-${id}`, {
        tabs: '.sp-tabs nav', panel: '.sp-page', tab,
        tabList: () => S.each('.sp-tabs .sp-tab', 'tab', tabs.map((x) => x[0])),
      }, { settle: 900 })
    })
  }

  // ---- skins
  const order = presetOrder()
  const swatch = (id) => p.locator('.sp-swatches .sp-swatch').nth(order.indexOf(id))
  /** Light / dark / system switch at the top of the look tab */
  const setMode = async (mode) => {
    const btn = p.locator('.sp-main .seg[role=radiogroup] button').nth(MODES.indexOf(mode))
    if ((await btn.getAttribute('aria-checked')) === 'true' || (await btn.isDisabled())) return
    await btn.click()
    await p.locator(`.sp-main .seg[role=radiogroup] button:nth-child(${MODES.indexOf(mode) + 1})[aria-checked=true]`).waitFor()
  }
  const lookTab = () => p.locator('.sp-tabs .sp-tab').filter({ hasText: new RegExp(`^\\s*${escapeRe(S.L.setTabLook)}\\s*$`) }).first()
  await S.step('skins', async () => {
    if (!(await p.locator('.sp-tabs').count())) await p.locator('[data-tour=settingsNav]').click()
    await lookTab().click()
    await p.locator('.sp-swatches .sp-swatch').first().waitFor()
    const gallery = p.locator('.sp-swatches')
    await gallery.scrollIntoViewIfNeeded()
    const boxes = {}
    for (const id of SKINS) boxes[`swatch-${id}`] = swatch(id)
    await S.shot('skins', { gallery, tabs: '.sp-tabs nav', panel: '.sp-page', default: swatch('default'), ...boxes }, { settle: 700 })
  })
  // backgrounds/effects are JS + CSS animations that respect reduced motion: turn motion on for the skin shots
  await p.emulateMedia({ reducedMotion: 'no-preference' })
  for (const id of SKINS) {
    await S.step(`skin-${id}-main`, async () => {
      if (!(await p.locator('.sp-swatches').count())) {
        await p.locator('[data-tour=settingsNav]').click()
        await lookTab().click()
      }
      const sw = swatch(id)
      await sw.scrollIntoViewIfNeeded()
      await sw.click()
      await S.park()
      await setMode(SKIN_MODE[id] ?? 'system')
      await p.locator('.sp-swatches .sp-swatch.on').nth(0).waitFor()
      if ((await sw.getAttribute('aria-pressed')) !== 'true') throw new Error(`skin ${id} did not apply`)
      await S.park()
      await p.locator('[data-tour=navGestures]').click()
      await p.locator('.list .g-row').first().waitFor()
      await S.shot(`skin-${id}-main`, {
        add: '[data-tour=add]', firstRow: '.list .g-row', settingsNav: '[data-tour=settingsNav]',
      }, { settle: 1500, animations: 'allow' })
      await p.locator('[data-tour=settingsNav]').click()
      await p.locator('.sp-swatches').waitFor()
    })
  }
  await S.step('skin-restore', async () => {
    const sw = swatch('default')
    await sw.scrollIntoViewIfNeeded()
    await sw.click()
    await setMode('system')
    await S.park()
  })
  await p.emulateMedia({ reducedMotion: 'reduce' })

  await S.step('help', async () => {
    await p.locator('[data-tour=helpNav]').click()
    await p.locator('.help-page .help-tutorial button').waitFor()
    await S.shot('help', { tutorial: '.help-page .help-tutorial button', card: '.help-page .help-tutorial', helpNav: '[data-tour=helpNav]' })
  })

  await S.close()
}

async function onboardingFlow(browser, S) {
  // welcome: real animation, then freeze the looping demo at the moment the N is complete and the chip is up
  const p = await S.open(browser, { onboarding: ONB_NEW, reducedMotion: 'no-preference' })
  await S.step('welcome', async () => {
    const start = p.locator('.ob-welcome .ob-w-foot .btn-primary')
    await start.waitFor()
    await S.park()
    await sleep(2800)
    // ob-ink / ob-cursor / ob-fired: 3.6 s loop after a 0.5 s delay; ink done at 45 %, chip in at 52 %,
    // cursor fades from 45 % to 60 %. 54 % keeps the N complete, the chip fully in and the cursor on the end.
    await p.evaluate(() => {
      for (const a of document.getAnimations()) {
        const name = a.animationName || ''
        if (['ob-ink', 'ob-cursor', 'ob-fired'].includes(name)) {
          a.pause()
          a.currentTime = 500 + 0.54 * 3600
        } else if (a.playState === 'running') a.finish?.()
      }
    })
    await S.shot('welcome', { start, later: '.ob-welcome .ob-w-foot .btn-ghost', card: '.ob-welcome .ob-w-card', chip: '.ob-w-fired' }, { settle: 300, animations: 'allow' })
  })

  await S.step('tour-1', async () => {
    await p.locator('.ob-welcome .ob-w-foot .btn-primary').click()
    await p.locator('.ob-welcome').waitFor({ state: 'detached' })
    for (let i = 1; i <= 3; i++) {
      const note = p.locator('.coach-note')
      await note.waitFor()
      await sleep(900)
      const next = p.locator('.coach-note button.primary')
      await S.shot(`tour-${i}`, { note, next, '?ring': '.coach-ring' }, { settle: 300 })
      if (i < 3) {
        const before = await note.innerText()
        if (!(await next.count())) throw new Error(`tour step ${i} has no Next button`)
        await next.click()
        await p.waitForFunction((b) => document.querySelector('.coach-note')?.innerText !== b, before, { timeout: 5000 })
      }
    }
  })
  await S.close()

  const p2 = await S.open(browser, { onboarding: ONB_HUB, reducedMotion: 'no-preference' })
  await S.step('tour-hub', async () => {
    const note = p2.locator('.coach-note')
    await note.waitFor()
    await sleep(1200)
    await S.shot('tour-hub', {
      note, chapters: '.coach-chapters',
      items: () => S.each('.coach-chapters > *', 'chapter', ['intro', 'basic', 'edge', 'ai', 'more']),
    }, { settle: 300 })
  })
  await S.close()
}

/**
 * Extra states for the per-page feature tutorials (content/tutorials/*.json). Runs in its own context so the
 * gestures, AI actions and profiles it creates don't leak into the main-flow states.
 */
async function tutorialFlow(browser, S) {
  const p = await S.open(browser)
  const T = S.T
  await p.locator('.list .g-row').first().waitFor()

  const pane = '.board > .pane'
  const editor = {
    pane, name: '.pane .d-title', save: '.pane [data-tour=save]', actions: '.pane [data-tour=actions]',
    '?record': '.pane [data-tour=record]', '?recordButton': '.pane [data-tour=recordButton]', hotbox: '.pane [data-tour=hotkey]',
    '?test': p.locator('.pane .d-foot .btn-ghost').filter({ hasText: S.exact('test') }),
  }
  const holdT = () => ({ hold: S.field('trigger'), holds: () => S.eachIn(S.field('trigger').locator('.seg button'), 'hold', ['Right', 'Middle', 'X1', 'X2']) })
  const fireT = () => ({ fireMode: S.field('fireMode'), fires: () => S.eachIn(S.field('fireMode').locator('.seg button'), 'fire', ['OnRelease', 'Immediate']) })
  const modesT = () => ({ modes: '.pane .sec-h .seg', allModes: () => S.eachIn(p.locator('.pane .sec-h .seg button'), 'mode', ['draw', 'edge', 'hot']) })
  /** HotkeyRecorder inside the hotkey box under the trigger canvas */
  const hotT = () => ({
    hotbox: '.pane [data-tour=hotkey]', hotkeyBox: '.pane [data-tour=hotkey] .hotkey-box',
    recordKeys: '.pane [data-tour=hotkey] .hotkey > .btn-outline', '?clearKeys': '.pane [data-tour=hotkey] .hotkey > .btn-icon',
  })
  /** HotkeyRecorder of the Send keys action */
  const keysT = () => ({
    keysField: p.locator('.pane .cfg .field').filter({ has: p.locator('.hotkey') }), keysBox: '.pane .cfg .hotkey-box',
    recordKeys: '.pane .cfg .hotkey > .btn-outline', '?clearKeys': '.pane .cfg .hotkey > .btn-icon',
  })
  const paneBottom = () => p.locator('.pane .d-body').evaluate((el) => el.scrollTo(0, el.scrollHeight))
  const scrollTo = (sel) => (typeof sel === 'string' ? p.locator(sel).first() : sel).scrollIntoViewIfNeeded()
  const gotoGestures = async () => {
    if (!(await p.locator('.board:not([hidden])').count())) await p.locator('[data-tour=navGestures]').click()
    await p.locator('.list .g-row').first().waitFor()
  }
  const newGesture = async () => {
    await gotoGestures()
    await S.closeEditor()
    await p.locator('.main .list').evaluate((el) => el.scrollTo(0, 0))
    await p.locator('[data-tour=add]').click()
    await p.locator('.pane [data-tour=recordButton]').waitFor()
  }
  const recordStroke = async () => {
    await S.fake({ wheel: null })
    await p.evaluate((s) => { window.__mockStroke = s }, N_STROKE)
    await p.locator('.pane [data-tour=recordButton]').click()
    await p.locator('.pane .hero:not(.rec) .cv-main').waitFor({ timeout: 5000 })
  }
  const setName = async (key) => {
    await p.locator('.pane .d-title').fill(T(key))
    await p.locator('.pane .d-title').blur()
  }
  /** Record a hotkey with a recorder button; the fake keyboard hook "presses" keys */
  const recordKeys = async (button, keys, box) => {
    await S.fake({ keys, mods: keys.filter((k) => ['Ctrl', 'Alt', 'Shift', 'Win'].includes(k)).map((k) => k.toLowerCase()) })
    await p.locator(button).click()
    await p.locator(`${box}:not(.live)`).filter({ hasText: keys.at(-1) }).waitFor()
    await S.fake({ keys: null })
  }
  const settings = async (tabKey) => {
    if (!(await p.locator('.sp-tabs').count())) await p.locator('[data-tour=settingsNav]').click()
    const tab = S.spTab(tabKey)
    await tab.click()
    await p.locator('.sp-tabs .sp-tab.on').filter({ hasText: S.exact(tabKey) }).waitFor()
    return { tabs: '.sp-tabs nav', panel: '.sp-page', tab, settingsNav: '[data-tour=settingsNav]' }
  }

  /* ---------------- interface / import & export ---------------- */
  const ioMore = p.locator('.toolbar > div > .btn-icon')
  await S.step('io-menu', async () => {
    await ioMore.click()
    const items = p.locator('.toolbar .menu button')
    await items.first().waitFor()
    await S.shot('io-menu', {
      ioMore, menu: '.toolbar .menu', add: '[data-tour=add]',
      items: () => S.eachIn(items, 'menu', ['import', 'export', 'folder']),
    }, { park: false })
  })
  await S.step('io-export', async () => {
    await p.locator('.toolbar .menu button').nth(1).click()
    await p.locator('.io-dialog').waitFor()
    await S.shot('io-export', {
      dialog: '.io-dialog', tabExport: '.io-tabs button >> nth=0', tabImport: '.io-tabs button >> nth=1',
      profiles: '.io-dialog .io-list >> nth=0', selectAll: '.io-dialog .io-link', extras: '.io-dialog .io-list >> nth=1',
      aiCheck: '.io-dialog .io-list >> nth=1 >> label.check >> nth=0', settingsCheck: '.io-dialog .io-list >> nth=1 >> label.check >> nth=1',
      exportButton: '.io-dialog .dialog-foot .btn-primary', cancel: '.io-dialog .dialog-foot .btn-outline',
    }, { park: false })
  })
  await S.step('io-import-empty', async () => {
    await p.locator('.io-tabs button').nth(1).click()
    await p.locator('.io-dialog .io-drop').waitFor()
    await S.shot('io-import-empty', {
      dialog: '.io-dialog', tabImport: '.io-tabs button >> nth=1', pickFile: '.io-dialog .io-drop',
      importButton: '.io-dialog .dialog-foot .btn-primary',
    }, { park: false })
  })
  await S.step('io-import', async () => {
    const report = (o) => ({
      added_profiles: 1, added_gestures: 6, replaced_gestures: 2, skipped_gestures: 0, added_ai: 1, replaced_ai: 1,
      settings: false, conflicts: [`Global / ${T('closeTab')}`, `Chrome / ${T('reload')}`], cleared_hotkeys: [], unsupported: 0, ...o,
    })
    const preview = (o) => ({
      file_name: 'NextGestures-2026-11-26.toml', meta: { app_version: '1.9.0', exported_at: '2026-11-26 09:30', settings: false },
      profiles: 3, gestures: 14, ai_actions: 2, has_settings: false, report: report(o),
    })
    await S.fake({
      importPath: 'C:\\Users\\demo\\Downloads\\NextGestures-2026-11-26.toml',
      preview: {
        overwrite: preview({}),
        keep: preview({ replaced_gestures: 0, skipped_gestures: 2, replaced_ai: 0 }),
        replace: preview({ added_profiles: 3, added_gestures: 14, replaced_gestures: 0, added_ai: 2, replaced_ai: 0, conflicts: [] }),
      },
    })
    await p.locator('.io-dialog .io-drop').click()
    await p.locator('.io-dialog .io-stats').waitFor()
    await S.shot('io-import', {
      dialog: '.io-dialog', file: '.io-dialog .io-file', stats: '.io-dialog .io-stats', modes: '.io-dialog .opts',
      allModes: () => S.eachIn(p.locator('.io-dialog .opts .opt'), 'mode', ['overwrite', 'keep', 'replace']),
      result: '.io-dialog .io-info, .io-dialog .io-warn', importButton: '.io-dialog .dialog-foot .btn-primary',
    }, { park: false })
    await p.locator('.io-dialog .dialog-foot .btn-outline').click()
    await p.locator('.io-dialog').waitFor({ state: 'detached' })
  })

  /* ---------------- middle button ---------------- */
  await S.step('trig-buttons', async () => {
    const base = await settings('tabTrigger')
    const row = S.spRow('triggerButtons')
    await S.shot('trig-buttons', {
      ...base, triggerButtons: row, chips: '.sp-chips',
      allChips: () => S.eachIn(p.locator('.sp-chips button'), 'chip', ['Right', 'Middle', 'X1', 'X2']),
      mouse: '.sp-preview', moveRow: S.spRow('setMove'), matchRow: S.spRow('setMatch'),
    }, { settle: 900 })
  })
  await S.step('trig-middle', async () => {
    await newGesture()
    await recordStroke()
    await S.field('trigger').locator('.seg button').nth(1).click()
    await S.field('trigger').locator('.seg button:nth-child(2).on').waitFor()
    await S.shot('trig-middle', { ...editor, ...holdT(), ...fireT(), ...modesT() })
  })
  await S.step('trig-middle-ready', async () => {
    await setName('midName')
    await S.tile('tileHotkey').click()
    await recordKeys('.pane .cfg .hotkey > .btn-outline', ['F5'], '.pane .cfg .hotkey-box')
    await scrollTo('.pane .cfg')
    await S.shot('trig-middle-ready', { ...editor, ...keysT(), tile: S.tile('tileHotkey') })
  })

  /* ---------------- Send keys action + timing ---------------- */
  await S.step('act-hotkey', async () => {
    await newGesture()
    await recordStroke()
    await setName('closeCurrent')
    await S.tile('tileHotkey').click()
    await p.locator('.pane .cfg .hotkey').waitFor()
    await scrollTo('.pane .cfg')
    await S.shot('act-hotkey', { ...editor, ...keysT(), tile: S.tile('tileHotkey') })
  })
  await S.step('act-hotkey-rec', async () => {
    await S.fake({ keys: 'hold', mods: ['ctrl'] })
    await p.locator('.pane .cfg .hotkey > .btn-outline').click()
    await p.locator('.pane .cfg .hotkey-box.live .tag.blue').waitFor()
    await S.shot('act-hotkey-rec', { ...editor, ...keysT(), tile: S.tile('tileHotkey') })
    await p.locator('.pane .cfg .hotkey > .btn-outline').click() // cancel
    await p.locator('.pane .cfg .hotkey-box:not(.live)').waitFor()
  })
  await S.step('act-hotkey-set', async () => {
    await recordKeys('.pane .cfg .hotkey > .btn-outline', ['Ctrl', 'W'], '.pane .cfg .hotkey-box')
    await scrollTo('.pane .cfg')
    await S.shot('act-hotkey-set', { ...editor, ...keysT(), tile: S.tile('tileHotkey') })
  })
  await S.step('tim-release', async () => {
    await scrollTo(S.field('fireMode'))
    await S.shot('tim-release', { ...editor, ...holdT(), ...fireT() })
  })
  await S.step('tim-immediate', async () => {
    await S.field('fireMode').locator('.seg button').nth(1).click()
    await S.field('fireMode').locator('.seg button.on').nth(0).filter({ hasText: S.exact('immediateShort') }).waitFor()
    await S.shot('tim-immediate', { ...editor, ...holdT(), ...fireT() })
  })
  await S.step('tim-saved', async () => {
    await p.locator('.pane [data-tour=save]').click()
    const row = S.row(T('closeCurrent'))
    await row.waitFor()
    await p.locator('.list .g-row.draft').waitFor({ state: 'detached' })
    await row.scrollIntoViewIfNeeded()
    await S.shot('tim-saved', { row, pane, '?verify': '.pane .verify, .pane [class*=verify]', ...fireT() }, { settle: 900 })
  })

  /* ---------------- hotkey trigger ---------------- */
  await S.step('trig-hot', async () => {
    await newGesture()
    await p.locator('.pane .sec-h .seg button').nth(2).click()
    await p.locator('.pane .hero.mode-hot').waitFor()
    await S.shot('trig-hot', { ...editor, ...modesT(), ...hotT() })
  })
  await S.step('trig-hot-rec', async () => {
    await S.fake({ keys: 'hold', mods: [] })
    await p.locator('.pane [data-tour=hotkey] .hotkey > .btn-outline').click()
    await p.locator('.pane [data-tour=hotkey] .hotkey-box.live').waitFor()
    await S.shot('trig-hot-rec', { ...editor, ...modesT(), ...hotT() })
    await p.locator('.pane [data-tour=hotkey] .hotkey > .btn-outline').click()
    await p.locator('.pane [data-tour=hotkey] .hotkey-box:not(.live)').waitFor()
  })
  await S.step('trig-hot-set', async () => {
    await recordKeys('.pane [data-tour=hotkey] .hotkey > .btn-outline', ['F2'], '.pane [data-tour=hotkey] .hotkey-box')
    await setName('hotShot')
    await S.tile('tileScreenshot').click()
    await p.locator('.pane .hero.mode-hot .caps').waitFor()
    await S.shot('trig-hot-set', { ...editor, ...modesT(), ...hotT(), caps: '.pane .hero .caps', tile: S.tile('tileScreenshot') })
  })
  await S.step('trig-hot-saved', async () => {
    await p.locator('.pane [data-tour=save]').click()
    const row = S.row(T('hotShot'))
    await row.waitFor()
    await p.locator('.list .g-row.draft').waitFor({ state: 'detached' })
    await row.scrollIntoViewIfNeeded()
    await S.shot('trig-hot-saved', { row, glyph: row.locator('.glyph'), pane }, { settle: 900 })
  })

  /* ---------------- wheel trigger ---------------- */
  await S.step('trig-wheel', async () => {
    await newGesture()
    await setName('wheelName')
    await S.fake({ wheel: ['Up'] })
    await p.locator('.pane [data-tour=recordButton]').click()
    await S.field('gpExtra').waitFor({ timeout: 5000 })
    await S.fake({ wheel: null })
    await S.shot('trig-wheel', { ...editor, ...holdT(), ...fireT(), extra: S.field('gpExtra') })
  })

  /* ---------------- screen edge: dwell ---------------- */
  await S.step('edge-dwell', async () => {
    await newGesture()
    await setName('edgeName')
    await p.locator('.pane [data-tour=edgeMode]').click()
    await p.locator('.pane [data-tour=zone] [data-tour=zoneChoice]').first().waitFor()
    const z = (await S.zones())['zoneChoice-TopRight']
    await p.mouse.click(z.x + z.w / 2, z.y + z.h / 2)
    await p.locator('.pane [data-tour=zone] .szone.on').waitFor()
    await p.locator('.pane [data-tour=edgeKind] .seg button').nth(2).click()
    await S.field('dwellMs').waitFor()
    await S.shot('edge-dwell', {
      ...editor, zone: '.pane [data-tour=zone]', edgeKind: '.pane [data-tour=edgeKind]', edgeMode: '.pane [data-tour=edgeMode]',
      zones: () => S.zones(), kinds: () => S.each('.pane [data-tour=edgeKind] .seg button', 'edgeKind', ['wheel', 'click', 'dwell']),
      dwell: S.field('dwellMs'), dwellInput: S.field('dwellMs').locator('input'), area: S.field('gpTriggerZone'),
    })
  })

  /* ---------------- screenshot / record / pin ---------------- */
  await S.step('act-shot', async () => {
    await newGesture()
    await recordStroke()
    await S.tile('tileScreenshot').click()
    await p.locator('.pane .cfg .field-note').waitFor()
    await S.shot('act-shot', { ...editor, ...fireT(), ...hotT(), tile: S.tile('tileScreenshot'), note: '.pane .cfg .field-note' })
  })
  await S.step('act-shot-key', async () => {
    await recordKeys('.pane [data-tour=hotkey] .hotkey > .btn-outline', ['F1'], '.pane [data-tour=hotkey] .hotkey-box')
    await scrollTo('.pane [data-tour=hotkey]')
    await S.shot('act-shot-key', { ...editor, ...fireT(), ...hotT(), tile: S.tile('tileScreenshot') })
  })
  await S.step('act-record', async () => {
    await newGesture()
    await recordStroke()
    await S.tile('tileRecordRegion').click()
    await p.locator('.pane .cfg .field-note').waitFor()
    await S.shot('act-record', { ...editor, ...fireT(), ...hotT(), tile: S.tile('tileRecordRegion'), note: '.pane .cfg .field-note' })
  })
  await S.step('row-pin', async () => {
    await S.closeEditor()
    const pin = p.locator('.list .g-row').filter({ has: p.locator('.g-name b', { hasText: new RegExp(`^${escapeRe(TEXT_PIN[S.lang])}$`) }) }).first()
    await pin.scrollIntoViewIfNeeded()
    await pin.click()
    await p.locator('.pane .cfg .field-note').waitFor()
    await S.shot('row-pin', { ...editor, ...hotT(), row: pin, tile: S.tile('tilePin'), note: '.pane .cfg .field-note', hero: '.pane .hero' })
  })
  await S.step('row-pin-note', async () => {
    await p.locator('.pane .cfg .field-note').evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await S.shot('row-pin-note', { ...editor, tile: S.tile('tilePin'), note: '.pane .cfg .field-note' })
  })

  /* ---------------- open URL ---------------- */
  await S.step('act-url', async () => {
    await newGesture()
    await recordStroke()
    await S.tile('tileOpenUrl').click()
    await p.locator('#action-url').waitFor()
    await scrollTo('.pane .cfg')
    await S.shot('act-url', { ...editor, tile: S.tile('tileOpenUrl'), url: '#action-url', urlField: p.locator('.pane .cfg .field').filter({ has: p.locator('#action-url') }) })
  })
  await S.step('act-url-set', async () => {
    await setName('bing')
    await p.locator('#action-url').click()
    await p.locator('#action-url').fill('https://www.bing.com/search?q={selection}')
    await p.locator('#action-url').blur()
    await scrollTo('.pane .cfg')
    await S.shot('act-url-set', { ...editor, tile: S.tile('tileOpenUrl'), url: '#action-url', urlField: p.locator('.pane .cfg .field').filter({ has: p.locator('#action-url') }) })
  })

  /* ---------------- HTTP request ---------------- */
  const httpT = () => ({
    ...editor, tile: S.tile('tileHttpRequest'), method: '.pane .http-url-row select', url: '#http-url', urlRow: '.pane .http-url-row',
    curl: '.pane .http-curl summary', httpTabs: '.pane .http-tabs', panel: '.pane .http-panel',
    tabs: () => S.eachIn(p.locator('.pane .http-tabs button'), 'tab', ['headers', 'body', 'response']),
  })
  await S.step('act-http', async () => {
    await newGesture()
    await recordStroke()
    await S.tile('tileHttpRequest').click()
    await p.locator('#http-url').waitFor()
    await scrollTo('.pane .http-panel')
    await S.shot('act-http', httpT())
  })
  await S.step('act-http-url', async () => {
    await setName('httpName')
    await p.locator('#http-url').click()
    await p.locator('#http-url').fill(HTTP_DEMO.url)
    await p.locator('#http-url').blur()
    await scrollTo('.pane .http-panel')
    await S.shot('act-http-url', httpT())
  })
  await S.step('act-http-headers', async () => {
    await p.locator('.pane .http-panel .btn-outline').click()
    const cells = p.locator('.pane .http-headers input')
    await cells.nth(1).waitFor()
    await cells.nth(0).fill(HTTP_DEMO.header[0])
    await cells.nth(1).fill(HTTP_DEMO.header[1])
    await cells.nth(1).blur()
    await scrollTo('.pane .http-panel')
    await S.shot('act-http-headers', {
      ...httpT(), addHeader: '.pane .http-panel > .btn-outline', headers: '.pane .http-headers',
      headerName: cells.nth(0), headerValue: cells.nth(1),
    })
  })
  await S.step('act-http-body', async () => {
    await p.locator('.pane .http-tabs button').nth(1).click()
    const body = p.locator('.pane .http-panel textarea')
    await body.fill(HTTP_DEMO.body)
    await body.blur()
    await scrollTo('.pane .http-panel')
    await S.shot('act-http-body', { ...httpT(), body })
  })
  await S.step('act-http-resp', async () => {
    await p.locator('.pane .http-tabs button').nth(2).click()
    await p.locator('.pane .http-radio').first().waitFor()
    await scrollTo('.pane .http-panel')
    await S.shot('act-http-resp', { ...httpT(), resp: () => S.eachIn(p.locator('.pane .http-radio'), 'resp', ['notice', 'popup', 'copy']) })
  })

  /* ---------------- key sequence ---------------- */
  const seqT = () => ({
    ...editor, tile: S.tile('tileKeySequence'), seqBox: '.pane .sequence-box', seqRecord: '.pane .sequence-buttons > button >> nth=0',
    seqTest: '.pane .sequence-buttons > button >> nth=1', '?seqClear': '.pane .sequence-buttons > .btn-icon',
  })
  await S.step('act-seq', async () => {
    await newGesture()
    await recordStroke()
    await setName('seqName')
    await S.tile('tileKeySequence').click()
    await p.locator('.pane .sequence-box').waitFor()
    await paneBottom()
    await S.shot('act-seq', seqT())
  })
  await S.step('act-seq-rec', async () => {
    await S.fake({ seq: KEY_SEQ })
    await p.locator('.pane .sequence-buttons > button').first().click()
    await p.locator('.pane .sequence-list li').nth(KEY_SEQ.length - 1).waitFor()
    await paneBottom()
    await S.shot('act-seq-rec', seqT())
  })
  await S.step('act-seq-set', async () => {
    await p.locator('.pane .sequence-buttons > button').first().click()
    await p.locator('.pane .sequence-box:not(.live)').waitFor()
    await p.locator('.pane .sequence-buttons > .btn-icon').waitFor()
    await paneBottom()
    await S.shot('act-seq-set', seqT())
  })
  await S.step('act-seq-test', async () => {
    await p.locator('.pane .sequence-buttons > button').nth(1).click()
    await p.locator('.pane .key-sequence .field-note').waitFor()
    await paneBottom()
    await S.shot('act-seq-test', { ...seqT(), testHint: '.pane .key-sequence .field-note' }, { settle: 150 })
    await sleep(3200)
  })

  /* ---------------- AI ---------------- */
  await S.step('ai-polish', async () => {
    await S.closeEditor()
    await p.locator('[data-tour=aiNav]').click()
    await p.locator('.ai-page .ai-item').first().waitFor()
    const item = p.locator('.ai-list .ai-item').nth(1)
    await item.click()
    await p.locator('.ai-edit .ai-notes').waitFor()
    await S.sample('sampleMail')
    await S.shot('ai-polish', {
      item, name: '.ai-edit [data-tour=name]', prompt: '.ai-edit [data-tour=prompt]', form: '.ai-edit .ai-form',
      resultMode: '.ai-edit .ai-seg', modes: () => S.eachIn(p.locator('.ai-edit .ai-seg button'), 'mode', ['bubble', 'replace']),
      notes: '.ai-edit .ai-notes', list: '.ai-list', items: () => S.each('.ai-list .ai-item', 'item', ['ai-tr', 'ai-pol', 'ai-mail', 'ai-sum']),
      preview: '.ai-edit .ai-preview',
    })
  })
  await S.step('ai-service-ok', async () => {
    await p.locator('[data-tour=settings]').click()
    await p.locator('[data-tour=service]').waitFor()
    await p.locator('.sp-actions .sp-test').click()
    await p.locator('.sp-check.ok').waitFor()
    await S.shot('ai-service-ok', {
      service: '[data-tour=service]', apiKey: '#s-ai-key', model: '[data-tour=model]', test: '.sp-actions .sp-test',
      save: '.sp-actions .btn-primary', result: '.sp-check', panel: '.sp-page', tab: S.spTab('setTabAi'),
    })
  })
  await S.step('ai-bound', async () => {
    await p.locator('[data-tour=aiNav]').click()
    const item = p.locator('.ai-list .ai-item').filter({ hasText: T('formalMail') }).first()
    await item.click()
    await p.locator('.ai-edit [data-tour=bind]').click()
    await p.locator('.pane [data-tour=recordButton]').waitFor()
    await S.shot('ai-bound', { ...editor, ...fireT(), ...hotT(), draftRow: '.list .g-row.draft' })
  })
  await S.step('ai-bound-tile', async () => {
    const tile = p.locator('.pane .atile.on')
    await tile.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await S.shot('ai-bound-tile', { ...editor, tile, aiGroup: p.locator('.pane .agrp').filter({ has: p.locator('.atile.on') }), draftRow: '.list .g-row.draft' })
  })
  await S.step('ai-custom-new', async () => {
    await S.closeEditor()
    await p.locator('[data-tour=aiNav]').click()
    await p.locator('.ai-page .ai-item').first().waitFor()
    await p.locator('[data-tour=aiAdd]').click()
    await p.locator('.ai-list .ai-item').nth(4).waitFor()
    await S.shot('ai-custom-new', {
      aiAdd: '[data-tour=aiAdd]', item: '.ai-list .ai-item >> nth=4', name: '.ai-edit [data-tour=name]',
      icons: '.ai-edit .ai-icon-field', iconMore: '.ai-edit .ai-icons > .ai-ico >> nth=-1',
      prompt: '.ai-edit [data-tour=prompt]', insert: '.ai-edit .ai-row .btn-outline', resultMode: '.ai-edit .ai-seg',
      save: '.ai-edit .ai-foot .btn-primary', bind: '.ai-edit [data-tour=bind]', form: '.ai-edit .ai-form',
    })
  })
  const aiT = () => ({
    item: '.ai-list .ai-item >> nth=4', name: '.ai-edit [data-tour=name]', icons: '.ai-edit .ai-icon-field',
    icon: '.ai-edit .ai-ico[title=Code]', prompt: '.ai-edit [data-tour=prompt]', insert: '.ai-edit .ai-row .btn-outline',
    resultMode: '.ai-edit .ai-seg', modes: () => S.eachIn(p.locator('.ai-edit .ai-seg button'), 'mode', ['bubble', 'replace']),
    preview: '.ai-edit .ai-preview', sample: '#ai-sample', final: '.ai-edit .ai-bubble',
    save: '.ai-edit .ai-foot .btn-primary', bind: '.ai-edit [data-tour=bind]', form: '.ai-edit .ai-form', list: '.ai-list',
  })
  await S.step('ai-custom-name', async () => {
    await p.locator('.ai-edit [data-tour=name]').fill(T('aiName'))
    await p.locator('.ai-edit .ai-ico[title=Code]').click()
    await S.shot('ai-custom-name', aiT())
  })
  await S.step('ai-custom-prompt', async () => {
    const prompt = p.locator('.ai-edit [data-tour=prompt]')
    await prompt.fill(T('aiPrompt'))
    await prompt.press('Control+End')
    await p.locator('.ai-edit .ai-row .btn-outline').click()
    await p.waitForFunction(() => document.querySelector('#custom-prompt')?.value.includes('{{selection}}'))
    await p.locator('#ai-sample').fill(CODE_SAMPLE)
    await p.locator('#ai-sample').blur()
    await S.shot('ai-custom-prompt', aiT())
  })
  await S.step('ai-custom-saved', async () => {
    await p.locator('.ai-edit .ai-foot .btn-primary').click()
    await p.locator('.ai-edit .ai-foot .btn-primary[disabled]').waitFor()
    await S.shot('ai-custom-saved', aiT())
  })

  /* ---------------- appearance ---------------- */
  await S.step('set-trail', async () => {
    const base = await settings('tabTrail')
    await S.shot('set-trail', {
      ...base, quiet: S.spRow('setQuiet'), showTrail: S.spRow('showTrail'), trailColor: S.spRow('trailColor'),
      missColor: S.spRow('missColor'), trailWidth: S.spRow('trailWidth'), glowColor: S.spRow('glowColor'), glowBlur: S.spRow('glowBlur'),
      preview: '.sp-preview', palette: S.spRow('trailColor').locator('.sp-palette'),
    }, { settle: 900 })
  })
  await S.step('set-trail-color', async () => {
    const sw = S.spRow('trailColor').locator('.sp-palette button').nth(0)
    await sw.click()
    await sleep(500)
    await S.shot('set-trail-color', {
      tabs: '.sp-tabs nav', panel: '.sp-page', trailColor: S.spRow('trailColor'), swatch: sw,
      palette: S.spRow('trailColor').locator('.sp-palette'), preview: '.sp-preview', saved: '.sp-saved',
    }, { settle: 900 })
  })
  await S.step('set-hint', async () => {
    const base = await settings('tabHint')
    await S.shot('set-hint', {
      ...base, topmost: S.spRow('setHintTopmost'), fontSize: S.spRow('setFontSize'), hintColor: S.spRow('hintColor'),
      hintX: S.spRow('setHintX'), hintY: S.spRow('setHintY'), preview: '.sp-preview',
    }, { settle: 900 })
  })

  /* ---------------- general: toggle hotkey, autostart; about ---------------- */
  await S.step('set-general', async () => {
    const base = await settings('setTabGeneral')
    await S.shot('set-general', {
      ...base, autostart: S.spRow('autostart'), autostartSwitch: S.spRow('autostart').locator('.sp-sw'),
      toggleHotkey: S.spRow('toggleHotkey'), recordKeys: S.spRow('toggleHotkey').locator('.hotkey > .btn-outline'),
      configPath: S.spRow('configPath'),
    }, { settle: 900 })
  })
  await S.step('set-general-hotkey', async () => {
    await recordKeys('.sp-row .hotkey > .btn-outline', ['Ctrl', 'Alt', 'G'], '.sp-row .hotkey-box')
    await S.shot('set-general-hotkey', {
      tabs: '.sp-tabs nav', panel: '.sp-page', toggleHotkey: S.spRow('toggleHotkey'), keysBox: '.sp-row .hotkey-box',
      recordKeys: S.spRow('toggleHotkey').locator('.hotkey > .btn-outline'), clearKeys: S.spRow('toggleHotkey').locator('.hotkey > .btn-icon'),
      saved: '.sp-saved',
    }, { settle: 900 })
  })
  await S.step('set-about', async () => {
    const base = await settings('tabAbout')
    await S.shot('set-about', {
      ...base, card: '.sp-about', check: '.sp-about .btn-outline, .sp-about .btn-primary',
      notes: p.locator('.sp-page .sp-row').nth(0), docs: p.locator('.sp-page .sp-row').nth(1),
    }, { settle: 900 })
  })

  /* ---------------- skins ---------------- */
  await S.step('skins-top', async () => {
    const base = await settings('setTabLook')
    await p.locator('.sp-swatches .sp-swatch').first().waitFor()
    await p.locator('.sp-body').evaluate((el) => el.scrollTo(0, 0))
    await S.shot('skins-top', {
      ...base, mode: S.spRow('setModeTitle'), modes: () => S.eachIn(S.spRow('setModeTitle').locator('.seg button'), 'mode', MODES),
      enable: S.spRow('setSkinEnable'), enableSwitch: S.spRow('setSkinEnable').locator('.sp-sw'), gallery: '.sp-swatches',
      default: '.sp-swatches .sp-swatch >> nth=0', status: '.sp-swatch-status',
    }, { settle: 900 })
  })
  await S.step('skins-mine', async () => {
    const add = p.locator('.sp-skin-add')
    await p.locator('.sp-skins').scrollIntoViewIfNeeded()
    await S.spRow('setSkinDir').scrollIntoViewIfNeeded()
    await S.shot('skins-mine', {
      tabs: '.sp-tabs nav', panel: '.sp-page', mine: '.sp-skins', aiDesign: add, skinDir: S.spRow('setSkinDir'),
      openFolder: S.spRow('setSkinDir').locator('.btn-outline'), cards: () => S.each('.sp-skins .sp-skin', 'skin'),
    }, { settle: 900 })
  })
  await S.step('skins-ai', async () => {
    await p.locator('.sp-skin-add').click()
    const chip = p.locator('.sp-ai .sp-chips button').first()
    await chip.click()
    await p.locator('.sp-ai').scrollIntoViewIfNeeded()
    await S.shot('skins-ai', {
      tabs: '.sp-tabs nav', panel: '.sp-page', aiPanel: '.sp-ai', style: '.sp-ai textarea', chips: '.sp-ai .sp-chips',
      chip, copy: '.sp-ai-head .btn-primary',
    }, { settle: 900 })
  })

  /* ---------------- feedback (help page) ---------------- */
  await S.step('fb', async () => {
    await S.fake({ chat: [] })
    await p.locator('[data-tour=helpNav]').click()
    const card = p.locator('.ha-card.author')
    await card.waitFor()
    await S.shot('fb-help', { helpNav: '[data-tour=helpNav]', author: card, cards: '.ha-cards' })
    await card.click()
    await p.locator('.fb #fb-name').waitFor()
    await p.locator('.fb .fb-empty').waitFor()
    await S.shot('fb', {
      helpNav: '[data-tour=helpNav]', nickname: '#fb-name', message: '#fb-msg', send: '.fb-actions .btn-primary',
      history: '.fb-panel', status: '.fb-status', refresh: '.fb-panel-head .btn-icon', form: '.fb',
    })
  })
  await S.step('fb-filled', async () => {
    await p.locator('#fb-name').fill(T('nickname'))
    await p.locator('#fb-msg').fill(T('fbMessage'))
    await p.locator('#fb-msg').blur()
    await S.shot('fb-filled', {
      helpNav: '[data-tour=helpNav]', nickname: '#fb-name', message: '#fb-msg', send: '.fb-actions .btn-primary',
      history: '.fb-panel', form: '.fb',
    })
  })
  await S.step('fb-sent', async () => {
    await p.locator('.fb-actions .btn-primary').click()
    await p.locator('.fb .fb-msg').first().waitFor()
    await S.shot('fb-sent', {
      helpNav: '[data-tour=helpNav]', nickname: '#fb-name', message: '#fb-msg', send: '.fb-actions .btn-primary',
      history: '.fb-panel', sent: '.fb .fb-msg >> nth=-1', status: '.fb-status', form: '.fb',
    })
  })

  /* ---------------- version dialog ---------------- */
  await S.step('version', async () => {
    const about = p.locator('.nav-foot .nv').last()
    await about.click()
    const dialog = p.locator('dialog.version-dialog')
    await dialog.waitFor()
    await p.locator('dialog.version-dialog .version-update p').filter({ hasText: S.exact('updateUpToDate') }).waitFor()
    await S.shot('version', {
      about, version: about.locator('.ver'), dialog, status: '.version-update', notes: '.version-dialog .release-notes',
      close: '.version-dialog .dialog-foot .btn-outline',
    }, { park: false })
    await p.locator('.version-dialog .dialog-foot .btn-outline').click()
    await dialog.waitFor({ state: 'detached' })
  })

  /* ---------------- master switch ---------------- */
  await S.step('toggle-off', async () => {
    await gotoGestures()
    await S.closeEditor()
    await p.locator('[data-tour=power]').click()
    await p.locator('.pausebar').waitFor()
    await S.shot('toggle-off', {
      power: '[data-tour=power]', state: '.nav-state', pausebar: '.pausebar', resume: '.pausebar .btn-outline', '?toast': '.toast',
    }, { settle: 900 })
    await p.locator('.pausebar .btn-outline').click()
    await p.locator('.pausebar').waitFor({ state: 'detached' })
    await p.locator('.toast').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})
  })

  /* ---------------- profiles: passthrough via the … menu, then add a program profile ---------------- */
  const profItem = (name) => p.locator('.nv-kids .nv.kid:not(.add)').filter({ has: p.locator('.lbl', { hasText: new RegExp(`^${escapeRe(name)}$`) }) }).first()
  await S.step('prof-menu', async () => {
    const item = profItem('Chrome')
    await item.click()
    await p.locator('.list .g-row').first().waitFor()
    await item.hover()
    const more = item.locator('.icon-btn.more')
    await more.click()
    const menu = p.locator('.nav .menu')
    await menu.waitFor()
    await S.shot('prof-menu', {
      item, more, menu, items: () => S.eachIn(menu.locator('button'), 'menu', ['native', 'passthrough', 'remove']), list: '.main .list',
    }, { park: false })
  })
  await S.step('prof-pass-on', async () => {
    await p.locator('.nav .menu button').nth(1).click()
    await p.locator('.main .banner').waitFor()
    await S.shot('prof-pass-on', {
      item: profItem('Chrome'), banner: '.main .banner', list: '.main .list', toast: '.toast', ban: profItem('Chrome').locator('svg.muted'),
    }, { settle: 300 })
  })
  await S.step('prof-pass-off', async () => {
    await p.locator('.toast').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})
    const item = profItem('Chrome')
    await item.hover()
    await item.locator('.icon-btn.more').click()
    await p.locator('.nav .menu button').nth(0).click()
    await p.locator('.main .banner').waitFor({ state: 'detached' })
    await S.shot('prof-pass-off', { item, list: '.main .list', toast: '.toast' }, { settle: 300 })
    await p.locator('.toast').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})
  })
  const dlg = 'dialog.profile-dialog'
  const profT = () => ({
    dialog: dlg, search: `${dlg} .profile-search-field`, pick: `${dlg} .profile-search .btn-outline`, catalog: `${dlg} .profile-catalog`,
    manual: `${dlg} .profile-manual`, selected: `${dlg} .profile-selected`, displayName: `${dlg} #p-name`, modes: `${dlg} .profile-modes`,
    allModes: () => S.eachIn(p.locator(`${dlg} .profile-modes .opt`), 'mode', ['native', 'passthrough']),
    save: `${dlg} .dialog-foot .btn-primary`, result: p.locator(`${dlg} .program-row`).filter({ hasText: T('notepad') }).first(),
  })
  await S.step('prof-add-picked', async () => {
    await p.locator('[data-tour=addProfile]').click()
    await p.locator(`${dlg} .program-row`).first().waitFor()
    await p.locator(`${dlg} .profile-search-field input`).fill(T('notepad'))
    await p.locator(`${dlg} .program-row`).filter({ hasText: T('notepad') }).first().click()
    await p.locator(`${dlg} .profile-selected`).waitFor()
    await S.shot('prof-add-picked', profT(), { park: false })
  })
  await S.step('prof-add-pass', async () => {
    await p.locator(`${dlg} .profile-modes .opt`).nth(1).click()
    await p.locator(`${dlg} .profile-modes .opt.on`).nth(0).waitFor()
    await S.shot('prof-add-pass', profT(), { park: false })
    await p.locator(`${dlg} .profile-modes .opt`).nth(0).click()
  })
  await S.step('prof-added', async () => {
    await p.locator(`${dlg} .dialog-foot .btn-primary`).click()
    await p.locator(dlg).waitFor({ state: 'detached' })
    const item = profItem(T('notepad'))
    await item.waitFor()
    await p.locator('.main .list .empty').waitFor()
    await S.shot('prof-added', { item, list: '.main .list', add: '[data-tour=add]', crumb: '.toolbar .crumb', profiles: '[data-tour=profiles]' })
  })

  await S.close()
}

/** Name of the 贴图 demo gesture (mock-data.js) */
const TEXT_PIN = { 'zh-CN': '贴图', en: 'Pin to screen', 'zh-TW': '貼圖' }

async function run() {
  const langs = process.argv.slice(2).length ? process.argv.slice(2) : LANGS
  for (const l of langs) if (!LANGS.includes(l)) throw new Error(`unknown lang ${l}`)
  // NG_FLOWS=tutorial,main … runs only those flows and merges into the existing manifest (for quick iteration)
  const flows = new Set((process.env.NG_FLOWS || FLOWS.join(',')).split(',').map((x) => x.trim()).filter(Boolean))
  for (const f of flows) if (!FLOWS.includes(f)) throw new Error(`unknown flow ${f}`)
  const partial = FLOWS.some((f) => !flows.has(f))
  const exe = chromePath()
  console.log(`Chromium: ${exe}`)
  const browser = await chromium.launch({ executablePath: exe })
  const t0 = Date.now()
  const summary = []
  try {
    for (const lang of langs) {
      const out = path.join(APP, 'public/ui', lang)
      fs.mkdirSync(out, { recursive: true })
      const manifest = {}
      const S = new Shooter(lang, out, manifest)
      console.log(`== ${lang}`)
      try {
        if (flows.has('main')) await mainFlow(browser, S)
        if (flows.has('dark')) await mainFlow(browser, S, { dark: true })
        if (flows.has('onboarding')) await onboardingFlow(browser, S)
        if (flows.has('tutorial')) await tutorialFlow(browser, S)
      } finally {
        await S.close()
        // a clean run replaces the folder's contents; after a partial run, earlier states are kept
        const file = path.join(out, 'manifest.json')
        const old = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}
        const clean = !partial && S.skipped.length === 0 && S.done.length > 0
        fs.writeFileSync(file, JSON.stringify(clean ? manifest : { ...old, ...manifest }, null, 2) + '\n')
        if (clean) {
          for (const f of fs.readdirSync(out)) if (f.endsWith('.png') && !manifest[f.slice(0, -4)]) fs.rmSync(path.join(out, f))
        }
      }
      summary.push({ lang, done: S.done, skipped: S.skipped })
    }
  } finally {
    await browser.close()
  }
  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)} s`)
  for (const s of summary) {
    console.log(`${s.lang}: ${s.done.length} states${s.skipped.length ? `, skipped: ${s.skipped.join('; ')}` : ''}`)
  }
}

run().catch((e) => {
  console.error(e)
  process.exit(1)
})
