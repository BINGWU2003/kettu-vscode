export type FileOpenMode = 'vscode' | 'kettu'

export interface ReferenceSnapshot {
  id: string
  fsPath: string
  relPath: string
  projectPath: string | null
  startLine: number
  endLine: number
  text: string
}

export interface WebviewComposerState {
  ready: boolean
  focused: boolean
  sessionId: string | null
  projectPath: string | null
  hasDraft: boolean
  manualNavigation: boolean
  viewKind: 'pairing' | 'locked' | 'launch' | 'session' | 'new' | 'other'
}

export interface WorkspaceProjectInfo {
  path: string
  name: string
  folders?: string[]
  archivedAt?: number | null
  missing?: boolean
}

export interface WorkspaceSessionWorktree {
  path: string
  cwd?: string
  branch?: string
  repositories?: Array<{ path: string, sourcePath?: string }>
}

export interface WorkspaceSessionInfo {
  id: string
  projectPath: string
  projectOwner?: string
  scratch?: boolean
  archivedAt?: number | null
  updatedAt?: number
  createdAt?: number
  lastActivityAt?: number
  worktree?: WorkspaceSessionWorktree
}

export interface WorkspaceSnapshot {
  projects: WorkspaceProjectInfo[]
  sessions: WorkspaceSessionInfo[]
  currentProjectPath: string | null
  currentSessionId: string | null
  hasDraft: boolean
  manualNavigation: boolean
  viewKind: WebviewComposerState['viewKind']
}

export interface OpenFilePayload {
  request: string
  projectPath: string
  path: string
  line: number | null
  endLine?: number | null
  root?: string
  fromDraft?: boolean
  outside?: boolean
  absolutePath?: string
  snapshotId?: string
}

export interface OpenDiffPayload {
  request: string
  projectPath: string
  path: string
  oldPath?: string | null
  ref: string | null
  baseRef?: string | null
  toWorkingTree?: boolean
  repoPath?: string | null
  oldText: string | null
  newText: string | null
  binary?: boolean
  tooLarge?: boolean
}

export interface RevealFolderPayload {
  request: string
  projectPath: string
  path: string
  root?: string
}

export interface LinkStatePayload {
  state: 'connecting' | 'connected' | 'reconnecting' | 'stopped' | 'pairing'
  reason?: string | null
  hostName?: string
  hostVersion?: string
  deviceName?: string
  kept?: boolean
}

export type WorkspaceActionPayload
  = | { request: string, kind: 'openSession', sessionId: string, projectPath: string }
    | { request: string, kind: 'openNewSession', projectPath: string, worktree?: { path: string, branch: string | null } }
    | { request: string, kind: 'addProject', path: string }
    | { request: string, kind: 'requestSnapshot' }
