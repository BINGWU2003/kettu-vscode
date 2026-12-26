import type {
  FileOpenMode,
  LinkStatePayload,
  OpenDiffPayload,
  OpenFilePayload,
  ReferenceSnapshot,
  RevealFolderPayload,
  WebviewComposerState,
  WorkspaceActionPayload,
  WorkspaceProjectInfo,
  WorkspaceSessionInfo,
  WorkspaceSnapshot,
} from '../src/protocol'
import type { Transport } from '../upstream/kettu/src/shared/remote/transport'
import { importKeyPair } from '../upstream/kettu/src/shared/remote/noise'

declare function acquireVsCodeApi(): { postMessage: (message: unknown) => void }
const vscode = acquireVsCodeApi()
const channel = document.documentElement.dataset.channel!
export const localAddress = { host: '127.0.0.1', port: Number(document.documentElement.dataset.port) }

let fileOpenMode: FileOpenMode = document.documentElement.dataset.fileOpenMode === 'kettu' ? 'kettu' : 'vscode'

function sendHost(payload: Record<string, unknown>) {
  vscode.postMessage({ channel, ...payload })
}

function post(id: number, type: string, data?: ArrayBuffer) {
  vscode.postMessage({ channel, id, type, data })
}

export function reloadView() {
  post(0, 'reload')
}

export function resetDevice() {
  post(0, 'device.reset')
}

interface Host {
  hostKey: Uint8Array
  name: string
  deviceName: string
}

interface SavedIdentity {
  key: ArrayBuffer
  host: (Omit<Host, 'hostKey'> & { hostKey: string }) | null
}

function hostRequest<T>(type: string, replyType: string, payload: Record<string, unknown>, timeoutMs = 30000): Promise<T> {
  const request = crypto.randomUUID()
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      window.removeEventListener('message', receive)
      reject(new Error(`Kettu host request timed out: ${type}`))
    }, timeoutMs)
    function receive({ data }: MessageEvent) {
      if (data?.channel !== channel || data.type !== replyType || data.request !== request)
        return
      clearTimeout(timeout)
      window.removeEventListener('message', receive)
      if (data.failed)
        reject(new Error(data.error || `Kettu host request failed: ${type}`))
      else
        resolve(data)
    }
    window.addEventListener('message', receive)
    vscode.postMessage({ channel, type, request, ...payload })
  })
}

function deviceRequest<T>(type: string, host?: unknown): Promise<T> {
  return hostRequest<{ result: T }>(type, 'device.reply', { host }).then(r => r.result)
}

// Called by Kettu only after the Web lock has been unlocked. Import the device
// identity as a non-exportable key and keep it out of HTML and browser storage.
export async function loadDevice() {
  const { key, host } = await deviceRequest<SavedIdentity>('device.load')
  const bytes = new Uint8Array(key)
  try {
    return {
      key: await importKeyPair(bytes),
      host: host && { ...host, hostKey: Uint8Array.from(atob(host.hostKey), c => c.charCodeAt(0)) },
    }
  }
  finally {
    bytes.fill(0)
  }
}

export function saveDevice({ host }: { host: Host | null }) {
  return deviceRequest<void>('device.save', host && { ...host, hostKey: btoa(String.fromCharCode(...host.hostKey)) })
}

