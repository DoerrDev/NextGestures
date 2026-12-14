import { parseAppearance, resolveTrail } from './appearance'
import { describe, expect, it } from 'vitest'
import { bundledPresetId, presetSkins } from './presets'
import { parseHeader, parseUserSkin, resolveTone, thumbColors, validateCss, type RawSkin } from './skins'

const raw = (over: Partial<RawSkin>): RawSkin => ({ id: 'x', kind: 'dir', css: ':root{}', manifest: null, error: null, detail: null, ...over })

describe('validateCss', () => {
  it('accepts balanced css with braces inside strings and comments', () => {
    expect(validateCss(':root { --a: "}"; }\n/* { */\na { content: \'{\' }')).toBeNull()
  })
  it('reports the line of an unclosed block', () => {
    expect(validateCss(':root {\n  --bg: #000;\n}\n.a {\n  color: red;\n')).toEqual({ code: 'unclosed', line: 4 })
  })
  it('reports a stray closing brace', () => {
    expect(validateCss(':root {}\n}\n')).toEqual({ code: 'extra', line: 2 })
  })
  it('reports an unterminated comment', () => {
    expect(validateCss(':root {}\n/* oops')).toEqual({ code: 'comment', line: 2 })
  })
})

describe('parseHeader', () => {
  it('reads @key value pairs from the leading comment', () => {
    expect(parseHeader('/* @name 午夜 @base dark\n * @author Me */\n:root{}')).toEqual({ name: '午夜', base: 'dark', author: 'Me' })
  })
  it('ignores files without a leading comment', () => {
    expect(parseHeader(':root{} /* @name x */')).toEqual({})
  })
})

describe('parseUserSkin', () => {
  it('uses skin.json for folder skins', () => {
    const s = parseUserSkin(raw({ id: 'ocean', manifest: '{"name":"海风","author":"A","base":"dark"}' }))
    expect(s).toMatchObject({ id: 'user:ocean', name: '海风', author: 'A', tones: ['dark'], source: 'dir', error: null })
  })
  it('falls back to the folder name and flags broken json', () => {
    expect(parseUserSkin(raw({ id: 'ocean', manifest: '{bad' }))).toMatchObject({ name: 'ocean', error: { code: 'json' } })
  })
  it('detects a second appearance from a data-theme block', () => {
    const s = parseUserSkin(raw({ css: ":root{--bg:#fff} :root[data-theme='dark']{--bg:#000}" }))
    expect(s.tones).toEqual(['light', 'dark'])
  })
  it('reads single-file metadata from the header and strips the extension', () => {
    const s = parseUserSkin(raw({ id: 'mid.css', kind: 'file', css: '/* @base dark */ :root{}' }))
    expect(s).toMatchObject({ name: 'mid', tones: ['dark'], source: 'file' })
  })
  it('passes through backend errors', () => {
    expect(parseUserSkin(raw({ css: null, error: 'missing_css' })).error).toEqual({ code: 'missing_css' })
  })
})

describe('appearance overrides', () => {
  const base = { color: '#00f', width: 4, glowBlur: 8, glowColor: '#fff', missColor: '#aaa' }

  it('keeps personal fields and honors zero when the skin disables glow', () => {
    const skin = parseUserSkin(raw({ manifest: '{"appearance":{"trailColor":"#f00","glowBlur":0}}' }))
    expect(resolveTrail(base, skin.appearance)).toMatchObject({ ...base, color: '#f00', glowBlur: 0, brush: 'solid', lifetime: 0 })
    expect(resolveTrail(base, {})).toMatchObject(base)
  })

  it('ignores malformed or unrecognized fields individually', () => {
    const result = parseAppearance({ hintFont: 'url(x)', trailWidth: 17, hintMotion: 'fade',
      hintColor: '#ff', showTrail: false, canvasBackground: '#abcd' })
    expect(result.appearance).toEqual({ hintMotion: 'fade', canvasBackground: '#abcd' })
    expect(result.warnings).toHaveLength(4)
  })
})

