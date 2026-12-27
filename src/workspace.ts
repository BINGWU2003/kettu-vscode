import type { WorkspaceProjectInfo, WorkspaceSessionInfo } from '../shared/protocol'
import type { DetectedGitWorktree } from './paths'
import process from 'node:process'
import { isPathEqualOrInside, normalizePathKey } from './paths'

export interface WorkspaceCandidate {
  path: string
  realPath?: string
  gitWorktree?: DetectedGitWorktree | null
}

export type WorkspaceMatchResult
  = | { kind: 'openSession', sessionId: string, projectPath: string, reason: 'worktree' | 'project' }
    | { kind: 'openNewWorktreeSession', projectPath: string, worktreePath: string, branch: string | null }
    | { kind: 'openNewProjectSession', projectPath: string }
    | { kind: 'unmatched', workspacePath: string }
    | { kind: 'none' }

function sessionActivityScore(session: WorkspaceSessionInfo): number {
  return session.lastActivityAt ?? session.updatedAt ?? session.createdAt ?? 0
}

function sessionWorktreeFolders(session: WorkspaceSessionInfo): string[] {
  const wt = session.worktree
  if (!wt)
    return []
  const folders: string[] = []
  if (wt.cwd)
    folders.push(wt.cwd)
  if (wt.path && !folders.includes(wt.path))
    folders.push(wt.path)
  if (wt.repositories) {
    for (const repo of wt.repositories) {
      if (repo.path && !folders.includes(repo.path))
        folders.push(repo.path)
    }
  }
  return folders
}

function projectRoots(project: WorkspaceProjectInfo): string[] {
  const roots = [project.path]
  if (project.folders) {
    for (const folder of project.folders) {
      if (folder && !roots.includes(folder))
        roots.push(folder)
    }
  }
  return roots
}

function matchPathSpecificity(
  folderPaths: readonly string[],
  candidatePath: string,
  platform: NodeJS.Platform,
): { exact: boolean, depth: number } | null {
  const candidateKey = normalizePathKey(candidatePath, platform)
  if (!candidateKey)
    return null
  for (const folder of folderPaths) {
    const folderKey = normalizePathKey(folder, platform)
    if (!folderKey)
      continue
    if (folderKey === candidateKey)
      return { exact: true, depth: candidateKey.length }
    if (isPathEqualOrInside(folder, candidatePath, platform))
      return { exact: false, depth: candidateKey.length }
  }
  return null
}

/**
 * Matches open VS Code workspace folder(s) against Kettu's projects and sessions:
 * 1. Existing Git worktree session (exact match preferred over nearest ancestor)
 * 2. Linked Git worktree whose main repo exists in Kettu projects (new session with worktree preselected)
 * 3. Project root match (exact root preferred over nearest parent project) -> latest non-worktree session or new session
 * 4. Unmatched -> returns first workspace folder so caller can prompt once for `projects.add`
 */
export function matchWorkspaceTarget(
  workspaceFolders: readonly WorkspaceCandidate[],
  projects: readonly WorkspaceProjectInfo[],
  sessions: readonly WorkspaceSessionInfo[],
  platform: NodeJS.Platform = process.platform,
): WorkspaceMatchResult {
  if (workspaceFolders.length === 0)
    return { kind: 'none' }

  return workspaceOptions(workspaceFolders, projects, sessions, platform)[0]
    ?? { kind: 'unmatched', workspacePath: workspaceFolders[0]!.path }
}

export type WorkspaceOption = Extract<WorkspaceMatchResult, { projectPath: string }>

