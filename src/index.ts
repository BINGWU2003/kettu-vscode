import type { ExtensionContext, Webview, WebviewPanel, WebviewView } from 'vscode'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { commands, Uri, ViewColumn, window, workspace } from 'vscode'
import { createPairings } from './pairing'
import { createTransportBridge } from './transport'

async function localPort() {
  const port = workspace.getConfiguration('kettu').get<number>('port', 0)
  if (port > 0 && port <= 65535 && Number.isInteger(port))
    return port
  const appData = process.platform === 'win32'
    ? process.env.APPDATA
    : process.platform === 'darwin'
      ? join(homedir(), 'Library', 'Application Support')
      : process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
  if (!appData)
    return 0
  try {
    const { remote } = JSON.parse(await readFile(join(appData, 'Kettu', 'settings.json'), 'utf8'))
    const direct = remote?.direct
    if (direct?.enabled && Number.isInteger(direct.port) && direct.port > 0 && direct.port <= 65535)
      return direct.port as number
  }
  catch { /* The app may not be installed yet. */ }
  return 0
}

async function page(view: Webview, root: Uri, channel: string, port: number) {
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
    .replace('<html ', `<html data-channel="${channel}" data-port="${port}" `)
    .replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${policy}">`)
    .replace(/<link rel="(?:manifest|icon|apple-touch-icon)"[^>]*>/g, '')
    .replace(/(src|href)="\.\/(.*?)"/g, (_, attr, file) =>
      `${attr}="${view.asWebviewUri(Uri.joinPath(root, file))}"`)
}

export function activate(context: ExtensionContext) {
  const root = Uri.joinPath(context.extensionUri, 'dist', 'web')
  let panel: WebviewPanel | undefined
  const views = new Set<() => void>()
  const pairings = createPairings(context.secrets)

  function mount(owner: WebviewView | WebviewPanel) {
    const view = owner.webview
    view.options = { enableScripts: true, localResourceRoots: [root] }
    let bridge: ReturnType<typeof createTransportBridge> | undefined
    let device: ReturnType<typeof pairings.session> | undefined
    let channel = ''
    async function render() {
      const token = channel = randomUUID()
      bridge?.dispose()
      bridge = undefined
      device = undefined
      try {
        const port = await localPort()
        const html = await page(view, root, token, port)
        if (token !== channel)
          return
        if (!port)
          void window.showWarningMessage('未找到 Kettu 直连端口。请开启桌面端直连，或设置 kettu.port 后重新连接。')
        bridge = createTransportBridge(token, port, data => view.postMessage(data))
        device = pairings.session(port)
        view.html = html
      }
      catch (error) {
        if (token === channel)
          void window.showErrorMessage(`Kettu Web 加载失败：${error}`)
      }
    }
    const changed = context.secrets.onDidChange(async ({ key }) => {
      const current = device
      if (current) {
        const refresh = await current.changed(key).catch(() => true)
        if (refresh && current === device)
          void render()
      }
    })
    const listener = view.onDidReceiveMessage(async (message) => {
      if (!channel || message?.channel !== channel)
        return
      if (message.type === 'device.load' || message.type === 'device.save') {
        const token = channel
        const current = device
        if (!current)
          return
        const reply = { channel, type: 'device.reply', request: message.request }
        try {
          const result = message.type === 'device.load' ? await current.load() : await current.save(message.host)
          if (channel === token)
            await view.postMessage({ ...reply, result })
        }
        catch {
          if (channel === token) {
            void window.showErrorMessage('无法读写 Kettu 配对信息。请检查 VS Code 的凭据存储，或运行 Kettu: Forget Pairing 后重新配对。')
            await view.postMessage({ ...reply, failed: true })
          }
        }
        return
      }
      if (message.type === 'device.reset') {
        const current = device
        await current?.reset()
        if (current === device)
          void render()
        return
      }
      if (message.type === 'reload')
        void render()
      else bridge?.receive(message)
    })
    views.add(render)
    owner.onDidDispose(() => {
      channel = ''
      views.delete(render)
      changed.dispose()
      listener.dispose()
      bridge?.dispose()
    })
    void render()
  }
  context.subscriptions.push(
    window.registerWebviewViewProvider('kettu.sidebar', { resolveWebviewView: mount }, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    commands.registerCommand('kettu.open', () => commands.executeCommand('kettu.sidebar.focus')),
    commands.registerCommand('kettu.reload', () => views.forEach(render => render())),
    commands.registerCommand('kettu.forget', async () => {
      await pairings.forget(await localPort())
    }),
    commands.registerCommand('kettu.editor', () => {
      if (panel)
        return panel.reveal()
      panel = window.createWebviewPanel('kettu.editor', 'Kettu', ViewColumn.Active, {
        retainContextWhenHidden: true,
      })
      panel.iconPath = Uri.joinPath(context.extensionUri, 'res', 'panel.svg')
      panel.onDidDispose(() => {
        panel = undefined
      })
      mount(panel)
    }),
    workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('kettu.port'))
        views.forEach(render => render())
    }),
  )
}
