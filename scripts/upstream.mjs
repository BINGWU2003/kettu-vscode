import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const stable = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/
export const pin = '.kettu-release.json'
export const remote = 'https://github.com/KettuAI/Kettu.git'

export function git(root, ...args) {
  return execFileSync('git', args, { cwd: join(root, 'upstream/kettu'), encoding: 'utf8', timeout: 120000 }).trim()
}

export function validateRelease(release, tag, refs) {
  const ref = `refs/tags/${tag}`
  const entries = refs.split(/\r?\n/).map(line => line.split('\t'))
  const commit = (entries.find(([, r]) => r === `${ref}^{}`) ?? entries.find(([, r]) => r === ref))?.[0]
  if (!stable.test(tag) || release.tag_name !== tag || release.draft !== false || release.prerelease !== false
    || !Number.isFinite(Date.parse(release.published_at)) || !/^[0-9a-f]{40}$/.test(commit)
    || release.target_commitish !== commit) {
    throw new Error(`无法确认 Kettu 正式 Release 与 Git 标签一致：${tag}`)
  }
  return { tag, commit }
}

export function verifyPin(current, verified, head) {
  if (verified.tag !== current.tag || verified.commit !== current.commit || head !== current.commit)
    throw new Error('当前版本锁与远端 Release 或子模块不一致')
}

export function refreshBadge(text, tag) {
  const badge = /^\[!\[Kettu v\d+\.\d+\.\d+\]\(https:\/\/img\.shields\.io\/badge\/Kettu-v\d+\.\d+\.\d+-27864a\)\]\(https:\/\/github\.com\/KettuAI\/Kettu\/releases\/tag\/v\d+\.\d+\.\d+\)$/gm
  if (!stable.test(tag) || text.match(badge)?.length !== 1)
    throw new Error('README 缺少唯一的 Kettu 版本徽章')
  return text.replace(badge, line => line.replaceAll(/v\d+\.\d+\.\d+/g, tag))
}

// Preserve exact bytes, the original Git branch (if attached), ignored dependencies
// and generated outputs. Never reset the parent checkout or touch its staging area.
export function applyRelease(root, next, verify) {
  const files = [pin, 'README.md', 'README.zh-CN.md']
  const original = files.map(name => readFileSync(join(root, name), 'utf8'))
  const current = JSON.parse(original[0])
  const badges = original.slice(1).map(text => refreshBadge(text, next.tag))
  const head = git(root, 'rev-parse', 'HEAD')
  const branch = git(root, 'rev-parse', '--abbrev-ref', 'HEAD')
  if (current.commit !== head || git(root, 'status', '--porcelain', '--untracked-files=all'))
    throw new Error('上游子模块有未提交修改或与版本锁不一致，未执行升级')
  if (!/^[0-9a-f]{40}$/.test(next.commit) || git(root, 'rev-parse', `${next.commit}^{commit}`) !== next.commit)
    throw new Error('候选提交不可用')

  const temp = join(root, 'temp')
  mkdirSync(temp, { recursive: true })
  const backup = mkdtempSync(join(temp, 'upstream-'))
  const generated = ['upstream/kettu/node_modules', 'upstream/kettu/src/shared/node_modules', 'dist/index.cjs', 'dist/web']
  const saved = []
  let switched = false
  try {
    for (const [i, name] of generated.entries()) {
      const path = join(root, name)
      const previous = join(backup, String(i))
      if (existsSync(path))
        renameSync(path, previous)
      saved.push({ path, previous })
    }
    git(root, 'checkout', '--quiet', '--detach', next.commit)
    switched = true
    const updated = [`${JSON.stringify(next, null, 2)}\n`, ...badges]
    files.forEach((name, i) => writeFileSync(join(root, name), updated[i]))
    verify()
  }
  catch (error) {
    try {
      if (switched) {
        files.forEach((name, i) => writeFileSync(join(root, name), original[i]))
        git(root, 'checkout', '--quiet', ...(branch === 'HEAD' ? ['--detach', head] : [branch]))
      }
      for (const [index, { path, previous }] of saved.entries()) {
        if (existsSync(path))
          renameSync(path, join(backup, `failed-${index}`))
        if (existsSync(previous))
          renameSync(previous, path)
      }
    }
    catch (restoreError) {
      throw new AggregateError([error, restoreError], `恢复未完成，请保留备份 ${backup}：${restoreError.message}`)
    }
    rmSync(backup, { recursive: true, force: true, maxRetries: 3 })
    throw error
  }
  rmSync(backup, { recursive: true, force: true, maxRetries: 3 })
}
