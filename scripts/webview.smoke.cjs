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
  const channel = f => f.locator('html[data-channel]:not([data-channel=""])').getAttribute('data-channel', { timeout: 5000 })
  // Pairing and reload can replace the document between two separate reads.
  const paired = (f, previous) => f.evaluate((excluded) => {
    const current = document.documentElement.dataset.channel
    return Boolean(current && !excluded.includes(current) && document.body.textContent.includes('VSCodeSmoke'))
  }, previous)
  const composerText = async f => (await f.locator('[contenteditable=true]:visible').last().textContent()) || ''

  async function waitForSessionRow(targetFrame, title) {
    const row = targetFrame.locator('.ui-as-side__text', { hasText: new RegExp(`^${title}$`) }).first()
    await row.waitFor({ state: 'attached', timeout: 20000 })
    return row
  }

  async function openSessionInView(targetFrame, title) {
    const row = await waitForSessionRow(targetFrame, title)
    await row.evaluate((el) => {
      const clickable = el.closest('button, a, [role="button"], [role="option"], [role="treeitem"]') || el
      clickable.click()
    })
  }

  try {
    await vscode.commands.executeCommand('kettu.editor')
    if (vscode.workspace.getConfiguration('kettu').get('fileOpenMode') !== 'auto')
      throw new Error('Expected workspace-only navigation in a fresh profile')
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
    // Pairing replaces the document. Wait for the session row in the new document.
    await waitForSessionRow(first, 'VSCodeSmoke')
    const previous = first === initialSidebar ? [originalEditorChannel] : []
    const second = await waitForView(async f => f !== first && await paired(f, previous))
    const sidebarFrame = first === initialSidebar ? first : second
    const editorFrame = first === initialEditor ? first : second
    frame = editorFrame
    console.log('The already open second view connected automatically')

    // Stage 3: Verify workspace auto-matching automatically opened the workspace's latest session
    await editorFrame.locator('[contenteditable=true]:visible').last().waitFor({ timeout: 15000 })
    console.log('Stage 3 workspace auto-matching opened active session automatically')

    // Check the installed bundle's metadata and the connected test host without writing to the system clipboard.
    const extension = vscode.extensions.getExtension('BINGWU2003.kettu-vscode')
    const build = JSON.parse(fs.readFileSync(path.join(extension.extensionPath, 'dist/web/upstream.json'), 'utf8'))
    const release = JSON.parse(fs.readFileSync(path.join(__dirname, '../.kettu-release.json'), 'utf8'))
    const menu = vscode.commands.executeCommand('kettu.status')
    const detail = page.locator('.quick-input-widget:visible .quick-input-list').getByText(build.commit.slice(0, 8), { exact: false }).first()
    try {
      const versions = await detail.textContent({ timeout: 6000 })
      const [embedded, desktop] = (versions || '').split(build.commit.slice(0, 8))
      if (!embedded.includes(extension.packageJSON.version) || !embedded.includes(build.tag) || !desktop?.includes(release.tag.slice(1)))
        throw new Error(`Unexpected Kettu versions: ${versions}`)
      console.log('Verified installed extension, embedded Web commit and connected Desktop versions')
    }
    finally {
      await page.keyboard.press('Escape')
      await menu
    }

    // Stage 2.1 dual-view draft isolation + unsaved code selection reference + undo
    await openSessionInView(sidebarFrame, 'VSCodeSmoke')
    const sidebarInput = sidebarFrame.locator('[contenteditable=true]:visible').last()
    await sidebarInput.waitFor({ timeout: 15000 })
    await delay(250)

    await openSessionInView(editorFrame, 'VSCodeSmokeB')
    const editorInput = editorFrame.locator('[contenteditable=true]:visible').last()
    await editorInput.click({ timeout: 10000 })
    await editorInput.pressSequentially('keep-draft-B')
    console.log('Prepared session A (sidebar) and session B (editor with unsent draft)')

    // Open workspace file, make unsaved 2-line edit, select both lines, and run kettu.reference
    const workspaceRoot = vscode.workspace.workspaceFolders[0].uri.fsPath
    const sampleUri = vscode.Uri.file(path.join(workspaceRoot, 'sample.ts'))
    const doc = await vscode.workspace.openTextDocument(sampleUri)
    const textEditor = await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside })
    await textEditor.edit((editBuilder) => {
      editBuilder.insert(new vscode.Position(0, 0), 'const unsavedA = 1\nconst unsavedB = 2\n')
    })
    // Select lines 1-2 ending at column 0 of line 3 (should report :1-2, not :1-3)
    textEditor.selection = new vscode.Selection(new vscode.Position(0, 0), new vscode.Position(2, 0))
    await vscode.commands.executeCommand('kettu.reference')

    for (let i = 0; i < 40; i++) {
      const textB = await composerText(editorFrame)
      if (textB.includes('sample.ts') && (textB.includes('1-2') || textB.includes('1–2')))
        break
      await delay(150)
    }
    const textBAfter = await composerText(editorFrame)
    const textAAfter = await composerText(sidebarFrame)
    if (!textBAfter.includes('keep-draft-B') || !textBAfter.includes('sample.ts'))
      throw new Error(`Expected session B draft to preserve existing text and insert compact reference, got: ${textBAfter}`)
    if (!textBAfter.includes('1-2') && !textBAfter.includes('1–2'))
      throw new Error(`Expected line range 1-2 without overcounting, got: ${textBAfter}`)
    if (textBAfter.includes('unsavedA') || textBAfter.includes('```'))
      throw new Error(`Expected compact reference without fenced code block, got: ${textBAfter}`)
    if (textAAfter.includes('sample.ts'))
      throw new Error(`Session A draft should stay untouched, got: ${textAAfter}`)
    console.log('Verified compact selection reference inserted only into most recently focused view (session B)')

    // Undo in session B should remove inserted reference while preserving original draft
    const editorBox = await editorInput.boundingBox()
    await editorInput.click({ position: { x: Math.max(4, Math.floor((editorBox?.width ?? 20) - 8)), y: 10 }, timeout: 5000 })
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
    await delay(300)
    const textBUndo = await composerText(editorFrame)
    if (!textBUndo.includes('keep-draft-B') || textBUndo.includes('sample.ts'))
      throw new Error(`Undo did not restore original draft in session B, got: ${textBUndo}`)
    console.log('Verified undo restores original draft in session B')

    // Swap focus order: focus sidebar (session A), re-select source file, reference again
    await sidebarInput.click({ timeout: 10000 })
    await delay(200)
    const refocusedEditor = await vscode.window.showTextDocument(doc, { viewColumn: textEditor.viewColumn })
    refocusedEditor.selection = new vscode.Selection(new vscode.Position(0, 6), new vscode.Position(1, 14))
    await vscode.commands.executeCommand('kettu.reference')
    for (let i = 0; i < 40; i++) {
      const textA = await composerText(sidebarFrame)
      if (textA.includes('sample.ts'))
        break
      await delay(150)
    }
    const textASwapped = await composerText(sidebarFrame)
    const textBSwapped = await composerText(editorFrame)
    if (!textASwapped.includes('sample.ts') || textASwapped.includes('unsavedA') || textBSwapped.includes('sample.ts'))
      throw new Error(`Focus swap failed. A=${textASwapped} B=${textBSwapped}`)
    console.log('Verified focus swap routes compact reference to sidebar (session A)')

    // Stage 2.2: Click the inserted @sample.ts:1-2 chip in session A and verify VS Code jumps back to sample.ts with lines 1-2 selected
    const chip = sidebarFrame.locator('.cm-chip', { hasText: 'sample.ts' }).first()
    await chip.waitFor({ timeout: 10000 })
    const otherUri = vscode.Uri.file(path.join(workspaceRoot, 'other.ts'))
    const otherDoc = await vscode.workspace.openTextDocument(otherUri)
    await vscode.window.showTextDocument(otherDoc, { viewColumn: textEditor.viewColumn })
    await delay(150)
    await chip.click({ timeout: 5000 })
    for (let i = 0; i < 30; i++) {
      const active = vscode.window.activeTextEditor
      if (active && active.document.uri.fsPath.toLowerCase() === sampleUri.fsPath.toLowerCase())
        break
      await delay(150)
    }
    const jumped = vscode.window.activeTextEditor
    if (!jumped || jumped.document.uri.fsPath.toLowerCase() !== sampleUri.fsPath.toLowerCase())
      throw new Error('Clicking draft reference chip did not jump back to sample.ts in VS Code')
    if (!jumped.selection.isEqual(new vscode.Range(0, 6, 1, 14)))
      throw new Error(`Expected the original partial-line range after jumping back, got ${JSON.stringify(jumped.selection)}`)
    console.log('Verified clicking draft code reference chip jumps back to VS Code with exact selection')

    // Undo inserted reference in session A before sending the normal smoke message
    const sidebarBox = await sidebarInput.boundingBox()
    await sidebarInput.click({ position: { x: Math.max(4, Math.floor((sidebarBox?.width ?? 20) - 8)), y: 10 }, timeout: 5000 })
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
    await delay(200)

    // A file outside both projects must use its absolute path and the same file widget.
    frame = sidebarFrame
    const externalUri = vscode.Uri.file(path.join(process.env.KETTU_SMOKE_DIR, 'external folder', 'nest-cli.json'))
    fs.mkdirSync(path.dirname(externalUri.fsPath), { recursive: true })
    fs.writeFileSync(externalUri.fsPath, '{\n  "value": true\n}\n')
    const externalDoc = await vscode.workspace.openTextDocument(externalUri)
    for (const selection of [new vscode.Selection(0, 0, 0, 0), new vscode.Selection(1, 3, 1, 8)]) {
      const externalEditor = await vscode.window.showTextDocument(externalDoc, { viewColumn: textEditor.viewColumn, preview: false })
      externalEditor.selection = selection
      await vscode.commands.executeCommand('kettu.reference')
      const externalChip = sidebarFrame.locator('.cm-chip', { hasText: 'nest-cli.json' }).first()
      await externalChip.locator('img, svg').first().waitFor({ timeout: 10000 })
      await vscode.window.showTextDocument(otherDoc, { viewColumn: textEditor.viewColumn })
      await externalChip.click({ timeout: 5000 })
      const restoredExternal = editor => editor?.document === externalDoc && (selection.isEmpty || editor.selection.isEqual(selection))
      for (let i = 0; i < 30 && !restoredExternal(vscode.window.activeTextEditor); i++)
        await delay(150)
      const externalJump = vscode.window.activeTextEditor
      if (externalJump?.document !== externalDoc) {
        const kind = selection.isEmpty ? 'whole file' : 'selection'
        const alias = fs.realpathSync.native(externalUri.fsPath) !== externalUri.fsPath
        throw new Error(`External chip did not restore the original document (${kind}, path differs from real path: ${alias})`)
      }
      if (!restoredExternal(externalJump))
        throw new Error(`External chip restored the wrong selection: ${JSON.stringify(externalJump.selection)}`)
      await sidebarInput.focus()
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
      await externalChip.waitFor({ state: 'detached', timeout: 5000 })
    }
    console.log('Verified external file icons, whole file preview, exact range and undo')

    // Send message in session A and verify streamed reply
    await sidebarInput.click({ timeout: 10000 })
    await sidebarInput.pressSequentially('hello')
    await sidebarInput.press('Enter')
    await sidebarFrame.getByText('Read the clock once per request.', { exact: false }).first().waitFor({ timeout: 20000 })
    await sidebarFrame.getByText('the flake is gone', { exact: false }).first().waitFor({ timeout: 20000 })
    console.log('Streamed fake-agent reply rendered')

    // Click a real Markdown anchor. Catch a leaked click before VS Code can follow it.
    const guide = sidebarFrame.locator('a[href^="https://nodejs.org/en/learn/"]').first()
    const dialog = sidebarFrame.locator('[data-slot="alert-dialog-content"]')
    await sidebarFrame.evaluate(() => {
      window.linkSmoke = { leaked: false, replies: [] }
      document.addEventListener('click', (event) => {
        if (!event.target.closest('a[href^="https://"]'))
          return
        if (!event.cancelBubble)
          window.linkSmoke.leaked = true
        event.stopPropagation()
      })
      window.addEventListener('message', ({ data }) => {
        if (data?.type === 'host.openExternal.reply')
          window.linkSmoke.replies.push(data.failed ? 'failed' : data.result)
      })
    })
    await guide.click({ timeout: 5000 })
    await dialog.locator('[data-slot="alert-dialog-cancel"]').click({ timeout: 5000 })
    await dialog.waitFor({ state: 'hidden', timeout: 5000 })
    await guide.click({ timeout: 5000 })
    const confirm = dialog.locator('[data-slot="alert-dialog-action"]')
    await confirm.waitFor({ timeout: 5000 })
    if (await sidebarFrame.evaluate(() => window.linkSmoke.leaked || window.linkSmoke.replies.length))
      throw new Error('Link escaped Kettu confirmation')
    await confirm.click({ timeout: 5000 })
    await dialog.waitFor({ state: 'hidden', timeout: 5000 })
    await sidebarFrame.waitForFunction(() => window.linkSmoke.replies.length, undefined, { timeout: 5000 })
    const replies = await sidebarFrame.evaluate(() => window.linkSmoke.replies)
    if (replies.length !== 1)
      throw new Error('Expected one external request after Markdown confirmation')
    // VS Code test mode refuses its own trust prompt for nodejs.org. Check the
    // fallback in that case, then use a trusted domain to verify a successful handoff.
    if (replies[0] !== true)
      await sidebarFrame.getByText(/Copy link|复制链接/i).first().waitFor({ timeout: 5000 })
    await sidebarFrame.evaluate(() => {
      const link = document.createElement('a')
      link.href = 'https://code.visualstudio.com/docs'
      document.body.append(link)
      link.click()
      link.remove()
    })
    await confirm.click({ timeout: 5000 })
    await dialog.waitFor({ state: 'hidden', timeout: 5000 })
    await sidebarFrame.waitForFunction(() => window.linkSmoke.replies.length > 1, undefined, { timeout: 5000 })
    const result = await sidebarFrame.evaluate(() => window.linkSmoke)
    if (result.leaked || result.replies.length !== 2 || result.replies[1] !== true)
      throw new Error(`Unexpected external link handling: ${JSON.stringify(result)}`)
    console.log('Verified Markdown cancellation, confirmation, dialog close and external handoff')

    // Reload recovery + dual-view host verification
    const tokens = await Promise.all([channel(sidebarFrame), channel(editorFrame)])
    await vscode.commands.executeCommand('kettu.reload')
    const restored = f => paired(f, tokens)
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

    // Forget pairing returns both views to pairing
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
