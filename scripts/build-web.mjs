import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createPatchAudit } from './patch-audit.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const upstream = resolve(root, 'upstream/kettu')
const fromKettu = createRequire(resolve(upstream, 'package.json'))
const { build } = await import(pathToFileURL(fromKettu.resolve('vite')).href)
const release = JSON.parse(readFileSync(resolve(root, '.kettu-release.json'), 'utf8'))
const { version } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
process.chdir(upstream)
if (execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() !== release.commit)
  throw new Error('Kettu revision mismatch. Run git submodule update --init upstream/kettu.')

const audit = createPatchAudit()

const LAUNCH_BRIDGE_IMPORT = `import { registerAppRuntime, reportLinkState } from '@vscode-bridge'\n`
const LAUNCH_LINK_STATE_HOOK = `  link.onState((state) => {
    reportLinkState({
      state: state.kind,
      reason: state.kind === 'reconnecting' || state.kind === 'stopped' ? state.reason : null,
      kept: state.kind === 'reconnecting' ? state.kept : undefined,
      hostName: state.kind === 'connected' ? state.welcome.host.name : undefined,
      hostVersion: state.kind === 'connected' ? state.welcome.host.version : undefined,
      deviceName: state.kind === 'connected' ? state.welcome.device.name : undefined,
    })`

const LAUNCH_RUNTIME_HOOK = `  markWebAppMounted()
  void Promise.all([
    import('@renderer/app/events'),
    import('@renderer/lib/host'),
    import('@renderer/stores/projects'),
    import('@renderer/stores/sessions'),
    import('@renderer/stores/view'),
    import('@renderer/stores/worktree-choice'),
  ]).then(([{ emitAppEvent }, { host }, { useProjectsStore }, { useSessionsStore }, { openNewSession, openSession, useViewStore }, { selectExistingWorktree }]) => {
    const readViewState = () => {
      const state = useViewStore.getState()
      const kind = state.main.kind
      return {
        viewKind: kind === 'launch' || kind === 'session' || kind === 'new' ? kind : 'other',
        sessionId: kind === 'session' ? state.main.sessionId : null,
        projectPath: state.projectPath ?? null,
      }
    }
    registerAppRuntime({
      emitAppEvent,
      hostRequest: (method, params) => host(method, params),
      getViewState: readViewState,
      getProjects: () => {
        const s = useProjectsStore.getState()
        return {
          loaded: s.loaded,
          projects: s.projects.map(p => ({
            path: p.path,
            name: p.name,
            folders: p.folders,
            archivedAt: p.archivedAt,
            missing: p.missing,
          })),
        }
      },
      getSessions: () => {
        const s = useSessionsStore.getState()
        return {
          loaded: s.loaded,
          sessions: Object.values(s.byId).map(item => ({
            id: item.id,
            projectPath: item.projectPath,
            projectOwner: item.projectOwner,
            scratch: item.scratch,
            archivedAt: item.archivedAt,
            updatedAt: item.updatedAt,
            createdAt: item.createdAt,
            lastActivityAt: item.lastActivityAt,
            worktree: item.worktree
              ? {
                  path: item.worktree.path,
                  cwd: item.worktree.cwd,
                  branch: item.worktree.branch,
                  repositories: item.worktree.repositories?.map(r => ({ path: r.path, sourcePath: r.sourcePath })),
                }
              : undefined,
          })),
        }
      },
      openSession: (sessionId, projectPath) => openSession(sessionId, projectPath),
      openNewSession: (projectPath, worktree) => {
        if (worktree)
          selectExistingWorktree(projectPath, { path: worktree.path, branch: worktree.branch ?? '' })
        openNewSession(projectPath, null)
      },
      addProject: async (path) => {
        const added = await useProjectsStore.getState().add(path)
        return { path: added.path, name: added.name, folders: added.folders, archivedAt: added.archivedAt, missing: added.missing }
      },
      subscribe: (onChange) => {
        const unsubs = [
          useViewStore.subscribe(onChange),
          useProjectsStore.subscribe(onChange),
          useSessionsStore.subscribe(onChange),
        ]
        return () => {
          for (const unsub of unsubs) unsub()
        }
      },
    })
  })`

