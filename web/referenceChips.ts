import { disambiguateMentionChipLabels, mentionBasename } from '../upstream/kettu/src/shared/composer-mentions'

// Only explicit, quoted absolute file references from formatPathHeader. Leave inline
// code, relative mentions, directories and network paths to the normal composer.
const quotedFile = /@`((?:[a-z]:)?\/(?!\/)[^`\r\n\\]+)`(?::([1-9]\d*)(?:-([1-9]\d*))?)?/gi

function externalFileChips(text: string) {
  const chips = []
  for (const match of text.matchAll(quotedFile)) {
    const [token, path, start, end] = match
    if (path.endsWith('/') || (start && !Number.isSafeInteger(Number(start)))
      || (end && (!Number.isSafeInteger(Number(end)) || Number(end) < Number(start)))) {
      continue
    }
    chips.push({
      kind: 'file' as const,
      externalFile: true,
      from: match.index,
      to: match.index + token.length,
      path,
      label: mentionBasename(path),
      lines: end ? `${start}–${end}` : start || null,
    })
  }
  return chips
}

interface DraftChip {
  kind: string
  from: number
  to: number
  label?: string
  path?: string
}

export function withExternalFileChips(text: string, chips: DraftChip[]) {
  const files = externalFileChips(text)
  if (!files.length)
    return chips
  // A quoted path can itself contain a space followed by an @mention.
  const merged = [
    ...chips.filter(chip => !files.some(file => chip.from < file.to && chip.to > file.from)),
    ...files,
  ].sort((a, b) => a.from - b.from)
  disambiguateMentionChipLabels(merged.filter((chip): chip is DraftChip & { label: string } => chip.label !== undefined))
  return merged
}
