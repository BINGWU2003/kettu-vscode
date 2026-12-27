import type { FileOpenMode } from '../shared/protocol'

// Keep the published configuration values at the VS Code boundary.
export function normalizeFileMode(mode: unknown): FileOpenMode {
  return mode === 'vscode' ? 'vscode' : mode === 'kettu' ? 'preview' : 'workspace'
}
