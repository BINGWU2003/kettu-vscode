import type { Memento, TextDocument } from 'vscode'
import type { OpenDiffPayload, OpenFilePayload, RevealFolderPayload } from '../shared/protocol'
import type { KettuDiffProvider } from './diff'
import type { Messages } from './i18n'
import { basename, isAbsolute } from 'node:path'
import { commands, Position, Range, Selection, Uri, ViewColumn, window, workspace } from 'vscode'
import { resolveVerifiedLocalPath } from './paths'
import { locateSnippetInDocument } from './references'
import { createSelectionHistory, hashSelectionText } from './selectionHistory'
import { configuredFileOpenMode, workspaceFolderPaths } from './settings'

function lineSelection(doc: TextDocument, startLine: number, endLine?: number | null): Selection {
  const safeStart = Math.max(0, Math.min(doc.lineCount - 1, startLine - 1))
  const safeEnd = endLine && endLine >= startLine
    ? Math.max(safeStart, Math.min(doc.lineCount - 1, endLine - 1))
    : safeStart
  const startPos = new Position(safeStart, 0)
  const endPos = new Position(safeEnd, doc.lineAt(safeEnd).text.length)
  return new Selection(startPos, endPos)
}

export function createEditor(t: Messages, diffProvider: KettuDiffProvider, panelActive: () => boolean, state: Memento) {
  const { storeSnapshot, lookup, lookupRange } = createSelectionHistory(state)

  function pickTargetTextColumn(): ViewColumn {
    const visibleEditor = window.visibleTextEditors.find(e => e.viewColumn !== undefined)
    if (panelActive()) {
      return visibleEditor?.viewColumn ?? ViewColumn.Beside
    }
    return ViewColumn.Active
  }

  async function confirmOutsideWorkspace(fsPath: string, offerKettu = true): Promise<'open' | 'kettu' | 'cancel'> {
    const choice = await window.showWarningMessage(
      t.outsideWorkspacePrompt(fsPath),
      { modal: true },
      t.openInVSCode,
      ...offerKettu ? [t.previewInKettu] : [],
    )
    if (choice === t.openInVSCode)
      return 'open'
    if (choice === t.previewInKettu)
      return 'kettu'
    return 'cancel'
  }

  async function handleOpenFile(payload: OpenFilePayload): Promise<boolean> {
    const mode = configuredFileOpenMode()
    if (mode === 'preview')
      return false
    const verified = await resolveVerifiedLocalPath({
      projectPath: payload.projectPath,
      filePath: payload.path,
      root: payload.root,
      absolutePath: payload.absolutePath,
      workspaceFolders: workspaceFolderPaths(),
    })

    if (verified.status === 'unverified')
      return false
    if (verified.status === 'missing') {
      void window.setStatusBarMessage(t.fileMissingFallback, 4000)
      return false
    }
    let openDocument: TextDocument | undefined
    if (verified.status === 'outside') {
      const absoluteDraft = payload.fromDraft && isAbsolute(payload.path)
      if (mode === 'workspace') {
        if (!absoluteDraft)
          return false
        // VS Code can retain a junction or Windows short path in the document URI.
        // Prefer that exact buffer, but keep using the verified real path for new opens.
        const documents = workspace.textDocuments
        const findOpen = (path: string) => {
          const { fsPath } = Uri.file(path)
          return documents.find(doc => doc.uri.scheme === 'file' && doc.uri.fsPath === fsPath)
        }
        openDocument = findOpen(verified.fsPath) ?? findOpen(verified.realPath)
      }
      if (!openDocument) {
        const decision = await confirmOutsideWorkspace(verified.realPath, !absoluteDraft)
        if (decision === 'kettu')
          return false
        if (decision === 'cancel')
          return true
      }
    }

    const doc = openDocument ?? await workspace.openTextDocument(Uri.file(verified.realPath))
    let selection: Selection | undefined

    if (payload.fromDraft && payload.line) {
      const end = payload.endLine ?? payload.line
      if (payload.draftSnippet !== undefined) {
        const snapshot = lookup(verified.fsPath, payload.line, end, payload.draftSnippet)
          ?? lookup(verified.realPath, payload.line, end, payload.draftSnippet)
        const located = snapshot && locateSnippetInDocument(doc.getText(), payload.line, end, snapshot.text, snapshot.startColumn)
        if (!located || located.status === 'not_found' || located.status === 'ambiguous') {
          void window.showInformationMessage(t.snippetChangedFallback)
          return false
        }
        selection = new Selection(located.startLine - 1, located.startColumn, located.endLine - 1, located.endColumn)
      }
      else {
        const rangeEntry = lookupRange(verified.fsPath, payload.line, end)
          ?? lookupRange(verified.realPath, payload.line, end)
        if (rangeEntry?.text !== undefined) {
          const located = locateSnippetInDocument(doc.getText(), payload.line, end, rangeEntry.text, rangeEntry.startColumn)
          if (located.status === 'exact' || located.status === 'relocated')
            selection = new Selection(located.startLine - 1, located.startColumn, located.endLine - 1, located.endColumn)
        }
        else if (rangeEntry) {
          const startIdx = payload.line - 1
          const endIdx = rangeEntry.endPosLine - 1
          if (startIdx >= 0 && endIdx >= startIdx && endIdx < doc.lineCount
            && rangeEntry.startColumn <= doc.lineAt(startIdx).text.length
            && rangeEntry.endColumn <= doc.lineAt(endIdx).text.length) {
            const candidate = new Range(startIdx, rangeEntry.startColumn, endIdx, rangeEntry.endColumn)
            if (hashSelectionText(doc.getText(candidate)) === rangeEntry.textHash)
              selection = new Selection(candidate.start, candidate.end)
          }
        }
      }
    }

    if (!selection && payload.line && payload.line > 0) {
      selection = lineSelection(doc, payload.line, payload.endLine)
    }

    const editor = await window.showTextDocument(doc, {
      viewColumn: pickTargetTextColumn(),
      preview: true,
      selection,
    })
    if (selection) {
      editor.revealRange(new Range(selection.start, selection.end))
    }
    return true
  }

  async function handleOpenDiff(payload: OpenDiffPayload): Promise<boolean> {
    if (configuredFileOpenMode() === 'preview' || payload.binary || payload.tooLarge)
      return false

    const verified = await resolveVerifiedLocalPath({
      projectPath: payload.repoPath ?? payload.projectPath,
      filePath: payload.path,
      workspaceFolders: workspaceFolderPaths(),
    })

    if (verified.status === 'unverified')
      return false
    if (verified.status === 'outside') {
      if (configuredFileOpenMode() === 'workspace')
        return false
      const decision = await confirmOutsideWorkspace(verified.fsPath)
      if (decision === 'kettu')
        return false
      if (decision === 'cancel')
        return true
    }

    if (verified.status === 'missing' && !verified.inWorkspace && configuredFileOpenMode() === 'workspace')
      return false

    const leftUri = diffProvider.register(payload.oldPath || payload.path, payload.oldText ?? '')
    const useEditableRight = (payload.ref === null || payload.toWorkingTree)
      && verified.status === 'workspace'
      && payload.newText !== null
    const rightUri = useEditableRight
      ? Uri.file(verified.realPath)
      : diffProvider.register(payload.path, payload.newText ?? '')

    const title = t.diffTitle(basename(payload.path), payload.ref)
    await commands.executeCommand('vscode.diff', leftUri, rightUri, title, {
      viewColumn: pickTargetTextColumn(),
      preview: true,
    })
    return true
  }

  async function handleRevealFolder(payload: RevealFolderPayload): Promise<boolean> {
    if (configuredFileOpenMode() === 'preview')
      return false
    const verified = await resolveVerifiedLocalPath({
      projectPath: payload.projectPath,
      filePath: payload.path,
      root: payload.root,
      workspaceFolders: workspaceFolderPaths(),
    })
    if (verified.status !== 'workspace')
      return false
    await commands.executeCommand('revealInExplorer', Uri.file(verified.realPath))
    return true
  }

  return { storeSnapshot, handleOpenFile, handleOpenDiff, handleRevealFolder }
}
