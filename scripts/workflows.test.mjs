import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { it } from 'vitest'
import { parse } from 'yaml'

function workflow(name) {
  return parse(readFileSync(`.github/workflows/${name}.yml`, 'utf8'))
}

const ci = workflow('ci')
const release = workflow('release')
const upstream = workflow('upstream')
const expression = value => `\${{ ${value} }}`
const runs = job => job.steps.map(step => step.run).join('\n')
const action = (job, name) => job.steps.find(step => step.uses?.startsWith(`${name}@`))

it('runs master once, cancels only stale PRs and builds all three desktop platforms', () => {
  assert.deepEqual(Object.keys(ci.on).sort(), ['pull_request', 'workflow_call', 'workflow_dispatch', 'schedule'].sort())
  assert.deepEqual(release.on.push.branches, ['master'])
  assert.match(ci.concurrency.group, /pull_request.number \|\| github.run_id/)
  assert.equal(ci.concurrency['cancel-in-progress'], expression('github.event_name == \'pull_request\''))
  assert.deepEqual(Object.keys(ci.jobs).sort(), ['check', 'linux'])
  assert.equal(ci.jobs.linux['runs-on'], 'ubuntu-latest')
  assert.equal(ci.jobs.check['runs-on'], expression('matrix.os'))
  assert.match(ci.jobs.check.strategy.matrix.os, /schedule.*"macos-15".*"windows-latest","macos-15-intel"/)
  assert.match(ci.jobs.linux.if, /!= 'schedule'/)
  assert.equal(ci.jobs.check.strategy['fail-fast'], false)
  for (const workflow of [ci, release, upstream]) {
    assert.deepEqual(workflow.permissions, { contents: 'read' })
    for (const job of Object.values(workflow.jobs)) {
      if (!job.uses)
        assert(job['timeout-minutes'] > 0 && job['timeout-minutes'] <= 50)
    }
  }
  for (const job of Object.values(ci.jobs)) {
    assert.equal(job.needs, undefined)
    assert.equal(action(job, 'actions/download-artifact'), undefined)
    assert.equal(action(job, 'actions/checkout').with['fetch-depth'], 1)
    assert.equal(action(job, 'actions/setup-node').with.cache, 'pnpm')
    if (job === ci.jobs.linux) {
      assert.match(runs(job), /pnpm setup:upstream[\s\S]*pnpm verify/)
    }
    else {
      assert.match(runs(job), /--filter @kettu\/shared[\s\S]*pnpm verify:host/)
      assert.doesNotMatch(runs(job), /test:integration/)
    }
  }
})

