import type { Memento } from 'vscode'
import type { KettuDiffProvider } from '../src/diff'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, vi } from 'vitest'
import { createEditor } from '../src/editor'
import { messages } from '../src/i18n'
import { createSelectionHistory, hashSelectionText } from '../src/selectionHistory'

const ui = vi.hoisted(() => ({
  mode: 'auto',
  docText: '',
  workspaceFolders: [] as { uri: { scheme: string, fsPath: string } }[],
  textDocuments: [] as { uri: { scheme: string, fsPath: string } }[],
  showWarningMessage: vi.fn(async () => 'Open in Kettu'),
  showTextDocument: vi.fn(async (_doc: unknown, _options?: { selection?: unknown }) => ({ revealRange: vi.fn() })),
  executeCommand: vi.fn(),
}))

function makeMockDocument(text: string) {
  const lines = text.split('\n')
  return {
    lineCount: lines.length,
    lineAt: (i: number) => ({ text: lines[i] ?? '' }),
    getText(range?: { start: { line: number, character: number }, end: { line: number, character: number } }) {
      if (!range)
        return text
      if (range.start.line === range.end.line)
        return (lines[range.start.line] ?? '').slice(range.start.character, range.end.character)
      const head = (lines[range.start.line] ?? '').slice(range.start.character)
      const middle = lines.slice(range.start.line + 1, range.end.line)
      const tail = (lines[range.end.line] ?? '').slice(0, range.end.character)
      return [head, ...middle, tail].join('\n')
    },
  }
}

vi.mock('vscode', () => {
  class Position {
    constructor(public line: number, public character: number) {}
  }
  class Range {
    start: Position
    end: Position
    constructor(a: Position | number, b: Position | number, c?: number, d?: number) {
      if (typeof a === 'number') {
        this.start = new Position(a, b as number)
        this.end = new Position(c!, d!)
      }
      else {
        this.start = a
        this.end = b as Position
      }
    }
  }
  class Selection extends Range {}
  return {
    Position,
    Range,
    Selection,
    Uri: { file: (fsPath: string) => ({ fsPath }) },
    ViewColumn: { Active: 1, Beside: 2 },
    commands: ui,
    window: {
      visibleTextEditors: [],
      showWarningMessage: ui.showWarningMessage,
      showTextDocument: ui.showTextDocument,
    },
    workspace: {
      get textDocuments() { return ui.textDocuments },
      get workspaceFolders() { return ui.workspaceFolders },
      getConfiguration: () => ({ get: () => ui.mode }),
      openTextDocument: vi.fn(async () => makeMockDocument(ui.docText)),
    },
  }
})

function storage() {
  const map = new Map<string, unknown>()
  const state = {
    get: <T>(key: string, fallback?: T) => (map.has(key) ? map.get(key) : fallback),
    update: async (key: string, next: unknown) => { map.set(key, structuredClone(next)) },
  } as unknown as Memento
  return state
}

