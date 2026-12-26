import type { ExtensionContext, WebviewPanel } from 'vscode'
import type { ManagedView } from './view'
import { commands, env, Uri, ViewColumn, window, workspace } from 'vscode'
import { createEndpointProbe, createRecovery } from './connection'
import { DIFF_SCHEME, KettuDiffProvider } from './diff'
import { createEditor } from './editor'
import { detectLocale, messages } from './i18n'
import { waitForInsertTarget } from './insertTarget'
import { createPairings } from './pairing'
import { createReferenceCommand } from './referenceCommand'
import { configuredAutoOpenWorkspace, configuredFileOpenMode, configuredPort } from './settings'
import { createStatusBar } from './statusBar'
import { createViewMount, isWebviewPanel } from './view'
import { createWorkspaceController } from './workspaceController'

export function activate(context: ExtensionContext) {
  const t = messages(detectLocale(env.language))
  const pairings = createPairings(context.secrets)
  const diffProvider = new KettuDiffProvider()

  let panel: WebviewPanel | undefined
  let activityClock = 0
  const views = new Set<ManagedView>()
  const viewListListeners = new Set<() => void>()

  const probeEndpoint = createEndpointProbe(configuredPort)
  const recovery = createRecovery(views, probeEndpoint)
  const status = createStatusBar(context, t, pickMostRecentView)
  const editor = createEditor(t, diffProvider, () => !!panel?.active, context.workspaceState)
  const projects = createWorkspaceController(t, async () => (await resolveReadyTargetView(true))?.view)
  const reference = createReferenceCommand(t, resolveReadyTargetView, pickMostRecentView, editor.storeSnapshot)
  const mount = createViewMount(context, t, pairings, probeEndpoint, views, {
    editor,
    touch: touchView,
    changed: notifyViews,
    updateStatus: status.update,
    resetStatus: status.reset,
    workspaceSnapshot: projects.handleWorkspaceSnapshot,
  })

  function notifyViews() {
    recovery.update()
    for (const listener of viewListListeners) listener()
  }

  function touchView(view: ManagedView) {
    const previous = pickMostRecentView()
    view.lastActiveAt = ++activityClock
    notifyViews()
    if (previous !== view || !view.endpoint)
      status.update()
  }

  function pickMostRecentView(): ManagedView | undefined {
    let latest: ManagedView | undefined
    for (const view of views) {
      if (!view.disposed && (!latest || view.lastActiveAt > latest.lastActiveAt))
        latest = view
    }
    return latest
  }

  async function resolveReadyTargetView(forWorkspace = false) {
    const target = await waitForInsertTarget(pickMostRecentView, viewListListeners, (view) => {
      if (!view)
        return commands.executeCommand('kettu.sidebar.focus')
      if (isWebviewPanel(view.owner))
        view.owner.reveal(undefined, true)
      else
        view.owner.show?.(true)
    }, forWorkspace ? view => view.workspaceReady : undefined)
    if (typeof target === 'string') {
      void window.showWarningMessage(target === 'changed' ? t.waitingTargetChanged : t.composerNotReady)
      return null
    }
    return target
  }

  context.subscriptions.push(
    recovery,
    status.statusBar,
    diffProvider,
    workspace.registerTextDocumentContentProvider(DIFF_SCHEME, diffProvider),
    window.registerWebviewViewProvider('kettu.sidebar', {
      resolveWebviewView: webviewView => mount(webviewView, 'sidebar'),
    }, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    commands.registerCommand('kettu.open', async () => {
      await commands.executeCommand('kettu.sidebar.focus')
      const sidebar = [...views].find(v => v.kind === 'sidebar' && !v.disposed)
      if (sidebar)
        touchView(sidebar)
    }),
    commands.registerCommand('kettu.reload', () => {
      status.reset()
      views.forEach(v => void v.render())
    }),
    commands.registerCommand('kettu.forget', async () => {
      const endpoint = await probeEndpoint()
      status.reset()
      await pairings.forget(endpoint.port)
    }),
    commands.registerCommand('kettu.editor', () => {
      if (panel) {
        panel.reveal()
        const editorView = [...views].find(v => v.kind === 'editor' && !v.disposed)
        if (editorView)
          touchView(editorView)
        return
      }
      panel = window.createWebviewPanel('kettu.editor', 'Kettu', ViewColumn.Active, {
        retainContextWhenHidden: true,
      })
      panel.iconPath = Uri.joinPath(context.extensionUri, 'res', 'panel.svg')
      panel.onDidDispose(() => {
        panel = undefined
      })
      mount(panel, 'editor')
    }),
    commands.registerCommand('kettu.reference', reference),
    commands.registerCommand('kettu.referenceLine', () => reference(undefined, undefined, true)),
    commands.registerCommand('kettu.addWorkspace', projects.handleAddWorkspaceCommand),
    commands.registerCommand('kettu.addProject', projects.handleAddProjectCommand),
    commands.registerCommand('kettu.status', status.show),
    commands.registerCommand('kettu.copyDiagnostics', status.copyDiagnostics),
    workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('kettu.autoOpenWorkspace') || event.affectsConfiguration('kettu.addWorkspaceMode'))
        refreshWorkspaces()
      if (event.affectsConfiguration('kettu.port')) {
        projects.reset()
        status.reset()
        views.forEach(v => void v.render())
      }
      if (event.affectsConfiguration('kettu.fileOpenMode')) {
        const mode = configuredFileOpenMode()
        views.forEach(v => void v.post({ type: 'config.update', fileOpenMode: mode }))
      }
    }),
    workspace.onDidChangeWorkspaceFolders(refreshWorkspaces),
  )

  function refreshWorkspaces() {
    projects.reset()
    if (!configuredAutoOpenWorkspace())
      return
    for (const v of views) {
      if (v.disposed || v.composerState.manualNavigation || v.composerState.hasDraft)
        continue
      v.workspaceMatchedForChannel = false
      void v.rpc.request('workspace.action', { kind: 'requestSnapshot' }).catch(() => {})
    }
  }
}
