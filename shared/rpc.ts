import type { Method, Params, Result, RpcRequest } from './protocol'
import { safeParse } from 'valibot'
import { onChannel, replies } from './protocol'

type Send = (message: unknown) => void | boolean | PromiseLike<boolean>

interface Pending {
  type: string
  finish: (message: Record<string, unknown>) => void
  fail: (error: unknown) => void
}

// Each client belongs to one page generation. Never reuse it after reload.
export function createRpc(channel: string, send: Send, defaultTimeout = 15000) {
  const pending = new Map<string, Pending>()
  let closed = false

  function request<K extends Method>(type: K, payload: Params<K>, timeout = defaultTimeout): Promise<Result<K>> {
    if (closed)
      return Promise.reject(new Error('View disposed'))
    const id = crypto.randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => fail(new Error(`Timed out waiting for ${type}`)), timeout)
      function clear() {
        clearTimeout(timer)
        pending.delete(id)
      }
      function fail(error: unknown) {
        clear()
        reject(error)
      }
      pending.set(id, {
        type: `${type}.reply`,
        fail,
        finish(message) {
          clear()
          if (message.failed === true)
            return reject(new Error(`Request failed: ${type}`))
          const parsed = safeParse(replies[type], message.result)
          if (!parsed.success)
            return reject(new Error(`Invalid reply: ${type}`))
          resolve(parsed.output)
        },
      })
      try {
        void Promise.resolve(send({ channel, type, request: id, payload })).then((ok) => {
          if (ok === false)
            fail(new Error('Webview is no longer available'))
        }, fail)
      }
      catch (error) {
        fail(error)
      }
    })
  }

  function receive(data: unknown) {
    if (!onChannel(data, channel) || typeof data.request !== 'string')
      return false
    const entry = pending.get(data.request)
    if (!entry || data.type !== entry.type)
      return false
    entry.finish(data)
    return true
  }

  async function respond<R extends RpcRequest>(message: R, handle: () => Promise<Result<R['type']>>) {
    if (closed)
      return
    const header = { channel, type: `${message.type}.reply`, request: message.request }
    let response
    try {
      response = { ...header, result: await handle() }
    }
    catch {
      response = { ...header, failed: true }
    }
    if (!closed)
      await send(response)
  }

  function dispose(reason = 'View disposed') {
    closed = true
    for (const entry of pending.values())
      entry.fail(new Error(reason))
  }
  return { request, receive, respond, dispose }
}

export type Rpc = ReturnType<typeof createRpc>
