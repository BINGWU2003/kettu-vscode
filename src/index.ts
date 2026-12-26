import type { ExtensionContext, TextDocument, Webview, WebviewPanel, WebviewView } from 'vscode'
import type { DiagnosticState, EndpointProbe } from './diagnostics'
import type {
  FileOpenMode,
  LinkStatePayload,
  OpenDiffPayload,
  OpenFilePayload,
  ReferenceSnapshot,
  RevealFolderPayload,
  WebviewComposerState,
  WorkspaceSnapshot,
} from './protocol'
import type { FileReferenceItem } from './references'
import { randomUUID } from 'node:crypto'
import { open, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { commands, env, Position, Range, Selection, StatusBarAlignment, ThemeColor, Uri, ViewColumn, window, workspace } from 'vscode'
import { inspectLocalEndpoint, resolveDiagnosticState } from './diagnostics'
import { DIFF_SCHEME, KettuDiffProvider } from './diff'
import { detectLocale, messages } from './i18n'
import { createPairings } from './pairing'
import {
  detectGitWorktree,
  normalizePathKey,
  relativePosixIfInside,
  resolveVerifiedLocalPath,
  safeRealpath,
  toPosixSlashes,
} from './paths'
import {
  formatFileReferences,
  formatSelectionReference,
  isBinaryBuffer,
  isBinaryExtension,
  locateSnippetInDocument,
  MAX_FILE_REFERENCE_BYTES,
  selectionLineRange,
} from './references'
import { createTransportBridge } from './transport'
import { matchWorkspaceTarget } from './workspace'

function configuredPort(): number {
  return workspace.getConfiguration('kettu').get<number>('port', 0)
}

function configuredFileOpenMode(): FileOpenMode {
  return workspace.getConfiguration('kettu').get<FileOpenMode>('fileOpenMode', 'vscode') === 'kettu'
    ? 'kettu'
    : 'vscode'
}

function configuredAutoOpenWorkspace(): boolean {
  return workspace.getConfiguration('kettu').get<boolean>('autoOpenWorkspace', true)
}

async function probeEndpoint(): Promise<EndpointProbe> {
  return inspectLocalEndpoint(configuredPort())
}

async function page(view: Webview, root: Uri, channel: string, port: number, fileOpenMode: FileOpenMode) {
  const html = await readFile(join(root.fsPath, 'index.html'), 'utf8')
  const policy = [
    'default-src \'none\'',
    `script-src ${view.cspSource}`,
    `style-src ${view.cspSource} 'unsafe-inline'`,
    `font-src ${view.cspSource} data:`,
    `img-src ${view.cspSource} data: blob:`,
    `media-src ${view.cspSource} blob:`,
    `connect-src ${view.cspSource} blob:`,
    `worker-src ${view.cspSource} blob:`,
    'base-uri \'none\'',
    'form-action \'none\'',
  ].join('; ')
  return html
    .replace('<html ', `<html data-channel="${channel}" data-port="${port}" data-file-open-mode="${fileOpenMode}" `)
    .replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${policy}">`)
    .replace(/<link rel="(?:manifest|icon|apple-touch-icon)"[^>]*>/g, '')
    .replace(/(src|href)="\.\/(.*?)"/g, (_, attr, file) =>
      `${attr}="${view.asWebviewUri(Uri.joinPath(root, file))}"`)
}

function isWebviewPanel(owner: WebviewView | WebviewPanel): owner is WebviewPanel {
  return 'reveal' in owner
}

function lineSelection(doc: TextDocument, startLine: number, endLine?: number | null): Selection {
  const safeStart = Math.max(0, Math.min(doc.lineCount - 1, startLine - 1))
  const safeEnd = endLine && endLine >= startLine
    ? Math.max(safeStart, Math.min(doc.lineCount - 1, endLine - 1))
    : safeStart
  const startPos = new Position(safeStart, 0)
  const endPos = new Position(safeEnd, doc.lineAt(safeEnd).text.length)
  return new Selection(startPos, endPos)
}

async function readHeadBytes(fsPath: string, maxBytes = 8192): Promise<Uint8Array> {
  const handle = await open(fsPath, 'r')
  try {
    const buf = new Uint8Array(maxBytes)
    const { bytesRead } = await handle.read(buf, 0, maxBytes, 0)
    return buf.subarray(0, bytesRead)
  }
  finally {
    await handle.close()
  }
}

interface PendingReply {
  resolve: (data: any) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

interface ManagedView {
  id: string
  kind: 'sidebar' | 'editor'
  owner: WebviewView | WebviewPanel
  channel: string
  lastActiveAt: number
  disposed: boolean
  endpoint: EndpointProbe
  composerState: WebviewComposerState
  linkState: LinkStatePayload | null
  socketError: string | null
  hasEverConnected: boolean
  credentialsFailed: boolean
  workspaceMatchedForChannel: boolean
  render: () => Promise<void>
  post: (message: Record<string, unknown>) => PromiseLike<boolean>
  request: <T>(type: string, replyType: string, payload: Record<string, unknown>, timeoutMs?: number) => Promise<T>
  pendingReplies: Map<string, PendingReply>
  notifyReadyListeners: () => void
  onReadyChange: (listener: () => void) => () => void
}

const DEFAULT_COMPOSER_STATE: WebviewComposerState = {
  ready: false,
  focused: false,
  sessionId: null,
  projectPath: null,
  hasDraft: false,
  manualNavigation: false,
  viewKind: 'other',
}

export function activate(context: ExtensionContext) {
  const t = messages(detectLocale(env.language))
  const root = Uri.joinPath(context.extensionUri, 'dist', 'web')
  const pairings = createPairings(context.secrets)
  const diffProvider = new KettuDiffProvider()

  let panel: WebviewPanel | undefined
  let activityClock = 0
  const views = new Set<ManagedView>()
  const snapshots = new Map<string, ReferenceSnapshot>()
  const declinedAddPaths = new Set<string>()
  let pendingAddPrompt: Promise<boolean> | null = null
  let lastNotifiedDiag = ''
  const viewListListeners = new Set<() => void>()

  const statusBar = window.createStatusBarItem(StatusBarAlignment.Right, 100)
  statusBar.command = 'kettu.status'

  function touchView(view: ManagedView) {
    view.lastActiveAt = ++activityClock
    for (const listener of viewListListeners) listener()
  }

  function storeSnapshot(snapshot: ReferenceSnapshot) {
    snapshots.set(snapshot.id, snapshot)
    while (snapshots.size > 100) {
      const oldest = snapshots.keys().next().value
      if (!oldest)
        break
      snapshots.delete(oldest)
    }
  }

  function workspaceFolderPaths(): string[] {
    return (workspace.workspaceFolders ?? [])
      .filter(folder => folder.uri.scheme === 'file')
      .map(folder => folder.uri.fsPath)
  }

  function pickTargetTextColumn(): ViewColumn {
    const visibleEditor = window.visibleTextEditors.find(e => e.viewColumn !== undefined)
    if (panel?.active) {
      return visibleEditor?.viewColumn ?? ViewColumn.Beside
    }
    return ViewColumn.Active
  }

  function computeDiagnostic(): DiagnosticState {
    const list = [...views].sort((a, b) => b.lastActiveAt - a.lastActiveAt)
    const primary = list[0]
    if (!primary) {
      return { kind: 'reconnecting', port: configuredPort() }
    }
    return resolveDiagnosticState({
      endpoint: primary.endpoint,
      link: primary.linkState,
      socketError: primary.socketError,
      credentialsFailed: primary.credentialsFailed,
      hasEverConnected: primary.hasEverConnected,
    })
  }

  function updateStatusBar() {
    if (views.size === 0) {
      statusBar.hide()
      return
    }
    const diag = computeDiagnostic()
    statusBar.backgroundColor = undefined
    switch (diag.kind) {
      case 'connected':
        statusBar.text = `$(check) ${t.statusConnected(diag.hostName)}`
        statusBar.tooltip = t.diagConnected(diag.hostName, diag.hostVersion)
        lastNotifiedDiag = ''
        break
      case 'pairing':
        statusBar.text = `$(key) ${t.statusPairing}`
        statusBar.tooltip = t.diagPairing
        break
      case 'reconnecting':
        statusBar.text = `$(sync~spin) ${t.statusReconnecting}`
        statusBar.tooltip = t.diagReconnecting
        break
      case 'desktop_not_running':
        statusBar.text = `$(warning) ${t.statusDesktopNotRunning}`
        statusBar.tooltip = t.diagDesktopNotRunning
        statusBar.backgroundColor = new ThemeColor('statusBarItem.warningBackground')
        notifyDiagnosticOnce(diag, t.diagDesktopNotRunning, [t.actionReconnect, t.actionOpenSettings])
        break
      case 'direct_disabled':
        statusBar.text = `$(warning) ${t.statusDirectDisabled}`
        statusBar.tooltip = t.diagDirectDisabled
        statusBar.backgroundColor = new ThemeColor('statusBarItem.warningBackground')
        notifyDiagnosticOnce(diag, t.diagDirectDisabled, [t.actionReconnect, t.actionOpenSettings])
        break
      case 'port_unreachable':
        statusBar.text = `$(error) ${t.statusPortUnreachable(diag.port)}`
        statusBar.tooltip = t.diagPortUnreachable(diag.port)
        statusBar.backgroundColor = new ThemeColor('statusBarItem.errorBackground')
        notifyDiagnosticOnce(diag, t.diagPortUnreachable(diag.port), [t.actionReconnect, t.actionOpenSettings])
        break
      case 'pairing_revoked':
        statusBar.text = `$(error) ${t.statusPairingRevoked}`
        statusBar.tooltip = t.diagPairingRevoked
        statusBar.backgroundColor = new ThemeColor('statusBarItem.errorBackground')
        notifyDiagnosticOnce(diag, t.diagPairingRevoked, [t.actionForgetPairing])
        break
      case 'credentials_unavailable':
        statusBar.text = `$(error) ${t.statusCredentialsUnavailable}`
        statusBar.tooltip = t.diagCredentialsUnavailable
        statusBar.backgroundColor = new ThemeColor('statusBarItem.errorBackground')
        notifyDiagnosticOnce(diag, t.diagCredentialsUnavailable, [t.actionForgetPairing])
        break
      case 'version_incompatible':
        statusBar.text = `$(error) ${t.statusVersionIncompatible}`
        statusBar.tooltip = t.diagVersionIncompatible(diag.reason)
        statusBar.backgroundColor = new ThemeColor('statusBarItem.errorBackground')
        notifyDiagnosticOnce(diag, t.diagVersionIncompatible(diag.reason), [t.actionReconnect])
        break
    }
    statusBar.show()
  }

  function notifyDiagnosticOnce(diag: DiagnosticState, message: string, actions: string[]) {
    const key = `${diag.kind}:${diag.port}:${diag.reason ?? ''}`
    if (key === lastNotifiedDiag)
      return
    lastNotifiedDiag = key
    const show = diag.kind === 'direct_disabled' || diag.kind === 'desktop_not_running'
      ? window.showWarningMessage
      : window.showErrorMessage
    void show(message, ...actions).then((choice) => {
      if (choice === t.actionReconnect)
        void commands.executeCommand('kettu.reload')
      else if (choice === t.actionOpenSettings)
        void commands.executeCommand('workbench.action.openSettings', 'kettu.port')
      else if (choice === t.actionForgetPairing)
        void commands.executeCommand('kettu.forget')
    })
  }

  async function confirmOutsideWorkspace(fsPath: string): Promise<'open' | 'kettu' | 'cancel'> {
    const choice = await window.showWarningMessage(
      t.outsideWorkspacePrompt(fsPath),
      { modal: true },
      t.openInVSCode,
      t.previewInKettu,
    )
    if (choice === t.openInVSCode)
      return 'open'
    if (choice === t.previewInKettu)
      return 'kettu'
    return 'cancel'
  }

  async function handleOpenFile(payload: OpenFilePayload): Promise<boolean> {
    if (configuredFileOpenMode() === 'kettu')
      return false
    const verified = await resolveVerifiedLocalPath({
      projectPath: payload.projectPath,
      filePath: payload.path,
      root: payload.root,
      absolutePath: payload.absolutePath,
      workspaceFolders: workspaceFolderPaths(),
    })

    if (verified.status === 'unverified')
      return false
    if (verified.status === 'missing') {
      void window.setStatusBarMessage(t.fileMissingFallback, 4000)
      return false
    }
    if (verified.status === 'outside') {
      const decision = await confirmOutsideWorkspace(verified.fsPath)
      if (decision === 'kettu')
        return false
      if (decision === 'cancel')
        return true
    }

    const doc = await workspace.openTextDocument(Uri.file(verified.realPath))
    let selection: Selection | undefined

    if (payload.fromDraft && payload.snapshotId) {
      const snapshot = snapshots.get(payload.snapshotId)
      if (snapshot) {
        const located = locateSnippetInDocument(
          doc.getText(),
          snapshot.startLine,
          snapshot.endLine,
          snapshot.text,
        )
        if (located.status === 'not_found' || located.status === 'ambiguous') {
          void window.showInformationMessage(t.snippetChangedFallback)
          return false
        }
        selection = lineSelection(doc, located.startLine, located.endLine)
      }
    }

    if (!selection && payload.line && payload.line > 0) {
      selection = lineSelection(doc, payload.line, payload.endLine)
    }

    const editor = await window.showTextDocument(doc, {
      viewColumn: pickTargetTextColumn(),
      preview: true,
      selection,
    })
    if (selection) {
      editor.revealRange(new Range(selection.start, selection.end))
    }
    return true
  }

  async function handleOpenDiff(payload: OpenDiffPayload): Promise<boolean> {
    if (configuredFileOpenMode() === 'kettu' || payload.binary || payload.tooLarge)
      return false

    const verified = await resolveVerifiedLocalPath({
      projectPath: payload.repoPath ?? payload.projectPath,
      filePath: payload.path,
      workspaceFolders: workspaceFolderPaths(),
    })

    if (verified.status === 'unverified')
      return false
    if (verified.status === 'outside') {
      const decision = await confirmOutsideWorkspace(verified.fsPath)
      if (decision === 'kettu')
        return false
      if (decision === 'cancel')
        return true
    }

    const leftUri = diffProvider.register(payload.oldPath || payload.path, payload.oldText ?? '')
    const useEditableRight = (payload.ref === null || payload.toWorkingTree)
      && verified.status === 'workspace'
      && payload.newText !== null
    const rightUri = useEditableRight
      ? Uri.file(verified.realPath)
      : diffProvider.register(payload.path, payload.newText ?? '')

    const title = t.diffTitle(basename(payload.path), payload.ref)
    await commands.executeCommand('vscode.diff', leftUri, rightUri, title, {
      viewColumn: pickTargetTextColumn(),
      preview: true,
    })
    return true
  }

  async function handleRevealFolder(payload: RevealFolderPayload): Promise<boolean> {
    if (configuredFileOpenMode() === 'kettu')
      return false
    const verified = await resolveVerifiedLocalPath({
      projectPath: payload.projectPath,
      filePath: payload.path,
      root: payload.root,
      workspaceFolders: workspaceFolderPaths(),
    })
    if (verified.status !== 'workspace')
      return false
    await commands.executeCommand('revealInExplorer', Uri.file(verified.realPath))
    return true
  }

  async function handleWorkspaceSnapshot(view: ManagedView, snapshot: WorkspaceSnapshot) {
    if (!configuredAutoOpenWorkspace())
      return
    if (view.workspaceMatchedForChannel || snapshot.manualNavigation || snapshot.hasDraft)
      return
    const folders = workspaceFolderPaths()
    if (folders.length === 0)
      return

    const candidates = await Promise.all(
      folders.map(async folder => ({
        path: folder,
        realPath: (await safeRealpath(folder)) ?? undefined,
        gitWorktree: await detectGitWorktree(folder),
      })),
    )

    // Re-check after async disk probing
    if (view.disposed || view.workspaceMatchedForChannel || view.composerState.manualNavigation || view.composerState.hasDraft)
      return

    const match = matchWorkspaceTarget(candidates, snapshot.projects, snapshot.sessions)
    view.workspaceMatchedForChannel = true

    if (match.kind === 'none')
      return

    if (match.kind === 'openSession') {
      if (snapshot.currentSessionId === match.sessionId)
        return
      await view.request('workspace.action', 'workspace.action.reply', {
        kind: 'openSession',
        sessionId: match.sessionId,
        projectPath: match.projectPath,
      }).catch(() => {})
      return
    }

    if (match.kind === 'openNewWorktreeSession') {
      await view.request('workspace.action', 'workspace.action.reply', {
        kind: 'openNewSession',
        projectPath: match.projectPath,
        worktree: { path: match.worktreePath, branch: match.branch },
      }).catch(() => {})
      return
    }

    if (match.kind === 'openNewProjectSession') {
      if (snapshot.viewKind === 'new' && snapshot.currentProjectPath
        && normalizePathKey(snapshot.currentProjectPath) === normalizePathKey(match.projectPath)) {
        return
      }
      await view.request('workspace.action', 'workspace.action.reply', {
        kind: 'openNewSession',
        projectPath: match.projectPath,
      }).catch(() => {})
      return
    }

    if (match.kind === 'unmatched') {
      const key = normalizePathKey(match.workspacePath)
      if (declinedAddPaths.has(key))
        return
      if (!pendingAddPrompt) {
        pendingAddPrompt = (async () => {
          const choice = await window.showInformationMessage(
            t.addWorkspacePrompt(match.workspacePath),
            t.addProjectAction,
            t.notNow,
          )
          if (choice !== t.addProjectAction) {
            declinedAddPaths.add(key)
            return false
          }
          const result = await view.request<{ ok: boolean, error?: string }>(
            'workspace.action',
            'workspace.action.reply',
            { kind: 'addProject', path: match.workspacePath },
          ).catch(err => ({ ok: false, error: String(err) }))
          if (!result.ok) {
            void window.showErrorMessage(t.projectAddFailed(result.error ?? 'unknown'))
            return false
          }
          void window.showInformationMessage(t.projectAdded(basename(match.workspacePath)))
          return true
        })().finally(() => {
          pendingAddPrompt = null
        })
      }
      await pendingAddPrompt
    }
  }

  function pickMostRecentView(): ManagedView | undefined {
    const live = [...views].filter(v => !v.disposed)
    if (live.length === 0)
      return undefined
    live.sort((a, b) => {
      if (a.lastActiveAt !== b.lastActiveAt)
        return b.lastActiveAt - a.lastActiveAt
      return Number(b.composerState.ready) - Number(a.composerState.ready)
    })
    return live[0]
  }

  async function resolveReadyTargetView(): Promise<ManagedView | null> {
    const existing = pickMostRecentView()
    if (existing && existing.composerState.ready) {
      if (isWebviewPanel(existing.owner))
        existing.owner.reveal(undefined, true)
      else
        existing.owner.show?.(true)
      return existing
    }

    // No ready target yet: open sidebar and wait for its composer to become ready
    const targetBefore = existing
    const baselineClock = activityClock
    await commands.executeCommand('kettu.sidebar.focus')

    return new Promise<ManagedView | null>((resolvePromise) => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const cleanups: Array<() => void> = []
      const finish = (result: ManagedView | null, warning?: string) => {
        if (settled)
          return
        settled = true
        if (timer)
          clearTimeout(timer)
        for (const fn of cleanups) fn()
        if (warning)
          void window.showWarningMessage(warning)
        resolvePromise(result)
      }

      let tracked: ManagedView | undefined = targetBefore ?? [...views].find(v => v.kind === 'sidebar' && !v.disposed)
      const trackedChannel = tracked?.channel

      const evaluate = () => {
        const currentTop = pickMostRecentView()
        if (tracked && tracked.disposed) {
          finish(null, t.waitingTargetChanged)
          return
        }
        if (tracked && trackedChannel && tracked.channel !== trackedChannel) {
          finish(null, t.waitingTargetChanged)
          return
        }
        if (tracked && currentTop && currentTop !== tracked && currentTop.lastActiveAt > baselineClock) {
          finish(null, t.waitingTargetChanged)
          return
        }
        if (!tracked) {
          tracked = [...views].find(v => v.kind === 'sidebar' && !v.disposed)
          if (tracked) {
            cleanups.push(tracked.onReadyChange(evaluate))
          }
        }
        if (tracked && tracked.composerState.ready) {
          finish(tracked)
        }
      }

      timer = setTimeout(() => {
        finish(null, t.composerNotReady)
      }, 8000)

      viewListListeners.add(evaluate)
      cleanups.push(() => viewListListeners.delete(evaluate))
      if (tracked)
        cleanups.push(tracked.onReadyChange(evaluate))
      evaluate()
    })
  }

  function formatPathForTarget(fsPath: string, targetProjectPath: string | null): { pathLabel: string, inTargetProject: boolean } {
    if (targetProjectPath) {
      const rel = relativePosixIfInside(targetProjectPath, fsPath)
      if (rel !== null)
        return { pathLabel: rel || basename(fsPath), inTargetProject: true }
    }
    for (const folder of workspaceFolderPaths()) {
      const rel = relativePosixIfInside(folder, fsPath)
      if (rel !== null)
        return { pathLabel: rel || basename(fsPath), inTargetProject: false }
    }
    return { pathLabel: toPosixSlashes(fsPath), inTargetProject: false }
  }

  async function referenceResources(uris: readonly Uri[]) {
    // Deduplicate while preserving user selection order
    const unique: Uri[] = []
    const seen = new Set<string>()
    for (const uri of uris) {
      if (uri.scheme !== 'file')
        continue
      const key = normalizePathKey(uri.fsPath)
      if (seen.has(key))
        continue
      seen.add(key)
      unique.push(uri)
    }
    if (unique.length === 0) {
      void window.showWarningMessage(t.noReadableTarget)
      return
    }

    const target = await resolveReadyTargetView()
    if (!target)
      return

    const items: FileReferenceItem[] = []
    const skipped: string[] = []
    for (const uri of unique) {
      try {
        const info = await stat(uri.fsPath)
        const { pathLabel, inTargetProject } = formatPathForTarget(uri.fsPath, target.composerState.projectPath)
        if (info.isDirectory()) {
          items.push({ pathLabel, inTargetProject, isFolder: true })
          continue
        }
        if (isBinaryExtension(uri.fsPath)) {
          skipped.push(`${basename(uri.fsPath)} (${t.skipBinary})`)
          continue
        }
        if (info.size > MAX_FILE_REFERENCE_BYTES) {
          skipped.push(`${basename(uri.fsPath)} (${t.skipTooLarge})`)
          continue
        }
        const head = await readHeadBytes(uri.fsPath)
        if (isBinaryBuffer(head)) {
          skipped.push(`${basename(uri.fsPath)} (${t.skipBinary})`)
          continue
        }
        items.push({ pathLabel, inTargetProject, isFolder: false })
      }
      catch {
        skipped.push(`${basename(uri.fsPath)} (${t.skipUnreadable})`)
      }
    }

    if (skipped.length > 0) {
      void window.showWarningMessage(t.skippedFiles(skipped.join(', ')))
    }
    if (items.length === 0)
      return

    const text = formatFileReferences(items)
    const reply = await target.request<{ ok: boolean, reason?: string }>('composer.insert', 'composer.insert.reply', {
      text,
      mode: 'caret',
    }).catch(err => ({ ok: false, reason: String(err) }))
    if (!reply.ok) {
      void window.showWarningMessage(t.insertFailed(reply.reason))
    }
  }

  async function handleReferenceCommand(uri?: Uri, uris?: Uri[]) {
    // Explorer context menu (single or multi-select)
    if (Array.isArray(uris) && uris.length > 0) {
      const active = window.activeTextEditor
      const isSingleActiveWithSelection = uris.length === 1
        && active
        && !active.selection.isEmpty
        && normalizePathKey(active.document.uri.fsPath) === normalizePathKey(uris[0]!.fsPath)
      if (!isSingleActiveWithSelection) {
        await referenceResources(uris)
        return
      }
    }
    else if (uri && uri.scheme === 'file') {
      const active = window.activeTextEditor
      const matchesActiveWithSelection = active
        && !active.selection.isEmpty
        && active.document.uri.scheme === 'file'
        && normalizePathKey(active.document.uri.fsPath) === normalizePathKey(uri.fsPath)
      if (!matchesActiveWithSelection) {
        await referenceResources([uri])
        return
      }
    }

    const editor = window.activeTextEditor
    if (!editor || (editor.document.uri.scheme !== 'file' && editor.document.uri.scheme !== 'untitled')) {
      void window.showWarningMessage(t.noActiveEditor)
      return
    }

    const doc = editor.document
    const sel = editor.selection
    const target = await resolveReadyTargetView()
    if (!target)
      return

    if (!sel.isEmpty) {
      const { startLine, endLine } = selectionLineRange(
        sel.start.line,
        sel.start.character,
        sel.end.line,
        sel.end.character,
        sel.isEmpty,
      )
      const selectedText = doc.getText(sel)
      const { pathLabel, inTargetProject } = doc.uri.scheme === 'file'
        ? formatPathForTarget(doc.uri.fsPath, target.composerState.projectPath)
        : { pathLabel: doc.fileName, inTargetProject: false }

      const formatted = formatSelectionReference({
        pathLabel,
        inTargetProject,
        languageId: doc.languageId,
        startLine,
        endLine,
        text: selectedText,
      })

      const snapshot: ReferenceSnapshot | undefined = doc.uri.scheme === 'file'
        ? {
            id: randomUUID(),
            fsPath: doc.uri.fsPath,
            relPath: pathLabel,
            projectPath: target.composerState.projectPath,
            startLine,
            endLine,
            text: selectedText,
          }
        : undefined
      if (snapshot)
        storeSnapshot(snapshot)

      const reply = await target.request<{ ok: boolean, reason?: string }>('composer.insert', 'composer.insert.reply', {
        text: formatted,
        mode: 'caret',
        snapshot,
      }).catch(err => ({ ok: false, reason: String(err) }))
      if (!reply.ok) {
        void window.showWarningMessage(t.insertFailed(reply.reason))
      }
      return
    }

    // No selection in editor: reference current file lightly
    if (doc.uri.scheme !== 'file') {
      void window.showWarningMessage(t.noReadableTarget)
      return
    }
    await referenceResources([doc.uri])
    if (doc.isDirty) {
      void window.setStatusBarMessage(t.unsavedFileHint, 4500)
    }
  }

  async function handleAddWorkspaceCommand() {
    const folders = workspaceFolderPaths()
    if (folders.length === 0) {
      void window.showWarningMessage(t.noWorkspaceFolder)
      return
    }
    let chosenPath = folders[0]!
    if (folders.length > 1) {
      const picked = await window.showQuickPick(
        folders.map(folder => ({ label: basename(folder), description: folder, folder })),
        { placeHolder: t.selectWorkspaceToAdd },
      )
      if (!picked)
        return
      chosenPath = picked.folder
    }
    let target = pickMostRecentView()
    if (!target) {
      await commands.executeCommand('kettu.sidebar.focus')
      target = await resolveReadyTargetView() ?? pickMostRecentView()
    }
    if (!target) {
      void window.showWarningMessage(t.composerNotReady)
      return
    }
    declinedAddPaths.delete(normalizePathKey(chosenPath))
    const result = await target.request<{ ok: boolean, error?: string }>(
      'workspace.action',
      'workspace.action.reply',
      { kind: 'addProject', path: chosenPath },
    ).catch(err => ({ ok: false, error: String(err) }))
    if (result.ok) {
      void window.showInformationMessage(t.projectAdded(basename(chosenPath)))
    }
    else {
      void window.showErrorMessage(t.projectAddFailed(result.error ?? 'unknown'))
    }
  }

  async function handleStatusCommand() {
    const diag = computeDiagnostic()
    const summary = diag.kind === 'connected'
      ? t.diagConnected(diag.hostName, diag.hostVersion)
      : diag.kind === 'pairing'
        ? t.diagPairing
        : diag.kind === 'direct_disabled'
          ? t.diagDirectDisabled
          : diag.kind === 'desktop_not_running'
            ? t.diagDesktopNotRunning
            : diag.kind === 'port_unreachable'
              ? t.diagPortUnreachable(diag.port)
              : diag.kind === 'pairing_revoked'
                ? t.diagPairingRevoked
                : diag.kind === 'credentials_unavailable'
                  ? t.diagCredentialsUnavailable
                  : diag.kind === 'version_incompatible'
                    ? t.diagVersionIncompatible(diag.reason)
                    : t.diagReconnecting

    const items = [
      { label: `$(refresh) ${t.actionReconnect}`, description: summary, command: 'kettu.reload' },
      { label: `$(gear) ${t.actionOpenSettings}`, command: 'openSettings' },
      { label: `$(folder-opened) ${t.actionAddWorkspace}`, command: 'kettu.addWorkspace' },
      { label: `$(layout-sidebar-left) ${t.actionOpenSidebar}`, command: 'kettu.open' },
      { label: `$(go-to-file) ${t.actionOpenEditor}`, command: 'kettu.editor' },
      { label: `$(trash) ${t.actionForgetPairing}`, command: 'kettu.forget' },
    ]
    const picked = await window.showQuickPick(items, { placeHolder: t.statusPickPlaceholder })
    if (!picked)
      return
    if (picked.command === 'openSettings')
      await commands.executeCommand('workbench.action.openSettings', 'kettu.port')
    else
      await commands.executeCommand(picked.command)
  }

  function mount(owner: WebviewView | WebviewPanel, kind: 'sidebar' | 'editor') {
    const view = owner.webview
    view.options = { enableScripts: true, localResourceRoots: [root] }
    let bridge: ReturnType<typeof createTransportBridge> | undefined
    let device: ReturnType<typeof pairings.session> | undefined
    const readyListeners = new Set<() => void>()

    const managed: ManagedView = {
      id: randomUUID(),
      kind,
      owner,
      channel: '',
      lastActiveAt: ++activityClock,
      disposed: false,
      endpoint: { kind: 'desktop_missing', port: 0 },
      composerState: { ...DEFAULT_COMPOSER_STATE },
      linkState: null,
      socketError: null,
      hasEverConnected: false,
      credentialsFailed: false,
      workspaceMatchedForChannel: false,
      pendingReplies: new Map(),
      notifyReadyListeners: () => {
        for (const fn of readyListeners) fn()
      },
      onReadyChange: (fn) => {
        readyListeners.add(fn)
        return () => readyListeners.delete(fn)
      },
      post: msg => view.postMessage({ channel: managed.channel, ...msg }),
      request: <T>(type: string, replyType: string, payload: Record<string, unknown>, timeoutMs = 15000) => {
        const request = randomUUID()
        const key = `${replyType}:${request}`
        return new Promise<T>((resolvePromise, rejectPromise) => {
          const timer = setTimeout(() => {
            managed.pendingReplies.delete(key)
            rejectPromise(new Error(`Timed out waiting for ${replyType}`))
          }, timeoutMs)
          managed.pendingReplies.set(key, { resolve: resolvePromise, reject: rejectPromise, timer })
          void managed.post({ type, request, ...payload }).then((ok) => {
            if (!ok) {
              clearTimeout(timer)
              managed.pendingReplies.delete(key)
              rejectPromise(new Error('Webview is no longer available'))
            }
          }, (error) => {
            clearTimeout(timer)
            managed.pendingReplies.delete(key)
            rejectPromise(error instanceof Error ? error : new Error(String(error)))
          })
        })
      },
      async render() {
        const token = managed.channel = randomUUID()
        bridge?.dispose()
        bridge = undefined
        device = undefined
        managed.composerState = { ...DEFAULT_COMPOSER_STATE }
        managed.linkState = null
        managed.socketError = null
        managed.hasEverConnected = false
        managed.credentialsFailed = false
        managed.workspaceMatchedForChannel = false
        for (const pending of managed.pendingReplies.values()) {
          clearTimeout(pending.timer)
          pending.reject(new Error('View reloaded'))
        }
        managed.pendingReplies.clear()
        managed.notifyReadyListeners()
        try {
          const endpoint = await probeEndpoint()
          const html = await page(view, root, token, endpoint.port, configuredFileOpenMode())
          if (token !== managed.channel || managed.disposed)
            return
          managed.endpoint = endpoint
          bridge = createTransportBridge(
            token,
            endpoint.port,
            data => view.postMessage(data),
            (code) => {
              if (token !== managed.channel || managed.disposed)
                return
              managed.socketError = code
              updateStatusBar()
            },
          )
          device = pairings.session(endpoint.port)
          view.html = html
          updateStatusBar()
        }
        catch (error) {
          if (token === managed.channel)
            void window.showErrorMessage(t.webLoadFailed(error))
        }
      },
    }

    const changed = context.secrets.onDidChange(async ({ key }) => {
      const current = device
      if (current) {
        const refresh = await current.changed(key).catch(() => true)
        if (refresh && current === device)
          void managed.render()
      }
    })

    const visibilitySub = isWebviewPanel(owner)
      ? owner.onDidChangeViewState((event) => {
          if (event.webviewPanel.active)
            touchView(managed)
        })
      : owner.onDidChangeVisibility(() => {
          if (owner.visible)
            touchView(managed)
        })

    const listener = view.onDidReceiveMessage(async (message) => {
      if (!managed.channel || message?.channel !== managed.channel)
        return

      if (message.type === 'device.load' || message.type === 'device.save') {
        const token = managed.channel
        const current = device
        if (!current)
          return
        const reply = { channel: managed.channel, type: 'device.reply', request: message.request }
        try {
          const result = message.type === 'device.load' ? await current.load() : await current.save(message.host)
          if (managed.channel === token) {
            managed.credentialsFailed = false
            await view.postMessage({ ...reply, result })
          }
        }
        catch {
          if (managed.channel === token) {
            managed.credentialsFailed = true
            updateStatusBar()
            await view.postMessage({ ...reply, failed: true })
          }
        }
        return
      }

      if (message.type === 'device.reset') {
        const current = device
        await current?.reset()
        if (current === device)
          void managed.render()
        return
      }

      if (message.type === 'reload') {
        lastNotifiedDiag = ''
        void managed.render()
        return
      }

      if (message.type === 'view.activity') {
        touchView(managed)
        return
      }

      if (message.type === 'view.state' && message.state) {
        managed.composerState = message.state as WebviewComposerState
        if (managed.composerState.focused)
          touchView(managed)
        managed.notifyReadyListeners()
        return
      }

      if (message.type === 'link.state' && message.payload) {
        managed.linkState = message.payload as LinkStatePayload
        if (managed.linkState.state === 'connected') {
          managed.hasEverConnected = true
          managed.socketError = null
        }
        updateStatusBar()
        return
      }

      if (message.type === 'workspace.snapshot' && message.snapshot) {
        void handleWorkspaceSnapshot(managed, message.snapshot as WorkspaceSnapshot)
        return
      }

      if (message.type === 'host.openFile') {
        const handled = await handleOpenFile(message as OpenFilePayload).catch(() => false)
        await managed.post({ type: 'host.open.reply', request: message.request, handled })
        return
      }

      if (message.type === 'host.openDiff') {
        const handled = await handleOpenDiff(message as OpenDiffPayload).catch(() => false)
        await managed.post({ type: 'host.open.reply', request: message.request, handled })
        return
      }

      if (message.type === 'host.revealFolder') {
        const handled = await handleRevealFolder(message as RevealFolderPayload).catch(() => false)
        await managed.post({ type: 'host.open.reply', request: message.request, handled })
        return
      }

      if (typeof message.request === 'string' && typeof message.type === 'string') {
        const key = `${message.type}:${message.request}`
        const pending = managed.pendingReplies.get(key)
        if (pending) {
          clearTimeout(pending.timer)
          managed.pendingReplies.delete(key)
          pending.resolve(message)
          return
        }
      }

      bridge?.receive(message)
    })

    views.add(managed)
    for (const fn of viewListListeners) fn()
    updateStatusBar()

    owner.onDidDispose(() => {
      managed.disposed = true
      managed.channel = ''
      views.delete(managed)
      for (const pending of managed.pendingReplies.values()) {
        clearTimeout(pending.timer)
        pending.reject(new Error('View disposed'))
      }
      managed.pendingReplies.clear()
      managed.notifyReadyListeners()
      for (const fn of viewListListeners) fn()
      visibilitySub.dispose()
      changed.dispose()
      listener.dispose()
      bridge?.dispose()
      updateStatusBar()
    })

    void managed.render()
  }

  context.subscriptions.push(
    statusBar,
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
      lastNotifiedDiag = ''
      views.forEach(v => void v.render())
    }),
    commands.registerCommand('kettu.forget', async () => {
      const endpoint = await probeEndpoint()
      lastNotifiedDiag = ''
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
    commands.registerCommand('kettu.reference', handleReferenceCommand),
    commands.registerCommand('kettu.addWorkspace', handleAddWorkspaceCommand),
    commands.registerCommand('kettu.status', handleStatusCommand),
    workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('kettu.port')) {
        lastNotifiedDiag = ''
        views.forEach(v => void v.render())
      }
      if (event.affectsConfiguration('kettu.fileOpenMode')) {
        const mode = configuredFileOpenMode()
        views.forEach(v => void v.post({ type: 'config.update', fileOpenMode: mode }))
      }
    }),
    workspace.onDidChangeWorkspaceFolders(() => {
      if (!configuredAutoOpenWorkspace())
        return
      for (const v of views) {
        if (v.disposed || v.composerState.manualNavigation || v.composerState.hasDraft)
          continue
        v.workspaceMatchedForChannel = false
        void v.request('workspace.action', 'workspace.action.reply', { kind: 'requestSnapshot' }).catch(() => {})
      }
    }),
  )
}