export function workspaceOptions(
  workspaceFolders: readonly WorkspaceCandidate[],
  projects: readonly WorkspaceProjectInfo[],
  sessions: readonly WorkspaceSessionInfo[],
  platform: NodeJS.Platform = process.platform,
) {
  const options = new Map<string, WorkspaceOption>()
  function add(option: WorkspaceOption) {
    const key = normalizePathKey(option.projectPath, platform)
    if (!options.has(key))
      options.set(key, option)
  }
  const activeProjects = projects.filter(p => !p.archivedAt && !p.missing)
  const activeSessions = sessions.filter(s => !s.archivedAt && !s.scratch)

  for (const workspace of workspaceFolders) {
    const folderVariants = workspace.realPath && workspace.realPath !== workspace.path
      ? [workspace.path, workspace.realPath]
      : [workspace.path]

    // 1. Existing worktree session matching this folder or an ancestor worktree root
    let bestWorktree: { session: WorkspaceSessionInfo, exact: boolean, depth: number, activity: number } | null = null
    for (const session of activeSessions) {
      for (const wtFolder of sessionWorktreeFolders(session)) {
        const match = matchPathSpecificity(folderVariants, wtFolder, platform)
        if (!match)
          continue
        const activity = sessionActivityScore(session)
        if (
          !bestWorktree
          || (match.exact && !bestWorktree.exact)
          || (match.exact === bestWorktree.exact && match.depth > bestWorktree.depth)
          || (match.exact === bestWorktree.exact && match.depth === bestWorktree.depth && activity > bestWorktree.activity)
        ) {
          bestWorktree = { session, exact: match.exact, depth: match.depth, activity }
        }
      }
    }
    if (bestWorktree) {
      add({
        kind: 'openSession',
        sessionId: bestWorktree.session.id,
        projectPath: bestWorktree.session.projectOwner ?? bestWorktree.session.projectPath,
        reason: 'worktree',
      })
      continue
    }

    // 2. Linked Git worktree on disk whose main repo is already a Kettu project (no existing session yet)
    if (workspace.gitWorktree) {
      const mainRepo = workspace.gitWorktree.mainRepoPath
      const owners = nearestProjects([mainRepo], activeProjects, platform)
      for (const ownerProject of owners) {
        add({
          kind: 'openNewWorktreeSession',
          projectPath: ownerProject.path,
          worktreePath: workspace.gitWorktree.worktreeRoot,
          branch: workspace.gitWorktree.branch,
        })
      }
      if (owners.length)
        continue
    }

    // 3. Project match (exact root preferred over nearest ancestor)
    for (const matchedProject of nearestProjects(folderVariants, activeProjects, platform)) {
      const projectKey = normalizePathKey(matchedProject.path, platform)
      const rootKeys = new Set(projectRoots(matchedProject).map(r => normalizePathKey(r, platform)))
      // Exclude sessions tied to a distinct worktree so main repo never jumps into a feature worktree
      const matchingSessions = activeSessions
        .filter((session) => {
          if (session.worktree)
            return false
          const ownerKey = normalizePathKey(session.projectOwner ?? session.projectPath, platform)
          const sessionProjKey = normalizePathKey(session.projectPath, platform)
          return ownerKey === projectKey || (!session.projectOwner && rootKeys.has(sessionProjKey))
        })
        .sort((a, b) => sessionActivityScore(b) - sessionActivityScore(a))

      const recent = matchingSessions[0]
      add(recent
        ? { kind: 'openSession', sessionId: recent.id, projectPath: matchedProject.path, reason: 'project' }
        : { kind: 'openNewProjectSession', projectPath: matchedProject.path })
    }
  }
  return [...options.values()]
}

function nearestProjects(
  folderVariants: readonly string[],
  projects: readonly WorkspaceProjectInfo[],
  platform: NodeJS.Platform,
) {
  const matches = projects.flatMap(project => projectRoots(project).flatMap((root, index) => {
    const match = matchPathSpecificity(folderVariants, root, platform)
    return match ? [{ project, ...match, primary: index === 0 }] : []
  }))
  matches.sort((a, b) => Number(b.exact) - Number(a.exact) || b.depth - a.depth || Number(b.primary) - Number(a.primary))
  const best = matches[0]
  return matches.filter(item => item.exact === best?.exact && item.depth === best.depth).map(item => item.project)
}
