import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'
import {
  formatFileReferences,
  formatSelectionReference,
  isBinaryBuffer,
  isBinaryExtension,
  locateSnippetInDocument,
  selectionLineRange,
} from '../src/references'

describe('selectionLineRange', () => {
  it('converts 0-based selections and avoids overcounting when ending at column 0 of next line', () => {
    expect(selectionLineRange(0, 0, 0, 5, false)).toEqual({ startLine: 1, endLine: 1 })
    expect(selectionLineRange(2, 4, 4, 10, false)).toEqual({ startLine: 3, endLine: 5 })
    // Selected lines 3 and 4 with cursor resting at column 0 of line 5 (0-based line 4)
    expect(selectionLineRange(2, 0, 4, 0, false)).toEqual({ startLine: 3, endLine: 4 })
    expect(selectionLineRange(5, 3, 5, 3, true)).toEqual({ startLine: 6, endLine: 6 })
  })
})

describe('reference formatting', () => {
  it('formats in-project selection with native @file:line header and normalized fenced code block', () => {
    const out = formatSelectionReference({
      pathLabel: 'src/中文/demo.ts',
      inTargetProject: true,
      languageId: 'typescript',
      startLine: 10,
      endLine: 11,
      text: 'const a = 1\r\nconst b = 2\r\n',
    })
    expect(out).toBe('@src/中文/demo.ts:10-11\n```typescript\nconst a = 1\nconst b = 2\n```')
  })

  it('uses backtick header for paths with spaces or outside target project and escapes nested fences', () => {
    const out = formatSelectionReference({
      pathLabel: 'my docs/example file.md',
      inTargetProject: true,
      languageId: 'markdown',
      startLine: 1,
      endLine: 3,
      text: '```ts\nconst x = 1\n```',
    })
    expect(out).toBe('`my docs/example file.md:1-3`\n````markdown\n```ts\nconst x = 1\n```\n````')
  })

  it('formats deduplicated file and folder lists with appropriate mention syntax', () => {
    const text = formatFileReferences([
      { pathLabel: 'src/index.ts', inTargetProject: true },
      { pathLabel: 'docs/my guide.md', inTargetProject: true },
      { pathLabel: 'src/utils', inTargetProject: true, isFolder: true },
      { pathLabel: 'C:\\external\\note.txt', inTargetProject: false },
    ])
    expect(text).toBe('@src/index.ts `docs/my guide.md` @src/utils/ `C:/external/note.txt`')
  })
})

describe('binary detection', () => {
  it('identifies binary extensions and NUL-byte buffers while allowing UTF-8 Chinese text', () => {
    expect(isBinaryExtension('res/icon.png')).toBe(true)
    expect(isBinaryExtension('src/index.ts')).toBe(false)
    expect(isBinaryBuffer(Uint8Array.of(0x89, 0x50, 0x4E, 0x47, 0x00, 0x01))).toBe(true)
    expect(isBinaryBuffer(Buffer.from('你好世界\r\nconst x = 42\n', 'utf8'))).toBe(false)
  })
})

describe('locateSnippetInDocument', () => {
  const snippet = 'function greet() {\n  return "hello"\n}'

  it('returns exact when lines still match (including CRLF documents)', () => {
    const doc = 'const a = 1\r\nfunction greet() {\r\n  return "hello"\r\n}\r\nconst b = 2'
    expect(locateSnippetInDocument(doc, 2, 4, snippet)).toEqual({
      status: 'exact',
      startColumn: 0,
      endColumn: 1,
      startLine: 2,
      endLine: 4,
    })
  })

  it('relocates uniquely when lines shifted due to edits above', () => {
    const doc = '// added 1\n// added 2\n// added 3\nconst a = 1\nfunction greet() {\n  return "hello"\n}\n'
    expect(locateSnippetInDocument(doc, 2, 4, snippet)).toEqual({
      status: 'relocated',
      startColumn: 0,
      endColumn: 1,
      startLine: 5,
      endLine: 7,
    })
  })

  it('returns ambiguous when snippet appears multiple times after edits', () => {
    const doc = `${snippet}\n// sep\n${snippet}\n`
    expect(locateSnippetInDocument(doc, 10, 12, snippet)).toEqual({
      status: 'ambiguous',
      count: 2,
    })
  })

  it('returns not_found when snippet was modified or removed', () => {
    const doc = 'function greet() {\n  return "changed"\n}\n'
    expect(locateSnippetInDocument(doc, 1, 3, snippet)).toEqual({
      status: 'not_found',
    })
  })
})

it('preserves UTF-16 columns, a final line break and unique relocation after a same-line edit', () => {
  expect(locateSnippetInDocument('😀 paint(paint)', 1, 1, 'paint', 9)).toMatchObject({ status: 'exact', startColumn: 9, endColumn: 14 })
  expect(locateSnippetInDocument('  paint(x)', 1, 1, 'paint', 0)).toMatchObject({ status: 'relocated', startColumn: 2, endColumn: 7 })
  expect(locateSnippetInDocument('a first\r\nnext\r\nend', 1, 2, 'first\nnext\n', 2))
    .toMatchObject({ status: 'exact', startLine: 1, startColumn: 2, endLine: 3, endColumn: 0 })
  expect(locateSnippetInDocument('paint paint', 1, 1, 'paint', 2).status).toBe('ambiguous')
})
