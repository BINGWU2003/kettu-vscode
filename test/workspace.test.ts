import type { WorkspaceProjectInfo, WorkspaceSessionInfo } from '../shared/protocol'
import { describe, expect, it } from 'vitest'
import { matchWorkspaceTarget, workspaceOptions } from '../src/workspace'

const projects: WorkspaceProjectInfo[] = [
  { path: 'C:\\code\\app', name: 'app' },
  { path: 'C:\\code\\app\\packages\\web', name: 'web' },
  { path: 'C:\\code\\archived', name: 'archived', archivedAt: 100 },
]

const sessions: WorkspaceSessionInfo[] = [
  { id: 'main-old', projectPath: 'C:\\code\\app', lastActivityAt: 100 },
  { id: 'main-new', projectPath: 'C:\\code\\app', lastActivityAt: 300 },
  {
    id: 'wt-session',
    projectPath: 'C:\\code\\app',
    lastActivityAt: 200,
    worktree: { path: 'C:\\code\\wt-feature', branch: 'feat/login' },
  },
  { id: 'archived-session', projectPath: 'C:\\code\\app', lastActivityAt: 999, archivedAt: 500 },
]

describe('matchWorkspaceTarget', () => {
  it('prefers exact root match, selects nearest parent for nested dirs, and avoids app-old matching app', () => {
    const exact = matchWorkspaceTarget([{ path: 'c:/code/app' }], projects, sessions, 'win32')
    expect(exact).toEqual({
      kind: 'openSession',
      sessionId: 'main-new',
      projectPath: 'C:\\code\\app',
      reason: 'project',
    })

    // Nested inside `packages/web` matches `web` (nearest valid project), not `app`
    const nested = matchWorkspaceTarget([{ path: 'C:\\code\\app\\packages\\web\\src' }], projects, sessions, 'win32')
    expect(nested).toEqual({
      kind: 'openNewProjectSession',
      projectPath: 'C:\\code\\app\\packages\\web',
    })

    // `app-old` must NEVER match `app`
    const sibling = matchWorkspaceTarget([{ path: 'C:\\code\\app-old' }], projects, sessions, 'win32')
    expect(sibling).toEqual({
      kind: 'unmatched',
      workspacePath: 'C:\\code\\app-old',
    })
  })

  it('matches existing Git worktree session including subdirectories without crossing into main repo', () => {
    const match = matchWorkspaceTarget(
      [{ path: 'C:\\code\\wt-feature\\src\\components' }],
      projects,
      sessions,
      'win32',
    )
    expect(match).toEqual({
      kind: 'openSession',
      sessionId: 'wt-session',
      projectPath: 'C:\\code\\app',
      reason: 'worktree',
    })
  })

  it('opens a new worktree session when opening a fresh linked worktree of a known project', () => {
    const match = matchWorkspaceTarget(
      [{
        path: 'C:\\code\\wt-fresh\\src',
        gitWorktree: {
          worktreeRoot: 'C:\\code\\wt-fresh',
          mainRepoPath: 'C:\\code\\app',
          branch: 'feat/fresh',
        },
      }],
      projects,
      sessions,
      'win32',
    )
    expect(match).toEqual({
      kind: 'openNewWorktreeSession',
      projectPath: 'C:\\code\\app',
      worktreePath: 'C:\\code\\wt-fresh',
      branch: 'feat/fresh',
    })
  })

  it('follows VS Code multi-root workspace order and skips archived projects', () => {
    const multi = matchWorkspaceTarget(
      [{ path: 'C:\\code\\archived' }, { path: 'C:\\code\\app' }],
      projects,
      sessions,
      'win32',
    )
    expect(multi).toEqual({
      kind: 'openSession',
      sessionId: 'main-new',
      projectPath: 'C:\\code\\app',
      reason: 'project',
    })
  })
})

it('offers each distinct matching project once and keeps the nearest nested root', () => {
  const choices = workspaceOptions(
    [{ path: '/app/sub/src' }, { path: '/app/sub' }, { path: '/shared' }],
    [{ name: 'app', path: '/app', folders: ['/shared'] }, { name: 'sub', path: '/app/sub' }, { name: 'second', path: '/other', folders: ['/shared'] }],
    [],
    'linux',
  )
  expect(choices.map(c => c.projectPath)).toEqual(['/app/sub', '/app', '/other'])
})
