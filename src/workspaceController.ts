import type { WorkspaceSnapshot } from '../shared/protocol'
import type { Messages } from './i18n'
import type { ManagedView } from './view'
import type { WorkspaceOption } from './workspace'
import { basename } from 'node:path'
import { window } from 'vscode'
import { detectGitWorktree, normalizePathKey, safeRealpath } from './paths'
import { configuredAddWorkspaceMode, configuredAutoOpenWorkspace, workspaceFolderPaths } from './settings'
import { workspaceOptions } from './workspace'

export function createWorkspaceController(t: Messages, resolveTarget: () => Promise<ManagedView | undefined>) {
  const decisions = new Set<string>()
  const choices = new Map<string, Promise<string | undefined>>()
  let generation = 0

  function reset() {
    generation++
    decisions.clear()
    choices.clear()
  }

  async function add(view: ManagedView, path: string, automatic = false) {
    const result = await view.rpc.request('workspace.action', { kind: 'addProject', path, automatic })
      .catch(err => ({ ok: false, error: String(err) }))
    if (result.ok)
      void window.showInformationMessage(t.projectAdded(basename(path)))
    else
      void window.showErrorMessage(t.projectAddFailed(result.error ?? 'unknown'))
    return result.ok
  }

  async function choose(view: ManagedView, options: WorkspaceOption[], snapshot: WorkspaceSnapshot) {
    if (options.length < 2)
      return options[0]
    const key = JSON.stringify([view.endpoint?.port, options.map(o => o.projectPath)])
    let choice = choices.get(key)
    if (!choice) {
      const items = options.map(({ projectPath }) => ({
        label: snapshot.projects.find(p => p.path === projectPath)?.name || basename(projectPath),
        description: projectPath,
      }))
      choice = Promise.resolve(window.showQuickPick(items, { placeHolder: t.chooseProject })).then(item => item?.description)
      choices.set(key, choice)
    }
    const chosen = await choice
    return options.find(option => option.projectPath === chosen)
  }

  async function handleWorkspaceSnapshot(view: ManagedView, snapshot: WorkspaceSnapshot) {
    const folders = workspaceFolderPaths()
    const channel = view.channel
    const epoch = generation
    const valid = () => generation === epoch && channel === view.channel && !view.disposed
      && configuredAutoOpenWorkspace() && !view.composerState.manualNavigation && !view.composerState.hasDraft

    if (!valid() || !folders.length || view.workspaceMatchedForChannel || snapshot.manualNavigation || snapshot.hasDraft)
      return
    view.workspaceMatchedForChannel = true
    const candidates = await Promise.all(folders.map(async path => ({
      path,
      realPath: (await safeRealpath(path)) ?? undefined,
      gitWorktree: await detectGitWorktree(path),
    })))
    if (!valid())
      return
    const options = workspaceOptions(candidates, snapshot.projects, snapshot.sessions)
    if (!options.length) {
      const path = folders[0]!
      const mode = configuredAddWorkspaceMode()
      const key = JSON.stringify([view.endpoint?.port, normalizePathKey(path)])
      if (mode === 'never' || decisions.has(key))
        return
      decisions.add(key)
      if (mode === 'prompt' && await window.showInformationMessage(t.addWorkspacePrompt(path), t.addProjectAction, t.notNow) !== t.addProjectAction)
        return
      if (!valid() || !workspaceFolderPaths().includes(path) || configuredAddWorkspaceMode() !== mode)
        return
      if (!await add(view, path, true) && epoch === generation)
        decisions.delete(key)
      return
    }

    const match = await choose(view, options, snapshot)
    if (!valid() || !match)
      return
    const { projectPath } = match
    if (match.kind === 'openSession') {
      if (snapshot.currentSessionId !== match.sessionId)
        await view.rpc.request('workspace.action', { kind: 'openSession', sessionId: match.sessionId, projectPath }).catch(() => {})
      return
    }
    if (match.kind === 'openNewProjectSession' && snapshot.viewKind === 'new' && snapshot.currentProjectPath
      && normalizePathKey(snapshot.currentProjectPath) === normalizePathKey(projectPath)) {
      return
    }
    const worktree = match.kind === 'openNewWorktreeSession' ? { path: match.worktreePath, branch: match.branch } : undefined
    await view.rpc.request('workspace.action', { kind: 'openNewSession', projectPath, worktree }).catch(() => {})
  }

  async function handleAddWorkspaceCommand() {
    const folders = workspaceFolderPaths()
    if (!folders.length) {
      void window.showWarningMessage(t.noWorkspaceFolder)
      return
    }
    const path = folders.length === 1
      ? folders[0]
      : (await window.showQuickPick(
          folders.map(folder => ({ label: basename(folder), description: folder })),
          { placeHolder: t.selectWorkspaceToAdd },
        ))?.description
    if (path) {
      const view = await resolveTarget()
      if (view && workspaceFolderPaths().includes(path))
        await add(view, path)
    }
  }

  async function handleAddProjectCommand() {
    const [folder] = await window.showOpenDialog({
      title: t.chooseFolder,
      openLabel: t.addProjectAction,
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
    }) ?? []
    if (!folder)
      return
    if (folder.scheme !== 'file') {
      void window.showWarningMessage(t.localFolderOnly)
      return
    }
    const view = await resolveTarget()
    if (view)
      await add(view, folder.fsPath)
  }

  return { handleWorkspaceSnapshot, handleAddWorkspaceCommand, handleAddProjectCommand, reset }
}
