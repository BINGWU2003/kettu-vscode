import type { FileOpenMode, OpenDiffPayload, OpenFilePayload, RevealFolderPayload } from '../shared/protocol'
import { rpc } from './channel'
import { currentRuntime } from './runtime'

const initialMode = document.documentElement.dataset.fileOpenMode
let fileOpenMode: FileOpenMode = initialMode === 'preview' || initialMode === 'vscode' ? initialMode : 'workspace'

export function setFileOpenMode(mode: FileOpenMode) {
  fileOpenMode = mode
}

// Match only the fenced block directly following the clicked chip.
export function draftSnippetAfterChip(tail: string) {
  const header = /^\n(`{3,})[\w+-]*\n/.exec(tail)
  if (!header)
    return undefined
  const end = tail.indexOf(`\n${header[1]}`, header[0].length)
  return end < 0 ? undefined : tail.slice(header[0].length, end)
}

export function interceptOpenFile(
  projectPath: string,
  path: string,
  line: number | null,
  options: {
    root?: string
    agent?: unknown
    fromPanel?: boolean
    fromDraft?: boolean
    draftSnippet?: string
    endLine?: number | null
    __kettuInternal?: boolean
  } | undefined,
  fallback: () => void,
): boolean {
  if (options?.__kettuInternal || options?.agent || fileOpenMode === 'preview')
    return false
  const payload: OpenFilePayload = {
    projectPath,
    path,
    line,
    endLine: options?.endLine ?? null,
    root: options?.root,
    fromDraft: options?.fromDraft === true,
    draftSnippet: options?.draftSnippet,
  }
  void rpc.request('host.openFile', payload, 120000)
    .then(({ handled }) => {
      if (!handled)
        fallback()
    }, () => fallback())
  return true
}

export function interceptOpenDiff(
  projectPath: string,
  target: {
    path: string
    oldPath?: string | null
    ref: string | null
    baseRef?: string | null
    toWorkingTree?: boolean
    repoPath?: string | null
  },
  options: { __kettuInternal?: boolean } | undefined,
  fallback: () => void,
): boolean {
  const runtime = currentRuntime()
  if (options?.__kettuInternal || fileOpenMode === 'preview' || !runtime)
    return false
  void runtime.hostRequest('git.fileDiff', {
    projectPath: target.repoPath ?? projectPath,
    path: target.path,
    oldPath: target.oldPath ?? null,
    ref: target.ref,
    ...(target.baseRef ? { baseRef: target.baseRef } : {}),
    ...(target.toWorkingTree ? { toWorkingTree: true } : {}),
  }).then((result: any) => {
    if (!result || result.binary || result.tooLarge) {
      fallback()
      return
    }
    const payload: OpenDiffPayload = {
      projectPath,
      path: target.path,
      oldPath: target.oldPath ?? null,
      ref: target.ref,
      baseRef: target.baseRef ?? null,
      toWorkingTree: target.toWorkingTree === true,
      repoPath: target.repoPath ?? null,
      oldText: typeof result.oldText === 'string' ? result.oldText : null,
      newText: typeof result.newText === 'string' ? result.newText : null,
      binary: Boolean(result.binary),
      tooLarge: Boolean(result.tooLarge),
    }
    return rpc.request('host.openDiff', payload, 120000)
      .then(({ handled }) => {
        if (!handled)
          fallback()
      })
  }).catch(() => fallback())
  return true
}

export function interceptRevealFolder(
  projectPath: string,
  path: string,
  options: { root?: string, fromPanel?: boolean, __kettuInternal?: boolean } | undefined,
  fallback: () => void,
): boolean {
  if (options?.__kettuInternal || options?.fromPanel || fileOpenMode === 'preview')
    return false
  const payload: RevealFolderPayload = {
    projectPath,
    path,
    root: options?.root,
  }
  void rpc.request('host.revealFolder', payload, 120000)
    .then(({ handled }) => {
      if (!handled)
        fallback()
    }, () => fallback())
  return true
}

export async function openOutsidePathInHost(absolutePath: string, fallback: () => Promise<void>): Promise<void> {
  if (fileOpenMode === 'preview')
    return fallback()
  try {
    const { handled } = await rpc.request('host.openFile', {
      projectPath: '',
      path: absolutePath,
      line: null,
      outside: true,
      absolutePath,
    }, 120000)
    if (!handled)
      await fallback()
  }
  catch {
    await fallback()
  }
}
