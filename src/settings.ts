import type { FileOpenMode } from './protocol'
import { workspace } from 'vscode'

export function configuredPort(): number {
  return workspace.getConfiguration('kettu').get<number>('port', 0)
}

export function configuredFileOpenMode(): FileOpenMode {
  const mode = workspace.getConfiguration('kettu').get<FileOpenMode>('fileOpenMode', 'vscode')
  return mode === 'kettu' || mode === 'auto' ? mode : 'vscode'
}

export function configuredAutoOpenWorkspace(): boolean {
  return workspace.getConfiguration('kettu').get<boolean>('autoOpenWorkspace', true)
}

export function workspaceFolderPaths(): string[] {
  return (workspace.workspaceFolders ?? [])
    .filter(folder => folder.uri.scheme === 'file')
    .map(folder => folder.uri.fsPath)
}

export function configuredAddWorkspaceMode() {
  const mode = workspace.getConfiguration('kettu').get<string>('addWorkspaceMode', 'prompt')
  return mode === 'always' || mode === 'never' ? mode : 'prompt'
}
