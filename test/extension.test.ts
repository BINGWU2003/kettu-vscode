import type { ExtensionContext } from 'vscode'
import { beforeEach, expect, it, vi } from 'vitest'
import { activate } from '../src/index'

const host = vi.hoisted(() => {
  const registered = new Map<string, (...args: unknown[]) => Promise<void>>()
  const subscribe = () => ({ dispose() {} })
  const status = { text: '', show() {}, hide() {} }
  const ui = {
    buffer: 'foo',
    metadata: JSON.stringify({ tag: 'v1.2.3', commit: 'abcdef01'.repeat(5) }),
    writeText: vi.fn(async (_text: string) => {}),
    openExternal: vi.fn(async (_uri: URL) => true),
    showQuickPick: vi.fn(async (_items: { label: string, detail?: string }[]) => undefined),
    showInformationMessage: vi.fn(),
    sidebar: undefined as undefined | { resolveWebviewView: (view: unknown) => void },
    showWarningMessage: vi.fn(async (_message: string) => undefined),
    showErrorMessage: vi.fn(async (_message: string) => undefined),
    setStatusBarMessage: vi.fn(),
    createStatusBarItem: () => status,
    registerWebviewViewProvider: (_id: string, provider: { resolveWebviewView: (view: unknown) => void }) => { ui.sidebar = provider },
    activeTextEditor: {
      document: {
        uri: { scheme: 'file', fsPath: '/project/sample.ts' },
        languageId: 'typescript',
        isDirty: false,
        getText: (): string => ui.buffer,
        lineAt: () => ({
          text: 'foo',
          range: { isEmpty: false, start: { line: 0, character: 0 }, end: { line: 0, character: 3 } },
        }),
      },
      selection: { isEmpty: false, start: { line: 0, character: 0 }, end: { line: 0, character: 3 } },
    },
  }
  return { ui, registered, subscribe, status, execute: vi.fn(async (_id: string) => {}) }
})

vi.mock('node:fs/promises', async importOriginal => ({
  ...await importOriginal<typeof import('node:fs/promises')>(),
  readFile: async (file: string) => file.endsWith('upstream.json') ? host.ui.metadata : '<html lang="en"><head></head></html>',
  stat: async () => ({ isDirectory: () => false, size: 12 }),
  open: async () => ({
    read: async (buf: Uint8Array) => {
      buf.set([102, 111, 111])
      return { bytesRead: 3 }
    },
    close: async () => {},
  }),
}))
vi.mock('vscode', () => ({
  Uri: { joinPath: () => ({ fsPath: '/dist/web' }), parse: (url: string) => new URL(url) },
  StatusBarAlignment: { Right: 1 },
  ThemeColor: class {},
  EventEmitter: class {},
  version: '1.100.0',
  env: { language: 'en', clipboard: { writeText: host.ui.writeText }, openExternal: host.ui.openExternal },
  window: host.ui,
  commands: {
    registerCommand: (id: string, handler: (...args: unknown[]) => Promise<void>) => host.registered.set(id, handler),
    executeCommand: host.execute,
  },
  workspace: {
    getConfiguration: () => ({ get: (key: string, fallback: unknown) => key === 'port' ? 12345 : fallback }),
    onDidChangeConfiguration: host.subscribe,
    onDidChangeWorkspaceFolders: host.subscribe,
    registerTextDocumentContentProvider: host.subscribe,
  },
}))

beforeEach(() => {
  vi.clearAllMocks()
  host.ui.buffer = 'foo'
  host.ui.activeTextEditor.document.isDirty = false
  host.ui.activeTextEditor.selection = { isEmpty: false, start: { line: 0, character: 0 }, end: { line: 0, character: 3 } }
  activate({ extension: { packageJSON: { version: '0.4.2' } }, extensionUri: { fsPath: '/extension' }, subscriptions: [], workspaceState: { get: () => [], update: async () => {} }, secrets: { onDidChange: host.subscribe } } as unknown as ExtensionContext)
})

