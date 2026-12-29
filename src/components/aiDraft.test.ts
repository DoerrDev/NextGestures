import { expect, it } from 'vitest'
import { actionKey } from './aiDraft'

it('matches an older draft with reloaded defaults but detects input mode edits', () => {
  const draft = { id: 'a', name: 'A', prompt: '{{selection}}', mode: 'bubble' } as const
  const before = actionKey([draft])
  expect(actionKey([{ input: 'selection', notes: false, icon: '', ...draft }])).toBe(before)
  for (const input of ['manual', 'auto'] as const) {
    expect(actionKey([{ ...draft, input }])).not.toBe(before)
  }
})
