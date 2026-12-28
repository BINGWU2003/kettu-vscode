import type { WorkspaceSnapshot } from '../shared/protocol'
import type { createEditor } from './editor'
import type { createPairings } from './pairing'
import type { ManagedView } from './view'
import { env, Uri } from 'vscode'
import { parseViewMessage } from '../shared/protocol'

export interface ViewHandlers {
  editor: ReturnType<typeof createEditor>
  touch: (view: ManagedView) => void
  changed: () => void
  updateStatus: () => void
  resetStatus: () => void
  workspaceSnapshot: (view: ManagedView, snapshot: WorkspaceSnapshot) => Promise<void>
}

type Device = ReturnType<ReturnType<typeof createPairings>['session']>

export async function routeMessage(view: ManagedView, data: unknown, device: Device, handlers: ViewHandlers) {
  const { rpc } = view
  if (rpc.receive(data))
    return
  const message = parseViewMessage(data, view.channel)
  if (!message)
    return

  async function credentials<T>(operation: () => Promise<T>) {
    try {
      const result = await operation()
      if (view.rpc === rpc && !view.disposed && view.credentialsFailed) {
        view.credentialsFailed = false
        handlers.updateStatus()
      }
      return result
    }
    catch (error) {
      if (view.rpc === rpc && !view.disposed) {
        view.credentialsFailed = true
        handlers.updateStatus()
        handlers.changed()
      }
      throw error
    }
  }

  switch (message.type) {
    case 'device.load':
      return rpc.respond(message, () => credentials(device.load))
    case 'device.save':
      return rpc.respond(message, async () => {
        await credentials(() => device.save(message.payload))
        return null
      })
    case 'device.reset':
      await credentials(device.reset)
      if (view.rpc === rpc && !view.disposed)
        await view.render()
      return
    case 'reload':
      handlers.resetStatus()
      return view.render()
    case 'view.activity':
      handlers.touch(view)
      return
    case 'view.state':
      view.composerState = message.state
      if (message.state.focused)
        handlers.touch(view)
      else
        handlers.changed()
      return
    case 'link.state':
      view.link = message.payload
      if (message.payload.state === 'connected') {
        view.hasEverConnected = true
        view.socketError = null
      }
      handlers.updateStatus()
      handlers.changed()
      return
    case 'workspace.snapshot':
      view.workspaceReady = true
      handlers.changed()
      return handlers.workspaceSnapshot(view, message.snapshot)
    case 'host.openExternal':
      return rpc.respond(message, async () => {
        // Never let a Webview invoke arbitrary application URI handlers.
        const url = new URL(message.payload.url)
        if (url.protocol !== 'https:' && url.protocol !== 'http:')
          return false
        return env.openExternal(Uri.parse(url.href, true))
      })
    case 'host.openFile':
      return rpc.respond(message, async () => ({ handled: await handlers.editor.handleOpenFile(message.payload) }))
    case 'host.openDiff':
      return rpc.respond(message, async () => ({ handled: await handlers.editor.handleOpenDiff(message.payload) }))
    case 'host.revealFolder':
      return rpc.respond(message, async () => ({ handled: await handlers.editor.handleRevealFolder(message.payload) }))
  }
}
