import assert from 'node:assert/strict'
import { it } from 'vitest'
import { isVersionBump, isVersionPR, releaseNotes } from './release.mjs'

const current = { name: 'kettu-vscode', version: '0.1.0' }

it('the template import and regular commits do not publish', () => {
  assert.equal(isVersionBump({ name: 'ext-name', version: '0.0.0' }, current), false)
  assert.equal(isVersionBump(current, current), false)
})

it('only increasing stable versions are accepted', () => {
  assert(isVersionBump({ ...current, version: '0.0.1' }, current))
  assert(isVersionBump({ ...current, version: '0.9.0' }, { ...current, version: '0.10.0' }))
  for (const version of ['0.0.9', '0.2.0-beta', '0.02.0'])
    assert.throws(() => isVersionBump(current, { ...current, version }))
})

it('only the exact merge of the local version branch qualifies', () => {
  const repo = 'BINGWU2003/kettu-vscode'
  const pr = {
    base: { ref: 'master' },
    head: { ref: 'changeset-release/master', repo: { full_name: repo } },
    merged_at: '2026-12-26',
    merge_commit_sha: 'abc',
  }
  assert(isVersionPR(pr, repo, 'abc'))
  assert(!isVersionPR(pr, repo, 'old'))
  assert(!isVersionPR(pr, 'fork/kettu-vscode', 'abc'))
  assert(!isVersionPR({ ...pr, merged_at: null }, repo, 'abc'))
  assert(!isVersionPR({ ...pr, head: { ...pr.head, ref: 'feature' } }, repo, 'abc'))
})

it('notes include only the latest release and pinned upstream', () => {
  const pin = { tag: 'v0.1.108', commit: '12345678abcdef' }
  const log = '# kettu-vscode\r\n## 0.1.0\r\n### Minor Changes\r\n- Chat\r\n## 0.0.1\r\n- Old'
  const notes = releaseNotes(log, current.version, pin)
  assert.match(notes, /Chat/)
  assert.match(notes, /Kettu Web v0\.1\.108/)
  assert.match(notes, /commit\/12345678abcdef/)
  assert.doesNotMatch(notes, /Old/)
  assert.throws(() => releaseNotes(log, '0.0.1', pin))
  assert.throws(() => releaseNotes('## 0.1.0\n', current.version, pin))
})
