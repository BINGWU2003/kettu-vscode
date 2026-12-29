# Kettu for VS Code

> This extension is independently developed by the community and is not affiliated with, endorsed by, or maintained by KettuAI.

**English** · [简体中文](https://github.com/BINGWU2003/kettu-vscode/blob/master/README.zh-CN.md)

[![Kettu v0.1.112](https://img.shields.io/badge/Kettu-v0.1.112-27864a)](https://github.com/KettuAI/Kettu/releases/tag/v0.1.112)

Continue your local [Kettu Desktop](https://github.com/KettuAI/Kettu) conversations in the VS Code sidebar or an editor tab. Pair once across both views, press **Alt+J** (**Option+J** on macOS) to insert the current file or selection into your draft, and jump back to local files or native VS Code diffs from chat.

[VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=BINGWU2003.kettu-vscode) · [GitHub Releases](https://github.com/BINGWU2003/kettu-vscode/releases/latest)

![Reference selected code, jump back to the source, work in two conversations, review a native diff and inspect connection details](docs/images/workflow.gif)

*Recorded in VS Code with a local test project and a simulated agent. On macOS, use Option+J.*

## Get started

Requires desktop VS Code 1.97 or later, a trusted workspace, and Kettu Desktop running on the same computer with direct connections enabled on loopback (`127.0.0.1`).

1. **Install** from [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=BINGWU2003.kettu-vscode), or download a VSIX from [GitHub Releases](https://github.com/BINGWU2003/kettu-vscode/releases/latest) and run `Extensions: Install from VSIX...`.
2. **Enable direct access** in Kettu Desktop's remote access settings and make sure the listener accepts loopback connections.
3. **Open** Kettu from the Activity Bar (`Kettu: Open Sidebar`) or run `Kettu: Open in Editor` from the Command Palette.
4. **Pair** by adding a device in Kettu Desktop, pasting the full pairing link into either VS Code view, and approving the device in Kettu Desktop. Once approved, the other view connects automatically.

## Working with projects and code

- **Projects & Git worktrees** — Automatically matches open VS Code workspaces and Git worktrees to Kettu projects and sessions (controlled by `kettu.autoOpenWorkspace`, enabled by default; never interrupts manual navigation or existing drafts). Choose a project when multiple projects match. Run `Kettu: Add Workspace to Kettu` to add an unmatched workspace folder manually.
- **Views & conversations** — The sidebar and editor tab can show different conversations simultaneously while sharing one paired device identity per port. In a narrow sidebar, use the conversation drawer at the top left.
- **Code & file references** — Select code in an editor and press `Alt+J` (`Option+J` on macOS) or right-click **Reference in Kettu** to insert a compact file and line reference (`@path:line`) without pasting a code block into the most recently focused Kettu draft, with single-step undo and no auto-send. Without a selection, the shortcut and Command Palette reference the active file. The editor context menu references the current nonblank line or the file on a blank line. Click a draft chip to select the original code, even after a move if the text still has a unique match.
- **Explorer references** — Select one or more files or folders in the Explorer, right-click, and choose **Reference in Kettu** to add them to the draft. Binary files and files larger than 1 MB are skipped with a notice.
- **External file references** — Use `Alt+J` to reference a local file outside the current Kettu project. The draft shows the file icon and name. The message includes the absolute path and any selected line numbers. By default, clicking the reference returns to the open document in VS Code or asks before opening a new file outside the workspace.
- **File links & native diffs** — The default `auto` mode opens workspace files, folders and diffs in VS Code. Ordinary links outside the workspace stay in Kettu.
- **Web links** — Clicking HTTP(S) links respects Kettu's confirmation prompt and site preferences, opens once in your external browser, and offers to copy the link if opening fails.
- **Connection diagnostics** — Check the status bar indicator or run `Kettu: Connection Status` to inspect local issues (desktop offline, direct disabled, port unreachable, revoked pairing, credentials error, or version mismatch) and run quick recovery actions.

## Commands and shortcuts

| Command | Shortcut / Entry | Description |
| --- | --- | --- |
| `Kettu: Open Sidebar` | Activity Bar | Focus the Kettu sidebar view |
| `Kettu: Open in Editor` | Sidebar title bar / Command Palette | Open or focus Kettu in an editor tab |
| `Reference in Kettu` | `Alt+J` (`Option+J` on macOS) / Editor & Explorer context menu | Insert the active selection, active file, or Explorer selection into the most recently focused Kettu draft |
| `Kettu: Add Project` | Sidebar folder-plus button / Command Palette | Choose any local folder to add without switching VS Code workspaces |
| `Kettu: Add Workspace to Kettu` | Command Palette | Manually add an open VS Code workspace folder to Kettu projects |
| `Kettu: Connection Status` | Status bar / Command Palette | Inspect local connection diagnostics and run quick actions |
| `Kettu: Copy Diagnostics` | Connection Status / Command Palette | Copy version and connection details for a bug report |
| `Kettu: Reconnect` | Sidebar title bar / Command Palette | Re-read the local port configuration and reconnect |
| `Kettu: Forget Pairing` | Command Palette | Clear local credentials for the current port and return both views to pairing |

## Settings

| Setting | Scope | Default | Description |
| --- | --- | --- | --- |
| `kettu.port` | Machine | `0` | Local Kettu direct TCP port on `127.0.0.1`. Use `0` to read the port from local Kettu Desktop settings, or set an explicit port for custom data directories or a local daemon. |
| `kettu.fileOpenMode` | User / Workspace | `auto` | `auto` opens workspace paths and external draft file references in VS Code. Other paths stay in Kettu. `vscode` prefers VS Code and asks about paths outside the workspace. `kettu` keeps previews in Kettu, subject to project access limits. |
| `kettu.autoOpenWorkspace` | User / Workspace | `true` | Automatically matches open VS Code workspaces and Git worktrees to Kettu projects and sessions without interrupting manual navigation or existing drafts. |
| `kettu.addWorkspaceMode` | Machine | `prompt` | When matching is enabled but no project matches, `prompt` asks first, `always` adds the first local folder automatically, and `never` leaves it for manual addition. |
| `kettu.enableReferenceShortcut` | Application | `true` | Disable the default shortcut to avoid conflicts with another extension. |

## Connection, security, and notes

Click the Kettu status bar item to compare the extension, embedded Web build and upstream commit with the connected Desktop version. You can also run **Kettu: Copy Diagnostics** with no view open. The report includes versions, the upstream commit, connection state, port discovery mode, VS Code version, platform and architecture. Unavailable versions appear as `unknown`. It excludes host and device names, port numbers, paths, pairing data and conversation content. Nothing is sent automatically.

- **Automatic recovery** — Disconnected views using automatic discovery check the desktop settings every six seconds. A changed port triggers a reconnect unless the view is locked or has a draft. A new port may require pairing again. Existing credentials stay with their original port.
- **Shared pairing** — Both views share one device identity per port in VS Code SecretStorage and restore pairing after a window reload. Each view maintains its own connection and screen lock. Browser pairings are separate.
- **Local loopback only** — The extension connects only to `127.0.0.1` using full local pairing links. Remote hosts, relay connections, short codes, Artifacts, and remote desktop are outside this release.
- **Security & revoking access** — Keep pairing links private; a paired device can interact with coding agents and terminals on the host. `Kettu: Forget Pairing` clears local credentials only; remove the device in Kettu Desktop to revoke access on the host.

## Build from source

Requires Git, Node.js 24, and pnpm 10.27.0:

```sh
pnpm install --frozen-lockfile
pnpm setup:upstream
pnpm ext:package
```

See the [maintenance guide (Chinese)](https://github.com/BINGWU2003/kettu-vscode/blob/master/docs/maintenance.md) for local debugging, desktop smoke tests, architecture and adaptation docs, upstream upgrades, and release workflows.

## More information

This extension uses [AGPL-3.0-only](https://github.com/BINGWU2003/kettu-vscode/blob/master/LICENSE.kettu), retains the template [MIT notice](https://github.com/BINGWU2003/kettu-vscode/blob/master/LICENSE.md), and bundles upstream `affectUI` components under separate terms ([LICENSE-EXCEPTION](https://github.com/BINGWU2003/kettu-vscode/blob/master/LICENSE-EXCEPTION)). The bundled Kettu Web version is pinned in [`.kettu-release.json`](https://github.com/BINGWU2003/kettu-vscode/blob/master/.kettu-release.json).

[Changelog](https://github.com/BINGWU2003/kettu-vscode/blob/master/CHANGELOG.md) · [Maintenance guide (Chinese)](https://github.com/BINGWU2003/kettu-vscode/blob/master/docs/maintenance.md) · [AGPL-3.0-only](https://github.com/BINGWU2003/kettu-vscode/blob/master/LICENSE.kettu) · [License exception](https://github.com/BINGWU2003/kettu-vscode/blob/master/LICENSE-EXCEPTION) · [Template MIT](https://github.com/BINGWU2003/kettu-vscode/blob/master/LICENSE.md)