await build({
  configFile: resolve(upstream, 'vite.web.config.mts'),
  base: './',
  logLevel: 'warn',
  define: { __KETTU_VERSION__: JSON.stringify(release.tag.slice(1)) },
  resolve: { alias: { '@vscode-bridge': resolve(root, 'web/bridge.ts') } },
  plugins: [{
    name: 'kettu-vscode',
    enforce: 'pre',
    buildEnd(error) {
      if (!error)
        console.log(`Verified ${audit.verify()} Kettu Web patches`)
    },
    transform(code, id) {
      const path = id.replaceAll('\\', '/')
      const file = path.split('/renderer/src/').at(-1)
      const patch = (name, source, before, after) => audit.apply(file, name, source, before, after)
      // A Webview cannot construct Worker directly from the cross-origin resource URL.
      // Vite's inline worker wrapper creates a same-origin Blob for each worker instead.
      if (path.includes('/renderer/src/') && /\.[jt]sx?$/.test(path) && code.includes('?worker\''))
        code = patch('worker', code, '?worker\'', '?worker&inline\'')

      if (path.endsWith('/renderer/src/web/launch.ts')) {
        // VS Code owns the Webview service worker. Use Kettu's built-in Blob fallback.
        code = patch('media', code, 'startMediaWorker(mediaWorker)', '')
        code = patch('link', code, '  link.onState((state) => {', LAUNCH_LINK_STATE_HOOK)
        code = patch('runtime', code, '  markWebAppMounted()', LAUNCH_RUNTIME_HOOK)
        return LAUNCH_BRIDGE_IMPORT + code
      }

      if (path.endsWith('/renderer/src/web/lock-screen.tsx')) {
        return `import { resetDevice } from '@vscode-bridge'\n${patch('reset', code, 'location.replace(\'/\')', 'resetDevice()')}`
      }

      if (path.endsWith('/renderer/src/features/session/composer/editor.tsx')) {
        const beforeInsert = `      insert: (text) => {
        const editor = view.current
        if (!editor) return
        editor.dispatch(editor.state.replaceSelection(text), {
          scrollIntoView: true,
          userEvent: 'input.paste',
        })
      },`
        const afterInsert = `      insert: (text) => {
        const editor = view.current
        if (!editor) return
        editor.dispatch(editor.state.replaceSelection(text), {
          annotations: isolateHistory.of('full'),
          scrollIntoView: true,
          userEvent: 'input.paste',
        })
      },`
        code = patch('insert', code, beforeInsert, afterInsert)

        const beforeBeforeInput = `              beforeinput: (event, view) => {
                if (event.inputType !== 'historyUndo' || !undone(undoDepth(view.state))) {
                  return false
                }
                event.preventDefault()
                return true
              },`
        const afterBeforeInput = `              beforeinput: (event, view) => {
                if (event.inputType === 'historyUndo' && isDuplicateNativeUndo()) {
                  event.preventDefault()
                  return true
                }
                if (event.inputType !== 'historyUndo' || !undone(undoDepth(view.state))) {
                  return false
                }
                event.preventDefault()
                return true
              },`
        code = patch('nativeUndo', code, beforeBeforeInput, afterBeforeInput)

        const beforeModZ = `              key: 'Mod-z',
              run: (view) => {
                if (undone(undoDepth(view.state)) || undo(view)) return true`
        const afterModZ = `              key: 'Mod-z',
              run: (view) => {
                markKeyUndo()
                if (undone(undoDepth(view.state)) || undo(view)) return true`
        code = patch('keyUndo', code, beforeModZ, afterModZ)

        return `import { isDuplicateNativeUndo, markKeyUndo } from '@vscode-bridge'\n${code}`
      }

      if (path.endsWith('/renderer/src/features/session/composer/use-prompt-box.ts')) {
        const anchor = '  useEffect(() => showsDraft(draft, () => editor.current?.text() ?? source.text), [draft, source])'
        const hook = `${anchor}
  useEffect(() => registerComposer({
    draft,
    sessionId,
    projectPath,
    disabled,
    isFocused: () => focused.current,
    isMounted: () => editor.current !== null,
    getText: () => editor.current?.text() ?? source.text,
  }), [draft, sessionId, projectPath, disabled, source])`
        return `import { registerComposer } from '@vscode-bridge'\n${patch('composer', code, anchor, hook)}`
      }

      if (path.endsWith('/renderer/src/features/session/composer/prompt-chips.tsx')) {
        const before = `    if (chip.path && chip.kind === 'file' && projectPath) {
      openFile(projectPath, chip.path, chip.lines ? Number(chip.lines.split('–')[0]) : null, {
        preview: true,
      })
    }`
        const after = `    if (chip.path && chip.kind === 'file' && projectPath) {
      const lineParts = chip.lines ? chip.lines.split(/[–-]/) : []
      const startLine = lineParts[0] ? Number(lineParts[0]) : null
      const endLine = lineParts[1] ? Number(lineParts[1]) : null
      openFile(projectPath, chip.path, startLine, {
        preview: true,
        fromDraft: true,
        draftSnippet: draftSnippetAfterChip((editor.current?.text() ?? source.text).slice(chip.to)),
        endLine,
      } as any)
    }`
        return `import { draftSnippetAfterChip } from '@vscode-bridge'\n${patch('draft', code, before, after)}`
      }

      if (path.endsWith('/renderer/src/features/files/file-link.tsx')) {
        const before = `  const openOptions = {
    preview: true,
    ...folderOptions,
    ...(file.granted && { granted: true }),
  }`
        const after = `  const openOptions = {
    preview: true,
    ...folderOptions,
    ...(file.granted && { granted: true }),
    ...(file.endLine != null && { endLine: file.endLine }),
  }`
        return patch('fileLink', code, before, after)
      }

      if (path.endsWith('/renderer/src/stores/files.ts')) {
        const openFileBefore = `  const resolved = !options.agent ? resolveRootFileRef(projectPath, path, options.root) : null`
        const openFileAfter = `  if (interceptOpenFile(projectPath, path, line, options as any, () => openFile(projectPath, path, line, { ...options, __kettuInternal: true } as any))) return
  ${openFileBefore}`
        code = patch('openFile', code, openFileBefore, openFileAfter)

        const revealBefore = `  const botId = activeBotPageId(useViewStore.getState().main)
  if (botId) {
    revealFolderOnBotPage(botId, projectPath, path, options, panelProjects)`
        const revealAfter = `  if (interceptRevealFolder(projectPath, path, options as any, () => revealFolder(projectPath, path, { ...options, __kettuInternal: true } as any))) return
  ${revealBefore}`
        code = patch('reveal', code, revealBefore, revealAfter)

        const openDiffBefore = `export function openDiff(projectPath: string, target: DiffTarget, options?: OpenDocOptions): void {`
        const openDiffAfter = `${openDiffBefore}
  if (interceptOpenDiff(projectPath, target, options as any, () => openDiff(projectPath, target, { ...options, __kettuInternal: true } as any))) return`
        code = patch('diff', code, openDiffBefore, openDiffAfter)

        return `import { interceptOpenDiff, interceptOpenFile, interceptRevealFolder } from '@vscode-bridge'\n${code}`
      }

      if (!path.endsWith('/renderer/src/web/main.tsx'))
        return code

      const substitutions = [
        ['storage', 'keepStorage, loadDevice, saveDevice, type WebDevice', 'keepStorage, type WebDevice'],
        // Don't generate a second, unsaved identity if the secret store is unavailable.
        ['device', 'const key = device?.key ?? (await generateKeyPair())', 'if (!device) return false; const key = device.key'],
        ['pairDial', 'dialWebSocket(channelUrl(location), signal)', 'dialVSCode(signal)'],
        ['dial', 'dialWebSocket(channelUrl(location))', 'dialVSCode()'],
        ['address', 'pageAddress(location)', 'localAddress'],
        ['name', 'const name = deviceName(browser)', 'const name = \'VS Code · \' + deviceName(browser)'],
        ['pluginShell', 'const pluginShell = hasPluginShell()', 'const pluginShell = Promise.resolve(false)'],
        ['history', 'history.replaceState(null, \'\', \'/\')', ''],
        ['replace', 'location.replace(\'/\')', 'reloadView()'],
        ['reload', 'location.reload()', 'reloadView()'],
        ['stale', 'installStaleChunkReload()', ''],
      ]
      for (const [name, before, after] of substitutions)
        code = patch(name, code, before, after)

      code = patch(
        'pairing',
        code,
        'async function showPairing(device: WebDevice | null, notice: PairingNotice): Promise<void> {',
        'async function showPairing(device: WebDevice | null, notice: PairingNotice): Promise<void> {\n  reportViewKind(\'pairing\')',
      )
      code = patch(
        'locked',
        code,
        'async function showLockScreen(onUnlocked: () => Promise<void> | void): Promise<void> {',
        'async function showLockScreen(onUnlocked: () => Promise<void> | void): Promise<void> {\n  reportViewKind(\'locked\')',
      )
      code = patch(
        'shell',
        code,
        '      storage: storage(\'localStorage\'),',
        `      storage: storage('localStorage'),
      overrides: (_link, api) => ({
        shell: {
          ...api.shell,
          locateItem: (filePath) => openOutsidePathInHost(filePath, () => api.shell.locateItem(filePath)),
          showItem: (filePath) => openOutsidePathInHost(filePath, () => api.shell.showItem(filePath)),
          openFile: (filePath) => openOutsidePathInHost(filePath, () => api.shell.openFile(filePath)),
        },
      }),`,
      )

      return `import { dialVSCode, localAddress, reloadView, loadDevice, saveDevice, reportViewKind, openOutsidePathInHost } from '@vscode-bridge'\n${code}`
    },
  }],
  build: {
    outDir: resolve(root, 'dist/web'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 10000,
  },
})

writeFileSync(resolve(root, 'dist/web/upstream.json'), JSON.stringify({
  extensionVersion: version,
  ...release,
}, null, 2))
