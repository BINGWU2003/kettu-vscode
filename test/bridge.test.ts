import { afterEach, expect, it, vi } from 'vitest'
import { createRpc } from '../shared/rpc'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('stops HTTP links after Kettu and sends only unhandled anchors to its link planner', async () => {
  const page = new EventTarget()
  const doc = Object.assign(new EventTarget(), { documentElement: { dataset: { channel: 'test' } } })
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', page)
  vi.stubGlobal('HTMLAnchorElement', URL)
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: vi.fn() }))
  const { installWebLinks } = await import('../web/links')
  const plan = vi.fn()
  installWebLinks(plan)
  function click(url: string, button = 0, handled = false) {
    const event = new Event(button ? 'auxclick' : 'click', { cancelable: true })
    Object.assign(event, { button, composedPath: () => [{}, new URL(url)] })
    const stop = vi.spyOn(event, 'stopPropagation')
    if (handled)
      event.preventDefault()
    doc.dispatchEvent(event)
    return { stopped: stop.mock.calls.length, prevented: event.defaultPrevented }
  }
  const url = 'https://example.org/docs'
  expect(click(url, 0, true)).toEqual({ stopped: 1, prevented: true })
  for (const other of ['file:///a', 'kettu://session/1', 'mailto:a@example.org'])
    expect(click(other)).toEqual({ stopped: 0, prevented: false })
  expect(click(url, 2)).toEqual({ stopped: 0, prevented: false })
  expect(plan).not.toHaveBeenCalled()
  expect(click(url)).toEqual({ stopped: 1, prevented: true })
  expect(click('http://localhost:5173/', 1)).toEqual({ stopped: 1, prevented: true })
  expect(plan.mock.calls).toEqual([[url], ['http://localhost:5173/']])
})

it('defers the handoff until after confirmation and never retries a failed or stale external open', async () => {
  vi.useFakeTimers()
  const page = new EventTarget()
  const postMessage = vi.fn()
  vi.stubGlobal('window', page)
  vi.stubGlobal('document', { documentElement: { dataset: { channel: 'test' } } })
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage }))
  const { openExternal } = await import('../web/links')
  const { rpc } = await import('../web/channel')
  const url = 'https://example.org/'
  const first = openExternal(url)
  expect(postMessage).not.toHaveBeenCalled()
  await Promise.resolve()
  const request = postMessage.mock.calls[0][0]
  expect(request).toMatchObject({ type: 'host.openExternal', payload: { url } })
  const reply = { ...request, type: 'host.openExternal.reply', result: true }
  expect(rpc.receive({ ...reply, channel: 'old' })).toBe(false)
  rpc.receive(reply)
  await expect(first).resolves.toBe(true)
  for (const result of [false, 'invalid']) {
    const pending = openExternal(url)
    await Promise.resolve()
    rpc.receive({ ...reply, request: postMessage.mock.calls.at(-1)![0].request, result })
    await expect(pending).resolves.toBe(false)
  }
  const timeout = openExternal(url)
  await vi.advanceTimersByTimeAsync(30001)
  await expect(timeout).resolves.toBe(false)
  const pending = openExternal(url)
  await Promise.resolve()
  page.dispatchEvent(new Event('pagehide'))
  await expect(pending).resolves.toBe(false)
  expect(postMessage).toHaveBeenCalledTimes(5)
  expect(vi.getTimerCount()).toBe(0)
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
