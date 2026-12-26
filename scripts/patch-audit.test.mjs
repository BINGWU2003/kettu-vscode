import { expect, it } from 'vitest'
import { createPatchAudit } from './patch-audit.mjs'

it('fails on renamed modules, duplicate anchors and repeated transforms', () => {
  const audit = createPatchAudit({ 'page.ts': { open: 1, worker: 2 } })
  expect(() => audit.verify()).toThrow('page.ts#open')
  expect(() => audit.apply('page.ts', 'open', 'x x', 'x', 'y')).toThrow('found 2')
  expect(() => audit.apply('page.ts', 'open', 'z', 'x', 'y')).toThrow('found 0')
  expect(audit.apply('page.ts', 'open', 'x', 'x', '$&')).toBe('$&')
  expect(() => audit.apply('page.ts', 'open', 'x', 'x', 'y')).toThrow('repeated')
  expect(audit.apply('page.ts', 'worker', 'x x', 'x', 'y')).toBe('y y')
  expect(audit.verify()).toBe(2)
})
