# Kettu for VS Code

> This extension is independently developed by the community and is not affiliated with, endorsed by, or maintained by KettuAI.

**English** · [简体中文](https://github.com/BINGWU2003/kettu-vscode/blob/master/README.zh-CN.md)

[![Kettu v0.2.0](https://img.shields.io/badge/Kettu-v0.2.0-27864a)](https://github.com/KettuAI/Kettu/releases/tag/v0.2.0)

Continue your local [Kettu Desktop](https://github.com/KettuAI/Kettu) conversations in the VS Code sidebar or an editor tab. Pair once across both views, press **Alt+J** (**Option+J** on macOS) to reference files or selections in your draft, and jump back to local files or native VS Code diffs from chat.

[VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=BINGWU2003.kettu-vscode) · [GitHub Releases](https://github.com/BINGWU2003/kettu-vscode/releases/latest)

![Reference selected code, jump back to the source, work in two conversations, review a native diff and inspect connection details](docs/images/workflow.gif)

*Recorded in VS Code with a local test project and a simulated agent. On macOS, use Option+J.*

## Get started

Requires desktop VS Code 1.97+, a trusted workspace, and Kettu Desktop running on the same machine with loopback (`127.0.0.1`) direct connections enabled.

1. **Install** from [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=BINGWU2003.kettu-vscode), or download a VSIX from [GitHub Releases](https://github.com/BINGWU2003/kettu-vscode/releases/latest) and run `Extensions: Install from VSIX...`.
2. **Enable direct access** in Kettu Desktop's remote access settings and allow loopback connections.
3. **Open** Kettu from the Activity Bar (`Kettu: Open Sidebar`) or Command Palette (`Kettu: Open in Editor`).
4. **Pair** by adding a device in Kettu Desktop, pasting the full pairing link into either view, and approving it in Desktop. The other view connects automatically.

## Highlights

- **Projects & Git worktrees** — Automatically matches open workspaces and Git worktrees to Kettu projects and sessions (`kettu.autoOpenWorkspace`, never interrupts manual navigation or existing drafts), with a picker on multiple matches and `Kettu: Add Workspace to Kettu` for manual addition.
- **Dual views** — The sidebar and editor tab can show different conversations simultaneously while sharing one paired device identity per port.
- **Code, Explorer & external references** — Press `Alt+J` (`Option+J` on macOS) or right-click **Reference in Kettu** in an editor or the Explorer to insert compact `@path:line` references into the most recently focused draft (single-step undo, never auto-sends; skips binary and >1 MB Explorer files). External files keep their absolute path and line numbers. Click any draft chip to jump back to the original code.
- **Native files, diffs & web links** — Opens workspace files, folders, and diffs in VS Code by default (`kettu.fileOpenMode: auto`), while external HTTP(S) links respect Kettu's confirmation and site preferences and open in your system browser.
- **Connection diagnostics** — Click the status bar item or run `Kettu: Connection Status` to inspect local connection health, compare versions, or run quick recovery actions.

## Commands and shortcuts

| Command | Shortcut / Entry | Description |
| --- | --- | --- |
| `Kettu: Open Sidebar` | Activity Bar | Focus the Kettu sidebar view |
| `Kettu: Open in Editor` | Sidebar title bar / Command Palette | Open or focus Kettu in an editor tab |
| `Reference in Kettu` | `Alt+J` (`Option+J` on macOS) / Editor & Explorer menu | Insert the active selection, file, or Explorer items into the latest draft |
| `Kettu: Add Project` | Sidebar folder-plus / Command Palette | Add any local folder without switching VS Code workspaces |
| `Kettu: Add Workspace to Kettu` | Command Palette | Add an open VS Code workspace folder to Kettu |
| `Kettu: Connection Status` | Status bar / Command Palette | Inspect local connection status and run recovery actions |
| `Kettu: Copy Diagnostics` | Status menu / Command Palette | Copy redacted version and connection info for bug reports |
| `Kettu: Reconnect` | Sidebar title bar / Command Palette | Re-read local port settings and reconnect |
| `Kettu: Forget Pairing` | Command Palette | Clear local credentials for the current port in both views |

## Settings

| Setting | Scope | Default | Description |
| --- | --- | --- | --- |
| `kettu.port` | Machine | `0` | Direct TCP port on `127.0.0.1`. `0` reads local Kettu Desktop settings automatically. |
| `kettu.fileOpenMode` | User / Workspace | `auto` | `auto` opens workspace paths and external draft references in VS Code; `vscode` prefers VS Code (confirming outside paths); `kettu` keeps previews in Kettu. |
| `kettu.autoOpenWorkspace` | User / Workspace | `true` | Automatically match open workspaces and Git worktrees to Kettu projects and sessions. |
| `kettu.addWorkspaceMode` | Machine | `prompt` | When no project matches: `prompt` asks first, `always` adds the first local folder, `never` stays manual. |
| `kettu.enableReferenceShortcut` | Application | `true` | Disable the default shortcut to avoid conflicts with other extensions. |

## Security and notes

- **Local loopback only** — Connects only to `127.0.0.1` with full local pairing links. Remote hosts, relay, short codes, Artifacts, and remote desktop are not supported.
- **Shared pairing & recovery** — Both views share one device identity per port in VS Code SecretStorage (independent of browser pairings) and restore across reloads. Disconnected views on automatic port discovery detect port changes automatically unless locked or holding a draft.
- **Privacy & revoking access** — Keep pairing links private; paired devices can control coding agents and terminals on the host. `Kettu: Forget Pairing` clears local credentials only—remove the device in Kettu Desktop to revoke host access. `Kettu: Copy Diagnostics` copies only redacted version/environment metadata to your clipboard.

## Build from source

Requires Git, Node.js 24, and pnpm 10.27.0:

```sh
pnpm install --frozen-lockfile
pnpm setup:upstream
pnpm ext:package
```

See the [development guide (Chinese)](https://github.com/BINGWU2003/kettu-vscode/blob/master/docs/development.md) for debugging, desktop smoke tests, upstream upgrades, and release workflows.

## License

Licensed under [AGPL-3.0-only](https://github.com/BINGWU2003/kettu-vscode/blob/master/LICENSE.kettu), retaining the template [MIT notice](https://github.com/BINGWU2003/kettu-vscode/blob/master/LICENSE.md) and bundling upstream `affectUI` under separate terms ([LICENSE-EXCEPTION](https://github.com/BINGWU2003/kettu-vscode/blob/master/LICENSE-EXCEPTION)). Pinned Kettu Web release: [`.kettu-release.json`](https://github.com/BINGWU2003/kettu-vscode/blob/master/.kettu-release.json).

[Changelog](https://github.com/BINGWU2003/kettu-vscode/blob/master/CHANGELOG.md) · [Development guide (Chinese)](https://github.com/BINGWU2003/kettu-vscode/blob/master/docs/development.md) · [AGPL-3.0-only](https://github.com/BINGWU2003/kettu-vscode/blob/master/LICENSE.kettu) · [License exception](https://github.com/BINGWU2003/kettu-vscode/blob/master/LICENSE-EXCEPTION) · [Template MIT](https://github.com/BINGWU2003/kettu-vscode/blob/master/LICENSE.md)
