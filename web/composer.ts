let lastKeyUndoAt = 0

export function markKeyUndo() {
  lastKeyUndoAt = performance.now()
}

export function isDuplicateNativeUndo(): boolean {
  return performance.now() - lastKeyUndoAt < 150
}

// Prevent VS Code's outer webview host listener on `window` from triggering a second
// native `execCommand('undo'|'redo')` after CodeMirror has already handled Mod+Z / Mod+Y.
document.addEventListener('keydown', (event) => {
  if (!event.defaultPrevented)
    return
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    const key = event.key.toLowerCase()
    if (key === 'z' || key === 'y')
      event.stopPropagation()
  }
}, false)
