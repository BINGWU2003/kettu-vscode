import type { LinkStatePayload } from '../shared/protocol'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

export type EndpointProbe
  = | { kind: 'manual', port: number }
    | { kind: 'auto', port: number }
    | { kind: 'direct_disabled', port: 0 }
    | { kind: 'desktop_missing', port: 0 }

export type DiagnosticKind
  = | 'connecting'
    | 'connected'
    | 'pairing'
    | 'reconnecting'
    | 'desktop_not_running'
    | 'direct_disabled'
    | 'port_unreachable'
    | 'pairing_revoked'
    | 'credentials_unavailable'
    | 'version_incompatible'

export interface DiagnosticState {
  kind: DiagnosticKind
  port: number
  hostName?: string
  hostVersion?: string
  reason?: string | null
}

export function kettuSettingsPath(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string | null {
  const appData = platform === 'win32'
    ? env.APPDATA
    : platform === 'darwin'
      ? join(home, 'Library', 'Application Support')
      : env.XDG_CONFIG_HOME || join(home, '.config')
  if (!appData)
    return null
  return join(appData, 'Kettu', 'settings.json')
}

export async function inspectLocalEndpoint(
  configuredPort: number,
  settingsFile: string | null = kettuSettingsPath(),
): Promise<EndpointProbe> {
  if (configuredPort > 0 && configuredPort <= 65535 && Number.isInteger(configuredPort))
    return { kind: 'manual', port: configuredPort }
  if (!settingsFile)
    return { kind: 'desktop_missing', port: 0 }
  try {
    const raw = await readFile(settingsFile, 'utf8')
    const parsed = JSON.parse(raw)
    const direct = parsed?.remote?.direct
    if (direct?.enabled && Number.isInteger(direct.port) && direct.port > 0 && direct.port <= 65535)
      return { kind: 'auto', port: direct.port as number }
    return { kind: 'direct_disabled', port: 0 }
  }
  catch {
    return { kind: 'desktop_missing', port: 0 }
  }
}

export interface DiagnosticInput {
  endpoint: EndpointProbe | null
  link?: LinkStatePayload | null
  socketError?: string | null
  credentialsFailed?: boolean
  hasEverConnected?: boolean
}

/**
 * Combines endpoint probe, transport socket errors, credential health, and HostLink state
 * into an actionable diagnostic state. Normal disconnects never imply clearing pairing.
 */
export function resolveDiagnosticState(input: DiagnosticInput): DiagnosticState {
  const { endpoint, link, socketError, credentialsFailed, hasEverConnected } = input
  if (!endpoint)
    return { kind: 'connecting', port: 0 }
  if (credentialsFailed) {
    return { kind: 'credentials_unavailable', port: endpoint.port }
  }
  if (endpoint.kind === 'direct_disabled') {
    return { kind: 'direct_disabled', port: 0 }
  }
  if (endpoint.kind === 'desktop_missing') {
    return { kind: 'desktop_not_running', port: 0 }
  }
  if (link?.state === 'connected') {
    return {
      kind: 'connected',
      port: endpoint.port,
      hostName: link.hostName,
      hostVersion: link.hostVersion,
    }
  }
  if (link?.state === 'stopped') {
    if (link.reason === 'update_client' || link.reason === 'update_host') {
      return { kind: 'version_incompatible', port: endpoint.port, reason: link.reason }
    }
    if (link.reason === 'removed' || link.reason === 'other_account') {
      return { kind: 'pairing_revoked', port: endpoint.port, reason: link.reason }
    }
  }
  if (socketError === 'ECONNREFUSED' || socketError === 'ETIMEDOUT' || socketError === 'EHOSTUNREACH') {
    if (hasEverConnected) {
      return { kind: 'reconnecting', port: endpoint.port, reason: socketError }
    }
    if (endpoint.kind === 'manual') {
      return { kind: 'port_unreachable', port: endpoint.port, reason: socketError }
    }
    return { kind: 'desktop_not_running', port: endpoint.port, reason: socketError }
  }
  if (link?.state === 'pairing') {
    return { kind: 'pairing', port: endpoint.port }
  }
  if (link?.state === 'reconnecting') {
    return { kind: 'reconnecting', port: endpoint.port, reason: link.reason }
  }
  return { kind: hasEverConnected ? 'reconnecting' : 'connecting', port: endpoint.port }
}
