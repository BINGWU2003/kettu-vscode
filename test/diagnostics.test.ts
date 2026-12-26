import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { inspectLocalEndpoint, resolveDiagnosticState } from '../src/diagnostics'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('inspectLocalEndpoint', () => {
  it('distinguishes manual port, auto port, disabled direct access, and missing settings', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kettu-diag-'))
    tempDirs.push(dir)
    const settingsFile = join(dir, 'settings.json')

    expect(await inspectLocalEndpoint(4099, settingsFile)).toEqual({ kind: 'manual', port: 4099 })
    expect(await inspectLocalEndpoint(0, settingsFile)).toEqual({ kind: 'desktop_missing', port: 0 })

    await writeFile(settingsFile, JSON.stringify({ remote: { direct: { enabled: false, port: 4077 } } }))
    expect(await inspectLocalEndpoint(0, settingsFile)).toEqual({ kind: 'direct_disabled', port: 0 })

    await writeFile(settingsFile, JSON.stringify({ remote: { direct: { enabled: true, port: 4077 } } }))
    expect(await inspectLocalEndpoint(0, settingsFile)).toEqual({ kind: 'auto', port: 4077 })
  })
})

describe('resolveDiagnosticState', () => {
  it('distinguishes all required diagnostic states and preserves pairing on transient disconnects', () => {
    expect(resolveDiagnosticState({
      endpoint: { kind: 'auto', port: 4077 },
      credentialsFailed: true,
    }).kind).toBe('credentials_unavailable')

    expect(resolveDiagnosticState({
      endpoint: { kind: 'direct_disabled', port: 0 },
    }).kind).toBe('direct_disabled')

    expect(resolveDiagnosticState({
      endpoint: { kind: 'desktop_missing', port: 0 },
    }).kind).toBe('desktop_not_running')

    expect(resolveDiagnosticState({
      endpoint: { kind: 'auto', port: 4077 },
      socketError: 'ECONNREFUSED',
      hasEverConnected: false,
    }).kind).toBe('desktop_not_running')

    expect(resolveDiagnosticState({
      endpoint: { kind: 'manual', port: 4099 },
      socketError: 'ECONNREFUSED',
      hasEverConnected: false,
    }).kind).toBe('port_unreachable')

    // After a session was connected, a temporary socket failure reports reconnecting (not fatal / never clears pairing)
    expect(resolveDiagnosticState({
      endpoint: { kind: 'manual', port: 4099 },
      socketError: 'ECONNREFUSED',
      hasEverConnected: true,
    }).kind).toBe('reconnecting')

    expect(resolveDiagnosticState({
      endpoint: { kind: 'auto', port: 4077 },
      link: { state: 'stopped', reason: 'removed' },
    }).kind).toBe('pairing_revoked')

    expect(resolveDiagnosticState({
      endpoint: { kind: 'auto', port: 4077 },
      link: { state: 'stopped', reason: 'update_host' },
    })).toMatchObject({ kind: 'version_incompatible', reason: 'update_host' })

    expect(resolveDiagnosticState({
      endpoint: { kind: 'auto', port: 4077 },
      link: { state: 'connected', hostName: 'MyPC', hostVersion: '0.1.108' },
    })).toEqual({ kind: 'connected', port: 4077, hostName: 'MyPC', hostVersion: '0.1.108' })
  })
})
