import type { ViewEvent } from '../shared/protocol'
import { createRpc } from '../shared/rpc'

declare function acquireVsCodeApi(): { postMessage: (message: unknown) => void }
const vscode = acquireVsCodeApi()
export const channel = document.documentElement.dataset.channel!

export const rpc = createRpc(channel, data => vscode.postMessage(data), 30000)
window.addEventListener('pagehide', () => rpc.dispose(), { once: true })

export function sendHost(payload: ViewEvent) {
  vscode.postMessage({ channel, ...payload })
}

export function post(id: number, type: string, data?: ArrayBuffer) {
  vscode.postMessage({ channel, id, type, data })
}
