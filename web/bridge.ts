import type { Transport } from '../upstream/kettu/src/shared/remote/transport'
import { importKeyPair } from '../upstream/kettu/src/shared/remote/noise'

declare function acquireVsCodeApi(): { postMessage: (message: unknown) => void }
const vscode = acquireVsCodeApi()
const channel = document.documentElement.dataset.channel!
export const localAddress = { host: '127.0.0.1', port: Number(document.documentElement.dataset.port) }

function post(id: number, type: string, data?: ArrayBuffer) {
  vscode.postMessage({ channel, id, type, data })
}

export function reloadView() {
  post(0, 'reload')
}

export function resetDevice() {
  post(0, 'device.reset')
}

interface Host {
  hostKey: Uint8Array
  name: string
  deviceName: string
}

interface SavedIdentity {
  key: ArrayBuffer
  host: (Omit<Host, 'hostKey'> & { hostKey: string }) | null
}

function deviceRequest<T>(type: string, host?: unknown): Promise<T> {
  const request = crypto.randomUUID()
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      window.removeEventListener('message', receive)
      reject(new Error('Kettu device storage timed out'))
    }, 30000)
    function receive({ data }: MessageEvent) {
      if (data?.channel !== channel || data.type !== 'device.reply' || data.request !== request)
        return
      clearTimeout(timeout)
      window.removeEventListener('message', receive)
      if (data.failed)
        reject(new Error('Kettu device storage unavailable'))
      else
        resolve(data.result)
    }
    window.addEventListener('message', receive)
    vscode.postMessage({ channel, type, request, host })
  })
}

// Called by Kettu only after the Web lock has been unlocked. Import the device
// identity as a non-exportable key and keep it out of HTML and browser storage.
export async function loadDevice() {
  const { key, host } = await deviceRequest<SavedIdentity>('device.load')
  const bytes = new Uint8Array(key)
  try {
    return {
      key: await importKeyPair(bytes),
      host: host && { ...host, hostKey: Uint8Array.from(atob(host.hostKey), c => c.charCodeAt(0)) },
    }
  }
  finally {
    bytes.fill(0)
  }
}

export function saveDevice({ host }: { host: Host | null }) {
  return deviceRequest<void>('device.save', host && { ...host, hostKey: btoa(String.fromCharCode(...host.hostKey)) })
}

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