it('tests the extracted Linux VSIX in both pairing orders before uploading it', () => {
  const { linux } = ci.jobs
  const upload = action(linux, 'actions/upload-artifact')
  assert.equal(upload.if, undefined)
  assert.match(upload.with.name, /github.run_attempt/)
  assert(!upload.with.overwrite)
  assert.equal(Object.values(ci.jobs).map(runs).join('\n').match(/pnpm ext:package/g).length, 1)
  assert.match(linux.steps.find(s => s.run === 'pnpm ext:package').if, /inputs.original == ''/)
  assert.match(runs(linux), /FETCH_HEAD\^\{commit\}[\s\S]*gh release download[\s\S]*sha256sum --check[\s\S]*pnpm check:vsix/)
  for (const key of ['artifact-id', 'sha256'])
    assert.equal(ci.on.workflow_call.outputs[key].value, expression(`jobs.linux.outputs.${key}`))
  const smoke = linux.steps.find(s => s.run?.includes('pnpm test:integration'))
  assert.equal(smoke.if, undefined)
  assert(!smoke['continue-on-error'])
  assert.equal(smoke.env.VSIX, expression('steps.digest.outputs.vsix'))
  assert.equal(smoke.env.SHA256, expression('steps.digest.outputs.sha256'))
  assert(linux.steps.indexOf(smoke) < linux.steps.indexOf(upload))
  assert.equal(upload.with.path, smoke.env.VSIX)
  assert.match(smoke.run, /export VSCODE_EXE=.*\/code[\s\S]*unzip -q "\$VSIX"[\s\S]*export KETTU_SMOKE_EXTENSION_PATH=.*\/extension"/)
  assert.match(smoke.run, /unset KETTU_SMOKE_EDITOR_FIRST\nxvfb-run -a pnpm test:integration\nKETTU_SMOKE_EDITOR_FIRST=1 xvfb-run -a pnpm test:integration\n.*\$SHA256.*\$VSIX.*sha256sum --check/)
})

it('gates changesets and release on complete CI and retries each market from the original', () => {
  const { detect, checks, version, marketplace } = release.jobs
  const publish = release.jobs.release
  assert.equal(detect.if, 'github.ref == \'refs/heads/master\'')
  assert(release.on.workflow_dispatch.inputs.commit.required)
  assert.equal(checks.uses, './.github/workflows/ci.yml')
  assert.equal(checks.with.original, expression('needs.detect.outputs.original'))
  assert.deepEqual(version.needs, ['detect', 'checks'])
  assert.match(version.if, /github.event_name == 'push'/)
  assert.match(version.steps.at(-3).run, /commits\/master/)
  assert.equal(action(version, 'changesets/action').if, 'steps.head.outputs.sha == github.sha')
  assert.deepEqual(publish.needs, ['detect', 'checks'])
  assert.match(publish.concurrency, /needs.detect.outputs.version/)
  assert.equal(action(publish, 'actions/download-artifact').with['artifact-ids'], expression('needs.checks.outputs.artifact-id'))
  assert.equal(publish.steps.at(-2).env.SHA256, expression('needs.checks.outputs.sha256'))
  assert.match(runs(publish), /RELEASE_SCRIPT" publish/)
  assert.deepEqual(Object.values(release.jobs).filter(j => j.permissions?.['id-token'] === 'write'), [marketplace])
  assert.match(runs(marketplace), /--oidc/)
  assert.match(runs(release.jobs['open-vsx']), /::notice::OVSX_PAT/)
  for (const job of [marketplace, release.jobs['open-vsx']]) {
    assert.equal(job.needs, 'release')
    assert.match(runs(job), /RELEASE_SCRIPT" download[\s\S]*pnpm check:vsix[\s\S]*--skip-duplicate/)
    assert.equal(job.steps.find(s => s.env?.SHA256).env.SHA256, expression('needs.release.outputs.sha256'))
    assert.doesNotMatch(runs(job), /ext:package|--clobber/)
  }
})

it('probes before installing, supports explicit tags and force, and schedules pinned ARM builds', () => {
  const arm = ci.jobs.check
  assert.match(runs(arm), /uname -m.*arm64[\s\S]*--check --tag.*\.kettu-release.json/)
  assert.equal(ci.on.schedule.length, 1)
  assert.equal(upstream.on.schedule.length, 1)
})

it('requires a single positive artifact ID before the release download', () => {
  const job = release.jobs.release
  const download = action(job, 'actions/download-artifact')
  const guard = job.steps[job.steps.indexOf(download) - 1]
  assert.equal(guard.env.ARTIFACT_ID, download.with['artifact-ids'])
  assert.equal(guard.shell, 'bash')
  assert.equal(guard.run, '[[ "$ARTIFACT_ID" =~ ^[1-9][0-9]*$ ]]')
})

it('pins actions, limits artifact retention and only publishes to configured markets', () => {
  for (const file of [ci, release, upstream]) {
    for (const job of Object.values(file.jobs)) {
      for (const step of job.steps ?? []) {
        if (step.uses)
          assert.match(step.uses, /@[a-f0-9]{40}$/)
        if (step.uses?.startsWith('actions/upload-artifact@')) {
          assert.equal(step.with['compression-level'], 0)
          assert.equal(step.with['retention-days'], 7)
          assert.equal(step.with['if-no-files-found'], 'error')
        }
      }
    }
  }
  const open = release.jobs['open-vsx']
  assert.equal(open.steps.at(-1).if, 'steps.auth.outputs.enabled')
  assert.equal(open.steps[0].id, 'auth')
  assert.equal(ci.jobs.check.steps.find(step => step.run === 'pnpm verify:host').if, `inputs.original == ''`)
  assert(ci.jobs.check.steps.some(step => step.if === `inputs.original != ''` && step.run.includes('pnpm test')))
})

it('skips dependency setup until a changed or forced stable release is selected', () => {
  const { probe, compatibility } = upstream.jobs
  assert.equal(upstream.on.workflow_dispatch.inputs.tag.type, 'string')
  assert.equal(upstream.on.workflow_dispatch.inputs.force.default, false)
  assert.equal(probe.steps[0].with.submodules, undefined)
  assert.match(probe.steps.at(-1).run, /--tag "\$TAG"/)
  assert.equal(compatibility.needs, 'probe')
  assert.equal(compatibility.if, 'needs.probe.outputs.changed == \'true\' || inputs.force')
  const candidate = compatibility.steps.find(step => step.run?.includes('upstream:update'))
  assert.match(candidate.run, /--tag "\$TAG" --package/)
  assert.match(candidate.env.TAG, /needs.probe.outputs.tag/)
  assert.match(compatibility.steps.at(-1).uses, /^actions\/upload-artifact@/)
})
