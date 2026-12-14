import { describe, expect, it } from 'vitest'
import { appearanceCss, parseAppearance, resolveTrail, trailPatch, waveTuning, withTrail } from './appearance'
import { BRUSH_IDS, drawStroke, fadeAlpha, parseHex, resample, StrokeStack, strokeAlive, type BrushStyle, type Stroke, type TrailPoint } from './brushes'
import { buildSkinPrompt } from './prompt'

const personal = { color: '#0000ff', missColor: '#aaaaaa', width: 4, glowColor: '#00caf2', glowBlur: 8 }

describe('independent trail selection', () => {
  const skin = { trailBrush: 'resonance', waveSpeed: 1, trailWidth: 7, trailColor: '#fff', hintSize: 18 } as const
  it('preserves non-trail skin fields and drops unrelated trail defaults', () => {
    expect(withTrail(skin, 'solid', { trailLifetime: 0 })).toEqual({ hintSize: 18, trailBrush: 'solid', trailLifetime: 0 })
    expect(resolveTrail(personal, withTrail(skin, 'solid'))).toMatchObject({ color: personal.color, width: 4 })
  })
  it('applies only valid trail edits while following a skin', () => {
    const patch = trailPatch({ trailWidth: 5, waveSpeed: 0, trailBrush: 'tube', hintSize: 36, trailLifetime: -1 })
    expect(withTrail(skin, null, patch)).toEqual({ ...skin, trailWidth: 5, waveSpeed: 0 })
  })
})

describe('brush fields in skin.json', () => {
  it('accepts shipped brushes and rejects dropped or unknown ones', () => {
    for (const id of ['prism', 'orbit', 'brocade']) {
      const { appearance, warnings } = parseAppearance({ trailBrush: id })
      expect(appearance.trailBrush).toBeUndefined()
      expect(warnings[0]).toMatch(/^trailBrush/)
    }
    expect(parseAppearance({ trailBrush: 'lightning', trailAccent: '#fff', trailLifetime: 0 }).appearance)
      .toEqual({ trailBrush: 'lightning', trailAccent: '#fff', trailLifetime: 0 })
  })

  it('keeps valid fields when another one is out of range', () => {
    const { appearance, warnings } = parseAppearance({ trailBrush: 'branch', trailLifetime: 9999, trailAccent: 'gold' })
    expect(appearance).toEqual({ trailBrush: 'branch' })
    expect(warnings).toHaveLength(2)
  })

  it('maps retired brushes to their replacements instead of dropping to a solid line', () => {
    expect(parseAppearance({ trailBrush: 'petal' })).toEqual({ appearance: { trailBrush: 'branch' }, warnings: [] })
    expect(parseAppearance({ trailBrush: 'ink' })).toEqual({ appearance: { trailBrush: 'brush' }, warnings: [] })
    expect(parseAppearance({ trailBrush: 'pearl' })).toEqual({ appearance: { trailBrush: 'galaxy' }, warnings: [] })
    for (const [old, now] of [['ripple', 'wake'], ['stars', 'galaxy'], ['neon', 'tube'], ['flow', 'fiber'], ['laser', 'cutter']]) {
      expect(parseAppearance({ trailBrush: old }).appearance.trailBrush).toBe(now)
    }
  })
})

describe('resolveTrail', () => {
  it('fills only the fields the skin wrote: a red-only skin gives a 4px red solid line', () => {
    const style = resolveTrail(personal, { trailColor: '#ff0000' })
    expect(style).toMatchObject({ brush: 'solid', color: '#ff0000', width: 4, glowBlur: 8, lifetime: 0 })
  })

  it('restores personal settings when the skin is off', () => {
    expect(resolveTrail(personal, {})).toMatchObject({ ...personal, brush: 'solid', lifetime: 0 })
  })

  it('uses brush defaults and drops the personal glow for non-solid brushes', () => {
    const style = resolveTrail(personal, { trailBrush: 'branch' })
    expect(style).toMatchObject({ brush: 'branch', color: '#0000ff', width: 4, glowBlur: 0, accent: '#ffe3a4', lifetime: 2200 })
    expect(resolveTrail(personal, { trailBrush: 'tube', glowBlur: 6, trailLifetime: 300 })).toMatchObject({ glowBlur: 6, lifetime: 300 })
  })
})

