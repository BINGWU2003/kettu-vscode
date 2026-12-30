import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { it } from 'vitest'
import { detect, isVersionBump, isVersionPR, original, publish, releaseNotes, validateOriginal } from './release.mjs'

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
    base: { ref: 'master', repo: { full_name: repo } },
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
  const pin = { tag: 'v0.1.108', commit: '12345678abcdef'.padEnd(40, '0') }
  const log = '# kettu-vscode\r\n## 0.1.0\r\n### Minor Changes\r\n- Chat\r\n## 0.0.1\r\n- Old'
  const notes = releaseNotes(log, current.version, pin)
  assert.match(notes, /Chat/)
  assert.match(notes, /Kettu Web v0\.1\.108/)
  assert.match(notes, /commit\/12345678abcdef/)
  assert.doesNotMatch(notes, /Old/)
  assert.throws(() => releaseNotes(log, '0.0.1', pin))
  assert.throws(() => releaseNotes('## 0.1.0\n', current.version, pin))
})

const repo = 'BINGWU2003/kettu-vscode'
const sha = 'a'.repeat(40)
const pin = { tag: 'v0.2.0', commit: 'c'.repeat(40) }
const bytes = 'the original VSIX'
const hash = createHash('sha256').update(bytes).digest('hex')
const changelog = '## 0.1.0\n### Patch Changes\n- A fix'
const release = {
  tag_name: 'v0.1.0',
  target_commitish: sha,
  draft: false,
  prerelease: false,
  published_at: '2026-01-01T00:00:00Z',
  body: `Notes\r\nSHA256: ${hash}\r\n`,
  assets: [{ name: 'kettu-vscode-0.1.0.vsix', state: 'uploaded', digest: `sha256:${hash}` }],
}

it('rejects mismatched tags, incomplete releases and ambiguous or inconsistent digests', () => {
  const validate = changes => validateOriginal({ ...release, ...changes }, current.version, sha, sha)
  assert.equal(validate({}), hash)
  assert.throws(() => validateOriginal(release, current.version, sha, 'b'.repeat(40)))
  for (const change of [
    { target_commitish: 'master' },
    { draft: true },
    { prerelease: true },
    { tag_name: 'v0.2.0' },
    { published_at: null },
    { body: '' },
    { body: 'SHA256: bad' },
    { body: release.body.repeat(2) },
    { assets: [] },
    { assets: [{ ...release.assets[0], digest: 'wrong' }] },
  ]) {
    assert.throws(() => validate(change))
  }
})

it('applies all merge checks to both push and manual recovery, reading the historical commit', async () => {
  const pr = {
    base: { ref: 'master', repo: { full_name: repo } },
    head: { ref: 'changeset-release/master', repo: { full_name: repo } },
    merged_at: '2026-12-26',
    merge_commit_sha: sha,
  }
  const before = JSON.stringify({ ...current, version: '0.0.9' })
  for (const manual of [false, true]) {
    const env = {
      GITHUB_EVENT_NAME: manual ? 'workflow_dispatch' : 'push',
      GITHUB_REF: 'refs/heads/master',
      RELEASE_COMMIT: manual ? sha : '',
      GITHUB_SHA: manual ? 'e'.repeat(40) : sha,
      GITHUB_REPOSITORY: repo,
      BEFORE: 'previous',
    }
    const commands = {
      [`git merge-base --is-ancestor ${sha} ${env.GITHUB_SHA}`]: '',
      'git show previous:package.json': before,
      [`git show ${sha}^1:package.json`]: before,
      [`git show ${sha}:package.json`]: JSON.stringify(current),
      [`git show ${sha}:CHANGELOG.md`]: changelog,
      [`git show ${sha}:.kettu-release.json`]: JSON.stringify(pin),
      [`git rev-parse ${sha}:upstream/kettu`]: pin.commit,
      [`git ls-tree -rz --name-only ${sha} .changeset`]: '.changeset/README.md',
      [`gh api repos/${repo}/commits/${sha}/pulls`]: JSON.stringify([pr]),
    }
    const exec = (...args) => {
      const output = commands[args.join(' ')]
      assert.notEqual(output, undefined)
      return output
    }
    const check = () => detect(env, exec, () => hash)
    assert.deepEqual(await check(), { version: current.version, commit: sha, original: hash })
    if (manual) {
      await assert.rejects(detect(env, exec, () => ''), /existing Release/)
      await assert.rejects(detect({ ...env, RELEASE_COMMIT: current.version }, exec, () => hash))
    }
    else {
      assert.equal((await detect(env, exec, () => '')).original, '')
    }
    await assert.rejects(detect({ ...env, GITHUB_REF: 'refs/heads/fork' }, exec, () => hash))
    for (const [command, bad] of [
      [`gh api repos/${repo}/commits/${sha}/pulls`, '[]'],
      [`git ls-tree -rz --name-only ${sha} .changeset`, '.changeset/README.md\0.changeset/pending.md\0'],
      [`git show ${sha}^1:package.json`, JSON.stringify(current)],
      [`git rev-parse ${sha}:upstream/kettu`, sha],
      [`git show ${sha}:CHANGELOG.md`, '## 0.1.0\n### Patch Changes\n'],
    ]) {
      const saved = commands[command]
      commands[command] = bad
      await assert.rejects(check())
      commands[command] = saved
    }
  }
})

