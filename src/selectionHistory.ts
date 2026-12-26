import type { Memento } from 'vscode'
import type { ReferenceSnapshot } from './references'
import { createHash } from 'node:crypto'
import { normalizePathKey } from './paths'
import { normalizeLineEndings } from './references'

const storageKey = 'kettu.selectionHistory.v1'
const rangeStorageKey = 'kettu.selectionRanges.v1'

interface Entry {
  key: string
  column: number | null
  trailingBreak: boolean
}

interface RangeEntry {
  key: string
  startColumn: number
  endPosLine: number
  endColumn: number
  textHash: string
}

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

function keyOf(path: string, line: number, end: number, body: string) {
  return sha256(JSON.stringify([normalizePathKey(path), line, end, body]))
}

function rangeKeyOf(path: string, line: number, end: number) {
  return sha256(JSON.stringify([normalizePathKey(path), line, end]))
}

export function hashSelectionText(text: string) {
  return sha256(normalizeLineEndings(text))
}

function inferEndPosition(startLine: number, startColumn: number, text: string) {
  const parts = text.split('\n')
  const last = parts.at(-1)!
  return {
    endPosLine: startLine + parts.length - 1,
    endColumn: parts.length === 1 ? startColumn + last.length : last.length,
  }
}

// Never persist source text or file paths in workspaceState; only hashed range/text metadata is stored.
export function createSelectionHistory(state: Memento) {
  let entries = state.get<Entry[]>(storageKey, [])
  let ranges = state.get<RangeEntry[]>(rangeStorageKey, [])
  const liveText = new Map<string, string>()

  function storeSnapshot(snapshot: ReferenceSnapshot) {
    const { fsPath, startLine, startColumn, endLine } = snapshot
    const text = normalizeLineEndings(snapshot.text)
    const key = keyOf(fsPath, startLine, endLine, text.replace(/\n$/, ''))
    // Identical chips carry no column or trailing newline to disambiguate them.
    const previous = entries.find(item => item.key === key)
    const trailingBreak = text.endsWith('\n')
    const ambiguous = previous && (previous.column !== startColumn || previous.trailingBreak !== trailingBreak)
    const entry = { key, column: ambiguous ? null : startColumn, trailingBreak }
    entries = [entry, ...entries.filter(item => item.key !== key)].slice(0, 100)
    void Promise.resolve(state.update(storageKey, entries)).catch(() => { /* keep the in-memory index */ })

    const rKey = rangeKeyOf(fsPath, startLine, endLine)
    const inferred = inferEndPosition(startLine, startColumn, text)
    const rangeEntry: RangeEntry = {
      key: rKey,
      startColumn,
      endPosLine: snapshot.endPosLine ?? inferred.endPosLine,
      endColumn: snapshot.endColumn ?? inferred.endColumn,
      textHash: hashSelectionText(text),
    }
    ranges = [rangeEntry, ...ranges.filter(item => item.key !== rKey)].slice(0, 100)
    liveText.set(rKey, text)
    if (liveText.size > 100) {
      const oldest = liveText.keys().next().value
      if (oldest !== undefined)
        liveText.delete(oldest)
    }
    void Promise.resolve(state.update(rangeStorageKey, ranges)).catch(() => { /* keep the in-memory index */ })
  }

  function lookup(fsPath: string, line: number, end: number, body: string) {
    const normalized = normalizeLineEndings(body)
    const key = keyOf(fsPath, line, end, normalized)
    const entry = entries.find(item => item.key === key)
    if (!entry || entry.column === null)
      return undefined
    return { startColumn: entry.column, text: normalized + (entry.trailingBreak ? '\n' : '') }
  }

  function lookupRange(fsPath: string, line: number, end: number) {
    const rKey = rangeKeyOf(fsPath, line, end)
    const entry = ranges.find(item => item.key === rKey)
    if (!entry)
      return undefined
    return {
      startColumn: entry.startColumn,
      endPosLine: entry.endPosLine,
      endColumn: entry.endColumn,
      textHash: entry.textHash,
      text: liveText.get(rKey),
    }
  }

  return { storeSnapshot, lookup, lookupRange }
}
