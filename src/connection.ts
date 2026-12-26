import type { EndpointProbe } from './diagnostics'
import { inspectLocalEndpoint } from './diagnostics'

// Both views may reload together. Share only the in-flight read, never a stale port.
export function createEndpointProbe(configuredPort: () => number) {
  let pending: { port: number, result: Promise<EndpointProbe> } | undefined
  return () => {
    const port = configuredPort()
    if (pending?.port === port)
      return pending.result
    const result = inspectLocalEndpoint(port).finally(() => {
      if (pending?.result === result)
        pending = undefined
    })
    pending = { port, result }
    return result
  }
}

interface Recoverable {
  channel: string
  disposed: boolean
  endpoint: EndpointProbe | null
  link: { state: string } | null
  composerState: { hasDraft: boolean, viewKind: string }
  credentialsFailed?: boolean
  render: () => Promise<void>
}

function needsDiscovery(view: Recoverable) {
  return !view.disposed && view.endpoint && view.endpoint.kind !== 'manual'
    && !view.credentialsFailed && !view.composerState.hasDraft && view.composerState.viewKind !== 'locked'
    && view.link?.state !== 'connected' && view.link?.state !== 'stopped'
}

// HostLink retries the same address itself. A new page is needed only to switch ports.
export function createRecovery(views: ReadonlySet<Recoverable>, probe: () => Promise<EndpointProbe>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let closed = false
  let running = false

  async function check() {
    timer = undefined
    running = true
    const waiting = [...views].filter(needsDiscovery).map(view => ({ view, channel: view.channel }))
    try {
      if (!waiting.length)
        return
      const next = await probe()
      if (!next.port || next.kind !== 'auto')
        return
      await Promise.all(waiting.map(async ({ view, channel }) => {
        if (!closed && views.has(view) && channel === view.channel && needsDiscovery(view) && next.port !== view.endpoint?.port)
          await view.render()
      }))
    }
    finally {
      running = false
      update()
    }
  }

  function update() {
    if (closed || running)
      return
    if (![...views].some(needsDiscovery)) {
      clearTimeout(timer)
      timer = undefined
    }
    else {
      timer ??= setTimeout(check, 6000)
    }
  }
  return {
    update,
    dispose() {
      closed = true
      clearTimeout(timer)
    },
  }
}
