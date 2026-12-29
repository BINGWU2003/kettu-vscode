export function patchFiles(path, code, patch) {
  if (path.endsWith('/renderer/src/features/files/file-link.tsx')) {
    const before = `  const openOptions = {
    preview: true,
    ...folderOptions,
    ...(file.granted && { granted: true }),
  }`
    const after = `  const openOptions = {
    preview: true,
    ...folderOptions,
    ...(file.granted && { granted: true }),
    ...(file.endLine != null && { endLine: file.endLine }),
  }`
    return patch('fileLink', code, before, after)
  }

  if (path.endsWith('/renderer/src/stores/files.ts')) {
    // Intercept file/folder/diff actions for VS Code native handling; __kettuInternal skips re-interception on fallback.
    const openFileBefore = `  const resolved = !options.agent ? resolveRootFileRef(projectPath, path, options.root) : null`
    const openFileAfter = `  if (interceptOpenFile(projectPath, path, line, options as any, () => openFile(projectPath, path, line, { ...options, __kettuInternal: true } as any))) return
  ${openFileBefore}`
    code = patch('openFile', code, openFileBefore, openFileAfter)

    const revealBefore = `  const botId = activeBotPageId(useViewStore.getState().main)
  if (botId) {
    revealFolderOnBotPage(botId, projectPath, path, options, panelProjects)`
    const revealAfter = `  if (interceptRevealFolder(projectPath, path, options as any, () => revealFolder(projectPath, path, { ...options, __kettuInternal: true } as any))) return
  ${revealBefore}`
    code = patch('reveal', code, revealBefore, revealAfter)

    const openDiffBefore = `export function openDiff(projectPath: string, target: DiffTarget, options?: OpenDocOptions): void {`
    const openDiffAfter = `${openDiffBefore}
  if (interceptOpenDiff(projectPath, target, options as any, () => openDiff(projectPath, target, { ...options, __kettuInternal: true } as any))) return`
    code = patch('diff', code, openDiffBefore, openDiffAfter)

    return `import { interceptOpenDiff, interceptOpenFile, interceptRevealFolder } from '@vscode-bridge'\n${code}`
  }
  return code
}