function mountSidebar() {
  let receive: (message: unknown) => void
  let channel = ''
  const sent: unknown[] = []
  const webview = {
    html: '',
    onDidReceiveMessage(fn: typeof receive) {
      receive = fn
      return host.subscribe()
    },
    async postMessage(message: { type: string, request: string }) {
      sent.push(message)
      if (message.type === 'composer.insert')
        receive({ channel, type: 'composer.insert.reply', request: message.request, result: { ok: true } })
      return true
    },
  }
  host.ui.sidebar!.resolveWebviewView({
    visible: true,
    webview,
    onDidDispose: host.subscribe,
    onDidChangeVisibility: host.subscribe,
  })
  return {
    sent,
    loaded: () => vi.waitFor(() => {
      channel = webview.html.match(/data-channel="([^"]+)"/)?.[1] ?? ''
      expect(channel).not.toBe('')
    }),
    send: (message: object) => receive({ channel, ...message }),
  }
}

it('opens only current-page HTTP(S) requests externally and reports failures without retrying', async () => {
  const sidebar = mountSidebar()
  await sidebar.loaded()
  const type = 'host.openExternal'
  const url = 'https://example.org/docs?x=1#section'
  sidebar.send({ type, request: 'old', payload: { url }, channel: 'stale' })
  for (const invalid of ['file:///tmp/test', 'command:example', 'javascript:void(0)', 'vscode://test', 'https://'])
    sidebar.send({ type, request: invalid, payload: { url: invalid } })
  expect(host.ui.openExternal).not.toHaveBeenCalled()
  host.ui.openExternal.mockResolvedValueOnce(true).mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('failed'))
  for (const request of ['success', 'declined', 'error'])
    sidebar.send({ type, request, payload: { url } })
  await vi.waitFor(() => expect(sidebar.sent).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'host.openExternal.reply', request: 'success', result: true }),
    expect.objectContaining({ request: 'declined', result: false }),
    expect.objectContaining({ request: 'error', failed: true }),
  ])))
  expect(host.ui.openExternal).toHaveBeenCalledTimes(3)
  expect(host.ui.openExternal).toHaveBeenCalledWith(new URL(url))
})

it('shows connecting without an offline warning while opening a healthy desktop', async () => {
  const sidebar = mountSidebar()
  await sidebar.loaded()
  expect(host.status.text).toContain('Connecting')
  sidebar.send({ type: 'link.state', payload: { state: 'connected', hostName: 'Desktop' } })
  expect(host.status.text).toContain('Desktop')
  expect(host.ui.showWarningMessage).not.toHaveBeenCalled()
})

const ready = {
  ready: true,
  focused: true,
  sessionId: 'A',
  projectPath: '/project',
  hasDraft: false,
  manualNavigation: false,
  viewKind: 'session',
}

it('distinguishes editor context, explorer context, and shortcut invocations on the shared kettu.reference command', async () => {
  const sidebar = mountSidebar()
  await sidebar.loaded()
  sidebar.send({ type: 'view.state', state: ready })
  const uri = host.ui.activeTextEditor.document.uri
  host.ui.activeTextEditor.selection.isEmpty = true

  // Editor context menu passes (activeEditorUri) -> references current nonempty line
  await host.registered.get('kettu.reference')!(uri)
  // Shortcut passes no args -> references whole file
  await host.registered.get('kettu.reference')!()
  // Explorer context passes (clickedUri, [selectedUris]) -> references whole file even when active
  await host.registered.get('kettu.reference')!(uri, [uri])

  expect(sidebar.sent).toMatchObject([
    { type: 'composer.insert', payload: { text: '@sample.ts:1' } },
    { type: 'composer.insert', payload: { text: '@sample.ts' } },
    { type: 'composer.insert', payload: { text: '@sample.ts' } },
  ])
})

