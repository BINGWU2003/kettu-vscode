import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createPatchAudit } from './patch-audit.mjs'
import { patchComposer } from './patches/patchComposer.mjs'
import { patchFiles } from './patches/patchFiles.mjs'
import { patchWeb } from './patches/patchWeb.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const upstream = resolve(root, 'upstream/kettu')
const fromKettu = createRequire(resolve(upstream, 'package.json'))
const { build } = await import(pathToFileURL(fromKettu.resolve('vite')).href)
const release = JSON.parse(readFileSync(resolve(root, '.kettu-release.json'), 'utf8'))
const { version } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
process.chdir(upstream)
if (execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() !== release.commit)
  throw new Error('Kettu revision mismatch. Run git submodule update --init upstream/kettu.')

const audit = createPatchAudit()

await build({
  configFile: resolve(upstream, 'vite.web.config.mts'),
  base: './',
  logLevel: 'warn',
  define: { __KETTU_VERSION__: JSON.stringify(release.tag.slice(1)) },
  resolve: { alias: { '@vscode-bridge': resolve(root, 'web/bridge.ts') } },
  plugins: [{
    name: 'kettu-vscode',
    enforce: 'pre',
    buildEnd(error) {
      if (!error)
        console.log(`Verified ${audit.verify()} Kettu Web patches`)
    },
    transform(code, id) {
      const path = id.replaceAll('\\', '/')
      const file = path.split('/renderer/src/').at(-1)
      const patch = (name, source, before, after) => audit.apply(file, name, source, before, after)
      // A Webview cannot construct Worker directly from the cross-origin resource URL.
      // Vite's inline worker wrapper creates a same-origin Blob for each worker instead.
      if (path.includes('/renderer/src/') && /\.[jt]sx?$/.test(path) && code.includes('?worker\''))
        code = patch('worker', code, '?worker\'', '?worker&inline\'')

      if (file.startsWith('features/session/composer/'))
        return patchComposer(path, code, patch)
      if (file.startsWith('web/') || file === 'features/session/open-link.ts')
        return patchWeb(path, code, patch)
      return patchFiles(path, code, patch)
    },
  }],
  build: {
    outDir: resolve(root, 'dist/web'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 10000,
  },
})

writeFileSync(resolve(root, 'dist/web/upstream.json'), JSON.stringify({
  extensionVersion: version,
  ...release,
}, null, 2))
