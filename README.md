# Kettu for VS Code

[简体中文](README.zh-CN.md) · [Development roadmap](docs/roadmap.md) · [Release guide](docs/maintenance.md)

Continue a [Kettu Desktop](https://github.com/KettuAI/Kettu) conversation in the VS Code sidebar or open it in an editor tab. Pair once and keep different conversations open in the two views.

This is an independent community extension. It is not affiliated with or endorsed by KettuAI.

## Connect to Kettu Desktop

1. Install the extension in desktop VS Code 1.97 or later and open a trusted workspace. To install a local build, run `Extensions: Install from VSIX...`.
2. Start Kettu Desktop on the same computer. Enable direct connections in its remote access settings and make sure the listener accepts loopback connections.
3. Click Kettu in the activity bar or run `Kettu: Open in Editor`.
4. Add a device in Kettu Desktop. Paste the full pairing link into either VS Code view, check the device details and approve it in Kettu Desktop.
5. Open a project and choose an existing conversation. In a narrow sidebar, use the conversation drawer at the top left.

Keep the pairing link private. A paired device can interact with coding agents and terminals on the host.

## Commands and settings

| Command or setting | What it does |
| --- | --- |
| `Kettu: Open Sidebar` | Focus the sidebar. |
| `Kettu: Open in Editor` | Open or focus the editor tab. |
| `Kettu: Reference File or Selection` | Insert the active editor selection (including unsaved edits), active file, or Explorer multi-selection into the most recently focused Kettu composer (`Ctrl+Alt+L` / `Cmd+Alt+L`). Supports single-step undo and never auto-sends. |
| `Kettu: Add Workspace to Kettu` | Manually add an open VS Code workspace folder to Kettu projects. |
| `Kettu: Connection Status` | Inspect local connection diagnostics (desktop offline, direct disabled, port unreachable, revoked pairing, credentials error, version mismatch) and run quick actions. |
| `kettu.port` | Use `0` to read the direct TCP port from the local desktop settings. Set a port explicitly for custom data directories or a local daemon. |
| `kettu.fileOpenMode` | Open clicked file links, draft references, and diffs natively in VS Code (`vscode`, default, with outside-workspace confirmation and fallback) or inside Kettu (`kettu`). |
| `kettu.autoOpenWorkspace` | Automatically match open VS Code workspaces and Git worktrees to Kettu projects and sessions (`true` by default; never interrupts manual navigation or existing drafts). |
| `Kettu: Reconnect` | Read the port again and reconnect after a configuration change. |
| `Kettu: Forget Pairing` | Clear the current port's local credentials and return both views to pairing. Remove the device in Kettu Desktop to revoke access on the host. |

Both views use one device identity per port, stored in VS Code SecretStorage. Each view has its own connection and screen lock. The pairing survives a window reload. Pairing a regular browser is separate.

The extension connects only to `127.0.0.1`. If pairing fails, check the status bar indicator or run `Kettu: Connection Status`, then reconnect with a fresh full link if needed. Remote hosts, relay connections, short codes, Artifacts and remote desktop are outside this release.

## Build from source

Use Git, Node.js 24 and pnpm 10.27.0. The build uses the [pinned Kettu Web source](.kettu-release.json).

```sh
pnpm install --frozen-lockfile
pnpm setup:upstream
pnpm lint
pnpm typecheck
pnpm test
pnpm ext:package
```

Packaging builds the extension and checks the VSIX. Press F5 to launch an Extension Development Host. See the [maintenance guide](docs/maintenance.md) for desktop tests, upstream upgrades and release instructions.

## Licensing

The extension uses [AGPL-3.0-only](LICENSE.kettu). See the [template MIT notice](LICENSE.md) and [Kettu license exception](LICENSE-EXCEPTION). The bundled affectUI components have separate terms. Check redistribution rights for these components and brand assets before publishing a build. Fetch the upstream submodule to obtain the corresponding client source.
