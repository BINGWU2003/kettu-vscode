import { Buffer } from 'node:buffer'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { expect, it, vi } from 'vitest'
import { createTransportBridge } from '../src/transport'

it('only forwards encrypted frames for the active view, preserving boundaries and ordering', async () => {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as { port: number }
  const messages: any[] = []
  const bridge = createTransportBridge('view', port, async (msg) => {
    messages.push(msg)
    return true
  })
  const send = (type: string, data?: ArrayBuffer) => bridge.receive({ type, id: 1, channel: 'view', data })
  try {
    const connected = once(server, 'connection')
    bridge.receive({ channel: 'other', type: 'connect', id: 1 })
    send('connect')
    const [peer] = await connected
    await vi.waitFor(() => expect(messages[0]?.type).toBe('connected'))
    const packet = once(peer, 'data')
    send('send', Uint8Array.of(1, 2, 3).buffer)
    expect([...((await packet)[0])]).toEqual([0, 3, 1, 2, 3])
    await vi.waitFor(() => expect(messages[1]).toMatchObject({ type: 'ack', bytes: 3 }))
    send('pause')
    peer.write(Buffer.from([0, 2, 5]))
    peer.write(Buffer.from([6, 0, 1, 7]))
    send('resume')
    await vi.waitFor(() => expect(messages).toHaveLength(4))
    expect(messages.slice(2).map(m => [...new Uint8Array(m.data)])).toEqual([[5, 6], [7]])
    send('send', new ArrayBuffer(65536))
    await vi.waitFor(() => expect(messages.at(-1).type).toBe('closed'))
    expect(messages.filter(m => m.type === 'connected')).toHaveLength(1)
  }
  finally {
    bridge.dispose()
    server.close()
  }
})

it('rejects dial attempts when the desktop has no configured direct port', () => {
  const post = vi.fn(async (_message: unknown) => true)
  const bridge = createTransportBridge('a', 0, post)
  bridge.receive({ type: 'connect', channel: 'b', id: 1 })
  expect(post).not.toHaveBeenCalled()
  bridge.receive({ type: 'connect', channel: 'a', id: 1 })
  expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: 'closed', id: 1 }))
})
