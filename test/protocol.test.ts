import { expect, it, vi } from 'vitest'
import { parseHostMessage, parseViewMessage } from '../shared/protocol'
import { createRpc } from '../shared/rpc'

it('validates the channel, discriminant and nested data before dispatch', () => {
  const file = { channel: 'a', type: 'host.openFile', request: '1', payload: { projectPath: '/app', path: 'main.ts', line: 1 } }
  expect(parseViewMessage(file, 'a')).toMatchObject({ type: file.type, payload: file.payload })
  expect(parseViewMessage(file, 'b')).toBeNull()
  expect(parseViewMessage({ ...file, payload: { ...file.payload, line: -1 } }, 'a')).toBeNull()
  expect(parseViewMessage({ ...file, request: 123 }, 'a')).toBeNull()
  expect(parseViewMessage({ channel: 'a', type: 'view.state', state: { ready: 'yes' } }, 'a')).toBeNull()
  expect(parseHostMessage(file, 'a')).toBeNull()
  expect(parseHostMessage({ channel: 'a', type: 'workspace.action', request: '1', payload: { kind: 'addProject' } }, 'a')).toBeNull()
})

it('accepts only a matching reply on the current channel and ignores late replies', async () => {
  const send = vi.fn((_data: unknown) => true)
  const rpc = createRpc('a', send)
  const result = rpc.request('host.openFile', { path: 'test.ts', projectPath: '/app', line: null })
  const reply = { ...send.mock.calls[0]![0] as object, type: 'host.openFile.reply', result: { handled: true } }
  expect(rpc.receive({ ...reply, channel: 'b' })).toBe(false)
  expect(rpc.receive({ ...reply, type: 'host.openDiff.reply' })).toBe(false)
  expect(rpc.receive(reply)).toBe(true)
  await expect(result).resolves.toEqual({ handled: true })
  expect(rpc.receive(reply)).toBe(false)
})

it('clears pending requests on timeout, send failure, invalid replies and disposal', async () => {
  vi.useFakeTimers()
  try {
    const send = vi.fn((_data: unknown) => true)
    const rpc = createRpc('a', send, 50)
    const timedOut = expect(rpc.request('device.load', null)).rejects.toThrow(/Timed out/)
    await vi.advanceTimersByTimeAsync(50)
    await timedOut
    send.mockReturnValueOnce(false)
    await expect(rpc.request('device.load', null)).rejects.toThrow(/available/)
    send.mockImplementationOnce(() => {
      throw new Error('closed')
    })
    await expect(rpc.request('device.load', null)).rejects.toThrow('closed')
    const invalid = rpc.request('device.load', null)
    rpc.receive({ ...send.mock.calls.at(-1)![0] as object, type: 'device.load.reply', result: { key: 1 } })
    await expect(invalid).rejects.toThrow(/Invalid reply/)
    const first = rpc.request('device.load', null)
    const second = rpc.request('workspace.action', { kind: 'requestSnapshot' })
    rpc.dispose('View reloaded')
    await expect(first).rejects.toThrow(/reloaded/)
    await expect(second).rejects.toThrow(/reloaded/)
    await expect(rpc.request('device.load', null)).rejects.toThrow(/disposed/)
    expect(vi.getTimerCount()).toBe(0)
  }
  finally {
    vi.useRealTimers()
  }
})

it('does not forward an asynchronous response to a replacement page', async () => {
  const send = vi.fn()
  const rpc = createRpc('a', send)
  const sent = rpc.respond({ type: 'device.save', request: '1', payload: null }, async () => null)
  rpc.dispose()
  await sent
  expect(send).not.toHaveBeenCalled()
})

it('rejects a malformed worktree instead of passing it to workspace matching', () => {
  const snapshot = {
    currentProjectPath: null,
    currentSessionId: null,
    viewKind: 'launch',
    hasDraft: false,
    manualNavigation: false,
    projects: [],
    sessions: [{ id: 'one', projectPath: '/app', worktree: { path: '/wt', repositories: [null] } }],
  }
  expect(parseViewMessage({ channel: 'a', type: 'workspace.snapshot', snapshot }, 'a')).toBeNull()
})
