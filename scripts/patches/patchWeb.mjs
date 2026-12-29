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

export function patchWeb(path, code, patch) {
  if (path.endsWith('/renderer/src/features/session/open-link.ts')) {
    // Keep Kettu's site preferences and confirmation. Only replace the browser handoff.
    code = patch('external', code, `window.open(url, '_blank', 'noreferrer')`, 'openInExternalBrowser(url)')
    return `import { installWebLinks, openExternal } from '@vscode-bridge'
import { copyOrTell } from '@renderer/lib/clipboard'
${code}
installWebLinks((url) => openSessionLink(url, null))

function openInExternalBrowser(url: string) {
  void openExternal(url).then((opened) => {
    if (opened) return
    toast(i18n.t('session:link.openFailed', { error: new URL(url).hostname }), {
      label: i18n.t('session:link.copy'),
      onClick: () => void copyOrTell(url),
    }, { tone: 'warning' })
  })
}
`
  }
  if (path.endsWith('/renderer/src/web/launch.ts')) {
    // VS Code owns the Webview service worker. Use Kettu's built-in Blob fallback.
    code = patch('media', code, 'startMediaWorker(mediaWorker)', '')
    code = patch('link', code, '  link.onState((state) => {', LAUNCH_LINK_STATE_HOOK)
    // Expose Kettu stores and host RPC to the bridge once the app mounts.
    code = patch('runtime', code, '  markWebAppMounted()', LAUNCH_RUNTIME_HOOK)
    return LAUNCH_BRIDGE_IMPORT + code
  }

  if (path.endsWith('/renderer/src/web/lock-screen.tsx')) {
    return `import { resetDevice } from '@vscode-bridge'\n${patch('reset', code, 'location.replace(\'/\')', 'resetDevice()')}`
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
    // VS Code Webviews have no plugin shell, root URL history, or location reload; route lifecycle resets through the host.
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
}