it('creates once and reuses verified bytes across reruns and market retries without overwriting', async () => {
  const env = { GITHUB_EVENT_NAME: 'push', COMMIT: sha, SHA256: hash, VERSION: current.version, ORIGINAL: '' }
  const file = 'kettu-vscode-0.1.0.vsix'
  const files = {
    'package.json': JSON.stringify(current),
    '.kettu-release.json': JSON.stringify(pin),
    'CHANGELOG.md': changelog,
    [file]: bytes,
  }
  let recorded = ''
  let downloaded = bytes
  let creates = 0
  const io = {
    lookup: () => recorded,
    read: name => files[name],
    write: (name, body) => { files[name] = body },
    exec(...args) {
      if (args.join(' ') === 'git rev-parse HEAD')
        return sha
      if (args[2] === 'create') {
        creates++
        assert.deepEqual(args, ['gh', 'release', 'create', 'v0.1.0', file, '--target', sha, '--title', 'v0.1.0', '--notes-file', 'notes.md'])
        assert(files['notes.md'].endsWith(`\nSHA256: ${hash}\n`))
        recorded = hash
        return
      }
      assert.equal(args[2], 'download')
      files[`${args.at(-1)}/${file}`] = downloaded
    },
  }
  const manual = { ...env, GITHUB_EVENT_NAME: 'workflow_dispatch', ORIGINAL: hash }
  await assert.rejects(publish('publish', manual, io))
  await assert.rejects(publish('download', env, io))
  await assert.rejects(publish('publish', { ...env, ORIGINAL: hash }, io))
  assert.equal(creates, 0)
  assert.equal(await publish('publish', env, io), file)
  await publish('publish', env, io)
  await publish('publish', manual, io)
  await publish('download', env, io)
  files[file] = 'rebuilt'
  await assert.rejects(publish('publish', env, io), /mismatch/)
  files[file] = bytes
  downloaded = 'tampered'
  await assert.rejects(publish('publish', manual, io), /mismatch/)
  await assert.rejects(publish('download', env, io), /mismatch/)
  recorded = '0'.repeat(64)
  await assert.rejects(publish('publish', env, io), /digest differs/)
  assert.equal(creates, 1)
})

it('blocks creation when a subsequent page contains a draft or cannot be read', async () => {
  const lookup = last => original(current.version, sha, () => '', async (path) => {
    if (path === 'releases/tags/v0.1.0')
      return new Response(null, { status: 404 })
    if (path === 'releases?per_page=100&page=1')
      return Response.json(Array.from({ length: 100 }, () => ({ tag_name: 'v0.0.9' })))
    assert.equal(path, 'releases?per_page=100&page=2')
    return last
  })
  assert.equal(await lookup(Response.json([])), '')
  await assert.rejects(lookup(Response.json([{ ...release, draft: true }])), /draft/)
  await assert.rejects(lookup(new Response(null, { status: 403 })), /403/)
})
