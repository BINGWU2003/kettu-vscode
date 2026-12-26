import type { EndpointProbe } from '../src/diagnostics'
import { afterEach, expect, it, vi } from 'vitest'
import { createRecovery } from '../src/connection'

afterEach(() => {
  vi.useRealTimers()
})

function offline() {
  return {
    channel: 'old',
    disposed: false,
    endpoint: { kind: 'desktop_missing', port: 0 } as EndpointProbe,
    link: null as { state: 'connected' | 'reconnecting' } | null,
    composerState: { hasDraft: false, viewKind: 'other' },
    render: vi.fn(async () => {}),
  }
}

it('shares one check and reloads only disconnected views when a new port is available', async () => {
  vi.useFakeTimers()
  const a = offline()
  const b = offline()
  const probe = vi.fn(async (): Promise<EndpointProbe> => ({ kind: 'auto', port: 9000 }))
  const recovery = createRecovery(new Set([a, b]), probe)
  recovery.update()
  recovery.update()
  await vi.advanceTimersByTimeAsync(6000)
  expect(probe).toHaveBeenCalledOnce()
  expect(a.render).toHaveBeenCalledOnce()
  expect(b.render).toHaveBeenCalledOnce()
  a.link = { state: 'connected' }
  b.disposed = true
  recovery.update()
  expect(vi.getTimerCount()).toBe(0)
  recovery.dispose()
})

it('does not interrupt a live session, an unsent draft, a manual endpoint or a same-port retry', async () => {
  vi.useFakeTimers()
  const a = offline()
  a.endpoint = { kind: 'auto', port: 9000 }
  a.link = { state: 'reconnecting' }
  const b = offline()
  b.endpoint = { kind: 'manual', port: 1234 }
  const c = offline()
  c.composerState.hasDraft = true
  const d = offline()
  d.link = { state: 'connected' }
  const recovery = createRecovery(new Set([a, b, c, d]), async () => ({ kind: 'auto', port: 9000 }))
  recovery.update()
  await vi.advanceTimersByTimeAsync(12000)
  for (const view of [a, b, c, d]) expect(view.render).not.toHaveBeenCalled()
  recovery.dispose()
  expect(vi.getTimerCount()).toBe(0)
})

it('ignores a new port if the channel has already been replaced during discovery', async () => {
  vi.useFakeTimers()
  const view = offline()
  let complete!: (endpoint: EndpointProbe) => void
  const recovery = createRecovery(new Set([view]), () => new Promise((resolve) => {
    complete = resolve
  }))
  recovery.update()
  await vi.advanceTimersByTimeAsync(6000)
  view.channel = 'new'
  complete({ kind: 'auto', port: 9001 })
  await vi.advanceTimersByTimeAsync(0)
  expect(view.render).not.toHaveBeenCalled()
  recovery.dispose()
})