let nextId = 0
export function dialVSCode(signal?: AbortSignal) {
  return () => new Promise<Transport>((resolve, reject) => {
    if (signal?.aborted)
      return reject(signal.reason)
    const id = ++nextId
    let closed = false
    let paused = false
    let pending = 0
    let listener: ((message: Uint8Array) => void) | undefined
    const queue: Uint8Array[] = []
    const drains = new Set<() => void>()
    const closers = new Set<() => void>()

    function flush() {
      while (queue.length) {
        if (!listener || paused || closed)
          return
        listener(queue.shift()!)
      }
    }
    function ack(bytes: number) {
      pending -= bytes
      if (pending === 0) {
        for (const done of drains) done()
        drains.clear()
      }
    }
    function close() {
      if (closed)
        return
      closed = true
      window.removeEventListener('message', receive)
      signal?.removeEventListener('abort', close)
      post(id, 'close')
      reject(signal?.reason ?? new Error('Kettu direct connection unavailable'))
      queue.length = 0
      ack(pending)
      for (const notify of closers) notify()
      closers.clear()
    }

    const transport: Transport = {
      send(message) {
        if (closed)
          return
        pending += message.byteLength
        post(id, 'send', new Uint8Array(message).buffer)
      },
      onMessage(next) {
        listener = next
        flush()
      },
      onClose(next) {
        if (closed)
          queueMicrotask(next)
        else closers.add(next)
      },
      close,
      buffered: () => pending,
      drained: () => pending ? new Promise<void>(done => drains.add(done)) : Promise.resolve(),
      pause() {
        paused = true
        post(id, 'pause')
      },
      resume() {
        paused = false
        post(id, 'resume')
        flush()
      },
    }

    function receive({ data }: MessageEvent) {
      if (data?.channel !== channel || data.id !== id)
        return
      switch (data.type) {
        case 'connected':
          resolve(transport)
          break
        case 'closed':
          close()
          break
        case 'ack':
          ack(data.bytes)
          break
        case 'message':
          queue.push(new Uint8Array(data.data))
          flush()
      }
    }
    window.addEventListener('message', receive)
    signal?.addEventListener('abort', close, { once: true })
    post(id, 'connect')
  })
}

// ---------------------------------------------------------------------------
// Editor integration, file/diff hooks, workspace sync, and link diagnostics
// ---------------------------------------------------------------------------

export interface ComposerRegistration {
  draft: string
  sessionId: string | null
  projectPath: string | null
  disabled: boolean
  isFocused: () => boolean
  isMounted: () => boolean
  getText: () => string
}

export interface AppRuntime {
  emitAppEvent: (event: any) => void
  hostRequest: (method: string, params?: any) => Promise<any>
  getViewState: () => {
    viewKind: WebviewComposerState['viewKind']
    sessionId: string | null
    projectPath: string | null
  }
  getProjects: () => { loaded: boolean, projects: WorkspaceProjectInfo[] }
  getSessions: () => { loaded: boolean, sessions: WorkspaceSessionInfo[] }
  openSession: (sessionId: string, projectPath: string) => void
  openNewSession: (projectPath: string, worktree?: { path: string, branch: string | null }) => void
  addProject: (path: string) => Promise<WorkspaceProjectInfo>
  subscribe: (onChange: () => void) => () => void
}

const composers = new Set<ComposerRegistration>()
const draftSnapshots = new Map<string, ReferenceSnapshot[]>()
let appRuntime: AppRuntime | null = null
let runtimeUnsubscribe: (() => void) | null = null
let lastViewKind: WebviewComposerState['viewKind'] = 'other'
let initialViewSignature: string | null = null
let manualNavigation = false
let programmaticNav = false
let snapshotSent = false

function viewSignature(state: { viewKind: string, sessionId: string | null, projectPath: string | null }) {
  return `${state.viewKind}|${state.sessionId ?? ''}|${state.projectPath ?? ''}`
}

function selectActiveComposer(): ComposerRegistration | null {
  let fallback: ComposerRegistration | null = null
  for (const entry of composers) {
    if (!entry.isMounted() || entry.disabled)
      continue
    if (entry.isFocused())
      return entry
    fallback ??= entry
  }
  return fallback
}

function currentComposerState(): WebviewComposerState {
  const composer = selectActiveComposer()
  const runtimeState = appRuntime?.getViewState()
  const viewKind = runtimeState?.viewKind ?? lastViewKind
  const hasDraft = Boolean(composer && composer.getText().trim().length > 0)
  return {
    ready: Boolean(composer),
    focused: document.hasFocus(),
    sessionId: composer?.sessionId ?? runtimeState?.sessionId ?? null,
    projectPath: composer?.projectPath ?? runtimeState?.projectPath ?? null,
    hasDraft,
    manualNavigation,
    viewKind,
  }
}

