import type { TextDocumentContentProvider } from 'vscode'
import { randomUUID } from 'node:crypto'
import { EventEmitter, Uri } from 'vscode'

export const DIFF_SCHEME = 'kettu-diff'
const MAX_ENTRIES = 60

/**
 * Serves read-only virtual documents for Kettu native VS Code diffs (left side or historical/deleted right side).
 */
export class KettuDiffProvider implements TextDocumentContentProvider {
  private readonly store = new Map<string, string>()
  private readonly emitter = new EventEmitter<Uri>()
  readonly onDidChange = this.emitter.event

  register(filePath: string, content: string): Uri {
    const clean = filePath.replaceAll('\\', '/').replace(/^\/+/, '') || 'untitled'
    const id = randomUUID().slice(0, 8)
    const uri = Uri.parse(`${DIFF_SCHEME}:/${id}/${encodeURI(clean)}`)
    this.store.set(uri.toString(), content)
    while (this.store.size > MAX_ENTRIES) {
      const oldest = this.store.keys().next().value
      if (!oldest)
        break
      this.store.delete(oldest)
    }
    return uri
  }

  provideTextDocumentContent(uri: Uri): string {
    return this.store.get(uri.toString()) ?? ''
  }

  dispose() {
    this.store.clear()
    this.emitter.dispose()
  }
}
