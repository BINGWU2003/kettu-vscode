import type {
  FileOpenMode,
  LinkStatePayload,
  OpenDiffPayload,
  OpenFilePayload,
  Params,
  Result,
  RevealFolderPayload,
  ViewEvent,
  WebviewComposerState,
  WorkspaceActionPayload,
  WorkspaceProjectInfo,
  WorkspaceSessionInfo,
  WorkspaceSnapshot,
} from '../src/protocol'
import type { Transport } from '../upstream/kettu/src/shared/remote/transport'
import { parseHostMessage } from '../src/protocol'
import { createRpc } from '../src/rpc'
import { importKeyPair } from '../upstream/kettu/src/shared/remote/noise'

declare function acquireVsCodeApi(): { postMessage: (message: unknown) => void }
const vscode = acquireVsCodeApi()
const channel = document.documentElement.dataset.channel!
export const localAddress = { host: '127.0.0.1', port: Number(document.documentElement.dataset.port) }

const initialMode = document.documentElement.dataset.fileOpenMode
let fileOpenMode: FileOpenMode = initialMode === 'kettu' || initialMode === 'auto' ? initialMode : 'vscode'

const rpc = createRpc(channel, data => vscode.postMessage(data), 30000)
window.addEventListener('pagehide', () => rpc.dispose(), { once: true })

function sendHost(payload: ViewEvent) {
  vscode.postMessage({ channel, ...payload })
}

function post(id: number, type: string, data?: ArrayBuffer) {
  vscode.postMessage({ channel, id, type, data })
}

export function reloadView() {
  sendHost({ type: 'reload' })
}

export function resetDevice() {
  sendHost({ type: 'device.reset' })
}

interface Host {
  hostKey: Uint8Array
  name: string
  deviceName: string
}

// Called by Kettu only after the Web lock has been unlocked. Import the device
// identity as a non-exportable key and keep it out of HTML and browser storage.
export async function loadDevice() {
  const { key, host } = await rpc.request('device.load', null)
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

export async function saveDevice({ host }: { host: Host | null }) {
  await rpc.request('device.save', host && { ...host, hostKey: btoa(String.fromCharCode(...host.hostKey)) })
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
    ready: Boolean(composer && appRuntime),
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

// Match only the fenced block directly following the clicked chip.
export function draftSnippetAfterChip(tail: string) {
  const header = /^\n(`{3,})[\w+-]*\n/.exec(tail)
  if (!header)
    return undefined
  const end = tail.indexOf(`\n${header[1]}`, header[0].length)
  return end < 0 ? undefined : tail.slice(header[0].length, end)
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
    draftSnippet?: string
    endLine?: number | null
    __kettuInternal?: boolean
  } | undefined,
  fallback: () => void,
): boolean {
  if (options?.__kettuInternal || options?.agent || fileOpenMode === 'kettu')
    return false
  const payload: OpenFilePayload = {
    projectPath,
    path,
    line,
    endLine: options?.endLine ?? null,
    root: options?.root,
    fromDraft: options?.fromDraft === true,
    draftSnippet: options?.draftSnippet,
  }
  void rpc.request('host.openFile', payload, 120000)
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
    const payload: OpenDiffPayload = {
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
    return rpc.request('host.openDiff', payload, 120000)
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
  const payload: RevealFolderPayload = {
    projectPath,
    path,
    root: options?.root,
  }
  void rpc.request('host.revealFolder', payload, 120000)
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
    const { handled } = await rpc.request('host.openFile', {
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

function insertReference(payload: Params<'composer.insert'>): Result<'composer.insert'> {
  const composer = selectActiveComposer()
  if (!composer || !appRuntime)
    return { ok: false, reason: 'composer_not_ready' }
  const state = currentComposerState()
  if (payload.sessionId !== state.sessionId || payload.projectPath !== state.projectPath)
    return { ok: false, reason: 'target_changed' }

  const before = composer.getText()
  appRuntime.emitAppEvent({
    kind: 'insert-at-caret',
    sessionId: composer.isFocused() ? null : composer.sessionId,
    text: payload.text,
  })
  const changed = composer.getText() !== before
  pushViewState(true)
  return changed ? { ok: true } : { ok: false, reason: 'insert_no_effect' }
}

async function applyWorkspaceAction(action: WorkspaceActionPayload): Promise<Result<'workspace.action'>> {
  const runtime = appRuntime
  if (!runtime)
    return { ok: false, error: 'runtime_not_ready' }
  if (action.kind === 'requestSnapshot') {
    pushWorkspaceSnapshot()
    return { ok: true }
  }
  const protectDraft = () => currentComposerState().hasDraft || manualNavigation
  if ((action.kind !== 'addProject' || action.automatic) && protectDraft())
    return { ok: false, error: 'navigation_changed' }
  try {
    const added = action.kind === 'addProject' ? await runtime.addProject(action.path) : undefined
    if (runtime !== appRuntime)
      return { ok: false, error: 'runtime_changed' }
    if (added && (currentComposerState().hasDraft || (action.kind === 'addProject' && action.automatic && manualNavigation)))
      return { ok: true, projectPath: added.path }
    programmaticNav = true
    try {
      if (action.kind === 'openSession')
        runtime.openSession(action.sessionId, action.projectPath)
      else if (action.kind === 'openNewSession')
        runtime.openNewSession(action.projectPath, action.worktree)
      else if (added)
        runtime.openNewSession(added.path)
      initialViewSignature = viewSignature(runtime.getViewState())
    }
    finally {
      programmaticNav = false
    }
    pushViewState(true)
    if (added)
      pushWorkspaceSnapshot()
    return { ok: true, projectPath: added?.path }
  }
  catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

window.addEventListener('message', ({ data }: MessageEvent) => {
  if (data?.channel !== channel || data.id !== undefined || rpc.receive(data))
    return
  const message = parseHostMessage(data, channel)
  if (!message)
    return
  switch (message.type) {
    case 'config.update':
      fileOpenMode = message.fileOpenMode
      break
    case 'composer.insert':
      void rpc.respond(message, async () => insertReference(message.payload))
      break
    case 'workspace.action':
      void rpc.respond(message, () => applyWorkspaceAction(message.payload))
      break
  }
})
