import type { ExtensionContext, Webview, WebviewPanel, WebviewView } from 'vscode'
import type { FileOpenMode, HostEvent, LinkStatePayload, WebviewComposerState } from '../shared/protocol'
import type { Rpc } from '../shared/rpc'
import type { EndpointProbe } from './diagnostics'
import type { Messages } from './i18n'
import type { createPairings } from './pairing'
import type { ViewHandlers } from './router'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Uri, window } from 'vscode'
import { createRpc } from '../shared/rpc'
import { routeMessage } from './router'
import { configuredFileOpenMode } from './settings'
import { createTransportBridge } from './transport'

async function page(view: Webview, root: Uri, channel: string, port: number, fileOpenMode: FileOpenMode) {
  const html = await readFile(join(root.fsPath, 'index.html'), 'utf8')
  const policy = [
    'default-src \'none\'',
    `script-src ${view.cspSource}`,
    `style-src ${view.cspSource} 'unsafe-inline'`,
    `font-src ${view.cspSource} data:`,
    `img-src ${view.cspSource} data: blob:`,
    `media-src ${view.cspSource} blob:`,
    `connect-src ${view.cspSource} blob:`,
    `worker-src ${view.cspSource} blob:`,
    'base-uri \'none\'',
    'form-action \'none\'',
  ].join('; ')
  return html
    .replace('<html ', `<html data-channel="${channel}" data-port="${port}" data-file-open-mode="${fileOpenMode}" `)
    .replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${policy}">`)
    .replace(/<link rel="(?:manifest|icon|apple-touch-icon)"[^>]*>/g, '')
    .replace(/(src|href)="\.\/(.*?)"/g, (_, attr, file) =>
      `${attr}="${view.asWebviewUri(Uri.joinPath(root, file))}"`)
}

export function isWebviewPanel(owner: WebviewView | WebviewPanel): owner is WebviewPanel {
  return 'reveal' in owner
}

export interface ManagedView {
  kind: 'sidebar' | 'editor'
  owner: WebviewView | WebviewPanel
  channel: string
  lastActiveAt: number
  disposed: boolean
  endpoint: EndpointProbe | null
  composerState: WebviewComposerState
  link: LinkStatePayload | null
  socketError: string | null
  hasEverConnected: boolean
  credentialsFailed: boolean
  workspaceReady: boolean
  workspaceMatchedForChannel: boolean
  render: () => Promise<void>
  rpc: Rpc
  post: (message: HostEvent) => PromiseLike<boolean>
}

const DEFAULT_COMPOSER_STATE: WebviewComposerState = {
  ready: false,
  focused: false,
  sessionId: null,
  projectPath: null,
  hasDraft: false,
  manualNavigation: false,
  viewKind: 'other',
}

export function createViewMount(
  context: ExtensionContext,
  t: Messages,
  pairings: ReturnType<typeof createPairings>,
  probeEndpoint: () => Promise<EndpointProbe>,
  views: Set<ManagedView>,
  handlers: ViewHandlers,
) {
  const root = Uri.joinPath(context.extensionUri, 'dist', 'web')
  return function mount(owner: WebviewView | WebviewPanel, kind: ManagedView['kind']) {
    const view = owner.webview
    view.options = { enableScripts: true, localResourceRoots: [root] }
    let bridge: ReturnType<typeof createTransportBridge> | undefined
    let device: ReturnType<typeof pairings.session> | undefined
    const channel = randomUUID()
    const send = (data: unknown) => view.postMessage(data)
    const managed: ManagedView = {
      kind,
      owner,
      channel,
      lastActiveAt: 0,
      disposed: false,
      endpoint: null,
      composerState: { ...DEFAULT_COMPOSER_STATE },
      link: null,
      socketError: null,
      hasEverConnected: false,
      credentialsFailed: false,
      workspaceReady: false,
      workspaceMatchedForChannel: false,
      rpc: createRpc(channel, send),
      post: msg => view.postMessage({ channel: managed.channel, ...msg }),
      async render() {
        if (managed.disposed)
          return
        managed.rpc.dispose('View reloaded')
        managed.channel = randomUUID()
        managed.rpc = createRpc(managed.channel, send)
        bridge?.dispose()
        bridge = undefined
        device = undefined
        managed.composerState = { ...DEFAULT_COMPOSER_STATE }
        managed.endpoint = null
        managed.link = null
        managed.socketError = null
        managed.hasEverConnected = false
        managed.credentialsFailed = false
        managed.workspaceReady = false
        managed.workspaceMatchedForChannel = false
        handlers.changed()
        handlers.updateStatus()
        await loadPage(managed.channel)
      },
    }

    async function loadPage(token: string) {
      try {
        const endpoint = await probeEndpoint()
        const html = await page(view, root, token, endpoint.port, configuredFileOpenMode())
        if (token !== managed.channel || managed.disposed)
          return
        managed.endpoint = endpoint
        bridge = createTransportBridge(
          token,
          endpoint.port,
          send,
          (code) => {
            if (token !== managed.channel || managed.disposed)
              return
            managed.socketError = code
            handlers.updateStatus()
          },
        )
        device = pairings.session(endpoint.port)
        view.html = html
        handlers.updateStatus()
        handlers.changed()
      }
      catch (error) {
        if (token === managed.channel)
          void window.showErrorMessage(t.webLoadFailed(error))
      }
    }

    const changed = context.secrets.onDidChange(async ({ key }) => {
      const current = device
      if (current) {
        const refresh = await current.changed(key).catch(() => true)
        if (refresh && current === device)
          void managed.render()
      }
    })

    const visibilitySub = isWebviewPanel(owner)
      ? owner.onDidChangeViewState(({ webviewPanel }) => {
          if (webviewPanel.active)
            handlers.touch(managed)
          else
            handlers.changed()
        })
      : owner.onDidChangeVisibility(() => {
          if (owner.visible)
            handlers.touch(managed)
          else
            handlers.changed()
        })

    const listener = view.onDidReceiveMessage((data) => {
      if (!device || managed.disposed || data?.channel !== managed.channel)
        return
      if (Number.isSafeInteger(data.id) && data.id > 0) {
        bridge?.receive(data)
        return
      }
      void routeMessage(managed, data, device, handlers).catch((error) => {
        if (!managed.disposed && managed.channel === data.channel && !managed.credentialsFailed)
          void window.showErrorMessage(t.webLoadFailed(error))
      })
    })

    owner.onDidDispose(() => {
      managed.disposed = true
      managed.channel = ''
      managed.rpc.dispose()
      views.delete(managed)
      handlers.changed()
      visibilitySub.dispose()
      changed.dispose()
      listener.dispose()
      bridge?.dispose()
      handlers.updateStatus()
    })

    views.add(managed)
    handlers.touch(managed)
    void loadPage(channel)
  }
}
