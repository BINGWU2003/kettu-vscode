import type { WebviewComposerState } from '../shared/protocol'
import type { DiagnosticInput } from './diagnostics'

interface InsertView extends DiagnosticInput {
  kind: 'sidebar' | 'editor'
  channel: string
  composerState: WebviewComposerState
  disposed: boolean
  owner: { visible: boolean }
}

export interface InsertTarget<T extends InsertView> {
  view: T
  channel: string
  sessionId: string | null
  projectPath: string | null
}

function blocked(view: InsertView) {
  return view.endpoint?.port === 0 || view.link?.state === 'stopped' || view.credentialsFailed
    || view.composerState.viewKind === 'pairing' || view.composerState.viewKind === 'locked'
}

export function isCurrentTarget<T extends InsertView>(target: InsertTarget<T>, current: T | undefined) {
  return current === target.view && current.owner.visible && !current.disposed && !blocked(current) && current.channel === target.channel
    && current.composerState.ready && current.composerState.sessionId === target.sessionId
    && current.composerState.projectPath === target.projectPath
}

export function waitForInsertTarget<T extends InsertView>(
  latest: () => T | undefined,
  listeners: Set<() => void>,
  reveal: (view?: T) => void | PromiseLike<unknown>,
  ready: (view: T) => boolean = view => view.composerState.ready,
): Promise<InsertTarget<T> | 'changed' | 'unavailable'> {
  // Pin the view before revealing it. Opening a sidebar may attach it synchronously,
  // or finish before the first Webview and composer events arrive.
  let view = latest()
  let channel = view?.channel
  let draft: Pick<WebviewComposerState, 'sessionId' | 'projectPath'> | undefined

  return new Promise((resolve) => {
    const timer = setTimeout(() => finish('unavailable'), 8000)
    function finish(result: InsertTarget<T> | 'changed' | 'unavailable') {
      clearTimeout(timer)
      listeners.delete(check)
      resolve(result)
    }
    function check() {
      const current = latest()
      if (!view && current?.kind === 'sidebar')
        view = current
      if (current !== view || view?.disposed)
        return finish('changed')
      if (!view?.channel)
        return
      channel ??= view.channel
      const state = view.composerState
      if (channel !== view.channel || (draft && (draft.sessionId !== state.sessionId || draft.projectPath !== state.projectPath)))
        return finish('changed')
      if (!draft && (state.viewKind === 'new' || state.sessionId))
        draft = { sessionId: state.sessionId, projectPath: state.projectPath }
      if (blocked(view))
        return finish('unavailable')
      if (view.owner.visible && ready(view))
        finish({ view, channel, projectPath: state.projectPath, sessionId: state.sessionId })
    }

    listeners.add(check)
    check()
    if (!view?.owner.visible) {
      try {
        void Promise.resolve(reveal(view)).then(check, () => finish('unavailable'))
      }
      catch {
        finish('unavailable')
      }
    }
  })
}