let lastReportedState = ''
function pushViewState(force = false) {
  const state = currentComposerState()
  const serialized = JSON.stringify(state)
  if (!force && serialized === lastReportedState)
    return
  lastReportedState = serialized
  sendHost({ type: 'view.state', state })
}

function pushWorkspaceSnapshot() {
  if (!appRuntime)
    return
  const proj = appRuntime.getProjects()
  const sess = appRuntime.getSessions()
  if (!proj.loaded || !sess.loaded)
    return
  const view = currentComposerState()
  const snapshot: WorkspaceSnapshot = {
    projects: proj.projects,
    sessions: sess.sessions,
    currentProjectPath: view.projectPath,
    currentSessionId: view.sessionId,
    hasDraft: view.hasDraft,
    manualNavigation: view.manualNavigation,
    viewKind: view.viewKind,
  }
  sendHost({ type: 'workspace.snapshot', snapshot })
}

export function registerComposer(entry: ComposerRegistration): () => void {
  composers.add(entry)
  pushViewState(true)
  return () => {
    composers.delete(entry)
    pushViewState()
  }
}

export function reportViewKind(viewKind: WebviewComposerState['viewKind']) {
  lastViewKind = viewKind
  if (viewKind === 'pairing') {
    reportLinkState({ state: 'pairing' })
  }
  pushViewState(true)
}

export function reportLinkState(payload: LinkStatePayload) {
  sendHost({ type: 'link.state', payload })
}

export function registerAppRuntime(runtime: AppRuntime) {
  runtimeUnsubscribe?.()
  appRuntime = runtime
  initialViewSignature = viewSignature(runtime.getViewState())
  manualNavigation = false
  snapshotSent = false
  const handleChange = () => {
    const current = runtime.getViewState()
    const sig = viewSignature(current)
    if (!programmaticNav && initialViewSignature !== null && sig !== initialViewSignature) {
      // User manually navigated away from initial view (e.g. clicked a session or new session)
      if (current.viewKind === 'session' || current.viewKind === 'new')
        manualNavigation = true
    }
    pushViewState()
    if (!snapshotSent) {
      const proj = runtime.getProjects()
      const sess = runtime.getSessions()
      if (proj.loaded && sess.loaded) {
        snapshotSent = true
        pushWorkspaceSnapshot()
      }
    }
  }
  runtimeUnsubscribe = runtime.subscribe(handleChange)
  handleChange()
}

export function recordDraftSnapshot(draftKey: string, snapshot: ReferenceSnapshot) {
  const list = draftSnapshots.get(draftKey) ?? []
  list.push(snapshot)
  if (list.length > 40)
    list.shift()
  draftSnapshots.set(draftKey, list)
}

