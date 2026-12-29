// Paths are relative to upstream/kettu/src/renderer/src.
export const requiredPatches = {
  'web/launch.ts': { media: 1, link: 1, runtime: 1 },
  'web/lock-screen.tsx': { reset: 1 },
  'features/session/open-link.ts': { external: 2 },
  'features/session/composer/editor.tsx': { insert: 1, nativeUndo: 1, keyUndo: 1 },
  'features/session/composer/editor-chips.tsx': { externalFiles: 1 },
  'features/session/composer/use-prompt-box.ts': { composer: 1 },
  'features/session/composer/prompt-chips.tsx': { draft: 1, externalHover: 1 },
  'features/files/file-link.tsx': { fileLink: 1 },
  'stores/files.ts': { openFile: 1, reveal: 1, diff: 1 },
  'web/main.tsx': {
    storage: 1,
    device: 1,
    pairDial: 1,
    dial: 1,
    address: 2,
    name: 1,
    pluginShell: 1,
    history: 1,
    replace: 3,
    reload: 1,
    stale: 1,
    pairing: 1,
    locked: 1,
    shell: 1,
  },
  'features/files/sheet-viewer.tsx': { worker: 1 },
  'features/files/pdf-engine.ts': { worker: 1 },
  'features/terminal/local-fonts.ts': { worker: 1 },
  'features/session/markdown/diff-pool.ts': { worker: 1 },
  'features/session/markdown/code-plugin.ts': { worker: 1 },
  'features/session/entries/use-diff-stats.ts': { worker: 1 },
  'features/session/composer/image-work.ts': { worker: 1 },
}

export function createPatchAudit(spec = requiredPatches) {
  const remaining = new Map()
  for (const [file, hooks] of Object.entries(spec)) {
    for (const [name, count] of Object.entries(hooks))
      remaining.set(`${file}#${name}`, count)
  }
  const total = remaining.size

  function apply(file, name, code, before, after) {
    const key = `${file}#${name}`
    const expected = remaining.get(key)
    if (!expected)
      throw new Error(`Unexpected or repeated Kettu patch: ${key}`)
    const parts = code.split(before)
    const hits = parts.length - 1
    if (hits !== expected)
      throw new Error(`Kettu patch ${key}: expected ${expected} matches, found ${hits} for ${before.slice(0, 90)}`)
    remaining.delete(key)
    return parts.join(after)
  }
  function verify() {
    if (remaining.size)
      throw new Error(`Missing Kettu patches: ${[...remaining.keys()].join(', ')}`)
    return total
  }
  return { apply, verify }
}
