import type { Transport } from '../upstream/kettu/src/shared/remote/transport'
import { channel, post } from './channel'

export const localAddress = { host: '127.0.0.1', port: Number(document.documentElement.dataset.port) }

let nextId = 0
export function dialVSCode(signal?: AbortSignal) {
  return () => new Promise<Transport>((resolve, reject) => {
    if (signal?.aborted)
      return reject(signal.reason)
    const id = ++nextId
    let closed = false
    let paused = false
    let pending = 0
    let listener: ((message: Uint8Array) => void) | undefined
    const queue: Uint8Array[] = []
    const drains = new Set<() => void>()
    const closers = new Set<() => void>()

    function flush() {
      while (queue.length) {
        if (!listener || paused || closed)
          return
        listener(queue.shift()!)
      }
    }
    function ack(bytes: number) {
      pending -= bytes
      if (pending === 0) {
        for (const done of drains) done()
        drains.clear()
      }
    }
    function close() {
      if (closed)
        return
      closed = true
      window.removeEventListener('message', receive)
      signal?.removeEventListener('abort', close)
      post(id, 'close')
      reject(signal?.reason ?? new Error('Kettu direct connection unavailable'))
      queue.length = 0
      ack(pending)
      for (const notify of closers) notify()
      closers.clear()
    }

    const transport: Transport = {
      send(message) {
        if (closed)
          return
        pending += message.byteLength
        post(id, 'send', new Uint8Array(message).buffer)
      },
      onMessage(next) {
        listener = next
        flush()
      },
      onClose(next) {
        if (closed)
          queueMicrotask(next)
        else closers.add(next)
      },
      close,
      buffered: () => pending,
      drained: () => pending ? new Promise<void>(done => drains.add(done)) : Promise.resolve(),
      pause() {
        paused = true
        post(id, 'pause')
      },
      resume() {
        paused = false
        post(id, 'resume')
        flush()
      },
    }

    function receive({ data }: MessageEvent) {
      if (data?.channel !== channel || data.id !== id)
        return
      switch (data.type) {
        case 'connected':
          resolve(transport)
          break
        case 'closed':
          close()
          break
        case 'ack':
          ack(data.bytes)
          break
        case 'message':
          queue.push(new Uint8Array(data.data))
          flush()
      }
    }
    window.addEventListener('message', receive)
    signal?.addEventListener('abort', close, { once: true })
    post(id, 'connect')
  })
}
