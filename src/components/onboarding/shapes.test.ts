import { describe, expect, it } from 'vitest'
import type { Point } from '../../api'
import { checkN, fitInto, polyline } from './shapes'

/** 按拐点画一条屏幕坐标的轨迹，scale 是像素大小 */
const stroke = (corners: Point[], scale = 200, ox = 300, oy = 200) =>
  polyline(corners.map(([x, y]): Point => [ox + x * scale, oy + y * scale]), 12)

describe('checkN', () => {
  it('accepts an N drawn at different sizes and proportions', () => {
    expect(checkN(stroke([[0, 1], [0, 0], [1, 1], [1, 0]]))).toEqual({ ok: true })
    expect(checkN(stroke([[0, 1], [0, 0], [0.6, 1], [0.6, 0]], 400))).toEqual({ ok: true })
    // 手抖：拐角没到位
    expect(checkN(stroke([[0.05, 0.95], [0.1, 0.08], [0.9, 0.9], [0.95, 0.05]]))).toEqual({ ok: true })
  })

  it('points at the stroke that went wrong', () => {
    expect(checkN(stroke([[0, 1], [0, 0], [1, 1], [1, 0]], 20))).toEqual({ ok: false, why: 'tourWhySmall' })
    expect(checkN(stroke([[0, 1], [0, 0]]))).toEqual({ ok: false, why: 'tourWhyLine' })
    expect(checkN(stroke([[0, 0], [0, 1], [1, 0], [1, 1]]))).toEqual({ ok: false, why: 'tourWhyStart' })
    // 第 2 笔往右上走，画成了「⊓」
    expect(checkN(stroke([[0, 1], [0, 0], [1, 0], [1, 1]]))).toEqual({ ok: false, why: 'tourWhyThird' })
    // 漏了第 3 笔
    expect(checkN(stroke([[0, 1], [0, 0], [1, 1]]))).toEqual({ ok: false, why: 'tourWhyThird' })
    // 起笔先往右，没有先往上
    expect(checkN(stroke([[0, 1], [0.5, 0.9], [1, 1], [1, 0]]))).toEqual({ ok: false, why: 'tourWhyFirst' })
  })
})

describe('fitInto', () => {
  it('centers the stroke in the canvas', () => {
    const out = fitInto([[1000, 1000], [1200, 1200]], 300, 300)
    expect(out[0][0] + out[1][0]).toBeCloseTo(300)
    expect(out[0][1] + out[1][1]).toBeCloseTo(300)
  })
})
