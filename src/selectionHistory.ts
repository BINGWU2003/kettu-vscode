import type { Memento } from 'vscode'
import type { ReferenceSnapshot } from './references'
import { createHash } from 'node:crypto'
import { normalizePathKey } from './paths'
import { normalizeLineEndings } from './references'

const storageKey = 'kettu.selectionHistory.v1'
interface Entry {
  key: string
  column: number | null
  trailingBreak: boolean
}

function keyOf(path: string, line: number, end: number, body: string) {
  return createHash('sha256').update(JSON.stringify([normalizePathKey(path), line, end, body])).digest('hex')
}

// The clicked chip supplies the fenced text even after reload. Never persist source or file paths.
export function createSelectionHistory(state: Memento) {
  let entries = state.get<Entry[]>(storageKey, [])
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
  }
  function lookup(fsPath: string, line: number, end: number, body: string) {
    const normalized = normalizeLineEndings(body)
    const key = keyOf(fsPath, line, end, normalized)
    const entry = entries.find(item => item.key === key)
    if (!entry || entry.column === null)
      return undefined
    return { startColumn: entry.column, text: normalized + (entry.trailingBreak ? '\n' : '') }
  }
  return { storeSnapshot, lookup }
}
