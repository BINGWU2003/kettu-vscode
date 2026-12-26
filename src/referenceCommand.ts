import type { Range, Uri } from 'vscode'
import type { Messages } from './i18n'
import type { InsertTarget } from './insertTarget'
import type { FileReferenceItem, ReferenceSnapshot } from './references'
import type { ManagedView } from './view'
import { open, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { window } from 'vscode'
import { isCurrentTarget } from './insertTarget'
import { normalizePathKey, relativePosixIfInside, toPosixSlashes } from './paths'
import { formatFileReferences, formatSelectionReference, isBinaryBuffer, isBinaryExtension, MAX_FILE_REFERENCE_BYTES, selectionLineRange } from './references'
import { workspaceFolderPaths } from './settings'

async function readHeadBytes(fsPath: string, maxBytes = 8192): Promise<Uint8Array> {
  const handle = await open(fsPath, 'r')
  try {
    const buf = new Uint8Array(maxBytes)
    const { bytesRead } = await handle.read(buf, 0, maxBytes, 0)
    return buf.subarray(0, bytesRead)
  }
  finally {
    await handle.close()
  }
}

export function createReferenceCommand(
  t: Messages,
  resolveReadyTargetView: () => Promise<InsertTarget<ManagedView> | null>,
  pickMostRecentView: () => ManagedView | undefined,
  storeSnapshot: (snapshot: ReferenceSnapshot) => void,
) {
  async function insert(target: InsertTarget<ManagedView>, text: string, snapshot?: ReferenceSnapshot) {
    if (!isCurrentTarget(target, pickMostRecentView())) {
      void window.showWarningMessage(t.waitingTargetChanged)
      return false
    }
    const { sessionId, projectPath } = target
    const reply = await target.view.rpc.request('composer.insert', { text, sessionId, projectPath })
      .catch(err => ({ ok: false, reason: String(err) }))
    if (!reply.ok)
      void window.showWarningMessage(reply.reason === 'target_changed' ? t.waitingTargetChanged : t.insertFailed(reply.reason))
    else if (snapshot)
      storeSnapshot(snapshot)
    return reply.ok
  }

  function formatPathForTarget(fsPath: string, targetProjectPath: string | null): { pathLabel: string, inTargetProject: boolean } {
    if (targetProjectPath) {
      const rel = relativePosixIfInside(targetProjectPath, fsPath)
      if (rel !== null)
        return { pathLabel: rel || basename(fsPath), inTargetProject: true }
    }
    for (const folder of workspaceFolderPaths()) {
      const rel = relativePosixIfInside(folder, fsPath)
      if (rel !== null)
        return { pathLabel: rel || basename(fsPath), inTargetProject: false }
    }
    return { pathLabel: toPosixSlashes(fsPath), inTargetProject: false }
  }

  async function referenceResources(uris: readonly Uri[]) {
    // Deduplicate while preserving user selection order
    const unique: Uri[] = []
    const seen = new Set<string>()
    for (const uri of uris) {
      if (uri.scheme !== 'file')
        continue
      const key = normalizePathKey(uri.fsPath)
      if (seen.has(key))
        continue
      seen.add(key)
      unique.push(uri)
    }
    if (unique.length === 0) {
      void window.showWarningMessage(t.noReadableTarget)
      return
    }

    const target = await resolveReadyTargetView()
    if (!target)
      return

    const items: FileReferenceItem[] = []
    const skipped: string[] = []
    for (const uri of unique) {
      try {
        const info = await stat(uri.fsPath)
        const { pathLabel, inTargetProject } = formatPathForTarget(uri.fsPath, target.projectPath)
        if (info.isDirectory()) {
          items.push({ pathLabel, inTargetProject, isFolder: true })
          continue
        }
        if (isBinaryExtension(uri.fsPath)) {
          skipped.push(`${basename(uri.fsPath)} (${t.skipBinary})`)
          continue
        }
        if (info.size > MAX_FILE_REFERENCE_BYTES) {
          skipped.push(`${basename(uri.fsPath)} (${t.skipTooLarge})`)
          continue
        }
        const head = await readHeadBytes(uri.fsPath)
        if (isBinaryBuffer(head)) {
          skipped.push(`${basename(uri.fsPath)} (${t.skipBinary})`)
          continue
        }
        items.push({ pathLabel, inTargetProject, isFolder: false })
      }
      catch {
        skipped.push(`${basename(uri.fsPath)} (${t.skipUnreadable})`)
      }
    }

    if (skipped.length > 0) {
      void window.showWarningMessage(t.skippedFiles(skipped.join(', ')))
    }
    if (items.length === 0)
      return

    return insert(target, formatFileReferences(items))
  }

  async function handleReferenceCommand(uri?: Uri, uris?: Uri[]) {
    // Explorer context always passes (clickedUri, selectedUris[]) as a non-empty array.
    if (Array.isArray(uris) && uris.length > 0) {
      await referenceResources(uris)
      return
    }

    const editor = window.activeTextEditor
    // Editor context passes (activeEditorUri) with no uris array; shortcut/palette passes no args.
    const fromEditorContext = Boolean(
      uri?.scheme === 'file'
      && editor?.document.uri.scheme === 'file'
      && normalizePathKey(uri.fsPath) === normalizePathKey(editor.document.uri.fsPath),
    )
    if (uri?.scheme === 'file' && !fromEditorContext) {
      await referenceResources([uri])
      return
    }

    if (!editor || editor.document.uri.scheme !== 'file') {
      void window.showWarningMessage(editor ? t.noReadableTarget : t.noActiveEditor)
      return
    }

    const doc = editor.document
    let sel: Range = editor.selection
    if (fromEditorContext && sel.isEmpty) {
      const line = doc.lineAt(sel.start.line)
      if (line.text.trim())
        sel = line.range
    }
    if (!sel.isEmpty) {
      const { startLine, endLine } = selectionLineRange(
        sel.start.line,
        sel.start.character,
        sel.end.line,
        sel.end.character,
        sel.isEmpty,
      )
      const selectedText = doc.getText(sel)
      const { uri, isDirty } = doc
      const startColumn = sel.start.character
      const endPosLine = sel.end.line + 1
      const endColumn = sel.end.character
      const target = await resolveReadyTargetView()
      if (!target)
        return
      const { pathLabel, inTargetProject } = formatPathForTarget(uri.fsPath, target.projectPath)

      const formatted = formatSelectionReference({
        pathLabel,
        inTargetProject,
        startLine,
        endLine,
      })

      const snapshot: ReferenceSnapshot = {
        fsPath: uri.fsPath,
        startLine,
        startColumn,
        endLine,
        endPosLine,
        endColumn,
        text: selectedText,
      }
      const inserted = await insert(target, formatted, snapshot)
      if (inserted && isDirty) {
        void window.setStatusBarMessage(t.unsavedFileHint, 4500)
      }
      return
    }

    // No selection in editor: reference current file lightly
    const inserted = await referenceResources([doc.uri])
    if (inserted && doc.isDirty) {
      void window.setStatusBarMessage(t.unsavedFileHint, 4500)
    }
  }

  return handleReferenceCommand
}
