import type { LinkStatePayload, Params, Result, WebviewComposerState, WorkspaceActionPayload, WorkspaceProjectInfo, WorkspaceSessionInfo, WorkspaceSnapshot } from '../shared/protocol'
import { sendHost } from './channel'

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

export function currentRuntime() {
  return appRuntime
}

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
export function pushViewState(force = false) {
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

export function insertReference(payload: Params<'composer.insert'>): Result<'composer.insert'> {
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

export async function applyWorkspaceAction(action: WorkspaceActionPayload): Promise<Result<'workspace.action'>> {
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
