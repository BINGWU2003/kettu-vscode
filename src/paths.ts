import { readFile, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import process from 'node:process'

export function isWindowsPlatform(platform: NodeJS.Platform = process.platform) {
  return platform === 'win32'
}

/**
 * Normalizes a filesystem path for reliable cross-platform comparison:
 * - Resolves `.` / `..` segments
 * - Converts separators to `/`
 * - Lowercases Windows drive letters (and full path on Windows for case-insensitive matching)
 * - Strips trailing slashes except root (`/` or `c:/`)
 */
export function normalizePathKey(input: string, platform: NodeJS.Platform = process.platform): string {
  if (!input)
    return ''
  const win = isWindowsPlatform(platform)
  let cleaned = input.trim().replaceAll('\\', '/')
  if (win && /^[a-z]:/i.test(cleaned)) {
    cleaned = cleaned[0]!.toLowerCase() + cleaned.slice(1)
  }
  const parts: string[] = []
  const isUnc = win && cleaned.startsWith('//')
  let prefix = ''
  let rest = cleaned
  if (isUnc) {
    prefix = '//'
    rest = cleaned.slice(2)
  }
  else if (win && /^[a-z]:\//i.test(cleaned)) {
    prefix = `${cleaned.slice(0, 2)}/`
    rest = cleaned.slice(3)
  }
  else if (cleaned.startsWith('/')) {
    prefix = '/'
    rest = cleaned.slice(1)
  }
  for (const segment of rest.split('/')) {
    if (!segment || segment === '.')
      continue
    if (segment === '..') {
      if (parts.length > 0)
        parts.pop()
      continue
    }
    parts.push(segment)
  }
  const joined = prefix + parts.join('/')
  return win ? joined.toLowerCase() : joined
}

/**
 * Normalizes path display while keeping original case (except drive letter uppercased on Windows)
 * and using POSIX slashes for relative path presentation.
 */
export function toPosixSlashes(input: string): string {
  return input.replaceAll('\\', '/')
}

/**
 * Returns true if `child` is equal to `parent` or strictly nested inside `parent`,
 * enforcing directory boundary checks so `/app-old` never matches `/app`.
 */
export function isPathEqualOrInside(
  child: string,
  parent: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const c = normalizePathKey(child, platform)
  const p = normalizePathKey(parent, platform)
  if (!c || !p)
    return false
  if (c === p)
    return true
  const boundary = p.endsWith('/') ? p : `${p}/`
  return c.startsWith(boundary)
}

/**
 * Computes POSIX relative path from `base` to `target` when `target` is inside `base`.
 * Returns `null` when `target` is outside `base`.
 */
export function relativePosixIfInside(
  base: string,
  target: string,
  platform: NodeJS.Platform = process.platform,
): string | null {
  if (!isPathEqualOrInside(target, base, platform))
    return null
  const baseKey = normalizePathKey(base, platform)
  const targetKey = normalizePathKey(target, platform)
  if (baseKey === targetKey)
    return ''
  const rawBase = toPosixSlashes(base).replace(/\/+$/, '')
  const rawTarget = toPosixSlashes(target).replace(/\/+$/, '')
  const prefixLen = baseKey.endsWith('/') ? baseKey.length : baseKey.length + 1
  if (rawTarget.length >= prefixLen) {
    const rawRel = rawTarget.slice(rawBase.length).replace(/^\/+/, '')
    if (rawRel)
      return rawRel
  }
  return targetKey.slice(prefixLen)
}

export function looksLikeRemoteHostPath(input: string): boolean {
  // Kettu prefixes remote host paths with `<hostId>:/...` or similar non-drive schemes
  if (/^[a-z]:[\\/]/i.test(input))
    return false
  return /^[\w-]{2,}:/.test(input)
}

export async function safeRealpath(target: string): Promise<string | null> {
  try {
    return await realpath(target)
  }
  catch {
    return null
  }
}

/**
 * Resolves the real path of the nearest existing ancestor when the leaf does not exist yet
 * (e.g. deleted or renamed file), preserving the remaining relative suffix.
 */
async function resolveRealpathWithFallback(target: string): Promise<{ realPath: string, exists: boolean }> {
  const direct = await safeRealpath(target)
  if (direct)
    return { realPath: direct, exists: true }
  const suffix: string[] = []
  let current = resolve(target)
  for (let i = 0; i < 64; i++) {
    const parent = dirname(current)
    if (parent === current)
      break
    const base = current.slice(parent.length).replace(/^[\\/]+/, '')
    if (base)
      suffix.unshift(base)
    current = parent
    const ancestorReal = await safeRealpath(current)
    if (ancestorReal)
      return { realPath: join(ancestorReal, ...suffix), exists: false }
  }
  return { realPath: resolve(target), exists: false }
}

export type VerifiedLocalPath
  = | { status: 'workspace', fsPath: string, realPath: string, workspaceRoot: string }
    | { status: 'outside', fsPath: string, realPath: string }
    | { status: 'missing', fsPath: string, inWorkspace: boolean }
    | { status: 'unverified' }

export interface VerifyPathOptions {
  projectPath?: string | null
  filePath: string
  root?: string | null
  absolutePath?: string | null
  workspaceFolders: readonly string[]
  platform?: NodeJS.Platform
}

/**
 * Resolves and security-checks a file path reported by the Kettu Webview before opening in VS Code.
 * All symlink resolution, path traversal checks, and workspace containment happen in the extension host.
 */
export async function resolveVerifiedLocalPath(options: VerifyPathOptions): Promise<VerifiedLocalPath> {
  const platform = options.platform ?? process.platform
  const { filePath, root, projectPath, absolutePath, workspaceFolders } = options

  if (absolutePath && looksLikeRemoteHostPath(absolutePath))
    return { status: 'unverified' }
  if (projectPath && looksLikeRemoteHostPath(projectPath))
    return { status: 'unverified' }
  if (root && looksLikeRemoteHostPath(root))
    return { status: 'unverified' }

  let candidate: string | null = null
  if (absolutePath && isAbsolute(absolutePath)) {
    candidate = resolve(absolutePath)
  }
  else if (isAbsolute(filePath)) {
    candidate = resolve(filePath)
  }
  else {
    const base = root || projectPath
    if (!base || !isAbsolute(base))
      return { status: 'unverified' }
    candidate = resolve(base, filePath)
  }

  // Must look like a valid local path for the current OS
  if (isWindowsPlatform(platform) && !/^[a-z]:[\\/]|^\\\\/i.test(candidate))
    return { status: 'unverified' }

  const { realPath, exists } = await resolveRealpathWithFallback(candidate)

  // Check realpath containment against every workspace folder's realpath as well as raw path
  const resolvedWorkspaces = await Promise.all(
    workspaceFolders.map(async folder => ({
      raw: folder,
      real: (await safeRealpath(folder)) ?? resolve(folder),
    })),
  )

  const matchingWorkspace = resolvedWorkspaces.find(
    ws => isPathEqualOrInside(realPath, ws.real, platform),
  )

  if (!exists) {
    return {
      status: 'missing',
      fsPath: candidate,
      inWorkspace: Boolean(matchingWorkspace),
    }
  }

  // Verify it is actually accessible on disk
  try {
    await stat(realPath)
  }
  catch {
    return {
      status: 'missing',
      fsPath: candidate,
      inWorkspace: Boolean(matchingWorkspace),
    }
  }

  if (matchingWorkspace) {
    return {
      status: 'workspace',
      fsPath: candidate,
      realPath,
      workspaceRoot: matchingWorkspace.raw,
    }
  }

  return {
    status: 'outside',
    fsPath: candidate,
    realPath,
  }
}

export interface DetectedGitWorktree {
  worktreeRoot: string
  mainRepoPath: string
  branch: string | null
}

/**
 * Detects whether `folderPath` (or one of its ancestors) is a linked Git worktree
 * by reading `.git` files directly without spawning subprocesses.
 */
export async function detectGitWorktree(folderPath: string): Promise<DetectedGitWorktree | null> {
  let current = resolve(folderPath)
  for (let depth = 0; depth < 32; depth++) {
    const dotGit = join(current, '.git')
    try {
      const info = await stat(dotGit)
      if (info.isDirectory()) {
        // Primary repository, not a linked worktree
        return null
      }
      if (info.isFile()) {
        const content = await readFile(dotGit, 'utf8')
        const match = /^gitdir:[ \t]*(\S.*)$/im.exec(content.trim())
        if (!match)
          return null
        const gitDir = resolve(current, match[1]!.trim())
        let mainGitDir: string | null = null
        try {
          const common = (await readFile(join(gitDir, 'commondir'), 'utf8')).trim()
          if (common)
            mainGitDir = resolve(gitDir, common)
        }
        catch {
          // Fallback: <main>/.git/worktrees/<name>
          const normalized = toPosixSlashes(gitDir)
          const idx = normalized.lastIndexOf('/worktrees/')
          if (idx > 0)
            mainGitDir = gitDir.slice(0, idx)
        }
        if (!mainGitDir)
          return null
        const mainRepoPath = dirname(mainGitDir)
        let branch: string | null = null
        try {
          const head = (await readFile(join(gitDir, 'HEAD'), 'utf8')).trim()
          const refMatch = /^ref:\s*refs\/heads\/(.+)$/.exec(head)
          if (refMatch)
            branch = refMatch[1]!.trim()
        }
        catch { /* Detached or unreadable HEAD */ }
        return {
          worktreeRoot: current,
          mainRepoPath,
          branch,
        }
      }
    }
    catch {
      // No .git at this level; walk up
    }
    const parent = dirname(current)
    if (parent === current)
      break
    current = parent
  }
  return null
}
