import { extname } from 'node:path'
import { toPosixSlashes } from './paths'

export const MAX_FILE_REFERENCE_BYTES = 1024 * 1024 // 1 MB

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.ico',
  '.icns',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.tgz',
  '.7z',
  '.rar',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.wasm',
  '.node',
  '.bin',
  '.dat',
  '.db',
  '.sqlite',
  '.sqlite3',
  '.mp3',
  '.mp4',
  '.mov',
  '.avi',
  '.wav',
  '.flac',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.vsix',
  '.jar',
  '.class',
  '.pyc',
  '.o',
  '.a',
  '.lib',
])

// Matches Kettu's chips.ts MENTION disallowed characters (whitespace + CJK punctuation).
const BREAKS_KETTU_MENTION = /[\s\u3001-\u303F\uFF01-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65]/

export interface LineRange {
  startLine: number
  endLine: number
}

/**
 * Converts 0-based VS Code selection coordinates into 1-based inclusive line numbers.
 * When a multi-line selection ends at column 0 of the next line, that trailing line is not counted.
 */
export function selectionLineRange(
  startLine0: number,
  _startChar: number,
  endLine0: number,
  endChar: number,
  isEmpty: boolean,
): LineRange {
  const startLine = startLine0 + 1
  if (isEmpty)
    return { startLine, endLine: startLine }
  const adjustedEnd0 = endLine0 > startLine0 && endChar === 0 ? endLine0 - 1 : endLine0
  return { startLine, endLine: Math.max(startLine, adjustedEnd0 + 1) }
}

export function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

export function canUseAtMention(pathLabel: string, inTargetProject: boolean): boolean {
  if (!inTargetProject || !pathLabel)
    return false
  return !BREAKS_KETTU_MENTION.test(pathLabel)
}

export function formatPathHeader(
  pathLabel: string,
  inTargetProject: boolean,
  range?: LineRange | null,
  isFolder = false,
): string {
  const cleanPath = toPosixSlashes(pathLabel).replace(/^\/+/, isAbsoluteLike(pathLabel) ? '/' : '')
  const suffixed = isFolder ? (cleanPath.endsWith('/') ? cleanPath : `${cleanPath}/`) : cleanPath
  const rangePart = range
    ? range.endLine > range.startLine
      ? `:${range.startLine}-${range.endLine}`
      : `:${range.startLine}`
    : ''
  if (canUseAtMention(suffixed, inTargetProject))
    return `@${suffixed}${rangePart}`
  return `\`${suffixed}${rangePart}\``
}

function isAbsoluteLike(pathLabel: string): boolean {
  return pathLabel.startsWith('/') || /^[a-z]:[\\/]/i.test(pathLabel)
}

/**
 * Picks a Markdown fence of backticks longer than any backtick run inside `code`.
 */
function pickFence(code: string): string {
  let maxRun = 2
  for (const match of code.matchAll(/`+/g)) {
    if (match[0].length > maxRun)
      maxRun = match[0].length
  }
  return '`'.repeat(maxRun + 1)
}

export interface SelectionReferenceInput {
  pathLabel: string
  inTargetProject: boolean
  languageId?: string
  startLine: number
  endLine: number
  text: string
}

/**
 * Formats a code selection into a Kettu-friendly reference block:
 * - `@relPath:start-end` header (when inside target project & mention-safe) or backtick path
 * - Fenced code block preserving exact buffer text (including unsaved edits & normalized line endings)
 */
export function formatSelectionReference(input: SelectionReferenceInput): string {
  const header = formatPathHeader(input.pathLabel, input.inTargetProject, {
    startLine: input.startLine,
    endLine: input.endLine,
  })
  const normalized = normalizeLineEndings(input.text).replace(/\n$/, '')
  const lang = (input.languageId || '').replace(/[^\w+-]/g, '')
  const fence = pickFence(normalized)
  return `${header}\n${fence}${lang}\n${normalized}\n${fence}`
}

export interface FileReferenceItem {
  pathLabel: string
  inTargetProject: boolean
  isFolder?: boolean
}

export function formatFileReferences(items: readonly FileReferenceItem[]): string {
  return items
    .map(item => formatPathHeader(item.pathLabel, item.inTargetProject, null, item.isFolder === true))
    .join(' ')
}

export function isBinaryExtension(filePath: string): boolean {
  return BINARY_EXTENSIONS.has(extname(filePath).toLowerCase())
}

export function isBinaryBuffer(buffer: Uint8Array): boolean {
  const sampleLength = Math.min(buffer.byteLength, 8192)
  if (sampleLength === 0)
    return false
  let suspicious = 0
  for (let i = 0; i < sampleLength; i++) {
    const byte = buffer[i]!
    if (byte === 0)
      return true
    if (byte < 7 || (byte > 14 && byte < 32))
      suspicious++
  }
  return suspicious / sampleLength > 0.1
}

export interface ReferenceSnapshot {
  fsPath: string
  startLine: number
  startColumn: number
  endLine: number
  text: string
}

/** VS Code columns and JavaScript string offsets are both UTF-16 code units. */
export function locateSnippetInDocument(
  documentText: string,
  startLine: number,
  endLine: number,
  expectedText: string,
  startColumn = 0,
) {
  const doc = normalizeLineEndings(documentText)
  const expected = normalizeLineEndings(expectedText)
  const parts = expected.split('\n')
  const last = parts.at(-1)!
  if (!expected || endLine !== startLine + parts.length - 1 - Number(expected.endsWith('\n')))
    return { status: 'not_found' } as const

  function located(status: 'exact' | 'relocated', line: number, column: number) {
    return {
      status,
      startLine: line,
      startColumn: column,
      endLine: line + parts.length - 1,
      endColumn: parts.length === 1 ? column + last.length : last.length,
    }
  }

  let offset = 0
  for (let line = 1; line < startLine; line++) {
    offset = doc.indexOf('\n', offset) + 1
    if (!offset)
      break
  }
  const lineEnd = doc.indexOf('\n', offset)
  if ((startLine === 1 || offset > 0) && offset + startColumn <= (lineEnd < 0 ? doc.length : lineEnd)
    && doc.startsWith(expected, offset + startColumn)) {
    return located('exact', startLine, startColumn)
  }

  const first = doc.indexOf(expected)
  if (first < 0)
    return { status: 'not_found' } as const
  if (doc.includes(expected, first + 1))
    return { status: 'ambiguous', count: 2 } as const
  const prefix = doc.slice(0, first)
  return located('relocated', prefix.split('\n').length, first - prefix.lastIndexOf('\n') - 1)
}
