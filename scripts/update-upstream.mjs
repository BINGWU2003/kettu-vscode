import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import process from 'node:process'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { applyRelease, git, pin, remote, stable, validateRelease, verifyPin } from './upstream.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const current = JSON.parse(readFileSync(new URL(`../${pin}`, import.meta.url), 'utf8'))

async function github(endpoint) {
  const path = `repos/KettuAI/Kettu/releases${endpoint}`
  const headers = { 'User-Agent': 'kettu-vscode' }
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
  if (token)
    headers.Authorization = `Bearer ${token}`
  const response = await fetch(`https://api.github.com/${path}`, { headers, signal: AbortSignal.timeout(30000) })
  if (response.ok)
    return response.json()
  if (!token && (response.status === 403 || response.status === 429)) {
    try {
      return JSON.parse(execFileSync('gh', ['api', '--hostname', 'github.com', path], { encoding: 'utf8', timeout: 30000, maxBuffer: 16 * 1024 * 1024 }))
    }
    catch {
      throw new Error('GitHub API 请求受限，请登录 gh 或配置 GH_TOKEN 后重试')
    }
  }
  throw new Error(`GitHub ${response.status} ${path}`)
}

async function resolveRelease(tag) {
  if (!stable.test(tag))
    throw new Error('仅支持 vX.Y.Z 正式版标签')
  const release = await github(`/tags/${tag}`)
  const ref = `refs/tags/${tag}`
  return validateRelease(release, tag, git(root, 'ls-remote', '--exit-code', remote, ref, `${ref}^{}`))
}

function verify(packageVsix) {
  const env = { ...process.env }
  delete env.GH_TOKEN
  delete env.GITHUB_TOKEN
  function pnpm(...args) {
    const options = { cwd: root, stdio: 'inherit', env }
    if (process.env.npm_execpath)
      execFileSync(process.execPath, [process.env.npm_execpath, ...args], options)
    else
      execFileSync('pnpm', args, { ...options, shell: process.platform === 'win32' })
  }
  pnpm('--dir', 'upstream/kettu', 'install', '--ignore-scripts', '--frozen-lockfile')
  pnpm('typecheck')
  pnpm('lint')
  pnpm('test')
  pnpm(packageVsix ? 'ext:package' : 'build')
}

async function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter(arg => arg !== '--'),
    options: { probe: { type: 'boolean' }, package: { type: 'boolean' }, check: { type: 'boolean' }, tag: { type: 'string' }, latest: { type: 'boolean' } },
  })
  if (values.tag !== undefined && (values.latest || !stable.test(values.tag)))
    throw new Error('请单独指定 --tag vX.Y.Z 或 --latest')
  const verified = await resolveRelease(current.tag)
  const head = values.probe
    ? execFileSync('git', ['rev-parse', 'HEAD:upstream/kettu'], { cwd: root, encoding: 'utf8' }).trim()
    : git(root, 'rev-parse', 'HEAD')
  verifyPin(current, verified, head)
  console.log(`当前版本 ${current.tag} (${current.commit.slice(0, 8)})`)
  let tag = values.tag
  if (values.latest || (values.probe && !tag)) {
    tag = (await github('/latest')).tag_name
    if (!stable.test(tag))
      throw new Error('最新正式 Release 缺少有效标签')
  }
  if (!tag) {
    const list = (await github('?per_page=50')).filter(r => !r.draft && !r.prerelease && stable.test(r.tag_name)).slice(0, 20)
    list.forEach((r, i) => console.log(`${i + 1}. ${r.tag_name}  ${r.published_at.slice(0, 10)}`))
    if (values.check)
      return
    if (!process.stdin.isTTY)
      throw new Error('非交互模式请指定 --tag 或 --latest')
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    try {
      const choice = await rl.question('选择版本序号（回车取消）：')
      if (!choice.trim())
        return
      tag = list[Number(choice) - 1]?.tag_name
      if (!tag)
        throw new Error('无效的版本序号')
      if ((await rl.question(`切换到 ${tag} 并运行检查？[y/N] `)).trim().toLowerCase() !== 'y')
        return
    }
    finally {
      rl.close()
    }
  }
  const next = tag === current.tag ? verified : await resolveRelease(tag)
  console.log(`候选版本 ${next.tag} (${next.commit})`)
  if (values.check || values.probe) {
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `Verified ${current.tag} (${current.commit}), selected ${next.tag}\n`)
    if (process.env.GITHUB_OUTPUT)
      appendFileSync(process.env.GITHUB_OUTPUT, `tag=${next.tag}\nchanged=${next.tag !== current.tag}\n`)
    return
  }
  if (next.tag === current.tag) {
    if (git(root, 'rev-parse', 'HEAD') !== current.commit || git(root, 'status', '--porcelain'))
      throw new Error('上游子模块有未提交修改或与版本锁不一致，未执行检查')
    verify(values.package)
    return
  }
  git(root, 'fetch', '--depth=1', '--no-tags', remote, `refs/tags/${tag}`)
  if (git(root, 'rev-parse', 'FETCH_HEAD^{commit}') !== next.commit)
    throw new Error('下载期间标签指向已变化')
  applyRelease(root, next, () => verify(values.package))
  console.log('检查通过。请核对许可与 Web 适配，运行桌面烟测，并将子模块指针、版本锁与双语徽章一起提交。')
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
