import { expect, it } from 'vitest'
import { normalizeFileMode } from '../src/fileMode'

it.each([
  ['kettu', 'preview'],
  ['auto', 'workspace'],
  ['vscode', 'vscode'],
  [undefined, 'workspace'],
  ['unknown', 'workspace'],
])('preserves the published Kettu file mode %s', (value, expected) => {
  expect(normalizeFileMode(value)).toBe(expected)
})
