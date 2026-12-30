import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { applyRelease, git, pin, refreshBadge, validateRelease, verifyPin } from './upstream.mjs'

const tag = 'v1.2.3'
const commit = 'a'.repeat(40)
const release = { tag_name: tag, target_commitish: commit, draft: false, prerelease: false, published_at: '2026-01-01T00:00:00Z' }
const refs = `${'b'.repeat(40)}\trefs/tags/${tag}\n${commit}\trefs/tags/${tag}^{}`

it('accepts peeled release tags and rejects drafts, prereleases, moved or malformed tags', () => {
  expect(validateRelease(release, tag, refs)).toEqual({ tag, commit })
  for (const override of [{ draft: true }, { prerelease: true }, { target_commitish: 'c'.repeat(40) }, { tag_name: '../main' }])
    expect(() => validateRelease({ ...release, ...override }, tag, refs)).toThrow()
  expect(() => validateRelease(release, tag, '')).toThrow()
})

it('updates only the badge, preserving other version text and CRLF', () => {
  const badge = readFileSync('README.zh-CN.md', 'utf8').split(/\r?\n/).find(line => line.startsWith('[![Kettu v'))
  const original = `v0.1.109\r\n${badge}\r\n`
  expect(refreshBadge(original, tag)).toBe(`v0.1.109\r\n[![Kettu v1.2.3](https://img.shields.io/badge/Kettu-v1.2.3-27864a)](https://github.com/KettuAI/Kettu/releases/tag/v1.2.3)\r\n`)
  expect(() => refreshBadge(original + original, tag)).toThrow()
})

it('restores the exact checkout, docs and generated files after failure, then applies a successful update', () => {
  const root = mkdtempSync(join(tmpdir(), 'kettu-update-test-'))
  const run = (...args) => git(root, ...args)
  const save = (name, value) => writeFileSync(join(root, name), value)
  const read = name => readFileSync(join(root, name), 'utf8')
  try {
    for (const path of ['upstream/kettu/node_modules', 'upstream/kettu/src/shared/node_modules', 'dist/web'])
      mkdirSync(join(root, path), { recursive: true })
    run('init', '-q', '-b', 'baseline')
    save('upstream/kettu/.gitignore', 'node_modules/\n')
    run('add', '.gitignore')
    const create = message => run('-c', 'user.email=test@example.com', '-c', 'user.name=test', '-c', 'commit.gpgsign=false', 'commit', '-qm', message, '--allow-empty')
    create('base')
    const before = run('rev-parse', 'HEAD')
    run('checkout', '-qb', 'candidate')
    create('next')
    const next = { tag, commit: run('rev-parse', 'HEAD') }
    run('checkout', '-q', 'baseline')
    const lock = JSON.stringify({ tag: 'v0.1.109', commit: before })
    save(pin, lock)
    const docs = ['README.md', 'README.zh-CN.md']
    for (const name of docs) save(name, readFileSync(name))
    const outputs = ['upstream/kettu/node_modules/foo', 'upstream/kettu/src/shared/node_modules/bar', 'dist/web/app.js', 'dist/index.cjs']
    for (const name of outputs) save(name, 'old')
    const build = () => {
      expect(run('rev-parse', 'HEAD')).toBe(next.commit)
      expect(JSON.parse(read(pin))).toEqual(next)
      for (const name of docs) expect(read(name)).toContain('Kettu v1.2.3')
      for (const path of ['upstream/kettu/node_modules', 'upstream/kettu/src/shared/node_modules', 'dist/web'])
        mkdirSync(join(root, path), { recursive: true })
      for (const name of outputs) save(name, 'new')
    }
    expect(() => applyRelease(root, next, () => {
      build()
      throw new Error('candidate failed')
    })).toThrow('candidate failed')
    expect(run('branch', '--show-current')).toBe('baseline')
    expect(read(pin)).toBe(lock)
    for (const name of docs) expect(read(name)).toBe(readFileSync(name, 'utf8'))
    for (const name of outputs) expect(read(name)).toBe('old')
    save('upstream/kettu/unsaved.txt', 'keep')
    expect(() => applyRelease(root, next, build)).toThrow(/子模块/)
    expect(read('upstream/kettu/unsaved.txt')).toBe('keep')
    rmSync(join(root, 'upstream/kettu/unsaved.txt'))
    applyRelease(root, next, build)
    for (const name of outputs) expect(read(name)).toBe('new')
    expect(run('rev-parse', 'HEAD')).toBe(next.commit)
  }
  finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
}, 30000)

it('checks the remote pin and checkout even when the selected tag has not changed', () => {
  const locked = { tag, commit }
  const verified = validateRelease(release, tag, refs)
  verifyPin(locked, verified, commit)
  expect(() => verifyPin(locked, verified, 'c'.repeat(40))).toThrow()
  expect(() => verifyPin(locked, { ...verified, commit: 'b'.repeat(40) }, commit)).toThrow()
  expect(() => verifyPin(locked, { ...verified, tag: 'v1.2.4' }, commit)).toThrow()
})
