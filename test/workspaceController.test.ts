import type { ManagedView } from '../src/view'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import { messages } from '../src/i18n'
import { createWorkspaceController } from '../src/workspaceController'

const ui = vi.hoisted(() => ({
  mode: 'prompt',
  folders: [] as { uri: { scheme: string, fsPath: string } }[],
  showInformationMessage: vi.fn(async (..._args: string[]) => 'Add Project'),
  showOpenDialog: vi.fn(),
  showWarningMessage: vi.fn(),
  showQuickPick: vi.fn(),
}))

vi.mock('vscode', () => ({
  window: ui,
  workspace: {
    getConfiguration: () => ({ get: (key: string, fallback: unknown) => key === 'addWorkspaceMode' ? ui.mode : fallback }),
    get workspaceFolders() { return ui.folders },
  },
}))

const snapshot = {
  projects: [],
  sessions: [],
  hasDraft: false,
  manualNavigation: false,
  currentProjectPath: null,
  currentSessionId: null,
  viewKind: 'launch' as const,
}

function makeView() {
  return {
    channel: 'a',
    endpoint: { port: 1234 },
    composerState: { hasDraft: false, manualNavigation: false },
    rpc: { request: vi.fn(async () => ({ ok: true })) },
  } as unknown as ManagedView
}

beforeEach(() => {
  vi.clearAllMocks()
  ui.mode = 'prompt'
  ui.folders = [{ uri: { scheme: 'file', fsPath: tmpdir() } }]
})

it.each(['prompt', 'always', 'never'])('applies the %s policy once across both views', async (mode) => {
  ui.mode = mode
  const controller = createWorkspaceController(messages('en'), async () => undefined)
  const view = makeView()
  const second = makeView()
  second.rpc = view.rpc
  await Promise.all([view, second].map(v => controller.handleWorkspaceSnapshot(v, snapshot)))
  expect(ui.showInformationMessage.mock.calls.filter(args => args.length > 1)).toHaveLength(mode === 'prompt' ? 1 : 0)
  expect(view.rpc.request).toHaveBeenCalledTimes(mode === 'never' ? 0 : 1)
})

it('ignores an old approval after a channel reload', async () => {
  const view = makeView()
  ui.showInformationMessage.mockImplementationOnce(async () => {
    view.channel = 'reloaded'
    return 'Add Project'
  })
  const controller = createWorkspaceController(messages('en'), async () => view)
  await controller.handleWorkspaceSnapshot(view, snapshot)
  expect(view.rpc.request).not.toHaveBeenCalled()
})

it('allows explicitly adding a local directory without a workspace and rejects remote schemes', async () => {
  ui.mode = 'never'
  ui.folders = []
  const view = makeView()
  const controller = createWorkspaceController(messages('en'), async () => view)
  ui.showOpenDialog.mockResolvedValueOnce([{ scheme: 'vscode-remote', fsPath: tmpdir() }])
  await controller.handleAddProjectCommand()
  expect(view.rpc.request).not.toHaveBeenCalled()
  ui.showOpenDialog.mockResolvedValueOnce([{ scheme: 'file', fsPath: tmpdir() }])
  await controller.handleAddProjectCommand()
  expect(view.rpc.request).toHaveBeenCalledWith('workspace.action', { kind: 'addProject', path: tmpdir(), automatic: false })
})

it('shares a project picker but skips the view that gained a draft while choosing', async () => {
  const controller = createWorkspaceController(messages('en'), async () => undefined)
  const first = makeView()
  const second = makeView()
  const projects = ['one', 'two'].map(name => ({ name, path: join(tmpdir(), name), folders: [tmpdir()] }))
  ui.showQuickPick.mockImplementationOnce(async (items) => {
    first.composerState.hasDraft = true
    return items[1]
  })
  await Promise.all([first, second].map(view => controller.handleWorkspaceSnapshot(view, { ...snapshot, projects })))
  expect(ui.showQuickPick).toHaveBeenCalledOnce()
  expect(first.rpc.request).not.toHaveBeenCalled()
  expect(second.rpc.request).toHaveBeenCalledWith('workspace.action', {
    kind: 'openNewSession',
    projectPath: join(tmpdir(), 'two'),
  })
})
