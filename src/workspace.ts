import type { DetectedGitWorktree } from './paths'
import type { WorkspaceProjectInfo, WorkspaceSessionInfo } from './protocol'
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
      return {
        kind: 'openSession',
        sessionId: bestWorktree.session.id,
        projectPath: bestWorktree.session.projectOwner ?? bestWorktree.session.projectPath,
        reason: 'worktree',
      }
    }

    // 2. Linked Git worktree on disk whose main repo is already a Kettu project (no existing session yet)
    if (workspace.gitWorktree) {
      const mainRepo = workspace.gitWorktree.mainRepoPath
      const ownerProject = findBestProject([mainRepo], activeProjects, platform)
      if (ownerProject) {
        return {
          kind: 'openNewWorktreeSession',
          projectPath: ownerProject.path,
          worktreePath: workspace.gitWorktree.worktreeRoot,
          branch: workspace.gitWorktree.branch,
        }
      }
    }

    // 3. Project match (exact root preferred over nearest ancestor)
    const matchedProject = findBestProject(folderVariants, activeProjects, platform)
    if (matchedProject) {
      const projectKey = normalizePathKey(matchedProject.path, platform)
      const rootKeys = new Set(projectRoots(matchedProject).map(r => normalizePathKey(r, platform)))
      // Exclude sessions tied to a distinct worktree so main repo never jumps into a feature worktree
      const matchingSessions = activeSessions
        .filter((session) => {
          if (session.worktree)
            return false
          const ownerKey = normalizePathKey(session.projectOwner ?? session.projectPath, platform)
          const sessionProjKey = normalizePathKey(session.projectPath, platform)
          return ownerKey === projectKey || rootKeys.has(sessionProjKey)
        })
        .sort((a, b) => sessionActivityScore(b) - sessionActivityScore(a))

      if (matchingSessions.length > 0) {
        return {
          kind: 'openSession',
          sessionId: matchingSessions[0]!.id,
          projectPath: matchedProject.path,
          reason: 'project',
        }
      }
      return {
        kind: 'openNewProjectSession',
        projectPath: matchedProject.path,
      }
    }
  }

  return {
    kind: 'unmatched',
    workspacePath: workspaceFolders[0]!.path,
  }
}

function findBestProject(
  folderVariants: readonly string[],
  projects: readonly WorkspaceProjectInfo[],
  platform: NodeJS.Platform,
): WorkspaceProjectInfo | null {
  let best: { project: WorkspaceProjectInfo, exact: boolean, depth: number, isPrimary: boolean } | null = null
  for (const project of projects) {
    const roots = projectRoots(project)
    for (let i = 0; i < roots.length; i++) {
      const root = roots[i]!
      const match = matchPathSpecificity(folderVariants, root, platform)
      if (!match)
        continue
      const isPrimary = i === 0
      if (
        !best
        || (match.exact && !best.exact)
        || (match.exact === best.exact && match.depth > best.depth)
        || (match.exact === best.exact && match.depth === best.depth && isPrimary && !best.isPrimary)
      ) {
        best = { project, exact: match.exact, depth: match.depth, isPrimary }
      }
    }
  }
  return best?.project ?? null
}
