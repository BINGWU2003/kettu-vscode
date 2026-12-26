import type { Memento } from 'vscode'
import type { KettuDiffProvider } from '../src/diff'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { expect, it, vi } from 'vitest'
import { createEditor } from '../src/editor'
import { messages } from '../src/i18n'
import { createSelectionHistory } from '../src/selectionHistory'

const ui = vi.hoisted(() => ({
  mode: 'auto',
  showWarningMessage: vi.fn(async () => 'Open in Kettu'),
  executeCommand: vi.fn(),
}))
vi.mock('vscode', () => ({
  commands: ui,
  window: ui,
  workspace: {
    workspaceFolders: [],
    getConfiguration: () => ({ get: () => ui.mode }),
  },
}))

function storage() {
  let value: unknown = []
  const state = {
    get: () => value,
    update: async (_key: string, next: unknown) => { value = structuredClone(next) },
  } as unknown as Memento
  return state
}

it('restores character metadata without storing a path or source text', () => {
  const state = storage()
  const fsPath = '/secret/file.ts'
  const entry = { fsPath, startLine: 2, endLine: 2, startColumn: 5, text: 'private content\r\n' }
  createSelectionHistory(state).storeSnapshot(entry)
  expect(JSON.stringify(state.get('kettu.selectionHistory.v1'))).not.toMatch(/secret|private content/)
  const restored = createSelectionHistory(state)
  expect(restored.lookup(fsPath, 2, 2, 'private content')).toEqual({ startColumn: 5, text: 'private content\n' })
  expect(restored.lookup(fsPath, 2, 2, 'changed')).toBeUndefined()
})

it('does not guess which column was selected for identical chips on one line', () => {
  const state = storage()
  const history = createSelectionHistory(state)
  const entry = { fsPath: '/file.ts', startLine: 1, endLine: 1, startColumn: 0, text: 'x' }
  history.storeSnapshot(entry)
  history.storeSnapshot({ ...entry, startColumn: 4 })
  expect(createSelectionHistory(state).lookup(entry.fsPath, 1, 1, 'x')).toBeUndefined()
})

it('previews outside files, folders and diffs without prompting in auto mode', async () => {
  const editor = createEditor(messages('en'), {} as KettuDiffProvider, () => false, storage())
  const path = fileURLToPath(import.meta.url)
  const file = { path, projectPath: tmpdir(), line: null }
  expect(await editor.handleOpenFile(file)).toBe(false)
  expect(await editor.handleRevealFolder({ ...file, path: tmpdir() })).toBe(false)
  for (const name of [path, `${path}.deleted`])
    expect(await editor.handleOpenDiff({ ...file, path: name, ref: null, oldText: 'a', newText: null })).toBe(false)
  expect(ui.showWarningMessage).not.toHaveBeenCalled()
  expect(ui.executeCommand).not.toHaveBeenCalled()
  ui.mode = 'vscode'
  await editor.handleOpenFile(file)
  expect(ui.showWarningMessage).toHaveBeenCalledOnce()
})