it('restores character metadata without storing a path or source text', () => {
  const state = storage()
  const fsPath = '/secret/file.ts'
  const entry = { fsPath, startLine: 2, endLine: 2, startColumn: 5, endPosLine: 2, endColumn: 20, text: 'private content\r\n' }
  const history = createSelectionHistory(state)
  history.storeSnapshot(entry)
  expect(JSON.stringify(state.get('kettu.selectionHistory.v1'))).not.toMatch(/secret|private content/)
  expect(JSON.stringify(state.get('kettu.selectionRanges.v1'))).not.toMatch(/secret|private content/)
  // In-memory lookup retains text for same-session relocation
  expect(history.lookupRange(fsPath, 2, 2)).toEqual({
    startColumn: 5,
    endPosLine: 2,
    endColumn: 20,
    textHash: hashSelectionText('private content\n'),
    text: 'private content\n',
  })
  // After reload, range lookup restores columns and text hash without persisting raw source
  const restored = createSelectionHistory(state)
  expect(restored.lookup(fsPath, 2, 2, 'private content')).toEqual({ startColumn: 5, text: 'private content\n' })
  expect(restored.lookup(fsPath, 2, 2, 'changed')).toBeUndefined()
  expect(restored.lookupRange(fsPath, 2, 2)).toEqual({
    startColumn: 5,
    endPosLine: 2,
    endColumn: 20,
    textHash: hashSelectionText('private content\n'),
    text: undefined,
  })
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

it('reuses an open external draft document in auto and prompts before opening another one', async () => {
  const editor = createEditor(messages('en'), {} as KettuDiffProvider, () => false, storage())
  const path = await realpath(fileURLToPath(import.meta.url))
  const payload = { path, projectPath: tmpdir(), line: null, fromDraft: true }
  const doc = { uri: { scheme: 'file', fsPath: path } }
  ui.mode = 'auto'
  ui.workspaceFolders = []
  ui.textDocuments = [doc]
  ui.showWarningMessage.mockClear()
  ui.showTextDocument.mockClear()
  expect(await editor.handleOpenFile(payload)).toBe(true)
  expect(ui.showTextDocument).toHaveBeenCalledWith(doc, expect.objectContaining({ preview: true }))
  expect(ui.showWarningMessage).not.toHaveBeenCalled()
  ui.textDocuments = []
  ui.showWarningMessage.mockResolvedValueOnce('Cancel')
  expect(await editor.handleOpenFile(payload)).toBe(true)
  expect(ui.showWarningMessage).toHaveBeenCalledOnce()
  expect(ui.showTextDocument).toHaveBeenCalledOnce()
  ui.showWarningMessage.mockResolvedValueOnce('Open in VS Code')
  expect(await editor.handleOpenFile(payload)).toBe(true)
  expect(ui.showTextDocument).toHaveBeenCalledTimes(2)
  ui.mode = 'kettu'
  expect(await editor.handleOpenFile(payload)).toBe(false)
  expect(ui.showTextDocument).toHaveBeenCalledTimes(2)
})

it('reuses the exact external document opened through a directory alias before its real path', async ({ onTestFinished }) => {
  const root = await mkdtemp(join(tmpdir(), 'kettu-ref-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const dir = join(root, 'real')
  const alias = join(root, 'alias')
  await mkdir(dir)
  await writeFile(join(dir, 'nest-cli.json'), '{}')
  await symlink(dir, alias, 'junction')
  const path = join(alias, 'nest-cli.json')
  const original = { uri: { scheme: 'file', fsPath: path } }
  const canonical = { uri: { scheme: 'file', fsPath: await realpath(path) } }
  const editor = createEditor(messages('en'), {} as KettuDiffProvider, () => false, storage())
  ui.mode = 'auto'
  ui.workspaceFolders = []
  ui.showWarningMessage.mockClear()
  ui.showTextDocument.mockClear()
  const payload = { path, projectPath: tmpdir(), line: null, fromDraft: true }
  for (const documents of [[original], [canonical, original], [canonical]]) {
    ui.textDocuments = documents
    expect(await editor.handleOpenFile(payload)).toBe(true)
    expect(ui.showWarningMessage).not.toHaveBeenCalled()
    expect(ui.showTextDocument.mock.calls.at(-1)?.[0]).toBe(documents.includes(original) ? original : canonical)
  }
  ui.textDocuments = []
})

it('restores exact partial-line selections from compact draft chips before and after reload', async () => {
  const path = fileURLToPath(import.meta.url)
  const dir = path.slice(0, path.lastIndexOf(path.includes('\\') ? '\\' : '/'))
  ui.workspaceFolders = [{ uri: { scheme: 'file', fsPath: dir } }]
  ui.mode = 'vscode'
  ui.showTextDocument.mockClear()

  const state = storage()
  const editor = createEditor(messages('en'), {} as KettuDiffProvider, () => false, state)
  editor.storeSnapshot({
    fsPath: path,
    startLine: 1,
    startColumn: 6,
    endLine: 2,
    endPosLine: 2,
    endColumn: 14,
    text: 'first = 1\nconst second =',
  })

  const file = basename(path)

  // Same-session relocation when a line is inserted above
  ui.docText = '// header\nconst first = 1\nconst second = 2'
  expect(await editor.handleOpenFile({ path: file, projectPath: dir, line: 1, endLine: 2, fromDraft: true })).toBe(true)
  expect(ui.showTextDocument.mock.calls.at(-1)?.[1]?.selection).toMatchObject({
    start: { line: 1, character: 6 },
    end: { line: 2, character: 14 },
  })

  // Fresh editor after reload: exact match via persisted textHash
  const reloaded = createEditor(messages('en'), {} as KettuDiffProvider, () => false, state)
  ui.docText = 'const first = 1\nconst second = 2'
  expect(await reloaded.handleOpenFile({ path: file, projectPath: dir, line: 1, endLine: 2, fromDraft: true })).toBe(true)
  expect(ui.showTextDocument.mock.calls.at(-1)?.[1]?.selection).toMatchObject({
    start: { line: 0, character: 6 },
    end: { line: 1, character: 14 },
  })

  // After reload when file text changed: gracefully falls back to whole-line selection
  ui.docText = 'const renamed = 1\nconst other = 2'
  expect(await reloaded.handleOpenFile({ path: file, projectPath: dir, line: 1, endLine: 2, fromDraft: true })).toBe(true)
  expect(ui.showTextDocument.mock.calls.at(-1)?.[1]?.selection).toMatchObject({
    start: { line: 0, character: 0 },
    end: { line: 1, character: 15 },
  })

  ui.workspaceFolders = []
})
