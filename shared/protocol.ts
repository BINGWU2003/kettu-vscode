import * as v from 'valibot'

const text = v.string()
const nonempty = v.pipe(text, v.nonEmpty())
const nullable = v.nullable(text)
const flag = v.boolean()
const line = v.pipe(v.number(), v.safeInteger(), v.minValue(1))
const viewKind = v.picklist(['pairing', 'locked', 'launch', 'session', 'new', 'other'])
const fileMode = v.picklist(['vscode', 'workspace', 'preview'])
const device = v.nullable(v.object({ hostKey: nonempty, name: text, deviceName: text }))
const target = { sessionId: nullable, projectPath: nullable }
const navigation = { hasDraft: flag, manualNavigation: flag, viewKind }
const composer = v.object({ ...target, ...navigation, ready: flag, focused: flag })
const project = v.object({
  path: nonempty,
  name: text,
  folders: v.optional(v.array(text)),
  archivedAt: v.nullish(v.number()),
  missing: v.optional(flag),
})
const worktree = v.object({
  path: text,
  cwd: v.optional(text),
  branch: v.optional(text),
  repositories: v.optional(v.array(v.object({ path: text, sourcePath: v.optional(text) }))),
})
const session = v.object({
  id: nonempty,
  projectPath: text,
  projectOwner: v.optional(text),
  scratch: v.optional(flag),
  archivedAt: v.nullish(v.number()),
  updatedAt: v.optional(v.number()),
  createdAt: v.optional(v.number()),
  lastActivityAt: v.optional(v.number()),
  worktree: v.optional(worktree),
})
const workspace = v.object({
  ...navigation,
  projects: v.array(project),
  sessions: v.array(session),
  currentProjectPath: nullable,
  currentSessionId: nullable,
})
const file = { projectPath: text, path: nonempty, root: v.optional(text) }
const openFile = v.object({
  ...file,
  line: v.nullable(line),
  endLine: v.nullish(line),
  fromDraft: v.optional(flag),
  outside: v.optional(flag),
  absolutePath: v.optional(nonempty),
  draftSnippet: v.optional(text),
})
const openDiff = v.object({
  projectPath: text,
  path: nonempty,
  oldPath: v.nullish(text),
  ref: nullable,
  baseRef: v.nullish(text),
  toWorkingTree: v.optional(flag),
  repoPath: v.nullish(text),
  oldText: nullable,
  newText: nullable,
  binary: v.optional(flag),
  tooLarge: v.optional(flag),
})
const folder = v.object(file)
const link = v.object({
  state: v.picklist(['connecting', 'connected', 'reconnecting', 'stopped', 'pairing']),
  reason: v.nullish(text),
  hostName: v.optional(text),
  hostVersion: v.optional(text),
  deviceName: v.optional(text),
  kept: v.optional(flag),
})
const action = v.variant('kind', [
  v.object({ kind: v.literal('openSession'), sessionId: nonempty, projectPath: text }),
  v.object({
    kind: v.literal('openNewSession'),
    projectPath: nonempty,
    worktree: v.optional(v.object({ path: nonempty, branch: nullable })),
  }),
  v.object({ kind: v.literal('addProject'), path: nonempty, automatic: v.optional(flag) }),
  v.object({ kind: v.literal('requestSnapshot') }),
])

export type FileOpenMode = v.InferOutput<typeof fileMode>
export type WebviewComposerState = v.InferOutput<typeof composer>
export type WorkspaceProjectInfo = v.InferOutput<typeof project>
export type WorkspaceSessionInfo = v.InferOutput<typeof session>
export type WorkspaceSnapshot = v.InferOutput<typeof workspace>
export type OpenFilePayload = v.InferOutput<typeof openFile>
export type OpenDiffPayload = v.InferOutput<typeof openDiff>
export type RevealFolderPayload = v.InferOutput<typeof folder>
export type LinkStatePayload = v.InferOutput<typeof link>
export type WorkspaceActionPayload = v.InferOutput<typeof action>

function request<K extends string, S extends v.GenericSchema>(type: K, payload: S) {
  return v.object({ type: v.literal(type), request: nonempty, payload })
}

const fromView = v.variant('type', [
  v.object({ type: v.literal('reload') }),
  v.object({ type: v.literal('device.reset') }),
  v.object({ type: v.literal('view.activity') }),
  v.object({ type: v.literal('view.state'), state: composer }),
  v.object({ type: v.literal('link.state'), payload: link }),
  v.object({ type: v.literal('workspace.snapshot'), snapshot: workspace }),
  request('device.load', v.null()),
  request('device.save', device),
  request('host.openExternal', v.object({ url: nonempty })),
  request('host.openFile', openFile),
  request('host.openDiff', openDiff),
  request('host.revealFolder', folder),
])
const fromHost = v.variant('type', [
  v.object({ type: v.literal('config.update'), fileOpenMode: fileMode }),
  request('composer.insert', v.object({ ...target, text })),
  request('workspace.action', action),
])

type ViewMessage = v.InferOutput<typeof fromView>
type HostMessage = v.InferOutput<typeof fromHost>
type Message = ViewMessage | HostMessage
export type ViewEvent = Exclude<ViewMessage, { request: string }>
export type HostEvent = Exclude<HostMessage, { request: string }>
export type RpcRequest = Extract<Message, { request: string }>
export type Method = RpcRequest['type']
export type Params<K extends Method> = Extract<RpcRequest, { type: K }>['payload']

const handled = v.object({ handled: flag })
export const replies = {
  'device.load': v.object({ key: v.instance(ArrayBuffer), host: device }),
  'device.save': v.null(),
  'host.openExternal': flag,
  'host.openFile': handled,
  'host.openDiff': handled,
  'host.revealFolder': handled,
  'composer.insert': v.object({ ok: flag, reason: v.optional(text) }),
  'workspace.action': v.object({ ok: flag, error: v.optional(text), projectPath: v.optional(text) }),
} satisfies Record<Method, v.GenericSchema>
export type Result<K extends Method> = v.InferOutput<(typeof replies)[K]>

export function onChannel(data: unknown, channel: string): data is Record<string, unknown> {
  return !!channel && typeof data === 'object' && data !== null && 'channel' in data && data.channel === channel
}

export function parseViewMessage(data: unknown, channel: string) {
  if (!onChannel(data, channel))
    return null
  const parsed = v.safeParse(fromView, data, { abortEarly: true })
  return parsed.success ? parsed.output : null
}

export function parseHostMessage(data: unknown, channel: string) {
  if (!onChannel(data, channel))
    return null
  const parsed = v.safeParse(fromHost, data, { abortEarly: true })
  return parsed.success ? parsed.output : null
}