it('captures the invoked selection range before waiting and notifies when the file has unsaved edits', async () => {
  const sidebar = mountSidebar()
  await sidebar.loaded()
  host.ui.activeTextEditor.document.isDirty = true
  host.ui.activeTextEditor.selection = { isEmpty: false, start: { line: 1, character: 2 }, end: { line: 3, character: 5 } }
  const inserting = host.registered.get('kettu.reference')!()
  host.ui.activeTextEditor.selection = { isEmpty: false, start: { line: 8, character: 0 }, end: { line: 9, character: 1 } }
  sidebar.send({ type: 'view.state', state: ready })
  await inserting
  expect(sidebar.sent).toMatchObject([{ type: 'composer.insert', payload: { text: '@sample.ts:2-4' } }])
  expect(host.ui.setStatusBarMessage).toHaveBeenCalledWith(expect.stringContaining('unsaved'), 4500)
})

it('does not steal focus or insert into a different session when the pending view changes', async () => {
  const sidebar = mountSidebar()
  await sidebar.loaded()
  sidebar.send({ type: 'view.state', state: { ...ready, ready: false } })
  const inserting = host.registered.get('kettu.reference')!()
  sidebar.send({ type: 'view.state', state: { ...ready, sessionId: 'B' } })
  await inserting
  expect(sidebar.sent).toEqual([])
  expect(host.execute).not.toHaveBeenCalled()
  expect(host.ui.showWarningMessage).toHaveBeenCalledWith(expect.stringContaining('changed'))
})

it('stops waiting when the link is explicitly revoked', async () => {
  const sidebar = mountSidebar()
  await sidebar.loaded()
  const inserting = host.registered.get('kettu.reference')!()
  sidebar.send({ type: 'link.state', payload: { state: 'stopped', reason: 'removed' } })
  sidebar.send({ type: 'view.state', state: ready })
  await inserting
  expect(sidebar.sent).toEqual([])
  expect(host.ui.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('revoked'), 'Forget Pairing')
})

it('shows the packaged and live versions and copies only shareable diagnostic fields', async () => {
  const sidebar = mountSidebar()
  await sidebar.loaded()
  sidebar.send({ type: 'link.state', payload: { state: 'connected', hostName: 'private-laptop', deviceName: 'personal', hostVersion: '1.2.4' } })
  await host.registered.get('kettu.status')!()
  const copy = host.ui.showQuickPick.mock.calls[0]![0].find(item => item.label.includes('Copy Diagnostics'))
  expect(copy?.detail).toContain('0.4.2')
  expect(copy?.detail).toContain('v1.2.3')
  expect(copy?.detail).toContain('abcdef01')
  expect(copy?.detail).toContain('1.2.4')
  expect(host.ui.writeText).not.toHaveBeenCalled()
  await host.registered.get('kettu.copyDiagnostics')!()
  const report = host.ui.writeText.mock.calls[0]![0]
  expect(report).toContain('Desktop: 1.2.4')
  expect(report).toContain('Connection: connected')
  expect(report).toContain('VS Code: 1.100.0')
  expect(report).not.toMatch(/private-laptop|personal|12345|sample.ts/)
  sidebar.send({ type: 'link.state', payload: { state: 'reconnecting', reason: '/secret/path' } })
  await host.registered.get('kettu.copyDiagnostics')!()
  expect(host.ui.writeText.mock.calls[1]![0]).not.toMatch(/secret|1\.2\.4/)
})

it('keeps diagnostics available before opening a view with no usable Web metadata', async () => {
  const original = host.ui.metadata
  try {
    host.ui.metadata = 'broken'
    await host.registered.get('kettu.copyDiagnostics')!()
    const text = host.ui.writeText.mock.calls[0]![0]
    expect(text).toContain('Connection: inactive')
    expect(text).toContain('Embedded Web: unknown')
    expect(text).toContain('Desktop: unknown')
  }
  finally {
    host.ui.metadata = original
  }
})

it('reports clipboard failure without echoing the underlying error or claiming success', async () => {
  host.ui.writeText.mockRejectedValueOnce(new Error('private details'))
  await host.registered.get('kettu.copyDiagnostics')!()
  expect(host.ui.showInformationMessage).not.toHaveBeenCalled()
  expect(host.ui.showErrorMessage).toHaveBeenCalledWith(expect.stringMatching(/clipboard/))
  expect(host.ui.showErrorMessage.mock.calls[0]![0]).not.toContain('private details')
})
