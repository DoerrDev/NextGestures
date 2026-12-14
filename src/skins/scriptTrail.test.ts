import { expect, test } from 'vitest'
import { motion } from './scriptTrail'
import { buildSkinPrompt } from './prompt'
import { parseUserSkin } from './skins'

test('batch timestamps do not produce infinite velocity', () => {
  const m = motion([{x:0,y:0,t:0}, {x:0,y:2,t:20}, {x:0,y:4,t:20}])
  expect(m.speed).toBe(200)
  expect(m.direction).toBeCloseTo(Math.PI/2)
  expect(motion([]).speed).toBe(0)
})

test('only a directory can include a separate script', () => {
  const raw = { id:'test', css:'', manifest:null, error:null, detail:null, script:{source:'test',digest:'a'} }
  expect(parseUserSkin({...raw,kind:'file'}).script).toBeUndefined()
  expect(parseUserSkin({...raw,kind:'dir'}).script).toEqual(raw.script)
})

test('script contract appears only in advanced prompts', () => {
  expect(buildSkinPrompt('dir', '')).not.toContain('function draw(')
  const prompt = buildSkinPrompt('dir', '', true)
  expect(prompt).toContain('function draw(')
  expect(prompt).not.toMatch(/不支持 JavaScript|不支援 JavaScript|JavaScript is not supported/)
})
