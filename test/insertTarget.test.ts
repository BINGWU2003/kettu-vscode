import type { WebviewComposerState } from '../shared/protocol'
import { afterEach, expect, it, vi } from 'vitest'
import { isCurrentTarget, waitForInsertTarget } from '../src/insertTarget'

function view(kind: 'editor' | 'sidebar' = 'editor') {
  const composerState: WebviewComposerState = {
    ready: false,
    focused: false,
    sessionId: null,
    projectPath: null,
    hasDraft: false,
    manualNavigation: false,
    viewKind: 'launch',
  }
  return { kind, channel: 'a', endpoint: null, composerState, owner: { visible: true }, disposed: false }
}

function scenario(initial?: ReturnType<typeof view>) {
  let active = initial
  const listeners = new Set<() => void>()
  const reveal = vi.fn()
  const result = waitForInsertTarget(() => active, listeners, reveal)
  return {
    result,
    reveal,
    update(current = active) {
      active = current
      for (const listener of listeners) listener()
    },
  }
}

afterEach(() => {
  vi.useRealTimers()
})

it('waits for the original visible editor without opening a sidebar', async () => {
  const editor = view()
  const test = scenario(editor)
  editor.composerState.ready = true
  test.update()
  expect(test.reveal).not.toHaveBeenCalled()
  expect(await test.result).toMatchObject({ view: editor, channel: 'a' })
})

it('reveals the most recently focused hidden view before sending', async () => {
  const editor = view()
  editor.composerState.ready = true
  editor.owner.visible = false
  const test = scenario(editor)
  expect(test.reveal).toHaveBeenCalledWith(editor)
  editor.owner.visible = true
  test.update()
  const target = await test.result
  expect(target).toMatchObject({ view: editor })
  if (typeof target === 'string')
    throw new TypeError('Expected a ready target')
  editor.owner.visible = false
  expect(isCurrentTarget(target, editor)).toBe(false)
})

it('pins a late-attaching sidebar and rejects a reload before it becomes ready', async () => {
  const test = scenario()
  const sidebar = view('sidebar')
  test.update(sidebar)
  sidebar.channel = 'b'
  sidebar.composerState.ready = true
  test.update()
  expect(await test.result).toBe('changed')
})

it('cancels on disposal or focus change instead of selecting the next available composer', async () => {
  const editor = view()
  const closed = scenario(editor)
  editor.disposed = true
  closed.update()
  expect(await closed.result).toBe('changed')
  const switched = scenario(view())
  switched.update(view('sidebar'))
  expect(await switched.result).toBe('changed')
})

it('stops immediately for locked or unpaired views and bounds the wait for a slow mount', async () => {
  vi.useFakeTimers()
  for (const kind of ['locked', 'pairing'] as const) {
    const sidebar = view('sidebar')
    sidebar.composerState.viewKind = kind
    expect(await scenario(sidebar).result).toBe('unavailable')
  }
  const test = scenario()
  await vi.advanceTimersByTimeAsync(8000)
  expect(await test.result).toBe('unavailable')
  expect(vi.getTimerCount()).toBe(0)
})

it('keeps an empty new draft separate from an existing session in the same project', async () => {
  const editor = view()
  editor.composerState.viewKind = 'new'
  editor.composerState.projectPath = '/app'
  const test = scenario(editor)
  editor.composerState = { ...editor.composerState, ready: true, viewKind: 'session', sessionId: 'B' }
  test.update()
  expect(await test.result).toBe('changed')
})
