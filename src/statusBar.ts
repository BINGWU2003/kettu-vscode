import type { ExtensionContext } from 'vscode'
import type { DiagnosticState } from './diagnostics'
import type { Messages } from './i18n'
import type { ManagedView } from './view'
import { commands, env, StatusBarAlignment, ThemeColor, version, window } from 'vscode'
import { diagnosticReport, readWebBuild } from './diagnosticReport'
import { resolveDiagnosticState } from './diagnostics'
import { configuredPort } from './settings'

export function createStatusBar(context: ExtensionContext, t: Messages, latest: () => ManagedView | undefined) {
  let lastNotifiedDiag = ''
  const statusBar = window.createStatusBarItem(StatusBarAlignment.Right, 100)
  statusBar.command = 'kettu.status'

  function computeDiagnostic(): DiagnosticState {
    const primary = latest()
    if (!primary) {
      return { kind: 'connecting', port: configuredPort() }
    }
    return resolveDiagnosticState(primary)
  }

  function summary(diag: DiagnosticState) {
    switch (diag.kind) {
      case 'connecting': return t.diagConnecting
      case 'connected': return t.diagConnected(diag.hostName, diag.hostVersion)
      case 'reconnecting': return t.diagReconnecting
      case 'pairing': return t.diagPairing
      case 'desktop_not_running': return t.diagDesktopNotRunning
      case 'direct_disabled': return t.diagDirectDisabled
      case 'port_unreachable': return t.diagPortUnreachable(diag.port)
      case 'pairing_revoked': return t.diagPairingRevoked
      case 'credentials_unavailable': return t.diagCredentialsUnavailable
      case 'version_incompatible': return t.diagVersionIncompatible(diag.reason)
    }
  }

  function updateStatusBar() {
    if (!latest()) {
      statusBar.hide()
      return
    }
    const diag = computeDiagnostic()
    const message = summary(diag)
    statusBar.tooltip = message
    statusBar.backgroundColor = undefined
    switch (diag.kind) {
      case 'connecting':
        statusBar.text = `$(sync~spin) ${t.statusConnecting}`
        break
      case 'connected':
        statusBar.text = `$(check) ${t.statusConnected(diag.hostName)}`
        lastNotifiedDiag = ''
        break
      case 'pairing':
        statusBar.text = `$(key) ${t.statusPairing}`
        break
      case 'reconnecting':
        statusBar.text = `$(sync~spin) ${t.statusReconnecting}`
        break
      case 'desktop_not_running':
        statusBar.text = `$(warning) ${t.statusDesktopNotRunning}`
        statusBar.backgroundColor = new ThemeColor('statusBarItem.warningBackground')
        notifyDiagnosticOnce(diag, message, [t.actionReconnect, t.actionOpenSettings])
        break
      case 'direct_disabled':
        statusBar.text = `$(warning) ${t.statusDirectDisabled}`
        statusBar.backgroundColor = new ThemeColor('statusBarItem.warningBackground')
        notifyDiagnosticOnce(diag, message, [t.actionReconnect, t.actionOpenSettings])
        break
      case 'port_unreachable':
        statusBar.text = `$(error) ${t.statusPortUnreachable(diag.port)}`
        statusBar.backgroundColor = new ThemeColor('statusBarItem.errorBackground')
        notifyDiagnosticOnce(diag, message, [t.actionReconnect, t.actionOpenSettings])
        break
      case 'pairing_revoked':
        statusBar.text = `$(error) ${t.statusPairingRevoked}`
        statusBar.backgroundColor = new ThemeColor('statusBarItem.errorBackground')
        notifyDiagnosticOnce(diag, message, [t.actionForgetPairing])
        break
      case 'credentials_unavailable':
        statusBar.text = `$(error) ${t.statusCredentialsUnavailable}`
        statusBar.backgroundColor = new ThemeColor('statusBarItem.errorBackground')
        notifyDiagnosticOnce(diag, message, [t.actionForgetPairing])
        break
      case 'version_incompatible':
        statusBar.text = `$(error) ${t.statusVersionIncompatible}`
        statusBar.backgroundColor = new ThemeColor('statusBarItem.errorBackground')
        notifyDiagnosticOnce(diag, message, [t.actionReconnect])
        break
    }
    statusBar.show()
  }

  function notifyDiagnosticOnce(diag: DiagnosticState, message: string, actions: string[]) {
    const key = `${diag.kind}:${diag.port}:${diag.reason ?? ''}`
    if (key === lastNotifiedDiag)
      return
    lastNotifiedDiag = key
    const show = diag.kind === 'direct_disabled' || diag.kind === 'desktop_not_running'
      ? window.showWarningMessage
      : window.showErrorMessage
    void show(message, ...actions).then((choice) => {
      if (choice === t.actionReconnect)
        void commands.executeCommand('kettu.reload')
      else if (choice === t.actionOpenSettings)
        void commands.executeCommand('workbench.action.openSettings', 'kettu.port')
      else if (choice === t.actionForgetPairing)
        void commands.executeCommand('kettu.forget')
    })
  }

  async function report() {
    const web = await readWebBuild(context.extensionUri.fsPath)
    const view = latest()
    const diag = view && resolveDiagnosticState(view)
    return { diag, ...diagnosticReport(context.extension.packageJSON.version, web, diag, version, configuredPort() > 0) }
  }

  async function copyDiagnostics() {
    const { text } = await report()
    try {
      await env.clipboard.writeText(text)
      void window.showInformationMessage(t.diagnosticsCopied)
    }
    catch {
      void window.showErrorMessage(t.diagnosticsCopyFailed)
    }
  }

  async function handleStatusCommand() {
    const { diag, extension, web, host } = await report()
    const detail = t.versionSummary(extension, web ? `${web.tag} (${web.commit.slice(0, 8)})` : t.unknownVersion, host ?? t.unknownVersion)
    const items = [
      { label: `$(copy) ${t.actionCopyDiagnostics}`, detail, command: 'kettu.copyDiagnostics' },
      { label: `$(refresh) ${t.actionReconnect}`, command: 'kettu.reload' },
      { label: `$(gear) ${t.actionOpenSettings}`, command: 'openSettings' },
      { label: `$(folder-opened) ${t.actionAddWorkspace}`, command: 'kettu.addWorkspace' },
      { label: `$(layout-sidebar-left) ${t.actionOpenSidebar}`, command: 'kettu.open' },
      { label: `$(go-to-file) ${t.actionOpenEditor}`, command: 'kettu.editor' },
      { label: `$(trash) ${t.actionForgetPairing}`, command: 'kettu.forget' },
    ]
    const picked = await window.showQuickPick(items, { title: diag ? summary(diag) : t.statusInactive, placeHolder: t.statusPickPlaceholder })
    if (!picked)
      return
    if (picked.command === 'openSettings')
      await commands.executeCommand('workbench.action.openSettings', 'kettu.port')
    else
      await commands.executeCommand(picked.command)
  }

  return {
    statusBar,
    update: updateStatusBar,
    show: handleStatusCommand,
    copyDiagnostics,
    reset() { lastNotifiedDiag = '' },
  }
}