function findMatchingSnapshot(projectPath: string, path: string, line: number | null): ReferenceSnapshot | undefined {
  const composer = selectActiveComposer()
  const candidates = composer ? (draftSnapshots.get(composer.draft) ?? []) : [...draftSnapshots.values()].flat()
  const norm = path.replaceAll('\\', '/').replace(/^\.\//, '')
  for (let i = candidates.length - 1; i >= 0; i--) {
    const snap = candidates[i]!
    const snapNorm = snap.relPath.replaceAll('\\', '/').replace(/^\.\//, '')
    const sameFile = snapNorm === norm || snapNorm.endsWith(`/${norm}`) || norm.endsWith(`/${snapNorm}`)
    const sameProject = !snap.projectPath || !projectPath
      || snap.projectPath.replaceAll('\\', '/').toLowerCase() === projectPath.replaceAll('\\', '/').toLowerCase()
    if (sameFile && sameProject && (line === null || snap.startLine === line))
      return snap
  }
  return undefined
}

export function interceptOpenFile(
  projectPath: string,
  path: string,
  line: number | null,
  options: {
    root?: string
    agent?: unknown
    fromPanel?: boolean
    fromDraft?: boolean
    endLine?: number | null
    __kettuInternal?: boolean
  } | undefined,
  fallback: () => void,
): boolean {
  if (options?.__kettuInternal || options?.agent || fileOpenMode === 'kettu')
    return false
  const snapshot = options?.fromDraft ? findMatchingSnapshot(projectPath, path, line) : undefined
  const payload: Omit<OpenFilePayload, 'request'> = {
    projectPath,
    path,
    line,
    endLine: options?.endLine ?? snapshot?.endLine ?? null,
    root: options?.root,
    fromDraft: options?.fromDraft === true,
    snapshotId: snapshot?.id,
  }
  void hostRequest<{ handled: boolean }>('host.openFile', 'host.open.reply', payload, 120000)
    .then(({ handled }) => {
      if (!handled)
        fallback()
    }, () => fallback())
  return true
}

export function interceptOpenDiff(
  projectPath: string,
  target: {
    path: string
    oldPath?: string | null
    ref: string | null
    baseRef?: string | null
    toWorkingTree?: boolean
    repoPath?: string | null
  },
  options: { __kettuInternal?: boolean } | undefined,
  fallback: () => void,
): boolean {
  if (options?.__kettuInternal || fileOpenMode === 'kettu' || !appRuntime)
    return false
  const runtime = appRuntime
  void runtime.hostRequest('git.fileDiff', {
    projectPath: target.repoPath ?? projectPath,
    path: target.path,
    oldPath: target.oldPath ?? null,
    ref: target.ref,
    ...(target.baseRef ? { baseRef: target.baseRef } : {}),
    ...(target.toWorkingTree ? { toWorkingTree: true } : {}),
  }).then((result: any) => {
    if (!result || result.binary || result.tooLarge) {
      fallback()
      return
    }
    const payload: Omit<OpenDiffPayload, 'request'> = {
      projectPath,
      path: target.path,
      oldPath: target.oldPath ?? null,
      ref: target.ref,
      baseRef: target.baseRef ?? null,
      toWorkingTree: target.toWorkingTree === true,
      repoPath: target.repoPath ?? null,
      oldText: typeof result.oldText === 'string' ? result.oldText : null,
      newText: typeof result.newText === 'string' ? result.newText : null,
      binary: Boolean(result.binary),
      tooLarge: Boolean(result.tooLarge),
    }
    return hostRequest<{ handled: boolean }>('host.openDiff', 'host.open.reply', payload, 120000)
      .then(({ handled }) => {
        if (!handled)
          fallback()
      })
  }).catch(() => fallback())
  return true
}

export function interceptRevealFolder(
  projectPath: string,
  path: string,
  options: { root?: string, fromPanel?: boolean, __kettuInternal?: boolean } | undefined,
  fallback: () => void,
): boolean {
  if (options?.__kettuInternal || options?.fromPanel || fileOpenMode === 'kettu')
    return false
  const payload: Omit<RevealFolderPayload, 'request'> = {
    projectPath,
    path,
    root: options?.root,
  }
  void hostRequest<{ handled: boolean }>('host.revealFolder', 'host.open.reply', payload, 120000)
    .then(({ handled }) => {
      if (!handled)
        fallback()
    }, () => fallback())
  return true
}

export async function openOutsidePathInHost(absolutePath: string, fallback: () => Promise<void>): Promise<void> {
  if (fileOpenMode === 'kettu')
    return fallback()
  try {
    const { handled } = await hostRequest<{ handled: boolean }>('host.openFile', 'host.open.reply', {
      projectPath: '',
      path: absolutePath,
      line: null,
      outside: true,
      absolutePath,
    }, 120000)
    if (!handled)
      await fallback()
  }
  catch {
    await fallback()
  }
}

let lastKeyUndoAt = 0

export function markKeyUndo() {
  lastKeyUndoAt = performance.now()
}

export function isDuplicateNativeUndo(): boolean {
  return performance.now() - lastKeyUndoAt < 150
}

// Prevent VS Code's outer webview host listener on `window` from triggering a second
// native `execCommand('undo'|'redo')` after CodeMirror has already handled Mod+Z / Mod+Y.
document.addEventListener('keydown', (event) => {
  if (!event.defaultPrevented)
    return
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    const key = event.key.toLowerCase()
    if (key === 'z' || key === 'y')
      event.stopPropagation()
  }
}, false)

// Track focus & user interaction to help extension host choose the most recently used Kettu view
function notifyInteraction() {
  sendHost({ type: 'view.activity' })
  pushViewState()
}

window.addEventListener('focus', notifyInteraction)
window.addEventListener('pointerdown', notifyInteraction, { capture: true, passive: true })
window.addEventListener('keydown', notifyInteraction, { capture: true, passive: true })

// Handle incoming commands from VS Code extension host
window.addEventListener('message', async ({ data }: MessageEvent) => {
  if (data?.channel !== channel)
    return

  if (data.type === 'config.update') {
    if (data.fileOpenMode === 'vscode' || data.fileOpenMode === 'kettu')
      fileOpenMode = data.fileOpenMode
    return
  }

  if (data.type === 'composer.insert') {
    const request: string = data.request
    const text: string = data.text
    const snapshot: ReferenceSnapshot | undefined = data.snapshot
    const composer = selectActiveComposer()
    if (!composer || !appRuntime) {
      sendHost({ type: 'composer.insert.reply', request, ok: false, reason: 'composer_not_ready' })
      return
    }
    const before = composer.getText()
    if (snapshot)
      recordDraftSnapshot(composer.draft, snapshot)
    appRuntime.emitAppEvent({
      kind: 'insert-at-caret',
      sessionId: composer.isFocused() ? null : composer.sessionId,
      text,
    })
    const after = composer.getText()
    const changed = after !== before || !text
    pushViewState(true)
    sendHost({
      type: 'composer.insert.reply',
      request,
      ok: changed,
      ...(changed ? {} : { reason: 'insert_no_effect' }),
    })
    return
  }

  if (data.type === 'workspace.action') {
    const action = data as WorkspaceActionPayload
    if (!appRuntime) {
      sendHost({ type: 'workspace.action.reply', request: action.request, ok: false, error: 'runtime_not_ready' })
      return
    }
    if (action.kind === 'requestSnapshot') {
      pushWorkspaceSnapshot()
      sendHost({ type: 'workspace.action.reply', request: action.request, ok: true })
      return
    }
    if (action.kind === 'openSession') {
      programmaticNav = true
      try {
        appRuntime.openSession(action.sessionId, action.projectPath)
        initialViewSignature = viewSignature(appRuntime.getViewState())
      }
      finally {
        programmaticNav = false
      }
      pushViewState(true)
      sendHost({ type: 'workspace.action.reply', request: action.request, ok: true })
      return
    }
    if (action.kind === 'openNewSession') {
      programmaticNav = true
      try {
        appRuntime.openNewSession(action.projectPath, action.worktree)
        initialViewSignature = viewSignature(appRuntime.getViewState())
      }
      finally {
        programmaticNav = false
      }
      pushViewState(true)
      sendHost({ type: 'workspace.action.reply', request: action.request, ok: true })
      return
    }
    if (action.kind === 'addProject') {
      try {
        const added = await appRuntime.addProject(action.path)
        programmaticNav = true
        try {
          appRuntime.openNewSession(added.path)
          initialViewSignature = viewSignature(appRuntime.getViewState())
        }
        finally {
          programmaticNav = false
        }
        pushViewState(true)
        pushWorkspaceSnapshot()
        sendHost({ type: 'workspace.action.reply', request: action.request, ok: true, projectPath: added.path })
      }
      catch (error) {
        sendHost({
          type: 'workspace.action.reply',
          request: action.request,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
  }
})