describe('resonance tuning and decorative slots', () => {
  it('limits local overrides to valid brush controls', () => {
    expect(waveTuning({ waveSpeed: 0, waveLength: -5, trailLifetime: 250, navArtHeight: 220, trailBrush: 'echo' }))
      .toEqual({ waveSpeed: 0, trailLifetime: 250 })
  })

  it('moves the pulse back along the stroke, except with reduced motion', () => {
    const points = [{ x: 0, y: 0, t: 0 }, { x: 300, y: 0, t: 200 }]
    const style = resolveTrail(personal, { trailBrush: 'resonance', trailLifetime: 1000 })
    const position = (elapsed: number, reduced = false) => {
      const { ctx } = fakeContext()
      let pulse = -1
      ctx.arc = (x) => { pulse = x }
      drawStroke(ctx, { points, style, down: false, end: 200 }, 200 + elapsed, reduced)
      return pulse
    }
    expect(position(0)).toBe(300)
    expect(position(310)).toBeCloseTo(150)
    expect(position(620)).toBe(0)
    expect(position(100, true)).toBe(300)
  })

  it('passes zero amplitude and speed through unchanged', () => {
    const tuning = { waveAmplitude: 0, waveLength: 36, waveSpeed: 0 }
    const { appearance, warnings } = parseAppearance({ trailBrush: 'resonance', ...tuning })
    expect(warnings).toEqual([])
    expect(resolveTrail(personal, appearance)).toMatchObject(tuning)
  })

  it('rejects excessive sizes and unsafe wave periods without breaking the skin', () => {
    const result = parseAppearance({ waveLength: 0, waveSpeed: Infinity, waveAmplitude: -1,
      navArtHeight: 241, settingsArtHeight: -3, toolbarArtHeight: 17, paneArtHeight: 4 })
    expect(result.warnings).toHaveLength(6)
    expect(appearanceCss(result.appearance)).toBe('\n:root{--skin-pane-height:4px}')
    expect(appearanceCss({})).toBe('')
  })
})

describe('geometry', () => {
  const line = (n: number, dx = 2): TrailPoint[] => Array.from({ length: n }, (_, i) => ({ x: i * dx, y: 0, t: i * 10 }))

  it('resamples at a fixed spacing regardless of input density', () => {
    const S = resample(line(51), 3)
    expect(S.length).toBe(34)
    expect(S[1].d - S[0].d).toBe(3)
    expect(S[0].u).toBe(0)
    expect(S[S.length - 1].u).toBe(1)
    expect(S[10].t).toBeCloseTo(150)
  })

  it('parses short and long hex colors', () => {
    expect(parseHex('#f80')).toEqual([255, 136, 0])
    expect(parseHex('#ff880080')).toEqual([255, 136, 0])
    expect(parseHex('red', [1, 2, 3])).toEqual([1, 2, 3])
  })
})

