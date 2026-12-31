# kettu-vscode

## 0.4.6

### Patch Changes

- 2c87a35: Upgrade bundled Kettu Web to v0.2.3 (2d03a949). The Webview now loads more composer controls on demand to reduce startup work.

## 0.4.5

### Patch Changes

- d9f81b6: Upgrade bundled Kettu Web to v0.2.1 (2edaff52). You can now start a side chat with `/side` and switch its model or agent.

## 0.4.4

### Patch Changes

- 6db4c0a: Upgrade bundled Kettu Web to v0.2.0 (3dcbb083) with a cross-project Overview, a two-column Inbox, and previews for stashed drafts.

## 0.4.3

### Patch Changes

- d4ed531: Show file icons for references outside the current Kettu project. Keep the absolute path in the draft and click the icon to preview the file or return to the selected lines in VS Code.

## 0.4.2

### Patch Changes

- e930fe2: Respect Kettu's link confirmation and site preferences, open web links once in an external browser, and offer to copy the link if opening fails.

## 0.4.1

### Patch Changes

- 9c99033: Upgrade bundled Kettu Web to v0.1.112 (b72a0ba6) for faster session switching and lower memory usage.

## 0.4.0

### Minor Changes

- 719bb05: Default to opening workspace files and diffs in VS Code while keeping outside paths in Kettu. Existing explicit file opening preferences remain in effect.

## 0.3.5

### Patch Changes

- 5a37017: Upgrade bundled Kettu Web to v0.1.110 (99d56daa) for faster session switching, more responsive long conversations, and quicker access to Settings.

## 0.3.4

### Patch Changes

- 7b8fbb0: Move **Open in Editor** after **Reload** in the sidebar toolbar and use the `open-preview` icon.

## 0.3.3

### Patch Changes

- e72f675: Use the shared `kettu.reference` command for the editor context menu so VS Code displays the `Alt+J` shortcut next to **Reference in Kettu** while preserving cursor-line referencing on right-click and file referencing via the shortcut.

## 0.3.2

### Patch Changes

- 70f6ecc: Change the default code reference shortcut from `Alt+L` to `Alt+J` (`Option+J` on macOS) to avoid chord conflicts with extensions such as Live Server.

## 0.3.1

### Patch Changes

- 35a1fe6: Insert compact `@path:line` code references into the Kettu composer without fenced code blocks while preserving exact partial-line jump-back before and after reload, and change the default reference shortcut to `Alt+L` (`Option+L` on macOS).

## 0.3.0

### Minor Changes

- 077043b: Rediscover local desktop ports on disconnect, restore exact code selections from draft references, and add workspace-only file navigation. Choose among matching projects, add any local folder, configure automatic project addition, and reference the current line from the editor context menu.

### Patch Changes

- 077043b: Show extension, embedded Web, upstream commit and connected Desktop versions in Connection Status. Copy a diagnostic report from the status menu or Command Palette, including when no view is open.
- 077043b: Show a connecting status during startup to avoid false offline warnings. Capture selections immediately and cancel pending references if the target view reloads, closes, or switches sessions. Validate Webview messages and discard stale replies.

## 0.2.1

### Patch Changes

- 351855e: Upgrade bundled Kettu Web to v0.1.109 (e7581846), bringing interactive reply cards, a draggable floating side chat window, the rebuilt Marketplace, interactive diagram and canvas editing, remembered reasoning effort per model, power saving mode, and 150+ reliability fixes.

## 0.2.0

### Minor Changes

- cfe7026: Add editor integration, workspace and Git worktree auto-matching, and connection diagnostics. Reference active editor selections (including unsaved edits), active files, or Explorer multi-selections into the most recently focused Kettu composer (`Ctrl+Alt+L` / `Cmd+Alt+L`) with single-step undo; open clicked file links, draft code references, and native VS Code diffs via `kettu.fileOpenMode` with extension-host path verification; automatically match open VS Code workspaces and Git worktrees to Kettu projects and sessions via `kettu.autoOpenWorkspace` and `Kettu: Add Workspace to Kettu`; and inspect or troubleshoot local connection health from the status bar and `Kettu: Connection Status`.

## 0.1.0

### Minor Changes

- c0fc812: Use the Kettu Web client in the VS Code sidebar or an editor tab. Pair once with Kettu Desktop on this computer, then continue existing conversations in either view. The extension restores the pairing after reload and supports automatic port detection, manual reconnection and forgetting the device locally.
