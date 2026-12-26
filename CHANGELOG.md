# kettu-vscode

## 0.2.1

### Patch Changes

- 351855e: Upgrade bundled Kettu Web to v0.1.109 (e7581846), bringing interactive reply cards, a draggable floating side chat window, the rebuilt Marketplace, interactive diagram and canvas editing, remembered reasoning effort per model, power saving mode, and 150+ reliability fixes.

## 0.2.0

### Minor Changes

- cfe7026: Add editor integration, workspace and Git worktree auto-matching, and connection diagnostics. Reference active editor selections (including unsaved edits), active files, or Explorer multi-selections into the most recently focused Kettu composer (`Ctrl+Alt+L` / `Cmd+Alt+L`) with single-step undo; open clicked file links, draft code references, and native VS Code diffs via `kettu.fileOpenMode` with extension-host path verification; automatically match open VS Code workspaces and Git worktrees to Kettu projects and sessions via `kettu.autoOpenWorkspace` and `Kettu: Add Workspace to Kettu`; and inspect or troubleshoot local connection health from the status bar and `Kettu: Connection Status`.

## 0.1.0

### Minor Changes

- c0fc812: Use the Kettu Web client in the VS Code sidebar or an editor tab. Pair once with Kettu Desktop on this computer, then continue existing conversations in either view. The extension restores the pairing after reload and supports automatic port detection, manual reconnection and forgetting the device locally.
