import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import process from 'node:process'

const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const commit = /^[0-9a-f]{40}$/
const digest = /^[0-9a-f]{64}$/

function run(command, ...args) {
  return execFileSync(command, args, { encoding: 'utf8', timeout: 120000, maxBuffer: 16 * 1024 * 1024 }).trim()
}

export function isVersionBump(previous, current) {
  if (previous.name !== current.name || previous.version === current.version)
    return false

  assert.match(current.version, stable)
  assert.match(previous.version, stable)
  const before = previous.version.split('.').map(BigInt)
  const after = current.version.split('.').map(BigInt)
  const changed = after.findIndex((n, index) => n !== before[index])
  assert(after[changed] > before[changed], 'Refusing a version rollback')
  return true
}

export function isVersionPR(pr, repository, sha) {
  return pr.merged_at && pr.merge_commit_sha === sha
    && pr.base.ref === 'master' && pr.head.ref === 'changeset-release/master'
    && pr.base.repo?.full_name === repository && pr.head.repo?.full_name === repository
}

export function releaseNotes(changelog, version, pin) {
  assert.match(version, stable)
  assert.match(pin.tag, /^v\d+\.\d+\.\d+$/)
  assert.match(pin.tag.slice(1), stable)
  assert.match(pin.commit, commit)
  const [latest] = changelog.replaceAll('\r\n', '\n').split(/^## /m).slice(1)
  assert(latest?.startsWith(`${version}\n`) && latest.slice(version.length).replace(/^#+ .*$/gm, '').trim(), 'Expected current version first in CHANGELOG.md')
  assert(!/^SHA256:/m.test(latest), 'Reserved digest line in CHANGELOG.md')
  const repo = 'https://github.com/KettuAI/Kettu'
  return `## ${latest.trim()}\n\nExtension v${version} · [Kettu Web ${pin.tag}](${repo}/releases/tag/${pin.tag}) · [${pin.commit.slice(0, 8)}](${repo}/commit/${pin.commit}) · Stable\n`
}

export function validateOriginal(release, version, sha, tagCommit) {
  assert.equal(tagCommit, sha, 'Release tag moved or missing')
  assert.equal(release.tag_name, `v${version}`)
  assert.equal(release.target_commitish, sha, 'Release targets another commit')
  assert.equal(release.draft, false)
  assert.equal(release.prerelease, false)
  assert(Number.isFinite(Date.parse(release.published_at)), 'Release is not published')
  const lines = release.body.split(/\r?\n/).filter(line => line.startsWith('SHA256:'))
  assert.equal(lines.length, 1, 'Expected one SHA256 line')
  const hash = lines[0].match(/^SHA256: ([0-9a-f]{64})$/)?.[1]
  assert(hash, 'Invalid SHA256')
  const assets = release.assets.filter(asset => asset.name === `kettu-vscode-${version}.vsix`)
  assert.equal(assets.length, 1, 'Expected one original VSIX')
  assert.equal(assets[0].state, 'uploaded')
  if (assets[0].digest != null)
    assert.equal(assets[0].digest, `sha256:${hash}`)
  return hash
}

function request(path) {
  return fetch(`${process.env.GITHUB_API_URL}/repos/${process.env.GITHUB_REPOSITORY}/${path}`, {
    headers: { Authorization: `Bearer ${process.env.GH_TOKEN}` },
    signal: AbortSignal.timeout(30000),
  })
}

export async function original(version, sha, exec = run, get = request) {
  const tag = `v${version}`
  const ref = `refs/tags/${tag}`
  const refs = exec('git', 'ls-remote', 'origin', ref, `${ref}^{}`)
  const entries = refs.split('\n').map(line => line.split('\t'))
  const tagCommit = (entries.find(([, r]) => r === `${ref}^{}`) ?? entries.find(([, r]) => r === ref))?.[0]
  const response = await get(`releases/tags/${tag}`)
  if (!refs && response.status === 404) {
    // The write job can see drafts omitted from the public tag endpoint.
    for (let page = 1; ; page++) {
      const list = await get(`releases?per_page=100&page=${page}`)
      assert(list.ok, `Cannot list Releases (HTTP ${list.status})`)
      const releases = await list.json()
      assert(!releases.some(item => item.tag_name === tag), 'Conflicting release or draft')
      if (releases.length < 100)
        return ''
    }
  }
  assert(response.ok, `Cannot validate Release (HTTP ${response.status})`)
  return validateOriginal(await response.json(), version, sha, tagCommit)
}

export async function detect(env, exec = run, lookup = original) {
  const { BEFORE, GITHUB_REPOSITORY: repo, GITHUB_SHA: head, REQUESTED_VERSION: requested } = env
  assert.equal(env.GITHUB_REF, 'refs/heads/master')
  const manual = env.GITHUB_EVENT_NAME === 'workflow_dispatch'
  let sha = head
  if (manual) {
    assert.match(requested, stable)
    sha = exec('git', 'rev-parse', `refs/tags/v${requested}^{commit}`)
    assert.match(sha, commit)
    exec('git', 'merge-base', '--is-ancestor', sha, head)
  }
  const show = path => exec('git', 'show', `${sha}:${path}`)
  const current = JSON.parse(show('package.json'))
  const ordinary = { commit: sha, version: '', original: '' }
  if (!manual) {
    if (/^0+$/.test(BEFORE) || !isVersionBump(JSON.parse(exec('git', 'show', `${BEFORE}:package.json`)), current))
      return ordinary
  }
  assert.equal(current.name, 'kettu-vscode')
  assert(isVersionBump(JSON.parse(exec('git', 'show', `${sha}^1:package.json`)), current), 'Expected version bump on the merge itself')
  if (manual)
    assert.equal(current.version, requested)
  const pulls = JSON.parse(exec('gh', 'api', `repos/${repo}/commits/${sha}/pulls`))
  assert(pulls.some(pr => isVersionPR(pr, repo, sha)), 'Only a merged Changesets version PR may change the version')
  const files = exec('git', 'ls-tree', '-rz', '--name-only', sha, '.changeset').split('\0')
  const pending = files.filter(name => name !== '.changeset/README.md' && /(?:\.md|\/changes\.json)$/.test(name))
  assert.deepEqual(pending, [], 'Unconsumed changesets on the release commit')
  const pin = JSON.parse(show('.kettu-release.json'))
  assert.equal(exec('git', 'rev-parse', `${sha}:upstream/kettu`), pin.commit)
  releaseNotes(show('CHANGELOG.md'), current.version, pin)
  const hash = await lookup(current.version, sha)
  assert(!manual || hash, 'Manual recovery requires an existing Release')
  return { commit: sha, version: current.version, original: hash }
}

export function verifyBytes(bytes, expected) {
  assert.match(expected, digest)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, 'VSIX SHA256 mismatch')
}

export async function publish(mode, env, { exec = run, lookup = original, read = readFileSync, write = writeFileSync } = {}) {
  const { VERSION: version, COMMIT: sha, SHA256: hash } = env
  assert.match(version, stable)
  assert.match(sha, commit)
  assert.match(hash, digest)
  assert.equal(exec('git', 'rev-parse', 'HEAD'), sha)
  assert.equal(JSON.parse(read('package.json', 'utf8')).version, version)
  const tag = `v${version}`
  const file = `kettu-vscode-${version}.vsix`
  const market = mode === 'download'
  if (!market)
    verifyBytes(read(file), hash)
  let recorded = await lookup(version, sha)
  if (!recorded) {
    assert(!market && env.GITHUB_EVENT_NAME === 'push' && env.ORIGINAL_SHA256 === '', 'Refusing to recreate a missing Release')
    const notes = releaseNotes(read('CHANGELOG.md', 'utf8'), version, JSON.parse(read('.kettu-release.json', 'utf8')))
    write('notes.md', `${notes}\nSHA256: ${hash}\n`)
    exec('gh', 'release', 'create', tag, file, '--target', sha, '--title', tag, '--notes-file', 'notes.md')
    recorded = await lookup(version, sha)
  }
  assert.equal(recorded, hash, 'Release digest differs from tested VSIX')
  if (env.ORIGINAL_SHA256)
    assert.equal(recorded, env.ORIGINAL_SHA256)
  const dir = market ? '.' : 'original'
  exec('gh', 'release', 'download', tag, '--pattern', file, '--dir', dir)
  verifyBytes(read(`${dir}/${file}`), hash)
  return file
}

if (import.meta.main) {
  const mode = process.argv[2]
  if (mode === 'notes') {
    const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
    const pin = JSON.parse(readFileSync('.kettu-release.json', 'utf8'))
    process.stdout.write(releaseNotes(readFileSync('CHANGELOG.md', 'utf8'), version, pin))
  }
  else if (mode === 'publish' || mode === 'download') {
    const file = await publish(mode, process.env)
    appendFileSync(process.env.GITHUB_ENV, `VSIX=${file}\n`)
  }
  else {
    const result = await detect(process.env)
    for (const [key, value] of Object.entries(result))
      appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`)
  }
}