describe('lingering trail', () => {
  const style = (lifetime: number): BrushStyle => ({ brush: 'comet', color: '#fff', accent: '#fff', width: 3, lifetime })
  const stroke = (lifetime: number, points = 10): Stroke => ({
    points: Array.from({ length: points }, (_, i) => ({ x: i * 5, y: 0, t: i })),
    down: true,
    end: 0,
    style: style(lifetime),
  })

  it('stays fully visible while held and fades from start to tip after release', () => {
    expect(fadeAlpha(true, 0, 5000, 1000, 0)).toBe(1)
    const start = fadeAlpha(false, 1000, 1300, 1000, 0)
    const tip = fadeAlpha(false, 1000, 1300, 1000, 1)
    expect(start).toBeLessThan(tip)
    expect(fadeAlpha(false, 1000, 1000 + 1350, 1000, 1)).toBe(0)
  })

  it('drops a zero-lifetime stroke on release and keeps others until faded', () => {
    const a = { ...stroke(0), down: false, end: 100 }
    expect(strokeAlive(a, 100)).toBe(false)
    const b = { ...stroke(1000), down: false, end: 100 }
    expect(strokeAlive(b, 1000)).toBe(true)
    expect(strokeAlive(b, 100 + 1400)).toBe(false)
  })

  it('shortens the trail when reduced motion is on', () => {
    const b = { ...stroke(1000), down: false, end: 0 }
    expect(strokeAlive(b, 300, false)).toBe(true)
    expect(strokeAlive(b, 400, true)).toBe(false)
  })

  it('keeps the previous stroke fading while a quick new gesture starts', () => {
    const stack = new StrokeStack<Stroke>(1)
    const first = stroke(1000)
    stack.begin(first, 0, false)
    stack.end(100, false)
    const second = stroke(1000)
    stack.begin(second, 150, false)
    expect(stack.visible(200, false)).toEqual([first, second])
    expect(first.down).toBe(false)

    // A third quick gesture keeps only the newest fading stroke.
    const third = stroke(1000)
    stack.begin(third, 300, false)
    expect(stack.visible(310, false)).toEqual([second, third])

    stack.end(400, false)
    expect(stack.visible(400 + 1400, false)).toEqual([])
  })

  it('does not keep empty strokes or zero-lifetime strokes', () => {
    const stack = new StrokeStack<Stroke>(1)
    stack.begin(stroke(1000, 1), 0, false)
    stack.end(10, false)
    stack.begin(stroke(0), 20, false)
    stack.end(30, false)
    expect(stack.visible(31, false)).toEqual([])
  })
})

/** 记录调用的假画布：检查每款笔刷在各阶段都能画出东西且不产生 NaN */
function fakeContext() {
  let calls = 0
  let bad = 0
  const check = (args: unknown[]) => args.forEach((a) => typeof a === 'number' && !Number.isFinite(a) && bad++)
  const gradient = { addColorStop: (...args: unknown[]) => check(args) }
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get(target, key) {
      if (key in target) return target[key]
      if (key === 'createRadialGradient' || key === 'createLinearGradient') return (...args: unknown[]) => (check(args), gradient)
      return (...args: unknown[]) => {
        calls++
        check(args)
      }
    },
    set(target, key, value) {
      if (typeof value === 'number' && !Number.isFinite(value)) bad++
      target[key] = value
      return true
    },
  })
  return { ctx: ctx as unknown as CanvasRenderingContext2D, stats: () => ({ calls, bad }) }
}

describe('every brush draws', () => {
  const points = Array.from({ length: 80 }, (_, i) => ({ x: 20 + i * 4, y: 100 + Math.sin(i / 6) * 40, t: i * 12 }))
  for (const brush of BRUSH_IDS) {
    it(brush, () => {
      const style: BrushStyle = { brush, color: '#ff8800', accent: '#ffffff', width: 3, lifetime: 1000 }
      for (const [down, now, reduced] of [[true, 900, false], [false, 1300, false], [false, 1050, true]] as const) {
        const { ctx, stats } = fakeContext()
        drawStroke(ctx, { points, down, end: 1000, style }, now, reduced)
        expect(stats().calls).toBeGreaterThan(5)
        expect(stats().bad).toBe(0)
      }
    })
  }
})

describe('skin author prompt', () => {
  it('documents every brush', () => {
    const prompt = buildSkinPrompt('C:/skins', '')
    for (const id of BRUSH_IDS) expect(prompt).toContain(id)
    expect(prompt).toContain('trailLifetime')
    for (const slot of ['nav', 'toolbar', 'pane', 'settings', 'canvas']) {
      expect(prompt).toContain(`[data-skin-slot="${slot}"]`)
    }
    expect(prompt).toContain('waveAmplitude')
  })
})
