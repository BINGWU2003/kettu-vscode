import { afterEach, expect, it, vi } from 'vitest'
import { createRpc } from '../shared/rpc'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('resumes each Webview sender at its own buffer threshold and releases waiters on close', async () => {
  const page = new EventTarget()
  const postMessage = vi.fn()
  vi.stubGlobal('window', page)
  vi.stubGlobal('document', { documentElement: { dataset: { channel: 'test', port: '4321' } } })
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage }))
  const { dialVSCode } = await import('../web/transport')
  const connection = dialVSCode()()
  const { channel, id } = postMessage.mock.calls[0][0]
  const receive = (type: string, bytes?: number) => page.dispatchEvent(new MessageEvent('message', {
    data: { channel, id, type, bytes },
  }))
  receive('connected')
  const transport = await connection
  transport.send(new Uint8Array(3))
  transport.send(new Uint8Array(2))
  const ready: string[] = []
  void transport.drained(5).then(() => ready.push('immediate'))
  void transport.drained(2).then(() => ready.push('partial'))
  void transport.drained().then(() => ready.push('empty'))
  await Promise.resolve()
  expect(ready).toEqual(['immediate'])
  receive('ack', 3)
  await Promise.resolve()
  expect(ready).toEqual(['immediate', 'partial'])
  receive('ack', 2)
  await Promise.resolve()
  expect(ready).toEqual(['immediate', 'partial', 'empty'])
  transport.send(new Uint8Array(3))
  const pending = transport.drained(1)
  receive('closed')
  await expect(pending).resolves.toBeUndefined()
})

it('checks the actual draft again in the Webview before inserting a delayed host request', async () => {
  const page = new EventTarget()
  const host = createRpc('test', (data) => {
    page.dispatchEvent(new MessageEvent('message', { data }))
  })
  vi.stubGlobal('window', page)
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    documentElement: { dataset: { channel: 'test', port: '4321' } },
    hasFocus: () => true,
  }))
  vi.stubGlobal('acquireVsCodeApi', () => ({
    postMessage(data: unknown) {
      host.receive(data)
    },
  }))
  const { registerAppRuntime, registerComposer } = await import('../web/bridge')
  const active = { sessionId: 'new', projectPath: '/app' }
  let draft = 'keep '
  registerAppRuntime({
    emitAppEvent(event) { draft += event.text },
    hostRequest: vi.fn(),
    getViewState: () => ({ ...active, viewKind: 'session' }),
    getProjects: () => ({ loaded: true, projects: [] }),
    getSessions: () => ({ loaded: true, sessions: [] }),
    subscribe: () => () => {},
    openSession: vi.fn(),
    openNewSession: vi.fn(),
    addProject: vi.fn(),
  })
  const unregister = registerComposer({
    ...active,
    draft: 'new',
    disabled: false,
    isFocused: () => true,
    isMounted: () => true,
    getText: () => draft,
  })
  const reply = await host.request('composer.insert', { ...active, sessionId: 'old', text: 'stale' })
  expect(reply).toEqual({ ok: false, reason: 'target_changed' })
  expect(draft).toBe('keep ')
  await expect(host.request('composer.insert', { ...active, text: 'code' })).resolves.toEqual({ ok: true })
  expect(draft).toBe('keep code')
  unregister()
  await expect(host.request('composer.insert', { ...active, text: 'late' })).resolves.toEqual({ ok: false, reason: 'composer_not_ready' })
  page.dispatchEvent(new Event('pagehide'))
  host.dispose()
})
