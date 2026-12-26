import type { DiagnosticState } from './diagnostics'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'

export async function readWebBuild(extensionPath: string) {
  try {
    const data = JSON.parse(await readFile(join(extensionPath, 'dist/web/upstream.json'), 'utf8'))
    if (typeof data?.tag === 'string' && /^v\d+\.\d+\.\d+$/.test(data.tag)
      && typeof data.commit === 'string' && /^[a-f0-9]{40}$/.test(data.commit)) {
      return { tag: data.tag as string, commit: data.commit as string }
    }
  }
  catch {
    // The connection menu must also work when the Web bundle is missing.
  }
  return undefined
}

export function diagnosticReport(
  extension: string,
  web: Awaited<ReturnType<typeof readWebBuild>>,
  desktop: DiagnosticState | undefined,
  vscode: string,
  manualPort: boolean,
) {
  // Only report known fields. Never serialize the link, view, host name or raw errors.
  const version = desktop?.hostVersion
  const host = version?.match(/^v?(\d+\.\d+\.\d+)(?:[-+][\w.+-]+)?$/)?.[1]
  const lines = [
    'Kettu for VS Code',
    `Extension: ${extension}`,
    `Embedded Web: ${web?.tag ?? 'unknown'}`,
    `Commit: ${web?.commit ?? 'unknown'}`,
    `Desktop: ${host ?? 'unknown'}`,
    `Connection: ${desktop?.kind ?? 'inactive'}`,
    `Port discovery: ${manualPort ? 'manual' : 'auto'}`,
    `VS Code: ${vscode}`,
    `Platform: ${process.platform} ${process.arch}`,
  ]
  if (desktop?.kind === 'version_incompatible')
    lines.push(`Update: ${desktop.reason === 'update_host' ? 'desktop' : 'extension'}`)
  return { extension, web, host, text: lines.join('\n') }
}
