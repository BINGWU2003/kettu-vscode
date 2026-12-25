const fs = require('node:fs')
const { createRequire } = require('node:module')
const path = require('node:path')
const process = require('node:process')
const { setTimeout: delay } = require('node:timers/promises')
const vscode = require('vscode')

const { chromium } = createRequire(path.resolve(__dirname, '../upstream/kettu/package.json'))('playwright-core')

exports.run = async function () {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.KETTU_SMOKE_PORT}`)
  const page = browser.contexts()[0].pages()[0]
  const errors = []
  page.on('pageerror', error => errors.push(error.message.slice(0, 300)))
  page.on('console', (msg) => {
    if (msg.type() === 'error')
      console.log('Browser error:', msg.text().slice(0, 240))
  })
  let frame
  async function waitForView(matches) {
    for (let i = 0; i < 130; i++) {
      for (const f of page.frames().filter(f => f.url().startsWith('vscode-webview:') && !f.isDetached())) {
        if (await matches(f).catch(() => false))
          return f
      }
      await delay(150)
    }
    throw new Error('Kettu Webview did not reach the expected state')
  }
  const channel = f => f.locator('html').getAttribute('data-channel', { timeout: 400 })
  const paired = f => f.evaluate(() => Boolean(document.documentElement.dataset.channel && document.body.textContent.includes('VSCodeSmoke')))
  try {
    await vscode.commands.executeCommand('kettu.editor')
    const initialEditor = await waitForView(f => f.locator('#pairing-link').isVisible())
    await vscode.commands.executeCommand('kettu.open')
    const initialSidebar = await waitForView(async f => f !== initialEditor && await f.locator('#pairing-link').isVisible())
    frame = process.env.KETTU_SMOKE_EDITOR_FIRST ? initialEditor : initialSidebar
    const originalEditorChannel = await channel(initialEditor)
    const field = frame.locator('#pairing-link')
    await field.waitFor({ timeout: 20000 })
    const file = path.join(process.env.KETTU_SMOKE_DIR, 'pair')
    await field.fill(fs.readFileSync(file, 'utf8'))
    fs.unlinkSync(file)
    await field.press('Enter')
    console.log('Pairing submitted')
    const first = frame
    await frame.waitForFunction(() => document.body.textContent.includes('VSCodeSmoke'), undefined, { timeout: 16000 })
    const second = await waitForView(async f => f !== first && await paired(f))
    frame = first === initialSidebar ? second : first
    if (first === initialSidebar && await channel(frame) === originalEditorChannel)
      throw new Error('Waiting editor did not switch to the approved device')
    console.log('The already open second view connected automatically')
    await frame.getByText('VSCodeSmoke', { exact: true }).filter({ visible: true }).first().click({ timeout: 20000 })
    console.log('Opened pre-existing session')
    const input = frame.locator('[contenteditable=true]:visible').last()
    await input.click({ timeout: 10000 })
    await input.pressSequentially('hello')
    await input.press('Enter')
    await frame.getByText('Read the clock once per request.', { exact: false }).first().waitFor({ timeout: 20000 })
    await frame.getByText('the flake is gone', { exact: false }).first().waitFor({ timeout: 20000 })
    console.log('Streamed fake-agent reply rendered')
    const tokens = await Promise.all([channel(first), channel(second)])
    await vscode.commands.executeCommand('kettu.reload')
    const restored = async f => await paired(f) && !tokens.includes(await channel(f))
    const other = await waitForView(restored)
    frame = await waitForView(async f => f !== other && await restored(f))
    console.log('Recovered both session lists without pairing again')
    const projects = await Promise.all([other, frame].map(f => f.evaluate(async () => {
      const list = await window.kettu.agents.request('projects.list')
      return list.map(p => p.path)
    })))
    if (!projects[0].length || JSON.stringify(projects[0]) !== JSON.stringify(projects[1]))
      throw new Error('The two views did not reach the same host')
    console.log('Both views have independent live connections after one approval')
    await vscode.commands.executeCommand('kettu.forget')
    for (let i = 0; i < 100; i++) {
      const views = page.frames().filter(f => f.url().startsWith('vscode-webview:'))
      if ((await Promise.all(views.map(f => f.locator('#pairing-link').isVisible().catch(() => false)))).filter(Boolean).length === 2)
        break
      if (i === 99)
        throw new Error('Forget Pairing did not return both views to pairing')
      await delay(150)
    }
    console.log('Both views returned to pairing')
    if (errors.length)
      throw new Error(errors.join('\n'))
  }
  catch (error) {
    console.log('Webview pages', page.frames().map(f => f.url().split('?')[0].split('#')[0].slice(0, 95)))
    if (frame)
      console.log('Rendered text:', await frame.locator('body').evaluate(el => el.outerText.slice(0, 900)).catch(() => ''))
    else console.log('frames', page.frames().map(f => f.url().split('?')[0]))
    throw error
  }
  finally {
    await browser.close()
  }
}
