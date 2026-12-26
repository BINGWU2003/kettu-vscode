import type { Socket } from 'node:net'
import { connect } from 'node:net'
import { streamTransport } from '../upstream/kettu/src/remote-host/stream-transport'

type Post = (message: unknown) => PromiseLike<boolean>

export function createTransportBridge(
  channel: string,
  port: number,
  post: Post,
  onError?: (code: string) => void,
) {
  const connections = new Map<number, { socket: Socket, transport: ReturnType<typeof streamTransport> }>()
  const send = (id: number, type: string, data?: ArrayBuffer, bytes?: number) => {
    const socket = connections.get(id)?.socket
    void post({ channel, id, type, data, bytes }).then((ok) => {
      if (!ok)
        socket?.destroy()
    }, () => socket?.destroy())
  }
  function receive(message: any) {
    if (message?.channel !== channel || !Number.isSafeInteger(message.id) || message.id < 1)
      return
    const { id, type, data } = message
    const current = connections.get(id)
    if (type === 'connect') {
      if (current)
        return
      if (!port || connections.size >= 12) {
        send(id, 'closed')
        return
      }
      const socket = connect({ host: '127.0.0.1', port })
      const transport = streamTransport(socket)
      connections.set(id, { socket, transport })
      socket.setNoDelay()
      socket.setTimeout(8000, () => {
        onError?.('ETIMEDOUT')
        socket.destroy()
      })
      socket.on('error', (error: NodeJS.ErrnoException) => {
        if (error?.code)
          onError?.(error.code)
      })
      socket.once('connect', () => {
        socket.setTimeout(0)
        send(id, 'connected')
      })
      transport.onMessage(bytes => send(id, 'message', new Uint8Array(bytes).buffer))
      transport.onClose(() => {
        if (connections.delete(id))
          send(id, 'closed')
      })
      return
    }
    if (!current)
      return
    const { socket, transport } = current
    switch (type) {
      case 'send':
        if (!(data instanceof ArrayBuffer) || data.byteLength > 65535 || !data.byteLength) {
          socket.destroy()
          return
        }
        transport.send(new Uint8Array(data))
        void transport.drained().then(() => {
          if (connections.get(id) === current)
            send(id, 'ack', undefined, data.byteLength)
        })
        break
      case 'pause':
        transport.pause()
        break
      case 'resume':
        transport.resume()
        break
      case 'close':
        socket.destroy()
        break
    }
  }
  return {
    receive,
    dispose() {
      for (const { socket } of connections.values()) socket.destroy()
      connections.clear()
    },
  }
}
