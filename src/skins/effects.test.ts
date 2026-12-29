import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NO_EFFECTS, parseEffects, safeColor } from './effects'
import { FLOAT_HOOKS, FLOAT_VARS, hookClasses } from './hooks'
import { decodeEscapes, sanitizeCss, unsafeValue } from './sanitize'
import { parseUserSkin, type RawSkin } from './skins'

const raw = (over: Partial<RawSkin>): RawSkin => ({ id: 'x', kind: 'dir', css: ':root{}', manifest: null, error: null, detail: null, ...over })

describe('unsafeValue', () => {
  it('allows data URIs and fragment references', () => {
    expect(unsafeValue('url("data:image/png;base64,AAAA")')).toBe(false)
    expect(unsafeValue('url(#glow)')).toBe(false)
    expect(unsafeValue('linear-gradient(red, blue)')).toBe(false)
    expect(unsafeValue('"Source Sans", sans-serif')).toBe(false)
  })
  it('flags network and relative references', () => {
    expect(unsafeValue('url(https://x.test/a.png)')).toBe(true)
    expect(unsafeValue("url('//x.test/a.png')")).toBe(true)
    expect(unsafeValue('url(../secret.png)')).toBe(true)
    expect(unsafeValue('src("https://x.test/a.woff2")')).toBe(true)
  })
  it('sees through CSS escapes and comments', () => {
    expect(decodeEscapes('\\75 rl(')).toBe('url(')
    expect(unsafeValue('\\75 rl(https://x.test)')).toBe(true)
    expect(unsafeValue('\\55\\52\\4c(https://x.test)')).toBe(true)
  })
  it('flags image-set strings and image-set with var()', () => {
    expect(unsafeValue('image-set("https://x.test/a.png" 1x)')).toBe(true)
    expect(unsafeValue('-webkit-image-set(var(--x) 1x)')).toBe(true)
    expect(unsafeValue('image-set("data:image/png;base64,AA" 1x)')).toBe(false)
  })
})

describe('sanitizeCss without CSSOM', () => {
  // vitest 跑在 node 里，没有 CSSStyleSheet：走兜底分支，含外部引用就整套不用
  it('keeps clean css and drops css with network references', () => {
    expect(sanitizeCss(':root{--bg:#000}')).toEqual({ css: ':root{--bg:#000}', removed: 0 })
    expect(sanitizeCss('a{background:url(https://x.test/a.png)}')).toEqual({ css: '', removed: 1 })
    expect(sanitizeCss('@\\69mport "x.css";')).toEqual({ css: '', removed: 1 })
  })
})

describe('parseEffects', () => {
  it('accepts the short and the object form', () => {
    expect(parseEffects({ click: 'ripple', transition: 'fade' })).toEqual({
      click: { type: 'ripple', color: 'currentColor' },
      background: null,
      transition: 'fade',
    })
  })
  it('clamps numbers and falls back on unknown values', () => {
    const fx = parseEffects({ background: { type: 'stars', count: 9999, speed: -1, opacity: 'x' }, click: 'boom', transition: 'spin' })
    expect(fx.background).toEqual({ type: 'stars', color: 'var(--accent)', count: 80, speed: 0.1, opacity: 0.5 })
    expect(fx.click).toBeNull()
    expect(fx.transition).toBeNull()
  })
  it('ignores garbage', () => {
    expect(parseEffects(null)).toBe(NO_EFFECTS)
    expect(parseEffects([1, 2])).toBe(NO_EFFECTS)
  })
})

describe('safeColor', () => {
  it('accepts plain colors and variables', () => {
    expect(safeColor('#ff00aa', 'x')).toBe('#ff00aa')
    expect(safeColor('rgb(0 0 0 / 50%)', 'x')).toBe('rgb(0 0 0 / 50%)')
    expect(safeColor('var(--accent)', 'x')).toBe('var(--accent)')
  })
  it('rejects anything that could load a resource', () => {
    expect(safeColor('url(https://x.test)', 'x')).toBe('x')
    expect(safeColor('red;background:url(x)', 'x')).toBe('x')
    expect(safeColor('\\75rl(x)', 'x')).toBe('x')
  })
})

describe('skin effects from files', () => {
  it('reads effects from skin.json', () => {
    const s = parseUserSkin(raw({ manifest: '{"name":"a","effects":{"background":"bubbles"}}' }))
    expect(s.effects.background?.type).toBe('bubbles')
  })
  it('reads effects from a single-file header', () => {
    const s = parseUserSkin(raw({ kind: 'file', id: 'a.css', css: '/* @name A @click ripple @transition rise */\n:root{}' }))
    expect(s.effects).toMatchObject({ click: { type: 'ripple' }, transition: 'rise' })
  })
  it('counts removed references', () => {
    expect(parseUserSkin(raw({ css: 'a{background:url(https://x.test/a.png)}' })).removed).toBe(1)
  })
})

describe('public skin hooks', () => {
  it('still exist in styles.css', () => {
    const css = readFileSync(resolve(__dirname, '../styles.css'), 'utf8')
    const missing = hookClasses().filter((c) => !new RegExp(`\\.${c}(?![\\w-])`).test(css))
    expect(missing).toEqual([])
  })
  it('keeps AI decoration slots available to floating skins', () => {
    const card = readFileSync(resolve(__dirname, '../card/inputCard.ts'), 'utf8')
    for (const slot of ['ai-background', 'ai-header', 'ai-orb']) {
      expect(card).toContain('data-skin-slot="' + slot + '"')
    }
  })
  it('floating window hooks and tokens still exist', () => {
    const css = ['../card/style.css', '../tray/style.css', '../toolbar/toolbar.css', '../recorder/styles.css', '../capture/style.css', 'float.css']
      .map((f) => readFileSync(resolve(__dirname, f), 'utf8')).join('\n')
    expect(hookClasses(FLOAT_HOOKS).filter((c) => !new RegExp(`\.${c}(?![\w-])`).test(css))).toEqual([])
    const vars = FLOAT_VARS.flatMap(([v]) => v.split(' / '))
    expect(vars.filter((v) => !css.includes(v + ':'))).toEqual([])
  })
})