describe('resolveTone', () => {
  const both = parseUserSkin(raw({ css: ':root{} [data-theme=dark]{}' }))
  const darkOnly = parseUserSkin(raw({ manifest: '{"base":"dark"}' }))
  it('follows the mode when the skin supports it', () => {
    expect(resolveTone(both, 'system', true)).toBe('dark')
    expect(resolveTone(both, 'light', true)).toBe('light')
  })
  it('forces the only supported appearance', () => {
    expect(resolveTone(darkOnly, 'light', false)).toBe('dark')
  })
})

describe('thumbColors', () => {
  it('prefers the block for the requested appearance', () => {
    const css = ":root{--bg:#111;--accent:#f00} :root[data-theme='dark']{--bg:#222}"
    expect(thumbColors(css, 'dark')).toMatchObject({ bg: '#222', accent: '#f00' })
    expect(thumbColors(css, 'light')).toMatchObject({ bg: '#111' })
  })
})

describe('bundled presets', () => {
  const presets = presetSkins()
  it('inlines every asset and keeps the css well-formed', () => {
    for (const id of ['kintsugi', 'cyanotype', 'darkroom']) {
      const skin = presets.find((p) => p.id === `preset:${id}`)
      expect(skin, id).toBeDefined()
      expect(skin!.css, id).toContain('url("data:image/svg+xml;base64,')
      expect(skin!.css, id).not.toMatch(/url\(\s*["']?assets\//)
      expect(validateCss(skin!.css), id).toBeNull()
      expect(skin!.tones, id).toEqual(['light', 'dark'])
    }
  })

  it('loads all 32 manifest presets with their tones, effects and resolved assets', () => {
    const imported = presets.filter((skin) => bundledPresetId(`user:${skin.id.slice(7)}`) === skin.id)
    expect(imported).toHaveLength(32)
    expect(new Set(presets.map((skin) => skin.id)).size).toBe(presets.length)
    for (const skin of imported) {
      expect(skin.error, skin.id).toBeNull()
      expect(skin.removed, skin.id).toBe(0)
      const tones = skin.id === 'preset:orbital-morning' ? ['dark']
        : skin.id === 'preset:stone-archive' ? ['light'] : ['light', 'dark']
      expect(skin.tones, skin.id).toEqual(tones)
      expect(skin.effects.transition, skin.id).not.toBeNull()
      expect(skin.css, skin.id).not.toMatch(/url\(\s*["']?assets\//)
    }
  })

  it.each(['orbital-morning', 'stone-archive'])('bundles the artwork and trail for %s', (id) => {
    const skin = presets.find(p => p.id === `preset:${id}`)!
    expect(skin.css).toContain('data:image/webp;base64,')
    expect(skin.script?.source).toContain('function draw(')
    expect(skin.script?.digest).toMatch(/^[a-f0-9]{64}$/)
    expect(bundledPresetId(`user:${id}`, { ...skin, script: undefined })).toBeUndefined()
  })

  it('loads the resonance art and tuning with the preset', () => {
    const skin = presets.find((p) => p.id === 'preset:latent-resonance')!
    expect(skin.css.match(/data:image\/webp;base64,/g)).toHaveLength(4)
    expect(skin.css).toContain('--skin-nav-height:162px')
    expect(skin.warnings).toEqual([])
    expect(skin.appearance).toMatchObject({ trailBrush: 'resonance', waveAmplitude: 14 })
  })

  it('recognizes a copied skin but preserves locally edited versions', () => {
    const id = 'hygge-hearth'
    const preset = presets.find((skin) => skin.id === `preset:${id}`)!
    const local = { ...preset, id: `user:${id}`, source: 'dir' as const, css: preset.css.replace(/\r?\n/g, '\r\n') }
    expect(bundledPresetId(local.id, local)).toBe(preset.id)
    expect(bundledPresetId(local.id, { ...local, css: `${local.css}\n:root{--bg:#000}` })).toBeUndefined()
    expect(bundledPresetId(local.id, { ...local, error: { code: 'json' } })).toBeUndefined()
  })
})
