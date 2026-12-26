import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  detectGitWorktree,
  isPathEqualOrInside,
  normalizePathKey,
  relativePosixIfInside,
  resolveVerifiedLocalPath,
} from '../src/paths'

const tempDirs: string[] = []

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'kettu-paths-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

describe('path normalization and boundaries', () => {
  it('normalizes Windows drive letter case, separators, and prevents prefix collisions', () => {
    expect(normalizePathKey('C:\\Work\\App\\', 'win32')).toBe('c:/work/app')
    expect(normalizePathKey('c:/work/app', 'win32')).toBe('c:/work/app')
    expect(isPathEqualOrInside('C:\\Work\\App\\src\\index.ts', 'c:/work/app', 'win32')).toBe(true)
    expect(isPathEqualOrInside('C:\\Work\\App-old\\src\\index.ts', 'c:/work/app', 'win32')).toBe(false)
    expect(isPathEqualOrInside('/repo/app-old', '/repo/app', 'linux')).toBe(false)
    expect(isPathEqualOrInside('/repo/app/sub', '/repo/app', 'linux')).toBe(true)
  })

  it('computes POSIX relative paths including spaces and Chinese characters', () => {
    expect(relativePosixIfInside('D:\\项目\\my app', 'D:\\项目\\my app\\src\\中文 文件.ts', 'win32'))
      .toBe('src/中文 文件.ts')
    expect(relativePosixIfInside('D:\\项目\\app', 'D:\\项目\\app-old\\a.ts', 'win32')).toBeNull()
  })
})

describe('resolveVerifiedLocalPath security checks', () => {
  it('verifies files inside workspace, detects outside paths, missing files, and remote paths', async () => {
    const root = await makeTempDir()
    const ws = join(root, 'workspace')
    const outside = join(root, 'outside')
    await mkdir(join(ws, 'src'), { recursive: true })
    await mkdir(outside, { recursive: true })
    const inFile = join(ws, 'src', 'hello.ts')
    const outFile = join(outside, 'secret.txt')
    await writeFile(inFile, 'export const a = 1\n', 'utf8')
    await writeFile(outFile, 'secret\n', 'utf8')

    const ok = await resolveVerifiedLocalPath({
      projectPath: ws,
      filePath: 'src/hello.ts',
      workspaceFolders: [ws],
    })
    expect(ok.status).toBe('workspace')

    const traversal = await resolveVerifiedLocalPath({
      projectPath: ws,
      filePath: '../outside/secret.txt',
      workspaceFolders: [ws],
    })
    expect(traversal.status).toBe('outside')

    const missing = await resolveVerifiedLocalPath({
      projectPath: ws,
      filePath: 'src/deleted.ts',
      workspaceFolders: [ws],
    })
    expect(missing).toMatchObject({ status: 'missing', inWorkspace: true })

    const remote = await resolveVerifiedLocalPath({
      projectPath: 'remote-host:/srv/app',
      filePath: 'index.ts',
      workspaceFolders: [ws],
    })
    expect(remote.status).toBe('unverified')
  })

  it('treats symlinks escaping the workspace as outside paths', async () => {
    const root = await makeTempDir()
    const ws = join(root, 'workspace')
    const outside = join(root, 'outside')
    await mkdir(ws, { recursive: true })
    await mkdir(outside, { recursive: true })
    const outFile = join(outside, 'escape.txt')
    const linkFile = join(ws, 'link.txt')
    await writeFile(outFile, 'outside', 'utf8')

    let created = false
    try {
      await symlink(outFile, linkFile, 'file')
      created = true
    }
    catch {
      // On Windows without Developer Mode/admin privileges, file symlinks may return EPERM;
      // fall back to a directory junction to still verify symlink escape detection.
      const linkDir = join(ws, 'linked-outside')
      await symlink(outside, linkDir, 'junction')
      const escaped = await resolveVerifiedLocalPath({
        projectPath: ws,
        filePath: 'linked-outside/escape.txt',
        workspaceFolders: [ws],
      })
      expect(escaped.status).toBe('outside')
    }

    if (created) {
      const escaped = await resolveVerifiedLocalPath({
        projectPath: ws,
        filePath: 'link.txt',
        workspaceFolders: [ws],
      })
      expect(escaped.status).toBe('outside')
    }
  })
})

describe('detectGitWorktree', () => {
  it('detects linked git worktree from root or nested subdirectory and ignores primary repos', async () => {
    const root = await makeTempDir()
    const mainRepo = join(root, 'main-repo')
    const wtGitDir = join(mainRepo, '.git', 'worktrees', 'feat-demo')
    const wtDir = join(root, 'wt-demo')
    const wtSub = join(wtDir, 'packages', 'app')
    await mkdir(wtGitDir, { recursive: true })
    await mkdir(wtSub, { recursive: true })
    await writeFile(join(wtGitDir, 'commondir'), '../..\n', 'utf8')
    await writeFile(join(wtGitDir, 'HEAD'), 'ref: refs/heads/feat/demo\n', 'utf8')
    await writeFile(join(wtDir, '.git'), `gitdir: ${wtGitDir}\n`, 'utf8')

    const detected = await detectGitWorktree(wtSub)
    expect(detected).not.toBeNull()
    expect(normalizePathKey(detected!.worktreeRoot)).toBe(normalizePathKey(wtDir))
    expect(normalizePathKey(detected!.mainRepoPath)).toBe(normalizePathKey(mainRepo))
    expect(detected!.branch).toBe('feat/demo')

    const primary = await detectGitWorktree(mainRepo)
    expect(primary).toBeNull()
  })
})
