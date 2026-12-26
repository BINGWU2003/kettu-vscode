import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, readdirSync, readFileSync } from 'node:fs'
import process from 'node:process'

function run(command, ...args) {
  return execFileSync(command, args, { encoding: 'utf8' }).trim()
}

export function isVersionBump(previous, current) {
  if (previous.name !== current.name || previous.version === current.version)
    return false

  const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
  assert.match(current.version, stable)
  assert.match(previous.version, stable)
  const before = previous.version.split('.').map(Number)
  const after = current.version.split('.').map(Number)
  const changed = after.findIndex((n, index) => n !== before[index])
  assert(after[changed] > before[changed], 'Refusing a version rollback')
  return true
}

export function isVersionPR(pr, repository, sha) {
  return pr.merged_at && pr.merge_commit_sha === sha
    && pr.base.ref === 'master' && pr.head.ref === 'changeset-release/master'
    && pr.head.repo?.full_name === repository
}

export function releaseNotes(changelog, version, pin) {
  const [latest] = changelog.replaceAll('\r\n', '\n').split(/^## /m).slice(1)
  assert(latest?.startsWith(`${version}\n`) && latest.slice(version.length).trim(), 'Expected current version first in CHANGELOG.md')
  const repo = 'https://github.com/KettuAI/Kettu'
  return `## ${latest.trim()}\n\nExtension v${version} · [Kettu Web ${pin.tag}](${repo}/releases/tag/${pin.tag}) · [${pin.commit.slice(0, 8)}](${repo}/commit/${pin.commit}) · Stable\n`
}

function detect() {
  const { BEFORE, GITHUB_OUTPUT, GITHUB_REPOSITORY, GITHUB_SHA } = process.env
  if (!BEFORE || /^0+$/.test(BEFORE))
    return
  const previous = JSON.parse(run('git', 'show', `${BEFORE}:package.json`))
  const current = JSON.parse(readFileSync('package.json', 'utf8'))
  if (!isVersionBump(previous, current))
    return

  const pulls = JSON.parse(run('gh', 'api', `repos/${GITHUB_REPOSITORY}/commits/${GITHUB_SHA}/pulls`))
  assert(pulls.some(pr => isVersionPR(pr, GITHUB_REPOSITORY, GITHUB_SHA)), 'Only a merged Changesets version PR may change the version')
  const pending = readdirSync('.changeset').filter(name => name.endsWith('.md') && name !== 'README.md')
  assert.deepEqual(pending, [], 'Unconsumed changesets on the release commit')
  appendFileSync(GITHUB_OUTPUT, `version=${current.version}\n`)
}

if (import.meta.main) {
  if (process.argv[2] === 'notes') {
    const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
    const pin = JSON.parse(readFileSync('.kettu-release.json', 'utf8'))
    process.stdout.write(releaseNotes(readFileSync('CHANGELOG.md', 'utf8'), version, pin))
  }
  else {
    detect()
  }
}
