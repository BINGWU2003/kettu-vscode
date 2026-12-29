import { parseHostMessage } from '../shared/protocol'
import { channel, rpc, sendHost } from './channel'
import { setFileOpenMode } from './editor'
import { applyWorkspaceAction, insertReference, pushViewState } from './runtime'

export * from './composer'
export * from './device'
export { draftSnippetAfterChip, interceptOpenDiff, interceptOpenFile, interceptRevealFolder, openOutsidePathInHost } from './editor'
export * from './links'
export { withExternalFileChips } from './referenceChips'
export type { AppRuntime, ComposerRegistration } from './runtime'
export { registerAppRuntime, registerComposer, reportLinkState, reportViewKind } from './runtime'
export * from './transport'

// Track focus & user interaction to help extension host choose the most recently used Kettu view
function notifyInteraction() {
  sendHost({ type: 'view.activity' })
  pushViewState()
}

window.addEventListener('focus', notifyInteraction)
window.addEventListener('pointerdown', notifyInteraction, { capture: true, passive: true })
window.addEventListener('keydown', notifyInteraction, { capture: true, passive: true })

window.addEventListener('message', ({ data }: MessageEvent) => {
  if (data?.channel !== channel || data.id !== undefined || rpc.receive(data))
    return
  const message = parseHostMessage(data, channel)
  if (!message)
    return
  switch (message.type) {
    case 'config.update':
      setFileOpenMode(message.fileOpenMode)
      break
    case 'composer.insert':
      void rpc.respond(message, async () => insertReference(message.payload))
      break
    case 'workspace.action':
      void rpc.respond(message, () => applyWorkspaceAction(message.payload))
      break
  }
})
