import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { expect, it } from 'vitest'
import release from '../.kettu-release.json'
import { startTestHost } from '../upstream/kettu/src/agent-host/testing/harness'
import { tempFolder } from '../upstream/kettu/src/agent-host/testing/temp'
import { ActivityLog } from '../upstream/kettu/src/remote-host/activity'
import { DeviceStore } from '../upstream/kettu/src/remote-host/devices'
import { PairingCodes } from '../upstream/kettu/src/remote-host/pairing'
import { RemoteServer } from '../upstream/kettu/src/remote-host/server'
import { streamTransport } from '../upstream/kettu/src/remote-host/stream-transport'
import { memoryPorts } from '../upstream/kettu/src/remote-host/testing/memory'
import { hostSettingsPart } from '../upstream/kettu/src/shared/remote/host-admin'
import { generateKeyPair } from '../upstream/kettu/src/shared/remote/noise'
import { DEFAULT_SETTINGS } from '../upstream/kettu/src/shared/settings'

it('pairs a fresh VS Code profile and continues a Kettu session', async () => {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.NODE_OPTIONS
  const code = env.VSCODE_EXE || process.env.PATH?.split(';')
    .filter(folder => existsSync(join(folder, 'code.cmd')))
    .map(folder => resolve(folder, '../Code.exe'))
    .find(file => existsSync(file))
  if (!code)
    throw new Error('Set VSCODE_EXE to the desktop executable')
  const root = resolve('../..')
  const dir = await tempFolder('kettu-vscode-')
  const agent = await startTestHost({ userDataPath: join(dir, 'host') })
  const desktop = agent.connect()
  await desktop.request('projects.add', { path: agent.project })
  await writeFile(join(agent.project, 'sample.ts'), 'export const initial = true\nexport const second = 2\n', 'utf8')
  await writeFile(join(agent.project, 'other.ts'), 'export const other = true\n', 'utf8')
  const session = await desktop.request('sessions.create', { agentId: 'fake-agent', projectPath: agent.project })
  await desktop.open(session.id)
  await desktop.request('sessions.rename', { sessionId: session.id, title: 'VSCodeSmoke' })
  const sessionB = await desktop.request('sessions.create', { agentId: 'fake-agent', projectPath: agent.project })
  await desktop.open(sessionB.id)
  await desktop.request('sessions.rename', { sessionId: sessionB.id, title: 'VSCodeSmokeB' })
  const log = () => {}
  const devices = await DeviceStore.load(dir, log)
  const activity = await ActivityLog.load(dir, log)
  const staticKey = await generateKeyPair()
  let link = ''
  let port = 0
  let approvals = 0
  const connectedDevices = new Set<string>()
  const pairing = new PairingCodes({
    hostKey: staticKey.publicKey,
    addresses: () => [{ host: '127.0.0.1', port }],
    send(id, state) {
      if (state.state === 'waiting')
        link = state.link
      if (state.state === 'confirm') {
        const { attempt } = state
        if (!attempt)
          throw new Error('Missing pairing attempt ID')
        approvals++
        queueMicrotask(() => pairing.answer(id, { add: true, name: 'VS Code test', attempt }))
      }
    },
  })
  const remote = new RemoteServer({
    devices,
    activity,
    pairing,
    staticKey,
    log,
    host: { name: 'SmokeHost', platform: process.platform, version: release.tag.slice(1) },
    uploads: join(dir, 'uploads'),
    changed: () => {},
    // The in-process harness has no Electron main to answer desktop preference reads.
    async admin(_id, method) {
      switch (method) {
        case 'settings.get':
          return { result: hostSettingsPart(DEFAULT_SETTINGS) }
        case 'host.info':
          return { result: { name: 'SmokeHost', version: release.tag.slice(1), system: process.platform, userDataPath: dir, isPackaged: false } }
        case 'themes.get':
          return { result: { installed: [], failed: [] } }
        case 'remote.status':
          return { result: { state: 'on', hostName: 'SmokeHost', systemName: 'Test', devices: [], online: [], plainTextKey: false, direct: { state: 'off' } } }
        default:
          return { error: { code: 'forbidden', message: 'No desktop admin in this test' } }
      }
    },
    openAgentPort: async (device) => {
      connectedDevices.add(device.id)
      const [client, host] = memoryPorts()
      agent.host.connect(host, device)
      return client
    },
  })
  const server = createServer(socket => remote.accept(streamTransport(socket)))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  port = (server.address() as { port: number }).port
  const debug = createServer()
  debug.listen(0, '127.0.0.1')
  await once(debug, 'listening')
  const debugPort = (debug.address() as { port: number }).port
  debug.close()
  pairing.open(1)
  await mkdir(join(dir, 'profile/User'), { recursive: true })
  await writeFile(join(dir, 'profile/User/settings.json'), JSON.stringify({
    'kettu.port': port,
    'workbench.startupEditor': 'none',
    // Use a stand-in executable so link tests never launch the user's browser.
    'workbench.externalBrowser': env.KETTU_SMOKE_BROWSER || process.execPath,
    'update.mode': 'none',
  }))
  await writeFile(join(dir, 'pair'), link, { mode: 0o600 })
  const app = spawn(code, [
    '--disable-extensions',
    '--disable-gpu',
    ...(process.platform === 'linux' && env.GITHUB_ACTIONS === 'true' ? ['--no-sandbox', '--password-store=basic'] : []),
    '--skip-welcome',
    '--skip-release-notes',
    '--disable-workspace-trust',
    '--disable-updates',
    '--disable-telemetry',
    `--user-data-dir=${join(dir, 'profile')}`,
    `--extensions-dir=${join(dir, 'extensions')}`,
    `--extensionDevelopmentPath=${env.KETTU_SMOKE_EXTENSION_PATH || root}`,
    `--extensionTestsPath=${join(root, 'scripts/webview.smoke.cjs')}`,
    `--remote-debugging-port=${debugPort}`,
    agent.project,
  ], {
    env: { ...env, KETTU_SMOKE_DIR: dir, KETTU_SMOKE_PORT: String(debugPort) },
    windowsHide: true,
    timeout: 110000,
    stdio: 'inherit',
  })
  try {
    const [exit] = await once(app, 'exit')
    expect(exit).toBe(0)
    expect(approvals).toBe(1)
    expect(devices.list()).toHaveLength(1)
    expect([...connectedDevices]).toEqual([devices.list()[0].id])
    expect(desktop.entries(session.id).some(e => e.kind === 'turn_end')).toBe(true)
    expect(desktop.replicas.get(session.id)!.batches).toBeGreaterThan(1)
    // Referencing code into sessionB must never auto-send or enqueue a turn.
    expect(desktop.entries(sessionB.id).some(e => e.kind === 'turn_end')).toBe(false)
  }
  finally {
    app.kill()
    server.close()
    await remote.stop('remote_off')
    await agent.stop()
  }
})
