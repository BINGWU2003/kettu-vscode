import type { SecretStorage } from 'vscode'
import { Buffer } from 'node:buffer'
import { randomBytes, randomUUID } from 'node:crypto'

interface Host {
  hostKey: string
  name: string
  deviceName: string
}

interface RecordEntry {
  id: string
  key: string
  host: Host
}

function validHost(host: any): host is Host {
  return typeof host?.name === 'string' && typeof host.deviceName === 'string'
    && typeof host.hostKey === 'string' && Buffer.from(host.hostKey, 'base64').length === 32
}

export function pairingKey(port: number) {
  return `kettu.device.v1.127.0.0.1:${port}`
}

// Serialize changes from both views. Never let a late "remember" or "removed"
// from a previous device overwrite a newer pairing on the same endpoint.
export function createPairings(secrets: Pick<SecretStorage, 'get' | 'store' | 'delete'>) {
  let tail = Promise.resolve()
  function enqueue<T>(operation: () => Promise<T>) {
    const result = tail.then(operation)
    tail = result.then(() => {}, () => {})
    return result
  }
  async function read(key: string): Promise<RecordEntry | null> {
    const raw = await secrets.get(key)
    if (!raw)
      return null
    const value = JSON.parse(raw)
    if (typeof value?.id !== 'string' || !validHost(value.host)
      || typeof value.key !== 'string' || Buffer.from(value.key, 'base64').length !== 32) {
      throw new Error('Invalid Kettu device record')
    }
    return value
  }

  function session(port: number) {
    const key = pairingKey(port)
    let revision: string | null | undefined
    let candidate: string | undefined
    return {
      reset: () => enqueue(async () => secrets.delete(key)),
      load: () => enqueue(async () => {
        const record = await read(key)
        revision = record?.id ?? null
        // A cancelled or rejected attempt never becomes a saved device.
        candidate = record ? undefined : randomBytes(32).toString('base64')
        const bytes = Buffer.from(record?.key ?? candidate!, 'base64')
        return { key: new Uint8Array(bytes).buffer, host: record?.host ?? null }
      }),
      save: (host: unknown) => enqueue(async () => {
        const record = await read(key)
        // Revocation can arrive on multiple connections at once.
        if (host === null && !record)
          return
        if (revision === undefined || (record?.id ?? null) !== revision)
          throw new Error('Kettu pairing changed')
        if (host === null) {
          await secrets.delete(key)
          revision = null
          candidate = undefined
          return
        }
        if (!port || !validHost(host) || (record && record.host.hostKey !== host.hostKey))
          throw new Error('Invalid Kettu host')
        const seed = record?.key ?? candidate
        if (!seed)
          throw new Error('Kettu pairing expired')
        const id = record?.id ?? randomUUID()
        const { hostKey, name, deviceName } = host
        await secrets.store(key, JSON.stringify({ id, key: seed, host: { hostKey, name, deviceName } }))
        revision = id
        candidate = undefined
      }),
      changed: (name: string) => enqueue(async () =>
        name === key && revision !== undefined && ((await read(key))?.id ?? null) !== revision),
    }
  }
  return {
    session,
    forget: (port: number) => enqueue(async () => secrets.delete(pairingKey(port))),
  }
}
