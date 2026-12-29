export function patchComposer(path, code, patch) {
  // Decorate the draft only. CodeMirror keeps the quoted absolute path for sending and undo.
  if (path.endsWith('/renderer/src/features/session/composer/editor-chips.tsx')) {
    const before = '  const chips = findChips(line.text, context)'
    const after = '  const chips = withExternalFileChips(line.text, findChips(line.text, context))'
    return `import { withExternalFileChips } from '@vscode-bridge'\n${patch('externalFiles', code, before, after)}`
  }

  if (path.endsWith('/renderer/src/features/session/composer/editor.tsx')) {
    // Isolate inserted references as a single undo step and suppress duplicate native Webview undo events.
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
    // Show upstream's external file notice on hover, without asking the agent to read a local file.
    code = patch('externalHover', code, 'sessionId={sessionId}', 'sessionId={hover.chip.externalFile ? null : sessionId}')
    const before = `    if (chip.path && chip.kind === 'file' && projectPath) {
      openFile(projectPath, chip.path, chip.lines ? Number(chip.lines.split('–')[0]) : null, {
        preview: true,
      })
    }`
    const after = `    if (chip.path && chip.kind === 'file' && (projectPath || chip.externalFile)) {
      const lineParts = chip.lines ? chip.lines.split(/[–-]/) : []
      const startLine = lineParts[0] ? Number(lineParts[0]) : null
      const endLine = lineParts[1] ? Number(lineParts[1]) : null
      openFile(projectPath ?? '', chip.path, startLine, {
        preview: true,
        fromDraft: true,
        draftSnippet: draftSnippetAfterChip((editor.current?.text() ?? source.text).slice(chip.to)),
        endLine,
      } as any)
    }`
    return `import { draftSnippetAfterChip } from '@vscode-bridge'\n${patch('draft', code, before, after)}`
  }

  return code
}
