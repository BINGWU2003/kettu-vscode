import { Buffer } from 'node:buffer'
import { expect, it } from 'vitest'
import { createPairings, pairingKey } from '../src/pairing'

const host = { hostKey: Buffer.alloc(32, 2).toString('base64'), name: 'Kettu', deviceName: 'VS Code' }

function sameKey(a: ArrayBuffer, b: ArrayBuffer) {
  return Buffer.from(a).equals(Buffer.from(b))
}

function setup() {
  const values = new Map<string, string>()
  const secrets = {
    get: async (key: string) => values.get(key),
    store: async (key: string, value: string) => {
      values.set(key, value)
    },
    delete: async (key: string) => {
      values.delete(key)
    },
  }
  return { values, secrets, ...createPairings(secrets) }
}

it('notifies the waiting view after approval and restores the device in a new extension host', async () => {
  const { values, secrets, session } = setup()
  const sidebar = session(4077)
  const editor = session(4077)
  const before = await sidebar.load()
  expect((await editor.load()).host).toBeNull()
  expect(values.size).toBe(0)
  await sidebar.save(host)
  expect(await sidebar.changed(pairingKey(4077))).toBe(false)
  expect(await editor.changed(pairingKey(4077))).toBe(true)
  const shared = await editor.load()
  expect(shared.host).toEqual(host)
  expect(sameKey(shared.key, before.key)).toBe(true)
  await editor.save({ ...host, name: 'Renamed' })
  expect(await sidebar.changed(pairingKey(4077))).toBe(false)
  const restored = await createPairings(secrets).session(4077).load()
  expect(sameKey(restored.key, before.key)).toBe(true)
  expect(restored.host?.name).toBe('Renamed')
  expect((await session(4078).load()).host).toBeNull()
  expect(await sidebar.changed(pairingKey(4078))).toBe(false)
})

it('ignores duplicate removals and rejects stale writes after a new pairing', async () => {
  const { session, forget, values } = setup()
  const first = session(4077)
  const stale = session(4077)
  const original = await first.load()
  await first.save(host)
  await stale.load()
  await forget(4077)
  await stale.save(null)
  expect(values.size).toBe(0)
  await expect(stale.save(host)).rejects.toThrow('changed')
  const replacement = session(4077)
  const next = await replacement.load()
  expect(sameKey(next.key, original.key)).toBe(false)
  await replacement.save(host)
  await expect(first.save(null)).rejects.toThrow('changed')
  expect(sameKey((await session(4077).load()).key, next.key)).toBe(true)
  await Promise.all([replacement.save(null), replacement.save(null)])
  expect(values.size).toBe(0)
})

it('accepts only the first simultaneous approval for the same endpoint', async () => {
  const { session } = setup()
  const left = session(4077)
  const right = session(4077)
  const [initial] = await Promise.all([left.load(), right.load()])
  const results = await Promise.allSettled([left.save(host), right.save(host)])
  expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected'])
  expect(sameKey((await session(4077).load()).key, initial.key)).toBe(true)
})
